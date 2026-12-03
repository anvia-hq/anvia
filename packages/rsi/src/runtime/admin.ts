import { randomUUID } from "node:crypto";
import { createRedactor } from "@anvia/core/redaction";
import { RsiBoundsError, RsiNotFoundError, RsiStateError } from "../errors.js";
import { diffHarnessConfigs } from "../harness/schema.js";
import { decideCanaryTransition } from "../rollout/controller.js";
import type {
  CreateRsiAdminOptions,
  HarnessDiffEntry,
  HarnessRevision,
  ListRunsOptions,
  ListScopeFilter,
  RolloutCheckResult,
  RolloutState,
  RsiAdmin,
  RsiCycleRecord,
  RsiEvalReceipt,
  RsiFeedbackInput,
  RsiLockLease,
  RsiRevisionMetrics,
  RsiRunRecord,
  RsiSignalRecord,
} from "../types.js";
import {
  DEFAULT_MAX_RUNS_PER_CYCLE,
  DEFAULT_MIN_FAILED_RUNS,
  reconcileScopeStaleEvaluations,
  selectEvolutionEvidence,
} from "./evolve.js";
import { computeRevisionMetrics } from "./routing.js";
import { buildScopedLockKey, normalizeScopeKey, requireScopeKey } from "./scope.js";
import { createRolloutMutations } from "./transitions.js";

const DEFAULT_ADMIN_NEGATIVE_FEEDBACK_THRESHOLD = 0.5;

