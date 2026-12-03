import { createHash } from "node:crypto";
import type { CompletionModel } from "@anvia/core/completion";
import {
  compareEvalResults,
  runEvalSuite,
  type EvalComparisonResult,
  type EvalMetric,
  type EvalProgressEvent,
  type EvalSuiteResult,
  type RunEvalSuiteOptions,
} from "@anvia/core/evals";
import type { AgentObserver } from "@anvia/core/observability";
import { createOfflineToolTransform } from "../replay/stub-tools.js";
import {
  buildReplayEvalCases,
  createReplayHealthMetric,
  createReplayToolHygieneMetric,
  createTraceReplayTarget,
} from "../replay/trace-replay.js";
import type {
  EvolvableAgentHarness,
  HarnessBuildAgentOverrides,
  HarnessConfig,
  HarnessRevision,
  RsiEvalGateOptions,
  RsiEvalIsolationOptions,
  RsiEvalReceipt,
  RsiEvalReplaySummary,
  RsiEvolveProgressCallback,
  RsiEvolveProgressEvent,
  RsiPromotionPolicy,
  RsiReplayExpected,
  RsiReplayTargetOutput,
  RsiRunRecord,
} from "../types.js";

const MAX_BASELINE_CACHE_ENTRIES = 8;

type CachedBaseline<EvalInput, EvalActual, EvalExpected> = {
  readonly result: EvalSuiteResult<EvalInput, EvalActual, EvalExpected>;
  readonly observedTokens: number;
};

async function emitEvalProgress(
  onProgress: RsiEvolveProgressCallback | undefined,
  event: RsiEvolveProgressEvent,
): Promise<void> {
  if (onProgress === undefined) return;

  try {
    await onProgress(event);
  } catch {}
}

function combineAbortSignals(
  first: AbortSignal | undefined,
  second: AbortSignal | undefined,
): AbortSignal | undefined {
  if (first === undefined) return second;

  if (second === undefined || first === second) return first;

  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function") {
    return AbortSignal.any([first, second]);
  }

  return first.aborted ? first : second;
}

function evaluateCostGate(input: {
  readonly baselineCost: number | undefined;
  readonly candidateCost: number | undefined;
  readonly baselineTokens: number;
  readonly candidateTokens: number;
  readonly policy: RsiPromotionPolicy;
  readonly prefix?: string | undefined;
}): {
  readonly costRatio: number | undefined;
  readonly reason: string | undefined;
} {
  const { baselineCost, candidateCost, baselineTokens, candidateTokens, policy } = input;
  const prefix = input.prefix ?? "";
  const usedDollarCost =
    baselineCost !== undefined && baselineCost > 0 && candidateCost !== undefined;
  let costRatio: number | undefined;

  if (usedDollarCost) {
    costRatio = candidateCost / baselineCost;
  } else if (baselineTokens > 0) {
    costRatio = candidateTokens / baselineTokens;
  }

  if (
    policy.maxCostRatio === undefined ||
    costRatio === undefined ||
    costRatio <= policy.maxCostRatio
  ) {
    return { costRatio, reason: undefined };
  }

  const unitCostRatio =
    usedDollarCost && baselineTokens > 0 && candidateTokens > 0
      ? candidateCost / candidateTokens / (baselineCost / baselineTokens)
      : undefined;
  const allowTokenExemption =
    !usedDollarCost || (unitCostRatio !== undefined && unitCostRatio <= policy.maxCostRatio);

  if (
    allowTokenExemption &&
    policy.minBaselineTokensForCostGate !== undefined &&
    baselineTokens > 0 &&
    baselineTokens < policy.minBaselineTokensForCostGate
  ) {
    return { costRatio, reason: undefined };
  }

  if (
    allowTokenExemption &&
    policy.maxTokenDeltaAllowance !== undefined &&
    baselineTokens > 0 &&
    candidateTokens - baselineTokens <= policy.maxTokenDeltaAllowance
  ) {
    return { costRatio, reason: undefined };
  }

  return {
    costRatio,
    reason: `${prefix}Cost ratio (${costRatio.toFixed(3)}) exceeded maxCostRatio (${policy.maxCostRatio}).`,
  };
}

