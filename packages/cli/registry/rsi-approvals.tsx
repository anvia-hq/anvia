"use client";

import type { HarnessRevision, RsiEvalReceipt } from "@anvia/rsi";
import { RsiClientError, type RsiClient, type RsiClientDiffResult } from "@anvia/rsi/client";
import { summarizeEvalReceipt, type RsiEvalReceiptSummary } from "@anvia/rsi/protocol";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { RsiDiff } from "./rsi-diff";

export type RsiApprovalsProps = {
  readonly client: RsiClient;
  readonly revisions: readonly HarnessRevision[];
  readonly championId?: string | undefined;
  readonly receiptsByRevisionId?: Readonly<Record<string, RsiEvalReceipt>> | undefined;
  readonly receiptSummariesByRevisionId?:
    | Readonly<Record<string, RsiEvalReceiptSummary>>
    | undefined;
  readonly onActionComplete?: (() => void | Promise<void>) | undefined;
  readonly onError?: ((error: unknown) => void) | undefined;
  readonly className?: string | undefined;
};

type DiffState =
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly diff: RsiClientDiffResult }
  | { readonly status: "error"; readonly message: string };

type ActiveApprovalAction = {
  readonly revisionId: string;
  readonly kind: "approve" | "promote" | "reject";
};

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

  return "Request failed.";
}

function formatDelta(value: number | undefined): string {
  if (value === undefined) return "—";

  const sign = value >= 0 ? "+" : "";
  return `${sign}${(value * 100).toFixed(1)}%`;
}

function formatRatio(value: number | undefined): string {
  if (value === undefined) return "—";

  return `${value.toFixed(2)}x`;
}

function resolveReceiptSummary(
  revisionId: string,
  summaries: Readonly<Record<string, RsiEvalReceiptSummary>> | undefined,
  receipts: Readonly<Record<string, RsiEvalReceipt>> | undefined,
): RsiEvalReceiptSummary | undefined {
  if (summaries !== undefined && Object.hasOwn(summaries, revisionId)) {
    return summaries[revisionId];
  }

  if (receipts !== undefined && Object.hasOwn(receipts, revisionId)) {
    const receipt = receipts[revisionId];
    return receipt !== undefined ? summarizeEvalReceipt(receipt) : undefined;
  }

  return undefined;
}

