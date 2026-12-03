import { randomUUID } from "node:crypto";
import type { Agent, AgentRunOptions } from "@anvia/core/agent";
import type { CompletionModel, CompletionModelControlsOf } from "@anvia/core/completion";
import type { EvalMetric, EvalSuiteResult } from "@anvia/core/evals";
import { createRedactor } from "@anvia/core/redaction";
import { triageFailingRuns } from "../engine/coach.js";
import { RsiBoundsError, RsiNotFoundError, RsiStateError } from "../errors.js";
import { evaluateCandidateRevision } from "../gate/evaluator.js";
import { computeHarnessOverridePatch } from "../harness/schema.js";
import { replayRecordedRun } from "../replay/trace-replay.js";
import { createInMemoryRsiStore } from "../store/memory.js";
import type {
  CreateRsiOptions,
  HarnessConfig,
  HarnessPatch,
  HarnessRevision,
  RolloutState,
  RsiCycleRecord,
  RsiEffectiveLayer,
  RsiEvolveOptions,
  RsiGenerateOutcome,
  RsiReplayExpected,
  RsiReplayRunResult,
  RsiReplayTargetOutput,
  RsiRunOptions,
  RsiRunRecord,
  RsiRunRole,
  RsiRuntime,
  RsiStore,
  RsiStreamResult,
  RsiToolStubOptions,
} from "../types.js";
import {
  DEFAULT_NEGATIVE_FEEDBACK_THRESHOLD,
  assertValidCanaryStages,
  createControlPlaneOperations,
} from "./control-plane.js";
import {
  DEFAULT_MAX_RUNS_PER_CYCLE,
  DEFAULT_MIN_FAILED_RUNS,
  executeEvolutionCycle,
} from "./evolve.js";
import { createRsiObserver } from "./observer.js";
import { selectRolloutTarget } from "./routing.js";
import { normalizeScopeKey, requireScopeKey } from "./scope.js";
import { createRolloutController } from "./transitions.js";

export { DEFAULT_NEGATIVE_FEEDBACK_THRESHOLD };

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

function assertValidObserverBounds(coach: {
  readonly maxToolTraceLength?: number | undefined;
  readonly maxToolSteps?: number | undefined;
  readonly maxSnippetLength?: number | undefined;
}): void {
  const issues: string[] = [];

  if (
    coach.maxToolTraceLength !== undefined &&
    (!Number.isSafeInteger(coach.maxToolTraceLength) || coach.maxToolTraceLength < 0)
  ) {
    issues.push(`coach.maxToolTraceLength must be a non-negative integer.`);
  }

  if (
    coach.maxToolSteps !== undefined &&
    (!Number.isSafeInteger(coach.maxToolSteps) || coach.maxToolSteps < 0)
  ) {
    issues.push(`coach.maxToolSteps must be a non-negative integer.`);
  }

  if (
    coach.maxSnippetLength !== undefined &&
    (!Number.isSafeInteger(coach.maxSnippetLength) || coach.maxSnippetLength < 0)
  ) {
    issues.push(`coach.maxSnippetLength must be a non-negative integer.`);
  }

  if (issues.length > 0) {
    throw new RsiBoundsError("Invalid coach trace capture bounds.", issues);
  }
}

