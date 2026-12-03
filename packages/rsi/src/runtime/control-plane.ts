import type { Redactor } from "@anvia/core/redaction";
import { RsiBoundsError, RsiNotFoundError, RsiStateError } from "../errors.js";
import { diffHarnessConfigs } from "../harness/schema.js";
import { decideCanaryTransition } from "../rollout/controller.js";
import type {
  HarnessConfig,
  HarnessDiffEntry,
  HarnessRevision,
  ListScopeFilter,
  RolloutCheckResult,
  RolloutState,
  RsiEvolveReadiness,
  RsiFeedbackInput,
  RsiLockLease,
  RsiReconcileEvaluationsOptions,
  RsiReconcileEvaluationsResult,
  RsiRevisionMetrics,
  RsiRolloutOptions,
  RsiSignalRecord,
  RsiStore,
} from "../types.js";
import { reconcileScopeStaleEvaluations, selectEvolutionEvidence } from "./evolve.js";
import { computeRevisionMetrics } from "./routing.js";
import { buildScopedLockKey, normalizeScopeKey, requireScopeKey } from "./scope.js";
import type { RsiRolloutMutations } from "./transitions.js";

/** Default feedback score below which a run is treated as negatively rated. */
export const DEFAULT_NEGATIVE_FEEDBACK_THRESHOLD = 0.5;

/** Validates configured canary stage weights in `(0, 1]`. */
export function assertValidCanaryStages(stages: readonly number[] | undefined): void {
  if (stages === undefined) return;

  const issues: string[] = [];

  if (stages.length === 0) {
    issues.push("rollout.canary.stages must contain at least one stage weight.");
  }

  for (const [index, weight] of stages.entries()) {
    if (!Number.isFinite(weight) || weight <= 0 || weight > 1) {
      issues.push(`rollout.canary.stages[${index}] (${weight}) must be in (0, 1].`);
    }
  }

  if (issues.length > 0) {
    throw new RsiBoundsError("Invalid canary rollout stages.", issues);
  }
}

/** Shared control-plane operations used by both `createRsi()` and `createRsiAdmin()`. */
export type RsiSharedControlPlane = {
  listRevisions(limit?: number, filter?: ListScopeFilter): Promise<readonly HarnessRevision[]>;
  getRevision(revisionId: string): Promise<HarnessRevision | undefined>;
  listRollouts(): Promise<readonly RolloutState[]>;
  recordFeedback(runId: string, feedback: RsiFeedbackInput): Promise<RsiSignalRecord>;
  getEvolveReadiness(options?: {
    readonly scopeKey?: string | undefined;
  }): Promise<RsiEvolveReadiness>;
  reconcileStaleEvaluations(
    options?: RsiReconcileEvaluationsOptions,
  ): Promise<RsiReconcileEvaluationsResult>;
  getEvolutionLock(options?: {
    readonly scopeKey?: string | undefined;
  }): Promise<RsiLockLease | undefined>;
  checkRollouts(options?: { readonly scopeKey?: string | undefined }): Promise<RolloutCheckResult>;
  diffRevisions(fromRevisionId: string, toRevisionId: string): Promise<readonly HarnessDiffEntry[]>;
  getRevisionMetrics(
    revisionId: string,
    since?: string,
    options?: { readonly scopeKey?: string | undefined },
  ): Promise<RsiRevisionMetrics>;
  approve(
    revisionId: string,
    options?: { readonly directPromote?: boolean | undefined },
  ): Promise<RolloutState>;
  reject(revisionId: string, reason?: string): Promise<HarnessRevision>;
  promote(revisionId: string): Promise<RolloutState>;
  rollback(options?: {
    readonly targetRevisionId?: string | undefined;
    readonly reason?: string | undefined;
    readonly scopeKey?: string | undefined;
  }): Promise<RolloutState>;
  pause(options?: { readonly scopeKey?: string | undefined }): Promise<RolloutState>;
  resume(options?: { readonly scopeKey?: string | undefined }): Promise<RolloutState>;
  clearScope(scopeKey: string): Promise<void>;
  close(): Promise<void>;
};

