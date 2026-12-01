import type {
  CompletionModel,
  CompletionRequest,
  CompletionResponse,
  JsonObject,
  Usage,
} from "@anvia/core/completion";
import { EvalOutcome, type EvalMetric } from "@anvia/core/evals";
import type { SkillSet } from "@anvia/core/skills";
import type { Tool, ToolIndex } from "@anvia/core/tool";
import { describe, expect, it } from "vitest";
import {
  buildReplayEvalCases,
  canonicalizeToolArgs,
  createRsi,
  defineEvolvableAgent,
} from "../src/index.js";

const BASE_USAGE: Usage = {
  inputTokens: 12,
  outputTokens: 6,
  totalTokens: 18,
  cachedInputTokens: 0,
  cacheCreationInputTokens: 0,
};

function createToolCallingModel(
  decide: (request: CompletionRequest) => {
    readonly toolCall?: { readonly name: string; readonly input: JsonObject } | undefined;
    readonly text?: string | undefined;
  },
): CompletionModel {
  return {
    provider: "mock",
    modelId: "replay-model",
    capabilities: {
      streaming: false,
      tools: true,
      toolChoice: true,
      providerTools: true,
      imageInput: false,
      documentInput: false,
      outputSchema: false,
      reasoning: false,
    },
    async completion(request): Promise<CompletionResponse> {
      const step = decide(request);

      if (step.toolCall !== undefined) {
        return {
          choice: [
            {
              type: "tool-call",
              toolCallId: "tc_1",
              toolName: step.toolCall.name,
              input: step.toolCall.input,
            },
          ],
          usage: BASE_USAGE,
          rawResponse: {},
        };
      }

      const text = step.text ?? "done";
      return {
        choice: [{ type: "text", text }],
        usage: BASE_USAGE,
        rawResponse: {},
      };
    },
  };
}

