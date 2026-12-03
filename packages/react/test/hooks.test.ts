// @vitest-environment happy-dom
import {
  CLIENT_STREAM_PROTOCOL,
  type ClientCompletionRequest,
  type ClientStream,
  type ClientStreamEvent,
  type ClientStreamRequest,
  type ClientTransport,
  createDirectClientTransport,
  uiMessagesToMessages,
} from "@anvia/client";
import type { Message } from "@anvia/core/completion";
import type { ContextBreakdown } from "@anvia/core/context";
import type { MemoryCompactionMessage } from "@anvia/core/memory";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import * as publicReact from "../src";
import { useChat, useCompletion } from "../src";
import { saveChatResumeState } from "../src/resume";

declare const incompatibleTransport: ClientTransport<{ query: number }>;
declare const chatTransport: ClientTransport<ClientStreamRequest>;
type AppMetadata = { tenantId: string };
type AppData = { progress: { completed: number; total: number } };
declare const typedChatTransport: ClientTransport<ClientStreamRequest, AppData, AppMetadata>;

function CompileTransportBoundary() {
  // @ts-expect-error Chat transports must accept ClientStreamRequest.
  useChat({ transport: incompatibleTransport });
  // @ts-expect-error Completion transports must accept ClientCompletionRequest.
  useCompletion({ transport: incompatibleTransport });
  // @ts-expect-error React does not own endpoint-based chat transport configuration.
  useChat({ endpoint: "/api/chat" });
  // @ts-expect-error React does not own endpoint-based completion transport configuration.
  useCompletion({ endpoint: "/api/completion" });
  const chat = useChat({ transport: chatTransport });
  // @ts-expect-error send() was removed in favor of sendMessage().
  chat.send({ text: "hello" });
  // @ts-expect-error reset() does not replace the transcript.
  chat.reset([]);
  // @ts-expect-error Tool approvals use the unified interaction response method.
  chat.approveTool({ approvalId: "approval_1" });
  // @ts-expect-error Tool questions use the unified interaction response method.
  chat.answerToolQuestion({ questionId: "question_1", answers: [] });
  const typedChat = useChat({
    transport: typedChatTransport,
    onEvent(event) {
      if (event.type === "data") {
        const completed: number = event.data.completed;
        void completed;
        // @ts-expect-error Custom data remains typed through React events.
        const invalid: string = event.data.completed;
        void invalid;
      }
    },
  });
  void typedChat.sendMessage({ text: "hello", metadata: { tenantId: "acme" } });
  // @ts-expect-error Transport metadata remains typed through sendMessage().
  void typedChat.sendMessage({ text: "hello", metadata: { tenantId: 42 } });
  const metadata: AppMetadata | undefined = typedChat.messages[0]?.metadata;
  void metadata;
  return null;
}
void CompileTransportBoundary;

