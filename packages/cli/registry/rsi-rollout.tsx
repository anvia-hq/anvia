"use client";

import type { RolloutState, RsiRevisionMetrics } from "@anvia/rsi";
import { RsiClientError, type RsiClient } from "@anvia/rsi/client";
import { summarizeRolloutStatus, type RsiRolloutSummary } from "@anvia/rsi/protocol";
import { useEffect, useRef, useState, type FormEvent } from "react";

export type RsiRolloutProps = {
  readonly client: RsiClient;
  readonly rollout: RolloutState;
  readonly rolloutSummary?: RsiRolloutSummary | undefined;
  readonly championMetrics?: RsiRevisionMetrics | undefined;
  readonly canaryMetrics?: RsiRevisionMetrics | undefined;
  readonly scopeKey?: string | undefined;
  readonly allowEvolve?: boolean | undefined;
  readonly onActionComplete?: (() => void | Promise<void>) | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
  readonly className?: string | undefined;
};

type ActiveAction = "pause" | "resume" | "evolve" | "check" | "rollback" | null;

function joinClasses(...classes: (string | false | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function getErrorMessage(error: unknown): string {
  if (error instanceof RsiClientError && error.issues.length > 0) {
    return `${error.message} (${error.issues.join("; ")})`;
  }

  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }

  return "Action failed.";
}

function formatPercent(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

function formatDuration(ms: number): string {
  if (ms >= 1_000) {
    return `${(ms / 1_000).toFixed(2)}s`;
  }

  return `${Math.round(ms)}ms`;
}

function formatCost(cost: number | undefined): string {
  if (cost === undefined) return "—";

  return `$${cost.toFixed(4)}`;
}

function phaseBadgeClasses(phase: RsiRolloutSummary["phase"]): string {
  if (phase === "canary") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  }

  if (phase === "paused") {
    return "border-destructive/30 bg-destructive/10 text-destructive";
  }

  if (phase === "cooldown") {
    return "border-border bg-muted text-muted-foreground";
  }

  return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
}

function phaseLabel(summary: RsiRolloutSummary): string {
  if (summary.phase === "canary") {
    return `Canary ${summary.canaryPercent}%`;
  }

  if (summary.phase === "paused") {
    return "Paused";
  }

  if (summary.phase === "cooldown") {
    return "Cooldown";
  }

  return "Steady";
}

function MetricsCard({
  title,
  revisionId,
  metrics,
}: {
  readonly title: string;
  readonly revisionId: string;
  readonly metrics: RsiRevisionMetrics;
}) {
  return (
    <div className="grid gap-2.5 rounded-xl border bg-background p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">{title}</span>
        <span className="truncate font-mono text-[11px] text-muted-foreground">{revisionId}</span>
      </div>
      <dl className="grid grid-cols-3 gap-2 text-xs tabular-nums sm:grid-cols-6">
        <div>
          <dt className="text-[11px] text-muted-foreground">Runs</dt>
          <dd className="font-medium text-foreground">{metrics.totalRuns}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">Error</dt>
          <dd className="font-medium text-foreground">{formatPercent(metrics.errorRate)}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">Neg. FB</dt>
          <dd className="font-medium text-foreground">
            {formatPercent(metrics.negativeFeedbackRate)}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">Latency</dt>
          <dd className="font-medium text-foreground">{formatDuration(metrics.meanDurationMs)}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">Tokens</dt>
          <dd className="font-medium text-foreground">{Math.round(metrics.meanTokens)}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">Cost</dt>
          <dd className="font-medium text-foreground">{formatCost(metrics.meanCost)}</dd>
        </div>
      </dl>
    </div>
  );
}

export function RsiRollout({
  client,
  rollout,
  rolloutSummary,
  championMetrics,
  canaryMetrics,
  scopeKey,
  allowEvolve = true,
  onActionComplete,
  onError,
  className,
}: RsiRolloutProps) {
  const [activeAction, setActiveAction] = useState<ActiveAction>(null);
  const [confirmRollback, setConfirmRollback] = useState(false);
  const [rollbackReason, setRollbackReason] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const summary =
    rolloutSummary ??
    summarizeRolloutStatus(rollout, {
      championMetrics,
      canaryMetrics,
    });
  const effectiveScopeKey = scopeKey ?? rollout.scopeKey;
  const busy = activeAction !== null;

  const epochRef = useRef(0);
  const busyRef = useRef(false);
  const actionControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    epochRef.current += 1;
    actionControllerRef.current?.abort();
    actionControllerRef.current = null;
    busyRef.current = false;

    setActiveAction(null);
    setConfirmRollback(false);
    setRollbackReason("");
    setStatusMessage(undefined);
    setErrorMessage(undefined);

    return () => {
      epochRef.current += 1;
      actionControllerRef.current?.abort();
      actionControllerRef.current = null;
      busyRef.current = false;
    };
  }, [client.baseUrl, client.agentId, rollout.agentId, effectiveScopeKey]);

  const runAction = async (
    action: Exclude<ActiveAction, null>,
    execute: (signal: AbortSignal) => Promise<string>,
  ): Promise<void> => {
    if (busyRef.current) return;

    const epoch = epochRef.current;
    const controller = new AbortController();
    actionControllerRef.current?.abort();
    actionControllerRef.current = controller;
    busyRef.current = true;

    setActiveAction(action);
    setErrorMessage(undefined);
    setStatusMessage(undefined);

    try {
      const message = await execute(controller.signal);

      if (epochRef.current !== epoch || controller.signal.aborted) {
        return;
      }

      setStatusMessage(message);
      setConfirmRollback(false);
      setRollbackReason("");
      await onActionComplete?.();
    } catch (error) {
      if (epochRef.current !== epoch || controller.signal.aborted || isAbortError(error)) {
        return;
      }

      setErrorMessage(getErrorMessage(error));
      onError?.(error);
    } finally {
      if (actionControllerRef.current === controller) {
        actionControllerRef.current = null;
      }

      if (epochRef.current === epoch) {
        busyRef.current = false;
        setActiveAction(null);
      }
    }
  };

  const handleRollbackSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    void runAction("rollback", async (signal) => {
      const trimmed = rollbackReason.trim();
      const next = await client.rollback(
        {
          scopeKey: effectiveScopeKey,
          reason: trimmed.length > 0 ? trimmed : undefined,
        },
        { signal },
      );
      return `Rolled back to ${next.championId}.`;
    });
  };

  const clampedCanaryPercent = Math.min(100, Math.max(0, summary.canaryPercent));

  return (
    <section
      className={joinClasses(
        "grid gap-4 rounded-2xl border bg-card p-4 text-card-foreground",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-foreground">Rollout</h2>
            <span
              className={joinClasses(
                "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                phaseBadgeClasses(summary.phase),
              )}
            >
              {phaseLabel(summary)}
            </span>
            {effectiveScopeKey !== undefined ? (
              <span className="rounded-full border bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                scope:{effectiveScopeKey}
              </span>
            ) : null}
          </div>
          <p className="font-mono text-xs text-muted-foreground">
            Champion: {summary.championId}
            {summary.canaryId !== undefined ? ` · Canary: ${summary.canaryId}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {allowEvolve ? (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction("evolve", async (signal) => {
                  const cycle = await client.evolve({ scopeKey: effectiveScopeKey }, { signal });
                  return `Cycle ${cycle.status}: ${cycle.reason}`;
                })
              }
              className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              {activeAction === "evolve" ? "Evolving..." : "Run evolve"}
            </button>
          ) : null}

          {summary.canaryId !== undefined ? (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction("check", async (signal) => {
                  const result = await client.checkRollouts(
                    { scopeKey: effectiveScopeKey },
                    { signal },
                  );
                  return `Canary check: ${result.action}`;
                })
              }
              className="rounded-lg border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              {activeAction === "check" ? "Checking..." : "Check canary"}
            </button>
          ) : null}

          {summary.paused ? (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction("resume", async (signal) => {
                  await client.resume({ scopeKey: effectiveScopeKey }, { signal });
                  return "Rollout resumed.";
                })
              }
              className="rounded-lg border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              {activeAction === "resume" ? "Resuming..." : "Resume"}
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runAction("pause", async (signal) => {
                  await client.pause({ scopeKey: effectiveScopeKey }, { signal });
                  return "Rollout paused.";
                })
              }
              className="rounded-lg border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              {activeAction === "pause" ? "Pausing..." : "Pause"}
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            aria-expanded={confirmRollback}
            onClick={() => {
              setConfirmRollback((open) => !open);
              setErrorMessage(undefined);
            }}
            className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-1.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            Rollback
          </button>
        </div>
      </div>

      {summary.canaryId !== undefined ? (
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
            <span>Canary traffic allocation (stage {summary.stageIndex + 1})</span>
            <span className="font-medium text-foreground">{summary.canaryPercent}%</span>
          </div>
          <div
            role="progressbar"
            aria-label="Canary traffic allocation"
            aria-valuenow={clampedCanaryPercent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-amber-500 transition-all"
              style={{ width: `${clampedCanaryPercent}%` }}
            />
          </div>
        </div>
      ) : null}

      {confirmRollback ? (
        <form
          onSubmit={handleRollbackSubmit}
          className="grid gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3"
        >
          <p className="text-xs font-medium text-destructive">
            {summary.canaryId !== undefined
              ? `Abort canary ${summary.canaryId} and return 100% traffic to ${summary.championId}?`
              : `Roll back champion ${summary.championId} to its previous revision?`}
          </p>
          <input
            type="text"
            value={rollbackReason}
            disabled={busy}
            aria-label="Rollback reason"
            onChange={(event) => setRollbackReason(event.target.value)}
            placeholder="Optional rollback reason..."
            className="w-full rounded-lg border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmRollback(false)}
              className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-destructive px-2.5 py-1 text-xs font-medium text-destructive-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              {activeAction === "rollback" ? "Rolling back..." : "Confirm rollback"}
            </button>
          </div>
        </form>
      ) : null}

      <div className="grid gap-2.5">
        {championMetrics !== undefined ? (
          <MetricsCard title="Champion" revisionId={summary.championId} metrics={championMetrics} />
        ) : null}
        {summary.canaryId !== undefined && canaryMetrics !== undefined ? (
          <MetricsCard title="Canary" revisionId={summary.canaryId} metrics={canaryMetrics} />
        ) : null}
      </div>

      {statusMessage !== undefined ? (
        <p role="status" className="text-xs text-muted-foreground">
          {statusMessage}
        </p>
      ) : null}

      {errorMessage !== undefined ? (
        <p role="alert" className="text-xs text-destructive">
          {errorMessage}
        </p>
      ) : null}
    </section>
  );
}
