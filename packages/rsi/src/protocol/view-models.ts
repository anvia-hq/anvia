import type {
  HarnessDiffEntry,
  HarnessRevision,
  RolloutState,
  RsiCycleRecord,
  RsiEvalReceipt,
  RsiRevisionMetrics,
  RsiRunRecord,
} from "../types.js";

/** One node in a UI-friendly revision lineage graph derived from `HarnessRevision[]`. */
export type RsiRevisionGraphNode = {
  readonly id: string;
  readonly revision: HarnessRevision;
  readonly parentId?: string | undefined;
  readonly childrenIds: readonly string[];
  readonly depth: number;
  readonly isChampion: boolean;
  readonly isCanary: boolean;
  readonly isPendingApproval: boolean;
  readonly isScopedOverride: boolean;
  readonly latestReceipt?: RsiEvalReceiptSummary | undefined;
};

/** Normalized, UI-ready diff row derived from `HarnessDiffEntry`. */
export type RsiFormattedDiffEntry = {
  readonly field: string;
  readonly label: string;
  readonly kind: "added" | "removed" | "changed";
  readonly before: unknown;
  readonly after: unknown;
  readonly beforeText: string;
  readonly afterText: string;
  readonly summary: string;
};

/** Compact per-metric comparison row derived from an `RsiEvalReceipt`. */
export type RsiEvalMetricSummaryRow = {
  readonly name: string;
  readonly baselineScore?: number | undefined;
  readonly candidateScore?: number | undefined;
  readonly delta?: number | undefined;
  readonly baselinePassRate: number;
  readonly candidatePassRate: number;
  readonly passRateDelta: number;
  readonly direction?: "higher_is_better" | "lower_is_better" | undefined;
};

/** Compact, serializable evaluation receipt summary for UI badges, tables, and drawers. */
export type RsiEvalReceiptSummary = {
  readonly id: string;
  readonly revisionId: string;
  readonly baselineRevisionId: string;
  readonly suiteFingerprint: string;
  readonly verdict: "passed" | "failed";
  readonly reasons: readonly string[];
  readonly primaryMetric?: string | undefined;
  readonly baselinePrimaryScore?: number | undefined;
  readonly candidatePrimaryScore?: number | undefined;
  readonly qualityDelta?: number | undefined;
  readonly costRatio?: number | undefined;
  readonly latencyRatio?: number | undefined;
  readonly regressionCount: number;
  readonly improvementCount: number;
  readonly missingMetricCount: number;
  readonly metrics: readonly RsiEvalMetricSummaryRow[];
  readonly replay?:
    | {
        readonly verdict: "passed" | "failed" | "skipped";
        readonly skipped: boolean;
        readonly caseCount: number;
        readonly qualityDelta?: number | undefined;
        readonly reasons: readonly string[];
      }
    | undefined;
  readonly createdAt: string;
};

/** High-level rollout status summary derived from `RolloutState` and optional metrics. */
export type RsiRolloutSummary = {
  readonly agentId: string;
  readonly scopeKey?: string | undefined;
  readonly phase: "paused" | "canary" | "cooldown" | "steady";
  readonly championId: string;
  readonly canaryId?: string | undefined;
  readonly canaryWeight: number;
  readonly canaryPercent: number;
  readonly stageIndex: number;
  readonly stageStartedAt?: string | undefined;
  readonly paused: boolean;
  readonly inCooldown: boolean;
  readonly cooldownUntil?: string | undefined;
  readonly updatedAt: string;
  readonly championMetrics?: RsiRevisionMetrics | undefined;
  readonly canaryMetrics?: RsiRevisionMetrics | undefined;
};

/** Aggregated dashboard snapshot returned by `getRsiOverview()` and `GET /overview`. */
export type RsiOverview = {
  readonly agentId: string;
  readonly scopeKey?: string | undefined;
  readonly rollout: RolloutState;
  readonly rolloutSummary: RsiRolloutSummary;
  readonly rollouts: readonly RolloutState[];
  readonly champion?: HarnessRevision | undefined;
  readonly canary?: HarnessRevision | undefined;
  readonly pendingApproval: readonly HarnessRevision[];
  readonly revisions: readonly HarnessRevision[];
  readonly receiptsByRevisionId: Readonly<Record<string, RsiEvalReceipt>>;
  readonly receiptSummariesByRevisionId: Readonly<Record<string, RsiEvalReceiptSummary>>;
  readonly lineage: readonly RsiRevisionGraphNode[];
  readonly cycles: readonly RsiCycleRecord[];
  readonly recentRuns: readonly RsiRunRecord[];
  readonly championMetrics?: RsiRevisionMetrics | undefined;
  readonly canaryMetrics?: RsiRevisionMetrics | undefined;
  readonly generatedAt: string;
};

function formatDiffValue(value: unknown): string {
  if (value === undefined) return "";

  if (typeof value === "string") return value;

  if (typeof value === "number" || typeof value === "boolean" || value === null) {
    return String(value);
  }

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function formatFieldLabel(field: string): string {
  const segments = field.split(".");
  return segments
    .map((segment) =>
      segment
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/[_-]+/g, " ")
        .replace(/^\w/, (char) => char.toUpperCase()),
    )
    .join(" / ");
}

