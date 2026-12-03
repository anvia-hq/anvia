import { useSmoothStreamItems } from "@anvia/react";
import { lazy, Suspense, useMemo } from "react";
import type { StudioSessionLogEntry, StudioTraceSummary } from "../../../../types";
import type { TranscriptEntry } from "../shared/types";
import { AssistantTurn } from "./assistant-turn";
import { finalResponseEntryIds } from "./final-response";
import { assistantResponseMetricsByEntryId } from "./response-metrics";
import { groupTranscriptBlocks } from "./transcript-turns";
import { hasTerminalTranscriptError, transcriptStreamAdapter } from "./transcript-stream";

const TranscriptItem = lazy(() =>
  import("./transcript-item").then((module) => ({
    default: module.TranscriptItem,
  })),
);

export function SmoothedTranscript(props: {
  answeringQuestions: Set<string>;
  decidingApprovals: Set<string>;
  isStreaming: boolean;
  messages: TranscriptEntry[];
  resetKey: string | number;
  sessionLogs: StudioSessionLogEntry[];
  sessionTraceSummaries: StudioTraceSummary[];
  onApprovalDecision: (approvalId: string, approved: boolean) => void;
  onOpenTrace: (traceId: string) => void;
  onQuestionAnswer: (
    questionId: string,
    answers: Array<{ questionId: string; answer: string; choice?: string; custom?: boolean }>,
  ) => void;
}) {
  const smoothed = useSmoothStreamItems(props.messages, {
    adapter: transcriptStreamAdapter,
    flushImmediately: hasTerminalTranscriptError(props.messages),
    isStreaming: props.isStreaming,
    resetKey: props.resetKey,
  });
  const sourceEntriesById = useMemo(
    () => new Map(props.messages.map((entry) => [entry.entryId, entry])),
    [props.messages],
  );
  const responseMetricsByEntryId = useMemo(
    () =>
      assistantResponseMetricsByEntryId({
        entries: props.messages,
        traceSummaries: props.sessionTraceSummaries,
        logs: props.sessionLogs,
      }),
    [props.messages, props.sessionLogs, props.sessionTraceSummaries],
  );
  const finalEntryIds = finalResponseEntryIds(props.messages, props.isStreaming);
  const renderItem = (displayEntry: (typeof smoothed.items)[number], grouped: boolean) => {
    const sourceEntry = sourceEntriesById.get(displayEntry.entryId) ?? displayEntry;
    return (
      <TranscriptItem
        key={displayEntry.entryId}
        entry={sourceEntry}
        displayText={transcriptStreamAdapter.getText(displayEntry)}
        live={smoothed.liveItemKey === String(displayEntry.entryId)}
        isFinalResponse={finalEntryIds.has(displayEntry.entryId)}
        grouped={grouped}
        metrics={responseMetricsByEntryId.get(displayEntry.entryId)}
        decidingApprovals={props.decidingApprovals}
        answeringQuestions={props.answeringQuestions}
        onApprovalDecision={props.onApprovalDecision}
        onQuestionAnswer={props.onQuestionAnswer}
        onOpenTrace={props.onOpenTrace}
      />
    );
  };
  const blocks = groupTranscriptBlocks(smoothed.items, (item) => {
    const entry = sourceEntriesById.get(item.entryId) ?? item;
    return entry.kind === "message" && entry.role === "user";
  });
  return (
    <Suspense fallback={null}>
      {blocks.map((block) => {
        if (block.kind === "user") {
          return renderItem(block.item, false);
        }

        return (
          <AssistantTurn key={`turn-${block.items[0]?.entryId}`}>
            {block.items.map((item) => renderItem(item, true))}
          </AssistantTurn>
        );
      })}
    </Suspense>
  );
}
