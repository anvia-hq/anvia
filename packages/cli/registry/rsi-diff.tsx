"use client";

import type { HarnessDiffEntry } from "@anvia/rsi";
import { formatHarnessDiff, type RsiFormattedDiffEntry } from "@anvia/rsi/protocol";

export type RsiDiffProps = {
  readonly entries?: readonly HarnessDiffEntry[] | undefined;
  readonly formatted?: readonly RsiFormattedDiffEntry[] | undefined;
  readonly emptyMessage?: string | undefined;
  readonly className?: string | undefined;
};

function joinClasses(...classes: (string | false | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}

function kindBadgeClasses(kind: RsiFormattedDiffEntry["kind"]): string {
  if (kind === "added") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }

  if (kind === "removed") {
    return "border-destructive/30 bg-destructive/10 text-destructive";
  }

  return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
}

export function RsiDiff({
  entries,
  formatted,
  emptyMessage = "No harness configuration changes.",
  className,
}: RsiDiffProps) {
  const rows = formatted ?? (entries !== undefined ? formatHarnessDiff(entries) : []);

  if (rows.length === 0) {
    return (
      <div
        className={joinClasses(
          "rounded-xl border border-dashed px-4 py-6 text-center text-xs text-muted-foreground",
          className,
        )}
      >
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className={joinClasses("grid gap-2.5", className)}>
      {rows.map((row) => (
        <div
          key={row.field}
          className="overflow-hidden rounded-xl border bg-card text-card-foreground"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-xs font-medium text-foreground">{row.label}</span>
              <span className="truncate font-mono text-[11px] text-muted-foreground">
                {row.field}
              </span>
            </div>
            <span
              className={joinClasses(
                "rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize",
                kindBadgeClasses(row.kind),
              )}
            >
              {row.kind}
            </span>
          </div>

          <div className="grid gap-2 p-3">
            <p className="text-xs text-muted-foreground">{row.summary}</p>
            <div className="grid gap-2 md:grid-cols-2">
              {row.kind !== "added" ? (
                <div
                  className={joinClasses("grid gap-1", row.kind === "removed" && "md:col-span-2")}
                >
                  <span className="text-[11px] font-medium text-muted-foreground">Before</span>
                  <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-destructive/20 bg-destructive/5 p-2.5 font-mono text-xs text-foreground">
                    {row.beforeText.length > 0 ? row.beforeText : "(empty)"}
                  </pre>
                </div>
              ) : null}

              {row.kind !== "removed" ? (
                <div className={joinClasses("grid gap-1", row.kind === "added" && "md:col-span-2")}>
                  <span className="text-[11px] font-medium text-muted-foreground">After</span>
                  <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-2.5 font-mono text-xs text-foreground">
                    {row.afterText.length > 0 ? row.afterText : "(empty)"}
                  </pre>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
