import type { JsonObject, Message } from "@anvia/core/completion";
import type {
  AgentRunStreamEvent,
  StudioSession,
  StudioSessionLogAppendInput,
  StudioSessionLogEntry,
  StudioSessionStore,
} from "../types";
import { serializeError } from "./errors";
import { formatUnknown } from "./json";

export async function appendSessionLog(
  store: StudioSessionStore | undefined,
  input: StudioSessionLogAppendInput,
): Promise<StudioSessionLogEntry | undefined> {
  return store?.appendSessionLog?.(input);
}

export async function* streamSessionRunLogs(props: {
  stream: AsyncIterable<AgentRunStreamEvent>;
  store: StudioSessionStore;
  session: StudioSession;
  runId: string;
  startedAt: number;
  abortSignal?: AbortSignal;
}): AsyncIterable<AgentRunStreamEvent> {
  yield* emitLog(props.store, runStartedLog(props.session, props.runId));
  yield* emitLog(props.store, memoryLoadedLog(props.session, props.runId));

  try {
    for await (const event of props.stream) {
      for (const input of logsFromStreamEvent({
        event,
        runId: props.runId,
        sessionId: props.session.id,
        startedAt: props.startedAt,
      })) {
        yield* emitLog(props.store, input);
      }
      yield event;
    }
  } catch (error) {
    if (props.abortSignal?.aborted !== true) {
      yield* emitLog(
        props.store,
        runFailedLog(props.session.id, props.runId, error, props.startedAt),
      );
    }

    throw error;
  }
}

export function sessionCreatedLog(
  session: StudioSession | { id: string; agentId: string; title?: string },
): StudioSessionLogAppendInput {
  return {
    sessionId: session.id,
    level: "info",
    category: "session",
    event: "session.created",
    message: "Session created",
    metadata: {
      agentId: session.agentId,
      hasTitle: session.title !== undefined,
      titleLength: session.title?.length ?? 0,
    },
  };
}

export function runReceivedLog(props: {
  sessionId: string;
  runId: string;
  agentId: string;
  message: string | Message;
  stream: boolean;
  maxTurns?: number;
  toolConcurrency?: number;
  hasTrace: boolean;
  metadata?: JsonObject;
}): StudioSessionLogAppendInput {
  const metadata: JsonObject = {
    agentId: props.agentId,
    stream: props.stream,
    message: messageSummary(props.message),
    hasTrace: props.hasTrace,
    metadataKeys: Object.keys(props.metadata ?? {}),
  };

  if (props.maxTurns !== undefined) metadata.maxTurns = props.maxTurns;

  if (props.toolConcurrency !== undefined) metadata.toolConcurrency = props.toolConcurrency;

  return {
    sessionId: props.sessionId,
    runId: props.runId,
    level: "info",
    category: "api",
    event: "run.received",
    message: "Run request received",
    metadata,
  };
}

export function runStartedLog(session: StudioSession, runId: string): StudioSessionLogAppendInput {
  return {
    sessionId: session.id,
    runId,
    level: "info",
    category: "run",
    event: "run.started",
    message: "Run started",
    metadata: {
      agentId: session.agentId,
      existingMessageCount: session.messageCount,
    },
  };
}

export function memoryLoadedLog(
  session: StudioSession,
  runId: string,
): StudioSessionLogAppendInput {
  return {
    sessionId: session.id,
    runId,
    level: "debug",
    category: "memory",
    event: "memory.loaded",
    message: "Session memory loaded",
    metadata: {
      messageCount: session.messageCount,
      transcriptEntries: session.transcript.length,
    },
  };
}

export function runCompletedLog(props: {
  sessionId: string;
  runId: string;
  durationMs: number;
  usage?: unknown;
  output?: string;
  messageCount?: number;
}): StudioSessionLogAppendInput {
  const metadata: JsonObject = {
    durationMs: props.durationMs,
    outputBytes: byteLength(props.output),
  };
  const usage = usageSummary(props.usage);

  if (usage !== undefined) metadata.usage = usage;

  if (props.messageCount !== undefined) metadata.messageCount = props.messageCount;

  return {
    sessionId: props.sessionId,
    runId: props.runId,
    level: "info",
    category: "run",
    event: "run.completed",
    message: "Run completed",
    metadata,
  };
}

