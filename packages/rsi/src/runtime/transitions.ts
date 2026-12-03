import type { CompletionModel } from "@anvia/core/completion";
import { RsiLockError, RsiNotFoundError, RsiStateError } from "../errors.js";
import type {
  EvolvableAgentHarness,
  HarnessConfig,
  HarnessRevision,
  RolloutState,
  RsiBudgetOptions,
  RsiStore,
} from "../types.js";
import { buildScopedLockKey, normalizeScopeKey, resolveLayeredConfig } from "./scope.js";

const ROLLOUT_LOCK_TTL_MS = 30_000;
const BOOTSTRAP_RETRY_ATTEMPTS = 25;
const BOOTSTRAP_BASE_DELAY_MS = 20;
const BOOTSTRAP_MAX_DELAY_MS = 100;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Harness-free rollout locking and state-machine primitives shared by `createRsi()` and `createRsiAdmin()`. */
export type RsiRolloutMutations = {
  withRolloutLock<T>(scopeKey: string | undefined, fn: () => Promise<T>): Promise<T>;
  ensureScopeRolloutUnlocked(scopeKey: string | undefined): Promise<RolloutState>;
  resolveLiveChampionId(
    rollout: RolloutState | undefined,
    globalRollout: RolloutState,
  ): Promise<string>;
  transitionPromoteToActive(
    rollout: RolloutState,
    revisionId: string,
    optionsInternal?: { readonly allowEvaluating?: boolean | undefined },
  ): Promise<RolloutState>;
  startCanaryRollout(
    rollout: RolloutState,
    revisionId: string,
    optionsInternal?: { readonly allowEvaluating?: boolean | undefined },
  ): Promise<RolloutState>;
  applyRollback(input: {
    readonly rollout: RolloutState;
    readonly targetRevisionId?: string | undefined;
    readonly reason?: string | undefined;
  }): Promise<RolloutState>;
};