export function RsiApprovals({
  client,
  revisions,
  championId,
  receiptsByRevisionId,
  receiptSummariesByRevisionId,
  onActionComplete,
  onError,
  className,
}: RsiApprovalsProps) {
  const [activeAction, setActiveAction] = useState<ActiveApprovalAction | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [expandedDiffIds, setExpandedDiffIds] = useState<Readonly<Record<string, boolean>>>({});
  const [diffsById, setDiffsById] = useState<Readonly<Record<string, DiffState>>>({});
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);

  const epochRef = useRef(0);
  const busyRef = useRef(false);
  const actionControllerRef = useRef<AbortController | null>(null);
  const diffControllersRef = useRef<Map<string, AbortController>>(new Map());

  useEffect(() => {
    const diffControllers = diffControllersRef.current;

    epochRef.current += 1;
    actionControllerRef.current?.abort();
    actionControllerRef.current = null;
    busyRef.current = false;

    for (const controller of diffControllers.values()) {
      controller.abort();
    }

    diffControllers.clear();

    setActiveAction(null);
    setRejectingId(null);
    setRejectReason("");
    setExpandedDiffIds({});
    setDiffsById({});
    setErrorMessage(undefined);

    return () => {
      epochRef.current += 1;
      actionControllerRef.current?.abort();
      actionControllerRef.current = null;
      busyRef.current = false;

      for (const controller of diffControllers.values()) {
        controller.abort();
      }

      diffControllers.clear();
    };
  }, [client.baseUrl, client.agentId, championId]);

  const pending = revisions.filter((revision) => revision.status === "pending_approval");

  const loadDiff = async (revision: HarnessRevision): Promise<void> => {
    const epoch = epochRef.current;
    const baseId = revision.parentId ?? championId;

    if (baseId === undefined) {
      setDiffsById((prev) => ({
        ...prev,
        [revision.id]: { status: "error", message: "No baseline revision available to diff." },
      }));
      return;
    }

    diffControllersRef.current.get(revision.id)?.abort();
    const controller = new AbortController();
    diffControllersRef.current.set(revision.id, controller);

    setDiffsById((prev) => ({ ...prev, [revision.id]: { status: "loading" } }));

    try {
      const diff = await client.diffRevisions(baseId, revision.id, { signal: controller.signal });

      if (epochRef.current !== epoch || controller.signal.aborted) {
        return;
      }

      setDiffsById((prev) => ({ ...prev, [revision.id]: { status: "loaded", diff } }));
    } catch (error) {
      if (epochRef.current !== epoch || controller.signal.aborted || isAbortError(error)) {
        return;
      }

      setDiffsById((prev) => ({
        ...prev,
        [revision.id]: { status: "error", message: getErrorMessage(error) },
      }));
    } finally {
      if (diffControllersRef.current.get(revision.id) === controller) {
        diffControllersRef.current.delete(revision.id);
      }
    }
  };

  const toggleDiff = async (revision: HarnessRevision): Promise<void> => {
    const currentlyOpen =
      Object.hasOwn(expandedDiffIds, revision.id) && expandedDiffIds[revision.id] === true;
    setExpandedDiffIds((prev) => ({ ...prev, [revision.id]: !currentlyOpen }));

    if (currentlyOpen) {
      return;
    }

    const existing = Object.hasOwn(diffsById, revision.id) ? diffsById[revision.id] : undefined;

    if (existing?.status === "loaded" || existing?.status === "loading") {
      return;
    }

    await loadDiff(revision);
  };

  const runAction = async (
    revisionId: string,
    kind: ActiveApprovalAction["kind"],
    fn: (signal: AbortSignal) => Promise<void>,
  ): Promise<void> => {
    if (busyRef.current) return;

    const epoch = epochRef.current;
    const controller = new AbortController();
    actionControllerRef.current?.abort();
    actionControllerRef.current = controller;
    busyRef.current = true;

    setActiveAction({ revisionId, kind });
    setErrorMessage(undefined);

    try {
      await fn(controller.signal);

      if (epochRef.current !== epoch || controller.signal.aborted) {
        return;
      }

      setRejectingId(null);
      setRejectReason("");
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

  return (
    <section
      className={joinClasses(
        "grid gap-3 rounded-2xl border bg-card p-4 text-card-foreground",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">Pending approvals</h2>
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
            {pending.length}
          </span>
        </div>
      </div>

      {pending.length === 0 ? (
        <div className="rounded-xl border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">
          No candidate revisions are waiting for approval.
        </div>
      ) : (
        <div className="grid gap-3">
          {pending.map((revision) => {
            const summary = resolveReceiptSummary(
              revision.id,
              receiptSummariesByRevisionId,
              receiptsByRevisionId,
            );
            const busy = activeAction !== null;
            const isApproving =
              activeAction?.revisionId === revision.id && activeAction.kind === "approve";
            const isPromoting =
              activeAction?.revisionId === revision.id && activeAction.kind === "promote";
            const isRejectAction =
              activeAction?.revisionId === revision.id && activeAction.kind === "reject";
            const isDiffOpen =
              Object.hasOwn(expandedDiffIds, revision.id) && expandedDiffIds[revision.id] === true;
            const diffState = Object.hasOwn(diffsById, revision.id)
              ? diffsById[revision.id]
              : undefined;
            const isRejecting = rejectingId === revision.id;

            const handleRejectSubmit = (event: FormEvent<HTMLFormElement>) => {
              event.preventDefault();

              void runAction(revision.id, "reject", async (signal) => {
                const trimmed = rejectReason.trim();
                await client.reject(revision.id, trimmed.length > 0 ? trimmed : undefined, {
                  signal,
                });
              });
            };

            return (
              <article
                key={revision.id}
                className="grid gap-3 rounded-xl border bg-background p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="grid gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-foreground">
                        {revision.id}
                      </span>
                      {revision.scopeKey !== undefined ? (
                        <span className="rounded-full border bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                          scope:{revision.scopeKey}
                        </span>
                      ) : null}
                      {summary !== undefined ? (
                        <span
                          className={joinClasses(
                            "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                            summary.verdict === "passed"
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : "border-destructive/30 bg-destructive/10 text-destructive",
                          )}
                        >
                          Eval {summary.verdict}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-foreground">{revision.rationale}</p>
                    {revision.diagnosis !== undefined ? (
                      <p className="text-xs text-muted-foreground">{revision.diagnosis}</p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(revision.id, "approve", async (signal) => {
                          await client.approve(revision.id, undefined, { signal });
                        })
                      }
                      className="rounded-lg bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                    >
                      {isApproving ? "Approving..." : "Approve"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(revision.id, "promote", async (signal) => {
                          await client.approve(revision.id, { directPromote: true }, { signal });
                        })
                      }
                      className="rounded-lg border bg-card px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                    >
                      {isPromoting ? "Promoting..." : "Promote 100%"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-expanded={isRejecting}
                      onClick={() => {
                        setRejectingId(isRejecting ? null : revision.id);
                        setRejectReason("");
                      }}
                      className="rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                    >
                      Reject
                    </button>
                  </div>
                </div>

                {summary !== undefined ? (
                  <dl className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs tabular-nums sm:grid-cols-5">
                    <div>
                      <dt className="text-[11px] text-muted-foreground">Quality</dt>
                      <dd className="font-medium text-foreground">
                        {formatDelta(summary.qualityDelta)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-muted-foreground">Regressions</dt>
                      <dd className="font-medium text-foreground">{summary.regressionCount}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-muted-foreground">Cost ratio</dt>
                      <dd className="font-medium text-foreground">
                        {formatRatio(summary.costRatio)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-muted-foreground">Latency ratio</dt>
                      <dd className="font-medium text-foreground">
                        {formatRatio(summary.latencyRatio)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-muted-foreground">Trace replay</dt>
                      <dd className="font-medium text-foreground">
                        {summary.replay === undefined
                          ? "Off"
                          : `${summary.replay.verdict} (${summary.replay.caseCount})`}
                      </dd>
                    </div>
                  </dl>
                ) : null}

                {isRejecting ? (
                  <form
                    onSubmit={handleRejectSubmit}
                    className="grid gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5"
                  >
                    <input
                      type="text"
                      value={rejectReason}
                      disabled={busy}
                      aria-label="Rejection reason"
                      onChange={(event) => setRejectReason(event.target.value)}
                      placeholder="Reason for rejection (saved in Coach rejection memory)..."
                      className="w-full rounded-md border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setRejectingId(null)}
                        className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={busy}
                        className="rounded-md bg-destructive px-2.5 py-1 text-xs font-medium text-destructive-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                      >
                        {isRejectAction ? "Rejecting..." : "Confirm reject"}
                      </button>
                    </div>
                  </form>
                ) : null}

                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>{revision.evidenceRunIds.length} evidence runs</span>
                  <button
                    type="button"
                    aria-expanded={isDiffOpen}
                    onClick={() => void toggleDiff(revision)}
                    className="rounded-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {isDiffOpen ? "Hide diff" : "Inspect diff"}
                  </button>
                </div>

                {isDiffOpen ? (
                  <div>
                    {diffState === undefined || diffState.status === "loading" ? (
                      <p className="text-xs text-muted-foreground">Loading diff...</p>
                    ) : null}
                    {diffState?.status === "error" ? (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 text-xs text-destructive"
                      >
                        <span>{diffState.message}</span>
                        <button
                          type="button"
                          onClick={() => void loadDiff(revision)}
                          className="rounded-md border border-destructive/40 px-2 py-0.5 font-medium hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          Retry
                        </button>
                      </div>
                    ) : null}
                    {diffState?.status === "loaded" ? (
                      <RsiDiff formatted={diffState.diff.formatted} />
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      {errorMessage !== undefined ? (
        <p role="alert" className="text-xs text-destructive">
          {errorMessage}
        </p>
      ) : null}
    </section>
  );
}
