"use client";

import type { HarnessRevision, RsiCycleRecord } from "@anvia/rsi";
import {
  RsiClientError,
  createRsiClient,
  type CreateRsiClientOptions,
  type RsiClient,
  type RsiClientDiffResult,
} from "@anvia/rsi/client";
import type { RsiOverview } from "@anvia/rsi/protocol";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { RsiApprovals } from "./rsi-approvals";
import { RsiDiff } from "./rsi-diff";
import { RsiRollout } from "./rsi-rollout";

export type RsiConsoleProps = {
  readonly client?: RsiClient | undefined;
  readonly baseUrl?: string | undefined;
  readonly agentId?: string | undefined;
  readonly headers?: CreateRsiClientOptions["headers"] | undefined;
  readonly credentials?: CreateRsiClientOptions["credentials"] | undefined;
  readonly initialScopeKey?: string | undefined;
  readonly allowEvolve?: boolean | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly className?: string | undefined;
};

type CompareState =
  | { readonly status: "loading"; readonly targetId: string }
  | { readonly status: "loaded"; readonly targetId: string; readonly diff: RsiClientDiffResult }
  | { readonly status: "error"; readonly targetId: string; readonly message: string }
  | null;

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

  return "Failed to load RSI overview.";
}

function revisionStatusClasses(status: HarnessRevision["status"]): string {
  if (status === "active") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }

  if (status === "canary" || status === "pending_approval" || status === "evaluating") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  }

  if (status === "rejected" || status === "rolled_back") {
    return "border-destructive/30 bg-destructive/10 text-destructive";
  }

  return "border-border bg-muted text-muted-foreground";
}

function cycleStatusClasses(status: RsiCycleRecord["status"]): string {
  if (status === "promoted" || status === "canary_started") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }

  if (status === "pending_approval") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  }

  if (status === "gate_failed" || status === "proposed_invalid" || status === "error") {
    return "border-destructive/30 bg-destructive/10 text-destructive";
  }

  return "border-border bg-muted text-muted-foreground";
}

function formatTimestamp(iso: string): string {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return iso;
  }

  return date.toLocaleString();
}

