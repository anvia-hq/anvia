import { createHash } from "node:crypto";
import type {
  RolloutState,
  RsiRevisionMetrics,
  RsiRunRecord,
  RsiRunRole,
  RsiSignalRecord,
} from "../types.js";

/** Deterministically maps a routing key to `[0, 1)` for sticky canary traffic splits. */
export function routingBucket(agentId: string, routingKey: string): number {
  const digest = createHash("sha256").update(`${agentId}:${routingKey}`).digest();
  const value = digest.readUInt32BE(0);
  return value / 0x100000000;
}

/** Resolves whether a request should be routed to the champion or canary revision. */
export function selectRolloutTarget(
  rollout: RolloutState,
  routingKey: string,
): { readonly revisionId: string; readonly role: RsiRunRole } {
  if (rollout.canaryId === undefined || rollout.canaryWeight <= 0) {
    return { revisionId: rollout.championId, role: "champion" };
  }

  if (rollout.canaryWeight >= 1) {
    return { revisionId: rollout.canaryId, role: "canary" };
  }

  const bucketKey =
    rollout.scopeKey === undefined ? rollout.agentId : `${rollout.agentId}:${rollout.scopeKey}`;
  const bucket = routingBucket(bucketKey, routingKey);

  if (bucket < rollout.canaryWeight) {
    return { revisionId: rollout.canaryId, role: "canary" };
  }

  return { revisionId: rollout.championId, role: "champion" };
}

/** Computes aggregate health metrics for a revision from its recorded runs and signals. */
export function computeRevisionMetrics(
  revisionId: string,
  runs: readonly RsiRunRecord[],
  signals: readonly RsiSignalRecord[],
  negativeFeedbackThreshold = 0.5,
): RsiRevisionMetrics {
  const totalRuns = runs.length;
  let failedRuns = 0;
  let blockedRuns = 0;
  let durationTotal = 0;
  let tokenTotal = 0;
  let costTotal = 0;
  let costCount = 0;

  for (const run of runs) {
    if (run.status === "failed") {
      failedRuns += 1;
    }

    if (run.status === "blocked") {
      blockedRuns += 1;
    }

    durationTotal += run.durationMs;
    tokenTotal += run.usage.totalTokens;

    if (run.estimatedCost !== undefined) {
      costTotal += run.estimatedCost;
      costCount += 1;
    }
  }

  let feedbackCount = 0;
  let negativeFeedbackCount = 0;
  let feedbackScoreTotal = 0;

  for (const signal of signals) {
    if (signal.kind !== "feedback" && signal.kind !== "judge") continue;

    if (signal.score === undefined) continue;

    feedbackCount += 1;
    feedbackScoreTotal += signal.score;

    if (signal.score < negativeFeedbackThreshold) {
      negativeFeedbackCount += 1;
    }
  }

  return {
    revisionId,
    totalRuns,
    failedRuns,
    blockedRuns,
    errorRate: totalRuns > 0 ? failedRuns / totalRuns : 0,
    guardrailBlockRate: totalRuns > 0 ? blockedRuns / totalRuns : 0,
    feedbackCount,
    negativeFeedbackCount,
    negativeFeedbackRate: feedbackCount > 0 ? negativeFeedbackCount / feedbackCount : 0,
    meanFeedbackScore: feedbackCount > 0 ? feedbackScoreTotal / feedbackCount : undefined,
    meanDurationMs: totalRuns > 0 ? durationTotal / totalRuns : 0,
    meanTokens: totalRuns > 0 ? tokenTotal / totalRuns : 0,
    meanCost: costCount > 0 ? costTotal / costCount : undefined,
  };
}
