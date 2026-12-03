import type { CompletionModel, Usage } from "@anvia/core/completion";
import type { EvalMetric, EvalSuiteResult } from "@anvia/core/evals";
import { proposeHarnessPatch, triageFailingRuns } from "../engine/coach.js";
import { RsiBoundsError, RsiLockError } from "../errors.js";
import { evaluateCandidateRevision } from "../gate/evaluator.js";
import { computeHarnessOverridePatch } from "../harness/schema.js";
import type {
  CoachBudgetContext,
  EvolvableAgentHarness,
  HarnessRevision,
  RsiBudgetOptions,
  RsiCoachOptions,
  RsiCoachTokenBudgetMode,
  RsiCycleRecord,
  RsiEvalGateOptions,
  RsiEvolveProgressCallback,
  RsiEvolveProgressEvent,
  RsiLockLease,
  RsiReconcileEvaluationsOptions,
  RsiReconcileEvaluationsResult,
  RsiReplayExpected,
  RsiReplayTargetOutput,
  RsiRolloutMode,
  RsiRunRecord,
  RsiSignalRecord,
  RsiStore,
} from "../types.js";
import { buildScopedLockKey, normalizeScopeKey } from "./scope.js";
import type { RsiRolloutController } from "./transitions.js";

/** Default minimum number of untriaged failing runs required to trigger an evolution cycle. */
export const DEFAULT_MIN_FAILED_RUNS = 5;
/** Default maximum number of failing runs inspected per evolution cycle. */
export const DEFAULT_MAX_RUNS_PER_CYCLE = 50;
/** Default number of prior rejected/rolled-back revisions passed to the Coach. */
export const DEFAULT_MAX_REJECTED_HISTORY = 10;
/** Default lease duration (5 minutes) for evolution cycle distributed locks. */
export const DEFAULT_LOCK_TTL_MS = 5 * 60_000;
/** Default weight applied to prompt-cached input tokens in `"billable"` coach token budgeting. */
export const DEFAULT_CACHED_INPUT_TOKEN_WEIGHT = 0.1;
const RECONCILE_LOCK_TTL_MS = 30_000;
const DAY_MS = 24 * 60 * 60_000;
const DEFAULT_ORPHAN_REJECTION_REASON = "Interrupted before evaluation completed.";