describe("public boundary", () => {
  it("hydrates generation usage from memory into replayed UI messages", () => {
    const usage = {
      inputTokens: 8,
      outputTokens: 2,
      totalTokens: 10,
      cachedInputTokens: 1,
      cacheCreationInputTokens: 0,
    };
    const message = {
      role: "assistant",
      content: [{ type: "text", text: "Stored" }],
      metadata: {
        anvia: {
          generation: { provider: "test", modelId: "test-model", usage },
        },
      },
    } satisfies Message;

    expect(publicReact.initialMessagesFromMemory([message])[0]?.generation?.usage).toEqual(usage);
  });

  it("does not reuse an older context usage when the latest stored generation omits it", () => {
    const contextUsage = {
      model: { modelId: "known-model", context: { contextWindow: 100 } },
      usedTokens: 40,
      remainingTokens: 60,
      usedPercent: 40,
      remainingPercent: 60,
    };
    const stored = publicReact.initialMessagesFromMemory([
      {
        role: "assistant",
        content: [{ type: "text", text: "Known" }],
        metadata: {
          anvia: {
            generation: {
              provider: "test",
              modelId: "known-model",
              usage: {
                inputTokens: 30,
                outputTokens: 10,
                totalTokens: 40,
                cachedInputTokens: 0,
                cacheCreationInputTokens: 0,
              },
              contextUsage,
            },
          },
        },
      },
      {
        role: "assistant",
        content: [{ type: "text", text: "Unknown" }],
        metadata: {
          anvia: {
            generation: {
              provider: "test",
              modelId: "unknown-model",
              usage: {
                inputTokens: 5,
                outputTokens: 1,
                totalTokens: 6,
                cachedInputTokens: 0,
                cacheCreationInputTokens: 0,
              },
            },
          },
        },
      },
    ]);
    const transport = createDirectClientTransport({ handler: () => events([]) });
    const { result } = renderHook(() => useChat({ transport, initialMessages: stored }));

    expect(result.current.contextUsage).toBeUndefined();
    expect(result.current.contextBreakdown).toBeUndefined();
  });

  it("tracks contextBreakdown from hydrated messages, stream events, and reset", async () => {
    const initialBreakdown = {
      segments: [{ id: "instructions" as const, tokens: 20, characters: 80, items: 1 }],
      estimatedTokens: 20,
      reportedInputTokens: 20,
    };
    const nextBreakdown = {
      segments: [
        { id: "instructions" as const, tokens: 20, characters: 80, items: 1 },
        { id: "skills" as const, tokens: 30, characters: 120, items: 2 },
        { id: "mcpTools" as const, tokens: 10, characters: 40, items: 1 },
      ],
      estimatedTokens: 60,
      reportedInputTokens: 60,
    };
    const stored = publicReact.initialMessagesFromMemory([
      {
        role: "assistant",
        content: [{ type: "text", text: "Earlier" }],
        metadata: {
          anvia: {
            generation: {
              provider: "test",
              modelId: "test-model",
              usage: {
                inputTokens: 20,
                outputTokens: 5,
                totalTokens: 25,
                cachedInputTokens: 0,
                cacheCreationInputTokens: 0,
              },
              contextBreakdown: initialBreakdown,
            },
          },
        },
      },
    ]);
    const transport = createDirectClientTransport({
      handler: () =>
        events([
          { type: "run_start", runId: "run_1", source: "agent" },
          { type: "message_start", runId: "run_1", messageId: "msg_2", role: "assistant" },
          { type: "text_delta", runId: "run_1", messageId: "msg_2", partId: "p_1", delta: "Ok" },
          {
            type: "message_end",
            runId: "run_1",
            messageId: "msg_2",
            contextBreakdown: nextBreakdown,
          },
          {
            type: "run_end",
            runId: "run_1",
            status: "completed",
            contextBreakdown: nextBreakdown,
          },
        ]),
    });
    const { result } = renderHook(() => useChat({ transport, initialMessages: stored }));

    expect(result.current.contextBreakdown).toEqual(initialBreakdown);

    await act(async () => {
      await result.current.sendMessage({ text: "Next" });
    });

    expect(result.current.contextBreakdown).toEqual(nextBreakdown);
    expect(result.current.messages.at(-1)?.generation?.contextBreakdown).toEqual(nextBreakdown);

    act(() => {
      result.current.reset();
    });

    expect(result.current.contextBreakdown).toBeUndefined();
  });

  it("ignores scoped child agent events when tracking parent contextUsage and contextBreakdown", async () => {
    const parentBreakdown: ContextBreakdown = {
      segments: [{ id: "instructions", tokens: 80, characters: 320, items: 1 }],
      estimatedTokens: 80,
      reportedInputTokens: 80,
    };
    const childBreakdown: ContextBreakdown = {
      segments: [{ id: "skills", tokens: 12, characters: 48, items: 1 }],
      estimatedTokens: 12,
      reportedInputTokens: 12,
    };
    const parentUsage = {
      model: { modelId: "parent-model", context: { contextWindow: 1_000 } },
      usedTokens: 80,
      remainingTokens: 920,
      usedPercent: 8,
      remainingPercent: 92,
    };
    const childUsage = {
      model: { modelId: "child-model", context: { contextWindow: 100 } },
      usedTokens: 12,
      remainingTokens: 88,
      usedPercent: 12,
      remainingPercent: 88,
    };
    const transport = createDirectClientTransport({
      handler: () =>
        events([
          { type: "run_start", runId: "run_1", source: "agent" },
          {
            type: "message_start",
            runId: "run_1",
            messageId: "assistant_1",
            role: "assistant",
          },
          {
            type: "message_end",
            runId: "run_1",
            messageId: "assistant_1",
            contextUsage: parentUsage,
            contextBreakdown: parentBreakdown,
          },
          {
            type: "message_end",
            runId: "run_1",
            messageId: "child_assistant_1",
            scope: { parentToolCallId: "call_sub", agentId: "child" },
            contextUsage: childUsage,
            contextBreakdown: childBreakdown,
          },
          {
            type: "run_end",
            runId: "run_1",
            status: "completed",
            scope: { parentToolCallId: "call_sub", agentId: "child" },
            contextUsage: childUsage,
            contextBreakdown: childBreakdown,
          },
        ]),
    });

    const { result } = renderHook(() => useChat({ transport }));

    await act(async () => {
      await result.current.sendMessage({ text: "Delegate" });
    });

    expect(result.current.contextUsage).toEqual(parentUsage);
    expect(result.current.contextBreakdown).toEqual(parentBreakdown);
  });

  it("ignores scoped child error, runUsage, interactions, and waiting transitions while still retaining events", async () => {
    const onError = vi.fn();
    const observedEvents: ClientStreamEvent[] = [];
    const childUsage = {
      inputTokens: 12,
      outputTokens: 8,
      totalTokens: 20,
      cachedInputTokens: 0,
      cacheCreationInputTokens: 0,
    };
    const transport = createDirectClientTransport({
      handler: () =>
        events([
          { type: "run_start", runId: "run_1", source: "agent" },
          {
            type: "message_start",
            runId: "run_1",
            messageId: "assistant_1",
            role: "assistant",
          },
          {
            type: "interaction",
            runId: "run_1",
            scope: { parentToolCallId: "call_sub", agentId: "child" },
            interaction: {
              type: "tool-approval",
              id: "child_interaction_1",
              toolName: "child_tool",
              toolCallId: "child_call_1",
              internalCallId: "child_internal_1",
              input: {},
            },
          },
          {
            type: "error",
            runId: "run_1",
            scope: { parentToolCallId: "call_sub", agentId: "child" },
            error: { name: "Error", message: "child failure" },
            usage: childUsage,
          },
          {
            type: "run_end",
            runId: "run_1",
            status: "suspended",
            scope: { parentToolCallId: "call_sub", agentId: "child" },
            usage: childUsage,
          },
          {
            type: "text_delta",
            runId: "run_1",
            messageId: "assistant_1",
            partId: "text_1",
            delta: "Recovered",
          },
        ]),
    });

    const { result } = renderHook(() =>
      useChat({
        transport,
        onError,
        onEvent: (event) => observedEvents.push(event),
      }),
    );

    await act(async () => {
      await result.current.sendMessage({ text: "Delegate" });
    });

    expect(result.current.status).toBe("ready");
    expect(result.current.error).toBeUndefined();
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.runUsage).toBeUndefined();
    expect(result.current.interactions.pending).toEqual([]);
    expect(result.current.text).toBe("Recovered");
    expect(observedEvents.some((event) => event.scope?.parentToolCallId === "call_sub")).toBe(true);
    expect(
      result.current.events.some((event) => event.scope?.parentToolCallId === "call_sub"),
    ).toBe(true);
  });

  it("settles in-flight tool parts to replay-safe AbortError parts when stop() is called", async () => {
    let releaseStream!: () => void;
    const holdStream = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    const transport = createDirectClientTransport({
      handler: ({ abortSignal }) => ({
        async *[Symbol.asyncIterator]() {
          yield { type: "run_start", runId: "run_1", source: "agent" };
          yield {
            type: "message_start",
            runId: "run_1",
            messageId: "assistant_1",
            role: "assistant",
          };
          yield {
            type: "tool_call_start",
            runId: "run_1",
            messageId: "assistant_1",
            partId: "tool_unnamed",
            toolCallId: "call_0",
          };
          yield {
            type: "tool_call_start",
            runId: "run_1",
            messageId: "assistant_1",
            partId: "tool_streaming",
            toolCallId: "call_1",
            toolName: "search",
          };
          yield {
            type: "tool_call_delta",
            runId: "run_1",
            messageId: "assistant_1",
            partId: "tool_streaming",
            toolCallId: "call_1",
            toolName: "search",
            delta: '{"query":"anv',
            mode: "append",
          };
          yield {
            type: "tool_call_end",
            runId: "run_1",
            messageId: "assistant_1",
            partId: "tool_ready",
            toolCallId: "call_2",
            toolName: "lookup",
            input: { id: 1 },
          };
          await new Promise<void>((resolve) => {
            abortSignal?.addEventListener("abort", () => resolve(), { once: true });
            void holdStream.then(resolve);
          });
        },
      }),
    });

    const { result } = renderHook(() => useChat({ transport }));

    let pendingSend!: Promise<void>;
    act(() => {
      pendingSend = result.current.sendMessage({ text: "Run tools" });
    });

    await waitFor(() => {
      const assistant = result.current.messages.at(-1);
      expect(assistant?.role).toBe("assistant");
      expect(assistant?.parts).toHaveLength(3);
    });

    act(() => {
      result.current.stop();
    });
    releaseStream();
    await act(async () => {
      await pendingSend;
    });

    expect(result.current.status).toBe("ready");
    const assistant = result.current.messages.at(-1);
    expect(assistant?.parts).toEqual([
      expect.objectContaining({
        id: "tool_streaming",
        type: "tool",
        state: "error",
        input: {},
        error: { name: "AbortError", message: "Stopped" },
      }),
      expect.objectContaining({
        id: "tool_ready",
        type: "tool",
        state: "error",
        input: { id: 1 },
        error: { name: "AbortError", message: "Stopped" },
      }),
    ]);

    const replayMessages = uiMessagesToMessages(result.current.messages);
    expect(replayMessages.at(-2)).toEqual({
      role: "assistant",
      content: [
        { type: "tool-call", toolCallId: "call_1", toolName: "search", input: {} },
        { type: "tool-call", toolCallId: "call_2", toolName: "lookup", input: { id: 1 } },
      ],
    });
    expect(replayMessages.at(-1)).toEqual({
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "call_1",
          toolName: "search",
          output: { type: "error-text", value: "Stopped" },
        },
        {
          type: "tool-result",
          toolCallId: "call_2",
          toolName: "lookup",
          output: { type: "error-text", value: "Stopped" },
        },
      ],
    });
  });

  it("preserves the last turn's contextBreakdown when a later turn ends in error", async () => {
    const turn1Breakdown: ContextBreakdown = {
      segments: [
        { id: "instructions", tokens: 40, characters: 160, items: 1 },
        { id: "skills", tokens: 60, characters: 240, items: 2 },
      ],
      estimatedTokens: 100,
      reportedInputTokens: 100,
    };
    const transport = createDirectClientTransport({
      handler: () =>
        events([
          { type: "run_start", runId: "run_1", source: "agent" },
          {
            type: "message_start",
            runId: "run_1",
            messageId: "assistant_1",
            role: "assistant",
          },
          {
            type: "message_end",
            runId: "run_1",
            messageId: "assistant_1",
            contextBreakdown: turn1Breakdown,
          },
          {
            type: "turn_end",
            runId: "run_1",
            turn: 1,
            contextBreakdown: turn1Breakdown,
          },
          {
            type: "error",
            runId: "run_1",
            error: { name: "Error", message: "Turn 2 failed", retryable: false },
          },
          { type: "run_end", runId: "run_1", status: "error" },
        ]),
    });

    const { result } = renderHook(() => useChat({ transport }));

    await act(async () => {
      await result.current.sendMessage({ text: "Run" });
    });

    expect(result.current.contextBreakdown).toEqual(turn1Breakdown);
    expect(result.current.messages.at(-1)?.generation?.contextBreakdown).toEqual(turn1Breakdown);
  });

  it("does not hide explicit memory compaction messages during hydration", () => {
    const compaction: MemoryCompactionMessage = {
      role: "system",
      content: "Earlier conversation summary",
      metadata: {
        anvia: { memoryCompaction: { version: 1, compactedMessageCount: 8 } },
      },
    };
    expect(publicReact.initialMessagesFromMemory([compaction])).toMatchObject([
      { role: "system", metadata: compaction.metadata },
    ]);
  });
});

