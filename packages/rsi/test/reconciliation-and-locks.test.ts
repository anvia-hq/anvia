import type { CompletionModel, CompletionResponse, Usage } from "@anvia/core/completion";
import { EvalOutcome, agentEvalTarget, defineEvalCases, defineMetric } from "@anvia/core/evals";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCK_TTL_MS,
  DEFAULT_MAX_REJECTED_HISTORY,
  DEFAULT_MAX_RUNS_PER_CYCLE,
  DEFAULT_MIN_FAILED_RUNS,
  DEFAULT_NEGATIVE_FEEDBACK_THRESHOLD,
  RsiLockError,
  buildScopedLockKey,
  createInMemoryRsiStore,
  createRsi,
  defineEvolvableAgent,
  selectEvolutionEvidence,
} from "../src/index.js";
import { createPostgresRsiStore } from "../src/postgres.js";
import { createSqliteRsiStore } from "../src/sqlite.js";

function makeUsage(): Usage {
  return {
    inputTokens: 10,
    outputTokens: 5,
    totalTokens: 15,
    cachedInputTokens: 0,
    cacheCreationInputTokens: 0,
  };
}

function createStaticModel(): CompletionModel {
  return {
    provider: "test",
    modelId: "static",
    capabilities: {
      streaming: false,
      tools: false,
      toolChoice: false,
      imageInput: false,
      documentInput: false,
      outputSchema: false,
      reasoning: false,
    },
    async completion(): Promise<CompletionResponse> {
      return {
        choice: [{ type: "text", text: "ok" }],
        usage: makeUsage(),
        rawResponse: {},
      };
    },
  };
}

function createTestRsi(options: {
  readonly store: ReturnType<typeof createInMemoryRsiStore>;
  readonly now: () => Date;
}) {
  const harness = defineEvolvableAgent({
    id: "reconcile-agent",
    models: { primary: createStaticModel() },
    evolvable: {
      instructions: { initial: "Initial instructions.", maxLength: 500 },
    },
  });
  const cases = defineEvalCases([{ id: "c1", input: "hi", expected: "ok" }]);
  const metric = defineMetric<string, string, boolean, string, "ok">({
    name: "ok",
    dataType: "BOOLEAN",
    evaluate() {
      return EvalOutcome.pass(true);
    },
  });

  return {
    harness,
    rsi: createRsi({
      harness,
      store: options.store,
      coach: {
        minFailedRunsToTrigger: 1,
        propose: async () => ({
          proposal: {
            diagnosis: "test",
            rationale: "test",
            patch: { instructions: "Updated instructions." },
          },
        }),
      },
      evals: {
        suite: { name: "minimal", cases, metrics: [metric] as const },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
      },
      now: options.now,
    }),
  };
}

