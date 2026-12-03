import type { ClientStreamEvent, ClientStreamRequest, ClientTransport } from "@anvia/client";
import { createHttpClientTransport } from "@anvia/client";
import { EventStreamHttpError } from "@anvia/client/transport";
import type { Message } from "@anvia/core/completion";
import { useChat } from "@anvia/react";
import { type RefObject, useCallback, useEffect, useMemo, useRef } from "react";
import type { StudioConfig, StudioSessionLogEntry, StudioTraceSummary } from "../../../../types";
import { agentRunErrorMessage, serializedStreamErrorText } from "../../app-errors";
import {
  enrichTranscriptWithTraceIds,
  type PromptAttachment,
  type StudioAgentRunRequest,
  studioModelRefFromKey,
  transcriptAttachmentsForPrompt,
  uiAttachmentsForPrompt,
} from "../../app-helpers";
import type { useStudioSessions } from "../sessions/use-studio-sessions";
import { errorMessage, formatToolValue, titleFromText } from "../shared/format";
import { nextPaint, nextTranscriptId, resizeTextarea, toHistory } from "../shared/transcript";
import type { ActivePage, RunState, TranscriptEntry } from "../shared/types";
import type { useTraces } from "../tracing/use-traces";
import type { usePlaygroundTranscript } from "./use-playground-transcript";

type PlaygroundTranscriptController = ReturnType<typeof usePlaygroundTranscript>;
type StudioSessionsController = ReturnType<typeof useStudioSessions>;
type StudioTracesController = ReturnType<typeof useTraces>;
type PlaygroundRunRequestContext = Omit<
  Extract<StudioAgentRunRequest, { type: "messages" }>,
  "messages" | "type"
> & {
  history?: readonly Message[];
};

const studioAgentTransport = createHttpClientTransport<StudioAgentRunRequest>({
  endpoint: ({ request }) => `/agents/${encodeURIComponent(request.agentId)}/runs`,
  format: "jsonl",
  headers: { "content-type": "application/json" },
  body: ({ request }) => {
    const { agentId: _agentId, ...body } = request;
    return JSON.stringify(body);
  },
});