function resolveDisableMcpServers(
  isolation: RsiEvalIsolationOptions | undefined,
): boolean | undefined {
  if (isolation?.disableMcpServers !== undefined) {
    return isolation.disableMcpServers;
  }

  return isolation?.disableLiveTools === true ? true : undefined;
}

function buildStaticEvalOverrides(
  observer: AgentObserver,
  isolation: RsiEvalIsolationOptions | undefined,
): HarnessBuildAgentOverrides {
  const offlineTransform =
    isolation?.disableLiveTools === true
      ? createOfflineToolTransform({
          allowLiveTools: isolation.allowLiveTools,
          allowProviderTools: isolation.allowProviderTools,
          bypassApproval: isolation.bypassApproval,
          onBlocked: isolation.onBlockedTool,
        })
      : undefined;
  const customTransform = isolation?.transformTools;
  let transformTools: HarnessBuildAgentOverrides["transformTools"];

  if (offlineTransform !== undefined && customTransform !== undefined) {
    transformTools = (inputs) => offlineTransform(customTransform(inputs));
  } else {
    transformTools = offlineTransform ?? customTransform;
  }

  return {
    observability: { observers: { rsiEvalUsage: observer } },
    disableMcpServers: resolveDisableMcpServers(isolation),
    disableMemory: isolation?.disableMemory,
    transformTools,
  };
}

function createEvalUsageCounter(): {
  readonly observer: AgentObserver;
  readonly getTotalTokens: () => number;
} {
  let totalTokens = 0;

  return {
    observer: {
      startRun() {
        return {
          end(args) {
            totalTokens += args.usage.totalTokens;
          },
          error(args) {
            totalTokens += args.usage.totalTokens;
          },
        };
      },
    },
    getTotalTokens: () => totalTokens,
  };
}

function metricQualityDelta(delta: {
  readonly meanScoreDelta?: number | undefined;
  readonly passRateDelta: number;
  readonly direction?: "higher_is_better" | "lower_is_better" | undefined;
}): number {
  if (delta.meanScoreDelta !== undefined) {
    return delta.direction === "lower_is_better" ? -delta.meanScoreDelta : delta.meanScoreDelta;
  }

  return delta.passRateDelta;
}