function summarizeTextChange(
  kind: "added" | "removed" | "changed",
  label: string,
  beforeText: string,
  afterText: string,
): string {
  const beforeLen = beforeText.length;
  const afterLen = afterText.length;

  if (kind === "added") {
    return afterLen > 0 ? `Added ${label} (${afterLen} chars)` : `Added ${label}`;
  }

  if (kind === "removed") {
    return `Removed ${label}`;
  }

  if (
    beforeLen <= 60 &&
    afterLen <= 60 &&
    !beforeText.includes("\n") &&
    !afterText.includes("\n")
  ) {
    return `${label}: ${JSON.stringify(beforeText)} -> ${JSON.stringify(afterText)}`;
  }

  const delta = afterLen - beforeLen;
  const sign = delta >= 0 ? "+" : "";
  return `Updated ${label} (${sign}${delta} chars)`;
}

/** Converts raw `HarnessDiffEntry[]` into UI-ready structured diff entries. */
export function formatHarnessDiff(
  entries: readonly HarnessDiffEntry[],
): readonly RsiFormattedDiffEntry[] {
  return entries.map((entry) => {
    const label = formatFieldLabel(entry.field);
    let kind: "added" | "removed" | "changed" = "changed";

    if (entry.before === undefined && entry.after !== undefined) {
      kind = "added";
    } else if (entry.before !== undefined && entry.after === undefined) {
      kind = "removed";
    }

    const beforeText = formatDiffValue(entry.before);
    const afterText = formatDiffValue(entry.after);
    const summary = summarizeTextChange(kind, label, beforeText, afterText);

    return {
      field: entry.field,
      label,
      kind,
      before: entry.before,
      after: entry.after,
      beforeText,
      afterText,
      summary,
    };
  });
}

/** Summarizes an `RsiEvalReceipt` into compact metrics, deltas, and replay status for UI display. */
export function summarizeEvalReceipt(receipt: RsiEvalReceipt): RsiEvalReceiptSummary {
  const metrics: RsiEvalMetricSummaryRow[] = Object.entries(receipt.comparison.metricDeltas).map(
    ([name, delta]) => ({
      name,
      baselineScore: delta.baselineMeanScore,
      candidateScore: delta.candidateMeanScore,
      delta: delta.meanScoreDelta,
      baselinePassRate: delta.baselinePassRate,
      candidatePassRate: delta.candidatePassRate,
      passRateDelta: delta.passRateDelta,
      direction: delta.direction,
    }),
  );

  return {
    id: receipt.id,
    revisionId: receipt.revisionId,
    baselineRevisionId: receipt.baselineRevisionId,
    suiteFingerprint: receipt.suiteFingerprint,
    verdict: receipt.verdict,
    reasons: receipt.reasons,
    primaryMetric: receipt.primaryMetric,
    baselinePrimaryScore: receipt.baselinePrimaryScore,
    candidatePrimaryScore: receipt.candidatePrimaryScore,
    qualityDelta: receipt.qualityDelta,
    costRatio: receipt.costRatio,
    latencyRatio: receipt.latencyRatio,
    regressionCount: receipt.comparison.regressions.length,
    improvementCount: receipt.comparison.improvements.length,
    missingMetricCount: receipt.comparison.missingMetrics.length,
    metrics,
    replay:
      receipt.replay === undefined
        ? undefined
        : {
            verdict: receipt.replay.verdict,
            skipped: receipt.replay.skipped === true,
            caseCount: receipt.replay.caseCount,
            qualityDelta: receipt.replay.qualityDelta,
            reasons: receipt.replay.reasons,
          },
    createdAt: receipt.createdAt,
  };
}

/** Computes a UI-ready rollout phase and traffic split summary from `RolloutState`. */
export function summarizeRolloutStatus(
  rollout: RolloutState,
  options?: {
    readonly now?: Date | undefined;
    readonly championMetrics?: RsiRevisionMetrics | undefined;
    readonly canaryMetrics?: RsiRevisionMetrics | undefined;
  },
): RsiRolloutSummary {
  const nowIso = (options?.now ?? new Date()).toISOString();
  const inCooldown = rollout.cooldownUntil !== undefined && rollout.cooldownUntil > nowIso;
  let phase: RsiRolloutSummary["phase"] = "steady";

  if (rollout.paused) {
    phase = "paused";
  } else if (rollout.canaryId !== undefined) {
    phase = "canary";
  } else if (inCooldown) {
    phase = "cooldown";
  }

  return {
    agentId: rollout.agentId,
    scopeKey: rollout.scopeKey,
    phase,
    championId: rollout.championId,
    canaryId: rollout.canaryId,
    canaryWeight: rollout.canaryWeight,
    canaryPercent: Math.round(rollout.canaryWeight * 1000) / 10,
    stageIndex: rollout.stageIndex,
    stageStartedAt: rollout.stageStartedAt,
    paused: rollout.paused,
    inCooldown,
    cooldownUntil: rollout.cooldownUntil,
    updatedAt: rollout.updatedAt,
    championMetrics: options?.championMetrics,
    canaryMetrics: options?.canaryMetrics,
  };
}