export function usePlaygroundRun(props: {
  attachments: PromptAttachment[];
  messages: TranscriptEntry[];
  promptRef: RefObject<HTMLTextAreaElement | null>;
  runState: RunState;
  selectedAgent: StudioConfig["agents"][number] | undefined;
  selectedAgentId: string;
  selectedModelRef: string;
  selectedControls: Record<string, string>;
  sessions: StudioSessionsController;
  sessionsEnabled: boolean;
  traces: StudioTracesController;
  transcript: PlaygroundTranscriptController;
  onActivePageChange: (page: ActivePage) => void;
  onAttachmentsChange: (attachments: PromptAttachment[]) => void;
  onBeforeRun: () => void;
  onError: (message: string) => void;
  onPromptChange: (prompt: string) => void;
  onRunStateChange: (runState: RunState) => void;
  onSessionTraceSummariesChange: (traceSummaries: StudioTraceSummary[]) => void;
  onStatus: (status: string) => void;
  onToolCall: (toolName: string) => void;
}) {
  const {
    attachments,
    messages,
    onActivePageChange,
    onAttachmentsChange,
    onBeforeRun,
    onError,
    onPromptChange,
    onRunStateChange,
    onSessionTraceSummariesChange,
    onStatus,
    onToolCall,
    promptRef,
    runState,
    selectedAgent,
    selectedAgentId,
    selectedModelRef,
    selectedControls,
    sessions,
    sessionsEnabled,
    traces,
    transcript,
  } = props;
  const playgroundRunRequestRef = useRef<PlaygroundRunRequestContext | undefined>(undefined);
  const playgroundRunErrorRef = useRef<unknown>(undefined);
  const playgroundRunStoppedRef = useRef(false);
  const playgroundRunTerminalRef = useRef(false);
  const playgroundWaitingRef = useRef(false);
  const playgroundRunStartedAtRef = useRef<number | undefined>(undefined);
  const pendingPaintRef = useRef<Promise<void> | undefined>(undefined);
  const runEpochRef = useRef(0);
  const activeRunInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const activeSessionMetaRef = useRef<{ sessionId: string; shouldCreateSession: boolean }>({
    sessionId: "",
    shouldCreateSession: false,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runEpochRef.current += 1;
    };
  }, []);

  const scheduleSinglePaint = useCallback(() => {
    if (
      pendingPaintRef.current !== undefined ||
      playgroundRunStoppedRef.current ||
      !mountedRef.current ||
      (typeof document !== "undefined" && document.visibilityState === "hidden")
    ) {
      return;
    }

    const paint = nextPaint().finally(() => {
      if (pendingPaintRef.current === paint) {
        pendingPaintRef.current = undefined;
      }
    });
    pendingPaintRef.current = paint;
  }, []);

  const waitSinglePaintIfVisible = useCallback(async (epoch: number) => {
    if (
      playgroundRunStoppedRef.current ||
      !mountedRef.current ||
      runEpochRef.current !== epoch ||
      (typeof document !== "undefined" && document.visibilityState === "hidden")
    ) {
      return;
    }

    const paint = pendingPaintRef.current;

    if (paint !== undefined) {
      await paint;
    }
  }, []);

  const playgroundTransport = useMemo<ClientTransport<ClientStreamRequest>>(
    () => ({
      send(options) {
        const context = playgroundRunRequestRef.current;

        if (context === undefined) {
          throw new Error("Missing playground run request");
        }

        if (options.request.type === "interaction_response") {
          const request = {
            agentId: context.agentId,
            ...options.request,
            stream: true,
          };

          if (context.metadata !== undefined) {
            Object.assign(request, { metadata: context.metadata });
          }

          return studioAgentTransport.send({
            ...options,
            request,
          });
        }

        const prompt = options.request.messages.at(-1);

        if (prompt === undefined || prompt.role !== "user") {
          throw new Error("Missing playground prompt message");
        }

        return studioAgentTransport.send({
          ...options,
          request: runRequestFromContext(context, prompt),
        });
      },
    }),
    [],
  );

  const playgroundChat = useChat({
    transport: playgroundTransport,
    onEvent(event) {
      if (playgroundRunTerminalRef.current) {
        return;
      }

      const visibleDelta = acceptStreamEvent(event);

      if (visibleDelta) {
        scheduleSinglePaint();
      }
    },
    onError(error) {
      if (playgroundRunStoppedRef.current || playgroundRunTerminalRef.current) {
        return;
      }

      playgroundRunTerminalRef.current = true;
      playgroundRunErrorRef.current = error;
      const message = agentRunErrorMessage(error);
      onError(message);
      transcript.appendAssistantError(message);
      completeWorkingRun();
    },
  });

  async function finalizeCompletedRun(epoch: number) {
    if (
      !mountedRef.current ||
      runEpochRef.current !== epoch ||
      playgroundRunErrorRef.current !== undefined
    ) {
      return;
    }

    const { sessionId, shouldCreateSession } = activeSessionMetaRef.current;
    await sessions.loadAllSessions();

    if (!mountedRef.current || runEpochRef.current !== epoch) {
      return;
    }

    if (sessionId.length > 0) {
      sessions.setSelectedSessionId(sessionId);
      const [traceSummaries] = await Promise.all([
        traces.loadSessionTraceSummaries(sessionId),
        sessions.loadSessionLogs(sessionId),
      ]);

      if (!mountedRef.current || runEpochRef.current !== epoch) {
        return;
      }

      onSessionTraceSummariesChange(traceSummaries);
      transcript.setMessages((current) => enrichTranscriptWithTraceIds(current, traceSummaries));

      if (shouldCreateSession) {
        sessions.openSessionPath(sessionId);
      }
    }

    onStatus(playgroundRunStoppedRef.current ? "Stopped" : "Connected");
  }

  async function runPrompt(text: string) {
    const trimmed = text.trim();
    const promptAttachments = attachments;
    const agentId = selectedAgent?.id ?? selectedAgentId;

    if (
      (trimmed.length === 0 && promptAttachments.length === 0) ||
      agentId.length === 0 ||
      activeRunInFlightRef.current ||
      runState !== "idle" ||
      playgroundChat.status === "submitted" ||
      playgroundChat.status === "streaming"
    ) {
      return;
    }

    activeRunInFlightRef.current = true;
    const epoch = runEpochRef.current + 1;
    runEpochRef.current = epoch;
    playgroundRunStoppedRef.current = false;
    playgroundRunTerminalRef.current = false;
    playgroundWaitingRef.current = false;
    pendingPaintRef.current = undefined;
    onRunStateChange("running");
    onBeforeRun();
    onActivePageChange("playground");
    onError("");
    onPromptChange("");
    onAttachmentsChange([]);
    requestAnimationFrame(() => resizeTextarea(promptRef.current));
    transcript.setMessages((current) => {
      const userEntry: TranscriptEntry = {
        entryId: nextTranscriptId(),
        kind: "message",
        role: "user",
        text: trimmed,
      };

      if (promptAttachments.length > 0) {
        userEntry.attachments = transcriptAttachmentsForPrompt(promptAttachments);
      }

      return [
        ...current,
        userEntry,
        {
          entryId: nextTranscriptId(),
          kind: "message",
          role: "assistant",
          text: "",
          tone: "pending",
        },
      ];
    });

    try {
      const shouldCreateSession = sessionsEnabled && sessions.selectedSessionId.length === 0;
      const sessionId = shouldCreateSession
        ? (await sessions.createSession(titleFromText(trimmed), { updatePath: false })).id
        : sessions.selectedSessionId;

      if (!mountedRef.current || runEpochRef.current !== epoch) {
        return;
      }

      activeSessionMetaRef.current = { sessionId, shouldCreateSession };
      const history = sessionsEnabled ? undefined : toHistory(messages);
      playgroundRunErrorRef.current = undefined;
      const metadata: StudioAgentRunRequest["metadata"] = { source: "anvia-studio" };

      if (selectedModelRef.length > 0) metadata.studioModel = selectedModelRef;

      metadata.studioControls = selectedControls;
      const runContext: PlaygroundRunRequestContext = {
        agentId,
        stream: true,
        metadata,
      };

      if (sessionId.length > 0) runContext.sessionId = sessionId;

      if (history !== undefined) runContext.history = history;

      if (selectedModelRef.length > 0) {
        runContext.model = studioModelRefFromKey(selectedModelRef);
      }

      runContext.controls = selectedControls;
      playgroundRunRequestRef.current = runContext;
      const startedAt = Date.now();
      playgroundRunStartedAtRef.current = startedAt;

      await playgroundChat.sendMessage({
        text: trimmed,
        attachments: uiAttachmentsForPrompt(promptAttachments),
      });
      await waitSinglePaintIfVisible(epoch);

      if (playgroundWaitingRef.current || runEpochRef.current !== epoch) {
        return;
      }

      await finalizeCompletedRun(epoch);
    } catch (runError) {
      if (
        runEpochRef.current === epoch &&
        !playgroundRunStoppedRef.current &&
        !playgroundRunTerminalRef.current
      ) {
        playgroundRunTerminalRef.current = true;
        const message = errorMessage(runError);
        onError(message);
        transcript.appendAssistantError(message);
        completeWorkingRun();
      }
    } finally {
      activeRunInFlightRef.current = false;

      if (runEpochRef.current === epoch && !playgroundWaitingRef.current) {
        completeWorkingRun();
        playgroundRunRequestRef.current = undefined;
        playgroundChat.reset();
        onRunStateChange("idle");
      }
    }
  }

  function stopPrompt() {
    if (
      (playgroundChat.status !== "submitted" && playgroundChat.status !== "streaming") ||
      playgroundRunTerminalRef.current
    ) {
      return;
    }

    playgroundRunStoppedRef.current = true;
    playgroundRunTerminalRef.current = true;
    const durationMs = stopWorkingClock();
    playgroundChat.stop();
    transcript.cancelPendingRun(durationMs ?? 0);
    onStatus("Stopping");
  }

  async function finishInteractionPhase(epoch: number) {
    if (runEpochRef.current !== epoch || playgroundWaitingRef.current) {
      return;
    }

    await waitSinglePaintIfVisible(epoch);

    if (runEpochRef.current !== epoch || playgroundWaitingRef.current) {
      return;
    }

    try {
      await finalizeCompletedRun(epoch);
    } catch (refreshError) {
      if (runEpochRef.current === epoch) {
        onError(errorMessage(refreshError));
      }
    }

    if (runEpochRef.current !== epoch || playgroundWaitingRef.current) {
      return;
    }

    activeRunInFlightRef.current = false;
    completeWorkingRun();
    playgroundRunRequestRef.current = undefined;
    playgroundChat.reset();
    onRunStateChange("idle");
  }

  const latestRef = useRef({
    answerToolQuestionImpl: (
      _interactionId: string,
      _answers: Array<{ questionId: string; answer: string; choice?: string; custom?: boolean }>,
    ) => {},
    decideToolApprovalImpl: (_interactionId: string, _approved: boolean) => {},
  });

  latestRef.current.decideToolApprovalImpl = (interactionId: string, approved: boolean) => {
    const epoch = runEpochRef.current + 1;
    runEpochRef.current = epoch;
    onError("");
    playgroundWaitingRef.current = false;
    playgroundRunStoppedRef.current = false;
    playgroundRunTerminalRef.current = false;
    playgroundRunErrorRef.current = undefined;
    pendingPaintRef.current = undefined;
    const decision = playgroundChat.respondToInteraction({
      interactionId,
      response: { type: "tool-approval", approved },
    });
    void decision
      .then(async () => {
        if (runEpochRef.current !== epoch || playgroundRunStoppedRef.current) {
          if (runEpochRef.current === epoch && playgroundRunStoppedRef.current) {
            completeWorkingRun();
            playgroundRunRequestRef.current = undefined;
            playgroundChat.reset();
            onRunStateChange("idle");
            onStatus("Stopped");
          }

          return;
        }

        transcript.resolveToolApproval(interactionId, approved);
        await finishInteractionPhase(epoch);
      })
      .catch((decisionError) => {
        if (runEpochRef.current !== epoch) {
          return;
        }

        onError(errorMessage(decisionError));

        if (
          isPermanentInteractionError(decisionError) ||
          isPermanentInteractionError(playgroundRunErrorRef.current)
        ) {
          void finishInteractionPhase(epoch);
        }
      });
  };

  latestRef.current.answerToolQuestionImpl = (
    interactionId: string,
    answers: Array<{ questionId: string; answer: string; choice?: string; custom?: boolean }>,
  ) => {
    const epoch = runEpochRef.current + 1;
    runEpochRef.current = epoch;
    onError("");
    playgroundWaitingRef.current = false;
    playgroundRunStoppedRef.current = false;
    playgroundRunTerminalRef.current = false;
    playgroundRunErrorRef.current = undefined;
    pendingPaintRef.current = undefined;
    void playgroundChat
      .respondToInteraction({
        interactionId,
        response: {
          type: "tool-question",
          answers: answers.map((answer) => ({
            questionId: answer.questionId,
            value: answer.custom === true ? answer.answer : (answer.choice ?? answer.answer),
          })),
        },
      })
      .then(async () => {
        if (runEpochRef.current !== epoch || playgroundRunStoppedRef.current) {
          if (runEpochRef.current === epoch && playgroundRunStoppedRef.current) {
            completeWorkingRun();
            playgroundRunRequestRef.current = undefined;
            playgroundChat.reset();
            onRunStateChange("idle");
            onStatus("Stopped");
          }

          return;
        }

        transcript.resolveToolQuestion(interactionId, answers);
        await finishInteractionPhase(epoch);
      })
      .catch((answerError) => {
        if (runEpochRef.current !== epoch) {
          return;
        }

        onError(errorMessage(answerError));

        if (
          isPermanentInteractionError(answerError) ||
          isPermanentInteractionError(playgroundRunErrorRef.current)
        ) {
          void finishInteractionPhase(epoch);
        }
      });
  };

  const decideToolApproval = useCallback((interactionId: string, approved: boolean) => {
    latestRef.current.decideToolApprovalImpl(interactionId, approved);
  }, []);

  const answerToolQuestion = useCallback(
    (
      interactionId: string,
      answers: Array<{ questionId: string; answer: string; choice?: string; custom?: boolean }>,
    ) => {
      latestRef.current.answerToolQuestionImpl(interactionId, answers);
    },
    [],
  );

  function acceptStreamEvent(event: ClientStreamEvent): boolean {
    if (event.scope?.parentToolCallId !== undefined) {
      transcript.appendAgentToolEvent(event);
      return true;
    }

    if (event.type === "text_delta") {
      transcript.appendAssistantText(event.delta, event.partId);
      return true;
    }

    if (event.type === "reasoning_delta") {
      transcript.appendReasoningText(event.delta, event.partId);
      return true;
    }

    if (event.type === "tool_call_end") {
      onToolCall(event.toolName);
      transcript.appendToolCall(
        event.toolName,
        formatToolValue(event.input),
        event.callId ?? event.toolCallId,
      );
      return true;
    }

    if (event.type === "tool_result") {
      const result: Parameters<typeof transcript.appendToolResult>[0] = {
        toolName: event.toolName,
        callId: event.callId ?? event.toolCallId,
        args: formatToolValue(event.input),
        result:
          event.result.status === "success"
            ? formatToolValue(event.result.output)
            : event.result.error.message,
      };

      if (event.result.status === "success" && event.result.content !== undefined) {
        result.structuredResult = event.result.content;
      }

      transcript.appendToolResult(result);
      return true;
    }

    if (event.type === "interaction") {
      const requestedAt = new Date().toISOString();

      if (event.interaction.type === "tool-approval") {
        const approval = {
          id: event.interaction.id,
          toolName: event.interaction.toolName,
          callId: event.interaction.callId ?? event.interaction.toolCallId,
          status: "pending",
          requestedAt,
        } as const;

        if (event.interaction.reason !== undefined) {
          Object.assign(approval, { reason: event.interaction.reason });
        }

        transcript.updateToolApproval(approval);
      } else {
        transcript.updateToolQuestion({
          id: event.interaction.id,
          toolName: event.interaction.toolName,
          callId: event.interaction.callId ?? event.interaction.toolCallId,
          status: "pending",
          requestedAt,
          questions: event.interaction.questions.map((question) => ({
            id: question.id,
            question: question.text,
            choices: [...(question.choices ?? [])],
            allowCustom: question.choices === undefined || question.allowCustom === true,
          })),
        });
      }

      return true;
    }

    if (event.type === "data" && event.name === "studio.session_log") {
      sessions.appendSessionLogEntry(event.data as unknown as StudioSessionLogEntry);
      return true;
    }

    if (event.type === "run_end") {
      if (event.status === "suspended") {
        playgroundWaitingRef.current = true;
        onRunStateChange("suspended");
        onStatus("Waiting for input");
        return true;
      }

      playgroundRunTerminalRef.current = true;

      if (event.trace?.traceId !== undefined) {
        transcript.assignAssistantTraceId(event.trace.traceId);
      }

      transcript.clearPendingAssistant();
      completeWorkingRun();
      return true;
    }

    if (event.type === "error") {
      playgroundRunTerminalRef.current = true;
      const message = serializedStreamErrorText(event.error);
      playgroundRunErrorRef.current = event.error;
      onError(message);
      transcript.appendAssistantError(message);
      completeWorkingRun();
      return true;
    }

    return false;
  }

  function completeWorkingRun() {
    const durationMs = stopWorkingClock();

    if (durationMs !== undefined) {
      transcript.completeRun(durationMs);
    }
  }

  function stopWorkingClock(): number | undefined {
    const startedAt = playgroundRunStartedAtRef.current;

    if (startedAt === undefined) {
      return undefined;
    }

    playgroundRunStartedAtRef.current = undefined;
    return Date.now() - startedAt;
  }

  const respondingInteractionsKey = [...playgroundChat.respondingInteractions].sort().join("\0");
  const respondingInteractionSet = useMemo(
    () =>
      new Set(respondingInteractionsKey.length === 0 ? [] : respondingInteractionsKey.split("\0")),
    [respondingInteractionsKey],
  );

  return {
    answeringQuestions: respondingInteractionSet,
    decidingApprovals: respondingInteractionSet,
    isStreaming: playgroundChat.status === "submitted" || playgroundChat.status === "streaming",
    answerToolQuestion,
    decideToolApproval,
    runPrompt,
    stopPrompt,
  };
}

