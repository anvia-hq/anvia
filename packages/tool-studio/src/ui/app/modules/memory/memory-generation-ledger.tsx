import { getAssistantGenerationMetadata, type Message } from "@anvia/core/completion";
import type { StudioMemoryMessageRecord } from "../../../../types";
import { formatTimeAgo } from "../shared/format";

type AssistantMessage = Extract<Message, { role: "assistant" }>;

export type MemoryGenerationRow = {
  position: number;
  runId: string;
  turn: number;
  createdAt: string;
  preview: string;
  generation: ReturnType<typeof getAssistantGenerationMetadata>;
};

export function memoryGenerationRows(records: StudioMemoryMessageRecord[]): MemoryGenerationRow[] {
  return records.flatMap((record) => {
    if (record.message.role !== "assistant") {
      return [];
    }

    return [
      {
        position: record.position,
        runId: record.runId,
        turn: record.turn,
        createdAt: record.createdAt,
        preview: assistantPreview(record.message),
        generation: getAssistantGenerationMetadata(record.message),
      },
    ];
  });
}

export function MemoryGenerationLedger(props: { records: StudioMemoryMessageRecord[] }) {
  const rows = memoryGenerationRows(props.records);
  return (
    <section className="grid min-w-0 gap-3">
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <h3 className="m-0 text-sm font-medium text-foreground">Model responses</h3>
        <span className="text-xs tabular-nums text-muted-foreground">{rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">No persisted assistant responses.</p>
      ) : (
        <ol className="m-0 grid list-none gap-1 p-0">
          {rows.map((row, index) => (
            <GenerationRow index={index} row={row} key={`${row.position}:${row.runId}`} />
          ))}
        </ol>
      )}
    </section>
  );
}

function GenerationRow(props: { index: number; row: MemoryGenerationRow }) {
  const generation = props.row.generation;
  const usage = generation?.usage;
  return (
    <li className="grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)_auto] items-baseline gap-3 rounded-md bg-card px-3 py-2.5">
      <span className="text-xs tabular-nums text-muted-foreground">{props.index + 1}</span>
      <div className="grid min-w-0 gap-0.5">
        <p className="m-0 truncate text-sm text-foreground" title={props.row.preview}>
          {props.row.preview}
        </p>
        <p className="m-0 truncate text-xs text-muted-foreground">
          {generation === undefined
            ? "Usage unavailable"
            : `${generation.provider} / ${generation.modelId}`}
        </p>
      </div>
      <div className="grid justify-items-end gap-0.5 text-xs tabular-nums text-muted-foreground">
        {usage === undefined ? null : (
          <span
            className="text-foreground"
            title={usageTitle(usage)}
          >{`${usage.totalTokens.toLocaleString()} tokens`}</span>
        )}
        <span>{formatTimeAgo(props.row.createdAt)}</span>
      </div>
    </li>
  );
}

function usageTitle(usage: NonNullable<MemoryGenerationRow["generation"]>["usage"]): string {
  return [
    `${usage.inputTokens.toLocaleString()} input`,
    `${usage.outputTokens.toLocaleString()} output`,
    `${usage.cachedInputTokens.toLocaleString()} cached`,
    `${usage.cacheCreationInputTokens.toLocaleString()} cache write`,
  ].join(" · ");
}

function assistantPreview(message: AssistantMessage): string {
  if (typeof message.content === "string") {
    return message.content.trim().length > 0
      ? truncatePreview(message.content)
      : "Assistant response";
  }

  const text = message.content
    .flatMap((content) => (content.type === "text" ? [content.text] : []))
    .join("\n")
    .trim();

  if (text.length > 0) {
    return truncatePreview(text);
  }

  const toolNames = message.content.flatMap((content) =>
    content.type === "tool-call" ? [content.toolName] : [],
  );

  if (toolNames.length > 0) {
    return `Tool call${toolNames.length === 1 ? "" : "s"}: ${toolNames.join(", ")}`;
  }

  const reasoning = message.content
    .flatMap((content) => (content.type === "reasoning" ? [content.text] : []))
    .join("\n")
    .trim();

  if (reasoning.length > 0) {
    return truncatePreview(reasoning);
  }

  const imageCount = message.content.filter((content) => content.type === "image").length;
  return imageCount > 0
    ? `${imageCount} generated image${imageCount === 1 ? "" : "s"}`
    : "Assistant response";
}

function truncatePreview(value: string): string {
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length > 220 ? `${compact.slice(0, 217)}...` : compact;
}