function assertValidBudgetAndGateOptions(options: {
  readonly budgets?:
    | {
        readonly coachTokenBudgetMode?: string | undefined;
        readonly cachedInputTokenWeight?: number | undefined;
      }
    | undefined;
  readonly gate?:
    | {
        readonly minBaselineTokensForCostGate?: number | undefined;
        readonly maxTokenDeltaAllowance?: number | undefined;
      }
    | undefined;
  readonly replayGate?:
    | {
        readonly minBaselineTokensForCostGate?: number | undefined;
        readonly maxTokenDeltaAllowance?: number | undefined;
      }
    | undefined;
  readonly isolation?:
    | {
        readonly disableLiveTools?: boolean | undefined;
        readonly allowLiveTools?: readonly string[] | undefined;
        readonly allowProviderTools?: boolean | undefined;
        readonly onBlockedTool?: unknown;
      }
    | undefined;
}): void {
  const issues: string[] = [];
  const mode = options.budgets?.coachTokenBudgetMode;

  if (mode !== undefined && mode !== "billable" && mode !== "total") {
    issues.push(`budgets.coachTokenBudgetMode must be "billable" or "total".`);
  }

  const weight = options.budgets?.cachedInputTokenWeight;

  if (weight !== undefined && (!Number.isFinite(weight) || weight < 0 || weight > 1)) {
    issues.push(`budgets.cachedInputTokenWeight must be a finite number in [0, 1].`);
  }

  for (const [label, policy] of [
    ["evals.gate", options.gate],
    ["evals.replay.gate", options.replayGate],
  ] as const) {
    if (
      policy?.minBaselineTokensForCostGate !== undefined &&
      (!Number.isFinite(policy.minBaselineTokensForCostGate) ||
        policy.minBaselineTokensForCostGate < 0)
    ) {
      issues.push(`${label}.minBaselineTokensForCostGate must be a non-negative finite number.`);
    }

    if (
      policy?.maxTokenDeltaAllowance !== undefined &&
      (!Number.isFinite(policy.maxTokenDeltaAllowance) || policy.maxTokenDeltaAllowance < 0)
    ) {
      issues.push(`${label}.maxTokenDeltaAllowance must be a non-negative finite number.`);
    }
  }

  const isolation = options.isolation;

  if (
    isolation !== undefined &&
    isolation.disableLiveTools !== true &&
    (isolation.allowLiveTools !== undefined ||
      isolation.allowProviderTools !== undefined ||
      isolation.onBlockedTool !== undefined)
  ) {
    issues.push(
      "evals.isolation offline tool options (allowLiveTools, allowProviderTools, onBlockedTool) require disableLiveTools: true.",
    );
  }

  if (issues.length > 0) {
    throw new RsiBoundsError("Invalid budget or promotion gate configuration.", issues);
  }
}

