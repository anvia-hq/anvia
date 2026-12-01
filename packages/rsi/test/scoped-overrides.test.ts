import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CompletionModel,
  CompletionRequest,
  CompletionResponse,
  Usage,
} from "@anvia/core/completion";
import { EvalOutcome, type EvalMetric } from "@anvia/core/evals";
import type { Tool } from "@anvia/core/tool";
import { afterEach, describe, expect, it } from "vitest";
import { RsiBoundsError, RsiNotFoundError, createRsi, defineEvolvableAgent } from "../src/index.js";
import { createSqliteRsiStore } from "../src/sqlite.js";

const USAGE: Usage = {
  inputTokens: 10,
  outputTokens: 5,
  totalTokens: 15,
  cachedInputTokens: 0,
  cacheCreationInputTokens: 0,
};

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createEchoConfigModel(): CompletionModel {
  return {
    provider: "mock",
    modelId: "scope-model",
    capabilities: {
      streaming: false,
      tools: true,
      toolChoice: true,
      imageInput: false,
      documentInput: false,
      outputSchema: false,
      reasoning: false,
    },
    async completion(request: CompletionRequest): Promise<CompletionResponse> {
      const toolDesc = request.tools[0]?.description ?? "none";
      const text = `sys=${request.instructions ?? ""}|tool=${toolDesc}`;
      return {
        choice: [{ type: "text", text }],
        usage: USAGE,
        rawResponse: {},
      };
    },
  };
}

