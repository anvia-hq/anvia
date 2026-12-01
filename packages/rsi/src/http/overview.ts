import { buildRsiOverviewFromData, type RsiOverview } from "../protocol/view-models.js";
import { normalizeScopeKey } from "../runtime/scope.js";
import type { HarnessRevision, RsiEvalReceipt, RsiRevisionMetrics, RsiRuntime } from "../types.js";

const DEFAULT_REVISION_LIMIT = 50;
const DEFAULT_CYCLE_LIMIT = 25;
const DEFAULT_RUN_LIMIT = 50;
const RECEIPT_FETCH_BATCH_SIZE = 16;

/** Variance-safe subset of `RsiRuntime` required by HTTP handlers and overview builders. */
export type RsiControlRuntime = Pick<
  RsiRuntime<unknown, never, unknown>,
  | "agentId"
  | "store"
  | "bootstrap"
  | "recordFeedback"
  | "evolve"
  | "checkRollouts"
  | "replayRuns"
  | "listRevisions"
  | "getRevision"
  | "getRollout"
  | "listRollouts"
  | "setScopeOverride"
  | "clearScope"
  | "diffRevisions"
  | "getRevisionMetrics"
  | "approve"
  | "reject"
  | "promote"
  | "rollback"
  | "pause"
  | "resume"
>;

/** Options for building a dashboard-ready `RsiOverview` snapshot from an `RsiRuntime`. */
export type GetRsiOverviewOptions = {
  readonly scopeKey?: string | undefined;
  /** When `true` (and `scopeKey` is omitted), includes rollouts, revisions, cycles, and runs across all tenants. */
  readonly allScopes?: boolean | undefined;
  readonly revisionLimit?: number | undefined;
  readonly cycleLimit?: number | undefined;
  readonly runLimit?: number | undefined;
  readonly since?: string | undefined;
  readonly now?: Date | undefined;
};

/**
 * Aggregates rollout state, revisions, latest eval receipts, lineage, cycles, recent runs,
 * and champion/canary metrics from an `RsiRuntime` into a single JSON-serializable `RsiOverview`.
 */
export async function getRsiOverview(
  runtime: RsiControlRuntime,
  options?: GetRsiOverviewOptions,
): Promise<RsiOverview> {
  const scopeKey = normalizeScopeKey(options?.scopeKey);
  const allScopes = scopeKey === undefined && options?.allScopes === true;
  const globalRunsOnly = scopeKey === undefined && !allScopes;
  const revisionLimit = options?.revisionLimit ?? DEFAULT_REVISION_LIMIT;
  const cycleLimit = options?.cycleLimit ?? DEFAULT_CYCLE_LIMIT;
  const runLimit = options?.runLimit ?? DEFAULT_RUN_LIMIT;
  const since = options?.since;

  const [rollout, allRollouts, listedRevisions, cycles, rawRecentRuns] = await Promise.all([
    runtime.getRollout({ scopeKey }),
    allScopes ? runtime.listRollouts() : Promise.resolve(undefined),
    runtime.listRevisions(revisionLimit, { scopeKey, allScopes }),
    runtime.store.listCycles(runtime.agentId, {
      scopeKey,
      allScopes,
      since,
      limit: cycleLimit,
    }),
    runtime.store.listRuns({
      agentId: runtime.agentId,
      scopeKey,
      globalOnly: globalRunsOnly,
      since,
      limit: runLimit,
    }),
  ]);
  const rollouts = allRollouts ?? [rollout];
  const recentRuns = globalRunsOnly
    ? rawRecentRuns.filter((run) => run.scopeKey === undefined)
    : rawRecentRuns;

  const revisions: HarnessRevision[] = [...listedRevisions];
  const seenIds = new Set(revisions.map((revision) => revision.id));
  const ensureRevisionIds: string[] = [];

  if (!seenIds.has(rollout.championId)) {
    ensureRevisionIds.push(rollout.championId);
  }

  if (rollout.canaryId !== undefined && !seenIds.has(rollout.canaryId)) {
    ensureRevisionIds.push(rollout.canaryId);
  }

  if (ensureRevisionIds.length > 0) {
    const extras = await Promise.all(ensureRevisionIds.map((id) => runtime.getRevision(id)));

    for (const extra of extras) {
      if (extra !== undefined && !seenIds.has(extra.id)) {
        seenIds.add(extra.id);
        revisions.push(extra);
      }
    }
  }

  const receiptsByRevisionId: Record<string, RsiEvalReceipt> = {};

  for (let offset = 0; offset < revisions.length; offset += RECEIPT_FETCH_BATCH_SIZE) {
    const batch = revisions.slice(offset, offset + RECEIPT_FETCH_BATCH_SIZE);
    const receiptEntries = await Promise.all(
      batch.map(async (revision): Promise<readonly [string, RsiEvalReceipt | undefined]> => [
        revision.id,
        await runtime.store.getLatestEvalReceipt(revision.id),
      ]),
    );

    for (const [revisionId, receipt] of receiptEntries) {
      if (receipt !== undefined) {
        receiptsByRevisionId[revisionId] = receipt;
      }
    }
  }

  const [championMetrics, canaryMetrics] = await Promise.all([
    runtime.getRevisionMetrics(rollout.championId, since, { scopeKey }),
    rollout.canaryId !== undefined
      ? runtime.getRevisionMetrics(rollout.canaryId, since ?? rollout.stageStartedAt, { scopeKey })
      : Promise.resolve<RsiRevisionMetrics | undefined>(undefined),
  ]);

  return buildRsiOverviewFromData({
    agentId: runtime.agentId,
    scopeKey,
    rollout,
    rollouts,
    revisions,
    receiptsByRevisionId,
    cycles,
    recentRuns,
    championMetrics,
    canaryMetrics,
    now: options?.now,
  });
}