/** Creates harness-free rollout mutation primitives backed by `RsiStore`. */
export function createRolloutMutations(deps: {
  readonly agentId: string;
  readonly store: RsiStore;
  readonly canaryStages: readonly number[];
  readonly budgets?: RsiBudgetOptions | undefined;
  readonly getGlobalRollout: () => Promise<RolloutState>;
  readonly getGlobalRolloutUnlocked?: (() => Promise<RolloutState>) | undefined;
  readonly now: () => Date;
  readonly idGenerator: () => string;
}): RsiRolloutMutations {
  const { agentId, store, canaryStages, budgets, getGlobalRollout, now, idGenerator } = deps;
  const getGlobalUnlocked = deps.getGlobalRolloutUnlocked ?? getGlobalRollout;
  const localRolloutQueues = new Map<string, Promise<unknown>>();

  const withRolloutLock = async <T>(
    scopeKey: string | undefined,
    fn: () => Promise<T>,
  ): Promise<T> => {
    const normalizedScope = normalizeScopeKey(scopeKey);
    const lockKey = buildScopedLockKey("rollout", agentId, normalizedScope);
    const run = async (): Promise<T> => {
      const owner = `rsi-rollout:${idGenerator()}`;
      const attemptTime = now();
      const lease = await store.acquireLock(lockKey, owner, ROLLOUT_LOCK_TTL_MS, attemptTime);

      if (lease === undefined) {
        const existing = await store.getLock?.(lockKey, attemptTime);
        throw new RsiLockError(`Rollout lock "${lockKey}" is currently held by another process.`, {
          lockKey,
          holderId: existing?.owner,
          expiresAt: existing?.expiresAt,
        });
      }

      try {
        return await fn();
      } finally {
        await store.releaseLock(lockKey, owner).catch(() => undefined);
      }
    };

    const previous = localRolloutQueues.get(lockKey) ?? Promise.resolve();
    const next = previous.then(run, run);
    const tail = next.catch(() => undefined);
    localRolloutQueues.set(lockKey, tail);
    void tail.finally(() => {
      if (localRolloutQueues.get(lockKey) === tail) {
        localRolloutQueues.delete(lockKey);
      }
    });
    return next;
  };

  const resolveLiveChampionId = async (
    rollout: RolloutState | undefined,
    globalRollout: RolloutState,
  ): Promise<string> => {
    if (rollout === undefined) {
      return globalRollout.championId;
    }

    if (rollout.scopeKey === undefined) {
      return rollout.championId;
    }

    const storedChampion = await store.getRevision(rollout.championId);

    if (storedChampion === undefined || storedChampion.scopeKey === undefined) {
      return globalRollout.championId;
    }

    return storedChampion.id;
  };

  const ensureScopeRolloutUnlocked = async (
    scopeKey: string | undefined,
  ): Promise<RolloutState> => {
    const normalizedScope = normalizeScopeKey(scopeKey);

    if (normalizedScope === undefined) {
      return getGlobalUnlocked();
    }

    const existing = await store.getRollout(agentId, normalizedScope);
    const globalRollout = await getGlobalRollout();

    if (existing !== undefined) {
      const liveChampionId = await resolveLiveChampionId(existing, globalRollout);
      return liveChampionId === existing.championId
        ? existing
        : {
            ...existing,
            championId: liveChampionId,
          };
    }

    const timestamp = now().toISOString();
    const scopedRollout: RolloutState = {
      agentId,
      scopeKey: normalizedScope,
      championId: globalRollout.championId,
      canaryWeight: 0,
      stageIndex: 0,
      paused: false,
      updatedAt: timestamp,
    };
    await store.putRollout(scopedRollout);
    return scopedRollout;
  };

  const maybeUpdateScopedStatus = async (
    revisionId: string,
    rolloutScopeKey: string | undefined,
    status: HarnessRevision["status"],
    options: { readonly rejectionReason?: string | undefined; readonly updatedAt: string },
  ): Promise<void> => {
    const revision = await store.getRevision(revisionId);

    if (revision === undefined || revision.agentId !== agentId) {
      return;
    }

    if (revision.scopeKey !== rolloutScopeKey) {
      return;
    }

    await store.updateRevisionStatus(revisionId, status, options);
  };

  const transitionPromoteToActive = async (
    rollout: RolloutState,
    revisionId: string,
    optionsInternal?: { readonly allowEvaluating?: boolean | undefined },
  ): Promise<RolloutState> => {
    const target = await store.getRevision(revisionId);

    if (target === undefined || target.agentId !== agentId) {
      throw new RsiNotFoundError(`Revision "${revisionId}" not found for agent "${agentId}".`);
    }

    if (target.scopeKey !== rollout.scopeKey) {
      throw new RsiStateError(
        `Revision "${revisionId}" belongs to scope "${target.scopeKey ?? "global"}" and cannot be promoted in scope "${rollout.scopeKey ?? "global"}".`,
      );
    }

    const allowedStatuses = new Set<HarnessRevision["status"]>([
      "pending_approval",
      "canary",
      "superseded",
      "active",
    ]);

    if (optionsInternal?.allowEvaluating === true) {
      allowedStatuses.add("evaluating");
    }

    if (!allowedStatuses.has(target.status)) {
      throw new RsiStateError(
        `Cannot promote revision "${revisionId}" in status "${target.status}".`,
      );
    }

    const timestamp = now();
    const iso = timestamp.toISOString();

    if (rollout.championId !== revisionId) {
      await maybeUpdateScopedStatus(rollout.championId, rollout.scopeKey, "superseded", {
        updatedAt: iso,
      });
    }

    if (rollout.canaryId !== undefined && rollout.canaryId !== revisionId) {
      await maybeUpdateScopedStatus(rollout.canaryId, rollout.scopeKey, "superseded", {
        updatedAt: iso,
      });
    }

    await store.updateRevisionStatus(revisionId, "active", { updatedAt: iso });

    const cooldownMs = budgets?.cooldownAfterPromotionMs;
    const cooldownUntil =
      cooldownMs !== undefined && cooldownMs > 0
        ? new Date(timestamp.getTime() + cooldownMs).toISOString()
        : undefined;

    const nextRollout: RolloutState = {
      agentId,
      scopeKey: rollout.scopeKey,
      championId: revisionId,
      canaryId: undefined,
      canaryWeight: 0,
      stageIndex: 0,
      stageStartedAt: undefined,
      paused: rollout.paused,
      cooldownUntil,
      updatedAt: iso,
    };
    await store.putRollout(nextRollout);
    return nextRollout;
  };

  const startCanaryRollout = async (
    rollout: RolloutState,
    revisionId: string,
    optionsInternal?: { readonly allowEvaluating?: boolean | undefined },
  ): Promise<RolloutState> => {
    const target = await store.getRevision(revisionId);

    if (target === undefined || target.agentId !== agentId) {
      throw new RsiNotFoundError(`Revision "${revisionId}" not found for agent "${agentId}".`);
    }

    if (target.scopeKey !== rollout.scopeKey) {
      throw new RsiStateError(
        `Revision "${revisionId}" belongs to scope "${target.scopeKey ?? "global"}" and cannot start canary in scope "${rollout.scopeKey ?? "global"}".`,
      );
    }

    const allowedStatuses = new Set<HarnessRevision["status"]>(["pending_approval", "canary"]);

    if (optionsInternal?.allowEvaluating === true) {
      allowedStatuses.add("evaluating");
    }

    if (!allowedStatuses.has(target.status)) {
      throw new RsiStateError(
        `Cannot start canary for revision "${revisionId}" in status "${target.status}".`,
      );
    }

    const firstWeight = canaryStages[0] ?? 0.1;

    if (firstWeight >= 1) {
      return transitionPromoteToActive(rollout, revisionId, optionsInternal);
    }

    const iso = now().toISOString();

    const championId =
      rollout.scopeKey !== undefined
        ? await resolveLiveChampionId(rollout, await getGlobalRollout())
        : rollout.championId;

    if (rollout.canaryId !== undefined && rollout.canaryId !== revisionId) {
      await maybeUpdateScopedStatus(rollout.canaryId, rollout.scopeKey, "superseded", {
        updatedAt: iso,
      });
    }

    await store.updateRevisionStatus(revisionId, "canary", { updatedAt: iso });
    const nextRollout: RolloutState = {
      agentId,
      scopeKey: rollout.scopeKey,
      championId,
      canaryId: revisionId,
      canaryWeight: firstWeight,
      stageIndex: 0,
      stageStartedAt: iso,
      paused: rollout.paused,
      cooldownUntil: rollout.cooldownUntil,
      updatedAt: iso,
    };
    await store.putRollout(nextRollout);
    return nextRollout;
  };

  const applyRollback = async (input: {
    readonly rollout: RolloutState;
    readonly targetRevisionId?: string | undefined;
    readonly reason?: string | undefined;
  }): Promise<RolloutState> => {
    const timestamp = now();
    const iso = timestamp.toISOString();
    const cooldownMs = budgets?.cooldownAfterRollbackMs;
    const cooldownUntil =
      cooldownMs !== undefined && cooldownMs > 0
        ? new Date(timestamp.getTime() + cooldownMs).toISOString()
        : undefined;

    if (input.rollout.canaryId !== undefined && input.targetRevisionId === undefined) {
      const championId =
        input.rollout.scopeKey !== undefined
          ? await resolveLiveChampionId(input.rollout, await getGlobalRollout())
          : input.rollout.championId;
      await maybeUpdateScopedStatus(input.rollout.canaryId, input.rollout.scopeKey, "rolled_back", {
        rejectionReason: input.reason ?? "Canary rolled back.",
        updatedAt: iso,
      });
      const nextRollout: RolloutState = {
        agentId,
        scopeKey: input.rollout.scopeKey,
        championId,
        canaryId: undefined,
        canaryWeight: 0,
        stageIndex: 0,
        stageStartedAt: undefined,
        paused: input.rollout.paused,
        cooldownUntil,
        updatedAt: iso,
      };
      await store.putRollout(nextRollout);
      return nextRollout;
    }

    const champion = await store.getRevision(input.rollout.championId);

    if (champion === undefined || champion.agentId !== agentId) {
      throw new RsiNotFoundError(`Active champion "${input.rollout.championId}" not found.`);
    }

    if (input.rollout.scopeKey !== undefined && champion.scopeKey !== input.rollout.scopeKey) {
      const liveGlobalChampionId = (await getGlobalRollout()).championId;
      throw new RsiStateError(
        `Scope "${input.rollout.scopeKey}" is currently inheriting global champion "${liveGlobalChampionId}" and has no scoped champion to roll back.`,
      );
    }

    const targetId = input.targetRevisionId ?? champion.parentId;

    if (targetId === undefined) {
      throw new RsiStateError(`Champion "${champion.id}" has no parent revision to roll back to.`);
    }

    if (targetId === champion.id) {
      throw new RsiStateError(`Cannot roll back champion "${champion.id}" to itself.`);
    }

    const target = await store.getRevision(targetId);

    if (target === undefined || target.agentId !== agentId) {
      throw new RsiNotFoundError(`Rollback target revision "${targetId}" not found.`);
    }

    if (input.rollout.scopeKey === undefined && target.scopeKey !== undefined) {
      throw new RsiStateError(
        `Cannot roll back global rollout to scoped revision "${target.id}" (scope "${target.scopeKey}").`,
      );
    }

    if (
      input.rollout.scopeKey !== undefined &&
      target.scopeKey !== undefined &&
      target.scopeKey !== input.rollout.scopeKey
    ) {
      throw new RsiStateError(
        `Cannot roll back scope "${input.rollout.scopeKey}" to revision "${target.id}" from scope "${target.scopeKey}".`,
      );
    }

    let resolvedTarget = target;

    if (
      input.rollout.scopeKey !== undefined &&
      input.targetRevisionId === undefined &&
      target.scopeKey === undefined
    ) {
      const liveGlobalRollout = await getGlobalRollout();
      const liveGlobalChampion = await store.getRevision(liveGlobalRollout.championId);

      if (liveGlobalChampion !== undefined && liveGlobalChampion.agentId === agentId) {
        resolvedTarget = liveGlobalChampion;
      }
    }

    if (
      resolvedTarget.status === "rejected" ||
      resolvedTarget.status === "candidate" ||
      resolvedTarget.status === "evaluating" ||
      (input.targetRevisionId === undefined && resolvedTarget.status === "rolled_back")
    ) {
      throw new RsiStateError(
        `Cannot roll back to revision "${resolvedTarget.id}" in status "${resolvedTarget.status}".`,
      );
    }

    await maybeUpdateScopedStatus(champion.id, input.rollout.scopeKey, "rolled_back", {
      rejectionReason: input.reason ?? "Champion rolled back.",
      updatedAt: iso,
    });

    if (input.rollout.canaryId !== undefined) {
      await maybeUpdateScopedStatus(input.rollout.canaryId, input.rollout.scopeKey, "rolled_back", {
        rejectionReason: input.reason ?? "Canary aborted during champion rollback.",
        updatedAt: iso,
      });
    }

    if (resolvedTarget.scopeKey === input.rollout.scopeKey) {
      await store.updateRevisionStatus(resolvedTarget.id, "active", { updatedAt: iso });
    }

    const nextRollout: RolloutState = {
      agentId,
      scopeKey: input.rollout.scopeKey,
      championId: resolvedTarget.id,
      canaryId: undefined,
      canaryWeight: 0,
      stageIndex: 0,
      stageStartedAt: undefined,
      paused: input.rollout.paused,
      cooldownUntil,
      updatedAt: iso,
    };
    await store.putRollout(nextRollout);
    return nextRollout;
  };

  return {
    withRolloutLock,
    ensureScopeRolloutUnlocked,
    resolveLiveChampionId,
    transitionPromoteToActive,
    startCanaryRollout,
    applyRollback,
  };
}

