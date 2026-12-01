import { createHash } from "node:crypto";
import type { CompletionModel } from "@anvia/core/completion";
import {
  compareEvalResults,
  runEvalSuite,
  type EvalComparisonResult,
  type EvalMetric,
  type EvalSuiteResult,
  type RunEvalSuiteOptions,
} from "@anvia/core/evals";
import type { AgentObserver } from "@anvia/core/observability";
import {
  buildReplayEvalCases,
  createReplayHealthMetric,
  createReplayToolHygieneMetric,
  createTraceReplayTarget,
} from "../replay/trace-replay.js";
import type {
  EvolvableAgentHarness,
  HarnessConfig,
  HarnessRevision,
  RsiEvalGateOptions,
  RsiEvalReceipt,
  RsiEvalReplaySummary,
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
  readonly now: () => Date;
  readonly idGenerator: () => string;
}): Promise<RsiEvalReceipt> {
  const baselineConfig = input.baselineConfig ?? input.baseline.config;
  const candidateConfig = input.candidateConfig ?? input.candidate.config;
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
  const baselineConfigHash = createHash("sha256")
    .update(JSON.stringify(baselineConfig))
    .digest("hex")
    .slice(0, 12);
  const cacheKey = `${input.baseline.id}:${baselineConfigHash}:${suiteFingerprint}`;
  let cachedBaseline = input.baselineCache.get(cacheKey);

  if (cachedBaseline === undefined) {
    const baselineCounter = createEvalUsageCounter();
    const baselineAgent = input.harness.buildAgent(baselineConfig, {
      observability: { observers: { rsiEvalUsage: baselineCounter.observer } },
    });
    const baselineTarget = input.evals.createTarget(baselineAgent, input.baseline);
    const baselineSuiteOptions = {
      ...input.evals.suite,
      target: baselineTarget,
    } as RunEvalSuiteOptions<EvalInput, EvalActual, EvalExpected, EvalMetrics>;
    const result = await runEvalSuite(baselineSuiteOptions);
    cachedBaseline = {
      result,
      observedTokens: baselineCounter.getTotalTokens(),
    };

    if (input.baselineCache.size >= MAX_BASELINE_CACHE_ENTRIES) {
      const oldestKey = input.baselineCache.keys().next().value;

      if (oldestKey !== undefined) {
        input.baselineCache.delete(oldestKey);
      }
    }

    input.baselineCache.set(cacheKey, cachedBaseline);
  }

  const baselineResult = cachedBaseline.result;
  const candidateCounter = createEvalUsageCounter();
  const candidateAgent = input.harness.buildAgent(candidateConfig, {
    observability: { observers: { rsiEvalUsage: candidateCounter.observer } },
  });
  const candidateTarget = input.evals.createTarget(candidateAgent, input.candidate);
  const candidateSuiteOptions = {
    ...input.evals.suite,
    target: candidateTarget,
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

  let costRatio: number | undefined;
  const baselineCost = baselineResult.cost?.total;
  const candidateCost = candidateResult.cost?.total;

  if (baselineCost !== undefined && baselineCost > 0 && candidateCost !== undefined) {
    costRatio = candidateCost / baselineCost;
  } else {
    const baselineTokens =
      baselineResult.usage.target.totalTokens > 0
        ? baselineResult.usage.target.totalTokens
        : cachedBaseline.observedTokens;
    const candidateTokens =
      candidateResult.usage.target.totalTokens > 0
        ? candidateResult.usage.target.totalTokens
        : candidateCounter.getTotalTokens();

    if (baselineTokens > 0) {
      costRatio = candidateTokens / baselineTokens;
    }
  }

  if (
    policy.maxCostRatio !== undefined &&
    costRatio !== undefined &&
    costRatio > policy.maxCostRatio
  ) {
    reasons.push(
      `Cost ratio (${costRatio.toFixed(3)}) exceeded maxCostRatio (${policy.maxCostRatio}).`,
    );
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

  if (
    input.evals.replay?.enabled === true &&
    input.replayRuns !== undefined &&
    input.replayRuns.length > 0
  ) {
    const replayCases = buildReplayEvalCases(input.replayRuns, {
      maxCases: input.evals.replay.maxCases,
      includeTruncatedTraces: input.evals.replay.includeTruncatedTraces,
    });

    if (replayCases.length > 0) {
      const runsById = new Map<string, RsiRunRecord>();

      for (const run of input.replayRuns) {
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

      const baselineReplayCounter = createEvalUsageCounter();
      const candidateReplayCounter = createEvalUsageCounter();
      const baselineReplayTarget = createTraceReplayTarget({
        harness: input.harness,
        config: baselineConfig,
        runsById,
        stub: input.evals.replay.stub,
        observer: baselineReplayCounter.observer,
      });
      const candidateReplayTarget = createTraceReplayTarget({
        harness: input.harness,
        config: candidateConfig,
        runsById,
        stub: input.evals.replay.stub,
        observer: candidateReplayCounter.observer,
      });

      const baselineReplayResult = await runEvalSuite({
        name: `${input.evals.suite.name}:replay`,
        cases: replayCases,
        metrics: replayMetrics,
        target: baselineReplayTarget,
      });
      const candidateReplayResult = await runEvalSuite({
        name: `${input.evals.suite.name}:replay`,
        cases: replayCases,
        metrics: replayMetrics,
        target: candidateReplayTarget,
      });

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

      let replayCostRatio: number | undefined;
      const baseReplayCost = baselineReplayResult.cost?.total;
      const candReplayCost = candidateReplayResult.cost?.total;

      if (baseReplayCost !== undefined && baseReplayCost > 0 && candReplayCost !== undefined) {
        replayCostRatio = candReplayCost / baseReplayCost;
      } else {
        const baseReplayTokens =
          baselineReplayResult.usage.target.totalTokens > 0
            ? baselineReplayResult.usage.target.totalTokens
            : baselineReplayCounter.getTotalTokens();
        const candReplayTokens =
          candidateReplayResult.usage.target.totalTokens > 0
            ? candidateReplayResult.usage.target.totalTokens
            : candidateReplayCounter.getTotalTokens();

        if (baseReplayTokens > 0) {
          replayCostRatio = candReplayTokens / baseReplayTokens;
        }
      }

      if (
        replayPolicy.maxCostRatio !== undefined &&
        replayCostRatio !== undefined &&
        replayCostRatio > replayPolicy.maxCostRatio
      ) {
        replayReasons.push(
          `Replay gate: Cost ratio (${replayCostRatio.toFixed(3)}) exceeded maxCostRatio (${replayPolicy.maxCostRatio}).`,
        );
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
        runIds: replayCases.map((testCase) => testCase.expected!.originalRunId),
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
