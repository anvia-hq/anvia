import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Agent,
  AgentRunCancelledError,
  AssistantContent,
  type CompletionModel,
  type CompletionModelCapabilities,
  type CompletionRequest,
  type CompletionResponse,
  createMiddleware,
  createTool,
  generateCompletion,
  generateImage,
  generateSpeech,
  type ImageGenerationModel,
  type ModelCallOptions,
  type SpeechGenerationModel,
  type StreamingCompletionModel,
  streamCompletion,
  type TranscriptionModel,
  transcribe,
  Usage,
} from "./helpers/imports";

const capabilities: CompletionModelCapabilities = {
  streaming: true,
  tools: true,
  toolChoice: true,
  imageInput: true,
  documentInput: true,
  outputSchema: true,
  reasoning: true,
};

describe("model call cancellation", () => {
  it("passes the caller AbortSignal to direct completion model calls", async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const model: StreamingCompletionModel = {
      provider: "test",
      modelId: "test",
      capabilities,
      async completion(_request, options) {
        signals.push(options?.abortSignal);
        return response("done");
      },
      async *streamCompletion(_request, options) {
        signals.push(options?.abortSignal);
        yield { type: "final", response: response("done") };
      },
    };
    const controller = new AbortController();

    await generateCompletion({ model, prompt: "hello", abortSignal: controller.signal });
    await collect(streamCompletion({ model, prompt: "hello", abortSignal: controller.signal }));

    expect(signals).toEqual([controller.signal, controller.signal]);
  });

  it("passes the caller AbortSignal to all direct media model calls", async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const imageModel: ImageGenerationModel = {
      provider: "test",
      modelId: "test-image",
      async imageGeneration(_request, options) {
        signals.push(options?.abortSignal);
        return { images: [{ data: new Uint8Array([1]) }], rawResponse: {} };
      },
    };
    const speechModel: SpeechGenerationModel = {
      provider: "test",
      modelId: "test-speech",
      async speechGeneration(_request, options) {
        signals.push(options?.abortSignal);
        return { audio: { data: new Uint8Array([1]) }, rawResponse: {} };
      },
    };
    const transcriptionModel: TranscriptionModel = {
      provider: "test",
      modelId: "test-transcription",
      async transcription(_request, options) {
        signals.push(options?.abortSignal);
        return { text: "done", rawResponse: {} };
      },
    };
    const controller = new AbortController();

    await generateImage({ model: imageModel, prompt: "draw", abortSignal: controller.signal });
    await generateSpeech({
      model: speechModel,
      text: "hello",
      voice: "alloy",
      abortSignal: controller.signal,
    });
    await transcribe({
      model: transcriptionModel,
      audio: { data: new Uint8Array([1]), filename: "audio.wav" },
      abortSignal: controller.signal,
    });

    expect(signals).toEqual([controller.signal, controller.signal, controller.signal]);
  });

  it("does not retry a direct call after its signal is aborted", async () => {
    const controller = new AbortController();
    let calls = 0;
    const model: CompletionModel = {
      provider: "test",
      modelId: "test",
      capabilities: { ...capabilities, streaming: false },
      async completion(_request, options) {
        calls += 1;
        expect(options?.abortSignal).toBe(controller.signal);
        controller.abort("stop");
        throw Object.assign(new Error("provider unavailable"), { status: 503 });
      },
    };

    await expect(
      generateCompletion({
        model,
        prompt: "hello",
        abortSignal: controller.signal,
        retries: { maxAttempts: 3, initialDelayMs: 0, maxDelayMs: 0 },
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toBe(1);
  });

  it("normalizes an aborted direct call when retries are disabled", async () => {
    const controller = new AbortController();
    const model: CompletionModel = {
      provider: "test",
      modelId: "test",
      capabilities: { ...capabilities, streaming: false },
      async completion() {
        controller.abort("stop");
        throw Object.assign(new Error("provider unavailable"), { status: 503 });
      },
    };

    await expect(
      generateCompletion({
        model,
        prompt: "hello",
        abortSignal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("normalizes a streamed provider error emitted after abort", async () => {
    const controller = new AbortController();
    const model: StreamingCompletionModel = {
      provider: "test",
      modelId: "test",
      capabilities,
      async completion() {
        return response("done");
      },
      async *streamCompletion() {
        controller.abort("stop");
        yield {
          type: "error",
          error: Object.assign(new Error("provider unavailable"), { status: 503 }),
        };
      },
    };

    const events = await collect(
      streamCompletion({ model, prompt: "hello", abortSignal: controller.signal }),
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "error",
      error: { name: "AbortError" },
    });
  });

  it("links Agent cancellation to providers and never retries the aborted turn", async () => {
    const controller = new AbortController();
    const providerSignals: AbortSignal[] = [];
    let calls = 0;
    const model: CompletionModel = {
      provider: "test",
      modelId: "test",
      capabilities: { ...capabilities, streaming: false },
      async completion(_request, options) {
        calls += 1;

        if (options?.abortSignal !== undefined) providerSignals.push(options.abortSignal);

        controller.abort("caller stopped");
        throw Object.assign(new Error("provider unavailable"), { status: 503 });
      },
    };
    const agent = new Agent({
      id: "cancelled-agent",
      model,
      retries: { maxAttempts: 3, initialDelayMs: 0, maxDelayMs: 0 },
    });

    await expect(
      agent.generate({ prompt: "hello", abortSignal: controller.signal }),
    ).rejects.toBeInstanceOf(AgentRunCancelledError);
    expect(calls).toBe(1);
    expect(providerSignals).toHaveLength(1);
    expect(providerSignals[0]?.aborted).toBe(true);
  });

  it("passes Agent cancellation to active tools", async () => {
    const controller = new AbortController();
    let toolSignal: AbortSignal | undefined;
    let signalReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      signalReady = resolve;
    });
    const tool = createTool({
      name: "wait",
      description: "Wait until cancelled.",
      inputSchema: z.object({}),
      async execute(_input, context) {
        toolSignal = context.abortSignal;
        signalReady();
        await new Promise<void>((_resolve, reject) => {
          context.abortSignal?.addEventListener(
            "abort",
            () => reject(context.abortSignal?.reason),
            {
              once: true,
            },
          );
        });
        return "unexpected";
      },
    });
    const model = new CompletionQueueModel([
      responseWithContent([AssistantContent.toolCall("call_1", "wait", {})]),
    ]);
    const agent = new Agent({ id: "tool-agent", model, tools: [tool] });

    const pending = agent.generate({ prompt: "wait", abortSignal: controller.signal });
    await ready;
    controller.abort("caller stopped");

    await expect(pending).rejects.toBeInstanceOf(AgentRunCancelledError);
    expect(toolSignal?.aborted).toBe(true);
  });

  it("aborts promptly when a tool ignores abortSignal without swallowing the abort as a tool error", async () => {
    const controller = new AbortController();
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    let onToolFinishCalled = false;
    let onToolOutputCalled = false;
    const hangingTool = createTool({
      name: "hang",
      description: "Never settles on its own.",
      inputSchema: z.object({}),
      async execute() {
        started();
        return await new Promise<string>(() => undefined);
      },
    });
    const model = new CompletionQueueModel([
      responseWithContent([AssistantContent.toolCall("call_1", "hang", {})]),
      response("should never run"),
    ]);
    const agent = new Agent({
      id: "hanging-tool-agent",
      model,
      tools: [hangingTool],
      lifecycle: {
        onToolFinish() {
          onToolFinishCalled = true;
        },
      },
      middlewares: [
        createMiddleware({
          onToolOutput() {
            onToolOutputCalled = true;
            return undefined;
          },
        }),
      ],
    });

    const pending = agent.generate({ prompt: "hang", abortSignal: controller.signal });
    await ready;
    controller.abort("caller stopped");

    await expect(pending).rejects.toBeInstanceOf(AgentRunCancelledError);
    expect(onToolFinishCalled).toBe(false);
    expect(onToolOutputCalled).toBe(false);
  });

  it("propagates abort when a tool rejects after abort instead of returning an error tool result", async () => {
    const controller = new AbortController();
    let onToolFinishCalled = false;
    let onToolOutputCalled = false;
    const tool = createTool({
      name: "fail_on_abort",
      description: "Rejects once aborted.",
      inputSchema: z.object({}),
      async execute() {
        controller.abort("caller stopped");
        throw new Error("socket closed");
      },
    });
    const model = new CompletionQueueModel([
      responseWithContent([AssistantContent.toolCall("call_1", "fail_on_abort", {})]),
      response("should never run"),
    ]);
    const agent = new Agent({
      id: "abort-tool-agent",
      model,
      tools: [tool],
      lifecycle: {
        onToolFinish() {
          onToolFinishCalled = true;
        },
      },
      middlewares: [
        createMiddleware({
          onToolOutput() {
            onToolOutputCalled = true;
            return undefined;
          },
        }),
      ],
    });

    await expect(
      agent.generate({ prompt: "go", abortSignal: controller.signal }),
    ).rejects.toBeInstanceOf(AgentRunCancelledError);
    expect(onToolFinishCalled).toBe(false);
    expect(onToolOutputCalled).toBe(false);
  });

  it("does not emit tool_result when aborted during tool output finalization", async () => {
    const controller = new AbortController();
    const tool = createTool({
      name: "quick",
      description: "Returns quickly.",
      inputSchema: z.object({}),
      async execute() {
        return "ok";
      },
    });
    const model: StreamingCompletionModel = {
      provider: "test",
      modelId: "test",
      capabilities,
      async completion() {
        return response("unused");
      },
      async *streamCompletion() {
        yield {
          type: "final",
          response: responseWithContent([AssistantContent.toolCall("call_1", "quick", {})]),
        };
      },
    };
    const observerEvents: string[] = [];
    const agent = new Agent({
      id: "finalize-abort-agent",
      model,
      tools: [tool],
      observability: {
        observers: {
          test: {
            startRun() {
              return {
                end() {},
                error() {},
                startTool() {
                  return {
                    end() {
                      observerEvents.push("tool_end");
                    },
                    error() {
                      observerEvents.push("tool_error");
                    },
                  };
                },
              };
            },
          },
        },
      },
      middlewares: [
        createMiddleware({
          onToolOutput() {
            controller.abort("caller stopped");
            return undefined;
          },
        }),
      ],
    });

    const events = await collect(agent.stream({ prompt: "go", abortSignal: controller.signal }));
    expect(events.map((event) => event.type)).not.toContain("tool_result");
    expect(observerEvents).toEqual(["tool_error"]);
    expect(events.at(-1)).toMatchObject({
      type: "error",
      error: expect.any(AgentRunCancelledError),
    });
  });

  it("does not invoke tool execution when aborted before tool start", async () => {
    const controller = new AbortController();
    let executed = false;
    const tool = createTool({
      name: "side_effect",
      description: "Should not run after abort.",
      inputSchema: z.object({}),
      async execute() {
        executed = true;
        return "ran";
      },
    });
    const model = new CompletionQueueModel([
      responseWithContent([AssistantContent.toolCall("call_1", "side_effect", {})]),
    ]);
    const agent = new Agent({
      id: "pre-abort-tool-agent",
      model,
      tools: [tool],
      middlewares: [
        createMiddleware({
          onToolInput() {
            controller.abort("caller stopped");
            return undefined;
          },
        }),
      ],
    });

    await expect(
      agent.generate({ prompt: "go", abortSignal: controller.signal }),
    ).rejects.toBeInstanceOf(AgentRunCancelledError);
    expect(executed).toBe(false);
  });

  it("ignores late stream events emitted by a lingering tool after abort", async () => {
    const controller = new AbortController();
    let emitLate!: () => Promise<void>;
    let ready!: () => void;
    const started = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const observerStreamEvents: unknown[] = [];
    const lingeringTool = createTool({
      name: "linger",
      description: "Emits after abort.",
      inputSchema: z.object({}),
      async execute(_input, context) {
        emitLate = async () => {
          await context.emitStreamEvent?.({
            agentId: "child",
            event: { type: "text_delta", turn: 1, delta: "late" },
          });
        };
        ready();
        return await new Promise<string>(() => undefined);
      },
    });
    const model = new CompletionQueueModel([
      responseWithContent([AssistantContent.toolCall("call_1", "linger", {})]),
    ]);
    const agent = new Agent({
      id: "lingering-tool-agent",
      model,
      tools: [lingeringTool],
      observability: {
        observers: {
          test: {
            startRun() {
              return {
                end() {},
                error() {},
                startTool() {
                  return {
                    end() {},
                    error() {},
                    streamEvent(args) {
                      observerStreamEvents.push(args.event);
                    },
                  };
                },
              };
            },
          },
        },
      },
    });

    const pending = agent.generate({ prompt: "go", abortSignal: controller.signal });
    await started;
    controller.abort("caller stopped");
    await expect(pending).rejects.toBeInstanceOf(AgentRunCancelledError);

    await emitLate();
    expect(observerStreamEvents).toEqual([]);
  });
});

class CompletionQueueModel implements CompletionModel {
  readonly provider = "test";
  readonly modelId = "test";
  readonly capabilities = { ...capabilities, streaming: false };

  constructor(private readonly responses: CompletionResponse[]) {}

  async completion(
    _request: CompletionRequest,
    _options?: ModelCallOptions,
  ): Promise<CompletionResponse> {
    const next = this.responses.shift();

    if (next === undefined) throw new Error("No queued response.");

    return next;
  }
}

function response(text: string): CompletionResponse {
  return responseWithContent([AssistantContent.text(text)]);
}

function responseWithContent(choice: CompletionResponse["choice"]): CompletionResponse {
  return { choice, usage: Usage.empty(), rawResponse: {} };
}

async function collect<T>(events: AsyncIterable<T>): Promise<T[]> {
  const values: T[] = [];
  for await (const event of events) values.push(event);
  return values;
}
