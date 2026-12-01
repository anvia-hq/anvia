import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CompletionModel, CompletionResponse, Usage } from "@anvia/core/completion";
import { EvalOutcome, agentEvalTarget, defineEvalCases, defineMetric } from "@anvia/core/evals";
import { createRsi, defineEvolvableAgent } from "../src/index.js";
import { createSqliteRsiStore } from "../src/sqlite.js";

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "anvia-rsi-test-"));
  tempDirs.push(dir);
  return join(dir, "rsi.db");
}

function makeUsage(inputTokens: number, outputTokens: number): Usage {
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    cachedInputTokens: 0,
    cacheCreationInputTokens: 0,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("SqliteRsiStore", () => {
  it("persists revisions, rollouts, runs, signals, and eval receipts across restarts", async () => {
    const dbPath = createTempDbPath();
    const model: CompletionModel = {
      provider: "test",
      modelId: "sqlite-model",
      capabilities: {
        streaming: false,
        tools: false,
        toolChoice: false,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(request): Promise<CompletionResponse> {
        const improved = (request.instructions ?? "").includes("IMPROVED");
        return {
          choice: [{ type: "text", text: improved ? "GOOD" : "BAD" }],
          usage: makeUsage(20, 10),
          rawResponse: {},
        };
      },
    };
    const harness = defineEvolvableAgent({
      id: "persisted-agent",
      models: { primary: model },
      evolvable: { instructions: { initial: "INITIAL", maxLength: 200 } },
    });
    const cases = defineEvalCases([{ id: "c1", input: "hi", expected: "GOOD" }]);
    const exact = defineMetric<string, string, boolean, string, "exact">({
      name: "exact",
      dataType: "BOOLEAN",
      evaluate({ output, case: testCase }) {
        const ok = output === testCase.expected;
        return ok ? EvalOutcome.pass(true) : EvalOutcome.fail(false);
      },
    });

    const store1 = createSqliteRsiStore({ path: dbPath });
    const rsi1 = createRsi({
      harness,
      store: store1,
      coach: {
        minFailedRunsToTrigger: 1,
        async propose() {
          return {
            proposal: {
              diagnosis: "Initial prompt answers BAD.",
              rationale: "Switch to IMPROVED prompt.",
              patch: { instructions: "IMPROVED" },
            },
          };
        },
      },
      evals: {
        suite: { name: "sqlite-suite", cases, metrics: [exact] as const },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "exact", minQualityDelta: 0.5 },
      },
      rollout: { mode: "auto" },
    });

    const run1 = await rsi1.generate({ prompt: "hi", sessionId: "s1" });
    await rsi1.recordFeedback(run1.rsi.runId, { score: 0, label: "wrong" });
    const cycle = await rsi1.evolve();
    expect(cycle.status).toBe("promoted");
    const promotedId = cycle.candidateRevisionId!;
    await rsi1.close();

    const store2 = createSqliteRsiStore({ path: dbPath });
    const rsi2 = createRsi({
      harness,
      store: store2,
      coach: {
        async propose() {
          throw new Error("Should not be called after restart");
        },
      },
      evals: {
        suite: { name: "sqlite-suite", cases, metrics: [exact] as const },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
      },
    });

    const rollout = await rsi2.getRollout();
    expect(rollout.championId).toBe(promotedId);

    const revisions = await rsi2.listRevisions();
    expect(revisions).toHaveLength(2);

    const receipt = await store2.getLatestEvalReceipt(promotedId);
    expect(receipt?.verdict).toBe("passed");

    const run2 = await rsi2.generate({ prompt: "hi", sessionId: "s2" });
    expect(run2.type).toBe("response");

    if (run2.type === "response") {
      expect(run2.text).toBe("GOOD");
    }

    expect(run2.rsi.revisionId).toBe(promotedId);
    await rsi2.close();
  });

  it("enforces exclusive lease locks with expiration takeover and owner-checked release", async () => {
    const dbPath = createTempDbPath();
    const store = createSqliteRsiStore({ path: dbPath });
    const t0 = new Date("2026-12-01T12:00:00.000Z");

    const leaseA = await store.acquireLock("evolve:agent", "worker-a", 10_000, t0);
    expect(leaseA?.owner).toBe("worker-a");

    const blockedB = await store.acquireLock(
      "evolve:agent",
      "worker-b",
      10_000,
      new Date(t0.getTime() + 5_000),
    );
    expect(blockedB).toBeUndefined();

    await store.releaseLock("evolve:agent", "worker-b");
    const stillBlocked = await store.acquireLock(
      "evolve:agent",
      "worker-b",
      10_000,
      new Date(t0.getTime() + 6_000),
    );
    expect(stillBlocked).toBeUndefined();

    const expiredTakeover = await store.acquireLock(
      "evolve:agent",
      "worker-b",
      10_000,
      new Date(t0.getTime() + 11_000),
    );
    expect(expiredTakeover?.owner).toBe("worker-b");

    await store.releaseLock("evolve:agent", "worker-b");
    const reacquired = await store.acquireLock(
      "evolve:agent",
      "worker-a",
      10_000,
      new Date(t0.getTime() + 12_000),
    );
    expect(reacquired?.owner).toBe("worker-a");

    await store.close();
  });

  it("handles limit <= 0 and returns all signals across >500 runIds without silent truncation", async () => {
    const dbPath = createTempDbPath();
    const store = createSqliteRsiStore({ path: dbPath });
    const nowIso = "2026-12-01T12:00:00.000Z";
    const runIds: string[] = [];

    for (let index = 0; index < 520; index += 1) {
      const runId = `run-${index}`;
      runIds.push(runId);
      await store.putSignal({
        id: `sig-${index}`,
        runId,
        agentId: "bulk-agent",
        revisionId: "rev-1",
        kind: "feedback",
        source: "explicit",
        score: 0,
        createdAt: nowIso,
      });
    }

    expect(await store.listRevisions("bulk-agent", 0)).toEqual([]);
    expect(await store.listRevisions("bulk-agent", -5)).toEqual([]);
    expect(await store.listSignals({ agentId: "bulk-agent", limit: 0 })).toEqual([]);

    const allSignals = await store.listSignals({ agentId: "bulk-agent", runIds });
    expect(allSignals).toHaveLength(520);

    await store.close();
  });
});
