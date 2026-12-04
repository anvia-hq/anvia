import * as HoverCard from "@radix-ui/react-hover-card";
import { CaretDown, ChartBar, Check, Copy, Lightning, Path } from "@phosphor-icons/react";
import { memo, type ReactNode, useEffect, useRef, useState } from "react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { StudioIcon } from "../../components/ui/icon";
import { Textarea } from "../../components/ui/textarea";
import { cn } from "../../lib/utils";
import { approvalLabel } from "../shared/format";
import { isRecord } from "../shared/object";
import { MarkdownText, ToolPayload } from "../shared/renderers";
import type { ToolApproval, ToolMessage, ToolQuestion, TranscriptEntry } from "../shared/types";
import { ContextBreakdownSummary } from "../shared/context-breakdown";
import type { AssistantResponseMetrics } from "./response-metrics";
import { AssistantAvatar } from "./assistant-turn";
import { renderStudioToolUI } from "./tool-ui-renderer";
import { TranscriptError } from "./transcript-error";
import { WorkingDuration } from "./working-duration";

function useCopyText(text: string) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== undefined) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  async function copy() {
    if (typeof navigator === "undefined" || navigator.clipboard === undefined) {
      return;
    }

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);

      if (copyTimerRef.current !== undefined) {
        window.clearTimeout(copyTimerRef.current);
      }

      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = undefined;
        setCopied(false);
      }, 1200);
    } catch {
      setCopied(false);
    }
  }

  return { copied, copy };
}

export const TranscriptItem = memo(function TranscriptItem(props: {
  entry: TranscriptEntry;
  displayText?: string | undefined;
  live?: boolean | undefined;
  isFinalResponse?: boolean | undefined;
  /** Render inside an AssistantTurn, which supplies the avatar and duration header. */
  grouped?: boolean | undefined;
  metrics?: AssistantResponseMetrics | undefined;
  decidingApprovals: Set<string>;
  answeringQuestions: Set<string>;
  onApprovalDecision: (approvalId: string, approved: boolean) => void;
  onQuestionAnswer: (
    questionId: string,
    answers: Array<{ questionId: string; answer: string; choice?: string; custom?: boolean }>,
  ) => void;
  onOpenTrace: (traceId: string) => void;
}) {
  const displayText = props.displayText ?? ("text" in props.entry ? props.entry.text : "");

  if (props.entry.kind === "reasoning") {
    return (
      <article
        className="max-w-205 justify-self-start text-muted-foreground"
        data-entry-id={String(props.entry.entryId)}
        data-entry-kind="reasoning"
      >
        <div className="mb-1 text-xs font-semibold uppercase text-muted-foreground">Reasoning</div>
        <MarkdownText live={props.live} size="base" text={displayText} />
      </article>
    );
  }

  if (props.entry.kind === "tool") {
    return (
      <ToolEntry
        entry={props.entry}
        live={props.live}
        decidingApprovals={props.decidingApprovals}
        answeringQuestions={props.answeringQuestions}
        onApprovalDecision={props.onApprovalDecision}
        onQuestionAnswer={props.onQuestionAnswer}
      />
    );
  }

  const traceId = props.entry.role === "assistant" ? props.entry.traceId : undefined;
  const hasTable = props.entry.role === "assistant" && hasMarkdownTable(displayText);
  const isError =
    props.entry.role === "assistant" && "tone" in props.entry && props.entry.tone === "error";
  const isPending =
    props.entry.role === "assistant" && "tone" in props.entry && props.entry.tone === "pending";
  const showAssistantActions =
    props.isFinalResponse === true &&
    !props.live &&
    props.entry.role === "assistant" &&
    !isPending &&
    props.entry.text.trim().length > 0;
  const persistedDurationMs = props.entry.durationMs ?? props.metrics?.durationMs;
  const showDuration =
    props.isFinalResponse === true &&
    !props.live &&
    props.entry.role === "assistant" &&
    !isPending &&
    persistedDurationMs !== undefined;

  let body: ReactNode = null;

  if (displayText.trim().length > 0) {
    body = isError ? (
      <TranscriptError text={displayText} />
    ) : (
      <MarkdownText live={props.live} size="base" text={displayText} />
    );
  }

  if (props.entry.role === "user") {
    return (
      <UserTranscriptMessage
        entryId={props.entry.entryId}
        text={props.entry.text}
        attachments={props.entry.attachments}
      />
    );
  }

  if (props.grouped === true) {
    return (
      <div
        className={cn("min-w-0", hasTable ? "w-full" : "max-w-[min(82ch,100%)]")}
        data-entry-id={String(props.entry.entryId)}
        data-entry-kind="message"
      >
        {isPending ? <AssistantLoadingIndicator /> : null}
        {body}
        {showAssistantActions || showDuration ? (
          <AssistantResponseFooter
            durationMs={persistedDurationMs}
            metrics={props.metrics}
            showActions={showAssistantActions}
            showDuration={showDuration}
            text={props.entry.text}
            traceId={traceId}
            onOpenTrace={props.onOpenTrace}
          />
        ) : null}
      </div>
    );
  }

  return (
    <article
      className={cn(
        "flex items-start gap-3 justify-self-start self-start text-foreground",
        hasTable ? "w-full max-w-full" : "w-full max-w-[min(82ch,100%)]",
      )}
      data-entry-id={String(props.entry.entryId)}
      data-entry-kind="message"
    >
      <AssistantAvatar />
      <div className="min-w-0 flex-1">
        {isPending ? <AssistantLoadingIndicator /> : null}
        {body}
        {showAssistantActions || showDuration ? (
          <AssistantResponseFooter
            durationMs={persistedDurationMs}
            metrics={props.metrics}
            showActions={showAssistantActions}
            showDuration={showDuration}
            text={props.entry.text}
            traceId={traceId}
            onOpenTrace={props.onOpenTrace}
          />
        ) : null}
      </div>
    </article>
  );
});