describe("layered per-tenant scoped overrides (code -> global -> scopeKey)", () => {
  it("layers global updates beneath tenant overrides while isolating un-overridden tenants", async () => {
    const lookupTool: Tool<{ q: string }, string> = {
      name: "lookup",
      definition: () => ({
        name: "lookup",
        description: "Code default lookup",
        parameters: { type: "object", properties: { q: { type: "string" } } },
      }),
      call: () => "ok",
    };

    const harness = defineEvolvableAgent({
      id: "multi-tenant-agent",
      models: { primary: createEchoConfigModel() },
      tools: [lookupTool],
      evolvable: {
        instructions: { initial: "CODE_V0", maxLength: 500 },
        maxTurns: { initial: 4, min: 1, max: 12 },
        toolDescriptions: { allow: ["lookup"], maxLength: 300 },
        skills: {
          initial: [],
          maxSkills: 2,
          maxSkillLength: 500,
        },
      },
    });

    const alwaysPass: EvalMetric<string, string, number, string, "ok"> = {
      name: "ok",
      required: true,
      direction: "higher_is_better",
      evaluate: () => EvalOutcome.pass(1),
    };

    const rsi = createRsi({
      harness,
      coach: {
        minFailedRunsToTrigger: 1,
        propose: async ({ scopeKey }) => {
          if (scopeKey === "tenant-a") {
            return {
              proposal: {
                diagnosis: "Tenant A needs custom lookup guidance and more turns.",
                rationale: "Override lookup description and maxTurns for tenant-a.",
                patch: {
                  maxTurns: 9,
                  toolDescriptions: { lookup: "Tenant A lookup" },
                },
              },
            };
          }

          return {
            proposal: {
              diagnosis: "Global prompt needs improvement.",
              rationale: "Update global instructions to GLOBAL_V1.",
              patch: { instructions: "GLOBAL_V1" },
            },
          };
        },
      },
      evals: {
        suite: {
          name: "scope-suite",
          cases: [{ id: "c1", input: "hello" }],
          metrics: [alwaysPass],
        },
        createTarget: (agent) => async (input) => {
          const out = await agent.generate({ prompt: input });
          return out.type === "response" ? out.output : "";
        },
        gate: { minQualityDelta: 0, maxRegressions: 0 },
      },
      rollout: { mode: "auto" },
    });

    const initialTenantA = await rsi.generate({ prompt: "hi", scopeKey: "tenant-a" });
    expect(initialTenantA.rsi.effectiveLayer).toBe("global");
    expect(initialTenantA.rsi.scopeKey).toBe("tenant-a");
    expect(initialTenantA.type === "response" && initialTenantA.output).toBe(
      "sys=CODE_V0|tool=Code default lookup",
    );
    expect(await rsi.listRollouts()).toHaveLength(1);

    await rsi.recordFeedback(initialTenantA.rsi.runId, { score: 0, label: "tenant_a_issue" });
    const tenantCycle = await rsi.evolve({ scopeKey: "tenant-a" });
    expect(tenantCycle.status).toBe("promoted");
    expect(tenantCycle.scopeKey).toBe("tenant-a");

    const globalRolloutAfterTenant = await rsi.getRollout();
    const globalChampAfterTenant = await rsi.getRevision(globalRolloutAfterTenant.championId);
    expect(globalChampAfterTenant?.status).toBe("active");
    expect(globalChampAfterTenant?.config.instructions).toBe("CODE_V0");

    const tenantAAfterOverride = await rsi.generate({ prompt: "hi", scopeKey: "tenant-a" });
    expect(tenantAAfterOverride.rsi.effectiveLayer).toBe("scope");
    expect(tenantAAfterOverride.type === "response" && tenantAAfterOverride.output).toBe(
      "sys=CODE_V0|tool=Tenant A lookup",
    );

    const tenantB = await rsi.generate({ prompt: "hi", scopeKey: "tenant-b" });
    expect(tenantB.rsi.effectiveLayer).toBe("global");
    expect(tenantB.type === "response" && tenantB.output).toBe(
      "sys=CODE_V0|tool=Code default lookup",
    );

    await rsi.recordFeedback(tenantB.rsi.runId, { score: 0, label: "global_issue" });
    const globalCycle = await rsi.evolve();
    expect(globalCycle.status).toBe("promoted");
    expect(globalCycle.scopeKey).toBeUndefined();

    const tenantAInheritsGlobal = await rsi.generate({ prompt: "hi", scopeKey: "tenant-a" });
    expect(tenantAInheritsGlobal.rsi.effectiveLayer).toBe("scope");
    expect(tenantAInheritsGlobal.type === "response" && tenantAInheritsGlobal.output).toBe(
      "sys=GLOBAL_V1|tool=Tenant A lookup",
    );
    const resolvedA = await rsi.resolveRevision({ scopeKey: "tenant-a" });
    expect(resolvedA.effectiveConfig.instructions).toBe("GLOBAL_V1");
    expect(resolvedA.effectiveConfig.maxTurns).toBe(9);

    const tenantBInheritsGlobal = await rsi.generate({ prompt: "hi", scopeKey: "tenant-b" });
    expect(tenantBInheritsGlobal.rsi.effectiveLayer).toBe("global");
    expect(tenantBInheritsGlobal.type === "response" && tenantBInheritsGlobal.output).toBe(
      "sys=GLOBAL_V1|tool=Code default lookup",
    );

    const rolledBackScope = await rsi.rollback({
      scopeKey: "tenant-a",
      reason: "Revert tenant override",
    });
    expect(rolledBackScope.scopeKey).toBe("tenant-a");
    const liveGlobalChampId = (await rsi.getRollout()).championId;
    expect(rolledBackScope.championId).toBe(liveGlobalChampId);
    expect((await rsi.getRevision(globalRolloutAfterTenant.championId))?.status).toBe("superseded");
    expect((await rsi.getRevision(liveGlobalChampId))?.status).toBe("active");

    const afterRollbackBeforeClear = await rsi.generate({ prompt: "hi", scopeKey: "tenant-a" });
    expect(afterRollbackBeforeClear.rsi.effectiveLayer).toBe("global");
    expect(afterRollbackBeforeClear.type === "response" && afterRollbackBeforeClear.output).toBe(
      "sys=GLOBAL_V1|tool=Code default lookup",
    );

    await rsi.clearScope("tenant-a");
    const afterClear = await rsi.generate({ prompt: "hi", scopeKey: "tenant-a" });
    expect(afterClear.rsi.effectiveLayer).toBe("global");
    expect(afterClear.type === "response" && afterClear.output).toBe(
      "sys=GLOBAL_V1|tool=Code default lookup",
    );
  });

  it("isolates daily evolution budgets per scope and persists scoped rollouts in SQLite", async () => {
    const dir = mkdtempSync(join(tmpdir(), "anvia-rsi-scope-"));
    tempDirs.push(dir);
    const dbPath = join(dir, "rsi.db");
    const store = createSqliteRsiStore({ path: dbPath });

    const harness = defineEvolvableAgent({
      id: "sqlite-scoped-agent",
      models: { primary: createEchoConfigModel() },
      evolvable: {
        instructions: { initial: "BASE", maxLength: 500 },
      },
    });

    const rsi = createRsi({
      harness,
      store,
      budgets: { maxCyclesPerDay: 1 },
      coach: {
        minFailedRunsToTrigger: 1,
        propose: async ({ scopeKey }) => ({
          proposal: {
            diagnosis: `Fix for ${scopeKey ?? "global"}`,
            rationale: "Improve instructions",
            patch: { instructions: `EVOLVED_${scopeKey ?? "global"}` },
          },
        }),
      },
      evals: {
        suite: {
          name: "sqlite-scope",
          cases: [{ id: "c1", input: "x" }],
          metrics: [{ name: "ok", required: true, evaluate: () => EvalOutcome.pass(1) }],
        },
        createTarget: () => () => "ok",
        gate: { minQualityDelta: 0, maxRegressions: 0 },
      },
      rollout: { mode: "auto" },
    });

    const runA = await rsi.generate({ prompt: "hi", scopeKey: "tenant-a" });
    const runB = await rsi.generate({ prompt: "hi", scopeKey: "tenant-b" });
    await rsi.recordFeedback(runA.rsi.runId, { score: 0 });
    await rsi.recordFeedback(runB.rsi.runId, { score: 0 });

    expect((await rsi.evolve({ scopeKey: "tenant-a" })).status).toBe("promoted");
    const runA2 = await rsi.generate({ prompt: "hi", scopeKey: "tenant-a" });
    await rsi.recordFeedback(runA2.rsi.runId, { score: 0 });
    expect((await rsi.evolve({ scopeKey: "tenant-a" })).status).toBe("skipped");

    expect((await rsi.evolve({ scopeKey: "tenant-b" })).status).toBe("promoted");
    await rsi.close();

    const reopened = createRsi({
      harness,
      store: createSqliteRsiStore({ path: dbPath }),
      coach: {
        propose: async () => ({
          proposal: { diagnosis: "noop", rationale: "noop", patch: {} },
        }),
      },
      evals: {
        suite: {
          name: "sqlite-scope",
          cases: [{ id: "c1", input: "x" }],
          metrics: [{ name: "ok", required: true, evaluate: () => EvalOutcome.pass(1) }],
        },
        createTarget: () => () => "ok",
      },
    });

    const resolvedA = await reopened.resolveRevision({ scopeKey: "tenant-a" });
    const resolvedB = await reopened.resolveRevision({ scopeKey: "tenant-b" });
    expect(resolvedA.effectiveConfig.instructions).toBe("EVOLVED_tenant-a");
    expect(resolvedB.effectiveConfig.instructions).toBe("EVOLVED_tenant-b");
    expect((await reopened.listRollouts()).length).toBe(3);
    await reopened.close();
  });

  it("rejects blank scopeKey and falls back safely when global updates conflict with scoped bounds", async () => {
    const harness = defineEvolvableAgent({
      id: "bounds-fallback-agent",
      models: { primary: createEchoConfigModel() },
      evolvable: {
        instructions: { initial: "BASE", maxLength: 500 },
        skills: {
          initial: [{ name: "s_base", description: "Base", instructions: "Base skill" }],
          maxSkills: 2,
          maxSkillLength: 500,
        },
      },
    });

    const rsi = createRsi({
      harness,
      coach: {
        minFailedRunsToTrigger: 1,
        propose: async () => ({
          proposal: {
            diagnosis: "Add second global skill.",
            rationale: "Add s_global skill.",
            patch: {
              skills: {
                upsert: [{ name: "s_global", description: "Global", instructions: "Global skill" }],
              },
            },
          },
        }),
      },
      evals: {
        suite: {
          name: "fallback-suite",
          cases: [{ id: "c1", input: "x" }],
          metrics: [{ name: "ok", required: true, evaluate: () => EvalOutcome.pass(1) }],
        },
        createTarget: () => () => "ok",
        gate: { minQualityDelta: 0, maxRegressions: 0 },
      },
      rollout: { mode: "auto" },
    });

    await expect(rsi.generate({ prompt: "hi", scopeKey: "   " })).rejects.toBeInstanceOf(
      RsiBoundsError,
    );

    await rsi.setScopeOverride("tenant-x", {
      skills: {
        upsert: [{ name: "s_tenant", description: "Tenant", instructions: "Tenant skill" }],
      },
    });

    const globalRun = await rsi.generate({ prompt: "hi" });
    await rsi.recordFeedback(globalRun.rsi.runId, { score: 0 });
    expect((await rsi.evolve()).status).toBe("promoted");

    const resolvedTenant = await rsi.resolveRevision({ scopeKey: "tenant-x" });
    expect(resolvedTenant.effectiveLayer).toBe("scope");
    expect(resolvedTenant.effectiveConfig.skills?.map((s) => s.name)).toEqual([
      "s_base",
      "s_tenant",
    ]);
  });

  it("prevents cross-tenant revision IDOR, keeps paused scopes following global promotions, and rejects NUL bytes in scopeKey", async () => {
    const harness = defineEvolvableAgent({
      id: "scope-security-agent",
      models: { primary: createEchoConfigModel() },
      evolvable: {
        instructions: { initial: "GLOBAL_V0", maxLength: 500 },
      },
    });
    const rsi = createRsi({
      harness,
      coach: {
        minFailedRunsToTrigger: 1,
        propose: async () => ({
          proposal: {
            diagnosis: "Upgrade global",
            rationale: "Set GLOBAL_V1",
            patch: { instructions: "GLOBAL_V1" },
          },
        }),
      },
      evals: {
        suite: {
          name: "security-suite",
          cases: [{ id: "c1", input: "hi" }],
          metrics: [{ name: "ok", required: true, evaluate: () => EvalOutcome.pass(1) }],
        },
        createTarget: () => () => "ok",
        gate: { minQualityDelta: 0, maxRegressions: 0 },
      },
      rollout: { mode: "auto" },
    });

    await expect(rsi.generate({ prompt: "hi", scopeKey: "tenant\u0000a" })).rejects.toBeInstanceOf(
      RsiBoundsError,
    );

    const tenantARev = await rsi.setScopeOverride("tenant-a", { instructions: "SECRET_TENANT_A" });
    await expect(
      rsi.generate({ prompt: "hi", scopeKey: "tenant-b", revisionId: tenantARev.id }),
    ).rejects.toBeInstanceOf(RsiNotFoundError);

    const tenantARun = await rsi.generate({ prompt: "hi", scopeKey: "tenant-a" });
    await expect(
      rsi.replayRuns([tenantARun.rsi.runId], { scopeKey: "tenant-b" }),
    ).rejects.toBeInstanceOf(RsiNotFoundError);

    await rsi.pause({ scopeKey: "tenant-paused" });
    const globalRun = await rsi.generate({ prompt: "hi" });
    await rsi.recordFeedback(globalRun.rsi.runId, { score: 0 });
    expect((await rsi.evolve()).status).toBe("promoted");

    const pausedOutcome = await rsi.generate({ prompt: "hi", scopeKey: "tenant-paused" });
    expect(pausedOutcome.rsi.effectiveLayer).toBe("global");
    expect(pausedOutcome.type === "response" && pausedOutcome.output).toBe(
      "sys=GLOBAL_V1|tool=none",
    );
  });

  it("tracks live global champion during scoped canary startup, checkRollouts, and rollback", async () => {
    let nowMs = Date.parse("2026-12-01T10:00:00.000Z");
    let globalCycle = 0;
    const costModel: CompletionModel = {
      provider: "mock",
      modelId: "mock-cost",
      capabilities: {
        streaming: false,
        tools: true,
        toolChoice: true,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(request): Promise<CompletionResponse> {
        let totalTokens = 100;

        if (request.instructions?.includes("GLOBAL_V2")) {
          totalTokens = 10;
        } else if (request.instructions?.includes("TENANT_CANARY")) {
          totalTokens = 50;
        }

        return {
          choice: [{ type: "text", text: `sys=${request.instructions ?? ""}` }],
          usage: {
            inputTokens: totalTokens,
            outputTokens: 0,
            totalTokens,
            cachedInputTokens: 0,
            cacheCreationInputTokens: 0,
          },
          rawResponse: {},
        };
      },
    };
    const harness = defineEvolvableAgent({
      id: "scope-canary-live-champion",
      models: { primary: costModel },
      evolvable: {
        instructions: { initial: "GLOBAL_V0", maxLength: 500 },
      },
    });
    const rsi = createRsi({
      harness,
      now: () => new Date(nowMs),
      coach: {
        minFailedRunsToTrigger: 1,
        propose: async (context) => {
          if (context.scopeKey !== undefined) {
            return {
              proposal: {
                diagnosis: "Customize tenant",
                rationale: "Set TENANT_CANARY",
                patch: { instructions: "TENANT_CANARY" },
              },
            };
          }

          globalCycle += 1;
          return {
            proposal: {
              diagnosis: `Upgrade global ${globalCycle}`,
              rationale: `Set GLOBAL_V${globalCycle}`,
              patch: { instructions: `GLOBAL_V${globalCycle}` },
            },
          };
        },
      },
      evals: {
        suite: {
          name: "canary-live-suite",
          cases: [{ id: "c1", input: "hi" }],
          metrics: [{ name: "ok", required: true, evaluate: () => EvalOutcome.pass(1) }],
        },
        createTarget: () => () => "ok",
        gate: { minQualityDelta: 0, maxRegressions: 0 },
      },
      rollout: {
        mode: "manual",
        canary: {
          stages: [0.5, 1],
          minRunsPerStage: 2,
          minStageDurationMs: 0,
        },
        rollbackOn: {
          maxCostRatio: 2,
          minRunsBeforeRollback: 2,
        },
      },
    });

    const initialGlobal = await rsi.bootstrap();
    await rsi.bootstrap({ scopeKey: "tenant-x" });

    const g0Run = await rsi.generate({ prompt: "hi" });
    await rsi.recordFeedback(g0Run.rsi.runId, { score: 0 });
    const g1Cycle = await rsi.evolve();
    expect(g1Cycle.status).toBe("pending_approval");
    const g1Rollout = await rsi.approve(g1Cycle.candidateRevisionId!, { directPromote: true });
    expect(g1Rollout.championId).not.toBe(initialGlobal.championId);

    const scopedViewBeforeCanary = await rsi.getRollout({ scopeKey: "tenant-x" });
    expect(scopedViewBeforeCanary.championId).toBe(g1Rollout.championId);
    const listedRollouts = await rsi.listRollouts();
    expect(listedRollouts.find((r) => r.scopeKey === "tenant-x")?.championId).toBe(
      g1Rollout.championId,
    );

    const tenantRunOnG1 = await rsi.generate({ prompt: "hi", scopeKey: "tenant-x" });
    expect(tenantRunOnG1.rsi.revisionId).toBe(g1Rollout.championId);
    await rsi.recordFeedback(tenantRunOnG1.rsi.runId, { score: 0 });

    const tenantCycle = await rsi.evolve({ scopeKey: "tenant-x" });
    expect(tenantCycle.status).toBe("pending_approval");
    const canaryRollout = await rsi.approve(tenantCycle.candidateRevisionId!);
    expect(canaryRollout.championId).toBe(g1Rollout.championId);
    expect(canaryRollout.canaryId).toBe(tenantCycle.candidateRevisionId);

    const g1Fail = await rsi.generate({ prompt: "hi" });
    await rsi.recordFeedback(g1Fail.rsi.runId, { score: 0 });
    const g2Cycle = await rsi.evolve();
    const g2Rollout = await rsi.approve(g2Cycle.candidateRevisionId!, { directPromote: true });

    await rsi.generate({
      prompt: "hi",
      scopeKey: "tenant-x",
      revisionId: g2Rollout.championId,
    });
    await rsi.generate({
      prompt: "hi",
      scopeKey: "tenant-x",
      revisionId: g2Rollout.championId,
    });

    nowMs += 1_000;
    await rsi.generate({
      prompt: "hi",
      scopeKey: "tenant-x",
      revisionId: canaryRollout.canaryId!,
    });
    await rsi.generate({
      prompt: "hi",
      scopeKey: "tenant-x",
      revisionId: canaryRollout.canaryId!,
    });

    const check = await rsi.checkRollouts({ scopeKey: "tenant-x" });
    expect(check.action).toBe("rolled_back");
    expect(check.action === "rolled_back" && check.championId).toBe(g2Rollout.championId);
    const afterRollback = await rsi.getRollout({ scopeKey: "tenant-x" });
    expect(afterRollback.championId).toBe(g2Rollout.championId);
    expect(afterRollback.canaryId).toBeUndefined();
  });
});