/**
 * Permanent rejection of an interaction response: the server no longer holds the
 * continuation (404/409) or the client has no pending interaction to answer. Retrying
 * can never succeed, so the suspended run is abandoned and the playground unblocked.
 * useChat reports transport failures through its onError option and rejects
 * respondToInteraction with a generic "not accepted" error instead, so the caller
 * checks both the rejection and the last recorded chat error.
 */
function isPermanentInteractionError(error: unknown): boolean {
  if (error instanceof TypeError && error.message.startsWith("No pending interaction exists")) {
    return true;
  }

  return (
    error instanceof EventStreamHttpError &&
    (error.response.status === 404 || error.response.status === 409)
  );
}

function runRequestFromContext(
  context: PlaygroundRunRequestContext,
  message: Message,
): StudioAgentRunRequest {
  const request: StudioAgentRunRequest = {
    agentId: context.agentId,
    type: "messages",
    messages: context.sessionId === undefined ? [...(context.history ?? []), message] : [message],
  };

  if (context.stream !== undefined) request.stream = context.stream;

  if (context.metadata !== undefined) request.metadata = context.metadata;

  if (context.sessionId !== undefined) request.sessionId = context.sessionId;

  if (context.model !== undefined) request.model = context.model;

  if (context.controls !== undefined) request.controls = context.controls;

  return request;
}