export function RsiConsole({
  client: providedClient,
  baseUrl = "/api/rsi",
  agentId: propAgentId,
  headers,
  credentials,
  initialScopeKey,
  allowEvolve = true,
  pollIntervalMs,
  className,
}: RsiConsoleProps) {
  const headersRef = useRef(headers);
  headersRef.current = headers;

  const rootClient = useMemo(() => {
    if (providedClient !== undefined) {
      return providedClient;
    }

    return createRsiClient({
      baseUrl,
      agentId: propAgentId,
      credentials,
      headers: async () => {
        const current = headersRef.current;

        if (current === undefined) {
          return {};
        }

        return typeof current === "function" ? await current() : current;
      },
    });
  }, [providedClient, baseUrl, propAgentId, credentials]);

  const explicitAgentId = propAgentId ?? providedClient?.agentId;
  const [agents, setAgents] = useState<readonly string[]>([]);
  const [agentsResolved, setAgentsResolved] = useState<boolean>(explicitAgentId !== undefined);
  const [selectedAgentId, setSelectedAgentId] = useState<string | undefined>(explicitAgentId);
  const [scopeKey, setScopeKey] = useState<string | undefined>(initialScopeKey);
  const [scopeDraft, setScopeDraft] = useState("");
  const [knownScopes, setKnownScopes] = useState<readonly string[]>([]);
  const [overview, setOverview] = useState<RsiOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);
  const [compareState, setCompareState] = useState<CompareState>(null);
  const [clearingScope, setClearingScope] = useState(false);
  const [confirmClearScope, setConfirmClearScope] = useState(false);

  const loadControllerRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const compareControllerRef = useRef<AbortController | null>(null);
  const compareSeqRef = useRef(0);
  const clearControllerRef = useRef<AbortController | null>(null);
  const clearingScopeRef = useRef(false);

  const activeClient = useMemo(() => {
    if (selectedAgentId === undefined) {
      return rootClient;
    }

    if (rootClient.agentId === selectedAgentId) {
      return rootClient;
    }

    return rootClient.forAgent(selectedAgentId);
  }, [rootClient, selectedAgentId]);

  const activeContextRef = useRef<{
    readonly client: RsiClient;
    readonly scopeKey: string | undefined;
  }>({
    client: activeClient,
    scopeKey,
  });
  activeContextRef.current = { client: activeClient, scopeKey };

  useEffect(() => {
    const controller = new AbortController();
    setAgents([]);
    setSelectedAgentId(explicitAgentId);
    setAgentsResolved(explicitAgentId !== undefined);

    void rootClient
      .listAgents({ signal: controller.signal })
      .then((list) => {
        if (controller.signal.aborted) return;

        setAgents(list);

        if (list.length > 0) {
          setSelectedAgentId((prev) => prev ?? list[0]);
        }

        setAgentsResolved(true);
      })
      .catch(() => {
        if (controller.signal.aborted) return;

        setAgentsResolved(true);
      });

    return () => controller.abort();
  }, [rootClient, explicitAgentId]);

  useEffect(() => {
    setKnownScopes([]);
  }, [activeClient]);

  const loadOverview = useCallback(
    async (silent = false): Promise<void> => {
      loadControllerRef.current?.abort();
      const controller = new AbortController();
      loadControllerRef.current = controller;
      const seq = loadSeqRef.current + 1;
      loadSeqRef.current = seq;

      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      setErrorMessage(undefined);

      try {
        const [nextOverview, rollouts] = await Promise.all([
          activeClient.getOverview({ scopeKey }, { signal: controller.signal }),
          activeClient.listRollouts({ signal: controller.signal }).catch(() => undefined),
        ]);

        if (controller.signal.aborted || loadSeqRef.current !== seq) return;

        setOverview(nextOverview);

        if (rollouts !== undefined) {
          const scopes = rollouts
            .map((item) => item.scopeKey)
            .filter((item): item is string => item !== undefined);
          setKnownScopes(scopes);
        }
      } catch (error) {
        if (controller.signal.aborted || loadSeqRef.current !== seq || isAbortError(error)) {
          return;
        }

        setErrorMessage(getErrorMessage(error));
      } finally {
        if (loadControllerRef.current === controller) {
          loadControllerRef.current = null;
        }

        if (!controller.signal.aborted && loadSeqRef.current === seq) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [activeClient, scopeKey],
  );

  useEffect(() => {
    compareControllerRef.current?.abort();
    compareControllerRef.current = null;
    compareSeqRef.current += 1;
    clearControllerRef.current?.abort();
    clearControllerRef.current = null;
    clearingScopeRef.current = false;

    setOverview(null);
    setCompareState(null);
    setConfirmClearScope(false);
    setClearingScope(false);

    if (!agentsResolved) {
      setLoading(true);
      return;
    }

    void loadOverview(false);

    return () => {
      loadControllerRef.current?.abort();
      loadControllerRef.current = null;
      loadSeqRef.current += 1;
      compareControllerRef.current?.abort();
      compareControllerRef.current = null;
      compareSeqRef.current += 1;
      clearControllerRef.current?.abort();
      clearControllerRef.current = null;
      clearingScopeRef.current = false;
    };
  }, [agentsResolved, loadOverview]);

  useEffect(() => {
    if (!agentsResolved || pollIntervalMs === undefined || pollIntervalMs <= 0) {
      return;
    }

    const timer = setInterval(() => {
      void loadOverview(true);
    }, pollIntervalMs);

    return () => clearInterval(timer);
  }, [agentsResolved, loadOverview, pollIntervalMs]);

  const handleCompareRevision = async (targetId: string): Promise<void> => {
    if (overview === null) return;

    if (compareState?.targetId === targetId) {
      compareControllerRef.current?.abort();
      compareControllerRef.current = null;
      compareSeqRef.current += 1;
      setCompareState(null);
      return;
    }

    compareControllerRef.current?.abort();
    const controller = new AbortController();
    compareControllerRef.current = controller;
    const seq = compareSeqRef.current + 1;
    compareSeqRef.current = seq;

    setCompareState({ status: "loading", targetId });

    try {
      const diff = await activeClient.diffRevisions(overview.rollout.championId, targetId, {
        signal: controller.signal,
      });

      if (controller.signal.aborted || compareSeqRef.current !== seq) {
        return;
      }

      setCompareState({ status: "loaded", targetId, diff });
    } catch (error) {
      if (controller.signal.aborted || compareSeqRef.current !== seq || isAbortError(error)) {
        return;
      }

      setCompareState({ status: "error", targetId, message: getErrorMessage(error) });
    } finally {
      if (compareControllerRef.current === controller) {
        compareControllerRef.current = null;
      }
    }
  };

  const handleApplyScope = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = scopeDraft.trim();
    setScopeKey(trimmed.length > 0 ? trimmed : undefined);
    setScopeDraft("");
  };

  const handleClearScope = async (): Promise<void> => {
    if (scopeKey === undefined || clearingScopeRef.current) return;

    const targetClient = activeClient;
    const targetScope = scopeKey;
    const controller = new AbortController();
    clearControllerRef.current?.abort();
    clearControllerRef.current = controller;
    clearingScopeRef.current = true;

    setClearingScope(true);
    setErrorMessage(undefined);

    try {
      await targetClient.clearScope(targetScope, { signal: controller.signal });

      if (
        controller.signal.aborted ||
        activeContextRef.current.client !== targetClient ||
        activeContextRef.current.scopeKey !== targetScope
      ) {
        return;
      }

      setConfirmClearScope(false);
      setScopeKey(undefined);
    } catch (error) {
      if (
        controller.signal.aborted ||
        isAbortError(error) ||
        activeContextRef.current.client !== targetClient ||
        activeContextRef.current.scopeKey !== targetScope
      ) {
        return;
      }

      setErrorMessage(getErrorMessage(error));
    } finally {
      if (clearControllerRef.current === controller) {
        clearControllerRef.current = null;
      }

      if (
        activeContextRef.current.client === targetClient &&
        activeContextRef.current.scopeKey === targetScope
      ) {
        clearingScopeRef.current = false;
        setClearingScope(false);
      }
    }
  };

  const displayScopes =
    scopeKey !== undefined && !knownScopes.includes(scopeKey)
      ? [...knownScopes, scopeKey]
      : knownScopes;

  return (
    <div className={joinClasses("grid gap-4 text-foreground", className)}>
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3 text-card-foreground">
        <div className="grid gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-base font-semibold text-foreground">RSI Console</h1>
            {overview !== null ? (
              <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
                {overview.agentId}
              </span>
            ) : null}
          </div>
          {overview !== null ? (
            <p className="text-xs text-muted-foreground">
              Updated {formatTimestamp(overview.generatedAt)}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {agents.length > 1 ? (
            <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>Agent</span>
              <select
                value={selectedAgentId ?? agents[0] ?? ""}
                onChange={(event) => {
                  setSelectedAgentId(event.target.value);
                  setScopeKey(undefined);
                }}
                className="rounded-lg border bg-background px-2.5 py-1.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {agents.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <button
            type="button"
            disabled={!agentsResolved || loading || refreshing}
            onClick={() => void loadOverview(true)}
            className="rounded-lg border bg-background px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            {refreshing ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="pr-1 font-medium text-muted-foreground">Scope:</span>
          <button
            type="button"
            aria-pressed={scopeKey === undefined}
            onClick={() => setScopeKey(undefined)}
            className={joinClasses(
              "rounded-full border px-2.5 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              scopeKey === undefined
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background text-muted-foreground hover:text-foreground",
            )}
          >
            Global
          </button>
          {displayScopes.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={scopeKey === item}
              onClick={() => setScopeKey(item)}
              className={joinClasses(
                "rounded-full border px-2.5 py-0.5 font-mono text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                scopeKey === item
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              {item}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <form onSubmit={handleApplyScope} className="inline-flex items-center gap-1">
            <input
              type="text"
              value={scopeDraft}
              aria-label="Scope key"
              onChange={(event) => setScopeDraft(event.target.value)}
              placeholder="Jump to scopeKey..."
              className="w-36 rounded-md border bg-background px-2 py-1 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <button
              type="submit"
              className="rounded-md border bg-background px-2 py-1 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              View
            </button>
          </form>

          {scopeKey !== undefined && confirmClearScope ? (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={clearingScope}
                onClick={() => void handleClearScope()}
                className="rounded-md bg-destructive px-2 py-1 text-xs font-medium text-destructive-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
              >
                {clearingScope ? "Clearing..." : "Confirm clear"}
              </button>
              <button
                type="button"
                disabled={clearingScope}
                onClick={() => setConfirmClearScope(false)}
                className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Cancel
              </button>
            </div>
          ) : null}

          {scopeKey !== undefined && !confirmClearScope ? (
            <button
              type="button"
              aria-expanded={confirmClearScope}
              onClick={() => setConfirmClearScope(true)}
              className="rounded-md border border-destructive/30 px-2 py-1 text-xs text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Clear scope
            </button>
          ) : null}
        </div>
      </div>

      {errorMessage !== undefined ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive"
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => void loadOverview(false)}
            className="rounded-md border border-destructive/40 px-2.5 py-1 font-medium hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Retry
          </button>
        </div>
      ) : null}

      {loading && overview === null ? (
        <div className="grid gap-3">
          <div className="h-32 animate-pulse rounded-2xl border bg-muted/40" />
          <div className="h-40 animate-pulse rounded-2xl border bg-muted/40" />
        </div>
      ) : null}

      {overview !== null ? (
        <div className="grid gap-4">
          <RsiRollout
            key={`rollout:${overview.agentId}:${overview.scopeKey ?? "__global__"}`}
            client={activeClient}
            rollout={overview.rollout}
            rolloutSummary={overview.rolloutSummary}
            championMetrics={overview.championMetrics}
            canaryMetrics={overview.canaryMetrics}
            scopeKey={overview.scopeKey}
            allowEvolve={allowEvolve}
            onActionComplete={() => loadOverview(true)}
          />

          <RsiApprovals
            key={`approvals:${overview.agentId}:${overview.scopeKey ?? "__global__"}`}
            client={activeClient}
            revisions={overview.revisions}
            championId={overview.rollout.championId}
            receiptsByRevisionId={overview.receiptsByRevisionId}
            receiptSummariesByRevisionId={overview.receiptSummariesByRevisionId}
            onActionComplete={() => loadOverview(true)}
          />

          <section className="grid gap-3 rounded-2xl border bg-card p-4 text-card-foreground">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">Revision lineage</h2>
              <span className="text-xs tabular-nums text-muted-foreground">
                {overview.lineage.length} revisions
              </span>
            </div>

            {overview.lineage.length === 0 ? (
              <p className="text-xs text-muted-foreground">No revisions recorded yet.</p>
            ) : (
              <div className="grid gap-2">
                {overview.lineage.map((node) => {
                  const indentPx = Math.min(node.depth, 6) * 16;
                  const isComparing = compareState?.targetId === node.id;

                  return (
                    <div key={node.id} className="grid gap-2">
                      <div
                        style={{ marginLeft: `${indentPx}px` }}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-background px-3 py-2 text-xs"
                      >
                        <div className="grid min-w-0 gap-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-medium text-foreground">{node.id}</span>
                            <span
                              className={joinClasses(
                                "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                                revisionStatusClasses(node.revision.status),
                              )}
                            >
                              {node.revision.status}
                            </span>
                            {node.isChampion ? (
                              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                                champion
                              </span>
                            ) : null}
                            {node.isCanary ? (
                              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                canary
                              </span>
                            ) : null}
                            {node.latestReceipt !== undefined ? (
                              <span className="text-[11px] text-muted-foreground">
                                eval:{node.latestReceipt.verdict}
                              </span>
                            ) : null}
                          </div>
                          <p className="truncate text-muted-foreground">
                            {node.revision.rationale}
                          </p>
                        </div>

                        {!node.isChampion ? (
                          <button
                            type="button"
                            aria-expanded={isComparing}
                            onClick={() => void handleCompareRevision(node.id)}
                            className="shrink-0 rounded-md border px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {isComparing ? "Close diff" : "Diff vs champion"}
                          </button>
                        ) : null}
                      </div>

                      {isComparing ? (
                        <div style={{ marginLeft: `${indentPx}px` }}>
                          {compareState.status === "loading" ? (
                            <p className="text-xs text-muted-foreground">Loading diff...</p>
                          ) : null}
                          {compareState.status === "error" ? (
                            <p role="alert" className="text-xs text-destructive">
                              {compareState.message}
                            </p>
                          ) : null}
                          {compareState.status === "loaded" ? (
                            <RsiDiff formatted={compareState.diff.formatted} />
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="grid gap-3 rounded-2xl border bg-card p-4 text-card-foreground">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">Recent evolution cycles</h2>
              <span className="text-xs tabular-nums text-muted-foreground">
                {overview.cycles.length} cycles
              </span>
            </div>

            {overview.cycles.length === 0 ? (
              <p className="text-xs text-muted-foreground">No evolution cycles recorded yet.</p>
            ) : (
              <div className="grid gap-2">
                {overview.cycles.map((cycle) => (
                  <div
                    key={cycle.id}
                    className="flex flex-wrap items-start justify-between gap-2 rounded-xl border bg-background px-3 py-2 text-xs"
                  >
                    <div className="grid min-w-0 gap-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={joinClasses(
                            "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                            cycleStatusClasses(cycle.status),
                          )}
                        >
                          {cycle.status}
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {cycle.id}
                        </span>
                        {cycle.candidateRevisionId !== undefined ? (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            → {cycle.candidateRevisionId}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-foreground">{cycle.reason}</p>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-0.5 text-[11px] tabular-nums text-muted-foreground">
                      <span>{cycle.inspectedRunIds.length} runs</span>
                      {cycle.coachUsage !== undefined ? (
                        <span>{cycle.coachUsage.totalTokens} tokens</span>
                      ) : null}
                      <span>{formatTimestamp(cycle.completedAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
