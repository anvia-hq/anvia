import type {
  RolloutCheckResult,
  RolloutState,
  RsiCanaryOptions,
  RsiRevisionMetrics,
  RsiRollbackThresholds,
} from "../types.js";

const DEFAULT_STAGES: readonly number[] = [0.1, 0.5, 1.0];
const DEFAULT_MIN_RUNS_PER_STAGE = 20;
const DEFAULT_MIN_STAGE_DURATION_MS = 0;

/** Evaluates live canary health against circuit-breaker thresholds and stage advancement rules. */
export function decideCanaryTransition(input: {
  readonly rollout: RolloutState;
  readonly canaryMetrics: RsiRevisionMetrics;
  readonly championMetrics: RsiRevisionMetrics;
  readonly canary?: RsiCanaryOptions | undefined;
  readonly rollbackOn?: RsiRollbackThresholds | undefined;
  readonly now: Date;
}): RolloutCheckResult {
  const { rollout, canaryMetrics, championMetrics, rollbackOn } = input;

  if (rollout.canaryId === undefined) {
    return { action: "noop", reason: "No active canary rollout." };
  }

  const minRunsBeforeRollback = rollbackOn?.minRunsBeforeRollback ?? 1;
  const breachReasons: string[] = [];

  if (canaryMetrics.totalRuns >= minRunsBeforeRollback && rollbackOn !== undefined) {
    if (
      rollbackOn.maxErrorRate !== undefined &&
      canaryMetrics.errorRate > rollbackOn.maxErrorRate
    ) {
      breachReasons.push(
        `Canary errorRate (${canaryMetrics.errorRate.toFixed(3)}) exceeded maxErrorRate (${rollbackOn.maxErrorRate}).`,
      );
    }

    if (
      rollbackOn.maxGuardrailBlockRate !== undefined &&
      canaryMetrics.guardrailBlockRate > rollbackOn.maxGuardrailBlockRate
    ) {
      breachReasons.push(
        `Canary guardrailBlockRate (${canaryMetrics.guardrailBlockRate.toFixed(3)}) exceeded maxGuardrailBlockRate (${rollbackOn.maxGuardrailBlockRate}).`,
      );
    }

    if (
      rollbackOn.maxNegativeFeedbackRate !== undefined &&
      canaryMetrics.feedbackCount > 0 &&
      canaryMetrics.negativeFeedbackRate > rollbackOn.maxNegativeFeedbackRate
    ) {
      breachReasons.push(
        `Canary negativeFeedbackRate (${canaryMetrics.negativeFeedbackRate.toFixed(3)}) exceeded maxNegativeFeedbackRate (${rollbackOn.maxNegativeFeedbackRate}).`,
      );
    }

    if (rollbackOn.maxCostRatio !== undefined) {
      const ratio = computeCostRatio(canaryMetrics, championMetrics);

      if (ratio !== undefined && ratio > rollbackOn.maxCostRatio) {
        breachReasons.push(
          `Canary cost ratio (${ratio.toFixed(3)}) exceeded maxCostRatio (${rollbackOn.maxCostRatio}).`,
        );
      }
    }
  }

  if (breachReasons.length > 0) {
    return {
      action: "rolled_back",
      revisionId: rollout.canaryId,
      championId: rollout.championId,
      reasons: breachReasons,
    };
  }

  const stages = input.canary?.stages ?? DEFAULT_STAGES;
  const minRunsPerStage = input.canary?.minRunsPerStage ?? DEFAULT_MIN_RUNS_PER_STAGE;
  const minStageDurationMs = input.canary?.minStageDurationMs ?? DEFAULT_MIN_STAGE_DURATION_MS;

  if (canaryMetrics.totalRuns < minRunsPerStage) {
    return {
      action: "noop",
      reason: `Canary has ${canaryMetrics.totalRuns}/${minRunsPerStage} runs in stage ${rollout.stageIndex}.`,
    };
  }

  if (rollout.stageStartedAt !== undefined && minStageDurationMs > 0) {
    const elapsedMs = input.now.getTime() - new Date(rollout.stageStartedAt).getTime();

    if (elapsedMs < minStageDurationMs) {
      return {
        action: "noop",
        reason: `Canary stage ${rollout.stageIndex} elapsed ${elapsedMs}ms < minStageDurationMs (${minStageDurationMs}ms).`,
      };
    }
  }

  const nextStageIndex = rollout.stageIndex + 1;

  if (nextStageIndex >= stages.length || stages[nextStageIndex]! >= 1) {
    return {
      action: "promoted",
      revisionId: rollout.canaryId,
    };
  }

  return {
    action: "advanced",
    revisionId: rollout.canaryId,
    stageIndex: nextStageIndex,
    weight: stages[nextStageIndex]!,
  };
}

function computeCostRatio(
  canary: RsiRevisionMetrics,
  champion: RsiRevisionMetrics,
): number | undefined {
  if (canary.meanCost !== undefined && champion.meanCost !== undefined && champion.meanCost > 0) {
    return canary.meanCost / champion.meanCost;
  }

  if (champion.meanTokens > 0 && canary.meanTokens > 0) {
    return canary.meanTokens / champion.meanTokens;
  }

  return undefined;
}
