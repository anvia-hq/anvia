import { describe, expect, it } from "vitest";
import {
  RsiProtocolError,
  buildRevisionGraph,
  buildRsiOverviewFromData,
  formatHarnessDiff,
  parseRsiApproveBody,
  parseRsiDiffQuery,
  parseRsiFeedbackBody,
  parseRsiListCyclesQuery,
  parseRsiListRevisionsQuery,
  parseRsiListRunsQuery,
  parseRsiMetricsQuery,
  parseRsiOverviewQuery,
  parseRsiRejectBody,
  parseRsiReplayBody,
  parseRsiRollbackBody,
  parseRsiScopeBody,
  parseRsiScopeQuery,
  parseRsiSetScopeOverrideBody,
  summarizeEvalReceipt,
  summarizeRolloutStatus,
} from "../src/protocol.js";
import type { HarnessRevision, RolloutState, RsiEvalReceipt } from "../src/types.js";

function makeRevision(
  overrides: Partial<HarnessRevision> & { readonly id: string },
): HarnessRevision {
  return {
    agentId: "agent-ui",
    skeletonHash: "skel-1",
    config: { instructions: "Base prompt", maxTurns: 4 },
    rationale: "Initial",
    evidenceRunIds: [],
    status: "active",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeReceipt(revisionId: string, verdict: "passed" | "failed" = "passed"): RsiEvalReceipt {
  return {
    id: `rcpt_${revisionId}`,
    agentId: "agent-ui",
    revisionId,
    baselineRevisionId: "rev_0",
    suiteFingerprint: "fp_1",
    verdict,
    reasons: verdict === "passed" ? [] : ["Quality dropped."],
    primaryMetric: "accuracy",
    baselinePrimaryScore: 0.7,
    candidatePrimaryScore: verdict === "passed" ? 0.9 : 0.5,
    qualityDelta: verdict === "passed" ? 0.2 : -0.2,
    costRatio: 1.05,
    latencyRatio: 0.95,
    comparison: {
      baselineName: "suite",
      candidateName: "suite",
      baselineRunId: "base_run_1",
      candidateRunId: "cand_run_1",
      hasRegressions: verdict === "failed",
      unchanged: 0,
      durationDeltaMs: -5,
      usageDelta: {
        targetTokens: 0,
        evaluationTokens: 0,
        totalTokens: 0,
      },
      metricDeltas: {
        accuracy: {
          metricName: "accuracy",
          baselineMeanScore: 0.7,
          candidateMeanScore: verdict === "passed" ? 0.9 : 0.5,
          meanScoreDelta: verdict === "passed" ? 0.2 : -0.2,
          baselinePassRate: 0.7,
          candidatePassRate: verdict === "passed" ? 0.9 : 0.5,
          passRateDelta: verdict === "passed" ? 0.2 : -0.2,
          direction: "higher_is_better",
        },
      },
      regressions:
        verdict === "passed"
          ? []
          : [
              {
                caseId: "c1",
                metricName: "accuracy",
                required: true,
                baselineOutcome: "pass",
                candidateOutcome: "fail",
                kind: "regression",
              },
            ],
      improvements:
        verdict === "passed"
          ? [
              {
                caseId: "c1",
                metricName: "accuracy",
                required: true,
                baselineOutcome: "fail",
                candidateOutcome: "pass",
                kind: "improvement",
              },
            ]
          : [],
      missingMetrics: [],
      addedCases: [],
      removedCases: [],
    },
    replay: {
      caseCount: 2,
      runIds: ["run_1", "run_2"],
      verdict: "passed",
      reasons: [],
      qualityDelta: 0.5,
    },
    createdAt: "2026-12-01T10:05:00.000Z",
  };
}

describe("@anvia/rsi/protocol parsers", () => {
  it("validates feedback, rollout control, scope override, and replay bodies", () => {
    expect(
      parseRsiFeedbackBody({
        runId: " run_1 ",
        score: 0.75,
        label: "helpful",
        comment: "clear answer",
        metadata: { source: "thumbs_up" },
      }),
    ).toEqual({
      runId: "run_1",
      score: 0.75,
      label: "helpful",
      comment: "clear answer",
      metadata: { source: "thumbs_up" },
    });

    expect(parseRsiApproveBody(undefined)).toEqual({});
    expect(parseRsiApproveBody({ directPromote: true })).toEqual({ directPromote: true });
    expect(parseRsiRejectBody({ reason: "too verbose" })).toEqual({ reason: "too verbose" });
    expect(parseRsiRollbackBody({ targetRevisionId: "rev_0", scopeKey: " tenant-a " })).toEqual({
      targetRevisionId: "rev_0",
      scopeKey: "tenant-a",
    });
    expect(parseRsiScopeBody({ scopeKey: "tenant-b" })).toEqual({ scopeKey: "tenant-b" });
    expect(
      parseRsiSetScopeOverrideBody({
        patch: { instructions: "Tenant prompt", temperature: 0.2, maxTurns: 6 },
        rationale: "Custom tone",
        evaluate: true,
      }),
    ).toEqual({
      patch: { instructions: "Tenant prompt", temperature: 0.2, maxTurns: 6 },
      rationale: "Custom tone",
      evaluate: true,
    });
    expect(
      parseRsiReplayBody({
        runIds: ["run_1"],
        scopeKey: "tenant-a",
        stub: { matchMode: "exact_then_sequential", onUnmatched: "error" },
      }),
    ).toEqual({
      runIds: ["run_1"],
      scopeKey: "tenant-a",
      stub: { matchMode: "exact_then_sequential", onUnmatched: "error" },
    });
  });

  it("rejects out-of-range scores, prototype-pollution keys, deep nesting, live replay flags, NUL bytes, and invalid query params", () => {
    expect(() => parseRsiFeedbackBody({ score: 1.5 })).toThrow(RsiProtocolError);
    expect(() => parseRsiFeedbackBody({ score: -0.1 })).toThrow(RsiProtocolError);
    expect(() => parseRsiFeedbackBody({ unknownKey: true })).toThrow(RsiProtocolError);
    expect(() => parseRsiApproveBody(null)).toThrow(RsiProtocolError);
    expect(() => parseRsiScopeBody(null)).toThrow(RsiProtocolError);

    const polluted = JSON.parse('{"patch":{"instructions":"x","__proto__":{"polluted":true}}}');
    expect(() => parseRsiSetScopeOverrideBody(polluted)).toThrow(RsiProtocolError);

    let deeplyNested: unknown = "leaf";

    for (let index = 0; index < 40; index += 1) {
      deeplyNested = { child: deeplyNested };
    }

    expect(() => parseRsiFeedbackBody({ metadata: deeplyNested as Record<string, never> })).toThrow(
      RsiProtocolError,
    );

    expect(() => parseRsiScopeBody({ scopeKey: "tenant\u0000a" })).toThrow(RsiProtocolError);
    expect(() => parseRsiScopeBody({ scopeKey: "   " })).toThrow(RsiProtocolError);
    expect(() => parseRsiReplayBody({ runIds: [] })).toThrow(RsiProtocolError);
    expect(() =>
      parseRsiReplayBody({ runIds: ["r1"], stub: { allowLiveTools: ["t1"] } as never }),
    ).toThrow(RsiProtocolError);
    expect(() =>
      parseRsiReplayBody({ runIds: ["r1"], stub: { allowProviderTools: true } as never }),
    ).toThrow(RsiProtocolError);
    expect(() =>
      parseRsiReplayBody({ runIds: ["r1"], stub: { bypassApproval: true } as never }),
    ).toThrow(RsiProtocolError);

    const dupParams = new URLSearchParams("limit=10&limit=20");
    expect(() => parseRsiListRevisionsQuery(dupParams)).toThrow(RsiProtocolError);
    expect(() =>
      parseRsiListRevisionsQuery(new URLSearchParams("scopeKey=t1&allScopes=true")),
    ).toThrow(RsiProtocolError);
    expect(() => parseRsiListRevisionsQuery(new URLSearchParams("limit=0"))).toThrow(
      RsiProtocolError,
    );
    expect(() => parseRsiListRevisionsQuery(new URLSearchParams("limit=99999"))).toThrow(
      RsiProtocolError,
    );
    expect(() => parseRsiListCyclesQuery(new URLSearchParams("since=not-a-date"))).toThrow(
      RsiProtocolError,
    );
    expect(() => parseRsiListCyclesQuery(new URLSearchParams("since=Dec 1, 2026"))).toThrow(
      RsiProtocolError,
    );
    expect(() => parseRsiListCyclesQuery(new URLSearchParams("since=1"))).toThrow(RsiProtocolError);
    expect(() => parseRsiListRunsQuery(new URLSearchParams("role=admin"))).toThrow(
      RsiProtocolError,
    );
    expect(() => parseRsiListRunsQuery(new URLSearchParams("scopeKey=t1&allScopes=true"))).toThrow(
      RsiProtocolError,
    );
    expect(() => parseRsiDiffQuery(new URLSearchParams("from=rev_1"))).toThrow(RsiProtocolError);
    expect(() => parseRsiMetricsQuery(new URLSearchParams("extra=1"))).toThrow(RsiProtocolError);
    expect(() => parseRsiOverviewQuery(new URLSearchParams("revisionLimit=-1"))).toThrow(
      RsiProtocolError,
    );
    expect(() => parseRsiOverviewQuery(new URLSearchParams("revisionLimit=201"))).toThrow(
      RsiProtocolError,
    );
    expect(() => parseRsiOverviewQuery(new URLSearchParams("scopeKey=t1&allScopes=true"))).toThrow(
      RsiProtocolError,
    );
    expect(() => parseRsiScopeQuery(new URLSearchParams("scopeKey=  "))).toThrow(RsiProtocolError);
  });

  it("parses valid query parameter sets and normalizes ISO timestamps to UTC", () => {
    expect(parseRsiListRevisionsQuery(new URLSearchParams("limit=25&scopeKey=tenant-a"))).toEqual({
      limit: 25,
      scopeKey: "tenant-a",
      allScopes: undefined,
    });
    expect(
      parseRsiListCyclesQuery(
        new URLSearchParams("limit=10&since=2026-12-01T12:00:00%2B02:00&allScopes=true"),
      ),
    ).toEqual({
      limit: 10,
      since: "2026-12-01T10:00:00.000Z",
      scopeKey: undefined,
      allScopes: true,
    });
    expect(parseRsiMetricsQuery(new URLSearchParams("since=2026-12-01"))).toEqual({
      since: "2026-12-01T00:00:00.000Z",
      scopeKey: undefined,
    });
    expect(
      parseRsiListRunsQuery(
        new URLSearchParams("limit=50&revisionId=rev_1&role=canary&scopeKey=tenant-a"),
      ),
    ).toEqual({
      limit: 50,
      revisionId: "rev_1",
      role: "canary",
      scopeKey: "tenant-a",
      since: undefined,
    });
    expect(parseRsiDiffQuery(new URLSearchParams("from=rev_0&to=rev_1"))).toEqual({
      from: "rev_0",
      to: "rev_1",
    });
  });
});

describe("@anvia/rsi/protocol UI view-models", () => {
  it("formats harness diffs, summarizes eval receipts, and computes rollout phases", () => {
    const formatted = formatHarnessDiff([
      { field: "instructions", before: "Be concise.", after: "Be concise and cite sources." },
      { field: "temperature", before: undefined, after: 0.2 },
      { field: "toolDescriptions.search", before: "Old", after: undefined },
      { field: "instructions", before: "", after: "Added later" },
      { field: "toolDescriptions.empty", before: undefined, after: "" },
    ]);
    expect(formatted.map((entry) => entry.kind)).toEqual([
      "changed",
      "added",
      "removed",
      "changed",
      "added",
    ]);
    expect(formatted[0]!.label).toBe("Instructions");
    expect(formatted[1]!.summary).toContain("Added Temperature");
    expect(formatted[2]!.label).toBe("Tool Descriptions / Search");
    expect(formatted[3]!.summary).toBe('Instructions: "" -> "Added later"');
    expect(formatted[4]!.summary).toBe("Added Tool Descriptions / Empty");

    const receiptSummary = summarizeEvalReceipt(makeReceipt("rev_1", "passed"));
    expect(receiptSummary.verdict).toBe("passed");
    expect(receiptSummary.improvementCount).toBe(1);
    expect(receiptSummary.regressionCount).toBe(0);
    expect(receiptSummary.metrics).toHaveLength(1);
    expect(receiptSummary.replay?.caseCount).toBe(2);

    const baseRollout: RolloutState = {
      agentId: "agent-ui",
      championId: "rev_0",
      canaryId: "rev_1",
      canaryWeight: 0.25,
      stageIndex: 1,
      paused: false,
      updatedAt: "2026-12-01T10:00:00.000Z",
    };
    expect(
      summarizeRolloutStatus(baseRollout, { now: new Date("2026-12-01T10:10:00.000Z") }),
    ).toMatchObject({
      phase: "canary",
      canaryPercent: 25,
      inCooldown: false,
    });
    expect(
      summarizeRolloutStatus(
        { ...baseRollout, paused: true },
        { now: new Date("2026-12-01T10:10:00.000Z") },
      ).phase,
    ).toBe("paused");
    expect(
      summarizeRolloutStatus(
        {
          ...baseRollout,
          canaryId: undefined,
          canaryWeight: 0,
          cooldownUntil: "2026-12-01T11:00:00.000Z",
        },
        { now: new Date("2026-12-01T10:10:00.000Z") },
      ).phase,
    ).toBe("cooldown");
  });

  it("builds revision lineage graphs safely across branches, orphans, and cycles", () => {
    const rev0 = makeRevision({ id: "rev_0", status: "active" });
    const rev1 = makeRevision({ id: "rev_1", parentId: "rev_0", status: "canary" });
    const rev2 = makeRevision({
      id: "rev_2",
      parentId: "rev_1",
      status: "pending_approval",
      scopeKey: "tenant-a",
    });
    const orphan = makeRevision({ id: "rev_orphan", parentId: "rev_missing", status: "rejected" });
    const cycleA = makeRevision({ id: "rev_ca", parentId: "rev_cb", status: "rejected" });
    const cycleB = makeRevision({ id: "rev_cb", parentId: "rev_ca", status: "rejected" });

    const rollout: RolloutState = {
      agentId: "agent-ui",
      championId: "rev_0",
      canaryId: "rev_1",
      canaryWeight: 0.1,
      stageIndex: 0,
      paused: false,
      updatedAt: "2026-12-01T10:00:00.000Z",
    };
    const receipt1 = makeReceipt("rev_1", "passed");

    const graph = buildRevisionGraph([rev0, rev1, rev2, orphan, cycleA, cycleB], {
      rollout,
      receiptsByRevisionId: { rev_1: receipt1 },
    });
    const byId = new Map(graph.map((node) => [node.id, node]));

    expect(byId.get("rev_0")?.depth).toBe(0);
    expect(byId.get("rev_0")?.childrenIds).toEqual(["rev_1"]);
    expect(byId.get("rev_0")?.isChampion).toBe(true);
    expect(byId.get("rev_1")?.depth).toBe(1);
    expect(byId.get("rev_1")?.isCanary).toBe(true);
    expect(byId.get("rev_1")?.latestReceipt?.verdict).toBe("passed");
    expect(byId.get("rev_2")?.depth).toBe(2);
    expect(byId.get("rev_2")?.isPendingApproval).toBe(true);
    expect(byId.get("rev_2")?.isScopedOverride).toBe(true);
    expect(byId.get("rev_orphan")?.depth).toBe(0);
    expect(byId.get("rev_ca")?.depth).toBeGreaterThanOrEqual(0);

    const overview = buildRsiOverviewFromData({
      agentId: "agent-ui",
      rollout,
      rollouts: [rollout],
      revisions: [rev0, rev1, rev2],
      receiptsByRevisionId: { rev_1: receipt1 },
      now: new Date("2026-12-01T10:05:00.000Z"),
    });
    expect(overview.champion?.id).toBe("rev_0");
    expect(overview.canary?.id).toBe("rev_1");
    expect(overview.pendingApproval.map((r) => r.id)).toEqual(["rev_2"]);
    expect(overview.receiptSummariesByRevisionId.rev_1?.verdict).toBe("passed");
  });
});
