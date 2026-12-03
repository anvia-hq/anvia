import { Agent } from "@anvia/core/agent";
import {
  type CompletionModelStreamEvent,
  type CompletionRequest,
  type CompletionResponse,
  type ModelCallOptions,
  type StreamingCompletionModel,
  Usage,
} from "@anvia/core/completion";
import { createTool } from "@anvia/core/tool";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AssistantContent, Message } from "../../core/test/helpers/imports";
import { createInMemoryStudioStore, Studio } from "../src/index";
import { observeStores, StudioObservabilityHub } from "../src/runtime/observability";
import type { StudioSessionStore } from "../src/types";

const TEST_CAPABILITIES = {
  streaming: true,
  tools: true,
  toolChoice: true,
  imageInput: false,
  documentInput: false,
  outputSchema: false,
  reasoning: false,
  providerTools: false,
};

class BlockingStreamModel implements StreamingCompletionModel {
  readonly provider = "test";
  readonly modelId = "blocking-stream";
  readonly capabilities = TEST_CAPABILITIES;

  aborted = false;
  release?: () => void;

  async completion(
    _request: CompletionRequest,
    options?: ModelCallOptions,
  ): Promise<CompletionResponse> {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        this.aborted = true;
        reject(new Error("Aborted"));
      };

      if (options?.abortSignal?.aborted) {
        onAbort();
        return;
      }

      options?.abortSignal?.addEventListener("abort", onAbort, { once: true });
      this.release = () => {
        options?.abortSignal?.removeEventListener("abort", onAbort);
        resolve();
      };
    });
    return {
      choice: [AssistantContent.text("done")],
      usage: Usage.empty(),
      finishReason: "stop",
      rawResponse: {},
    };
  }

  async *streamCompletion(
    _request: CompletionRequest,
    options?: ModelCallOptions,
  ): AsyncIterable<CompletionModelStreamEvent> {
    const signal = options?.abortSignal;
    const onAbort = () => {
      this.aborted = true;
    };

    if (signal?.aborted) {
      this.aborted = true;
      throw new Error("Aborted");
    }

    signal?.addEventListener("abort", onAbort, { once: true });
    yield { type: "text_delta", delta: "start " };
    await new Promise<void>((resolve, reject) => {
      const rejectOnAbort = () => {
        this.aborted = true;
        reject(new Error("Aborted"));
      };

      if (signal?.aborted) {
        rejectOnAbort();
        return;
      }

      signal?.addEventListener("abort", rejectOnAbort, { once: true });
      this.release = () => {
        signal?.removeEventListener("abort", rejectOnAbort);
        resolve();
      };
    });
    yield {
      type: "final",
      response: {
        choice: [AssistantContent.text("start done")],
        usage: Usage.empty(),
        finishReason: "stop",
        rawResponse: {},
      },
    };
  }
}

class ScriptedToolModel implements StreamingCompletionModel {
  readonly provider = "test";
  readonly modelId = "scripted";
  readonly capabilities = TEST_CAPABILITIES;

  private index = 0;

  constructor(private readonly responses: CompletionResponse[]) {}

  async completion(): Promise<CompletionResponse> {
    const next = this.responses[this.index++];

    if (next === undefined) throw new Error("No scripted response left");

    return next;
  }

  async *streamCompletion(): AsyncIterable<CompletionModelStreamEvent> {
    const response = await this.completion();
    for (const part of response.choice) {
      if (part.type === "tool-call") {
        yield { type: "tool_call", toolCall: part };
      } else if (part.type === "text" && part.text.length > 0) {
        yield { type: "text_delta", delta: part.text };
      }
    }
    yield { type: "final", response };
  }
}

async function readJsonlLines(response: Response): Promise<unknown[]> {
  const text = await response.text();
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const parsed = JSON.parse(line) as { type?: string; event?: unknown };
      return parsed.type === "stream_event" && parsed.event !== undefined ? parsed.event : parsed;
    });
}

