import type { UIToolMessagePart } from "@anvia/client";
import type { JsonValue } from "@anvia/core/completion";
import { defineComposeUITool, showChart, showTable } from "@anvia/core/ui";
import {
  composeToolUIRenderers,
  createComposedUIRenderer,
  createToolUIRenderer,
  UIChart,
  UITable,
} from "@anvia/react/ui";
import type { ReactNode } from "react";
import type { ToolMessage } from "../shared/types";

const CHART_CLASS =
  "grid gap-2 text-xs [&_[data-ui-slot=legend-item]]:inline-flex [&_[data-ui-slot=legend-item]]:items-center [&_[data-ui-slot=legend-item]]:gap-1.5 [&_[data-ui-slot=legend-swatch]]:size-2.5 [&_[data-ui-slot=legend-swatch]]:rounded-xs [&_[data-ui-slot=legend]]:flex [&_[data-ui-slot=legend]]:flex-wrap [&_[data-ui-slot=legend]]:gap-3 [&_[data-ui-slot=title]]:font-medium [&_[data-ui-slot=title]]:text-foreground";

const TABLE_CLASS =
  "w-full text-xs [&_caption]:mb-2 [&_caption]:text-left [&_caption]:font-medium [&_caption]:text-foreground [&_table]:w-full [&_table]:border-collapse [&_td]:border-t [&_td]:border-border [&_td]:px-2 [&_td]:py-1.5 [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-medium [&_th]:text-muted-foreground";

const studioComposeUI = defineComposeUITool({ components: [showChart, showTable] });

const studioBasicToolUIRenderer = createToolUIRenderer(
  [showChart, showTable],
  {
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
            className={CHART_CLASS}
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
            className={TABLE_CLASS}
            columns={state.input.columns}
            rows={state.input.rows}
            title={state.input.title}
          />
        </div>
      );
    },
  },
  {
    errorBoundary: true,
    errorFallback: (error) => (
      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
        {error.message}
      </div>
    ),
  },
);

const studioComposedUIRenderer = createComposedUIRenderer(
  studioComposeUI,
  [showChart, showTable],
  {
    show_chart: (props) => <UIChart className={CHART_CLASS} {...props} />,
    show_table: (props) => (
      <div className="overflow-x-auto">
        <UITable className={TABLE_CLASS} {...props} />
      </div>
    ),
  },
  {
    loading: () => (
      <div className="rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground">
        Composing UI…
      </div>
    ),
    error: (message) => (
      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
        {message}
      </div>
    ),
    layouts: {
      card: ({ title, subtitle, children }) => (
        <section className="rounded-lg border border-border bg-card p-3">
          {title !== undefined || subtitle !== undefined ? (
            <header className="mb-2">
              {title !== undefined ? (
                <h3 className="text-xs font-medium text-foreground">{title}</h3>
              ) : null}
              {subtitle !== undefined ? (
                <p className="text-xs text-muted-foreground">{subtitle}</p>
              ) : null}
            </header>
          ) : null}
          <div>{children}</div>
        </section>
      ),
      metric: ({ label, value, change, trend }) => {
        let changeClass = "text-[11px] text-muted-foreground";

        if (trend === "up") {
          changeClass = "text-[11px] text-emerald-600 dark:text-emerald-400";
        } else if (trend === "down") {
          changeClass = "text-[11px] text-destructive";
        }

        return (
          <div className="grid gap-0.5 rounded-lg border border-border bg-card p-3">
            <span className="text-[11px] text-muted-foreground">{label}</span>
            <strong className="text-base font-semibold text-foreground">{value}</strong>
            {change !== undefined ? <span className={changeClass}>{change}</span> : null}
          </div>
        );
      },
      badge: ({ text, tone }) => {
        let toneClass = "border-border bg-muted text-foreground";

        if (tone === "success") {
          toneClass =
            "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
        } else if (tone === "warning") {
          toneClass = "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
        } else if (tone === "danger") {
          toneClass = "border-destructive/40 bg-destructive/10 text-destructive";
        } else if (tone === "info") {
          toneClass = "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300";
        }

        return (
          <span
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${toneClass}`}
          >
            {text}
          </span>
        );
      },
    },
  },
);

const studioToolUIRenderer = composeToolUIRenderers(
  studioBasicToolUIRenderer,
  studioComposedUIRenderer,
);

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

  if (live === true && typeof entry.args === "string") {
    try {
      const parsed = JSON.parse(entry.args) as JsonValue;
      return {
        ...base,
        state: "input-available",
        input: parsed,
      };
    } catch {
      return {
        ...base,
        state: "input-streaming",
        input: entry.args,
      };
    }
  }

  return {
    ...base,
    state: "input-available",
    input: toJsonValue(entry.args),
  };
}

const UI_TOOL_NAMES = new Set<string>([showChart.name, showTable.name, studioComposeUI.name]);

export function renderStudioToolUI(entry: ToolMessage, live?: boolean): ReactNode {
  if (!UI_TOOL_NAMES.has(entry.toolName)) {
    return null;
  }

  return studioToolUIRenderer(toToolMessagePart(entry, live));
}