describe("useChat", () => {
  it("clears stale context usage when the latest live generation omits it", async () => {
    const contextUsage = {
      model: { modelId: "known-model", context: { contextWindow: 100 } },
      usedTokens: 40,
      remainingTokens: 60,
      usedPercent: 40,
      remainingPercent: 60,
    };
    const transport = createDirectClientTransport({
      handler: () =>
        events([
          { type: "run_start", runId: "run_1", source: "completion" },
          {
            type: "message_start",
            runId: "run_1",
            messageId: "assistant_2",
            role: "assistant",
          },
          { type: "message_end", runId: "run_1", messageId: "assistant_2" },
          { type: "run_end", runId: "run_1", status: "completed" },
        ]),
    });
    const { result } = renderHook(() =>
      useChat({
        transport,
        initialMessages: [
          {
            id: "assistant_1",
            role: "assistant",
            parts: [{ id: "text_1", type: "text", text: "Known" }],
            generation: { contextUsage },
          },
        ],
      }),
    );
    expect(result.current.contextUsage).toEqual(contextUsage);

    await act(async () => result.current.sendMessage({ text: "Switch models" }));

    expect(result.current.contextUsage).toBeUndefined();
  });

  it("exposes memory compaction through events and onEvent without creating a message", async () => {
    const onEvent = vi.fn();
    const transport = createDirectClientTransport({
      handler: () =>
        events([
          { type: "run_start", runId: "run_1", source: "agent" },
          {
            type: "memory_compaction",
            runId: "run_1",
            originalMessageCount: 12,
            compactedMessageCount: 8,
            retainedMessageCount: 4,
            originalTokenCount: 1_200,
            compactedTokenCount: 800,
            retainedTokenCount: 400,
            resultTokenCount: 500,
            attempts: 1,
            usage: {
              inputTokens: 20,
              outputTokens: 5,
              totalTokens: 25,
              cachedInputTokens: 0,
              cacheCreationInputTokens: 0,
            },
          },
          { type: "run_end", runId: "run_1", status: "completed", text: "done" },
        ]),
    });
    const { result } = renderHook(() => useChat({ transport, onEvent }));

    await act(async () => result.current.sendMessage({ text: "Hi" }));

    expect(result.current.events.map((event) => event.type)).toEqual([
      "run_start",
      "memory_compaction",
      "run_end",
    ]);
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "memory_compaction", compactedMessageCount: 8 }),
    );
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]?.role).toBe("user");
  });

  it("sends core messages and reduces the canonical framed stream", async () => {
    const requests: ClientStreamRequest[] = [];
    const generationUsage = {
      inputTokens: 3,
      outputTokens: 2,
      totalTokens: 5,
      cachedInputTokens: 0,
      cacheCreationInputTokens: 0,
    };
    const runUsage = {
      inputTokens: 13,
      outputTokens: 7,
      totalTokens: 20,
      cachedInputTokens: 2,
      cacheCreationInputTokens: 1,
    };
    const transport = createDirectClientTransport({
      handler: ({ request }) => {
        requests.push(request);
        return events([
          { type: "run_start", runId: "run_1", source: "completion" },
          {
            type: "message_start",
            runId: "run_1",
            messageId: "assistant_1",
            role: "assistant",
          },
          {
            type: "text_start",
            runId: "run_1",
            messageId: "assistant_1",
            partId: "text_1",
          },
          {
            type: "text_delta",
            runId: "run_1",
            messageId: "assistant_1",
            partId: "text_1",
            delta: "Hello",
          },
          {
            type: "text_end",
            runId: "run_1",
            messageId: "assistant_1",
            partId: "text_1",
            text: "Hello!",
          },
          {
            type: "message_end",
            runId: "run_1",
            messageId: "assistant_1",
            usage: generationUsage,
          },
          {
            type: "run_end",
            runId: "run_1",
            status: "completed",
            text: "Hello!",
            usage: runUsage,
          },
        ]);
      },
    });
    const { result } = renderHook(() => useChat({ transport }));

    await act(async () => result.current.sendMessage({ text: "Hi" }));

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      messages: [{ role: "user", content: [{ type: "text", text: "Hi" }] }],
    });
    expect("stream" in (requests[0] as unknown as Record<string, unknown>)).toBe(false);
    expect(result.current.text).toBe("Hello!");
    expect(result.current.messages.at(-1)?.generation?.usage).toEqual(generationUsage);
    expect(result.current.runUsage).toEqual(runUsage);
    expect(result.current.status).toBe("ready");
    expect(result.current.events).toHaveLength(7);

    act(() => result.current.reset());
    expect(result.current.runUsage).toBeUndefined();
  });

  it("retains only the configured number of stream events", async () => {
    const transport: ClientTransport<ClientStreamRequest> = {
      async *send() {
        yield {
          type: "stream_start",
          protocol: CLIENT_STREAM_PROTOCOL,
          streamId: "cap",
          eventId: 0,
          resumable: false,
        };
        for (let index = 0; index < 5; index += 1) {
          yield {
            type: "stream_event",
            streamId: "cap",
            eventId: index + 1,
            event: {
              type: "text_delta",
              runId: "run",
              messageId: "assistant",
              partId: "text",
              delta: String(index),
            },
          } as never;
        }
        yield { type: "stream_end", streamId: "cap", eventId: 6, status: "completed" };
      },
    };
    const { result } = renderHook(() => useChat({ transport, maxRetainedEvents: 3 }));

    await act(async () => result.current.sendMessage({ text: "Hi" }));

    expect(result.current.events).toHaveLength(3);
  });

  it("uses submitted, streaming, and error as distinct states", async () => {
    let releaseStart: (() => void) | undefined;
    let releaseEnd: (() => void) | undefined;
    const transport = {
      async *send() {
        yield {
          type: "stream_start" as const,
          protocol: CLIENT_STREAM_PROTOCOL,
          streamId: "stream_1",
          eventId: 0 as const,
          resumable: false,
        };
        await new Promise<void>((resolve) => {
          releaseStart = resolve;
        });
        yield {
          type: "stream_event" as const,
          streamId: "stream_1",
          eventId: 1,
          event: { type: "run_start" as const, runId: "run_1", source: "completion" as const },
        };
        await new Promise<void>((resolve) => {
          releaseEnd = resolve;
        });
        yield {
          type: "stream_event" as const,
          streamId: "stream_1",
          eventId: 2,
          event: {
            type: "error" as const,
            runId: "run_1",
            error: { message: "Safe failure" },
          },
        };
        yield {
          type: "stream_end" as const,
          streamId: "stream_1",
          eventId: 2,
          status: "completed" as const,
        };
      },
    };
    const onError = vi.fn();
    const { result } = renderHook(() => useChat({ transport, onError }));
    let pending: Promise<void>;
    act(() => {
      pending = result.current.sendMessage({ text: "Hi" });
    });
    await waitFor(() => expect(result.current.status).toBe("submitted"));
    act(() => releaseStart?.());
    await waitFor(() => expect(result.current.status).toBe("streaming"));
    act(() => releaseEnd?.());
    await act(async () => pending);
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error?.message).toBe("Safe failure");
    expect(onError).toHaveBeenCalledOnce();
  });

  it("enters waiting state and resumes through a unified interaction request", async () => {
    const requests: ClientStreamRequest[] = [];
    const transport = createDirectClientTransport({
      handler: ({ request }) => {
        requests.push(request);
        return request.type === "messages"
          ? events([
              { type: "run_start", runId: "run_1", source: "agent" },
              {
                type: "interaction",
                runId: "run_1",
                interaction: {
                  type: "tool-approval",
                  id: "interaction_1",
                  toolName: "delete_account",
                  toolCallId: "call_1",
                  internalCallId: "internal_1",
                  input: { accountId: "account_1" },
                },
              },
              { type: "run_end", runId: "run_1", status: "suspended" },
            ])
          : events([
              { type: "run_start", runId: "run_2", source: "agent" },
              { type: "run_end", runId: "run_2", status: "completed", text: "Deleted" },
            ]);
      },
    });
    const { result } = renderHook(() => useChat({ transport }));

    await act(async () => result.current.sendMessage({ text: "Delete the account" }));
    expect(result.current.status).toBe("waiting");
    expect(result.current.interactions.pending).toHaveLength(1);

    await act(async () =>
      result.current.respondToInteraction({
        interactionId: "interaction_1",
        response: { type: "tool-approval", approved: true },
      }),
    );

    expect(requests[1]).toEqual({
      type: "interaction_response",
      interactionId: "interaction_1",
      response: { type: "tool-approval", approved: true },
    });
    expect(result.current.status).toBe("ready");
    expect(result.current.interactions.pending).toHaveLength(0);
    expect(result.current.interactions.all[0]?.status).toBe("responded");
    expect(result.current.respondingInteractions.size).toBe(0);
  });

  it("keeps an interaction pending when transport fails before accepting it", async () => {
    let attempt = 0;
    const transport: ClientTransport<ClientStreamRequest> = {
      async *send() {
        attempt += 1;

        if (attempt > 1) throw new Error("Network unavailable");

        yield {
          type: "stream_start",
          protocol: CLIENT_STREAM_PROTOCOL,
          streamId: "stream_1",
          eventId: 0,
          resumable: false,
        };
        yield {
          type: "stream_event",
          streamId: "stream_1",
          eventId: 1,
          event: {
            type: "interaction",
            runId: "run_1",
            interaction: {
              type: "tool-approval",
              id: "interaction_1",
              toolName: "delete_account",
              toolCallId: "call_1",
              internalCallId: "internal_1",
              input: {},
            },
          },
        };
        yield {
          type: "stream_event",
          streamId: "stream_1",
          eventId: 2,
          event: { type: "run_end", runId: "run_1", status: "suspended" },
        };
        yield {
          type: "stream_end",
          streamId: "stream_1",
          eventId: 2,
          status: "completed",
        };
      },
    };
    const { result } = renderHook(() => useChat({ transport }));
    await act(async () => result.current.sendMessage({ text: "Delete" }));

    let responseError: unknown;
    await act(async () => {
      try {
        await result.current.respondToInteraction({
          interactionId: "interaction_1",
          response: { type: "tool-approval", approved: false },
        });
      } catch (error) {
        responseError = error;
      }
    });

    expect(responseError).toMatchObject({ message: "The interaction response was not accepted." });
    expect(result.current.status).toBe("error");
    expect(result.current.interactions.pending).toHaveLength(1);
    expect(result.current.respondingInteractions.size).toBe(0);
  });

  it("restores pending interactions when replay resumes after their event", async () => {
    const resume = {
      key: "pending-interaction",
      storage: window.sessionStorage,
      auto: false,
    } as const;
    saveChatResumeState(resume, {
      version: 3,
      streamId: "stream_1",
      lastEventId: 2,
      messages: [],
      interactions: [
        {
          request: {
            type: "tool-approval",
            id: "interaction_1",
            toolName: "delete_account",
            toolCallId: "call_1",
            internalCallId: "internal_1",
            input: {},
          },
          runId: "run_1",
          status: "pending",
        },
      ],
      request: { type: "messages", messages: [] },
    });
    const transport: ClientTransport<ClientStreamRequest> = {
      async *send({ resume: cursor }) {
        expect(cursor).toEqual({ streamId: "stream_1", after: 2 });
        yield {
          type: "stream_start",
          protocol: CLIENT_STREAM_PROTOCOL,
          streamId: "stream_1",
          eventId: 0,
          resumable: true,
        };
        yield {
          type: "stream_end",
          streamId: "stream_1",
          eventId: 2,
          status: "completed",
        };
      },
    };
    const { result } = renderHook(() => useChat({ transport, resume }));

    await act(async () => result.current.resume());

    expect(result.current.status).toBe("waiting");
    expect(result.current.interactions.pending[0]?.request.id).toBe("interaction_1");
  });
});

