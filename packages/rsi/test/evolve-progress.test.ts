import type {
  CompletionModel,
  CompletionRequest,
  CompletionResponse,
  Usage,
} from "@anvia/core/completion";
import { EvalOutcome, agentEvalTarget, defineEvalCases, defineMetric } from "@anvia/core/evals";
import { createTool } from "@anvia/core/tool";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createInMemoryRsiStore,
  createRsi,
  defineEvolvableAgent,
  type RsiEvolveProgressEvent,
} from "../src/index.js";

function makeUsage(inputTokens: number, outputTokens: number): Usage {
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    cachedInputTokens: 0,
    cacheCreationInputTokens: 0,
  };
}

function createOrderModel(): CompletionModel {
  return {
    provider: "test",
    modelId: "progress-model",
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
      const knowsIso = (request.instructions ?? "").includes("YYYY-MM-DD");
      const hasToolResult = request.chatHistory.some((msg) => msg.role === "tool");

      if (!hasToolResult) {
        return {
          choice: [
            {
              type: "tool-call",
              toolCallId: "tc-1",
              toolName: "lookup",
              input: { date: knowsIso ? "2026-11-24" : "bad-date" },
            },
          ],
          usage: makeUsage(40, 20),
          rawResponse: {},
        };
      }

      const lastMsg = request.chatHistory.at(-1);
      const toolText =
        lastMsg?.role === "tool"
          ? lastMsg.content
              .map((part) => (part.type === "tool-result" ? JSON.stringify(part.output) : ""))
              .join("")
          : "";

      return {
        choice: [{ type: "text", text: `RESULT:${toolText}` }],
        usage: makeUsage(40, 20),
        rawResponse: {},
      };
    },
  };
}

function createHarness() {
  const lookup = createTool({
    name: "lookup",
    description: "Look up an order.",
    inputSchema: z.object({ date: z.string() }),
    execute: ({ date }) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new Error("Expected YYYY-MM-DD");
      }

      return `ORDER-42:${date}`;
    },
  });

  return defineEvolvableAgent({
    id: "progress-agent",
    models: { primary: createOrderModel() },
    tools: [lookup],
    evolvable: {
      instructions: { initial: "Look up orders.", maxLength: 1_000 },
    },
  });
}

