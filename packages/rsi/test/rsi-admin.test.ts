import type { Usage } from "@anvia/core/completion";
import { describe, expect, it } from "vitest";
import {
  RsiBoundsError,
  RsiStateError,
  buildScopedLockKey,
  createInMemoryRsiStore,
  createRsiAdmin,
} from "../src/index.js";

function makeUsage(totalTokens = 100): Usage {
  return {
    inputTokens: Math.floor(totalTokens * 0.7),
    outputTokens: totalTokens - Math.floor(totalTokens * 0.7),
    totalTokens,
    cachedInputTokens: 0,
    cacheCreationInputTokens: 0,
  };
}

describe("createRsiAdmin() lightweight control-plane client", () => {
  it("handles unbootstrapped agents gracefully without requiring a model or harness", async () => {
    const store = createInMemoryRsiStore();
    const admin = createRsiAdmin({
      agentId: "support-agent",
      store,
      minFailedRunsToTrigger: 3,
    });

    expect(await admin.getRollout()).toBeUndefined();
    expect(await admin.listRollouts()).toEqual([]);
    expect(await admin.listRevisions()).toEqual([]);
    expect(await admin.getEvolveReadiness()).toEqual({
      failingRunCount: 0,
      minFailedRuns: 3,
      ready: false,
    });
    expect((await admin.checkRollouts()).action).toBe("noop");
    await expect(admin.pause()).rejects.toThrow(RsiStateError);
    await expect(admin.rollback()).rejects.toThrow(RsiStateError);
  });

  it("rejects blank or NUL agentId", () => {
    const store = createInMemoryRsiStore();
    expect(() => createRsiAdmin({ agentId: "   ", store })).toThrow(RsiBoundsError);
    expect(() => createRsiAdmin({ agentId: "bad\u0000id", store })).toThrow(RsiBoundsError);
  });

  it("supports reads, diffs, feedback dedup, lineage readiness, rollout transitions, and reconciliation", async () => {
    let clock = new Date("2026-12-01T10:00:00.000Z");
    const store = createInMemoryRsiStore();
    const admin = createRsiAdmin({
      agentId: "admin-agent",
      store,
      minFailedRunsToTrigger: 2,
      rollout: {
        canary: { stages: [0.25, 1.0], minRunsPerStage: 2, minStageDurationMs: 0 },
      },
      now: () => clock,
    });

    await store.putRevision({
      id: "rev_1",
      agentId: "admin-agent",
      skeletonHash: "hash-1",
      config: { instructions: "V1 instructions." },
      rationale: "Initial baseline.",
      evidenceRunIds: [],
      status: "superseded",
      createdAt: "2026-12-01T08:00:00.000Z",
      updatedAt: "2026-12-01T08:30:00.000Z",
    });
    await store.putRevision({
      id: "rev_2",
      agentId: "admin-agent",
      parentId: "rev_1",
      skeletonHash: "hash-1",
      config: { instructions: "V2 instructions with rule." },
      rationale: "Manual operating rule edit.",
      evidenceRunIds: [],
      status: "active",
      createdAt: "2026-12-01T08:30:00.000Z",
      updatedAt: "2026-12-01T08:30:00.000Z",
    });
    await store.putRollout({
      agentId: "admin-agent",
      championId: "rev_2",
      canaryWeight: 0,
      stageIndex: 0,
      paused: false,
      updatedAt: "2026-12-01T08:30:00.000Z",
    });

    await store.putRun({
      runId: "run_v1_fail",
      memoryRunId: "core_run_1",
      agentId: "admin-agent",
      revisionId: "rev_1",
      role: "champion",
      status: "completed",
      prompt: "Help me",
      outputText: "Bad answer",
      turns: 1,
      maxTurns: 4,
      durationMs: 120,
      usage: makeUsage(200),
      toolSteps: [],
      createdAt: "2026-12-01T08:10:00.000Z",
    });
    await store.putRun({
      runId: "run_v2_fail",
      memoryRunId: "core_run_2",
      agentId: "admin-agent",
      revisionId: "rev_2",
      role: "champion",
      status: "failed",
      prompt: "Help again",
      outputText: "",
      errorMessage: "Timeout",
      turns: 1,
      maxTurns: 4,
      durationMs: 250,
      usage: makeUsage(150),
      toolSteps: [],
      createdAt: "2026-12-01T09:00:00.000Z",
    });

    const feedbackFirst = await admin.recordFeedback("run_v1_fail", {
      score: 0.2,
      comment: "Wrong info",
    });
    const feedbackUpdated = await admin.recordFeedback("run_v1_fail", {
      score: 0.1,
      comment: "Updated rating",
    });
    expect(feedbackFirst.id).toBe("feedback:run_v1_fail");
    expect(feedbackUpdated.id).toBe("feedback:run_v1_fail");

    const signals = await store.listSignals({
      agentId: "admin-agent",
      runIds: ["run_v1_fail"],
    });
    expect(signals).toHaveLength(1);
    expect(signals[0]?.score).toBe(0.1);

    const readiness = await admin.getEvolveReadiness();
    expect(readiness).toEqual({
      failingRunCount: 2,
      minFailedRuns: 2,
      ready: true,
    });

    const diff = await admin.diffRevisions("rev_1", "rev_2");
    expect(diff).toEqual([
      {
        field: "instructions",
        before: "V1 instructions.",
        after: "V2 instructions with rule.",
      },
    ]);

    const metrics = await admin.getRevisionMetrics("rev_2");
    expect(metrics.totalRuns).toBe(1);
    expect(metrics.failedRuns).toBe(1);

    await store.putRevision({
      id: "rev_orphan",
      agentId: "admin-agent",
      parentId: "rev_2",
      skeletonHash: "hash-1",
      config: { instructions: "Orphan candidate." },
      rationale: "Crashed mid-eval.",
      evidenceRunIds: ["run_v2_fail"],
      status: "evaluating",
      createdAt: "2026-12-01T09:15:00.000Z",
      updatedAt: "2026-12-01T09:15:00.000Z",
    });

    const lockKey = buildScopedLockKey("evolve", "admin-agent", undefined);
    await store.acquireLock(lockKey, "worker-7", 60_000, clock);
    expect((await admin.getEvolutionLock())?.owner).toBe("worker-7");
    expect((await admin.reconcileStaleEvaluations()).lockHeld).toBe(true);
    await store.releaseLock(lockKey, "worker-7");

    const reconciled = await admin.reconcileStaleEvaluations();
    expect(reconciled.lockHeld).toBe(false);
    expect(reconciled.reconciledRevisionIds).toEqual(["rev_orphan"]);

    await store.putRevision({
      id: "rev_3",
      agentId: "admin-agent",
      parentId: "rev_2",
      skeletonHash: "hash-1",
      config: { instructions: "V3 improved instructions." },
      rationale: "Fixes failures.",
      evidenceRunIds: ["run_v1_fail", "run_v2_fail"],
      status: "pending_approval",
      createdAt: "2026-12-01T09:30:00.000Z",
      updatedAt: "2026-12-01T09:30:00.000Z",
    });

    const canaryRollout = await admin.approve("rev_3");
    expect(canaryRollout.canaryId).toBe("rev_3");
    expect(canaryRollout.canaryWeight).toBe(0.25);

    clock = new Date("2026-12-01T10:05:00.000Z");

    for (let index = 0; index < 2; index += 1) {
      await store.putRun({
        runId: `run_canary_${index}`,
        agentId: "admin-agent",
        revisionId: "rev_3",
        role: "canary",
        status: "completed",
        prompt: "Test",
        outputText: "Great",
        turns: 1,
        maxTurns: 4,
        durationMs: 100,
        usage: makeUsage(100),
        toolSteps: [],
        createdAt: clock.toISOString(),
      });
    }

    const checkResult = await admin.checkRollouts();
    expect(checkResult.action).toBe("promoted");
    expect((await admin.getRollout())?.championId).toBe("rev_3");

    const paused = await admin.pause();
    expect(paused.paused).toBe(true);
    const resumed = await admin.resume();
    expect(resumed.paused).toBe(false);

    const rolledBack = await admin.rollback({ reason: "Operator rollback" });
    expect(rolledBack.championId).toBe("rev_2");
  });
});