export function runCancelledLog(
  sessionId: string,
  runId: string,
  startedAt: number,
): StudioSessionLogAppendInput {
  return {
    sessionId,
    runId,
    level: "info",
    category: "run",
    event: "run.cancelled",
    message: "Run cancelled",
    metadata: {
      durationMs: Date.now() - startedAt,
    },
  };
}

export function memorySavedLog(props: {
  sessionId: string;
  runId: string;
  messageCount?: number;
}): StudioSessionLogAppendInput {
  const metadata: JsonObject = {};

  if (props.messageCount !== undefined) metadata.messageCount = props.messageCount;

  return {
    sessionId: props.sessionId,
    runId: props.runId,
    level: "debug",
    category: "memory",
    event: "memory.saved",
    message: "Session memory saved",
    metadata,
  };
}

export function memoryCompactedLog(props: {
  sessionId: string;
  runId: string;
  originalMessageCount: number;
  compactedMessageCount: number;
  retainedMessageCount: number;
  originalTokenCount: number;
  compactedTokenCount: number;
  retainedTokenCount: number;
  resultTokenCount: number;
  attempts: number;
  usage: unknown;
}): StudioSessionLogAppendInput {
  const metadata: JsonObject = {
    originalMessageCount: props.originalMessageCount,
    compactedMessageCount: props.compactedMessageCount,
    retainedMessageCount: props.retainedMessageCount,
    originalTokenCount: props.originalTokenCount,
    compactedTokenCount: props.compactedTokenCount,
    retainedTokenCount: props.retainedTokenCount,
    resultTokenCount: props.resultTokenCount,
    attempts: props.attempts,
  };
  const usage = usageSummary(props.usage);

  if (usage !== undefined) metadata.usage = usage;

  return {
    sessionId: props.sessionId,
    runId: props.runId,
    level: "info",
    category: "memory",
    event: "memory.compacted",
    message: "Session memory compacted",
    metadata,
  };
}

export function runFailedLog(
  sessionId: string,
  runId: string,
  error: unknown,
  startedAt: number,
): StudioSessionLogAppendInput {
  return {
    sessionId,
    runId,
    level: "error",
    category: "run",
    event: "run.failed",
    message: "Run failed",
    metadata: {
      durationMs: Date.now() - startedAt,
      error: serializeError(error),
    },
  };
}

