import type { UIToolMessagePart } from "@anvia/client";
import type { JsonValue } from "@anvia/core/completion";
import { showChart, showTable } from "@anvia/core/ui";
import { createToolUIRenderer, UIChart, UITable } from "@anvia/react/ui";
import type { ReactNode } from "react";
import type { ToolMessage } from "../shared/types";

const studioToolUIRenderer = createToolUIRenderer([showChart, showTable], {
  show_chart: (state) => {
    if (state.status === "streaming") {
      return (
        <div className="rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground">
          Rendering chart…
        </div>
      );
    }

    if (state.status === "invalid" || state.status === "error") {
      return (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
          {state.error.message}
        </div>
      );
    }

    return (
      <div className="rounded-lg border border-border bg-card p-3">
        <UIChart
          className="grid gap-2 text-xs [&_[data-ui-slot=legend-item]]:inline-flex [&_[data-ui-slot=legend-item]]:items-center [&_[data-ui-slot=legend-item]]:gap-1.5 [&_[data-ui-slot=legend-swatch]]:size-2.5 [&_[data-ui-slot=legend-swatch]]:rounded-xs [&_[data-ui-slot=legend]]:flex [&_[data-ui-slot=legend]]:flex-wrap [&_[data-ui-slot=legend]]:gap-3 [&_[data-ui-slot=title]]:font-medium [&_[data-ui-slot=title]]:text-foreground"
          kind={state.input.kind}
          labels={state.input.labels}
          series={state.input.series}
          title={state.input.title}
        />
      </div>
    );
  },
  show_table: (state) => {
    if (state.status === "streaming") {
      return (
        <div className="rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground">
          Rendering table…
        </div>
      );
    }

    if (state.status === "invalid" || state.status === "error") {
      return (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
          {state.error.message}
        </div>
      );
    }

    return (
      <div className="overflow-x-auto rounded-lg border border-border bg-card p-3">
        <UITable
          className="w-full text-xs [&_caption]:mb-2 [&_caption]:text-left [&_caption]:font-medium [&_caption]:text-foreground [&_table]:w-full [&_table]:border-collapse [&_td]:border-t [&_td]:border-border [&_td]:px-2 [&_td]:py-1.5 [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-medium [&_th]:text-muted-foreground"
          columns={state.input.columns}
          rows={state.input.rows}
          title={state.input.title}
        />
      </div>
    );
  },
});

function toJsonValue(value: unknown): JsonValue {
  if (value === undefined) return null;

  if (typeof value === "string") {
    try {
      return JSON.parse(value) as JsonValue;
    } catch {
      return value;
    }
  }

  return value as JsonValue;
}

function toToolMessagePart(entry: ToolMessage, live?: boolean): UIToolMessagePart {
  const base = {
    id: `studio-tool-${entry.entryId}`,
    type: "tool" as const,
    toolName: entry.toolName,
    toolCallId: entry.callId ?? `studio-call-${entry.entryId}`,
  };

  if (entry.result !== undefined) {
    return {
      ...base,
      state: "output-available",
      input: toJsonValue(entry.args),
      output: toJsonValue(entry.result),
    };
  }

  if (live === true && entry.args === undefined) {
    return {
      ...base,
      state: "input-streaming",
      input: "",
    };
  }

  return {
    ...base,
    state: "input-available",
    input: toJsonValue(entry.args),
  };
}

const UI_TOOL_NAMES = new Set<string>([showChart.name, showTable.name]);

export function renderStudioToolUI(entry: ToolMessage, live?: boolean): ReactNode {
  if (!UI_TOOL_NAMES.has(entry.toolName)) {
    return null;
  }

  return studioToolUIRenderer(toToolMessagePart(entry, live));
}