describe("evolve() lifecycle progress callbacks", () => {
  it("emits ordered progress events across triage, coach, static eval, replay eval, and decision", async () => {
    const store = createInMemoryRsiStore();
    const suiteProgressTypes: string[] = [];
    const cases = defineEvalCases([
      { id: "case-1", input: "Find order A", expected: "ORDER-42" },
      { id: "case-2", input: "Find order B", expected: "ORDER-42" },
    ]);
    const metric = defineMetric<string, string, boolean, string, "contains_order">({
      name: "contains_order",
      dataType: "BOOLEAN",
      evaluate({ output, case: testCase }) {
        return output.includes(testCase.expected ?? "")
          ? EvalOutcome.pass(true)
          : EvalOutcome.fail(false);
      },
    });
    const rsi = createRsi({
      harness: createHarness(),
      store,
      coach: {
        minFailedRunsToTrigger: 2,
        propose: async () => ({
          proposal: {
            diagnosis: "Agent passed non-ISO dates.",
            rationale: "Require YYYY-MM-DD dates in instructions.",
            patch: { instructions: "Always pass YYYY-MM-DD dates to lookup." },
          },
          usage: makeUsage(500, 100),
        }),
      },
      evals: {
        suite: {
          name: "static-regression",
          cases,
          metrics: [metric] as const,
          onProgress: (ev) => {
            suiteProgressTypes.push(ev.type);
          },
        },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "contains_order", minQualityDelta: 0.5 },
        replay: {
          enabled: true,
          stub: {
            matchMode: "exact_then_sequential",
            onUnmatched: "fallback",
            fallback: () => "ORDER-42:2026-11-24",
          },
        },
      },
      rollout: { mode: "manual" },
    });

    const r1 = await rsi.generate({ prompt: "Find order 1" });
    const r2 = await rsi.generate({ prompt: "Find order 2" });
    await rsi.recordFeedback(r1.rsi.runId, { score: 0 });
    await rsi.recordFeedback(r2.rsi.runId, { score: 0 });

    const events: RsiEvolveProgressEvent[] = [];
    const cycle = await rsi.evolve({
      onProgress: (event) => {
        events.push(event);
      },
    });

    expect(cycle.status).toBe("pending_approval");
    expect(suiteProgressTypes.length).toBeGreaterThan(0);

    const phases = events.map((event) => event.phase);
    expect(phases[0]).toBe("triaging");
    expect(phases[1]).toBe("coaching");
    expect(phases.at(-1)).toBe("decided");

    const staticBaseline = events.filter(
      (event): event is Extract<RsiEvolveProgressEvent, { readonly phase: "evaluating_static" }> =>
        event.phase === "evaluating_static" && event.target === "baseline",
    );
    const staticCandidate = events.filter(
      (event): event is Extract<RsiEvolveProgressEvent, { readonly phase: "evaluating_static" }> =>
        event.phase === "evaluating_static" && event.target === "candidate",
    );
    expect(staticBaseline.map((event) => event.completed)).toEqual([0, 1, 2]);
    expect(staticCandidate.map((event) => event.completed)).toEqual([0, 1, 2]);
    expect(staticCandidate.at(-1)?.total).toBe(2);

    const replayBaseline = events.filter(
      (event): event is Extract<RsiEvolveProgressEvent, { readonly phase: "evaluating_replay" }> =>
        event.phase === "evaluating_replay" && event.target === "baseline",
    );
    const replayCandidate = events.filter(
      (event): event is Extract<RsiEvolveProgressEvent, { readonly phase: "evaluating_replay" }> =>
        event.phase === "evaluating_replay" && event.target === "candidate",
    );
    expect(replayBaseline.map((event) => event.completed)).toEqual([0, 1, 2]);
    expect(replayCandidate.map((event) => event.completed)).toEqual([0, 1, 2]);
    expect(replayCandidate.at(-1)?.runId).toBeDefined();

    const decided = events.at(-1);
    expect(decided?.phase).toBe("decided");

    if (decided?.phase === "decided") {
      expect(decided.status).toBe("pending_approval");
      expect(decided.candidateRevisionId).toBe(cycle.candidateRevisionId);
    }

    await rsi.reject(cycle.candidateRevisionId!, "Test second cycle cache hit.");
    const r3 = await rsi.generate({ prompt: "Find order 3" });
    const r4 = await rsi.generate({ prompt: "Find order 4" });
    await rsi.recordFeedback(r3.rsi.runId, { score: 0 });
    await rsi.recordFeedback(r4.rsi.runId, { score: 0 });

    const secondEvents: RsiEvolveProgressEvent[] = [];
    await rsi.evolve({
      onProgress: (event) => {
        secondEvents.push(event);
      },
    });
    const cachedStaticBaseline = secondEvents.find(
      (event) => event.phase === "evaluating_static" && event.target === "baseline",
    );
    expect(cachedStaticBaseline?.phase).toBe("evaluating_static");

    if (cachedStaticBaseline?.phase === "evaluating_static") {
      expect(cachedStaticBaseline.cached).toBe(true);
      expect(cachedStaticBaseline.completed).toBe(2);
      expect(cachedStaticBaseline.total).toBe(2);
    }
  });

  it("emits triaging and decided on skipped cycles and isolates throwing onProgress callbacks", async () => {
    const store = createInMemoryRsiStore();
    const cases = defineEvalCases([{ id: "c1", input: "Find order", expected: "ORDER-42" }]);
    const metric = defineMetric<string, string, boolean, string, "ok">({
      name: "ok",
      dataType: "BOOLEAN",
      evaluate() {
        return EvalOutcome.pass(true);
      },
    });
    const rsi = createRsi({
      harness: createHarness(),
      store,
      coach: {
        minFailedRunsToTrigger: 3,
        propose: async () => ({
          proposal: { diagnosis: "noop", rationale: "noop", patch: {} },
        }),
      },
      evals: {
        suite: { name: "minimal", cases, metrics: [metric] as const },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
      },
    });

    const skippedEvents: RsiEvolveProgressEvent[] = [];
    const skipped = await rsi.evolve({
      onProgress: (event) => {
        skippedEvents.push(event);
      },
    });
    expect(skipped.status).toBe("skipped");
    expect(skippedEvents.map((event) => event.phase)).toEqual(["triaging", "decided"]);

    const resilient = await rsi.evolve({
      onProgress: () => {
        throw new Error("Callback sink offline");
      },
    });
    expect(resilient.status).toBe("skipped");
  });
});