function logsFromStreamEvent(props: {
  event: AgentRunStreamEvent;
  sessionId: string;
  runId: string;
  startedAt: number;
}): StudioSessionLogAppendInput[] {
  const { event, sessionId, runId } = props;

  if (event.type === "memory_compaction") {
    return [memoryCompactedLog({ sessionId, runId, ...event })];
  }

  if (event.type === "turn_start") {
    return [
      {
        sessionId,
        runId,
        level: "debug",
        category: "prompt",
        event: "prompt.prepared",
        message: `Turn ${event.turn} prompt prepared`,
        metadata: {
          turn: event.turn,
          prompt: messageSummary(event.prompt),
          historyCount: event.history.length,
        },
      },
    ];
  }

  if (event.type === "tool_call") {
    return [
      {
        sessionId,
        runId,
        level: "info",
        category: "tool",
        event: "tool.called",
        message: `Tool ${event.toolCall.toolName} called`,
        metadata: {
          turn: event.turn,
          toolName: event.toolCall.toolName,
          callId: event.toolCall.callId ?? event.toolCall.toolCallId,
          argumentBytes: byteLength(formatUnknown(event.toolCall.input)),
        },
      },
    ];
  }

  if (event.type === "tool_result") {
    const metadata: JsonObject = {
      turn: event.turn,
      toolName: event.toolName,
      argumentBytes: byteLength(event.args),
      resultBytes: byteLength(event.result),
    };

    if (event.toolCallId !== undefined) metadata.callId = event.toolCallId;

    if (event.internalCallId !== undefined) metadata.internalCallId = event.internalCallId;

    if (event.structuredResult !== undefined) {
      metadata.structuredResultBytes = byteLength(JSON.stringify(event.structuredResult));
    }

    return [
      {
        sessionId,
        runId,
        level: "info",
        category: "tool",
        event: "tool.completed",
        message: `Tool ${event.toolName} completed`,
        metadata,
      },
    ];
  }

  if (event.type === "turn_end") {
    const metadata: JsonObject = {
      turn: event.turn,
      contentCount: event.response.choice.length,
    };
    const usage = usageSummary(event.response.usage);

    if (usage !== undefined) metadata.usage = usage;

    return [
      {
        sessionId,
        runId,
        level: "debug",
        category: "model",
        event: "model.turn.completed",
        message: `Model turn ${event.turn} completed`,
        metadata,
      },
    ];
  }

  if (event.type === "response" || event.type === "interaction" || event.type === "blocked") {
    const result = event;
    const logs: StudioSessionLogAppendInput[] = [];

    if (result.type === "interaction") {
      logs.push({
        sessionId,
        runId,
        level: "info",
        category: "run",
        event: "run.suspended",
        message: `Run suspended for ${result.interaction.type}`,
        metadata: {
          interactionId: result.interaction.id,
          interactionType: result.interaction.type,
          toolName: result.interaction.toolName,
          sourceRunId: result.continuation.sourceRunId,
        },
      });
    } else {
      logs.push(
        runCompletedLog({
          sessionId,
          runId,
          durationMs: Date.now() - props.startedAt,
          usage: result.usage,
          output: result.text,
          messageCount: result.messages.length,
        }),
      );
    }

    if (result.resumedFrom !== undefined) {
      logs.push({
        sessionId,
        runId,
        level: "info",
        category: "run",
        event: "interaction.resumed",
        message: "Interaction resumed in a linked run",
        metadata: {
          interactionId: result.resumedFrom.interactionId,
          sourceRunId: result.resumedFrom.runId,
          resumedRunId: result.runId,
        },
      });
    }

    logs.push(memorySavedLog({ sessionId, runId, messageCount: result.messages.length }));
    return logs;
  }

  if (event.type === "error") {
    return [runFailedLog(sessionId, runId, event.error, props.startedAt)];
  }

  if (event.type === "interaction_response") {
    const response = event.response;
    let interactionType: "tool-approval" | "tool-question" | "tool-response" = "tool-response";

    if (response.type === "tool-approval-response") {
      interactionType = "tool-approval";
    } else if (response.type === "tool-question-response") {
      interactionType = "tool-question";
    }

    const metadata: JsonObject = {
      interactionId: response.interactionId,
      interactionType,
      toolName: response.toolName,
      sourceRunId: event.sourceRunId,
    };

    if (response.callId !== undefined) metadata.callId = response.callId;

    if (response.type === "tool-approval-response") {
      metadata.approved = response.approved;
      metadata.hasReason = response.reason !== undefined;
    } else if (response.type === "tool-question-response") {
      metadata.answerCount = response.answers.length;
    } else {
      metadata.hasOutput = response.output !== undefined;
    }

    return [
      {
        sessionId,
        runId,
        level: "info",
        category: "run",
        event: "interaction.responded",
        message: `Interaction response received for ${response.toolName}`,
        metadata,
      },
    ];
  }

  if (event.type === "agent_tool_event") {
    return childAgentLog(event, sessionId, runId);
  }

  return [];
}

async function* emitLog(
  store: StudioSessionStore,
  input: StudioSessionLogAppendInput,
): AsyncIterable<AgentRunStreamEvent> {
  const log = await appendSessionLog(store, input);

  if (log !== undefined) {
    yield { type: "session_log", log };
  }
}