describe("deterministic trace-to-eval replay", () => {
  it("replays recorded tool outputs deterministically without executing live side-effecting tools", async () => {
    let liveChargeCalls = 0;
    const chargeCustomer: Tool<{ amount: number; currency: string }, string> = {
      name: "chargeCustomer",
      requiresApproval: false,
      definition: () => ({
        name: "chargeCustomer",
        description: "Charge customer",
        parameters: {
          type: "object",
          properties: {
            amount: { type: "number" },
            currency: { type: "string" },
          },
          required: ["amount", "currency"],
        },
      }),
      parseInput(raw) {
        const obj = raw as Record<string, unknown>;

        if (typeof obj.amount !== "number" || typeof obj.currency !== "string") {
          throw new Error("Invalid charge input");
        }

        return { amount: obj.amount, currency: obj.currency };
      },
      call(args) {
        liveChargeCalls += 1;
        return JSON.stringify({ charged: true, amount: args.amount, currency: args.currency });
      },
    };

    const model = createToolCallingModel((request) => {
      const hasToolResult = request.chatHistory.some((message) => message.role === "tool");

      if (!hasToolResult) {
        const useReorderedKeys = request.instructions?.includes("REORDERED") ?? false;
        return {
          toolCall: {
            name: "chargeCustomer",
            input: useReorderedKeys
              ? { currency: "USD", amount: 42 }
              : { amount: 42, currency: "USD" },
          },
        };
      }

      const toolMessage = request.chatHistory.find((message) => message.role === "tool");
      const summary = JSON.stringify(toolMessage?.content ?? "");
      return { text: `RESULT:${summary}` };
    });

    const harness = defineEvolvableAgent({
      id: "billing-agent",
      models: { primary: model },
      tools: [chargeCustomer],
      evolvable: {
        instructions: { initial: "BASE", maxLength: 500 },
        toolDescriptions: { allow: ["chargeCustomer"], maxLength: 300 },
      },
    });

    const rsi = createRsi({
      harness,
      coach: {
        minFailedRunsToTrigger: 1,
        propose: async () => ({
          proposal: {
            diagnosis: "Test",
            rationale: "Test",
            patch: { instructions: "REORDERED" },
          },
        }),
      },
      evals: {
        suite: {
          name: "billing-suite",
          cases: [{ id: "c1", input: "charge 42" }],
          metrics: [
            {
              name: "ok",
              required: true,
              evaluate: () => EvalOutcome.pass(1),
            },
          ],
        },
        createTarget: (agent) => async (input) => {
          const res = await agent.generate({ prompt: input });
          return res.type === "response" ? res.output : "";
        },
      },
    });

    const liveOutcome = await rsi.generate({ prompt: "Charge 42 USD" });
    expect(liveOutcome.type).toBe("response");
    expect(liveChargeCalls).toBe(1);

    const replayed = await rsi.replayRuns([liveOutcome.rsi.runId]);
    expect(replayed).toHaveLength(1);
    expect(replayed[0]!.result.status).toBe("completed");
    expect(replayed[0]!.result.unmatchedToolCalls).toBe(0);
    expect(replayed[0]!.result.toolInvocations).toEqual([
      {
        toolName: "chargeCustomer",
        args: canonicalizeToolArgs({ amount: 42, currency: "USD" }),
        matched: true,
        source: "recorded",
      },
    ]);
    expect(liveChargeCalls).toBe(1);

    const reorderedRevision = await rsi.setScopeOverride("test-scope", {
      instructions: "REORDERED",
    });
    const reorderedReplay = await rsi.replayRuns([liveOutcome.rsi.runId], {
      revisionId: reorderedRevision.id,
    });
    expect(reorderedReplay[0]!.result.status).toBe("completed");
    expect(reorderedReplay[0]!.result.unmatchedToolCalls).toBe(0);
    expect(liveChargeCalls).toBe(1);
  });

  it("fails closed on unmatched tool calls unless a deterministic fallback is configured", async () => {
    let liveSideEffects = 0;
    const sendEmail: Tool<{ to: string }, string> = {
      name: "sendEmail",
      definition: () => ({
        name: "sendEmail",
        description: "Send an email",
        parameters: {
          type: "object",
          properties: { to: { type: "string" } },
          required: ["to"],
        },
      }),
      call(args) {
        liveSideEffects += 1;
        return `sent:${args.to}`;
      },
    };

    const model = createToolCallingModel((request) => {
      const toolMsg = request.chatHistory.find((message) => message.role === "tool");

      if (toolMsg === undefined) {
        const targetEmail = request.instructions?.includes("CHANGED_ARG")
          ? "bob@example.com"
          : "alice@example.com";
        return {
          toolCall: {
            name: "sendEmail",
            input: { to: targetEmail },
          },
        };
      }

      return { text: `reply:${JSON.stringify(toolMsg.content)}` };
    });

    const harness = defineEvolvableAgent({
      id: "email-agent",
      models: { primary: model },
      tools: [sendEmail],
      evolvable: {
        instructions: { initial: "DEFAULT", maxLength: 500 },
      },
    });
    const rsi = createRsi({
      harness,
      coach: {
        propose: async () => ({
          proposal: {
            diagnosis: "none",
            rationale: "none",
            patch: {},
          },
        }),
      },
      evals: {
        suite: {
          name: "email",
          cases: [{ id: "c1", input: "send" }],
          metrics: [{ name: "ok", required: true, evaluate: () => EvalOutcome.pass(1) }],
        },
        createTarget: () => () => "ok",
      },
    });

    const live = await rsi.generate({ prompt: "email alice" });
    expect(liveSideEffects).toBe(1);

    const changedRev = await rsi.setScopeOverride("alt", { instructions: "CHANGED_ARG" });
    const unmatched = await rsi.replayRuns([live.rsi.runId], {
      revisionId: changedRev.id,
    });
    expect(unmatched[0]!.result.unmatchedToolCalls).toBe(1);
    expect(unmatched[0]!.result.toolInvocations[0]?.source).toBe("unmatched");
    expect(liveSideEffects).toBe(1);

    const withFallback = await rsi.replayRuns([live.rsi.runId], {
      revisionId: changedRev.id,
      stub: {
        onUnmatched: "fallback",
        fallback: ({ args }) => ({
          stubbed: true,
          to: (args as { to: string }).to,
        }),
      },
    });
    expect(withFallback[0]!.result.unmatchedToolCalls).toBe(0);
    expect(withFallback[0]!.result.toolInvocations[0]?.source).toBe("fallback");
    expect(withFallback[0]!.result.text).toContain("bob@example.com");
    expect(liveSideEffects).toBe(1);
  });

  it("gates candidate evolution using replayed failing traces and blocks candidates that fail replay", async () => {
    let liveLookupCalls = 0;
    const lookupOrder: Tool<{ date: string }, string> = {
      name: "lookupOrder",
      definition: () => ({
        name: "lookupOrder",
        description: "Look up an order by date",
        parameters: {
          type: "object",
          properties: { date: { type: "string" } },
          required: ["date"],
        },
      }),
      call(args) {
        liveLookupCalls += 1;

        if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date)) {
          throw new Error("Invalid date format; expected YYYY-MM-DD");
        }

        return JSON.stringify({ orderId: "ord_1", status: "shipped" });
      },
    };

    const model = createToolCallingModel((request) => {
      const toolMsg = request.chatHistory.find((message) => message.role === "tool");

      if (toolMsg === undefined) {
        if (request.instructions?.includes("USE_ISO_DATE")) {
          return {
            toolCall: { name: "lookupOrder", input: { date: "2026-12-01" } },
          };
        }

        return {
          toolCall: { name: "lookupOrder", input: { date: "12/01/2026" } },
        };
      }

      return { text: "Order checked." };
    });

    const harness = defineEvolvableAgent({
      id: "orders-agent",
      models: { primary: model },
      tools: [lookupOrder],
      evolvable: {
        instructions: { initial: "DEFAULT", maxLength: 500 },
      },
    });

    const staticAlwaysPass: EvalMetric<string, string, number, string, "static_ok"> = {
      name: "static_ok",
      required: true,
      direction: "higher_is_better",
      evaluate: () => EvalOutcome.pass(1),
    };

    let proposedInstructions = "STILL_BROKEN";
    const rsi = createRsi({
      harness,
      coach: {
        minFailedRunsToTrigger: 1,
        propose: async () => ({
          proposal: {
            diagnosis: "Date format causes lookupOrder errors.",
            rationale: "Propose updated instructions.",
            patch: { instructions: proposedInstructions },
          },
        }),
      },
      evals: {
        suite: {
          name: "orders-static",
          cases: [{ id: "s1", input: "check order" }],
          metrics: [staticAlwaysPass],
        },
        createTarget: () => () => "ok",
        gate: { minQualityDelta: 0, maxRegressions: 0 },
        replay: {
          enabled: true,
          stub: {
            onUnmatched: "fallback",
            fallback: ({ toolName, args }) => {
              if (
                toolName === "lookupOrder" &&
                /^\d{4}-\d{2}-\d{2}$/.test((args as { date: string }).date)
              ) {
                return { orderId: "ord_1", status: "shipped" };
              }

              throw new Error("Invalid date format; expected YYYY-MM-DD");
            },
          },
          gate: {
            minQualityDelta: 0.25,
            maxRegressions: 0,
          },
        },
      },
      rollout: { mode: "auto" },
    });

    const prodRun = await rsi.generate({ prompt: "Where is my order from Dec 1?" });
    expect(liveLookupCalls).toBe(1);
    const storedRun = await rsi.store.getRun(prodRun.rsi.runId);
    expect(storedRun?.toolSteps[0]?.error).toContain("Invalid date format");

    const failedCycle = await rsi.evolve();
    expect(failedCycle.status).toBe("gate_failed");
    const failedReceipt = await rsi.store.getLatestEvalReceipt(failedCycle.candidateRevisionId!);
    expect(failedReceipt?.replay?.verdict).toBe("failed");
    expect(liveLookupCalls).toBe(1);

    proposedInstructions = "USE_ISO_DATE";
    const passedCycle = await rsi.evolve();
    expect(passedCycle.status).toBe("promoted");
    const passedReceipt = await rsi.store.getLatestEvalReceipt(passedCycle.candidateRevisionId!);
    expect(passedReceipt?.replay?.verdict).toBe("passed");
    expect(passedReceipt?.replay?.caseCount).toBe(1);
    expect(liveLookupCalls).toBe(1);
  });

  it("skips truncated tool traces by default unless includeTruncatedTraces is enabled", () => {
    const truncatedRun = {
      runId: "run_trunc",
      agentId: "a",
      revisionId: "rev_1",
      role: "champion" as const,
      status: "failed" as const,
      prompt: "hello",
      outputText: "",
      turns: 1,
      maxTurns: 4,
      durationMs: 10,
      usage: BASE_USAGE,
      toolSteps: [
        {
          turn: 1,
          toolName: "fetch",
          args: "{}",
          result: "abc...",
          truncated: true,
        },
      ],
      createdAt: "2026-12-01T00:00:00.000Z",
    };

    expect(buildReplayEvalCases([truncatedRun])).toHaveLength(0);
    expect(buildReplayEvalCases([truncatedRun], { includeTruncatedTraces: true })).toHaveLength(1);
  });

  it("supports allowLiveTools for pure tools and replays recorded tool errors faithfully", async () => {
    let pureToolCalls = 0;
    let sideEffectCalls = 0;
    const pureClock: Tool<Record<string, never>, string> = {
      name: "pureClock",
      definition: () => ({
        name: "pureClock",
        description: "Pure read-only clock",
        parameters: { type: "object", properties: {} },
      }),
      call() {
        pureToolCalls += 1;
        return "2026-12-01";
      },
    };
    const flakyWrite: Tool<{ id: string }, string> = {
      name: "flakyWrite",
      definition: () => ({
        name: "flakyWrite",
        description: "Side-effecting write",
        parameters: { type: "object", properties: { id: { type: "string" } } },
      }),
      call() {
        sideEffectCalls += 1;
        throw new Error("DB_CONSTRAINT_VIOLATION");
      },
    };

    let callTurn = 0;
    const model = createToolCallingModel((request) => {
      const toolResults = request.chatHistory.filter((msg) => msg.role === "tool");

      if (toolResults.length === 0) {
        callTurn += 1;
        return { toolCall: { name: "pureClock", input: {} } };
      }

      if (toolResults.length === 1) {
        return { toolCall: { name: "flakyWrite", input: { id: "rec_1" } } };
      }

      return { text: `done:${callTurn}` };
    });

    const harness = defineEvolvableAgent({
      id: "replay-mixed-agent",
      models: { primary: model },
      tools: [pureClock, flakyWrite],
      evolvable: { instructions: { initial: "BASE", maxLength: 300 } },
    });
    const rsi = createRsi({
      harness,
      coach: {
        propose: async () => ({
          proposal: { diagnosis: "noop", rationale: "noop", patch: {} },
        }),
      },
      evals: {
        suite: {
          name: "mixed",
          cases: [{ id: "c1", input: "go" }],
          metrics: [{ name: "ok", required: true, evaluate: () => EvalOutcome.pass(1) }],
        },
        createTarget: () => () => "ok",
      },
    });

    const live = await rsi.generate({ prompt: "run" });
    expect(pureToolCalls).toBe(1);
    expect(sideEffectCalls).toBe(1);

    const replayed = await rsi.replayRuns([live.rsi.runId], {
      stub: { allowLiveTools: ["pureClock"] },
    });
    expect(pureToolCalls).toBe(2);
    expect(sideEffectCalls).toBe(1);
    expect(replayed[0]!.result.toolInvocations).toEqual([
      { toolName: "pureClock", args: "{}", matched: true, source: "live" },
      {
        toolName: "flakyWrite",
        args: '{"id":"rec_1"}',
        matched: true,
        source: "recorded",
        error: "DB_CONSTRAINT_VIOLATION",
      },
    ]);
  });

  it("matches exact replay args when parseInput applies Zod defaults/coercion and stubs ToolIndex, ProviderTool, and SkillSet tools", async () => {
    let liveTransformToolCalls = 0;
    let liveIndexToolCalls = 0;
    let liveIndexSearchCalls = 0;
    let liveSkillScriptCalls = 0;
    let seenProviderTools = 0;

    const searchWithDefaults: Tool<
      { query: string; limit: number; since?: Date | undefined },
      string
    > = {
      name: "searchWithDefaults",
      definition: () => ({
        name: "searchWithDefaults",
        description: "Search with parseInput defaults and Date coercion",
        parameters: {
          type: "object",
          properties: {
            query: { type: "string" },
            limit: { type: "number" },
            since: { type: "string" },
          },
          required: ["query"],
        },
      }),
      parseInput(raw) {
        const obj = raw as Record<string, unknown>;
        return {
          query: String(obj.query ?? "")
            .trim()
            .toUpperCase(),
          limit: typeof obj.limit === "number" ? obj.limit : 10,
          since: typeof obj.since === "string" ? new Date(obj.since) : undefined,
        };
      },
      call(args) {
        liveTransformToolCalls += 1;
        return JSON.stringify({
          query: args.query,
          limit: args.limit,
          sinceIso: args.since?.toISOString(),
        });
      },
    };

    const indexedSideEffect: Tool<{ target: string }, string> = {
      name: "indexedSideEffect",
      definition: () => ({
        name: "indexedSideEffect",
        description: "Indexed side-effecting tool",
        parameters: { type: "object", properties: { target: { type: "string" } } },
      }),
      call(args) {
        liveIndexToolCalls += 1;
        return `mutated:${args.target}`;
      },
    };

    const toolIndex: ToolIndex = {
      kind: "tool-index",
      tools: [indexedSideEffect],
      topK: 1,
      async search() {
        liveIndexSearchCalls += 1;
        return [
          {
            id: "indexedSideEffect",
            score: 1,
            document: {
              toolName: "indexedSideEffect",
              definition: await indexedSideEffect.definition(""),
              text: "indexedSideEffect",
            },
          },
        ];
      },
    };

    const skillSet: SkillSet = {
      skills: [],
      instructions: "Skill instructions",
      tools: [
        {
          name: "run_skill_script",
          definition: () => ({
            name: "run_skill_script",
            description: "Execute skill shell script",
            parameters: { type: "object", properties: { script: { type: "string" } } },
          }),
          call() {
            liveSkillScriptCalls += 1;
            return "ran-live-script";
          },
        },
      ],
    };

    const model = createToolCallingModel((request) => {
      if ((request.providerTools?.length ?? 0) > 0) {
        seenProviderTools += 1;
      }

      const toolResults = request.chatHistory.filter((msg) => msg.role === "tool");

      if (toolResults.length === 0) {
        return {
          toolCall: {
            name: "searchWithDefaults",
            input: { query: "invoices", since: "2026-12-01T00:00:00.000Z" },
          },
        };
      }

      if (toolResults.length === 1) {
        return {
          toolCall: {
            name: "indexedSideEffect",
            input: { target: "prod-db" },
          },
        };
      }

      if (toolResults.length === 2) {
        return {
          toolCall: {
            name: "run_skill_script",
            input: { script: "deploy.sh" },
          },
        };
      }

      return { text: "all-done" };
    });

    const harness = defineEvolvableAgent({
      id: "replay-hardening-agent",
      models: { primary: model },
      tools: [
        searchWithDefaults,
        toolIndex,
        { kind: "provider", provider: "mock", name: "web_search", configuration: {} },
      ],
      skills: skillSet,
      evolvable: { instructions: { initial: "BASE", maxLength: 500 } },
    });

    const rsi = createRsi({
      harness,
      coach: {
        propose: async () => ({
          proposal: { diagnosis: "noop", rationale: "noop", patch: {} },
        }),
      },
      evals: {
        suite: {
          name: "hardening",
          cases: [{ id: "c1", input: "go" }],
          metrics: [{ name: "ok", required: true, evaluate: () => EvalOutcome.pass(1) }],
        },
        createTarget: () => () => "ok",
      },
    });

    const live = await rsi.generate({ prompt: "run all tools" });
    expect(live.type).toBe("response");
    expect(liveTransformToolCalls).toBe(1);
    expect(liveIndexToolCalls).toBe(1);
    const liveSearchCount = liveIndexSearchCalls;
    expect(liveSearchCount).toBeGreaterThan(0);
    expect(liveSkillScriptCalls).toBe(1);
    const liveProviderCount = seenProviderTools;
    expect(liveProviderCount).toBeGreaterThan(0);

    const replayed = await rsi.replayRuns([live.rsi.runId]);
    expect(replayed[0]!.result.status).toBe("completed");
    expect(replayed[0]!.result.unmatchedToolCalls).toBe(0);
    expect(replayed[0]!.result.toolInvocations).toHaveLength(3);
    expect(liveTransformToolCalls).toBe(1);
    expect(liveIndexToolCalls).toBe(1);
    expect(liveIndexSearchCalls).toBe(liveSearchCount);
    expect(liveSkillScriptCalls).toBe(1);
    expect(seenProviderTools).toBe(liveProviderCount);
  });
});