function nonNegFiniteTokens(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Computes effective Coach tokens against `budgets.maxCoachTokensPerCycle`.
 * In `"billable"` mode (default), prompt-cached input tokens are weighted by
 * `cachedInputTokenWeight` (default `0.1`) so multi-turn coaches with warm prompt caches
 * are budgeted on billable work rather than raw prefix re-reads.
 */
export function computeEffectiveCoachTokens(
  usage: Usage,
  options?: {
    readonly mode?: RsiCoachTokenBudgetMode | undefined;
    readonly cachedInputTokenWeight?: number | undefined;
  },
): number {
  const mode = options?.mode ?? "billable";

  if (mode !== "billable" && mode !== "total") {
    throw new RsiBoundsError("Invalid coachTokenBudgetMode.", [
      `coachTokenBudgetMode must be "billable" or "total" (got "${String(mode)}").`,
    ]);
  }

  const inputTokens = nonNegFiniteTokens(usage.inputTokens);
  const outputTokens = nonNegFiniteTokens(usage.outputTokens);
  const rawTotal = nonNegFiniteTokens(usage.totalTokens);
  const baseTotal = rawTotal > 0 ? rawTotal : inputTokens + outputTokens;

  if (mode === "total") {
    return Math.round(baseTotal);
  }

  const weight = options?.cachedInputTokenWeight ?? DEFAULT_CACHED_INPUT_TOKEN_WEIGHT;

  if (!Number.isFinite(weight) || weight < 0 || weight > 1) {
    throw new RsiBoundsError("Invalid cachedInputTokenWeight.", [
      `cachedInputTokenWeight must be a finite number in [0, 1] (got ${String(weight)}).`,
    ]);
  }

  const maxCacheable = inputTokens > 0 ? inputTokens : Math.max(0, baseTotal - outputTokens);
  const clampedCached = Math.min(nonNegFiniteTokens(usage.cachedInputTokens), maxCacheable);
  return Math.max(0, Math.round(baseTotal - clampedCached * (1 - weight)));
}

/**
 * Reconciles orphaned `evaluating` revisions for an agent (or scope) once the caller holds
 * the evolution lease, returning the updated revision list and reconciled revision IDs.
 */
export async function reconcileStaleEvaluatingRevisions(input: {
  readonly store: RsiStore;
  readonly agentId: string;
  readonly scopeKey?: string | undefined;
  readonly rejectionReason?: string | undefined;
  readonly maxAgeMs?: number | undefined;
  readonly limit?: number | undefined;
  readonly now: Date;
}): Promise<{
  readonly revisions: readonly HarnessRevision[];
  readonly reconciledRevisionIds: readonly string[];
}> {
  const scopeKey = normalizeScopeKey(input.scopeKey);
  const maxAgeMs = input.maxAgeMs;

  if (maxAgeMs !== undefined && (!Number.isFinite(maxAgeMs) || maxAgeMs < 0)) {
    throw new RsiBoundsError("Invalid maxAgeMs for reconcileStaleEvaluatingRevisions.", [
      `maxAgeMs must be a non-negative finite number (got ${String(maxAgeMs)}).`,
    ]);
  }

  const nowIso = input.now.toISOString();
  const cutoffIso =
    maxAgeMs !== undefined ? new Date(input.now.getTime() - maxAgeMs).toISOString() : undefined;
  const rejectionReason = input.rejectionReason ?? DEFAULT_ORPHAN_REJECTION_REASON;
  const rawScopeRevisions = await input.store.listRevisions(input.agentId, input.limit ?? 100, {
    scopeKey,
  });
  const revisions: HarnessRevision[] = [];
  const reconciledRevisionIds: string[] = [];

  for (const rev of rawScopeRevisions) {
    const isOrphanedEvolution = rev.status === "evaluating" && rev.evidenceRunIds.length > 0;
    const isExpiredEvaluation =
      rev.status === "evaluating" && cutoffIso !== undefined && rev.updatedAt <= cutoffIso;

    if (isOrphanedEvolution || isExpiredEvaluation) {
      await input.store.updateRevisionStatus(rev.id, "rejected", {
        rejectionReason,
        updatedAt: nowIso,
      });
      reconciledRevisionIds.push(rev.id);
      revisions.push({
        ...rev,
        status: "rejected",
        rejectionReason,
        updatedAt: nowIso,
      });
    } else {
      revisions.push(rev);
    }
  }

  return { revisions, reconciledRevisionIds };
}

/**
 * Acquires the scope's evolution lease briefly and marks orphaned `evaluating` revisions as
 * `rejected`. If another worker holds an active lease, returns `lockHeld: true` without mutating
 * in-progress revisions.
 */
export async function reconcileScopeStaleEvaluations(input: {
  readonly store: RsiStore;
  readonly agentId: string;
  readonly options?: RsiReconcileEvaluationsOptions | undefined;
  readonly now: () => Date;
  readonly idGenerator: () => string;
}): Promise<RsiReconcileEvaluationsResult> {
  const scopeKey = normalizeScopeKey(input.options?.scopeKey);
  const maxAgeMs = input.options?.maxAgeMs;

  if (maxAgeMs !== undefined && (!Number.isFinite(maxAgeMs) || maxAgeMs < 0)) {
    throw new RsiBoundsError("Invalid maxAgeMs for reconcileStaleEvaluations.", [
      `maxAgeMs must be a non-negative finite number (got ${String(maxAgeMs)}).`,
    ]);
  }

  const lockKey = buildScopedLockKey("evolve", input.agentId, scopeKey);
  const lockOwner = `rsi-reconcile:${input.idGenerator()}`;
  const attemptTime = input.now();
  const lease = await input.store.acquireLock(
    lockKey,
    lockOwner,
    RECONCILE_LOCK_TTL_MS,
    attemptTime,
  );

  if (lease === undefined) {
    const lock: RsiLockLease | undefined = await input.store.getLock?.(lockKey, attemptTime);
    return {
      scopeKey,
      lockHeld: true,
      lock,
      reconciledRevisionIds: [],
    };
  }

  try {
    const { reconciledRevisionIds } = await reconcileStaleEvaluatingRevisions({
      store: input.store,
      agentId: input.agentId,
      scopeKey,
      rejectionReason: input.options?.rejectionReason,
      maxAgeMs,
      limit: 200,
      now: attemptTime,
    });
    return {
      scopeKey,
      lockHeld: false,
      reconciledRevisionIds,
    };
  } finally {
    await input.store.releaseLock(lockKey, lockOwner).catch(() => undefined);
  }
}

/** Selects untriaged failing runs across the champion's revision lineage, excluding already-used evidence. */
export async function selectEvolutionEvidence(input: {
  readonly store: RsiStore;
  readonly agentId: string;
  readonly baselineRevision: HarnessRevision;
  readonly scopeKey: string | undefined;
  readonly coach: RsiCoachOptions;
  readonly negativeFeedbackThreshold: number;
  readonly revisionsById?: ReadonlyMap<string, HarnessRevision> | undefined;
}): Promise<{
  readonly failingRuns: readonly RsiRunRecord[];
  readonly signalsByRunId: ReadonlyMap<string, readonly RsiSignalRecord[]>;
}> {
  const {
    store,
    agentId,
    baselineRevision,
    scopeKey,
    coach,
    negativeFeedbackThreshold,
    revisionsById,
  } = input;
  const lineageIds = new Set<string>();
  const usedEvidenceRunIds = new Set<string>();
  let lineageCursor: HarnessRevision | undefined = baselineRevision;

  for (
    let depth = 0;
    lineageCursor !== undefined && depth < 50 && !lineageIds.has(lineageCursor.id);
    depth += 1
  ) {
    lineageIds.add(lineageCursor.id);

    for (const usedRunId of lineageCursor.evidenceRunIds) {
      usedEvidenceRunIds.add(usedRunId);
    }

    if (lineageCursor.parentId === undefined) {
      lineageCursor = undefined;
    } else {
      const parent: HarnessRevision | undefined =
        revisionsById?.get(lineageCursor.parentId) ??
        (await store.getRevision(lineageCursor.parentId));
      lineageCursor = parent !== undefined && parent.agentId === agentId ? parent : undefined;
    }
  }

  const maxRuns = coach.maxRunsPerCycle ?? DEFAULT_MAX_RUNS_PER_CYCLE;
  const perRevisionLimit = maxRuns * 4;
  const failingRuns: RsiRunRecord[] = [];
  const signalsByRunId = new Map<string, readonly RsiSignalRecord[]>();
  const seenRunIds = new Set<string>();

  for (const revisionId of lineageIds) {
    const remaining = maxRuns - failingRuns.length;

    if (remaining <= 0) break;

    const revisionRuns = await store.listRuns({
      agentId,
      revisionId,
      scopeKey,
      limit: perRevisionLimit,
    });
    const candidateRuns = revisionRuns.filter(
      (run) => !usedEvidenceRunIds.has(run.runId) && !seenRunIds.has(run.runId),
    );

    if (candidateRuns.length === 0) continue;

    for (const run of candidateRuns) {
      seenRunIds.add(run.runId);
    }

    const runIds = candidateRuns.map((run) => run.runId);
    const signals = await store.listSignals({
      agentId,
      revisionId,
      runIds,
    });
    const triaged = triageFailingRuns(candidateRuns, signals, {
      negativeFeedbackThreshold,
      maxRuns: remaining,
    });

    for (const run of triaged.failingRuns) {
      failingRuns.push(run);
      const runSignals = triaged.signalsByRunId.get(run.runId);

      if (runSignals !== undefined) {
        signalsByRunId.set(run.runId, runSignals);
      }
    }
  }

  failingRuns.sort((left, right) => {
    if (left.createdAt === right.createdAt) return 0;

    return left.createdAt < right.createdAt ? 1 : -1;
  });

  return { failingRuns, signalsByRunId };
}

/** Executes one lease-protected evolution cycle for either the global layer or a tenant `scopeKey`. */
export async function executeEvolutionCycle<
  Output,
  Models extends Readonly<Record<string, CompletionModel>>,
  ContextDocument,
  RetrievalKey extends string,
  EvalInput,
  EvalActual,
  EvalExpected,
  EvalMetrics extends readonly EvalMetric<EvalInput, EvalActual, unknown, EvalExpected, string>[],
>(input: {
  readonly scopeKey?: string | undefined;
  readonly onProgress?: RsiEvolveProgressCallback | undefined;
  readonly throwOnLockConflict?: boolean | undefined;
  readonly abortSignal?: AbortSignal | undefined;
  readonly harness: EvolvableAgentHarness<Output, Models, ContextDocument, RetrievalKey>;
  readonly store: RsiStore;
  readonly coach: RsiCoachOptions;
  readonly evals: RsiEvalGateOptions<
    Output,
    Models,
    ContextDocument,
    EvalInput,
    EvalActual,
    EvalExpected,
    EvalMetrics
  >;
  readonly rolloutMode: RsiRolloutMode;
  readonly budgets?: RsiBudgetOptions | undefined;
  readonly negativeFeedbackThreshold: number;
  readonly baselineCache: Map<
    string,
    {
      readonly result: EvalSuiteResult<EvalInput, EvalActual, EvalExpected>;
      readonly observedTokens: number;
    }
  >;
  readonly replayBaselineCache: Map<
    string,
    {
      readonly result: EvalSuiteResult<string, RsiReplayTargetOutput, RsiReplayExpected>;
      readonly observedTokens: number;
    }
  >;
  readonly transitions: RsiRolloutController<Output, Models, ContextDocument, RetrievalKey>;
  readonly now: () => Date;
  readonly idGenerator: () => string;
}): Promise<RsiCycleRecord> {
  const {
    harness,
    store,
    coach,
    evals,
    rolloutMode,
    budgets,
    negativeFeedbackThreshold,
    baselineCache,
    replayBaselineCache,
    transitions,
    onProgress,
    now,
    idGenerator,
  } = input;
  const scopeKey = normalizeScopeKey(input.scopeKey);
  const startedAt = now();
  const startedIso = startedAt.toISOString();
  const lockKey = buildScopedLockKey("evolve", harness.id, scopeKey);
  const lockOwner = `rsi-worker:${idGenerator()}`;
  const lockTtlMs = budgets?.lockTtlMs ?? DEFAULT_LOCK_TTL_MS;
  const lease = await store.acquireLock(lockKey, lockOwner, lockTtlMs, startedAt);

  const emitProgress = async (event: RsiEvolveProgressEvent): Promise<void> => {
    if (onProgress === undefined) return;

    try {
      await onProgress(event);
    } catch {}
  };

  const makeCycle = async (
    championRevisionId: string,
    status: RsiCycleRecord["status"],
    reason: string,
    extra?: {
      readonly candidateRevisionId?: string | undefined;
      readonly inspectedRunIds?: readonly string[] | undefined;
      readonly coachUsage?: RsiCycleRecord["coachUsage"];
    },
  ): Promise<RsiCycleRecord> => {
    const cycle: RsiCycleRecord = {
      id: `cyc_${idGenerator()}`,
      agentId: harness.id,
      scopeKey,
      championRevisionId,
      candidateRevisionId: extra?.candidateRevisionId,
      status,
      reason,
      inspectedRunIds: extra?.inspectedRunIds ?? [],
      coachUsage: extra?.coachUsage,
      createdAt: startedIso,
      completedAt: now().toISOString(),
    };
    await emitProgress({
      phase: "decided",
      agentId: harness.id,
      scopeKey,
      championRevisionId,
      candidateRevisionId: extra?.candidateRevisionId,
      status,
      reason,
    });
    return cycle;
  };

  const recordExecutedCycle = async (
    championRevisionId: string,
    status: Exclude<RsiCycleRecord["status"], "skipped">,
    reason: string,
    extra?: {
      readonly candidateRevisionId?: string | undefined;
      readonly inspectedRunIds?: readonly string[] | undefined;
      readonly coachUsage?: RsiCycleRecord["coachUsage"];
    },
  ): Promise<RsiCycleRecord> => {
    const cycle: RsiCycleRecord = {
      id: `cyc_${idGenerator()}`,
      agentId: harness.id,
      scopeKey,
      championRevisionId,
      candidateRevisionId: extra?.candidateRevisionId,
      status,
      reason,
      inspectedRunIds: extra?.inspectedRunIds ?? [],
      coachUsage: extra?.coachUsage,
      createdAt: startedIso,
      completedAt: now().toISOString(),
    };
    await store.putCycle(cycle);
    await emitProgress({
      phase: "decided",
      agentId: harness.id,
      scopeKey,
      championRevisionId,
      candidateRevisionId: extra?.candidateRevisionId,
      status,
      reason,
    });
    return cycle;
  };

  if (lease === undefined) {
    if (input.throwOnLockConflict === true) {
      const existingLock = await store.getLock?.(lockKey, startedAt);
      throw new RsiLockError(`Evolution lock "${lockKey}" is currently held by another worker.`, {
        lockKey,
        holderId: existingLock?.owner,
        expiresAt: existingLock?.expiresAt,
      });
    }

    const globalRollout = await store.getRollout(harness.id);
    const scopedRollout =
      scopeKey === undefined ? undefined : await store.getRollout(harness.id, scopeKey);
    const championId =
      globalRollout !== undefined
        ? await transitions.resolveLiveChampionId(scopedRollout ?? globalRollout, globalRollout)
        : (scopedRollout?.championId ?? "unbootstrapped");
    return await makeCycle(
      championId,
      "skipped",
      "Another evolution worker currently holds the lease lock.",
    );
  }

  let lockReleased = false;
  let leaseLost = false;
  let leaseExpiresAt = lease.expiresAt;
  let inFlightRenewal: Promise<void> | undefined;
  const renewIntervalMs = Math.min(
    Math.max(10, Math.floor(lockTtlMs / 3)),
    Math.max(1, Math.floor(lockTtlMs / 2)),
  );
  const renewTimer = setInterval(() => {
    if (lockReleased || leaseLost || inFlightRenewal !== undefined) return;

    inFlightRenewal = Promise.resolve()
      .then(() => store.acquireLock(lockKey, lockOwner, lockTtlMs, now()))
      .then((renewed) => {
        if (renewed === undefined) {
          leaseLost = true;
          clearInterval(renewTimer);
        } else {
          leaseExpiresAt = renewed.expiresAt;
        }
      })
      .catch(() => undefined)
      .finally(() => {
        inFlightRenewal = undefined;
      });
  }, renewIntervalMs);

  if (typeof renewTimer.unref === "function") {
    renewTimer.unref();
  }

  try {
    const { revisions: scopeRevisions } = await reconcileStaleEvaluatingRevisions({
      store,
      agentId: harness.id,
      scopeKey,
      now: startedAt,
    });

    const globalRollout = await transitions.ensureGlobalBootstrapped();
    const globalChampion = await transitions.loadSingleCompatibleRevision(globalRollout.championId);
    const activeRollout =
      scopeKey === undefined ? globalRollout : await store.getRollout(harness.id, scopeKey);
    const baselineRevisionId = await transitions.resolveLiveChampionId(
      activeRollout,
      globalRollout,
    );

    if (activeRollout?.paused === true) {
      return await makeCycle(
        baselineRevisionId,
        "skipped",
        "RSI evolution is paused for this agent.",
      );
    }

    if (activeRollout?.canaryId !== undefined) {
      return await makeCycle(
        baselineRevisionId,
        "skipped",
        `Canary revision "${activeRollout.canaryId}" is still active; resolve rollout before evolving.`,
      );
    }

    if (activeRollout?.cooldownUntil !== undefined && activeRollout.cooldownUntil > startedIso) {
      return await makeCycle(
        baselineRevisionId,
        "skipped",
        `Evolution is in cooldown until ${activeRollout.cooldownUntil}.`,
      );
    }

    const existingPending = scopeRevisions.find(
      (rev) => rev.status === "pending_approval" && rev.parentId === baselineRevisionId,
    );

    if (existingPending !== undefined) {
      return await makeCycle(
        baselineRevisionId,
        "skipped",
        `Candidate "${existingPending.id}" is already pending approval for champion "${baselineRevisionId}".`,
      );
    }

    if (budgets?.maxCyclesPerDay !== undefined) {
      const sinceDay = new Date(startedAt.getTime() - DAY_MS).toISOString();
      const recentCycles = await store.listCycles(harness.id, {
        since: sinceDay,
        limit: budgets.maxCyclesPerDay + 1,
        scopeKey,
      });
      const executedCount = recentCycles.filter((cycle) => cycle.status !== "skipped").length;

      if (executedCount >= budgets.maxCyclesPerDay) {
        return await makeCycle(
          baselineRevisionId,
          "skipped",
          `Daily evolution budget reached (${executedCount}/${budgets.maxCyclesPerDay}).`,
        );
      }
    }

    const { revision: baselineRevision, effectiveConfig: baselineEffectiveConfig } =
      await transitions.resolveEffectiveRevision(baselineRevisionId, globalChampion.config);
    const effectiveChampionForCoach: HarnessRevision = {
      ...baselineRevision,
      config: baselineEffectiveConfig,
    };

    const revisionsById = new Map(scopeRevisions.map((rev) => [rev.id, rev] as const));
    const minFailedRuns = coach.minFailedRunsToTrigger ?? DEFAULT_MIN_FAILED_RUNS;
    await emitProgress({
      phase: "triaging",
      agentId: harness.id,
      scopeKey,
      championRevisionId: baselineRevision.id,
      minFailedRuns,
    });
    const { failingRuns, signalsByRunId } = await selectEvolutionEvidence({
      store,
      agentId: harness.id,
      baselineRevision,
      scopeKey,
      coach,
      negativeFeedbackThreshold,
      revisionsById,
    });

    if (failingRuns.length < minFailedRuns) {
      return await makeCycle(
        baselineRevision.id,
        "skipped",
        `Only ${failingRuns.length}/${minFailedRuns} failing runs accumulated for champion "${baselineRevision.id}".`,
        { inspectedRunIds: failingRuns.map((run) => run.runId) },
      );
    }

    const rejectedHistory = scopeRevisions
      .filter((rev) => rev.status === "rejected" || rev.status === "rolled_back")
      .slice(0, coach.maxRejectedHistory ?? DEFAULT_MAX_REJECTED_HISTORY);

    const inspectedRunIds = failingRuns.map((run) => run.runId);
    const tokenBudgetMode: RsiCoachTokenBudgetMode = budgets?.coachTokenBudgetMode ?? "billable";
    const cachedInputTokenWeight =
      budgets?.cachedInputTokenWeight ?? DEFAULT_CACHED_INPUT_TOKEN_WEIGHT;
    const coachBudgetContext: CoachBudgetContext = {
      maxTokens: budgets?.maxCoachTokensPerCycle,
      tokenBudgetMode,
      cachedInputTokenWeight,
      computeEffectiveTokens: (usage) =>
        computeEffectiveCoachTokens(usage, {
          mode: tokenBudgetMode,
          cachedInputTokenWeight,
        }),
    };
    await emitProgress({
      phase: "coaching",
      agentId: harness.id,
      scopeKey,
      championRevisionId: baselineRevision.id,
      failingRunCount: failingRuns.length,
    });
    const { proposal, usage } = await proposeHarnessPatch(
      coach,
      {
        agentId: harness.id,
        scopeKey,
        champion: effectiveChampionForCoach,
        globalChampion: scopeKey !== undefined ? globalChampion : undefined,
        bounds: harness.describeBounds(),
        failingRuns,
        signalsByRunId,
        rejectedHistory,
        budget: coachBudgetContext,
        abortSignal: input.abortSignal,
      },
      { evolvable: harness.evolvable },
    );

    if (budgets?.maxCoachTokensPerCycle !== undefined && usage !== undefined) {
      const effectiveTokens = coachBudgetContext.computeEffectiveTokens(usage);

      if (effectiveTokens > budgets.maxCoachTokensPerCycle) {
        const usageDetail =
          effectiveTokens === usage.totalTokens
            ? `${effectiveTokens}`
            : `${effectiveTokens} effective (${usage.totalTokens} total, ${usage.cachedInputTokens} cached)`;
        return await recordExecutedCycle(
          baselineRevision.id,
          "error",
          `Coach token usage (${usageDetail}) exceeded maxCoachTokensPerCycle (${budgets.maxCoachTokensPerCycle}).`,
          { inspectedRunIds, coachUsage: usage },
        );
      }
    }

    const candidateId = `rev_${idGenerator()}`;
    const candidateCreatedAt = now().toISOString();
    let nextConfig: HarnessRevision["config"];

    try {
      nextConfig = harness.applyPatch(baselineEffectiveConfig, proposal.patch);
    } catch (error) {
      const reason =
        error instanceof RsiBoundsError
          ? `${error.message} ${error.issues.join(" ")}`
          : String(error);
      const invalidRevision: HarnessRevision = {
        id: candidateId,
        agentId: harness.id,
        scopeKey,
        baseGlobalRevisionId: scopeKey !== undefined ? globalChampion.id : undefined,
        parentId: baselineRevision.id,
        skeletonHash: harness.skeletonHash,
        config: baselineEffectiveConfig,
        patch: proposal.patch,
        rationale: proposal.rationale,
        diagnosis: proposal.diagnosis,
        evidenceRunIds: inspectedRunIds,
        status: "rejected",
        rejectionReason: reason,
        createdAt: candidateCreatedAt,
        updatedAt: candidateCreatedAt,
      };
      await store.putRevision(invalidRevision);
      return await recordExecutedCycle(baselineRevision.id, "proposed_invalid", reason, {
        candidateRevisionId: candidateId,
        inspectedRunIds,
        coachUsage: usage,
      });
    }

    const diffs = harness.diff(baselineEffectiveConfig, nextConfig);

    if (diffs.length === 0) {
      return await makeCycle(
        baselineRevision.id,
        "skipped",
        "Coach proposed a no-op patch identical to the active champion.",
        { inspectedRunIds, coachUsage: usage },
      );
    }

    const overridePatch =
      scopeKey !== undefined
        ? computeHarnessOverridePatch(globalChampion.config, nextConfig, harness.evolvable)
        : undefined;
    const candidateRevision: HarnessRevision = {
      id: candidateId,
      agentId: harness.id,
      scopeKey,
      baseGlobalRevisionId: scopeKey !== undefined ? globalChampion.id : undefined,
      parentId: baselineRevision.id,
      skeletonHash: harness.skeletonHash,
      config: nextConfig,
      overridePatch,
      patch: proposal.patch,
      rationale: proposal.rationale,
      diagnosis: proposal.diagnosis,
      evidenceRunIds: inspectedRunIds,
      status: "evaluating",
      createdAt: candidateCreatedAt,
      updatedAt: candidateCreatedAt,
    };
    await store.putRevision(candidateRevision);

    let receipt;

    try {
      receipt = await evaluateCandidateRevision({
        harness,
        baseline: baselineRevision,
        baselineConfig: baselineEffectiveConfig,
        candidate: candidateRevision,
        candidateConfig: nextConfig,
        evals,
        replayRuns: failingRuns,
        baselineCache,
        replayBaselineCache,
        onProgress,
        abortSignal: input.abortSignal,
        now,
        idGenerator,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      await store.updateRevisionStatus(candidateId, "rejected", {
        rejectionReason: `Evaluation error: ${reason}`,
        updatedAt: now().toISOString(),
      });
      return await recordExecutedCycle(
        baselineRevision.id,
        "error",
        `Evaluation failed with error: ${reason}`,
        {
          candidateRevisionId: candidateId,
          inspectedRunIds,
          coachUsage: usage,
        },
      );
    }

    await store.putEvalReceipt(receipt);

    if (receipt.verdict === "failed") {
      const reason = receipt.reasons.join(" ");
      await store.updateRevisionStatus(candidateId, "rejected", {
        rejectionReason: reason,
        updatedAt: now().toISOString(),
      });
      return await recordExecutedCycle(baselineRevision.id, "gate_failed", reason, {
        candidateRevisionId: candidateId,
        inspectedRunIds,
        coachUsage: usage,
      });
    }

    await inFlightRenewal;

    if (!leaseLost) {
      const checkNow = now();

      if (checkNow.toISOString() >= leaseExpiresAt) {
        leaseLost = true;
      } else {
        try {
          const verified = await store.acquireLock(lockKey, lockOwner, lockTtlMs, checkNow);

          if (verified === undefined) {
            leaseLost = true;
          } else {
            leaseExpiresAt = verified.expiresAt;
          }
        } catch {
          leaseLost = true;
        }
      }
    }

    if (leaseLost) {
      await store.updateRevisionStatus(candidateId, "pending_approval", {
        updatedAt: now().toISOString(),
      });
      return await recordExecutedCycle(
        baselineRevision.id,
        "pending_approval",
        "Candidate passed eval gate, parked for manual approval because the evolve lease was lost before rollout.",
        {
          candidateRevisionId: candidateId,
          inspectedRunIds,
          coachUsage: usage,
        },
      );
    }

    let committedTransition:
      | {
          readonly status: Exclude<RsiCycleRecord["status"], "skipped">;
          readonly reason: string;
        }
      | undefined;

    try {
      committedTransition = await transitions.withRolloutLock(scopeKey, async () => {
        const freshGlobal = await transitions.ensureGlobalBootstrapped();
        const existingScoped =
          scopeKey === undefined ? freshGlobal : await store.getRollout(harness.id, scopeKey);
        const freshChampionId = await transitions.resolveLiveChampionId(
          existingScoped,
          freshGlobal,
        );
        const globalChanged =
          scopeKey !== undefined && freshGlobal.championId !== globalChampion.id;
        const rolloutChanged =
          existingScoped?.paused === true ||
          freshChampionId !== baselineRevision.id ||
          existingScoped?.canaryId !== undefined ||
          globalChanged;

        if (rolloutMode === "manual" || leaseLost || rolloutChanged) {
          await store.updateRevisionStatus(candidateId, "pending_approval", {
            updatedAt: now().toISOString(),
          });
          let reason = "Candidate passed eval gate and is awaiting approval.";

          if (leaseLost) {
            reason =
              "Candidate passed eval gate, parked for manual approval because the evolve lease was lost before rollout.";
          } else if (rolloutChanged) {
            reason =
              "Candidate passed eval gate, parked for manual approval because rollout state changed concurrently.";
          }

          committedTransition = { status: "pending_approval", reason };
          return committedTransition;
        }

        const targetRollout =
          existingScoped ?? (await transitions.ensureScopeRolloutUnlocked(scopeKey));

        if (rolloutMode === "canary") {
          const updatedRollout = await transitions.startCanaryRollout(targetRollout, candidateId, {
            allowEvaluating: true,
          });
          const status = updatedRollout.championId === candidateId ? "promoted" : "canary_started";
          const reason =
            status === "promoted"
              ? "Candidate passed eval gate and was promoted to active."
              : `Candidate passed eval gate and started canary rollout at ${(updatedRollout.canaryWeight * 100).toFixed(0)}%.`;
          committedTransition = { status, reason };
          return committedTransition;
        }

        await transitions.transitionPromoteToActive(targetRollout, candidateId, {
          allowEvaluating: true,
        });
        committedTransition = {
          status: "promoted",
          reason: "Candidate passed eval gate and was auto-promoted to active.",
        };
        return committedTransition;
      });
    } catch (error) {
      if (committedTransition === undefined) {
        if (error instanceof RsiLockError) {
          await store.updateRevisionStatus(candidateId, "pending_approval", {
            updatedAt: now().toISOString(),
          });
          return await recordExecutedCycle(
            baselineRevision.id,
            "pending_approval",
            "Candidate passed eval gate, parked for manual approval because rollout lock was held by another process.",
            {
              candidateRevisionId: candidateId,
              inspectedRunIds,
              coachUsage: usage,
            },
          );
        }

        const reason = error instanceof Error ? error.message : String(error);
        await store.updateRevisionStatus(candidateId, "rejected", {
          rejectionReason: `Rollout transition error: ${reason}`,
          updatedAt: now().toISOString(),
        });
        return await recordExecutedCycle(
          baselineRevision.id,
          "error",
          `Rollout transition failed: ${reason}`,
          {
            candidateRevisionId: candidateId,
            inspectedRunIds,
            coachUsage: usage,
          },
        );
      }
    }

    return await recordExecutedCycle(
      baselineRevision.id,
      committedTransition.status,
      committedTransition.reason,
      {
        candidateRevisionId: candidateId,
        inspectedRunIds,
        coachUsage: usage,
      },
    );
  } finally {
    lockReleased = true;
    clearInterval(renewTimer);
    await inFlightRenewal;
    await store.releaseLock(lockKey, lockOwner).catch(() => undefined);
  }
}