function UserTranscriptMessage(props: {
  entryId: number;
  text: string;
  attachments?:
    | (TranscriptEntry extends infer T
        ? T extends { kind: "message"; attachments?: infer A }
          ? A
          : never
        : never)
    | undefined;
}) {
  const hasText = props.text.trim().length > 0;

  return (
    <article
      className="flex w-full max-w-[min(82ch,100%)] items-start gap-3 justify-self-start self-start text-foreground"
      data-entry-id={String(props.entryId)}
      data-entry-kind="message"
    >
      <div
        aria-hidden="true"
        className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border border-border bg-accent text-xs font-semibold text-foreground"
      >
        U
      </div>
      <div className="min-w-0 flex-1">
        {hasText ? (
          <div className="pt-0.5">
            <MarkdownText size="base" text={props.text} />
          </div>
        ) : null}
        {props.attachments !== undefined ? (
          <MessageAttachments attachments={props.attachments} />
        ) : null}
      </div>
    </article>
  );
}

function AssistantResponseFooter(props: {
  durationMs?: number | undefined;
  metrics?: AssistantResponseMetrics | undefined;
  showActions: boolean;
  showDuration: boolean;
  text: string;
  traceId?: string | undefined;
  onOpenTrace: (traceId: string) => void;
}) {
  const { copied, copy } = useCopyText(props.text);
  const traceId = props.traceId;

  return (
    <div className="mt-2.5 flex min-w-0 items-center gap-1">
      {props.showActions ? (
        <Button
          aria-label={copied ? "Response copied" : "Copy response"}
          className="h-7 min-h-7 w-7 rounded-md p-0 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
          title={copied ? "Copied" : "Copy response"}
          type="button"
          variant="ghost"
          onClick={() => void copy()}
        >
          <StudioIcon icon={copied ? Check : Copy} aria-hidden="true" />
        </Button>
      ) : null}
      {props.showActions ? (
        <HoverCard.Root openDelay={80} closeDelay={120}>
          <HoverCard.Trigger asChild>
            <Button
              aria-label="Response metrics"
              className="h-7 min-h-7 w-7 rounded-md p-0 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
              type="button"
              variant="ghost"
            >
              <StudioIcon icon={ChartBar} aria-hidden="true" />
            </Button>
          </HoverCard.Trigger>
          <HoverCard.Portal>
            <HoverCard.Content
              align="start"
              className="z-50 max-h-[var(--radix-hover-card-content-available-height)] w-80 overflow-y-auto rounded-xl border border-hair bg-popover p-4 text-popover-foreground shadow-lg outline-none"
              collisionPadding={12}
              side="bottom"
              sideOffset={8}
            >
              <ResponseMetricsTooltip metrics={props.metrics} />
            </HoverCard.Content>
          </HoverCard.Portal>
        </HoverCard.Root>
      ) : null}
      {!props.showActions || traceId === undefined ? null : (
        <Button
          aria-label={`Open trace ${traceId}`}
          className="h-7 min-h-7 w-7 rounded-md p-0 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
          title={`Open trace ${traceId}`}
          type="button"
          variant="ghost"
          onClick={() => props.onOpenTrace(traceId)}
        >
          <StudioIcon icon={Path} aria-hidden="true" />
        </Button>
      )}
      {props.showDuration && props.durationMs !== undefined ? (
        <WorkingDuration
          className={props.showActions ? "ml-2" : undefined}
          durationMs={props.durationMs}
        />
      ) : null}
    </div>
  );
}