function evaluateComparisonAgainstPolicy(
  comparison: EvalComparisonResult,
  policy: RsiPromotionPolicy,
  prefix = "",
): {
  readonly reasons: readonly string[];
  readonly primaryMetric: string | undefined;
  readonly baselinePrimaryScore: number | undefined;
  readonly candidatePrimaryScore: number | undefined;
  readonly qualityDelta: number | undefined;
} {
  const minQualityDelta = policy.minQualityDelta ?? DEFAULT_PROMOTION_POLICY.minQualityDelta;
  const maxRegressions = policy.maxRegressions ?? DEFAULT_PROMOTION_POLICY.maxRegressions;
  const includeOptionalMetrics =
    policy.includeOptionalMetrics ?? DEFAULT_PROMOTION_POLICY.includeOptionalMetrics;

  const reasons: string[] = [];
  const gatingRegressions = comparison.regressions.filter(
    (item) => includeOptionalMetrics || item.required,
  );
  const gatingMissingMetrics = comparison.missingMetrics.filter(
    (item) => includeOptionalMetrics || item.required,
  );

  if (gatingRegressions.length > maxRegressions) {
    reasons.push(
      `${prefix}Regressions (${gatingRegressions.length}) exceeded maxRegressions (${maxRegressions}).`,
    );
  }

  if (gatingMissingMetrics.length > 0) {
    reasons.push(
      `${prefix}Candidate is missing ${gatingMissingMetrics.length} gating metric result(s).`,
    );
  }

  if (comparison.removedCases.length > 0) {
    reasons.push(
      `${prefix}Candidate evaluation omitted ${comparison.removedCases.length} baseline case(s).`,
    );
  }

  let primaryMetric = policy.primaryMetric;
  let baselinePrimaryScore: number | undefined;
  let candidatePrimaryScore: number | undefined;
  let qualityDelta: number | undefined;

  if (primaryMetric !== undefined) {
    const metricDelta = Object.hasOwn(comparison.metricDeltas, primaryMetric)
      ? comparison.metricDeltas[primaryMetric]
      : undefined;

    if (metricDelta === undefined) {
      reasons.push(
        `${prefix}Primary metric "${primaryMetric}" was not found in comparison results.`,
      );
    } else {
      baselinePrimaryScore = metricDelta.baselineMeanScore ?? metricDelta.baselinePassRate;
      candidatePrimaryScore = metricDelta.candidateMeanScore ?? metricDelta.candidatePassRate;
      qualityDelta = metricQualityDelta(metricDelta);
    }
  } else {
    const entries = Object.entries(comparison.metricDeltas);

    if (entries.length === 0) {
      reasons.push(`${prefix}Evaluation produced no comparable metric deltas.`);
    } else if (entries.length === 1) {
      const [name, delta] = entries[0]!;
      primaryMetric = name;
      baselinePrimaryScore = delta.baselineMeanScore ?? delta.baselinePassRate;
      candidatePrimaryScore = delta.candidateMeanScore ?? delta.candidatePassRate;
      qualityDelta = metricQualityDelta(delta);
    } else {
      let sum = 0;

      for (const [, delta] of entries) {
        sum += metricQualityDelta(delta);
      }

      qualityDelta = sum / entries.length;
    }
  }

  if (qualityDelta !== undefined && qualityDelta < minQualityDelta) {
    reasons.push(
      `${prefix}Quality delta (${qualityDelta.toFixed(4)}) is below minQualityDelta (${minQualityDelta}).`,
    );
  }

  return {
    reasons,
    primaryMetric,
    baselinePrimaryScore,
    candidatePrimaryScore,
    qualityDelta,
  };
}

/** Default verification gate thresholds when not overridden by the user. */
export const DEFAULT_PROMOTION_POLICY: {
  readonly minQualityDelta: number;
  readonly maxRegressions: number;
  readonly scoreTolerance: number;
  readonly includeOptionalMetrics: boolean;
} = {
  minQualityDelta: 0,
  maxRegressions: 0,
  scoreTolerance: 0,
  includeOptionalMetrics: false,
};

/** Computes a deterministic fingerprint for an eval suite when none is supplied explicitly. */
export function computeSuiteFingerprint<
  EvalInput,
  EvalActual,
  EvalExpected,
  EvalMetrics extends readonly EvalMetric<EvalInput, EvalActual, unknown, EvalExpected, string>[],
>(
  options: RsiEvalGateOptions<
    unknown,
    Readonly<Record<string, CompletionModel>>,
    unknown,
    EvalInput,
    EvalActual,
    EvalExpected,
    EvalMetrics
  >,
): string {
  if (options.suiteFingerprint !== undefined && options.suiteFingerprint.trim().length > 0) {
    return options.suiteFingerprint;
  }

  const metricNames = options.suite.metrics.map((metric) => metric.name).sort();
  const caseIds = Array.isArray(options.suite.cases)
    ? options.suite.cases.map((testCase) => testCase.id).sort()
    : undefined;
  return createHash("sha256")
    .update(JSON.stringify({ name: options.suite.name, metricNames, caseIds }))
    .digest("hex")
    .slice(0, 16);
}

/** Runs `@anvia/core/evals` on champion and candidate revisions and enforces multi-objective gating. */
export async function evaluateCandidateRevision<
  Output,
  Models extends Readonly<Record<string, CompletionModel>>,
  ContextDocument,
  RetrievalKey extends string,
  EvalInput,
  EvalActual,
  EvalExpected,
  EvalMetrics extends readonly EvalMetric<EvalInput, EvalActual, unknown, EvalExpected, string>[],