/**
 * Builds a deterministic revision lineage graph (with cycle protection and orphan root fallback)
 * suitable for rendering revision trees, history timelines, and approval queues.
 */
export function buildRevisionGraph(
  revisions: readonly HarnessRevision[],
  options?: {
    readonly rollout?: RolloutState | undefined;
    readonly receiptsByRevisionId?: Readonly<Record<string, RsiEvalReceipt>> | undefined;
  },
): readonly RsiRevisionGraphNode[] {
  const byId = new Map<string, HarnessRevision>();
  const childrenByParent = new Map<string, string[]>();

  for (const revision of revisions) {
    byId.set(revision.id, revision);
  }

  for (const revision of revisions) {
    if (revision.parentId !== undefined && byId.has(revision.parentId)) {
      const list = childrenByParent.get(revision.parentId) ?? [];
      list.push(revision.id);
      childrenByParent.set(revision.parentId, list);
    }
  }

  const depthCache = new Map<string, number>();
  const computeDepth = (revisionId: string, visiting: Set<string>): number => {
    const cached = depthCache.get(revisionId);

    if (cached !== undefined) return cached;

    if (visiting.has(revisionId)) return 0;

    visiting.add(revisionId);
    const revision = byId.get(revisionId);
    let depth = 0;

    if (revision?.parentId !== undefined && byId.has(revision.parentId)) {
      depth = computeDepth(revision.parentId, visiting) + 1;
    }

    visiting.delete(revisionId);
    depthCache.set(revisionId, depth);
    return depth;
  };

  const rollout = options?.rollout;
  const receipts = options?.receiptsByRevisionId;

  return revisions.map((revision) => {
    const receipt =
      receipts !== undefined && Object.hasOwn(receipts, revision.id)
        ? receipts[revision.id]
        : undefined;
    return {
      id: revision.id,
      revision,
      parentId: revision.parentId,
      childrenIds: childrenByParent.get(revision.id) ?? [],
      depth: computeDepth(revision.id, new Set()),
      isChampion: rollout?.championId === revision.id,
      isCanary: rollout?.canaryId === revision.id,
      isPendingApproval: revision.status === "pending_approval",
      isScopedOverride: revision.scopeKey !== undefined,
      latestReceipt: receipt !== undefined ? summarizeEvalReceipt(receipt) : undefined,
    };
  });
}

/** Pure constructor that builds a serializable `RsiOverview` from already-loaded RSI records. */
export function buildRsiOverviewFromData(input: {
  readonly agentId: string;
  readonly scopeKey?: string | undefined;
  readonly rollout: RolloutState;
  readonly rollouts: readonly RolloutState[];
  readonly revisions: readonly HarnessRevision[];
  readonly receiptsByRevisionId?: Readonly<Record<string, RsiEvalReceipt>> | undefined;
  readonly cycles?: readonly RsiCycleRecord[] | undefined;
  readonly recentRuns?: readonly RsiRunRecord[] | undefined;
  readonly championMetrics?: RsiRevisionMetrics | undefined;
  readonly canaryMetrics?: RsiRevisionMetrics | undefined;
  readonly now?: Date | undefined;
}): RsiOverview {
  const now = input.now ?? new Date();
  const receiptsByRevisionId = input.receiptsByRevisionId ?? {};
  const receiptSummariesByRevisionId: Record<string, RsiEvalReceiptSummary> = {};

  for (const [revisionId, receipt] of Object.entries(receiptsByRevisionId)) {
    receiptSummariesByRevisionId[revisionId] = summarizeEvalReceipt(receipt);
  }

  const champion = input.revisions.find((revision) => revision.id === input.rollout.championId);
  const canary =
    input.rollout.canaryId !== undefined
      ? input.revisions.find((revision) => revision.id === input.rollout.canaryId)
      : undefined;
  const pendingApproval = input.revisions.filter(
    (revision) => revision.status === "pending_approval",
  );
  const lineage = buildRevisionGraph(input.revisions, {
    rollout: input.rollout,
    receiptsByRevisionId,
  });
  const rolloutSummary = summarizeRolloutStatus(input.rollout, {
    now,
    championMetrics: input.championMetrics,
    canaryMetrics: input.canaryMetrics,
  });

  return {
    agentId: input.agentId,
    scopeKey: input.scopeKey,
    rollout: input.rollout,
    rolloutSummary,
    rollouts: input.rollouts,
    champion,
    canary,
    pendingApproval,
    revisions: input.revisions,
    receiptsByRevisionId,
    receiptSummariesByRevisionId,
    lineage,
    cycles: input.cycles ?? [],
    recentRuns: input.recentRuns ?? [],
    championMetrics: input.championMetrics,
    canaryMetrics: input.canaryMetrics,
    generatedAt: now.toISOString(),
  };
}