type UsageSegment = { label: string; tokens: number; color: string };

export function ResponseMetricsTooltip(props: { metrics?: AssistantResponseMetrics | undefined }) {
  const usage = props.metrics?.usage;
  const duration = props.metrics?.durationMs;
  const hasUsage = usage?.totalTokens !== undefined;
  const input = usage?.inputTokens;
  const output = usage?.outputTokens;
  const cacheRead = usage?.cachedInputTokens;
  const cacheWrite = usage?.cacheCreationInputTokens;
  const hasCache = cacheRead !== undefined || cacheWrite !== undefined;
  const stats: Array<{ label: string; value: string }> = [{ label: "Cost", value: "Unavailable" }];

  if (duration !== undefined) {
    stats.push({ label: "Duration", value: formatResponseDuration(duration) });
  }

  if (input !== undefined && input > 0 && cacheRead !== undefined) {
    stats.push({ label: "Cache hit rate", value: `${((cacheRead / input) * 100).toFixed(1)}%` });
  }

  if (output !== undefined && output > 0 && duration !== undefined && duration > 0) {
    stats.push({
      label: "Output speed",
      value: `${formatMetricNumber(Math.round(output / (duration / 1000)))} tok/s`,
    });
  }

  const segments: UsageSegment[] = [];

  if (input !== undefined) {
    segments.push({
      label: "Uncached input",
      tokens: Math.max(0, input - (cacheRead ?? 0) - (cacheWrite ?? 0)),
      color: "bg-chart-1",
    });
  }

  if (cacheRead !== undefined) {
    segments.push({ label: "Cache read", tokens: cacheRead, color: "bg-chart-3" });
  }

  if (cacheWrite !== undefined) {
    segments.push({ label: "Cache write", tokens: cacheWrite, color: "bg-chart-4" });
  }

  if (output !== undefined) {
    segments.push({ label: "Output", tokens: output, color: "bg-chart-2" });
  }

  return (
    <div className="grid min-w-0 gap-5 text-xs leading-5">
      <div className="font-semibold text-foreground">Response metrics</div>
      {hasUsage ? (
        <UsageBreakdown
          hasCache={hasCache}
          input={input}
          segments={segments}
          total={usage?.totalTokens ?? 0}
        />
      ) : (
        <div className="text-muted-foreground">No usage metrics yet</div>
      )}
      <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3">
        {stats.map((stat) => (
          <div className="grid gap-0.5" key={stat.label}>
            <dt className="text-muted-foreground">{stat.label}</dt>
            <dd className="m-0 text-sm font-medium tabular-nums text-foreground">{stat.value}</dd>
          </div>
        ))}
      </dl>
      {props.metrics?.context === undefined ? null : (
        <ContextBreakdownSummary view={props.metrics.context} />
      )}
    </div>
  );
}