function assertValidAdminCanaryStages(stages: readonly number[] | undefined): void {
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

/**
 * Creates a lightweight RSI control-plane handle backed solely by an `RsiStore` and `agentId`.
 * Intended for web/API servers, admin UIs, and scheduled operational jobs that need to inspect
 * revisions, read rollouts, check evolution readiness, record feedback, reconcile orphaned
 * evaluations, or manage rollouts without constructing a `CompletionModel` or agent harness.
 */
export function createRsiAdmin(options: CreateRsiAdminOptions): RsiAdmin {
  const agentId = options.agentId.trim();

  if (agentId.length === 0 || agentId.includes("\u0000")) {
    throw new RsiBoundsError("agentId must be a non-empty string without NUL bytes.", [
      "agentId must not be blank or contain NUL bytes.",
    ]);
  }

  assertValidAdminCanaryStages(options.rollout?.canary?.stages);

  const { store } = options;
  const now = options.now ?? (() => new Date());
  const idGenerator = options.idGenerator ?? (() => randomUUID());
  const redactor = options.redactor === false ? undefined : (options.redactor ?? createRedactor());
  const canaryStages = options.rollout?.canary?.stages ?? [0.1, 0.5, 1.0];
  const minFailedRuns = options.minFailedRunsToTrigger ?? DEFAULT_MIN_FAILED_RUNS;
  const maxRunsPerCycle = options.maxRunsPerCycle ?? DEFAULT_MAX_RUNS_PER_CYCLE;
  const negativeFeedbackThreshold =
    options.negativeFeedbackThreshold ?? DEFAULT_ADMIN_NEGATIVE_FEEDBACK_THRESHOLD;

  const requireGlobalRollout = async (): Promise<RolloutState> => {
    const rollout = await store.getRollout(agentId);

    if (rollout === undefined) {
      throw new RsiStateError(
        `Agent "${agentId}" has not been bootstrapped yet. Bootstrap or run the agent before mutating rollouts.`,
      );
    }

    return rollout;
  };

  const transitions = createRolloutMutations({
    agentId,
    store,
    canaryStages,
    budgets: options.budgets,
    getGlobalRollout: requireGlobalRollout,
    now,
    idGenerator,
  });

  return {
    agentId,
    store,

    listRevisions(limit?: number, filter?: ListScopeFilter): Promise<readonly HarnessRevision[]> {
      return store.listRevisions(agentId, limit, filter);
    },

    async getRevision(revisionId: string): Promise<HarnessRevision | undefined> {
      const rev = await store.getRevision(revisionId);
      return rev !== undefined && rev.agentId === agentId ? rev : undefined;
    },

    async getLatestEvalReceipt(revisionId: string): Promise<RsiEvalReceipt | undefined> {
      const rev = await store.getRevision(revisionId);

      if (rev === undefined || rev.agentId !== agentId) {
        return undefined;
      }

      return store.getLatestEvalReceipt(revisionId);
    },

    listEvalReceipts(limit?: number): Promise<readonly RsiEvalReceipt[]> {
      return store.listEvalReceipts(agentId, limit);
    },

    listCycles(listOptions): Promise<readonly RsiCycleRecord[]> {
      return store.listCycles(agentId, listOptions);
    },

    listRuns(listOptions?: Omit<ListRunsOptions, "agentId">): Promise<readonly RsiRunRecord[]> {
      return store.listRuns({
        ...listOptions,
        agentId,
      });
    },

    async getRun(runId: string): Promise<RsiRunRecord | undefined> {
      const run = await store.getRun(runId);
      return run !== undefined && run.agentId === agentId ? run : undefined;
    },

    async getRollout(rolloutOptions?: {
      readonly scopeKey?: string | undefined;
    }): Promise<RolloutState | undefined> {
      const scopeKey = normalizeScopeKey(rolloutOptions?.scopeKey);
      const globalRollout = await store.getRollout(agentId);

      if (globalRollout === undefined) {
        return undefined;
      }

      if (scopeKey === undefined) {
        return globalRollout;
      }

      const scoped = await store.getRollout(agentId, scopeKey);

      if (scoped !== undefined) {
        const liveChampionId = await transitions.resolveLiveChampionId(scoped, globalRollout);
        return liveChampionId === scoped.championId
          ? scoped
          : {
              ...scoped,
              championId: liveChampionId,
            };
      }

      return {
        ...globalRollout,
        scopeKey,
      };
    },

    async listRollouts(): Promise<readonly RolloutState[]> {
      const globalRollout = await store.getRollout(agentId);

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

    async getEvolveReadiness(readinessOptions?: { readonly scopeKey?: string | undefined }) {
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
      const baselineRevision = await store.getRevision(baselineRevisionId);

      if (baselineRevision === undefined || baselineRevision.agentId !== agentId) {
        throw new RsiNotFoundError(
          `Revision "${baselineRevisionId}" not found for agent "${agentId}".`,
        );
      }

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

    async getEvolutionLock(lockOptions?: {
      readonly scopeKey?: string | undefined;
    }): Promise<RsiLockLease | undefined> {
      const scopeKey = normalizeScopeKey(lockOptions?.scopeKey);
      const lockKey = buildScopedLockKey("evolve", agentId, scopeKey);
      return store.getLock?.(lockKey, now());
    },

    reconcileStaleEvaluations(reconcileOptions) {
      return reconcileScopeStaleEvaluations({
        store,
        agentId,
        options: reconcileOptions,
        now,
        idGenerator,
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

      return diffHarnessConfigs(fromRev.config, toRev.config);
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

    async checkRollouts(checkOptions?: {
      readonly scopeKey?: string | undefined;
    }): Promise<RolloutCheckResult> {
      const scopeKey = normalizeScopeKey(checkOptions?.scopeKey);
      return transitions.withRolloutLock(scopeKey, async () => {
        const currentTime = now();
        const globalRollout = await store.getRollout(agentId);

        if (globalRollout === undefined) {
          return { action: "noop", reason: "Agent has not been bootstrapped yet." };
        }

        const rollout =
          scopeKey === undefined ? globalRollout : await store.getRollout(agentId, scopeKey);

        if (rollout === undefined || rollout.canaryId === undefined) {
          return { action: "noop", reason: "No active canary rollout." };
        }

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
          canary: options.rollout?.canary,
          rollbackOn: options.rollout?.rollbackOn,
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

        const globalRollout = await requireGlobalRollout();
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

        if (approveOptions?.directPromote === true || options.rollout?.canary === undefined) {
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
            ? await requireGlobalRollout()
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
