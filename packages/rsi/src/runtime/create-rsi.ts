import { randomUUID } from "node:crypto";
import type { Agent, AgentRunOptions } from "@anvia/core/agent";
import type { CompletionModel, CompletionModelControlsOf } from "@anvia/core/completion";
import type { EvalMetric, EvalSuiteResult } from "@anvia/core/evals";
import { createRedactor } from "@anvia/core/redaction";
import { proposeHarnessPatch, triageFailingRuns } from "../engine/coach.js";
import { RsiBoundsError, RsiLockError, RsiNotFoundError, RsiStateError } from "../errors.js";
import { evaluateCandidateRevision } from "../gate/evaluator.js";
import { decideCanaryTransition } from "../rollout/controller.js";
import { createInMemoryRsiStore } from "../store/memory.js";
import type {
  CreateRsiOptions,
  HarnessDiffEntry,
  HarnessRevision,
  RolloutCheckResult,
  RolloutState,
  RsiCycleRecord,
  RsiFeedbackInput,
  RsiGenerateOutcome,
  RsiRevisionMetrics,
  RsiRunOptions,
  RsiRunRole,
  RsiRuntime,
  RsiSignalRecord,
  RsiStore,
  RsiStreamResult,
} from "../types.js";
import { createRsiObserver } from "./observer.js";
import { computeRevisionMetrics, selectRolloutTarget } from "./routing.js";

const DEFAULT_MIN_FAILED_RUNS = 5;
const DEFAULT_MAX_RUNS_PER_CYCLE = 50;
const DEFAULT_MAX_REJECTED_HISTORY = 10;
const DEFAULT_NEGATIVE_FEEDBACK_THRESHOLD = 0.5;
const DEFAULT_LOCK_TTL_MS = 5 * 60_000;
const ROLLOUT_LOCK_TTL_MS = 30_000;
const BOOTSTRAP_RETRY_ATTEMPTS = 25;
const BOOTSTRAP_BASE_DELAY_MS = 20;
const BOOTSTRAP_MAX_DELAY_MS = 100;
const DAY_MS = 24 * 60 * 60_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function extractSessionId<Output, M extends CompletionModel>(
  options: RsiRunOptions<Output, M>,
): string | undefined {
  if (options.sessionId !== undefined) {
    return options.sessionId;
  }

  if ("session" in options && options.session !== undefined) {
    const scope = options.session;

    if (typeof scope === "string") {
      return scope;
    }

    if (typeof scope === "object" && scope !== null && "sessionId" in scope) {
      return typeof scope.sessionId === "string" ? scope.sessionId : undefined;
    }
  }

  return options.trace?.sessionId;
}

function extractAgentRunOptions<Output, M extends CompletionModel>(
  options: RsiRunOptions<Output, M>,
  revisionId: string,
): AgentRunOptions<Output, unknown, CompletionModelControlsOf<M>> {
  const { sessionId, scopeKey: _scopeKey, revisionId: _revisionId, ...rest } = options;
  const resolvedSessionId = sessionId ?? rest.trace?.sessionId;
  const trace = {
    ...rest.trace,
    sessionId: resolvedSessionId,
    version: revisionId,
  };
  return {
    ...rest,
    trace,
  } as AgentRunOptions<Output, unknown, CompletionModelControlsOf<M>>;
}