describe("Studio runtime concurrency, cancellation, and interactions", () => {
  it("releases run lifecycle lease on early stream cancellation so shutdown finishes immediately", async () => {
    const model = new BlockingStreamModel();
    const studio = new Studio([new Agent({ id: "support", model })], { ui: false });

    const response = await studio.fetch(
      new Request("http://localhost:4021/agents/support/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "messages",
          messages: [Message.user("hello")],
          stream: true,
        }),
      }),
    );

    expect(response.status).toBe(200);
    await response.body?.cancel();
    await expect(studio.shutdown({ timeoutMs: 250 })).resolves.toBeUndefined();
  });

  it("aborts the underlying AgentStream when consumer cancels a streaming response", async () => {
    const model = new BlockingStreamModel();
    const studio = new Studio([new Agent({ id: "support", model })], { ui: false });

    const response = await studio.fetch(
      new Request("http://localhost:4021/agents/support/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "messages",
          messages: [Message.user("hello")],
          stream: true,
        }),
      }),
    );
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let seenDelta = false;
    while (!seenDelta) {
      const chunk = await reader.read();

      if (chunk.done) break;

      if (decoder.decode(chunk.value).includes("start ")) {
        seenDelta = true;
      }
    }

    await reader.cancel();
    expect(model.aborted).toBe(true);
    await expect(studio.shutdown({ timeoutMs: 250 })).resolves.toBeUndefined();
  });

  it("rejects concurrent runs on the same sessionId with 409 Conflict", async () => {
    const model = new BlockingStreamModel();
    const studio = new Studio([new Agent({ id: "support", model })], { ui: false });

    const sessionRes = await studio.fetch(
      new Request("http://localhost:4021/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "support" }),
      }),
    );
    const session = (await sessionRes.json()) as { id: string };

    const first = studio.fetch(
      new Request("http://localhost:4021/agents/support/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "messages",
          sessionId: session.id,
          messages: [Message.user("first")],
        }),
      }),
    );

    while (model.release === undefined) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    const second = await studio.fetch(
      new Request("http://localhost:4021/agents/support/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "messages",
          sessionId: session.id,
          messages: [Message.user("second")],
        }),
      }),
    );
    expect(second.status).toBe(409);

    model.release();
    expect((await first).status).toBe(200);
  });

  it("isolates interactions by Studio uniquified agentId and resolves streaming session transcript", async () => {
    const tool = createTool({
      name: "issue_refund",
      description: "Issue a refund",
      inputSchema: z.object({ amount: z.number() }),
      requiresApproval: true,
      execute: async ({ amount }) => `refunded:${amount}`,
    });
    const makeModel = () =>
      new ScriptedToolModel([
        {
          choice: [AssistantContent.toolCall("fc_1", "issue_refund", { amount: 10 }, "call_1")],
          usage: Usage.empty(),
          finishReason: "tool-calls",
          rawResponse: {},
        },
        {
          choice: [AssistantContent.text("Refund complete")],
          usage: Usage.empty(),
          finishReason: "stop",
          rawResponse: {},
        },
      ]);

    const agent1 = new Agent({ id: "support", model: makeModel(), tools: [tool] });
    const agent2 = new Agent({ id: "support", model: makeModel(), tools: [tool] });
    const studio = new Studio([agent1, agent2], { ui: false });

    const sessionRes = await studio.fetch(
      new Request("http://localhost:4021/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agentId: "support-2" }),
      }),
    );
    const session = (await sessionRes.json()) as { id: string };

    const suspendRes = await studio.fetch(
      new Request("http://localhost:4021/agents/support-2/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "messages",
          sessionId: session.id,
          messages: [Message.user("refund me")],
          stream: true,
        }),
      }),
    );
    expect(suspendRes.status).toBe(200);
    const suspendEvents = await readJsonlLines(suspendRes);
    const interactionEvent = suspendEvents.find(
      (event): event is { type: string; interaction: { id: string } } =>
        typeof event === "object" &&
        event !== null &&
        (event as { type?: string }).type === "interaction",
    );
    expect(suspendEvents).toContainEqual(expect.objectContaining({ type: "interaction" }));
    expect(interactionEvent).toBeDefined();

    const wrongAgent = await studio.fetch(
      new Request("http://localhost:4021/agents/support/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "interaction_response",
          interactionId: interactionEvent!.interaction.id,
          response: {
            type: "tool-approval",
            approved: true,
          },
          stream: true,
        }),
      }),
    );
    expect(wrongAgent.status).toBe(404);

    const resumeRes = await studio.fetch(
      new Request("http://localhost:4021/agents/support-2/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "interaction_response",
          interactionId: interactionEvent!.interaction.id,
          response: {
            type: "tool-approval",
            approved: true,
          },
          stream: true,
        }),
      }),
    );
    expect(resumeRes.status).toBe(200);
    await readJsonlLines(resumeRes);

    const loadedSession = (await (
      await studio.fetch(new Request(`http://localhost:4021/sessions/${session.id}`))
    ).json()) as {
      transcript: Array<{
        kind: string;
        role?: string;
        text?: string;
        toolName?: string;
        result?: string;
        approval?: { status: string };
      }>;
    };
    const userEntries = loadedSession.transcript.filter(
      (entry) => entry.kind === "message" && entry.role === "user",
    );
    expect(userEntries).toHaveLength(1);
    const toolEntries = loadedSession.transcript.filter((entry) => entry.kind === "tool");
    expect(toolEntries).toHaveLength(1);
    expect(toolEntries[0]).toMatchObject({
      toolName: "issue_refund",
      approval: { status: "approved" },
      result: "refunded:10",
    });
  });

  it("closes /observability/events streams on studio.close() and preserves private-field getters on observed stores", async () => {
    const studio = new Studio([], { ui: false });
    const response = await studio.fetch(new Request("http://localhost:4021/observability/events"));
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();

    studio.close();
    const result = await reader.read();
    expect(result.done).toBe(true);

    class PrivateGetterStore {
      readonly #label = "private-ok";
      private readonly base = createInMemoryStudioStore();

      get customLabel(): string {
        return this.#label;
      }

      load = this.base.load.bind(this.base);
      append = this.base.append.bind(this.base);
      clear = this.base.clear.bind(this.base);
      listSessions = this.base.listSessions.bind(this.base);
      createSession = this.base.createSession.bind(this.base);
      getSession = this.base.getSession.bind(this.base);
      saveSessionRunTranscript = this.base.saveSessionRunTranscript.bind(this.base);
      recordError = this.base.recordError!.bind(this.base);
    }

    const customStore = new PrivateGetterStore();
    const observed = observeStores(
      { sessions: customStore as unknown as StudioSessionStore },
      new StudioObservabilityHub(),
    );
    expect((observed.sessions as unknown as PrivateGetterStore).customLabel).toBe("private-ok");
  });
});
