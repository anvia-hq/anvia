import type {
  CompletionModel,
  CompletionRequest,
  CompletionResponse,
  StreamingCompletionModel,
  Usage,
} from "@anvia/core/completion";
import { EvalOutcome, agentEvalTarget, defineEvalCases, defineMetric } from "@anvia/core/evals";
import { createTool } from "@anvia/core/tool";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  DEFAULT_MAX_SNIPPET_LENGTH,
  DEFAULT_MAX_TOOL_STEPS,
  DEFAULT_MAX_TOOL_TRACE_LENGTH,
  RsiBoundsError,
  createInMemoryRsiStore,
  createRsi,
  defineEvolvableAgent,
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

function createStreamingEchoModel(outputText: string): StreamingCompletionModel {
  const usage = makeUsage(50, 25);
  return {
    provider: "test",
    modelId: "streaming-echo",
    capabilities: {
      streaming: true,
      tools: true,
      toolChoice: true,
      imageInput: false,
      documentInput: false,
      outputSchema: false,
      reasoning: false,
    },
    async completion(): Promise<CompletionResponse> {
      return {
        choice: [{ type: "text", text: outputText }],
        usage,
        rawResponse: {},
      };
    },
    streamCompletion() {
      async function* chunks() {
        yield { type: "text_delta" as const, delta: outputText };
        yield {
          type: "final" as const,
          response: {
            choice: [{ type: "text" as const, text: outputText }],
            usage,
            rawResponse: {},
          },
        };
      }

      return chunks();
    },
  };
}

function createMultiStepToolModel(totalToolCalls: number): CompletionModel {
  let callsIssued = 0;
  return {
    provider: "test",
    modelId: "multi-tool",
    capabilities: {
      streaming: false,
      tools: true,
      toolChoice: true,
      imageInput: false,
      documentInput: false,
      outputSchema: false,
      reasoning: false,
    },
    async completion(_request: CompletionRequest): Promise<CompletionResponse> {
      if (callsIssued < totalToolCalls) {
        callsIssued += 1;
        return {
          choice: [
            {
              type: "tool-call",
              toolCallId: `tc-${callsIssued}`,
              toolName: "fetchChunk",
              input: { index: callsIssued },
            },
          ],
          usage: makeUsage(20, 10),
          rawResponse: {},
        };
      }

      return {
        choice: [{ type: "text", text: "Z".repeat(3_500) }],
        usage: makeUsage(20, 10),
        rawResponse: {},
      };
    },
  };
}

function createMinimalEvalSuite() {
  const cases = defineEvalCases([{ id: "c1", input: "hi", expected: "ok" }]);
  const metric = defineMetric<string, string, boolean, string, "ok">({
    name: "ok",
    dataType: "BOOLEAN",
    evaluate() {
      return EvalOutcome.pass(true);
    },
  });
  return { name: "minimal", cases, metrics: [metric] as const };
}

describe("observer memoryRunId correlation and configurable trace bounds", () => {
  it("exports default trace bound constants", () => {
    expect(DEFAULT_MAX_SNIPPET_LENGTH).toBe(2_000);
    expect(DEFAULT_MAX_TOOL_TRACE_LENGTH).toBe(8_000);
    expect(DEFAULT_MAX_TOOL_STEPS).toBe(50);
  });

  it("correlates memoryRunId with @anvia/core runId for both generate() and stream()", async () => {
    const store = createInMemoryRsiStore();
    const model = createStreamingEchoModel("hello from model");
    const harness = defineEvolvableAgent({
      id: "memory-correlation-agent",
      models: { primary: model },
      evolvable: {
        instructions: { initial: "Be helpful.", maxLength: 500 },
      },
    });
    let idSeq = 0;
    const rsi = createRsi({
      harness,
      store,
      coach: {
        propose: async () => ({
          proposal: { diagnosis: "noop", rationale: "noop", patch: {} },
        }),
      },
      evals: {
        suite: createMinimalEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
      },
      idGenerator: () => `id-${++idSeq}`,
    });

    const genOutcome = await rsi.generate({
      prompt: "Generate once",
      sessionId: "sess-1",
    });
    const genRecord = await store.getRun(genOutcome.rsi.runId);
    expect(genRecord).toBeDefined();
    expect(genRecord?.runId).toBe(genOutcome.runId);
    expect(genRecord?.memoryRunId).toBe(genOutcome.runId);

    const streamHandle = await rsi.stream({
      prompt: "Stream once",
      sessionId: "sess-2",
    });
    const streamOutcome = await streamHandle.stream.result;
    const streamRecord = await store.getRun(streamHandle.rsi.runId);

    expect(streamRecord).toBeDefined();
    expect(streamRecord?.runId).toBe(streamHandle.rsi.runId);
    expect(streamRecord?.memoryRunId).toBe(streamOutcome.runId);
    expect(streamRecord?.runId).not.toBe(streamRecord?.memoryRunId);
  });

  it("respects configurable maxToolSteps, maxSnippetLength, and maxToolTraceLength", async () => {
    const store = createInMemoryRsiStore();
    const fetchChunk = createTool({
      name: "fetchChunk",
      description: "Returns a chunk.",
      inputSchema: z.object({ index: z.number() }),
      execute: ({ index }) => `chunk-${index}:${"x".repeat(40)}`,
    });
    const model = createMultiStepToolModel(55);
    const harness = defineEvolvableAgent({
      id: "deep-research-agent",
      models: { primary: model },
      tools: [fetchChunk],
      maxTurns: 65,
      evolvable: {
        instructions: { initial: "Research thoroughly.", maxLength: 500 },
      },
    });
    const rsi = createRsi({
      harness,
      store,
      coach: {
        maxToolSteps: 100,
        maxSnippetLength: 5_000,
        maxToolTraceLength: 10_000,
        propose: async () => ({
          proposal: { diagnosis: "noop", rationale: "noop", patch: {} },
        }),
      },
      evals: {
        suite: createMinimalEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
      },
    });

    const longPrompt = `Prompt:${"P".repeat(2_800)}`;
    const outcome = await rsi.generate({ prompt: longPrompt });
    const record = await store.getRun(outcome.rsi.runId);

    expect(record).toBeDefined();
    expect(record?.toolSteps).toHaveLength(55);
    expect(record?.prompt).toBe(longPrompt);
    expect(record?.outputText.length).toBe(3_500);
    expect(record?.traceTruncated).toBeUndefined();
  });

  it("rejects negative or non-integer observer bounds", () => {
    const model = createStreamingEchoModel("ok");
    const harness = defineEvolvableAgent({
      id: "invalid-bounds-agent",
      models: { primary: model },
      evolvable: {
        instructions: { initial: "Init", maxLength: 500 },
      },
    });

    expect(() =>
      createRsi({
        harness,
        coach: {
          maxToolSteps: -1,
          propose: async () => ({
            proposal: { diagnosis: "noop", rationale: "noop", patch: {} },
          }),
        },
        evals: {
          suite: createMinimalEvalSuite(),
          createTarget: (agent) =>
            agentEvalTarget({
              agent,
              output: ({ response }) => response.text,
            }),
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      createRsi({
        harness,
        coach: {
          maxSnippetLength: 12.5,
          propose: async () => ({
            proposal: { diagnosis: "noop", rationale: "noop", patch: {} },
          }),
        },
        evals: {
          suite: createMinimalEvalSuite(),
          createTarget: (agent) =>
            agentEvalTarget({
              agent,
              output: ({ response }) => response.text,
            }),
        },
      }),
    ).toThrow(RsiBoundsError);
  });
});