function assertValidCanaryStages(stages: readonly number[] | undefined): void {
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
 * Creates a production RSI runtime and control handle backed by an `RsiStore`,
 * connecting live agent execution, signal capture, offline Coach + eval gating,
 * and progressive rollout with circuit-breaker rollback.
 */
export function createRsi<
  Output = string,
  Models extends Readonly<Record<string, CompletionModel>> = Readonly<
    Record<string, CompletionModel>
  >,
  ContextDocument = unknown,
  RetrievalKey extends string = string,
  EvalInput = string,
  EvalActual = unknown,
  EvalExpected = unknown,
  EvalMetrics extends readonly EvalMetric<EvalInput, EvalActual, unknown, EvalExpected, string>[] =
    readonly EvalMetric<EvalInput, EvalActual, unknown, EvalExpected, string>[],
>(
  options: CreateRsiOptions<
    Output,
    Models,
    ContextDocument,
    RetrievalKey,
    EvalInput,
    EvalActual,
    EvalExpected,
    EvalMetrics
  >,
): RsiRuntime<Output, Models, ContextDocument> {
  assertValidCanaryStages(options.rollout?.canary?.stages);

  const { harness, coach, evals } = options;
  const store: RsiStore = options.store ?? createInMemoryRsiStore();
  const now = options.now ?? (() => new Date());
  const idGenerator = options.idGenerator ?? (() => randomUUID());
  const redactor = coach.redactor === false ? undefined : (coach.redactor ?? createRedactor());
  const rolloutMode = options.rollout?.mode ?? "manual";
  const canaryStages = options.rollout?.canary?.stages ?? [0.1, 0.5, 1.0];
  const negativeFeedbackThreshold =
    coach.negativeFeedbackThreshold ?? DEFAULT_NEGATIVE_FEEDBACK_THRESHOLD;
  const baselineCache = new Map<
    string,
    {
      readonly result: EvalSuiteResult<EvalInput, EvalActual, EvalExpected>;
      readonly observedTokens: number;
    }
  >();

  let localRolloutQueue: Promise<unknown> = Promise.resolve();
  let bootstrapPromise: Promise<RolloutState> | undefined;

  const withRolloutLock = async <T>(fn: () => Promise<T>): Promise<T> => {
    const run = async (): Promise<T> => {
      const lockKey = `rollout:${harness.id}`;
      const owner = `rsi-rollout:${idGenerator()}`;
      const lease = await store.acquireLock(lockKey, owner, ROLLOUT_LOCK_TTL_MS, now());

      if (lease === undefined) {
        throw new RsiLockError(`Rollout lock "${lockKey}" is currently held by another process.`);
      }

      try {
        return await fn();
      } finally {
        await store.releaseLock(lockKey, owner);
      }
    };

    const next = localRolloutQueue.then(run, run);
    localRolloutQueue = next.catch(() => undefined);
    return next;
  };

  const ensureBootstrappedUnlocked = async (): Promise<RolloutState> => {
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

  const bootstrapWithRetry = async (): Promise<RolloutState> => {
    let lastError: unknown;

    for (let attempt = 0; attempt < BOOTSTRAP_RETRY_ATTEMPTS; attempt += 1) {
      const existing = await store.getRollout(harness.id);

      if (existing !== undefined) {
        return existing;
      }

      try {
        return await withRolloutLock(() => ensureBootstrappedUnlocked());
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

  const ensureBootstrapped = async (): Promise<RolloutState> => {
    const existing = await store.getRollout(harness.id);

    if (existing !== undefined) {
      return existing;
    }

    if (bootstrapPromise === undefined) {
      bootstrapPromise = bootstrapWithRetry().finally(() => {
        bootstrapPromise = undefined;
      });
    }

    return bootstrapPromise;
  };

  const loadCompatibleRevision = async (revisionId: string): Promise<HarnessRevision> => {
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

  const resolveRevision = async (routing?: {
    readonly sessionId?: string | undefined;
    readonly scopeKey?: string | undefined;
    readonly revisionId?: string | undefined;
  }): Promise<{ readonly revision: HarnessRevision; readonly role: RsiRunRole }> => {
    const rollout = await ensureBootstrapped();

    if (routing?.revisionId !== undefined) {
      const explicit = await loadCompatibleRevision(routing.revisionId);
      const role: RsiRunRole = explicit.id === rollout.canaryId ? "canary" : "champion";
      return { revision: explicit, role };
    }

    const routingKey = routing?.sessionId ?? routing?.scopeKey ?? idGenerator();
    const selected = selectRolloutTarget(rollout, routingKey);
    const revision = await loadCompatibleRevision(selected.revisionId);
    return { revision, role: selected.role };
  };

  const buildObservedAgent = (input: {
    readonly revision: HarnessRevision;
    readonly role: RsiRunRole;
    readonly runIdOverride?: string | undefined;
    readonly sessionId?: string | undefined;
    readonly scopeKey?: string | undefined;
  }): Agent<Output, Models[keyof Models], ContextDocument> => {
    const modelKey = input.revision.config.model ?? harness.initialConfig.model ?? "default";
    const observer = createRsiObserver({
      agentId: harness.id,
      revisionId: input.revision.id,
      modelKey,
      role: input.role,
      runIdOverride: input.runIdOverride,
      sessionId: input.sessionId,
      scopeKey: input.scopeKey,
      store,
      redactor,
      estimateCost: coach.estimateCost,
      now,
      idGenerator,
    });

    return harness.buildAgent(input.revision.config, {
      observability: {
        observers: { rsi: observer },
      },
    });
  };

  const transitionPromoteToActive = async (
    rollout: RolloutState,
    revisionId: string,
    optionsInternal?: { readonly allowEvaluating?: boolean | undefined },
  ): Promise<RolloutState> => {
    const target = await store.getRevision(revisionId);

    if (target === undefined || target.agentId !== harness.id) {
      throw new RsiNotFoundError(`Revision "${revisionId}" not found for agent "${harness.id}".`);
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
      await store.updateRevisionStatus(rollout.championId, "superseded", { updatedAt: iso });
    }

    if (rollout.canaryId !== undefined && rollout.canaryId !== revisionId) {
      await store.updateRevisionStatus(rollout.canaryId, "superseded", { updatedAt: iso });
    }

    await store.updateRevisionStatus(revisionId, "active", { updatedAt: iso });

    const cooldownMs = options.budgets?.cooldownAfterPromotionMs;
    const cooldownUntil =
      cooldownMs !== undefined && cooldownMs > 0
        ? new Date(timestamp.getTime() + cooldownMs).toISOString()
        : undefined;

    const nextRollout: RolloutState = {
      agentId: harness.id,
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
    const firstWeight = canaryStages[0] ?? 0.1;

    if (firstWeight >= 1) {
      return transitionPromoteToActive(rollout, revisionId, optionsInternal);
    }

    const iso = now().toISOString();

    if (rollout.canaryId !== undefined && rollout.canaryId !== revisionId) {
      await store.updateRevisionStatus(rollout.canaryId, "superseded", { updatedAt: iso });
    }

    await store.updateRevisionStatus(revisionId, "canary", { updatedAt: iso });
    const nextRollout: RolloutState = {
      agentId: harness.id,
      championId: rollout.championId,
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
    const cooldownMs = options.budgets?.cooldownAfterRollbackMs;
    const cooldownUntil =
      cooldownMs !== undefined && cooldownMs > 0
        ? new Date(timestamp.getTime() + cooldownMs).toISOString()
        : undefined;

    if (input.rollout.canaryId !== undefined && input.targetRevisionId === undefined) {
      await store.updateRevisionStatus(input.rollout.canaryId, "rolled_back", {
        rejectionReason: input.reason ?? "Canary rolled back.",
        updatedAt: iso,
      });
      const nextRollout: RolloutState = {
        agentId: harness.id,
        championId: input.rollout.championId,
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

    if (champion === undefined || champion.agentId !== harness.id) {
      throw new RsiNotFoundError(`Active champion "${input.rollout.championId}" not found.`);
    }

    const targetId = input.targetRevisionId ?? champion.parentId;

    if (targetId === undefined) {
      throw new RsiStateError(`Champion "${champion.id}" has no parent revision to roll back to.`);
    }

    if (targetId === champion.id) {
      throw new RsiStateError(`Cannot roll back champion "${champion.id}" to itself.`);
    }

    const target = await store.getRevision(targetId);

    if (target === undefined || target.agentId !== harness.id) {
      throw new RsiNotFoundError(`Rollback target revision "${targetId}" not found.`);
    }

    if (
      target.status === "rejected" ||
      target.status === "candidate" ||
      target.status === "evaluating"
    ) {
      throw new RsiStateError(
        `Cannot roll back to revision "${target.id}" in status "${target.status}".`,
      );
    }

    await store.updateRevisionStatus(champion.id, "rolled_back", {
      rejectionReason: input.reason ?? "Champion rolled back.",
      updatedAt: iso,
    });

    if (input.rollout.canaryId !== undefined) {
      await store.updateRevisionStatus(input.rollout.canaryId, "rolled_back", {
        rejectionReason: input.reason ?? "Canary aborted during champion rollback.",
        updatedAt: iso,
      });
    }

    await store.updateRevisionStatus(target.id, "active", { updatedAt: iso });
    const nextRollout: RolloutState = {
      agentId: harness.id,
      championId: target.id,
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
    agentId: harness.id,
    store,

    bootstrap(): Promise<RolloutState> {
      return ensureBootstrapped();
    },

    resolveRevision,

    async resolveAgent(routing) {
      const { revision, role } = await resolveRevision(routing);
      const agent = buildObservedAgent({
        revision,
        role,
        sessionId: routing?.sessionId,
        scopeKey: routing?.scopeKey,
      });
      return { agent, revision, role };
    },

    async generate(runOptions): Promise<RsiGenerateOutcome<Output>> {
      const sessionId = extractSessionId(runOptions);
      const { revision, role } = await resolveRevision({
        sessionId,
        scopeKey: runOptions.scopeKey,
        revisionId: runOptions.revisionId,
      });
      const agent = buildObservedAgent({
        revision,
        role,
        sessionId,
        scopeKey: runOptions.scopeKey,
      });
      const outcome = await agent.generate(extractAgentRunOptions(runOptions, revision.id));
      return {
        ...outcome,
        rsi: {
          runId: outcome.runId,
          revisionId: revision.id,
          role,
        },
      };
    },

    async stream(runOptions): Promise<RsiStreamResult<Output>> {
      const sessionId = extractSessionId(runOptions);
      const { revision, role } = await resolveRevision({
        sessionId,
        scopeKey: runOptions.scopeKey,
        revisionId: runOptions.revisionId,
      });
      const streamRunId = idGenerator();
      const agent = buildObservedAgent({
        revision,
        role,
        runIdOverride: streamRunId,
        sessionId,
        scopeKey: runOptions.scopeKey,
      });
      const stream = agent.stream(extractAgentRunOptions(runOptions, revision.id));
      return {
        stream,
        rsi: {
          runId: streamRunId,
          revisionId: revision.id,
          role,
        },
      };
    },

    async recordFeedback(runId: string, feedback: RsiFeedbackInput): Promise<RsiSignalRecord> {
      const run = await store.getRun(runId);

      if (run === undefined || run.agentId !== harness.id) {
        throw new RsiNotFoundError(`Run "${runId}" not found for agent "${harness.id}".`);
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
        id: idGenerator(),
        runId,
        agentId: harness.id,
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

    async evolve(): Promise<RsiCycleRecord> {
      const startedAt = now();
      const startedIso = startedAt.toISOString();
      const lockKey = `evolve:${harness.id}`;
      const lockOwner = `rsi-worker:${idGenerator()}`;
      const lockTtlMs = options.budgets?.lockTtlMs ?? DEFAULT_LOCK_TTL_MS;
      const lease = await store.acquireLock(lockKey, lockOwner, lockTtlMs, startedAt);

      const makeCycle = (
        championRevisionId: string,
        status: RsiCycleRecord["status"],
        reason: string,
        extra?: {
          readonly candidateRevisionId?: string | undefined;
          readonly inspectedRunIds?: readonly string[] | undefined;
          readonly coachUsage?: RsiCycleRecord["coachUsage"];
        },
      ): RsiCycleRecord => ({
        id: `cyc_${idGenerator()}`,
        agentId: harness.id,
        championRevisionId,
        candidateRevisionId: extra?.candidateRevisionId,
        status,
        reason,
        inspectedRunIds: extra?.inspectedRunIds ?? [],
        coachUsage: extra?.coachUsage,
        createdAt: startedIso,
        completedAt: now().toISOString(),
      });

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
        const cycle = makeCycle(championRevisionId, status, reason, extra);
        await store.putCycle(cycle);
        return cycle;
      };

      if (lease === undefined) {
        const currentRollout = await store.getRollout(harness.id);
        return makeCycle(
          currentRollout?.championId ?? "unbootstrapped",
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
        const rollout = await ensureBootstrapped();

        if (rollout.paused) {
          return makeCycle(
            rollout.championId,
            "skipped",
            "RSI evolution is paused for this agent.",
          );
        }

        if (rollout.canaryId !== undefined) {
          return makeCycle(
            rollout.championId,
            "skipped",
            `Canary revision "${rollout.canaryId}" is still active; resolve rollout before evolving.`,
          );
        }

        if (rollout.cooldownUntil !== undefined && rollout.cooldownUntil > startedIso) {
          return makeCycle(
            rollout.championId,
            "skipped",
            `Evolution is in cooldown until ${rollout.cooldownUntil}.`,
          );
        }

        const allRevisions = await store.listRevisions(harness.id, 100);
        const existingPending = allRevisions.find(
          (rev) => rev.status === "pending_approval" && rev.parentId === rollout.championId,
        );

        if (existingPending !== undefined) {
          return makeCycle(
            rollout.championId,
            "skipped",
            `Candidate "${existingPending.id}" is already pending approval for champion "${rollout.championId}".`,
          );
        }

        if (options.budgets?.maxCyclesPerDay !== undefined) {
          const sinceDay = new Date(startedAt.getTime() - DAY_MS).toISOString();
          const recentCycles = await store.listCycles(harness.id, {
            since: sinceDay,
            limit: options.budgets.maxCyclesPerDay + 1,
          });
          const executedCount = recentCycles.filter((cycle) => cycle.status !== "skipped").length;

          if (executedCount >= options.budgets.maxCyclesPerDay) {
            return makeCycle(
              rollout.championId,
              "skipped",
              `Daily evolution budget reached (${executedCount}/${options.budgets.maxCyclesPerDay}).`,
            );
          }
        }

        const champion = await loadCompatibleRevision(rollout.championId);
        const recentRuns = await store.listRuns({
          agentId: harness.id,
          revisionId: champion.id,
          limit: (coach.maxRunsPerCycle ?? DEFAULT_MAX_RUNS_PER_CYCLE) * 4,
        });
        const runIds = recentRuns.map((run) => run.runId);
        const signals =
          runIds.length === 0
            ? []
            : await store.listSignals({
                agentId: harness.id,
                revisionId: champion.id,
                runIds,
              });
        const { failingRuns, signalsByRunId } = triageFailingRuns(recentRuns, signals, {
          negativeFeedbackThreshold,
          maxRuns: coach.maxRunsPerCycle ?? DEFAULT_MAX_RUNS_PER_CYCLE,
        });
        const minFailedRuns = coach.minFailedRunsToTrigger ?? DEFAULT_MIN_FAILED_RUNS;

        if (failingRuns.length < minFailedRuns) {
          return makeCycle(
            champion.id,
            "skipped",
            `Only ${failingRuns.length}/${minFailedRuns} failing runs accumulated for champion "${champion.id}".`,
            { inspectedRunIds: failingRuns.map((run) => run.runId) },
          );
        }

        const rejectedHistory = allRevisions
          .filter((rev) => rev.status === "rejected" || rev.status === "rolled_back")
          .slice(0, coach.maxRejectedHistory ?? DEFAULT_MAX_REJECTED_HISTORY);

        const inspectedRunIds = failingRuns.map((run) => run.runId);
        const { proposal, usage } = await proposeHarnessPatch(coach, {
          agentId: harness.id,
          champion,
          bounds: harness.describeBounds(),
          failingRuns,
          signalsByRunId,
          rejectedHistory,
        });

        if (
          options.budgets?.maxCoachTokensPerCycle !== undefined &&
          usage !== undefined &&
          usage.totalTokens > options.budgets.maxCoachTokensPerCycle
        ) {
          return await recordExecutedCycle(
            champion.id,
            "error",
            `Coach token usage (${usage.totalTokens}) exceeded maxCoachTokensPerCycle (${options.budgets.maxCoachTokensPerCycle}).`,
            { inspectedRunIds, coachUsage: usage },
          );
        }

        const candidateId = `rev_${idGenerator()}`;
        const candidateCreatedAt = now().toISOString();
        let nextConfig: HarnessRevision["config"];

        try {
          nextConfig = harness.applyPatch(champion.config, proposal.patch);
        } catch (error) {
          const reason =
            error instanceof RsiBoundsError
              ? `${error.message} ${error.issues.join(" ")}`
              : String(error);
          const invalidRevision: HarnessRevision = {
            id: candidateId,
            agentId: harness.id,
            parentId: champion.id,
            skeletonHash: harness.skeletonHash,
            config: champion.config,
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
          return await recordExecutedCycle(champion.id, "proposed_invalid", reason, {
            candidateRevisionId: candidateId,
            inspectedRunIds,
            coachUsage: usage,
          });
        }

        const diffs = harness.diff(champion.config, nextConfig);

        if (diffs.length === 0) {
          return makeCycle(
            champion.id,
            "skipped",
            "Coach proposed a no-op patch identical to the active champion.",
            { inspectedRunIds, coachUsage: usage },
          );
        }

        const candidateRevision: HarnessRevision = {
          id: candidateId,
          agentId: harness.id,
          parentId: champion.id,
          skeletonHash: harness.skeletonHash,
          config: nextConfig,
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
            baseline: champion,
            candidate: candidateRevision,
            evals,
            baselineCache,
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
            champion.id,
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
          return await recordExecutedCycle(champion.id, "gate_failed", reason, {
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
            champion.id,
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
          committedTransition = await withRolloutLock(async () => {
            const freshRollout = await ensureBootstrappedUnlocked();
            const rolloutChanged =
              freshRollout.paused ||
              freshRollout.championId !== champion.id ||
              freshRollout.canaryId !== undefined;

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

            if (rolloutMode === "canary") {
              const updatedRollout = await startCanaryRollout(freshRollout, candidateId, {
                allowEvaluating: true,
              });
              const status =
                updatedRollout.championId === candidateId ? "promoted" : "canary_started";
              const reason =
                status === "promoted"
                  ? "Candidate passed eval gate and was promoted to active."
                  : `Candidate passed eval gate and started canary rollout at ${(updatedRollout.canaryWeight * 100).toFixed(0)}%.`;
              committedTransition = { status, reason };
              return committedTransition;
            }

            await transitionPromoteToActive(freshRollout, candidateId, { allowEvaluating: true });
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
                champion.id,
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
              champion.id,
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
          champion.id,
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
        await store.releaseLock(lockKey, lockOwner);
      }
    },

    async checkRollouts(): Promise<RolloutCheckResult> {
      return withRolloutLock(async () => {
        const currentTime = now();
        const rollout = await ensureBootstrappedUnlocked();

        if (rollout.canaryId === undefined) {
          return { action: "noop", reason: "No active canary rollout." };
        }

        const canaryRuns = await store.listRuns({
          agentId: harness.id,
          revisionId: rollout.canaryId,
          since: rollout.stageStartedAt,
          limit: 1_000,
        });
        const canarySignals =
          canaryRuns.length === 0
            ? []
            : await store.listSignals({
                agentId: harness.id,
                revisionId: rollout.canaryId,
                runIds: canaryRuns.map((run) => run.runId),
              });
        const championRuns = await store.listRuns({
          agentId: harness.id,
          revisionId: rollout.championId,
          limit: 1_000,
        });
        const championSignals =
          championRuns.length === 0
            ? []
            : await store.listSignals({
                agentId: harness.id,
                revisionId: rollout.championId,
                runIds: championRuns.map((run) => run.runId),
              });

        const canaryMetrics = computeRevisionMetrics(
          rollout.canaryId,
          canaryRuns,
          canarySignals,
          negativeFeedbackThreshold,
        );
        const championMetrics = computeRevisionMetrics(
          rollout.championId,
          championRuns,
          championSignals,
          negativeFeedbackThreshold,
        );

        const decision = decideCanaryTransition({
          rollout,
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
          await applyRollback({
            rollout,
            reason: decision.reasons.join(" "),
          });
          return decision;
        }

        if (decision.action === "promoted") {
          await transitionPromoteToActive(rollout, decision.revisionId);
          return decision;
        }

        const iso = currentTime.toISOString();
        await store.putRollout({
          ...rollout,
          stageIndex: decision.stageIndex,
          canaryWeight: decision.weight,
          stageStartedAt: iso,
          updatedAt: iso,
        });
        return decision;
      });
    },

    listRevisions(limit?: number): Promise<readonly HarnessRevision[]> {
      return store.listRevisions(harness.id, limit);
    },

    async getRevision(revisionId: string): Promise<HarnessRevision | undefined> {
      const rev = await store.getRevision(revisionId);
      return rev !== undefined && rev.agentId === harness.id ? rev : undefined;
    },

    getRollout(): Promise<RolloutState> {
      return ensureBootstrapped();
    },

    async diffRevisions(
      fromRevisionId: string,
      toRevisionId: string,
    ): Promise<readonly HarnessDiffEntry[]> {
      const [fromRev, toRev] = await Promise.all([
        store.getRevision(fromRevisionId),
        store.getRevision(toRevisionId),
      ]);

      if (fromRev === undefined || fromRev.agentId !== harness.id) {
        throw new RsiNotFoundError(
          `Revision "${fromRevisionId}" not found for agent "${harness.id}".`,
        );
      }

      if (toRev === undefined || toRev.agentId !== harness.id) {
        throw new RsiNotFoundError(
          `Revision "${toRevisionId}" not found for agent "${harness.id}".`,
        );
      }

      return harness.diff(fromRev.config, toRev.config);
    },

    async getRevisionMetrics(revisionId: string, since?: string): Promise<RsiRevisionMetrics> {
      const runs = await store.listRuns({
        agentId: harness.id,
        revisionId,
        since,
        limit: 1_000,
      });
      const signals =
        runs.length === 0
          ? []
          : await store.listSignals({
              agentId: harness.id,
              revisionId,
              runIds: runs.map((run) => run.runId),
            });
      return computeRevisionMetrics(revisionId, runs, signals, negativeFeedbackThreshold);
    },

    async approve(
      revisionId: string,
      approveOptions?: { readonly directPromote?: boolean | undefined },
    ): Promise<RolloutState> {
      return withRolloutLock(async () => {
        const rollout = await ensureBootstrappedUnlocked();
        const revision = await store.getRevision(revisionId);

        if (revision === undefined || revision.agentId !== harness.id) {
          throw new RsiNotFoundError(`Revision "${revisionId}" not found.`);
        }

        if (revision.status !== "pending_approval") {
          throw new RsiStateError(
            `Only revisions in "pending_approval" can be approved (got "${revision.status}").`,
          );
        }

        if (rollout.canaryId !== undefined) {
          throw new RsiStateError(
            `Cannot approve revision "${revisionId}" while canary "${rollout.canaryId}" is active.`,
          );
        }

        if (revision.parentId !== rollout.championId) {
          throw new RsiStateError(
            `Revision "${revisionId}" was evaluated against "${revision.parentId ?? "unknown"}", which is no longer the active champion "${rollout.championId}".`,
          );
        }

        if (approveOptions?.directPromote === true || options.rollout?.canary === undefined) {
          return transitionPromoteToActive(rollout, revisionId);
        }

        return startCanaryRollout(rollout, revisionId);
      });
    },

    async reject(revisionId: string, reason = "Rejected by operator."): Promise<HarnessRevision> {
      return withRolloutLock(async () => {
        const revision = await store.getRevision(revisionId);

        if (revision === undefined || revision.agentId !== harness.id) {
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
      return withRolloutLock(async () => {
        const rollout = await ensureBootstrappedUnlocked();
        return transitionPromoteToActive(rollout, revisionId);
      });
    },

    async rollback(rollbackOptions?: {
      readonly targetRevisionId?: string | undefined;
      readonly reason?: string | undefined;
    }): Promise<RolloutState> {
      return withRolloutLock(async () => {
        const rollout = await ensureBootstrappedUnlocked();
        return applyRollback({
          rollout,
          targetRevisionId: rollbackOptions?.targetRevisionId,
          reason: rollbackOptions?.reason,
        });
      });
    },

    async pause(): Promise<RolloutState> {
      return withRolloutLock(async () => {
        const rollout = await ensureBootstrappedUnlocked();
        const next: RolloutState = {
          ...rollout,
          paused: true,
          updatedAt: now().toISOString(),
        };
        await store.putRollout(next);
        return next;
      });
    },

    async resume(): Promise<RolloutState> {
      return withRolloutLock(async () => {
        const rollout = await ensureBootstrappedUnlocked();
        const next: RolloutState = {
          ...rollout,
          paused: false,
          updatedAt: now().toISOString(),
        };
        await store.putRollout(next);
        return next;
      });
    },

    async close(): Promise<void> {
      if (store.close !== undefined) {
        await store.close();
      }
    },
  };
}