function UsageBreakdown(props: {
  hasCache: boolean;
  input?: number | undefined;
  segments: UsageSegment[];
  total: number;
}) {
  const sum = props.segments.reduce((acc, segment) => acc + segment.tokens, 0);
  const visible = props.hasCache
    ? props.segments
    : props.segments.filter((segment) => segment.label !== "Uncached input");

  return (
    <div className="grid gap-3">
      <div className="grid gap-0.5">
        <span className="text-muted-foreground">Total</span>
        <span className="text-2xl font-semibold leading-8 tracking-tight tabular-nums text-foreground">
          {formatMetricNumber(props.total)} tokens
        </span>
      </div>
      {sum > 0 ? (
        <div
          className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full"
          role="img"
          aria-label="Token usage breakdown"
        >
          {props.segments
            .filter((segment) => segment.tokens > 0)
            .map((segment) => (
              <span
                className={`h-full rounded-full ${segment.color}`}
                key={segment.label}
                style={{ width: `${(segment.tokens / sum) * 100}%` }}
                title={`${segment.label}: ${formatMetricNumber(segment.tokens)}`}
              />
            ))}
        </div>
      ) : null}
      <ul className="m-0 grid list-none gap-1.5 p-0">
        {props.input === undefined ? null : (
          <li className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full border border-muted-foreground/60"
            />
            <span className="text-muted-foreground">Input</span>
            <span className="ml-auto tabular-nums text-foreground">
              {formatMetricNumber(props.input)}
            </span>
          </li>
        )}
        {visible.map((segment) => (
          <li className="flex items-center gap-2" key={segment.label}>
            <span
              aria-hidden="true"
              className={`size-1.5 shrink-0 rounded-full ${segment.color}`}
            />
            <span className="text-muted-foreground">{segment.label}</span>
            <span className="ml-auto tabular-nums text-foreground">
              {formatMetricNumber(segment.tokens)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function formatMetricNumber(value: number): string {
  return value.toLocaleString();
}

function formatResponseDuration(value: number): string {
  if (value < 1000) {
    return `${value}ms`;
  }

  return `${(value / 1000).toFixed(1)}s`;
}

function AssistantLoadingIndicator() {
  return (
    <div
      aria-label="Assistant is thinking"
      aria-live="polite"
      className="inline-flex min-h-8 items-center gap-2 py-1 text-muted-foreground"
      role="status"
    >
      <span className="text-base font-medium">Thinking</span>
      <span className="flex items-center gap-1" aria-hidden="true">
        <span className="size-1 animate-pulse rounded-full bg-current motion-reduce:animate-none" />
        <span className="size-1 animate-pulse rounded-full bg-current [animation-delay:150ms] motion-reduce:animate-none" />
        <span className="size-1 animate-pulse rounded-full bg-current [animation-delay:300ms] motion-reduce:animate-none" />
      </span>
    </div>
  );
}

function MessageAttachments(props: {
  attachments: NonNullable<Extract<TranscriptEntry, { kind: "message" }>["attachments"]>;
}) {
  return (
    <div className="mt-2 flex max-w-full flex-wrap gap-2">
      {props.attachments.map((attachment, index) => {
        const key = `${attachment.kind}-${attachment.name ?? attachment.mediaType ?? index}-${index}`;

        if (attachment.kind === "image") {
          const src =
            attachment.url ??
            (attachment.data === undefined
              ? undefined
              : `data:${attachment.mediaType ?? "image/png"};base64,${attachment.data}`);
          return (
            <div className="overflow-hidden rounded-lg border border-hair bg-card" key={key}>
              {src === undefined ? (
                <div className="grid h-20 w-24 place-items-center px-2 text-center text-xs text-muted-foreground">
                  Image
                </div>
              ) : (
                <img
                  alt={attachment.name ?? "Attached image"}
                  className="h-20 w-24 object-cover"
                  src={src}
                />
              )}
            </div>
          );
        }

        return (
          <span
            className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-hair bg-card px-2 py-1 text-xs font-medium text-muted-foreground"
            key={key}
          >
            <span className="min-w-0 truncate">
              {attachment.name ?? attachment.mediaType ?? "Document"}
            </span>
          </span>
        );
      })}
    </div>
  );
}

function hasMarkdownTable(text: string): boolean {
  const lines = text.split("\n");
  return lines.some((line, index) => {
    const next = lines[index + 1];
    return (
      line.includes("|") &&
      next !== undefined &&
      /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(next)
    );
  });
}

function ToolEntry(props: {
  entry: ToolMessage;
  live?: boolean | undefined;
  decidingApprovals: Set<string>;
  answeringQuestions: Set<string>;
  onApprovalDecision: (approvalId: string, approved: boolean) => void;
  onQuestionAnswer: (
    questionId: string,
    answers: Array<{ questionId: string; answer: string; choice?: string; custom?: boolean }>,
  ) => void;
}) {
  const pendingApproval = props.entry.approval?.status === "pending";
  const pendingQuestion = props.entry.question?.status === "pending";
  const isPendingInteraction = pendingApproval || pendingQuestion;
  const renderedUI = renderStudioToolUI(props.entry, props.live);
  const hasRenderedUI = renderedUI !== null && renderedUI !== undefined;
  const [collapsed, setCollapsed] = useState(!isPendingInteraction && !hasRenderedUI);
  const [viewMode, setViewMode] = useState<"rendered" | "raw">("rendered");
  const previousPendingRef = useRef(isPendingInteraction);

  useEffect(() => {
    if (!previousPendingRef.current && isPendingInteraction) {
      setCollapsed(false);
    }

    previousPendingRef.current = isPendingInteraction;
  }, [isPendingInteraction]);

  const approval = props.entry.approval;
  const question = props.entry.question;
  const childEvents = props.entry.childEvents ?? [];
  const showRawPayloads = !hasRenderedUI || viewMode === "raw";
  const hasPayload =
    hasRenderedUI ||
    props.entry.args !== undefined ||
    props.entry.result !== undefined ||
    childEvents.length > 0 ||
    approval !== undefined ||
    question !== undefined;
  const argsPreview = toolArgsPreview(props.entry.args);
  const cancelledInteraction = approval?.status === "cancelled" || question?.status === "cancelled";
  const rejectedApproval = approval?.status === "rejected";
  const timedOutApproval = approval?.status === "timed_out";
  const deciding = approval !== undefined && props.decidingApprovals.has(approval.id);
  const answering = question !== undefined && props.answeringQuestions.has(question.id);
  let status: string | undefined;

  if (pendingApproval) {
    status = "Approval required";
  } else if (pendingQuestion) {
    status = "Input required";
  } else if (cancelledInteraction) {
    status = "Cancelled";
  } else if (rejectedApproval) {
    status = "Rejected";
  } else if (timedOutApproval) {
    status = "Timed out";
  } else if (props.live === true && props.entry.result === undefined) {
    status = "Running";
  }

  return (
    <article
      className="w-full justify-self-start text-foreground"
      data-entry-id={String(props.entry.entryId)}
      data-entry-kind="tool"
    >
      <div className="flex min-w-0 items-center gap-2">
        <Button
          aria-expanded={hasPayload ? !collapsed : undefined}
          aria-label={`${collapsed ? "Expand" : "Collapse"} ${props.entry.toolName} tool call`}
          className="-mx-2 h-8 min-h-8 min-w-0 flex-1 justify-start gap-2 rounded-lg border-0 bg-transparent px-2 py-0 text-left text-inherit shadow-none hover:bg-muted/50 hover:text-inherit"
          type="button"
          variant="ghost"
          onClick={() => setCollapsed((current) => !current)}
        >
          <StudioIcon
            icon={Lightning}
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
            data-tool-icon="action"
          />
          <strong className="shrink-0 font-mono text-sm font-medium text-foreground">
            {props.entry.toolName}
          </strong>
          {collapsed && argsPreview.length > 0 ? (
            <span className="flex min-w-0 items-center gap-3 overflow-hidden text-sm font-normal">
              {argsPreview.map((arg, index) => (
                <span
                  className="flex min-w-0 shrink items-baseline gap-1.5"
                  key={`${arg.key ?? "value"}-${index}`}
                >
                  {arg.key === undefined ? null : (
                    <span className="shrink-0 text-muted-foreground">{arg.key}</span>
                  )}
                  <span
                    className={cn(
                      "min-w-0 truncate",
                      arg.key === undefined ? "text-muted-foreground" : "text-foreground",
                    )}
                  >
                    {arg.value}
                  </span>
                </span>
              ))}
            </span>
          ) : null}
          {hasPayload ? (
            <StudioIcon
              icon={CaretDown}
              className={cn(
                "size-4 shrink-0 text-muted-foreground transition-transform",
                collapsed && "-rotate-90",
              )}
              aria-hidden="true"
            />
          ) : null}
          <span className="flex-1" />
          {status === undefined ? null : (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-normal text-muted-foreground">
              <span
                className={cn(
                  "size-1.5 rounded-full bg-dim",
                  status === "Running" && "animate-pulse bg-foreground motion-reduce:animate-none",
                  (cancelledInteraction || rejectedApproval || timedOutApproval) &&
                    "bg-destructive",
                )}
                aria-hidden="true"
              />
              {status}
            </span>
          )}
        </Button>
        {pendingApproval && approval !== undefined ? (
          <ToolApprovalActions
            disabled={deciding}
            onDecision={(approved) => props.onApprovalDecision(approval.id, approved)}
          />
        ) : null}
      </div>
      {collapsed || !hasPayload ? null : (
        <div className="ml-6 grid gap-3 py-2">
          {approval === undefined ? null : <ToolApprovalPanel approval={approval} />}
          {question === undefined ? null : (
            <ToolQuestionPanel
              disabled={answering}
              question={question}
              onAnswer={(answers) => props.onQuestionAnswer(question.id, answers)}
            />
          )}
          {hasRenderedUI ? (
            <div className="flex items-center gap-1" role="group" aria-label="Tool view mode">
              <Button
                aria-pressed={viewMode === "rendered"}
                className="h-6 px-2 text-xs"
                size="sm"
                type="button"
                variant={viewMode === "rendered" ? "secondary" : "ghost"}
                onClick={() => setViewMode("rendered")}
              >
                Rendered
              </Button>
              <Button
                aria-pressed={viewMode === "raw"}
                className="h-6 px-2 text-xs"
                size="sm"
                type="button"
                variant={viewMode === "raw" ? "secondary" : "ghost"}
                onClick={() => setViewMode("raw")}
              >
                Raw
              </Button>
            </div>
          ) : null}
          {hasRenderedUI && viewMode === "rendered" ? renderedUI : null}
          {!showRawPayloads || question !== undefined || props.entry.args === undefined ? null : (
            <ToolPayload title="Input" value={props.entry.args} />
          )}
          {childEvents.length === 0 ? null : <ChildAgentActivity events={childEvents} />}
          {!showRawPayloads || question !== undefined || props.entry.result === undefined ? null : (
            <ToolPayload title="Output" value={props.entry.result} />
          )}
        </div>
      )}
    </article>
  );
}

const ARGS_PREVIEW_MAX_PAIRS = 3;
const ARGS_PREVIEW_MAX_VALUE = 32;

type ArgPreview = { key?: string; value: string };

/** Key/value preview of a tool call's input, for the collapsed row. */
function toolArgsPreview(args: unknown): ArgPreview[] {
  const value = parseJsonArgs(args);

  if (value === undefined || value === null) {
    return [];
  }

  if (!isRecord(value)) {
    return [{ value: previewArgValue(value) }];
  }

  const entries = Object.entries(value);
  const shown: ArgPreview[] = entries
    .slice(0, ARGS_PREVIEW_MAX_PAIRS)
    .map(([key, item]) => ({ key, value: previewArgValue(item) }));

  if (entries.length > ARGS_PREVIEW_MAX_PAIRS) {
    shown.push({ value: `+${entries.length - ARGS_PREVIEW_MAX_PAIRS} more` });
  }

  return shown;
}

/** Tool inputs often arrive as a serialized JSON string. */
function parseJsonArgs(args: unknown): unknown {
  if (typeof args !== "string") {
    return args;
  }

  try {
    return JSON.parse(args) as unknown;
  } catch {
    return args;
  }
}

function previewArgValue(value: unknown): string {
  if (typeof value === "string") {
    return value.length > ARGS_PREVIEW_MAX_VALUE
      ? `${value.slice(0, ARGS_PREVIEW_MAX_VALUE)}…`
      : value;
  }

  if (Array.isArray(value)) {
    return `${value.length} items`;
  }

  if (isRecord(value)) {
    return "{…}";
  }

  return String(value);
}

function ChildAgentActivity(props: { events: NonNullable<ToolMessage["childEvents"]> }) {
  return (
    <div className="overflow-hidden rounded-lg bg-card">
      <div className="bg-muted px-3 py-2 text-xs font-semibold uppercase tracking-label text-muted-foreground">
        Subagent activity
      </div>
      <div className="grid gap-3 p-3">
        {props.events.map((event, index) => {
          const agentLabel = event.agentName ?? event.agentId;

          if (event.kind === "message" || event.kind === "reasoning") {
            return (
              <div
                className="grid gap-1 rounded-lg bg-card p-3"
                key={`${event.kind}-${event.agentId}-${index}`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Badge className="border-border bg-muted px-1.5 py-0.5 text-xs uppercase text-muted-foreground">
                    {event.kind === "reasoning" ? "Reasoning" : "Response"}
                  </Badge>
                  <span className="min-w-0 truncate text-xs font-semibold text-muted-foreground">
                    {agentLabel}
                  </span>
                </div>
                <MarkdownText size="base" text={event.text} />
              </div>
            );
          }

          return (
            <div
              className="grid gap-2 rounded-lg bg-card p-3"
              key={`${event.kind}-${event.agentId}-${event.toolName}-${event.callId ?? index}`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Badge className="border-hair bg-muted px-1.5 py-0.5 text-xs uppercase text-foreground">
                  Tool
                </Badge>
                <span className="min-w-0 truncate text-xs font-semibold text-muted-foreground">
                  {agentLabel} / {event.toolName}
                </span>
              </div>
              {event.args === undefined ? null : <ToolPayload title="Input" value={event.args} />}
              {event.result === undefined ? null : (
                <ToolPayload title="Output" value={event.result} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ToolQuestionPanel(props: {
  question: ToolQuestion;
  disabled: boolean;
  onAnswer: (
    answers: Array<{ questionId: string; answer: string; choice?: string; custom?: boolean }>,
  ) => void;
}) {
  const [values, setValues] = useState<Record<string, QuestionDraft>>({});
  const [activeQuestionIndex, setActiveQuestionIndex] = useState(0);
  const pending = props.question.status === "pending";
  const total = props.question.questions.length;

  const answers = props.question.questions.map((question) => {
    const draft = values[question.id];
    const customAnswer = draft?.customValue?.trim() ?? "";
    const answer = customAnswer.length > 0 ? customAnswer : draft?.answer;
    const normalized: { questionId: string; answer: string; choice?: string; custom?: boolean } = {
      questionId: question.id,
      answer: answer?.trim() ?? "",
    };

    if (draft?.choice !== undefined) normalized.choice = draft.choice;

    if (customAnswer.length > 0) normalized.custom = true;

    return normalized;
  });
  const activeIndex = total === 0 ? 0 : Math.min(activeQuestionIndex, total - 1);
  const activeQuestion = props.question.questions[activeIndex];
  const activeAnswer = answers[activeIndex]?.answer ?? "";
  const answeredCount = answers.filter((answer) => answer.answer.length > 0).length;
  const canAdvance = activeAnswer.length > 0;
  const canSubmit = pending && answers.every((answer) => answer.answer.length > 0);
  const firstQuestion = activeIndex === 0;
  const lastQuestion = activeIndex >= total - 1;

  if (activeQuestion === undefined) {
    return (
      <div className="rounded-lg border border-border bg-background p-4 text-sm font-medium text-muted-foreground">
        No questions
      </div>
    );
  }

  const goPrevious = () => setActiveQuestionIndex((current) => Math.max(0, current - 1));
  const goNext = () =>
    setActiveQuestionIndex((current) => Math.min(props.question.questions.length - 1, current + 1));
  const updateDraft = (questionId: string, value: QuestionDraft) =>
    setValues((current) => ({
      ...current,
      [questionId]: value,
    }));

  function renderFooter() {
    if (pending) {
      return (
        <div className="flex min-w-0 items-center justify-between gap-3 rounded-none bg-muted px-3 py-2">
          <div className="min-w-0 text-xs font-semibold uppercase tracking-label text-muted-foreground">
            {answeredCount}/{total} answered
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {firstQuestion ? null : (
              <Button type="button" variant="secondary" onClick={goPrevious}>
                Back
              </Button>
            )}
            {lastQuestion ? (
              <Button
                className="h-9 min-h-9 px-4"
                disabled={props.disabled || !canSubmit}
                type="button"
                onClick={() => props.onAnswer(answers)}
              >
                Submit answers
              </Button>
            ) : (
              <Button
                className="h-9 min-h-9 px-4"
                disabled={props.disabled || !canAdvance}
                type="button"
                onClick={goNext}
              >
                Next question
              </Button>
            )}
          </div>
        </div>
      );
    }

    if (total > 1) {
      return (
        <div className="flex min-w-0 items-center justify-between gap-3 rounded-none bg-muted px-3 py-2">
          <div className="min-w-0 text-xs font-semibold uppercase tracking-label text-foreground">
            Answered
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button disabled={firstQuestion} type="button" variant="secondary" onClick={goPrevious}>
              Back
            </Button>
            <Button disabled={lastQuestion} type="button" variant="secondary" onClick={goNext}>
              Next
            </Button>
          </div>
        </div>
      );
    }

    return null;
  }

  return (
    <div className="grid gap-3">
      {props.question.status === "cancelled" ? (
        <div className="rounded-lg bg-card px-3 py-2.5 text-sm font-medium text-muted-foreground">
          Question cancelled
        </div>
      ) : null}
      <QuestionPromptControl
        key={activeQuestion.id}
        disabled={props.disabled || !pending}
        index={activeIndex}
        total={total}
        question={activeQuestion}
        value={values[activeQuestion.id]}
        answer={props.question.answers?.find((answer) => answer.questionId === activeQuestion.id)}
        onChange={(value) => updateDraft(activeQuestion.id, value)}
        onAdvance={lastQuestion ? undefined : goNext}
      />
      {renderFooter()}
    </div>
  );
}

type QuestionDraft = {
  answer?: string;
  choice?: string;
  customValue?: string;
};

function QuestionPromptControl(props: {
  question: ToolQuestion["questions"][number];
  value: QuestionDraft | undefined;
  answer: NonNullable<ToolQuestion["answers"]>[number] | undefined;
  disabled: boolean;
  index: number;
  total: number;
  onChange: (value: QuestionDraft) => void;
  onAdvance: (() => void) | undefined;
}) {
  const submittedAnswer = props.answer?.answer;
  const draftAnswer = questionDraftAnswer(props.value);
  let state: "Answered" | "Ready" | "Waiting" = "Waiting";

  if (submittedAnswer !== undefined) {
    state = "Answered";
  } else if (draftAnswer.length > 0) {
    state = "Ready";
  }

  return (
    <section className="grid gap-4 rounded-lg bg-card p-4">
      <div className="flex min-w-0 items-start justify-between gap-4">
        <div className="grid min-w-0 gap-2">
          <div className="text-xs font-semibold uppercase tracking-label text-muted-foreground">
            Question {props.index + 1} of {props.total}
          </div>
          <h3 className="m-0 text-base font-semibold leading-7 text-foreground [overflow-wrap:anywhere]">
            {props.question.question}
          </h3>
        </div>
        <span
          className={cn(
            "shrink-0 text-xs font-semibold uppercase tracking-label",
            state === "Answered" && "text-foreground",
            state === "Ready" && "text-foreground",
            state === "Waiting" && "text-muted-foreground",
          )}
        >
          {state}
        </span>
      </div>
      {submittedAnswer === undefined ? null : (
        <div className="rounded-lg border border-hair bg-muted px-3 py-2 text-sm font-medium text-foreground">
          {submittedAnswer}
        </div>
      )}
      {submittedAnswer === undefined && props.question.choices.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {props.question.choices.map((choice) => {
            const active = props.value?.choice === choice.value;
            return (
              <Button
                key={choice.value}
                className={cn("h-8 min-h-8 px-3 text-xs", active && "border-foreground")}
                disabled={props.disabled}
                size="sm"
                type="button"
                variant={active ? "default" : "secondary"}
                onClick={() => {
                  props.onChange({
                    answer: choice.value,
                    choice: choice.value,
                    customValue: "",
                  });
                  props.onAdvance?.();
                }}
              >
                {choice.label}
              </Button>
            );
          })}
        </div>
      ) : null}
      {submittedAnswer !== undefined ||
      (props.question.choices.length > 0 && !props.question.allowCustom) ? null : (
        <Textarea
          className="min-h-24 text-sm"
          disabled={props.disabled}
          placeholder="Type a custom answer"
          rows={3}
          value={props.value?.customValue ?? ""}
          onChange={(event) => {
            const nextCustomValue = event.currentTarget.value;
            const nextDraft: QuestionDraft = { customValue: nextCustomValue };

            if (nextCustomValue.trim().length === 0) {
              if (props.value?.answer !== undefined) nextDraft.answer = props.value.answer;

              if (props.value?.choice !== undefined) nextDraft.choice = props.value.choice;
            }

            props.onChange(nextDraft);
          }}
        />
      )}
    </section>
  );
}

function questionDraftAnswer(value: QuestionDraft | undefined): string {
  const customAnswer = value?.customValue?.trim() ?? "";
  return customAnswer.length > 0 ? customAnswer : (value?.answer?.trim() ?? "");
}

function ToolApprovalPanel(props: { approval: ToolApproval }) {
  return (
    <div className="grid gap-2 rounded-lg bg-card px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <Badge
          className={cn(
            "border-hair bg-background px-1.5 py-0.5 text-xs uppercase text-muted-foreground",
            props.approval.status === "approved" && "text-foreground",
            props.approval.status === "rejected" && "text-destructive",
          )}
        >
          Approval
        </Badge>
        <div className="min-w-0">
          <div className="text-sm font-medium text-foreground">{approvalLabel(props.approval)}</div>
        </div>
      </div>
      {props.approval.reason === undefined ? null : (
        <div className="text-xs font-medium text-muted-foreground [overflow-wrap:anywhere]">
          {props.approval.reason}
        </div>
      )}
    </div>
  );
}

function ToolApprovalActions(props: {
  disabled: boolean;
  onDecision: (approved: boolean) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        className="h-8 min-h-8 border-0 bg-transparent px-3 text-sm text-muted-foreground shadow-none hover:bg-status-danger-fill hover:text-destructive"
        disabled={props.disabled}
        size="sm"
        type="button"
        variant="ghost"
        onClick={() => props.onDecision(false)}
      >
        Reject
      </Button>
      <Button
        className="h-8 min-h-8 px-3 text-sm"
        disabled={props.disabled}
        size="sm"
        type="button"
        onClick={() => props.onDecision(true)}
      >
        Approve
      </Button>
    </div>
  );
}