describe("useCompletion", () => {
  it("runs independent prompt-oriented requests over the client protocol", async () => {
    const requests: ClientCompletionRequest[] = [];
    const usage = {
      inputTokens: 5,
      outputTokens: 1,
      totalTokens: 6,
      cachedInputTokens: 0,
      cacheCreationInputTokens: 0,
    };
    const transport = createDirectClientTransport<ClientCompletionRequest>({
      handler: ({ request }) => {
        requests.push(request);
        return events([
          { type: "run_start", runId: "run_1", source: "completion" },
          {
            type: "text_delta",
            runId: "run_1",
            messageId: "assistant_1",
            partId: "text_1",
            delta: "Done",
          },
          { type: "run_end", runId: "run_1", status: "completed", text: "Done", usage },
        ]);
      },
    });
    const { result } = renderHook(() => useCompletion({ transport }));
    act(() => result.current.setInput("Write"));
    await act(async () => result.current.submit());
    expect(requests).toEqual([{ prompt: "Write" }]);
    expect(result.current.input).toBe("Write");
    expect(result.current.completion).toBe("Done");
    expect(result.current.usage).toEqual(usage);
    expect(result.current.status).toBe("ready");
  });

  it("keeps error status when the stream reports a protocol error event", async () => {
    const onError = vi.fn();
    const usage = {
      inputTokens: 4,
      outputTokens: 1,
      totalTokens: 5,
      cachedInputTokens: 0,
      cacheCreationInputTokens: 0,
    };
    const transport = createDirectClientTransport<ClientCompletionRequest>({
      handler: () =>
        events([
          { type: "run_start", runId: "run_1", source: "completion" },
          { type: "error", runId: "run_1", error: { message: "Safe failure" }, usage },
          { type: "run_end", runId: "run_1", status: "error" },
        ]),
    });
    const { result } = renderHook(() => useCompletion({ transport, onError }));

    await act(async () => result.current.complete({ prompt: "Write" }));

    expect(result.current.status).toBe("error");
    expect(result.current.error?.message).toBe("Safe failure");
    expect(result.current.usage).toEqual(usage);
    expect(onError).toHaveBeenCalledOnce();
  });
});

function events(values: ClientStreamEvent[]): ClientStream {
  return {
    async *[Symbol.asyncIterator]() {
      yield* values;
    },
  };
}

describe("terminal stream errors", () => {
  it.each([true, false])("preserves detailed errors when present: %s", async (detailed) => {
    const onError = vi.fn();
    const transport: ClientTransport<ClientStreamRequest> = {
      async *send() {
        yield {
          type: "stream_start",
          protocol: CLIENT_STREAM_PROTOCOL,
          streamId: "error",
          eventId: 0,
          resumable: false,
        };

        if (detailed)
          yield {
            type: "stream_event",
            streamId: "error",
            eventId: 1,
            event: { type: "error", runId: "run", error: { message: "Configure a provider key." } },
          };

        yield { type: "stream_end", streamId: "error", eventId: detailed ? 2 : 1, status: "error" };
      },
    };
    const { result } = renderHook(() => useChat({ transport, onError }));
    await act(async () => result.current.sendMessage({ text: "Hello" }));
    expect(result.current.status).toBe("error");
    expect(result.current.error?.message).toBe(
      detailed ? "Configure a provider key." : "Client stream ended with status error.",
    );
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(result.current.error);
  });
});
