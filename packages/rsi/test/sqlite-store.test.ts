import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { CompletionModel, CompletionResponse, Usage } from "@anvia/core/completion";
import { EvalOutcome, agentEvalTarget, defineEvalCases, defineMetric } from "@anvia/core/evals";
import { RsiStorageError, createRsi, defineEvolvableAgent } from "../src/index.js";
import { createSqliteRsiStore } from "../src/sqlite.js";

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "anvia-rsi-test-"));
  tempDirs.push(dir);
  return join(dir, "rsi.db");
}

function makeUsage(inputTokens: number, outputTokens: number): Usage {
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    cachedInputTokens: 0,
    cacheCreationInputTokens: 0,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("SqliteRsiStore", () => {
  it("persists revisions, rollouts, runs, signals, and eval receipts across restarts", async () => {
    const dbPath = createTempDbPath();
    const model: CompletionModel = {
      provider: "test",
      modelId: "sqlite-model",
      capabilities: {
        streaming: false,
        tools: false,
        toolChoice: false,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(request): Promise<CompletionResponse> {
        const improved = (request.instructions ?? "").includes("IMPROVED");
        return {
          choice: [{ type: "text", text: improved ? "GOOD" : "BAD" }],
          usage: makeUsage(20, 10),
          rawResponse: {},
        };
      },
    };
    const harness = defineEvolvableAgent({
      id: "persisted-agent",
      models: { primary: model },
      evolvable: { instructions: { initial: "INITIAL", maxLength: 200 } },
    });
    const cases = defineEvalCases([{ id: "c1", input: "hi", expected: "GOOD" }]);
    const exact = defineMetric<string, string, boolean, string, "exact">({
      name: "exact",
      dataType: "BOOLEAN",
      evaluate({ output, case: testCase }) {
        const ok = output === testCase.expected;
        return ok ? EvalOutcome.pass(true) : EvalOutcome.fail(false);
      },
    });

    const store1 = createSqliteRsiStore({ path: dbPath });
    const rsi1 = createRsi({
      harness,
      store: store1,
      coach: {
        minFailedRunsToTrigger: 1,
        async propose() {
          return {
            proposal: {
              diagnosis: "Initial prompt answers BAD.",
              rationale: "Switch to IMPROVED prompt.",
              patch: { instructions: "IMPROVED" },
            },
          };
        },
      },
      evals: {
        suite: { name: "sqlite-suite", cases, metrics: [exact] as const },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "exact", minQualityDelta: 0.5 },
      },
      rollout: { mode: "auto" },
    });

    const run1 = await rsi1.generate({ prompt: "hi", sessionId: "s1" });
    await rsi1.recordFeedback(run1.rsi.runId, { score: 0, label: "wrong" });
    const cycle = await rsi1.evolve();
    expect(cycle.status).toBe("promoted");
    const promotedId = cycle.candidateRevisionId!;
    await rsi1.close();

    const store2 = createSqliteRsiStore({ path: dbPath });
    const rsi2 = createRsi({
      harness,
      store: store2,
      coach: {
        async propose() {
          throw new Error("Should not be called after restart");
        },
      },
      evals: {
        suite: { name: "sqlite-suite", cases, metrics: [exact] as const },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
      },
    });

    const rollout = await rsi2.getRollout();
    expect(rollout.championId).toBe(promotedId);

    const revisions = await rsi2.listRevisions();
    expect(revisions).toHaveLength(2);

    const receipt = await store2.getLatestEvalReceipt(promotedId);
    expect(receipt?.verdict).toBe("passed");

    const run2 = await rsi2.generate({ prompt: "hi", sessionId: "s2" });
    expect(run2.type).toBe("response");

    if (run2.type === "response") {
      expect(run2.text).toBe("GOOD");
    }

    expect(run2.rsi.revisionId).toBe(promotedId);
    await rsi2.close();
  });

  it("enforces exclusive lease locks with expiration takeover and owner-checked release", async () => {
    const dbPath = createTempDbPath();
    const store = createSqliteRsiStore({ path: dbPath });
    const t0 = new Date("2026-12-01T12:00:00.000Z");

    const leaseA = await store.acquireLock("evolve:agent", "worker-a", 10_000, t0);
    expect(leaseA?.owner).toBe("worker-a");

    const blockedB = await store.acquireLock(
      "evolve:agent",
      "worker-b",
      10_000,
      new Date(t0.getTime() + 5_000),
    );
    expect(blockedB).toBeUndefined();

    await store.releaseLock("evolve:agent", "worker-b");
    const stillBlocked = await store.acquireLock(
      "evolve:agent",
      "worker-b",
      10_000,
      new Date(t0.getTime() + 6_000),
    );
    expect(stillBlocked).toBeUndefined();

    const expiredTakeover = await store.acquireLock(
      "evolve:agent",
      "worker-b",
      10_000,
      new Date(t0.getTime() + 11_000),
    );
    expect(expiredTakeover?.owner).toBe("worker-b");

    await store.releaseLock("evolve:agent", "worker-b");
    const reacquired = await store.acquireLock(
      "evolve:agent",
      "worker-a",
      10_000,
      new Date(t0.getTime() + 12_000),
    );
    expect(reacquired?.owner).toBe("worker-a");

    await store.close();
  });

  it("handles limit <= 0 and returns all signals across >500 runIds without silent truncation", async () => {
    const dbPath = createTempDbPath();
    const store = createSqliteRsiStore({ path: dbPath });
    const nowIso = "2026-12-01T12:00:00.000Z";
    const runIds: string[] = [];

    for (let index = 0; index < 520; index += 1) {
      const runId = `run-${index}`;
      runIds.push(runId);
      await store.putSignal({
        id: `sig-${index}`,
        runId,
        agentId: "bulk-agent",
        revisionId: "rev-1",
        kind: "feedback",
        source: "explicit",
        score: 0,
        createdAt: nowIso,
      });
    }

    expect(await store.listRevisions("bulk-agent", 0)).toEqual([]);
    expect(await store.listRevisions("bulk-agent", -5)).toEqual([]);
    expect(await store.listSignals({ agentId: "bulk-agent", limit: 0 })).toEqual([]);

    const allSignals = await store.listSignals({ agentId: "bulk-agent", runIds });
    expect(allSignals).toHaveLength(520);

    await store.close();
  });

  it("migrates existing v1 SQLite databases to v2 in place while preserving records and rejecting unsupported versions", async () => {
    const dbPath = createTempDbPath();
    const legacyDb = new DatabaseSync(dbPath);
    const nowIso = "2026-12-01T10:00:00.000Z";

    legacyDb.exec(`
      CREATE TABLE anvia_rsi_meta (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        version INTEGER NOT NULL
      );
      INSERT INTO anvia_rsi_meta (singleton, version) VALUES (1, 1);

      CREATE TABLE anvia_rsi_revisions (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        agent_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        record TEXT NOT NULL
      );
      CREATE INDEX anvia_rsi_revisions_agent ON anvia_rsi_revisions(agent_id, seq DESC);

      CREATE TABLE anvia_rsi_rollouts (
        agent_id TEXT PRIMARY KEY,
        record TEXT NOT NULL
      );

      CREATE TABLE anvia_rsi_runs (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL UNIQUE,
        agent_id TEXT NOT NULL,
        revision_id TEXT NOT NULL,
        role TEXT NOT NULL,
        created_at TEXT NOT NULL,
        record TEXT NOT NULL
      );
      CREATE INDEX anvia_rsi_runs_agent_rev ON anvia_rsi_runs(agent_id, revision_id, seq DESC);

      CREATE TABLE anvia_rsi_signals (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        run_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        revision_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        record TEXT NOT NULL
      );
      CREATE INDEX anvia_rsi_signals_agent ON anvia_rsi_signals(agent_id, revision_id, seq DESC);
      CREATE INDEX anvia_rsi_signals_run ON anvia_rsi_signals(run_id);

      CREATE TABLE anvia_rsi_eval_receipts (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        agent_id TEXT NOT NULL,
        revision_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        record TEXT NOT NULL
      );
      CREATE INDEX anvia_rsi_eval_receipts_rev ON anvia_rsi_eval_receipts(revision_id, seq DESC);
      CREATE INDEX anvia_rsi_eval_receipts_agent ON anvia_rsi_eval_receipts(agent_id, seq DESC);

      CREATE TABLE anvia_rsi_cycles (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        agent_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        record TEXT NOT NULL
      );
      CREATE INDEX anvia_rsi_cycles_agent ON anvia_rsi_cycles(agent_id, seq DESC);

      CREATE TABLE anvia_rsi_locks (
        lock_key TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
    `);

    const v1Revision = {
      id: "rev_v1",
      agentId: "legacy-agent",
      skeletonHash: "hash_v1",
      config: { instructions: "LEGACY" },
      rationale: "v1 baseline",
      evidenceRunIds: [],
      status: "active",
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const v1Rollout = {
      agentId: "legacy-agent",
      championId: "rev_v1",
      canaryWeight: 0,
      stageIndex: 0,
      paused: false,
      updatedAt: nowIso,
    };
    const v1Run = {
      runId: "run_v1",
      agentId: "legacy-agent",
      revisionId: "rev_v1",
      role: "champion",
      prompt: "hello",
      status: "completed",
      outputText: "ok",
      turns: 1,
      maxTurns: 4,
      durationMs: 12,
      usage: makeUsage(10, 5),
      toolSteps: [],
      createdAt: nowIso,
    };
    const v1Cycle = {
      id: "cyc_v1",
      agentId: "legacy-agent",
      championRevisionId: "rev_v1",
      status: "promoted",
      reason: "v1 promotion",
      inspectedRunIds: ["run_v1"],
      createdAt: nowIso,
      completedAt: nowIso,
    };

    const v1Signal = {
      id: "sig_v1",
      runId: "run_v1",
      agentId: "legacy-agent",
      revisionId: "rev_v1",
      kind: "feedback",
      source: "explicit",
      score: 1,
      createdAt: nowIso,
    };
    const v1Receipt = {
      id: "rcpt_v1",
      agentId: "legacy-agent",
      revisionId: "rev_v1",
      baselineRevisionId: "rev_v1",
      suiteFingerprint: "fp_v1",
      verdict: "passed",
      reasons: [],
      comparison: {
        baselineName: "s",
        candidateName: "s",
        metricDeltas: {},
        regressions: [],
        improvements: [],
        missingMetrics: [],
        addedCases: [],
        removedCases: [],
      },
      createdAt: nowIso,
    };

    legacyDb
      .prepare(
        "INSERT INTO anvia_rsi_revisions (id, agent_id, status, created_at, record) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        v1Revision.id,
        v1Revision.agentId,
        v1Revision.status,
        nowIso,
        JSON.stringify(v1Revision),
      );
    legacyDb
      .prepare("INSERT INTO anvia_rsi_rollouts (agent_id, record) VALUES (?, ?)")
      .run(v1Rollout.agentId, JSON.stringify(v1Rollout));
    legacyDb
      .prepare(
        "INSERT INTO anvia_rsi_runs (run_id, agent_id, revision_id, role, created_at, record) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(v1Run.runId, v1Run.agentId, v1Run.revisionId, v1Run.role, nowIso, JSON.stringify(v1Run));
    legacyDb
      .prepare(
        "INSERT INTO anvia_rsi_signals (id, run_id, agent_id, revision_id, created_at, record) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(
        v1Signal.id,
        v1Signal.runId,
        v1Signal.agentId,
        v1Signal.revisionId,
        nowIso,
        JSON.stringify(v1Signal),
      );
    legacyDb
      .prepare(
        "INSERT INTO anvia_rsi_eval_receipts (id, agent_id, revision_id, created_at, record) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        v1Receipt.id,
        v1Receipt.agentId,
        v1Receipt.revisionId,
        nowIso,
        JSON.stringify(v1Receipt),
      );
    legacyDb
      .prepare(
        "INSERT INTO anvia_rsi_cycles (id, agent_id, created_at, record) VALUES (?, ?, ?, ?)",
      )
      .run(v1Cycle.id, v1Cycle.agentId, nowIso, JSON.stringify(v1Cycle));
    legacyDb.close();

    const migratedStore = createSqliteRsiStore({ path: dbPath });
    expect((await migratedStore.getRevision("rev_v1"))?.config.instructions).toBe("LEGACY");
    expect((await migratedStore.getRollout("legacy-agent"))?.championId).toBe("rev_v1");
    expect((await migratedStore.listRevisions("legacy-agent")).map((r) => r.id)).toEqual([
      "rev_v1",
    ]);
    expect((await migratedStore.listRuns({ agentId: "legacy-agent" })).map((r) => r.runId)).toEqual(
      ["run_v1"],
    );
    expect((await migratedStore.listSignals({ agentId: "legacy-agent" })).map((s) => s.id)).toEqual(
      ["sig_v1"],
    );
    expect((await migratedStore.getLatestEvalReceipt("rev_v1"))?.id).toBe("rcpt_v1");
    expect((await migratedStore.listCycles("legacy-agent")).map((c) => c.id)).toEqual(["cyc_v1"]);

    await migratedStore.putRevision({
      id: "rev_tenant_a",
      agentId: "legacy-agent",
      scopeKey: "tenant-a",
      skeletonHash: "hash_v1",
      config: { instructions: "TENANT_A" },
      rationale: "scoped override",
      evidenceRunIds: [],
      status: "active",
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    await migratedStore.putRollout({
      agentId: "legacy-agent",
      scopeKey: "tenant-a",
      championId: "rev_tenant_a",
      canaryWeight: 0,
      stageIndex: 0,
      paused: false,
      updatedAt: nowIso,
    });
    await migratedStore.putRun({
      runId: "run_tenant_a",
      agentId: "legacy-agent",
      revisionId: "rev_tenant_a",
      role: "champion",
      scopeKey: "tenant-a",
      prompt: "hi tenant",
      status: "completed",
      outputText: "ok",
      turns: 1,
      maxTurns: 4,
      durationMs: 10,
      usage: makeUsage(10, 5),
      toolSteps: [],
      createdAt: nowIso,
    });
    await migratedStore.putCycle({
      id: "cyc_tenant_a",
      agentId: "legacy-agent",
      scopeKey: "tenant-a",
      championRevisionId: "rev_tenant_a",
      status: "promoted",
      reason: "scoped promotion",
      inspectedRunIds: ["run_tenant_a"],
      createdAt: nowIso,
      completedAt: nowIso,
    });

    expect((await migratedStore.listRevisions("legacy-agent")).map((r) => r.id)).toEqual([
      "rev_v1",
    ]);
    expect(
      (await migratedStore.listRevisions("legacy-agent", 10, { scopeKey: "tenant-a" })).map(
        (r) => r.id,
      ),
    ).toEqual(["rev_tenant_a"]);
    expect(
      (await migratedStore.listRevisions("legacy-agent", 10, { allScopes: true })).map((r) => r.id),
    ).toEqual(["rev_tenant_a", "rev_v1"]);
    expect((await migratedStore.listRollouts("legacy-agent")).map((r) => r.scopeKey)).toEqual([
      undefined,
      "tenant-a",
    ]);
    expect(
      (await migratedStore.listRuns({ agentId: "legacy-agent", scopeKey: "tenant-a" })).map(
        (r) => r.runId,
      ),
    ).toEqual(["run_tenant_a"]);
    expect(
      (await migratedStore.listRuns({ agentId: "legacy-agent", globalOnly: true })).map(
        (r) => r.runId,
      ),
    ).toEqual(["run_v1"]);
    expect(
      (await migratedStore.listCycles("legacy-agent", { scopeKey: "tenant-a" })).map((c) => c.id),
    ).toEqual(["cyc_tenant_a"]);
    expect(
      (await migratedStore.listCycles("legacy-agent", { allScopes: true })).map((c) => c.id),
    ).toEqual(["cyc_tenant_a", "cyc_v1"]);
    await migratedStore.close();

    const reopenedStore = createSqliteRsiStore({ path: dbPath });
    expect((await reopenedStore.listRollouts("legacy-agent")).length).toBe(2);
    await reopenedStore.close();

    const inspectDb = new DatabaseSync(dbPath);
    const meta = inspectDb
      .prepare("SELECT version FROM anvia_rsi_meta WHERE singleton = 1")
      .get() as { version?: number } | undefined;
    expect(meta?.version).toBe(2);
    const revIndexCols = (
      inspectDb.prepare("PRAGMA index_info('anvia_rsi_revisions_agent')").all() as {
        name?: string;
      }[]
    ).map((col) => col.name);
    const cycleIndexCols = (
      inspectDb.prepare("PRAGMA index_info('anvia_rsi_cycles_agent')").all() as {
        name?: string;
      }[]
    ).map((col) => col.name);
    const runScopeIndexCols = (
      inspectDb.prepare("PRAGMA index_info('anvia_rsi_runs_agent_scope')").all() as {
        name?: string;
      }[]
    ).map((col) => col.name);
    expect(revIndexCols).toEqual(["agent_id", "scope_key", "seq"]);
    expect(cycleIndexCols).toEqual(["agent_id", "scope_key", "seq"]);
    expect(runScopeIndexCols).toEqual(["agent_id", "scope_key", "seq"]);

    inspectDb.prepare("UPDATE anvia_rsi_meta SET version = 99 WHERE singleton = 1").run();
    inspectDb.close();

    expect(() => createSqliteRsiStore({ path: dbPath })).toThrow(RsiStorageError);

    const unversionedPath = createTempDbPath();
    const unversionedDb = new DatabaseSync(unversionedPath);
    unversionedDb.exec(`
      CREATE TABLE anvia_rsi_rollouts (
        agent_id TEXT PRIMARY KEY,
        record TEXT NOT NULL
      );
    `);
    unversionedDb.close();
    expect(() => createSqliteRsiStore({ path: unversionedPath })).toThrow(RsiStorageError);

    const failingV1Path = createTempDbPath();
    const failingV1Db = new DatabaseSync(failingV1Path);
    failingV1Db.exec(`
      CREATE TABLE anvia_rsi_meta (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        version INTEGER NOT NULL
      );
      INSERT INTO anvia_rsi_meta (singleton, version) VALUES (1, 1);
      CREATE TABLE anvia_rsi_rollouts (
        agent_id TEXT PRIMARY KEY,
        record TEXT NOT NULL
      );
      INSERT INTO anvia_rsi_rollouts (agent_id, record) VALUES ('legacy-agent', '{"agentId":"legacy-agent"}');
      CREATE TABLE anvia_rsi_rollouts_v1 (blocker INTEGER);
    `);
    failingV1Db.close();
    expect(() => createSqliteRsiStore({ path: failingV1Path })).toThrow(RsiStorageError);

    const verifyRolledBack = new DatabaseSync(failingV1Path);
    const rolledBackMeta = verifyRolledBack
      .prepare("SELECT version FROM anvia_rsi_meta WHERE singleton = 1")
      .get() as { version?: number } | undefined;
    const rolledBackRollout = verifyRolledBack
      .prepare("SELECT agent_id FROM anvia_rsi_rollouts WHERE agent_id = 'legacy-agent'")
      .get() as { agent_id?: string } | undefined;
    expect(rolledBackMeta?.version).toBe(1);
    expect(rolledBackRollout?.agent_id).toBe("legacy-agent");
    verifyRolledBack.close();
  });
});