/** Shared rollout transition and revision resolution controller for one `RsiRuntime`. */
export type RsiRolloutController<
  Output,
  Models extends Readonly<Record<string, CompletionModel>>,
  ContextDocument,
  RetrievalKey extends string,
> = RsiRolloutMutations & {
  ensureGlobalBootstrapped(): Promise<RolloutState>;
  ensureGlobalBootstrappedUnlocked(): Promise<RolloutState>;
  loadSingleCompatibleRevision(revisionId: string): Promise<HarnessRevision>;
  resolveEffectiveRevision(
    revisionId: string,
    globalChampionConfig?: HarnessConfig,
  ): Promise<{ readonly revision: HarnessRevision; readonly effectiveConfig: HarnessConfig }>;
  readonly harness: EvolvableAgentHarness<Output, Models, ContextDocument, RetrievalKey>;
};

/** Creates the rollout state-machine and locking controller used by `createRsi()`. */
export function createRolloutController<
  Output,
  Models extends Readonly<Record<string, CompletionModel>>,
  ContextDocument,
  RetrievalKey extends string,
>(deps: {
  readonly harness: EvolvableAgentHarness<Output, Models, ContextDocument, RetrievalKey>;
  readonly store: RsiStore;
  readonly canaryStages: readonly number[];
  readonly budgets?: RsiBudgetOptions | undefined;
  readonly now: () => Date;
  readonly idGenerator: () => string;
}): RsiRolloutController<Output, Models, ContextDocument, RetrievalKey> {
  const { harness, store, canaryStages, budgets, now, idGenerator } = deps;
  let globalBootstrapPromise: Promise<RolloutState> | undefined;

  const ensureGlobalBootstrappedUnlocked = async (): Promise<RolloutState> => {
    const existing = await store.getRollout(harness.id);

    if (existing !== undefined) {
      return existing;
    }

    const timestamp = now().toISOString();
    const initialRevision: HarnessRevision = {
      id: `rev_${idGenerator()}`,
      agentId: harness.id,
      skeletonHash: harness.skeletonHash,
      config: harness.initialConfig,
      rationale: "Initial code-defined harness baseline.",
      evidenceRunIds: [],
      status: "active",
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const initialRollout: RolloutState = {
      agentId: harness.id,
      championId: initialRevision.id,
      canaryWeight: 0,
      stageIndex: 0,
      paused: false,
      updatedAt: timestamp,
    };

    await store.putRevision(initialRevision);
    await store.putRollout(initialRollout);
    return initialRollout;
  };

  let mutations!: RsiRolloutMutations;

  const bootstrapGlobalWithRetry = async (): Promise<RolloutState> => {
    let lastError: unknown;

    for (let attempt = 0; attempt < BOOTSTRAP_RETRY_ATTEMPTS; attempt += 1) {
      const existing = await store.getRollout(harness.id);

      if (existing !== undefined) {
        return existing;
      }

      try {
        return await mutations.withRolloutLock(undefined, () => ensureGlobalBootstrappedUnlocked());
      } catch (error) {
        if (!(error instanceof RsiLockError)) {
          throw error;
        }

        lastError = error;
        const raced = await store.getRollout(harness.id);

        if (raced !== undefined) {
          return raced;
        }

        await sleep(Math.min(BOOTSTRAP_MAX_DELAY_MS, BOOTSTRAP_BASE_DELAY_MS * (attempt + 1)));
      }
    }

    const finalRollout = await store.getRollout(harness.id);

    if (finalRollout !== undefined) {
      return finalRollout;
    }

    throw lastError instanceof Error
      ? lastError
      : new RsiLockError(`Failed to bootstrap rollout for agent "${harness.id}".`);
  };

  const ensureGlobalBootstrapped = async (): Promise<RolloutState> => {
    const existing = await store.getRollout(harness.id);

    if (existing !== undefined) {
      return existing;
    }

    if (globalBootstrapPromise === undefined) {
      globalBootstrapPromise = bootstrapGlobalWithRetry().finally(() => {
        globalBootstrapPromise = undefined;
      });
    }

    return globalBootstrapPromise;
  };

  mutations = createRolloutMutations({
    agentId: harness.id,
    store,
    canaryStages,
    budgets,
    getGlobalRollout: ensureGlobalBootstrapped,
    getGlobalRolloutUnlocked: ensureGlobalBootstrappedUnlocked,
    now,
    idGenerator,
  });

  const loadSingleCompatibleRevision = async (revisionId: string): Promise<HarnessRevision> => {
    const revision = await store.getRevision(revisionId);

    if (revision === undefined || revision.agentId !== harness.id) {
      throw new RsiNotFoundError(`Revision "${revisionId}" not found for agent "${harness.id}".`);
    }

    if (revision.skeletonHash === harness.skeletonHash) {
      return revision;
    }

    try {
      const validated = harness.validateConfig(revision.config);
      return {
        ...revision,
        config: validated,
      };
    } catch {
      return {
        ...revision,
        config: harness.initialConfig,
      };
    }
  };

  const resolveEffectiveRevision = async (
    revisionId: string,
    globalChampionConfig?: HarnessConfig,
  ): Promise<{ readonly revision: HarnessRevision; readonly effectiveConfig: HarnessConfig }> => {
    const revision = await loadSingleCompatibleRevision(revisionId);
    let resolvedGlobalConfig = globalChampionConfig;

    if (revision.scopeKey !== undefined && resolvedGlobalConfig === undefined) {
      const globalRollout = await ensureGlobalBootstrapped();
      const globalChampion = await loadSingleCompatibleRevision(globalRollout.championId);
      resolvedGlobalConfig = globalChampion.config;
    }

    const effectiveConfig = resolveLayeredConfig({
      harness,
      revision,
      globalChampionConfig: resolvedGlobalConfig,
    });
    return { revision, effectiveConfig };
  };

  return {
    harness,
    ...mutations,
    ensureGlobalBootstrapped,
    ensureGlobalBootstrappedUnlocked,
    loadSingleCompatibleRevision,
    resolveEffectiveRevision,
  };
}