>(input: {
  readonly harness: EvolvableAgentHarness<Output, Models, ContextDocument, RetrievalKey>;
  readonly baseline: HarnessRevision;
  readonly baselineConfig?: HarnessConfig | undefined;
  readonly candidate: HarnessRevision;
  readonly candidateConfig?: HarnessConfig | undefined;
  readonly evals: RsiEvalGateOptions<
    Output,
    Models,
    ContextDocument,
    EvalInput,
    EvalActual,
    EvalExpected,
    EvalMetrics
  >;
  readonly replayRuns?: readonly RsiRunRecord[] | undefined;
  readonly baselineCache: Map<string, CachedBaseline<EvalInput, EvalActual, EvalExpected>>;
  readonly replayBaselineCache?:
    | Map<string, CachedBaseline<string, RsiReplayTargetOutput, RsiReplayExpected>>
    | undefined;
  readonly onProgress?: RsiEvolveProgressCallback | undefined;
  readonly abortSignal?: AbortSignal | undefined;
  readonly now: () => Date;
  readonly idGenerator: () => string;
}): Promise<RsiEvalReceipt> {
  const baselineConfig = input.baselineConfig ?? input.baseline.config;
  const candidateConfig = input.candidateConfig ?? input.candidate.config;
  const scopeKey = input.candidate.scopeKey;
  const effectiveSignal = combineAbortSignals(input.evals.suite.signal, input.abortSignal);
  const staticSuiteName = input.evals.suite.name;
  const initialStaticTotal = Array.isArray(input.evals.suite.cases)
    ? input.evals.suite.cases.length
    : 0;
  const composeStaticProgress = (
    target: "baseline" | "candidate",
  ):
    | ((event: EvalProgressEvent<EvalInput, EvalActual, EvalExpected>) => Promise<void>)
    | undefined => {
    const userOnProgress = input.evals.suite.onProgress;

    if (userOnProgress === undefined && input.onProgress === undefined) {
      return undefined;
    }

    return async (event) => {
      if (userOnProgress !== undefined) {
        await userOnProgress(event);
      }

      if (event.type === "case-complete") {
        await emitEvalProgress(input.onProgress, {
          phase: "evaluating_static",
          agentId: input.harness.id,
          scopeKey,
          championRevisionId: input.baseline.id,
          candidateRevisionId: input.candidate.id,
          target,
          suiteName: event.suiteName,
          completed: event.completedCases,
          total: event.totalCases,
          caseId: event.result.case.id,
        });
      }
    };
  };
  const suiteFingerprint = computeSuiteFingerprint(
    input.evals as unknown as RsiEvalGateOptions<
      unknown,
      Readonly<Record<string, CompletionModel>>,
      unknown,
      EvalInput,
      EvalActual,
      EvalExpected,
      EvalMetrics
    >,
  );
  const isolation = input.evals.isolation;
  const canCacheStaticBaseline =
    isolation?.onBlockedTool === undefined && isolation?.transformTools === undefined;
  const isolationFingerprint =
    isolation === undefined
      ? ""
      : createHash("sha256")
          .update(
            JSON.stringify({
              disableMcpServers: resolveDisableMcpServers(isolation),
              disableMemory: isolation.disableMemory,
              disableLiveTools: isolation.disableLiveTools,
              allowLiveTools:
                isolation.allowLiveTools !== undefined
                  ? [...isolation.allowLiveTools].sort()
                  : undefined,
              allowProviderTools: isolation.allowProviderTools,
              bypassApproval: isolation.bypassApproval,
            }),
          )
          .digest("hex")
          .slice(0, 12);
  const baselineConfigHash = createHash("sha256")
    .update(JSON.stringify(baselineConfig))
    .digest("hex")
    .slice(0, 12);
  const cacheKey = `${input.baseline.id}:${baselineConfigHash}:${suiteFingerprint}:${isolationFingerprint}`;
  let cachedBaseline = canCacheStaticBaseline ? input.baselineCache.get(cacheKey) : undefined;

  if (cachedBaseline === undefined) {
    await emitEvalProgress(input.onProgress, {
      phase: "evaluating_static",
      agentId: input.harness.id,
      scopeKey,
      championRevisionId: input.baseline.id,
      candidateRevisionId: input.candidate.id,
      target: "baseline",
      suiteName: staticSuiteName,
      completed: 0,
      total: initialStaticTotal,
    });
    const baselineCounter = createEvalUsageCounter();
    const baselineAgent = input.harness.buildAgent(
      baselineConfig,
      buildStaticEvalOverrides(baselineCounter.observer, isolation),
    );
    const baselineTarget = input.evals.createTarget(baselineAgent, input.baseline);
    const baselineSuiteOptions = {
      ...input.evals.suite,
      target: baselineTarget,
      signal: effectiveSignal,
      onProgress: composeStaticProgress("baseline"),
    } as RunEvalSuiteOptions<EvalInput, EvalActual, EvalExpected, EvalMetrics>;
    const result = await runEvalSuite(baselineSuiteOptions);
    cachedBaseline = {
      result,
      observedTokens: baselineCounter.getTotalTokens(),
    };

    if (canCacheStaticBaseline) {
      if (input.baselineCache.size >= MAX_BASELINE_CACHE_ENTRIES) {
        const oldestKey = input.baselineCache.keys().next().value;

        if (oldestKey !== undefined) {
          input.baselineCache.delete(oldestKey);
        }
      }

      input.baselineCache.set(cacheKey, cachedBaseline);
    }
  } else {
    const cachedCount = cachedBaseline.result.cases.total;
    await emitEvalProgress(input.onProgress, {
      phase: "evaluating_static",
      agentId: input.harness.id,
      scopeKey,
      championRevisionId: input.baseline.id,
      candidateRevisionId: input.candidate.id,
      target: "baseline",
      suiteName: staticSuiteName,
      completed: cachedCount,
      total: cachedCount,
      cached: true,
    });
  }

  const baselineResult = cachedBaseline.result;
  await emitEvalProgress(input.onProgress, {
    phase: "evaluating_static",
    agentId: input.harness.id,
    scopeKey,
    championRevisionId: input.baseline.id,
    candidateRevisionId: input.candidate.id,
    target: "candidate",
    suiteName: staticSuiteName,
    completed: 0,
    total: baselineResult.cases.total,
  });
  const candidateCounter = createEvalUsageCounter();
  const candidateAgent = input.harness.buildAgent(
    candidateConfig,
    buildStaticEvalOverrides(candidateCounter.observer, isolation),
  );
  const candidateTarget = input.evals.createTarget(candidateAgent, input.candidate);
  const candidateSuiteOptions = {
    ...input.evals.suite,
    target: candidateTarget,
    signal: effectiveSignal,
    onProgress: composeStaticProgress("candidate"),
  } as RunEvalSuiteOptions<EvalInput, EvalActual, EvalExpected, EvalMetrics>;
  const candidateResult = await runEvalSuite(candidateSuiteOptions);

  const policy: RsiPromotionPolicy = input.evals.gate ?? {};
  const scoreTolerance = policy.scoreTolerance ?? DEFAULT_PROMOTION_POLICY.scoreTolerance;
  const includeOptionalMetrics =
    policy.includeOptionalMetrics ?? DEFAULT_PROMOTION_POLICY.includeOptionalMetrics;

  const comparison = compareEvalResults(
    baselineResult as EvalSuiteResult<unknown, unknown, unknown>,
    candidateResult as EvalSuiteResult<unknown, unknown, unknown>,
    {
      scoreTolerance,
      includeOptionalMetrics,
    },
  );

  const suiteEvaluation = evaluateComparisonAgainstPolicy(comparison, policy);
  const reasons = [...suiteEvaluation.reasons];

  const baselineTokens =
    baselineResult.usage.target.totalTokens > 0
      ? baselineResult.usage.target.totalTokens
      : cachedBaseline.observedTokens;
  const candidateTokens =
    candidateResult.usage.target.totalTokens > 0
      ? candidateResult.usage.target.totalTokens
      : candidateCounter.getTotalTokens();
  const staticCostGate = evaluateCostGate({
    baselineCost: baselineResult.cost?.total,
    candidateCost: candidateResult.cost?.total,
    baselineTokens,
    candidateTokens,
    policy,
  });
  const costRatio = staticCostGate.costRatio;

  if (staticCostGate.reason !== undefined) {
    reasons.push(staticCostGate.reason);
  }

  let latencyRatio: number | undefined;

  if (baselineResult.durationMs > 0) {
    latencyRatio = candidateResult.durationMs / baselineResult.durationMs;
  }

  if (
    policy.maxLatencyRatio !== undefined &&
    latencyRatio !== undefined &&
    latencyRatio > policy.maxLatencyRatio
  ) {
    reasons.push(
      `Latency ratio (${latencyRatio.toFixed(3)}) exceeded maxLatencyRatio (${policy.maxLatencyRatio}).`,
    );
  }

  let replaySummary: RsiEvalReplaySummary | undefined;

  if (input.evals.replay?.enabled === true) {
    const rawReplayRuns = input.replayRuns ?? [];
    const replayCases = buildReplayEvalCases(rawReplayRuns, {
      maxCases: input.evals.replay.maxCases,
      includeTruncatedTraces: input.evals.replay.includeTruncatedTraces,
    });

    if (replayCases.length === 0) {
      let skipReason: string;

      if (input.evals.replay.maxCases !== undefined && input.evals.replay.maxCases <= 0) {
        skipReason = `Replay gate: Enabled but maxCases (${input.evals.replay.maxCases}) prevented any replay cases from running.`;
      } else if (rawReplayRuns.length === 0) {
        skipReason = "Replay gate: Enabled but no failing runs were available for replay.";
      } else {
        skipReason = `Replay gate: Enabled but none of the ${rawReplayRuns.length} candidate run(s) had a replayable trace.`;
      }

      const requireCases = input.evals.replay.requireCases ?? true;

      if (requireCases) {
        replaySummary = {
          caseCount: 0,
          runIds: [],
          verdict: "failed",
          skipped: true,
          reasons: [skipReason],
        };
        reasons.push(skipReason);
      } else {
        replaySummary = {
          caseCount: 0,
          runIds: [],
          verdict: "skipped",
          skipped: true,
          reasons: [skipReason],
        };
      }
    } else {
      const runsById = new Map<string, RsiRunRecord>();

      for (const run of rawReplayRuns) {
        runsById.set(run.runId, run);
      }

      const replayMetrics: readonly EvalMetric<
        string,
        RsiReplayTargetOutput,
        unknown,
        RsiReplayExpected,
        string
      >[] = input.evals.replay.metrics ?? [
        createReplayHealthMetric(),
        createReplayToolHygieneMetric(),
      ];

      const replayRunIds = replayCases.map((testCase) => testCase.expected!.originalRunId);
      const sharedReplaySuiteOptions = {
        concurrency: input.evals.suite.concurrency,
        targetConcurrency: input.evals.suite.targetConcurrency,
        metricConcurrency: input.evals.suite.metricConcurrency,
        caseTimeoutMs: input.evals.suite.caseTimeoutMs,
        signal: effectiveSignal,
      };
      const stub = input.evals.replay.stub;
      const canCacheReplayBaseline =
        input.replayBaselineCache !== undefined && stub?.fallback === undefined;
      const replayRunFingerprint = createHash("sha256")
        .update(
          JSON.stringify({
            suiteName: input.evals.suite.name,
            runIds: replayRunIds,
            metricNames: replayMetrics.map((metric) => metric.name),
            matchMode: stub?.matchMode,
            reuseMatched: stub?.reuseMatched,
            parseJsonResults: stub?.parseJsonResults,
            bypassApproval: stub?.bypassApproval,
            onUnmatched: stub?.onUnmatched,
            allowLiveTools:
              stub?.allowLiveTools !== undefined ? [...stub.allowLiveTools].sort() : undefined,
            allowProviderTools: stub?.allowProviderTools,
          }),
        )
        .digest("hex")
        .slice(0, 16);
      const replayCacheKey = `${input.baseline.id}:${baselineConfigHash}:${replayRunFingerprint}`;
      let cachedBaselineReplay = canCacheReplayBaseline
        ? input.replayBaselineCache.get(replayCacheKey)
        : undefined;

      const replaySuiteName = `${input.evals.suite.name}:replay`;
      const makeReplayProgress = (
        target: "baseline" | "candidate",
      ):
        | ((
            event: EvalProgressEvent<string, RsiReplayTargetOutput, RsiReplayExpected>,
          ) => Promise<void>)
        | undefined => {
        if (input.onProgress === undefined) return undefined;

        return async (event) => {
          if (event.type === "case-complete") {
            await emitEvalProgress(input.onProgress, {
              phase: "evaluating_replay",
              agentId: input.harness.id,
              scopeKey,
              championRevisionId: input.baseline.id,
              candidateRevisionId: input.candidate.id,
              target,
              suiteName: event.suiteName,
              completed: event.completedCases,
              total: event.totalCases,
              caseId: event.result.case.id,
              runId: event.result.case.expected?.originalRunId,
            });
          }
        };
      };

      if (cachedBaselineReplay === undefined) {
        await emitEvalProgress(input.onProgress, {
          phase: "evaluating_replay",
          agentId: input.harness.id,
          scopeKey,
          championRevisionId: input.baseline.id,
          candidateRevisionId: input.candidate.id,
          target: "baseline",
          suiteName: replaySuiteName,
          completed: 0,
          total: replayCases.length,
        });
        const baselineReplayCounter = createEvalUsageCounter();
        const baselineReplayTarget = createTraceReplayTarget({
          harness: input.harness,
          config: baselineConfig,
          runsById,
          stub,
          observer: baselineReplayCounter.observer,
        });
        const baselineReplaySuiteOptions: RunEvalSuiteOptions<
          string,
          RsiReplayTargetOutput,
          RsiReplayExpected,
          typeof replayMetrics
        > = {
          ...sharedReplaySuiteOptions,
          name: replaySuiteName,
          cases: replayCases,
          metrics: replayMetrics,
          target: baselineReplayTarget,
        };
        const baselineReplayProgress = makeReplayProgress("baseline");

        if (baselineReplayProgress !== undefined) {
          baselineReplaySuiteOptions.onProgress = baselineReplayProgress;
        }

        const baselineReplaySuiteResult = await runEvalSuite(baselineReplaySuiteOptions);
        cachedBaselineReplay = {
          result: baselineReplaySuiteResult,
          observedTokens: baselineReplayCounter.getTotalTokens(),
        };

        if (canCacheReplayBaseline) {
          if (input.replayBaselineCache.size >= MAX_BASELINE_CACHE_ENTRIES) {
            const oldestKey = input.replayBaselineCache.keys().next().value;

            if (oldestKey !== undefined) {
              input.replayBaselineCache.delete(oldestKey);
            }
          }

          input.replayBaselineCache.set(replayCacheKey, cachedBaselineReplay);
        }
      } else {
        await emitEvalProgress(input.onProgress, {
          phase: "evaluating_replay",
          agentId: input.harness.id,
          scopeKey,
          championRevisionId: input.baseline.id,
          candidateRevisionId: input.candidate.id,
          target: "baseline",
          suiteName: replaySuiteName,
          completed: replayCases.length,
          total: replayCases.length,
          cached: true,
        });
      }

      const baselineReplayResult = cachedBaselineReplay.result;
      await emitEvalProgress(input.onProgress, {
        phase: "evaluating_replay",
        agentId: input.harness.id,
        scopeKey,
        championRevisionId: input.baseline.id,
        candidateRevisionId: input.candidate.id,
        target: "candidate",
        suiteName: replaySuiteName,
        completed: 0,
        total: replayCases.length,
      });
      const candidateReplayCounter = createEvalUsageCounter();
      const candidateReplayTarget = createTraceReplayTarget({
        harness: input.harness,
        config: candidateConfig,
        runsById,
        stub: input.evals.replay.stub,
        observer: candidateReplayCounter.observer,
      });

      const candidateReplaySuiteOptions: RunEvalSuiteOptions<
        string,
        RsiReplayTargetOutput,
        RsiReplayExpected,
        typeof replayMetrics
      > = {
        ...sharedReplaySuiteOptions,
        name: replaySuiteName,
        cases: replayCases,
        metrics: replayMetrics,
        target: candidateReplayTarget,
      };
      const candidateReplayProgress = makeReplayProgress("candidate");

      if (candidateReplayProgress !== undefined) {
        candidateReplaySuiteOptions.onProgress = candidateReplayProgress;
      }

      const candidateReplayResult = await runEvalSuite(candidateReplaySuiteOptions);

      const replayPolicy: RsiPromotionPolicy = input.evals.replay.gate ?? {};
      const replayComparison = compareEvalResults(
        baselineReplayResult as EvalSuiteResult<unknown, unknown, unknown>,
        candidateReplayResult as EvalSuiteResult<unknown, unknown, unknown>,
        {
          scoreTolerance: replayPolicy.scoreTolerance ?? DEFAULT_PROMOTION_POLICY.scoreTolerance,
          includeOptionalMetrics:
            replayPolicy.includeOptionalMetrics ?? DEFAULT_PROMOTION_POLICY.includeOptionalMetrics,
        },
      );

      const replayEvaluation = evaluateComparisonAgainstPolicy(
        replayComparison,
        replayPolicy,
        "Replay gate: ",
      );
      const replayReasons = [...replayEvaluation.reasons];

      const baseReplayTokens =
        baselineReplayResult.usage.target.totalTokens > 0
          ? baselineReplayResult.usage.target.totalTokens
          : cachedBaselineReplay.observedTokens;
      const candReplayTokens =
        candidateReplayResult.usage.target.totalTokens > 0
          ? candidateReplayResult.usage.target.totalTokens
          : candidateReplayCounter.getTotalTokens();
      const replayCostGate = evaluateCostGate({
        baselineCost: baselineReplayResult.cost?.total,
        candidateCost: candidateReplayResult.cost?.total,
        baselineTokens: baseReplayTokens,
        candidateTokens: candReplayTokens,
        policy: replayPolicy,
        prefix: "Replay gate: ",
      });

      if (replayCostGate.reason !== undefined) {
        replayReasons.push(replayCostGate.reason);
      }

      if (replayPolicy.maxLatencyRatio !== undefined && baselineReplayResult.durationMs > 0) {
        const replayLatencyRatio =
          candidateReplayResult.durationMs / baselineReplayResult.durationMs;

        if (replayLatencyRatio > replayPolicy.maxLatencyRatio) {
          replayReasons.push(
            `Replay gate: Latency ratio (${replayLatencyRatio.toFixed(3)}) exceeded maxLatencyRatio (${replayPolicy.maxLatencyRatio}).`,
          );
        }
      }

      replaySummary = {
        caseCount: replayCases.length,
        runIds: replayRunIds,
        verdict: replayReasons.length === 0 ? "passed" : "failed",
        reasons: replayReasons,
        qualityDelta: replayEvaluation.qualityDelta,
        comparison: replayComparison,
      };
      reasons.push(...replayReasons);
    }
  }

  return {
    id: input.idGenerator(),
    agentId: input.harness.id,
    revisionId: input.candidate.id,
    baselineRevisionId: input.baseline.id,
    suiteFingerprint,
    verdict: reasons.length === 0 ? "passed" : "failed",
    reasons,
    primaryMetric: suiteEvaluation.primaryMetric,
    baselinePrimaryScore: suiteEvaluation.baselinePrimaryScore,
    candidatePrimaryScore: suiteEvaluation.candidatePrimaryScore,
    qualityDelta: suiteEvaluation.qualityDelta,
    costRatio,
    latencyRatio,
    comparison,
    replay: replaySummary,
    createdAt: input.now().toISOString(),
  };
}
