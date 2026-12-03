import { randomUUID } from "node:crypto";
import { createRedactor } from "@anvia/core/redaction";
import { RsiBoundsError, RsiStateError } from "../errors.js";
import type {
  CreateRsiAdminOptions,
  ListRunsOptions,
  RolloutState,
  RsiAdmin,
  RsiCycleRecord,
  RsiEvalReceipt,
  RsiRunRecord,
} from "../types.js";
import {
  DEFAULT_NEGATIVE_FEEDBACK_THRESHOLD,
  assertValidCanaryStages,
  createControlPlaneOperations,
} from "./control-plane.js";
import { DEFAULT_MAX_RUNS_PER_CYCLE, DEFAULT_MIN_FAILED_RUNS } from "./evolve.js";
import { normalizeScopeKey } from "./scope.js";
import { createRolloutMutations } from "./transitions.js";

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

  assertValidCanaryStages(options.rollout?.canary?.stages);

  const { store } = options;
  const now = options.now ?? (() => new Date());
  const idGenerator = options.idGenerator ?? (() => randomUUID());
  const redactor = options.redactor === false ? undefined : (options.redactor ?? createRedactor());
  const canaryStages = options.rollout?.canary?.stages ?? [0.1, 0.5, 1.0];
  const minFailedRuns = options.minFailedRunsToTrigger ?? DEFAULT_MIN_FAILED_RUNS;
  const maxRunsPerCycle = options.maxRunsPerCycle ?? DEFAULT_MAX_RUNS_PER_CYCLE;
  const negativeFeedbackThreshold =
    options.negativeFeedbackThreshold ?? DEFAULT_NEGATIVE_FEEDBACK_THRESHOLD;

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

  const controlPlane = createControlPlaneOperations({
    agentId,
    store,
    transitions,
    rollout: options.rollout,
    minFailedRuns,
    maxRunsPerCycle,
    negativeFeedbackThreshold,
    redactor,
    getGlobalRollout: requireGlobalRollout,
    getGlobalRolloutForList: () => store.getRollout(agentId),
    getGlobalRolloutForCheck: () => store.getRollout(agentId),
    getGlobalRolloutForRollback: requireGlobalRollout,
    now,
    idGenerator,
  });

  return {
    agentId,
    store,
    ...controlPlane,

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
  };
}