/**
 * Creates a production RSI runtime and control handle backed by an `RsiStore`,
 * connecting live agent execution, signal capture, offline Coach + eval/replay gating,
 * layered per-tenant overrides, and progressive rollout with circuit-breaker rollback.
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
  assertValidObserverBounds(options.coach);
  assertValidBudgetAndGateOptions({
    budgets: options.budgets,
    gate: options.evals.gate,
    replayGate: options.evals.replay?.gate,
    isolation: options.evals.isolation,
  });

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
  const replayBaselineCache = new Map<
    string,
    {
      readonly result: EvalSuiteResult<string, RsiReplayTargetOutput, RsiReplayExpected>;
      readonly observedTokens: number;
    }
  >();

  const transitions = createRolloutController({
    harness,
    store,
    canaryStages,
    budgets: options.budgets,
    now,
    idGenerator,
  });

  const controlPlane = createControlPlaneOperations({
    agentId: harness.id,
    store,
    transitions,
    rollout: options.rollout,
    minFailedRuns: coach.minFailedRunsToTrigger ?? DEFAULT_MIN_FAILED_RUNS,
    maxRunsPerCycle: coach.maxRunsPerCycle ?? DEFAULT_MAX_RUNS_PER_CYCLE,
    negativeFeedbackThreshold,
    redactor,
    getGlobalRollout: transitions.ensureGlobalBootstrapped,
    getGlobalRolloutForList: transitions.ensureGlobalBootstrapped,
    getGlobalRolloutForCheck: transitions.ensureGlobalBootstrappedUnlocked,
    getGlobalRolloutForRollback: transitions.ensureGlobalBootstrappedUnlocked,
    loadBaselineRevision: transitions.loadSingleCompatibleRevision,
    diffConfigs: harness.diff,
    now,
    idGenerator,
  });

  const resolveRevision = async (routing?: {
    readonly sessionId?: string | undefined;
    readonly scopeKey?: string | undefined;
    readonly revisionId?: string | undefined;
  }): Promise<{
    readonly revision: HarnessRevision;
    readonly role: RsiRunRole;
    readonly effectiveLayer: RsiEffectiveLayer;
    readonly effectiveConfig: HarnessConfig;
  }> => {
    const scopeKey = normalizeScopeKey(routing?.scopeKey);
    const globalRollout = await transitions.ensureGlobalBootstrapped();
    const globalChampion = await transitions.loadSingleCompatibleRevision(globalRollout.championId);

    if (routing?.revisionId !== undefined) {
      const { revision, effectiveConfig } = await transitions.resolveEffectiveRevision(
        routing.revisionId,
        globalChampion.config,
      );

      if (
        scopeKey !== undefined &&
        revision.scopeKey !== undefined &&
        revision.scopeKey !== scopeKey
      ) {
        throw new RsiNotFoundError(
          `Revision "${routing.revisionId}" not found for agent "${harness.id}" and scope "${scopeKey}".`,
        );
      }

      let activeRollout = globalRollout;

      if (revision.scopeKey !== undefined) {
        activeRollout = (await store.getRollout(harness.id, revision.scopeKey)) ?? globalRollout;
      }

      const role: RsiRunRole = revision.id === activeRollout.canaryId ? "canary" : "champion";
      const effectiveLayer: RsiEffectiveLayer =
        revision.scopeKey !== undefined ? "scope" : "global";
      return { revision, role, effectiveLayer, effectiveConfig };
    }

    const routingKey = routing?.sessionId ?? scopeKey ?? idGenerator();

    if (scopeKey !== undefined) {
      const scopedRollout = await store.getRollout(harness.id, scopeKey);

      if (scopedRollout !== undefined) {
        const selected = selectRolloutTarget(scopedRollout, routingKey);

        if (selected.role === "canary") {
          const { revision, effectiveConfig } = await transitions.resolveEffectiveRevision(
            selected.revisionId,
            globalChampion.config,
          );
          const effectiveLayer: RsiEffectiveLayer =
            revision.scopeKey !== undefined ? "scope" : "global";
          return { revision, role: "canary", effectiveLayer, effectiveConfig };
        }

        const liveChampionId = await transitions.resolveLiveChampionId(
          scopedRollout,
          globalRollout,
        );
        const { revision, effectiveConfig } = await transitions.resolveEffectiveRevision(
          liveChampionId,
          globalChampion.config,
        );
        const effectiveLayer: RsiEffectiveLayer =
          revision.scopeKey !== undefined ? "scope" : "global";
        return { revision, role: "champion", effectiveLayer, effectiveConfig };
      }
    }

    const selected = selectRolloutTarget(globalRollout, routingKey);
    const { revision, effectiveConfig } = await transitions.resolveEffectiveRevision(
      selected.revisionId,
      globalChampion.config,
    );
    return { revision, role: selected.role, effectiveLayer: "global", effectiveConfig };
  };

  const buildObservedAgent = (input: {
    readonly revision: HarnessRevision;
    readonly effectiveConfig: HarnessConfig;
    readonly role: RsiRunRole;
    readonly runIdOverride?: string | undefined;
    readonly sessionId?: string | undefined;
    readonly scopeKey?: string | undefined;
  }): Agent<Output, Models[keyof Models], ContextDocument> => {
    const modelKey = input.effectiveConfig.model ?? harness.initialConfig.model ?? "default";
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
      maxToolTraceLength: coach.maxToolTraceLength,
      maxToolSteps: coach.maxToolSteps,
      maxSnippetLength: coach.maxSnippetLength,
      estimateCost: coach.estimateCost,
      now,
      idGenerator,
    });

    return harness.buildAgent(input.effectiveConfig, {
      observability: {
        observers: { rsi: observer },
      },
    });
  };

  return {
    agentId: harness.id,
    store,
    ...controlPlane,

    async bootstrap(bootstrapOptions?: {
      readonly scopeKey?: string | undefined;
    }): Promise<RolloutState> {
      const scopeKey = normalizeScopeKey(bootstrapOptions?.scopeKey);

      if (scopeKey === undefined) {
        return transitions.ensureGlobalBootstrapped();
      }

      return transitions.withRolloutLock(scopeKey, () =>
        transitions.ensureScopeRolloutUnlocked(scopeKey),
      );
    },

    resolveRevision,

    async resolveAgent(routing) {
      const normalizedScope = normalizeScopeKey(routing?.scopeKey);
      const { revision, role, effectiveLayer, effectiveConfig } = await resolveRevision(routing);
      const agent = buildObservedAgent({
        revision,
        effectiveConfig,
        role,
        sessionId: routing?.sessionId,
        scopeKey: normalizedScope,
      });
      return { agent, revision, role, effectiveLayer, effectiveConfig };
    },

    async generate(runOptions): Promise<RsiGenerateOutcome<Output>> {
      const sessionId = extractSessionId(runOptions);
      const scopeKey = normalizeScopeKey(runOptions.scopeKey);
      const { revision, role, effectiveLayer, effectiveConfig } = await resolveRevision({
        sessionId,
        scopeKey,
        revisionId: runOptions.revisionId,
      });
      const agent = buildObservedAgent({
        revision,
        effectiveConfig,
        role,
        sessionId,
        scopeKey,
      });
      const outcome = await agent.generate(extractAgentRunOptions(runOptions, revision.id));
      return {
        ...outcome,
        rsi: {
          runId: outcome.runId,
          revisionId: revision.id,
          role,
          scopeKey,
          effectiveLayer,
        },
      };
    },

    async stream(runOptions): Promise<RsiStreamResult<Output>> {
      const sessionId = extractSessionId(runOptions);
      const scopeKey = normalizeScopeKey(runOptions.scopeKey);
      const { revision, role, effectiveLayer, effectiveConfig } = await resolveRevision({
        sessionId,
        scopeKey,
        revisionId: runOptions.revisionId,
      });
      const streamRunId = idGenerator();
      const agent = buildObservedAgent({
        revision,
        effectiveConfig,
        role,
        runIdOverride: streamRunId,
        sessionId,
        scopeKey,
      });
      const stream = agent.stream(extractAgentRunOptions(runOptions, revision.id));
      return {
        stream,
        rsi: {
          runId: streamRunId,
          revisionId: revision.id,
          role,
          scopeKey,
          effectiveLayer,
        },
      };
    },

    evolve(evolveOptions?: RsiEvolveOptions): Promise<RsiCycleRecord> {
      return executeEvolutionCycle({
        scopeKey: evolveOptions?.scopeKey,
        onProgress: evolveOptions?.onProgress,
        throwOnLockConflict: evolveOptions?.throwOnLockConflict,
        abortSignal: evolveOptions?.abortSignal,
        harness,
        store,
        coach,
        evals,
        rolloutMode,
        budgets: options.budgets,
        negativeFeedbackThreshold,
        baselineCache,
        replayBaselineCache,
        transitions,
        now,
        idGenerator,
      });
    },

    async replayRuns(
      runIds: readonly string[],
      replayOptions?: {
        readonly revisionId?: string | undefined;
        readonly scopeKey?: string | undefined;
        readonly stub?: RsiToolStubOptions | undefined;
      },
    ): Promise<readonly RsiReplayRunResult[]> {
      const normalizedScope = normalizeScopeKey(replayOptions?.scopeKey);
      const globalRollout = await transitions.ensureGlobalBootstrapped();
      const globalChampion = await transitions.loadSingleCompatibleRevision(
        globalRollout.championId,
      );

      let targetRevisionId: string;

      if (replayOptions?.revisionId !== undefined) {
        targetRevisionId = replayOptions.revisionId;
      } else if (normalizedScope !== undefined) {
        const scopedRollout = await store.getRollout(harness.id, normalizedScope);
        targetRevisionId = await transitions.resolveLiveChampionId(scopedRollout, globalRollout);
      } else {
        targetRevisionId = globalRollout.championId;
      }

      const { revision, effectiveConfig } = await transitions.resolveEffectiveRevision(
        targetRevisionId,
        globalChampion.config,
      );

      if (
        normalizedScope !== undefined &&
        revision.scopeKey !== undefined &&
        revision.scopeKey !== normalizedScope
      ) {
        throw new RsiNotFoundError(
          `Revision "${targetRevisionId}" not found for agent "${harness.id}" and scope "${normalizedScope}".`,
        );
      }

      const stubOptions = replayOptions?.stub ?? evals.replay?.stub;
      const results: RsiReplayRunResult[] = [];

      for (const runId of runIds) {
        const run = await store.getRun(runId);

        if (
          run === undefined ||
          run.agentId !== harness.id ||
          (normalizedScope !== undefined && run.scopeKey !== normalizedScope)
        ) {
          throw new RsiNotFoundError(`Run "${runId}" not found for agent "${harness.id}".`);
        }

        const result = await replayRecordedRun({
          harness,
          config: effectiveConfig,
          run,
          stub: stubOptions,
        });
        results.push({
          originalRunId: runId,
          revisionId: revision.id,
          result,
        });
      }

      return results;
    },

    async getRollout(rolloutOptions?: {
      readonly scopeKey?: string | undefined;
    }): Promise<RolloutState> {
      const scopeKey = normalizeScopeKey(rolloutOptions?.scopeKey);

      if (scopeKey === undefined) {
        return transitions.ensureGlobalBootstrapped();
      }

      const globalRollout = await transitions.ensureGlobalBootstrapped();
      const scoped = await store.getRollout(harness.id, scopeKey);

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

    async setScopeOverride(
      scopeKeyInput: string,
      patch: HarnessPatch,
      overrideOptions?: {
        readonly rationale?: string | undefined;
        readonly evaluate?: boolean | undefined;
        readonly directPromote?: boolean | undefined;
      },
    ): Promise<HarnessRevision> {
      const scopeKey = requireScopeKey(scopeKeyInput);
      const shouldEvaluate = overrideOptions?.evaluate ?? false;

      if (!shouldEvaluate) {
        return transitions.withRolloutLock(scopeKey, async () => {
          const globalRollout = await transitions.ensureGlobalBootstrapped();
          const globalChampion = await transitions.loadSingleCompatibleRevision(
            globalRollout.championId,
          );
          const existingScoped = await store.getRollout(harness.id, scopeKey);

          if (existingScoped?.canaryId !== undefined) {
            throw new RsiStateError(
              `Cannot set scope override for "${scopeKey}" while canary "${existingScoped.canaryId}" is active.`,
            );
          }

          const baselineId = await transitions.resolveLiveChampionId(existingScoped, globalRollout);
          const { revision: baselineRevision, effectiveConfig: baselineConfig } =
            await transitions.resolveEffectiveRevision(baselineId, globalChampion.config);
          const nextConfig = harness.applyPatch(baselineConfig, patch);
          const overridePatch = computeHarnessOverridePatch(
            globalChampion.config,
            nextConfig,
            harness.evolvable,
          );
          const timestamp = now().toISOString();
          const candidateId = `rev_${idGenerator()}`;
          const candidate: HarnessRevision = {
            id: candidateId,
            agentId: harness.id,
            scopeKey,
            baseGlobalRevisionId: globalChampion.id,
            parentId: baselineRevision.id,
            skeletonHash: harness.skeletonHash,
            config: nextConfig,
            overridePatch,
            patch,
            rationale: overrideOptions?.rationale ?? `Scoped override for "${scopeKey}".`,
            evidenceRunIds: [],
            status: "pending_approval",
            createdAt: timestamp,
            updatedAt: timestamp,
          };
          await store.putRevision(candidate);

          if (overrideOptions?.directPromote === false) {
            return candidate;
          }

          const rollout =
            existingScoped ?? (await transitions.ensureScopeRolloutUnlocked(scopeKey));
          await transitions.transitionPromoteToActive(rollout, candidateId);
          return (await store.getRevision(candidateId))!;
        });
      }

      const globalRollout = await transitions.ensureGlobalBootstrapped();
      const globalChampion = await transitions.loadSingleCompatibleRevision(
        globalRollout.championId,
      );
      const existingScoped = await store.getRollout(harness.id, scopeKey);

      if (existingScoped?.canaryId !== undefined) {
        throw new RsiStateError(
          `Cannot set scope override for "${scopeKey}" while canary "${existingScoped.canaryId}" is active.`,
        );
      }

      const baselineId = await transitions.resolveLiveChampionId(existingScoped, globalRollout);
      const { revision: baselineRevision, effectiveConfig: baselineConfig } =
        await transitions.resolveEffectiveRevision(baselineId, globalChampion.config);
      let replayRuns: readonly RsiRunRecord[] | undefined;

      if (evals.replay?.enabled === true) {
        const recentRuns = await store.listRuns({
          agentId: harness.id,
          revisionId: baselineRevision.id,
          scopeKey,
          limit: (coach.maxRunsPerCycle ?? 50) * 4,
        });
        const recentRunIds = recentRuns.map((run) => run.runId);
        const recentSignals =
          recentRunIds.length === 0
            ? []
            : await store.listSignals({
                agentId: harness.id,
                revisionId: baselineRevision.id,
                runIds: recentRunIds,
              });
        const triaged = triageFailingRuns(recentRuns, recentSignals, {
          negativeFeedbackThreshold,
          maxRuns: coach.maxRunsPerCycle ?? 50,
        });
        replayRuns = triaged.failingRuns;
      }

      const nextConfig = harness.applyPatch(baselineConfig, patch);
      const overridePatch = computeHarnessOverridePatch(
        globalChampion.config,
        nextConfig,
        harness.evolvable,
      );
      const timestamp = now().toISOString();
      const candidateId = `rev_${idGenerator()}`;
      const candidate: HarnessRevision = {
        id: candidateId,
        agentId: harness.id,
        scopeKey,
        baseGlobalRevisionId: globalChampion.id,
        parentId: baselineRevision.id,
        skeletonHash: harness.skeletonHash,
        config: nextConfig,
        overridePatch,
        patch,
        rationale: overrideOptions?.rationale ?? `Scoped override for "${scopeKey}".`,
        evidenceRunIds: [],
        status: "evaluating",
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await store.putRevision(candidate);

      let receipt;

      try {
        receipt = await evaluateCandidateRevision({
          harness,
          baseline: baselineRevision,
          baselineConfig,
          candidate,
          candidateConfig: nextConfig,
          evals,
          replayRuns,
          baselineCache,
          replayBaselineCache,
          now,
          idGenerator,
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        await store.updateRevisionStatus(candidateId, "rejected", {
          rejectionReason: `Evaluation error: ${reason}`,
          updatedAt: now().toISOString(),
        });
        throw error;
      }

      await store.putEvalReceipt(receipt);

      if (receipt.verdict === "failed") {
        const reason = receipt.reasons.join(" ");
        await store.updateRevisionStatus(candidateId, "rejected", {
          rejectionReason: reason,
          updatedAt: now().toISOString(),
        });
        return (await store.getRevision(candidateId))!;
      }

      return transitions.withRolloutLock(scopeKey, async () => {
        const freshGlobal = await transitions.ensureGlobalBootstrapped();
        const freshScoped = await store.getRollout(harness.id, scopeKey);
        const freshBaselineId = await transitions.resolveLiveChampionId(freshScoped, freshGlobal);
        const stateChanged =
          freshGlobal.championId !== globalChampion.id ||
          freshBaselineId !== baselineId ||
          freshScoped?.canaryId !== undefined;

        if (overrideOptions?.directPromote === false || stateChanged) {
          await store.updateRevisionStatus(candidateId, "pending_approval", {
            updatedAt: now().toISOString(),
          });

          if (stateChanged && overrideOptions?.directPromote !== false) {
            throw new RsiStateError(
              `Scoped rollout for "${scopeKey}" changed concurrently during evaluation; candidate "${candidateId}" was parked at pending_approval.`,
            );
          }

          return (await store.getRevision(candidateId))!;
        }

        const rollout = freshScoped ?? (await transitions.ensureScopeRolloutUnlocked(scopeKey));
        await transitions.transitionPromoteToActive(rollout, candidateId, {
          allowEvaluating: true,
        });
        return (await store.getRevision(candidateId))!;
      });
    },
  };
}