/** Creates the shared control-plane operations parameterized by global rollout resolution. */
export function createControlPlaneOperations(deps: {
  readonly agentId: string;
  readonly store: RsiStore;
  readonly transitions: RsiRolloutMutations;
  readonly rollout?: RsiRolloutOptions | undefined;
  readonly minFailedRuns: number;
  readonly maxRunsPerCycle: number;
  readonly negativeFeedbackThreshold: number;
  readonly redactor?: Redactor | undefined;
  readonly getGlobalRollout: () => Promise<RolloutState>;
  readonly getGlobalRolloutForList: () => Promise<RolloutState | undefined>;
  readonly getGlobalRolloutForCheck: () => Promise<RolloutState | undefined>;
  readonly getGlobalRolloutForRollback: () => Promise<RolloutState>;
  readonly loadBaselineRevision?: ((revisionId: string) => Promise<HarnessRevision>) | undefined;
  readonly diffConfigs?:
    | ((before: HarnessConfig, after: HarnessConfig) => readonly HarnessDiffEntry[])
    | undefined;
  readonly now: () => Date;
  readonly idGenerator: () => string;
}): RsiSharedControlPlane {
  const {
    agentId,
    store,
    transitions,
    rollout: rolloutOptions,
    minFailedRuns,
    maxRunsPerCycle,
    negativeFeedbackThreshold,
    redactor,
    getGlobalRollout,
    getGlobalRolloutForList,
    getGlobalRolloutForCheck,
    getGlobalRolloutForRollback,
    now,
    idGenerator,
  } = deps;
  const diffConfigs = deps.diffConfigs ?? diffHarnessConfigs;
  const loadBaselineRevision =
    deps.loadBaselineRevision ??
    (async (revisionId: string): Promise<HarnessRevision> => {
      const revision = await store.getRevision(revisionId);

      if (revision === undefined || revision.agentId !== agentId) {
        throw new RsiNotFoundError(`Revision "${revisionId}" not found for agent "${agentId}".`);
      }

      return revision;
    });

  return {
    listRevisions(limit?: number, filter?: ListScopeFilter): Promise<readonly HarnessRevision[]> {
      return store.listRevisions(agentId, limit, filter);
    },

    async getRevision(revisionId: string): Promise<HarnessRevision | undefined> {
      const rev = await store.getRevision(revisionId);
      return rev !== undefined && rev.agentId === agentId ? rev : undefined;
    },

    async listRollouts(): Promise<readonly RolloutState[]> {
      const globalRollout = await getGlobalRolloutForList();

      if (globalRollout === undefined) {
        return [];
      }

      const rollouts = await store.listRollouts(agentId);
      const revisionCache = new Map<string, Promise<HarnessRevision | undefined>>();
      const getCachedRevision = (revisionId: string): Promise<HarnessRevision | undefined> => {
        let lookup = revisionCache.get(revisionId);

        if (lookup === undefined) {
          lookup = store.getRevision(revisionId);
          revisionCache.set(revisionId, lookup);
        }

        return lookup;
      };

      return Promise.all(
        rollouts.map(async (rollout) => {
          if (rollout.scopeKey === undefined) return rollout;

          const storedChampion = await getCachedRevision(rollout.championId);
          const liveChampionId =
            storedChampion === undefined || storedChampion.scopeKey === undefined
              ? globalRollout.championId
              : storedChampion.id;
          return liveChampionId === rollout.championId
            ? rollout
            : {
                ...rollout,
                championId: liveChampionId,
              };
        }),
      );
    },

    async recordFeedback(runId: string, feedback: RsiFeedbackInput): Promise<RsiSignalRecord> {
      const run = await store.getRun(runId);

      if (run === undefined || run.agentId !== agentId) {
        throw new RsiNotFoundError(`Run "${runId}" not found for agent "${agentId}".`);
      }

      if (
        feedback.score !== undefined &&
        (!Number.isFinite(feedback.score) || feedback.score < 0 || feedback.score > 1)
      ) {
        throw new RsiBoundsError("Feedback score must be a finite number between 0 and 1.", [
          `Invalid feedback score: ${feedback.score}.`,
        ]);
      }

      let label = feedback.label;

      if (label !== undefined && redactor !== undefined) {
        label = redactor.redactString(label);
      }

      let comment = feedback.comment;

      if (comment !== undefined && redactor !== undefined) {
        comment = redactor.redactString(comment);
      }

      let metadata = feedback.metadata;

      if (metadata !== undefined && redactor !== undefined) {
        metadata = redactor.redactObject(metadata);
      }

      const signal: RsiSignalRecord = {
        id: `feedback:${runId}`,
        runId,
        agentId,
        revisionId: run.revisionId,
        kind: "feedback",
        source: "explicit",
        score: feedback.score,
        label,
        comment,
        metadata,
        createdAt: now().toISOString(),
      };
      await store.putSignal(signal);
      return signal;
    },

    async getEvolveReadiness(readinessOptions?: {
      readonly scopeKey?: string | undefined;
    }): Promise<RsiEvolveReadiness> {
      const scopeKey = normalizeScopeKey(readinessOptions?.scopeKey);
      const globalRollout = await store.getRollout(agentId);

      if (globalRollout === undefined) {
        return {
          failingRunCount: 0,
          minFailedRuns,
          ready: 0 >= minFailedRuns,
        };
      }

      const activeRollout =
        scopeKey === undefined ? globalRollout : await store.getRollout(agentId, scopeKey);
      const baselineRevisionId = await transitions.resolveLiveChampionId(
        activeRollout,
        globalRollout,
      );
      const baselineRevision = await loadBaselineRevision(baselineRevisionId);
      const { failingRuns } = await selectEvolutionEvidence({
        store,
        agentId,
        baselineRevision,
        scopeKey,
        coach: { maxRunsPerCycle },
        negativeFeedbackThreshold,
      });
      return {
        failingRunCount: failingRuns.length,
        minFailedRuns,
        ready: failingRuns.length >= minFailedRuns,
      };
    },

    reconcileStaleEvaluations(
      reconcileOptions?: RsiReconcileEvaluationsOptions,
    ): Promise<RsiReconcileEvaluationsResult> {
      return reconcileScopeStaleEvaluations({
        store,
        agentId,
        options: reconcileOptions,
        now,
        idGenerator,
      });
    },

    async getEvolutionLock(lockOptions?: {
      readonly scopeKey?: string | undefined;
    }): Promise<RsiLockLease | undefined> {
      const scopeKey = normalizeScopeKey(lockOptions?.scopeKey);
      const lockKey = buildScopedLockKey("evolve", agentId, scopeKey);
      return store.getLock?.(lockKey, now());
    },

    async checkRollouts(checkOptions?: {
      readonly scopeKey?: string | undefined;
    }): Promise<RolloutCheckResult> {
      const scopeKey = normalizeScopeKey(checkOptions?.scopeKey);
      return transitions.withRolloutLock(scopeKey, async () => {
        const currentTime = now();
        const rollout =
          scopeKey === undefined
            ? await getGlobalRolloutForCheck()
            : await store.getRollout(agentId, scopeKey);

        if (rollout === undefined || rollout.canaryId === undefined) {
          return { action: "noop", reason: "No active canary rollout." };
        }

        const globalRollout = scopeKey === undefined ? rollout : await getGlobalRollout();
        const liveChampionId = await transitions.resolveLiveChampionId(rollout, globalRollout);
        const effectiveRollout: RolloutState =
          liveChampionId === rollout.championId
            ? rollout
            : {
                ...rollout,
                championId: liveChampionId,
              };

        const canaryRuns = await store.listRuns({
          agentId,
          revisionId: effectiveRollout.canaryId!,
          scopeKey,
          since: effectiveRollout.stageStartedAt,
          limit: 1_000,
        });
        const canarySignals =
          canaryRuns.length === 0
            ? []
            : await store.listSignals({
                agentId,
                revisionId: effectiveRollout.canaryId!,
                runIds: canaryRuns.map((run) => run.runId),
              });
        const championRuns = await store.listRuns({
          agentId,
          revisionId: liveChampionId,
          scopeKey,
          limit: 1_000,
        });
        const championSignals =
          championRuns.length === 0
            ? []
            : await store.listSignals({
                agentId,
                revisionId: liveChampionId,
                runIds: championRuns.map((run) => run.runId),
              });

        const canaryMetrics = computeRevisionMetrics(
          effectiveRollout.canaryId!,
          canaryRuns,
          canarySignals,
          negativeFeedbackThreshold,
        );
        const championMetrics = computeRevisionMetrics(
          liveChampionId,
          championRuns,
          championSignals,
          negativeFeedbackThreshold,
        );

        const decision = decideCanaryTransition({
          rollout: effectiveRollout,
          canaryMetrics,
          championMetrics,
          canary: rolloutOptions?.canary,
          rollbackOn: rolloutOptions?.rollbackOn,
          now: currentTime,
        });

        if (decision.action === "noop") {
          return decision;
        }

        if (decision.action === "rolled_back") {
          await transitions.applyRollback({
            rollout: effectiveRollout,
            reason: decision.reasons.join(" "),
          });
          return decision;
        }

        if (decision.action === "promoted") {
          await transitions.transitionPromoteToActive(effectiveRollout, decision.revisionId);
          return decision;
        }

        const iso = currentTime.toISOString();
        await store.putRollout({
          ...effectiveRollout,
          stageIndex: decision.stageIndex,
          canaryWeight: decision.weight,
          stageStartedAt: iso,
          updatedAt: iso,
        });
        return decision;
      });
    },

    async diffRevisions(
      fromRevisionId: string,
      toRevisionId: string,
    ): Promise<readonly HarnessDiffEntry[]> {
      const [fromRev, toRev] = await Promise.all([
        store.getRevision(fromRevisionId),
        store.getRevision(toRevisionId),
      ]);

      if (fromRev === undefined || fromRev.agentId !== agentId) {
        throw new RsiNotFoundError(
          `Revision "${fromRevisionId}" not found for agent "${agentId}".`,
        );
      }

      if (toRev === undefined || toRev.agentId !== agentId) {
        throw new RsiNotFoundError(`Revision "${toRevisionId}" not found for agent "${agentId}".`);
      }

      return diffConfigs(fromRev.config, toRev.config);
    },

    async getRevisionMetrics(
      revisionId: string,
      since?: string,
      metricsOptions?: { readonly scopeKey?: string | undefined },
    ): Promise<RsiRevisionMetrics> {
      const scopeKey = normalizeScopeKey(metricsOptions?.scopeKey);
      const runs = await store.listRuns({
        agentId,
        revisionId,
        scopeKey,
        since,
        limit: 1_000,
      });
      const signals =
        runs.length === 0
          ? []
          : await store.listSignals({
              agentId,
              revisionId,
              runIds: runs.map((run) => run.runId),
            });
      return computeRevisionMetrics(revisionId, runs, signals, negativeFeedbackThreshold);
    },

    async approve(
      revisionId: string,
      approveOptions?: { readonly directPromote?: boolean | undefined },
    ): Promise<RolloutState> {
      const initialLookup = await store.getRevision(revisionId);

      if (initialLookup === undefined || initialLookup.agentId !== agentId) {
        throw new RsiNotFoundError(`Revision "${revisionId}" not found.`);
      }

      const scopeKey = initialLookup.scopeKey;
      return transitions.withRolloutLock(scopeKey, async () => {
        const revision = await store.getRevision(revisionId);

        if (revision === undefined || revision.agentId !== agentId) {
          throw new RsiNotFoundError(`Revision "${revisionId}" not found.`);
        }

        if (revision.status !== "pending_approval") {
          throw new RsiStateError(
            `Only revisions in "pending_approval" can be approved (got "${revision.status}").`,
          );
        }

        const globalRollout = await getGlobalRollout();
        const existingRollout =
          scopeKey === undefined ? globalRollout : await store.getRollout(agentId, scopeKey);
        const currentChampionId = await transitions.resolveLiveChampionId(
          existingRollout,
          globalRollout,
        );

        if (existingRollout?.canaryId !== undefined) {
          throw new RsiStateError(
            `Cannot approve revision "${revisionId}" while canary "${existingRollout.canaryId}" is active.`,
          );
        }

        if (revision.parentId !== currentChampionId) {
          throw new RsiStateError(
            `Revision "${revisionId}" was evaluated against "${revision.parentId ?? "unknown"}", which is no longer the active champion "${currentChampionId}".`,
          );
        }

        const targetRollout =
          existingRollout ?? (await transitions.ensureScopeRolloutUnlocked(scopeKey));

        if (approveOptions?.directPromote === true || rolloutOptions?.canary === undefined) {
          return transitions.transitionPromoteToActive(targetRollout, revisionId);
        }

        return transitions.startCanaryRollout(targetRollout, revisionId);
      });
    },

    async reject(revisionId: string, reason = "Rejected by operator."): Promise<HarnessRevision> {
      const initialLookup = await store.getRevision(revisionId);

      if (initialLookup === undefined || initialLookup.agentId !== agentId) {
        throw new RsiNotFoundError(`Revision "${revisionId}" not found.`);
      }

      return transitions.withRolloutLock(initialLookup.scopeKey, async () => {
        const revision = await store.getRevision(revisionId);

        if (revision === undefined || revision.agentId !== agentId) {
          throw new RsiNotFoundError(`Revision "${revisionId}" not found.`);
        }

        if (revision.status !== "pending_approval" && revision.status !== "candidate") {
          throw new RsiStateError(
            `Cannot reject revision "${revisionId}" in status "${revision.status}".`,
          );
        }

        const iso = now().toISOString();
        await store.updateRevisionStatus(revisionId, "rejected", {
          rejectionReason: reason,
          updatedAt: iso,
        });
        return (await store.getRevision(revisionId))!;
      });
    },

    async promote(revisionId: string): Promise<RolloutState> {
      const initialLookup = await store.getRevision(revisionId);

      if (initialLookup === undefined || initialLookup.agentId !== agentId) {
        throw new RsiNotFoundError(`Revision "${revisionId}" not found.`);
      }

      const scopeKey = initialLookup.scopeKey;
      return transitions.withRolloutLock(scopeKey, async () => {
        const rollout = await transitions.ensureScopeRolloutUnlocked(scopeKey);
        return transitions.transitionPromoteToActive(rollout, revisionId);
      });
    },

    async rollback(rollbackOptions?: {
      readonly targetRevisionId?: string | undefined;
      readonly reason?: string | undefined;
      readonly scopeKey?: string | undefined;
    }): Promise<RolloutState> {
      const scopeKey = normalizeScopeKey(rollbackOptions?.scopeKey);
      return transitions.withRolloutLock(scopeKey, async () => {
        const rollout =
          scopeKey === undefined
            ? await getGlobalRolloutForRollback()
            : await store.getRollout(agentId, scopeKey);

        if (rollout === undefined) {
          throw new RsiStateError(`Scope "${scopeKey}" has no active scoped rollout to roll back.`);
        }

        return transitions.applyRollback({
          rollout,
          targetRevisionId: rollbackOptions?.targetRevisionId,
          reason: rollbackOptions?.reason,
        });
      });
    },

    async pause(pauseOptions?: { readonly scopeKey?: string | undefined }): Promise<RolloutState> {
      const scopeKey = normalizeScopeKey(pauseOptions?.scopeKey);
      return transitions.withRolloutLock(scopeKey, async () => {
        const rollout = await transitions.ensureScopeRolloutUnlocked(scopeKey);
        const next: RolloutState = {
          ...rollout,
          paused: true,
          updatedAt: now().toISOString(),
        };
        await store.putRollout(next);
        return next;
      });
    },

    async resume(resumeOptions?: {
      readonly scopeKey?: string | undefined;
    }): Promise<RolloutState> {
      const scopeKey = normalizeScopeKey(resumeOptions?.scopeKey);
      return transitions.withRolloutLock(scopeKey, async () => {
        const rollout = await transitions.ensureScopeRolloutUnlocked(scopeKey);
        const next: RolloutState = {
          ...rollout,
          paused: false,
          updatedAt: now().toISOString(),
        };
        await store.putRollout(next);
        return next;
      });
    },

    async clearScope(scopeKeyInput: string): Promise<void> {
      const scopeKey = requireScopeKey(scopeKeyInput);
      await transitions.withRolloutLock(scopeKey, async () => {
        const existing = await store.getRollout(agentId, scopeKey);

        if (existing === undefined) {
          return;
        }

        const iso = now().toISOString();
        const champion = await store.getRevision(existing.championId);

        if (champion !== undefined && champion.scopeKey === scopeKey) {
          await store.updateRevisionStatus(champion.id, "superseded", { updatedAt: iso });
        }

        if (existing.canaryId !== undefined) {
          const canary = await store.getRevision(existing.canaryId);

          if (canary !== undefined && canary.scopeKey === scopeKey) {
            await store.updateRevisionStatus(canary.id, "superseded", { updatedAt: iso });
          }
        }

        await store.deleteRollout(agentId, scopeKey);
      });
    },

    async close(): Promise<void> {
      if (store.close !== undefined) {
        await store.close();
      }
    },
  };
}