describe("orphan reconciliation, lock inspection, and structured RsiLockError", () => {
  it("exports operational defaults and helpers from the main entrypoint", () => {
    expect(DEFAULT_MIN_FAILED_RUNS).toBe(5);
    expect(DEFAULT_MAX_RUNS_PER_CYCLE).toBe(50);
    expect(DEFAULT_MAX_REJECTED_HISTORY).toBe(10);
    expect(DEFAULT_LOCK_TTL_MS).toBe(5 * 60_000);
    expect(DEFAULT_NEGATIVE_FEEDBACK_THRESHOLD).toBe(0.5);
    expect(buildScopedLockKey("evolve", "agent-a", undefined)).toBe("evolve:agent-a");
    expect(buildScopedLockKey("evolve", "agent-a", "tenant-1")).toBe(
      "evolve:agent-a:scope:tenant-1",
    );
    expect(typeof selectEvolutionEvidence).toBe("function");
  });

  it("supports getLock() across memory, SQLite, and Postgres stores", async () => {
    const t0 = new Date("2026-12-01T00:00:00.000Z");
    const tActive = new Date("2026-12-01T00:00:30.000Z");
    const tExpired = new Date("2026-12-01T00:02:00.000Z");

    const memStore = createInMemoryRsiStore();
    const sqliteStore = createSqliteRsiStore({ path: ":memory:" });
    const pglite = new PGlite();
    const pgStore = createPostgresRsiStore(
      {
        pool: {
          query: async <Row extends Record<string, unknown>>(text: string, values?: unknown[]) => {
            const result = await pglite.query<Row>(text, values);
            return { rows: result.rows };
          },
          connect: async () => ({
            query: async <Row extends Record<string, unknown>>(
              text: string,
              values?: unknown[],
            ) => {
              const result = await pglite.query<Row>(text, values);
              return { rows: result.rows };
            },
            release: () => {},
          }),
        },
      },
      { schema: "create" },
    );

    try {
      for (const store of [memStore, sqliteStore, pgStore]) {
        const key = buildScopedLockKey("evolve", "agent-x", "tenant-1");
        expect(await store.getLock(key, t0)).toBeUndefined();

        const lease = await store.acquireLock(key, "worker-1", 60_000, t0);
        expect(lease).toBeDefined();

        const inspected = await store.getLock(key, tActive);
        expect(inspected).toEqual({
          key,
          owner: "worker-1",
          expiresAt: new Date(t0.getTime() + 60_000).toISOString(),
        });

        expect(await store.getLock(key, tExpired)).toBeUndefined();

        await store.releaseLock(key, "worker-1");
        expect(await store.getLock(key, tActive)).toBeUndefined();
      }
    } finally {
      await sqliteStore.close();
      await pgStore.close();
      await pglite.close();
    }
  });

  it("reconciles orphaned evaluating revisions when idle and skips when lock is held", async () => {
    let clock = new Date("2026-12-01T10:00:00.000Z");
    const store = createInMemoryRsiStore();
    const { harness, rsi } = createTestRsi({ store, now: () => clock });
    const rollout = await rsi.bootstrap();

    await store.putRevision({
      id: "rev_orphan_evolve",
      agentId: harness.id,
      parentId: rollout.championId,
      skeletonHash: harness.skeletonHash,
      config: harness.initialConfig,
      rationale: "Orphaned worker candidate",
      evidenceRunIds: ["run_1"],
      status: "evaluating",
      createdAt: "2026-12-01T09:00:00.000Z",
      updatedAt: "2026-12-01T09:00:00.000Z",
    });
    await store.putRevision({
      id: "rev_orphan_manual_old",
      agentId: harness.id,
      parentId: rollout.championId,
      skeletonHash: harness.skeletonHash,
      config: harness.initialConfig,
      rationale: "Stale manual override eval",
      evidenceRunIds: [],
      status: "evaluating",
      createdAt: "2026-12-01T09:00:00.000Z",
      updatedAt: "2026-12-01T09:00:00.000Z",
    });
    await store.putRevision({
      id: "rev_fresh_manual",
      agentId: harness.id,
      parentId: rollout.championId,
      skeletonHash: harness.skeletonHash,
      config: harness.initialConfig,
      rationale: "Fresh manual override eval",
      evidenceRunIds: [],
      status: "evaluating",
      createdAt: "2026-12-01T09:59:30.000Z",
      updatedAt: "2026-12-01T09:59:30.000Z",
    });

    const lockKey = buildScopedLockKey("evolve", harness.id, undefined);
    const heldLease = await store.acquireLock(lockKey, "live-worker-9", 120_000, clock);
    expect(heldLease).toBeDefined();

    const inspectedLock = await rsi.getEvolutionLock();
    expect(inspectedLock).toEqual(heldLease);

    const blockedResult = await rsi.reconcileStaleEvaluations();
    expect(blockedResult.lockHeld).toBe(true);
    expect(blockedResult.lock).toEqual(heldLease);
    expect(blockedResult.reconciledRevisionIds).toEqual([]);
    expect((await store.getRevision("rev_orphan_evolve"))?.status).toBe("evaluating");

    await store.releaseLock(lockKey, "live-worker-9");
    expect(await rsi.getEvolutionLock()).toBeUndefined();

    const result = await rsi.reconcileStaleEvaluations({
      maxAgeMs: 10 * 60_000,
      rejectionReason: "Worker crashed mid-eval.",
    });
    expect(result.lockHeld).toBe(false);
    expect(result.reconciledRevisionIds).toEqual(["rev_orphan_manual_old", "rev_orphan_evolve"]);

    const reapedEvolve = await store.getRevision("rev_orphan_evolve");
    expect(reapedEvolve?.status).toBe("rejected");
    expect(reapedEvolve?.rejectionReason).toBe("Worker crashed mid-eval.");

    const reapedManual = await store.getRevision("rev_orphan_manual_old");
    expect(reapedManual?.status).toBe("rejected");

    const untouchedFresh = await store.getRevision("rev_fresh_manual");
    expect(untouchedFresh?.status).toBe("evaluating");

    clock = new Date("2026-12-01T10:30:00.000Z");
    const laterResult = await rsi.reconcileStaleEvaluations({ maxAgeMs: 10 * 60_000 });
    expect(laterResult.reconciledRevisionIds).toEqual(["rev_fresh_manual"]);
  });

  it("throws structured RsiLockError with lockKey, holderId, and expiresAt on evolve and rollout lock conflicts", async () => {
    const now = new Date("2026-12-01T12:00:00.000Z");
    const store = createInMemoryRsiStore();
    const { harness, rsi } = createTestRsi({ store, now: () => now });
    await rsi.bootstrap();

    const evolveLockKey = buildScopedLockKey("evolve", harness.id, "tenant-a");
    const evolveLease = await store.acquireLock(evolveLockKey, "worker-alpha", 60_000, now);
    expect(evolveLease).toBeDefined();

    const skippedCycle = await rsi.evolve({ scopeKey: "tenant-a" });
    expect(skippedCycle.status).toBe("skipped");

    let caughtEvolveError: unknown;

    try {
      await rsi.evolve({ scopeKey: "tenant-a", throwOnLockConflict: true });
    } catch (error) {
      caughtEvolveError = error;
    }

    expect(caughtEvolveError).toBeInstanceOf(RsiLockError);

    if (caughtEvolveError instanceof RsiLockError) {
      expect(caughtEvolveError.lockKey).toBe(evolveLockKey);
      expect(caughtEvolveError.holderId).toBe("worker-alpha");
      expect(caughtEvolveError.expiresAt).toBe(evolveLease?.expiresAt);
    }

    const rolloutLockKey = buildScopedLockKey("rollout", harness.id, undefined);
    const rolloutLease = await store.acquireLock(rolloutLockKey, "admin-process-2", 30_000, now);
    expect(rolloutLease).toBeDefined();

    let caughtRolloutError: unknown;

    try {
      await rsi.pause();
    } catch (error) {
      caughtRolloutError = error;
    }

    expect(caughtRolloutError).toBeInstanceOf(RsiLockError);

    if (caughtRolloutError instanceof RsiLockError) {
      expect(caughtRolloutError.lockKey).toBe(rolloutLockKey);
      expect(caughtRolloutError.holderId).toBe("admin-process-2");
      expect(caughtRolloutError.expiresAt).toBe(rolloutLease?.expiresAt);
    }
  });
});