function childAgentLog(
  event: Extract<AgentRunStreamEvent, { type: "agent_tool_event" }>,
  sessionId: string,
  runId: string,
): StudioSessionLogAppendInput[] {
  const child = event.event;

  if (child.type === "tool_call") {
    return [
      {
        sessionId,
        runId,
        level: "debug",
        category: "tool",
        event: "child_tool.called",
        message: `Child agent ${event.agentName ?? event.agentId} called ${child.toolCall.toolName}`,
        metadata: {
          parentToolName: event.toolName,
          agentId: event.agentId,
          hasAgentName: event.agentName !== undefined,
          turn: event.turn,
          childTurn: child.turn,
          toolName: child.toolCall.toolName,
          callId: child.toolCall.callId ?? child.toolCall.toolCallId,
          argumentBytes: byteLength(formatUnknown(child.toolCall.input)),
        },
      },
    ];
  }

  if (child.type === "tool_result") {
    const metadata: JsonObject = {
      parentToolName: event.toolName,
      agentId: event.agentId,
      hasAgentName: event.agentName !== undefined,
      turn: event.turn,
      childTurn: child.turn,
      toolName: child.toolName,
      resultBytes: byteLength(child.result),
    };

    if (child.toolCallId !== undefined) metadata.callId = child.toolCallId;

    if (child.structuredResult !== undefined) {
      metadata.structuredResultBytes = byteLength(JSON.stringify(child.structuredResult));
    }

    return [
      {
        sessionId,
        runId,
        level: "debug",
        category: "tool",
        event: "child_tool.completed",
        message: `Child agent ${event.agentName ?? event.agentId} completed ${child.toolName}`,
        metadata,
      },
    ];
  }

  if (child.type === "turn_start") {
    return [
      {
        sessionId,
        runId,
        level: "debug",
        category: "run",
        event: "child_agent.turn_started",
        message: `Child agent ${event.agentName ?? event.agentId} turn ${child.turn} started`,
        metadata: {
          parentToolName: event.toolName,
          agentId: event.agentId,
          hasAgentName: event.agentName !== undefined,
          childTurn: child.turn,
          historyCount: child.history.length,
        },
      },
    ];
  }

  if (child.type === "response" || child.type === "interaction" || child.type === "blocked") {
    const result = child;
    const metadata: JsonObject = {
      parentToolName: event.toolName,
      agentId: event.agentId,
      hasAgentName: event.agentName !== undefined,
      outputBytes: byteLength(result.text),
      messageCount: result.messages.length,
      status: result.type,
    };
    const usage = usageSummary(result.usage);

    if (usage !== undefined) metadata.usage = usage;

    return [
      {
        sessionId,
        runId,
        level: "debug",
        category: "run",
        event: "child_agent.completed",
        message: `Child agent ${event.agentName ?? event.agentId} completed`,
        metadata,
      },
    ];
  }

  if (child.type === "error") {
    return [
      {
        sessionId,
        runId,
        level: "error",
        category: "run",
        event: "child_agent.failed",
        message: `Child agent ${event.agentName ?? event.agentId} failed`,
        metadata: {
          parentToolName: event.toolName,
          agentId: event.agentId,
          hasAgentName: event.agentName !== undefined,
          error: serializeError(child.error),
        },
      },
    ];
  }

  return [];
}

function messageSummary(message: string | Message): JsonObject {
  if (typeof message === "string") {
    return {
      role: "user",
      contentKind: "text",
      byteLength: byteLength(message),
    };
  }

  return {
    role: message.role,
    contentKind: Array.isArray(message.content) ? "parts" : "text",
    partCount: Array.isArray(message.content) ? message.content.length : 1,
    byteLength: byteLength(formatUnknown(message.content)),
  };
}

function usageSummary(value: unknown): JsonObject | undefined {
  if (value === undefined || value === null || typeof value !== "object") {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const summary: JsonObject = {};
  const inputTokens = numericValue(record.inputTokens);
  const outputTokens = numericValue(record.outputTokens);
  const totalTokens = numericValue(record.totalTokens);
  const cachedInputTokens = numericValue(record.cachedInputTokens);
  const cacheCreationInputTokens = numericValue(record.cacheCreationInputTokens);

  if (inputTokens !== undefined) summary.inputTokens = inputTokens;

  if (outputTokens !== undefined) summary.outputTokens = outputTokens;

  if (totalTokens !== undefined) summary.totalTokens = totalTokens;

  if (cachedInputTokens !== undefined) summary.cachedInputTokens = cachedInputTokens;

  if (cacheCreationInputTokens !== undefined) {
    summary.cacheCreationInputTokens = cacheCreationInputTokens;
  }

  return summary;
}

function numericValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function byteLength(value: string | undefined): number {
  return value === undefined ? 0 : new TextEncoder().encode(value).byteLength;
}
