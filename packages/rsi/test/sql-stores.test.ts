import { PGlite } from "@electric-sql/pglite";
import type {
  CompletionModel,
  CompletionRequest,
  CompletionResponse,
  Usage,
} from "@anvia/core/completion";
import { EvalOutcome, type EvalMetric } from "@anvia/core/evals";
import { sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, describe, expect, it } from "vitest";
import {
  DrizzleRsiStore,
  anviaRsiTables,
  createDrizzleRsiStore,
  drizzleDriver,
  type DrizzleRsiStoreOptions,
} from "../src/drizzle.js";
import {
  RsiNotFoundError,
  RsiStorageError,
  createRsi,
  defineEvolvableAgent,
} from "../src/index.js";
import {
  POSTGRES_DDL,
  PostgresRsiStore,
  createPostgresRsiStore,
  postgresSchemaSql,
  type PostgresPoolLike,
} from "../src/postgres.js";
import {
  PrismaRsiStore,
  createPrismaRsiStore,
  prismaRsiModelNames,
  prismaRsiSchema,
  type PrismaClientLike,
} from "../src/prisma.js";
import type { HarnessRevision, RsiStore } from "../src/types.js";

const ZERO_USAGE: Usage = {
  inputTokens: 10,
  outputTokens: 5,
  totalTokens: 15,
  cachedInputTokens: 0,
  cacheCreationInputTokens: 0,
};

const cleanup: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) {
    await fn();
  }
});

let schemaCounter = 0;
let sharedLite: Promise<PGlite> | undefined;

function createPglitePool(): PostgresPoolLike {
  sharedLite ??= PGlite.create();
  const schema = `rsi_t_${process.pid}_${Date.now().toString(36)}_${schemaCounter++}`;
  let tail: Promise<unknown> = Promise.resolve();
  let ready: Promise<unknown> | undefined;

  const acquire = async (): Promise<{ readonly db: PGlite; readonly release: () => void }> => {
    let release!: () => void;
    const turn = new Promise<void>((resolve) => {
      release = resolve;
    });
    const previous = tail;
    tail = turn;
    await previous;
    const db = await sharedLite!;

    try {
      ready ??= db.exec(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
      await ready;
      await db.exec(`SET search_path TO ${schema}`);
    } catch (error) {
      release();
      throw error;
    }

    return { db, release };
  };

  return {
    async query(text, values) {
      const { db, release } = await acquire();

      try {
        return { rows: (await db.query<Record<string, unknown>>(text, values)).rows };
      } finally {
        release();
      }
    },
    async connect() {
      const { db, release } = await acquire();
      return {
        async query(text, values) {
          return { rows: (await db.query<Record<string, unknown>>(text, values)).rows };
        },
        release,
      };
    },
  };
}

function createPrismaOverPool(pool: PostgresPoolLike, coerceBigInt = false): PrismaClientLike {
  const mapRows = (rows: Record<string, unknown>[]) => {
    if (!coerceBigInt) return rows;

    return rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          key,
          typeof value === "number" && Number.isInteger(value) ? BigInt(value) : value,
        ]),
      ),
    );
  };

  return {
    async $queryRawUnsafe(query, ...values) {
      const result = await pool.query(query, values);
      return mapRows(result.rows);
    },
    async $transaction(fn) {
      const client = await pool.connect();

      try {
        await client.query("BEGIN");
        const tx = {
          async $queryRawUnsafe(query: string, ...values: unknown[]) {
            const result = await client.query(query, values);
            return mapRows(result.rows);
          },
        };
        const result = await fn(tx as never);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

async function applyPostgresSchema(pool: PostgresPoolLike): Promise<void> {
  for (const statement of postgresSchemaSql.split(";\n\n")) {
    if (statement.trim().length > 0) {
      await pool.query(statement);
    }
  }
}

function createScriptedModel(handler: (request: CompletionRequest) => string): CompletionModel {
  return {
    provider: "mock",
    modelId: "mock-v1",
    capabilities: {
      streaming: false,
      tools: true,
      toolChoice: true,
      imageInput: false,
      documentInput: false,
      outputSchema: false,
      reasoning: false,
    },
    async completion(request): Promise<CompletionResponse> {
      const text = handler(request);
      return {
        choice: [{ type: "text", text }],
        usage: ZERO_USAGE,
        rawResponse: {},
      };
    },
  };
}

async function exerciseFullStoreContract(store: RsiStore): Promise<void> {
  const now = new Date("2026-12-01T10:00:00.000Z");
  const globalRev: HarnessRevision = {
    id: "rev_g1",
    agentId: "agent-sql",
    skeletonHash: "hash1",
    config: { instructions: "Global v1", maxTurns: 4 },
    rationale: "Initial global",
    evidenceRunIds: [],
    status: "active",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
  };
  const scopedRev: HarnessRevision = {
    id: "rev_s1",
    agentId: "agent-sql",
    scopeKey: "tenant-a",
    baseGlobalRevisionId: "rev_g1",
    parentId: "rev_g1",
    skeletonHash: "hash1",
    config: { instructions: "Tenant A v1", maxTurns: 6 },
    overridePatch: { instructions: "Tenant A v1", maxTurns: 6 },
    rationale: "Tenant A override",
    evidenceRunIds: ["run_1"],
    status: "rejected",
    rejectionReason: "Initial failure",
    createdAt: "2026-12-01T10:01:00.000Z",
    updatedAt: "2026-12-01T10:01:00.000Z",
  };

  await store.putRevision(globalRev);
  await store.putRevision(scopedRev);

  expect((await store.listRevisions("agent-sql", 10)).map((r) => r.id)).toEqual(["rev_g1"]);
  expect(
    (await store.listRevisions("agent-sql", 10, { scopeKey: "tenant-a" })).map((r) => r.id),
  ).toEqual(["rev_s1"]);
  expect(
    (await store.listRevisions("agent-sql", 10, { allScopes: true })).map((r) => r.id),
  ).toEqual(["rev_s1", "rev_g1"]);

  await store.updateRevisionStatus("rev_s1", "active", {
    updatedAt: "2026-12-01T10:02:00.000Z",
  });
  const reactivated = await store.getRevision("rev_s1");
  expect(reactivated?.status).toBe("active");
  expect(reactivated?.rejectionReason).toBeUndefined();

  await expect(
    store.updateRevisionStatus("rev_missing", "active", {
      updatedAt: "2026-12-01T10:03:00.000Z",
    }),
  ).rejects.toBeInstanceOf(RsiNotFoundError);

  await store.putRollout({
    agentId: "agent-sql",
    championId: "rev_g1",
    canaryWeight: 0,
    stageIndex: 0,
    paused: false,
    updatedAt: "2026-12-01T10:00:00.000Z",
  });
  await store.putRollout({
    agentId: "agent-sql",
    scopeKey: "tenant-a",
    championId: "rev_s1",
    canaryWeight: 0,
    stageIndex: 0,
    paused: false,
    updatedAt: "2026-12-01T10:02:00.000Z",
  });
  expect((await store.listRollouts("agent-sql")).map((r) => r.scopeKey ?? "global")).toEqual([
    "global",
    "tenant-a",
  ]);
  await store.deleteRollout("agent-sql", "tenant-a");
  expect(await store.getRollout("agent-sql", "tenant-a")).toBeUndefined();
  expect((await store.getRollout("agent-sql"))?.championId).toBe("rev_g1");

  await store.putRun({
    runId: "run_1",
    agentId: "agent-sql",
    revisionId: "rev_g1",
    role: "champion",
    scopeKey: "tenant-a",
    status: "failed",
    prompt: "help",
    outputText: "",
    errorMessage: "boom",
    turns: 1,
    maxTurns: 4,
    durationMs: 25,
    usage: ZERO_USAGE,
    toolSteps: [],
    createdAt: "2026-12-01T10:00:10.000Z",
  });
  await store.putRun({
    runId: "run_2",
    agentId: "agent-sql",
    revisionId: "rev_g1",
    role: "champion",
    scopeKey: "tenant-b",
    status: "completed",
    prompt: "hello",
    outputText: "ok",
    turns: 1,
    maxTurns: 4,
    durationMs: 12,
    usage: ZERO_USAGE,
    toolSteps: [],
    createdAt: "2026-12-01T10:00:20.000Z",
  });

  await store.putRun({
    runId: "run_global",
    agentId: "agent-sql",
    revisionId: "rev_g1",
    role: "champion",
    status: "completed",
    prompt: "global hello",
    outputText: "ok",
    turns: 1,
    maxTurns: 4,
    durationMs: 10,
    usage: ZERO_USAGE,
    toolSteps: [],
    createdAt: "2026-12-01T10:00:30.000Z",
  });

  expect(
    (await store.listRuns({ agentId: "agent-sql", scopeKey: "tenant-a" })).map((r) => r.runId),
  ).toEqual(["run_1"]);
  expect(
    (await store.listRuns({ agentId: "agent-sql", globalOnly: true })).map((r) => r.runId),
  ).toEqual(["run_global"]);
  expect((await store.listRuns({ agentId: "agent-sql" })).map((r) => r.runId)).toEqual([
    "run_global",
    "run_2",
    "run_1",
  ]);

  await store.putSignal({
    id: "sig_1",
    runId: "run_1",
    agentId: "agent-sql",
    revisionId: "rev_g1",
    kind: "run_failed",
    source: "implicit",
    score: 0,
    label: "run_failed",
    createdAt: "2026-12-01T10:00:11.000Z",
  });
  expect(
    (await store.listSignals({ agentId: "agent-sql", runIds: ["run_1"] })).map((s) => s.id),
  ).toEqual(["sig_1"]);

  const duplicatedAcrossChunks = [
    "run_1",
    ...Array.from({ length: 405 }, (_, index) => `missing_${index}`),
    "run_1",
  ];
  expect(
    (await store.listSignals({ agentId: "agent-sql", runIds: duplicatedAcrossChunks })).map(
      (s) => s.id,
    ),
  ).toEqual(["sig_1"]);
  expect(await store.listRuns({ agentId: "agent-sql", limit: 0 })).toEqual([]);
  expect(await store.listCycles("agent-sql", { limit: 0 })).toEqual([]);

  await store.putEvalReceipt({
    id: "rcpt_1",
    agentId: "agent-sql",
    revisionId: "rev_s1",
    baselineRevisionId: "rev_g1",
    suiteFingerprint: "fp1",
    verdict: "passed",
    reasons: [],
    comparison: {
      baselineName: "suite",
      candidateName: "suite",
      baselineRunId: "base_1",
      candidateRunId: "cand_1",
      hasRegressions: false,
      regressions: [],
      improvements: [],
      unchanged: 1,
      missingMetrics: [],
      addedCases: [],
      removedCases: [],
      metricDeltas: {},
      durationDeltaMs: 0,
      usageDelta: {
        targetTokens: 0,
        evaluationTokens: 0,
        totalTokens: 0,
      },
    },
    createdAt: "2026-12-01T10:01:30.000Z",
  });
  expect((await store.getLatestEvalReceipt("rev_s1"))?.id).toBe("rcpt_1");
  expect((await store.listEvalReceipts("agent-sql", 10)).map((r) => r.id)).toEqual(["rcpt_1"]);

  await store.putCycle({
    id: "cyc_g1",
    agentId: "agent-sql",
    championRevisionId: "rev_g1",
    status: "promoted",
    reason: "global ok",
    inspectedRunIds: ["run_1"],
    createdAt: "2026-12-01T10:01:00.000Z",
    completedAt: "2026-12-01T10:01:05.000Z",
  });
  await store.putCycle({
    id: "cyc_s1",
    agentId: "agent-sql",
    scopeKey: "tenant-a",
    championRevisionId: "rev_s1",
    status: "promoted",
    reason: "tenant ok",
    inspectedRunIds: ["run_1"],
    createdAt: "2026-12-01T10:02:00.000Z",
    completedAt: "2026-12-01T10:02:05.000Z",
  });

  expect((await store.listCycles("agent-sql")).map((c) => c.id)).toEqual(["cyc_g1"]);
  expect((await store.listCycles("agent-sql", { scopeKey: "tenant-a" })).map((c) => c.id)).toEqual([
    "cyc_s1",
  ]);

  const leaseA = await store.acquireLock("evolve:agent-sql", "worker-a", 10_000, now);
  expect(leaseA?.owner).toBe("worker-a");
  expect(
    await store.acquireLock(
      "evolve:agent-sql",
      "worker-b",
      10_000,
      new Date(now.getTime() + 5_000),
    ),
  ).toBeUndefined();
  const renewedA = await store.acquireLock(
    "evolve:agent-sql",
    "worker-a",
    10_000,
    new Date(now.getTime() + 5_000),
  );
  expect(renewedA?.expiresAt).toBe(new Date(now.getTime() + 15_000).toISOString());
  const stolenB = await store.acquireLock(
    "evolve:agent-sql",
    "worker-b",
    10_000,
    new Date(now.getTime() + 16_000),
  );
  expect(stolenB?.owner).toBe("worker-b");
  await store.releaseLock("evolve:agent-sql", "worker-a");
  expect(
    await store.acquireLock(
      "evolve:agent-sql",
      "worker-c",
      10_000,
      new Date(now.getTime() + 17_000),
    ),
  ).toBeUndefined();
  await store.releaseLock("evolve:agent-sql", "worker-b");
  expect(
    (
      await store.acquireLock(
        "evolve:agent-sql",
        "worker-c",
        10_000,
        new Date(now.getTime() + 17_000),
      )
    )?.owner,
  ).toBe("worker-c");
}

async function runEndToEndRsiCycle(store: RsiStore): Promise<void> {
  const model = createScriptedModel((req) =>
    req.instructions?.includes("IMPROVED") ? "GOOD" : "BAD",
  );
  const harness = defineEvolvableAgent({
    id: "sql-e2e-agent",
    models: { primary: model },
    evolvable: {
      instructions: { initial: "INITIAL", maxLength: 500 },
    },
  });
  const qualityMetric: EvalMetric<string, string, number, string, "quality"> = {
    name: "quality",
    required: true,
    direction: "higher_is_better",
    evaluate({ output }) {
      return output === "GOOD" ? EvalOutcome.pass(1) : EvalOutcome.fail(0);
    },
  };
  const rsi = createRsi({
    harness,
    store,
    coach: {
      minFailedRunsToTrigger: 1,
      propose: async () => ({
        proposal: {
          diagnosis: "Initial instructions produce BAD.",
          rationale: "Switch instructions to IMPROVED.",
          patch: { instructions: "IMPROVED" },
        },
      }),
    },
    evals: {
      suite: {
        name: "sql-suite",
        cases: [{ id: "c1", input: "hi", expected: "GOOD" }],
        metrics: [qualityMetric],
      },
      createTarget: (agent) => async (input) => {
        const res = await agent.generate({ prompt: input });
        return res.type === "response" ? res.output : "";
      },
      gate: { minQualityDelta: 0.5, maxRegressions: 0 },
    },
    rollout: { mode: "auto" },
  });
  cleanup.push(() => rsi.close());

  const first = await rsi.generate({ prompt: "hello" });
  expect(first.type === "response" && first.output).toBe("BAD");
  await rsi.recordFeedback(first.rsi.runId, { score: 0, label: "wrong" });

  const cycle = await rsi.evolve();
  expect(cycle.status).toBe("promoted");

  const second = await rsi.generate({ prompt: "hello" });
  expect(second.type === "response" && second.output).toBe("GOOD");
}

describe("PostgresRsiStore", () => {
  it("supports schema create, schema verify, version checks, and full RsiStore contract", async () => {
    const pool = createPglitePool();
    const verifyOnly = createPostgresRsiStore({ pool }, { schema: "verify" });
    await expect(verifyOnly.ensureSchema()).rejects.toThrow(
      /RSI schema is missing: anvia_rsi_meta/,
    );

    const store = new PostgresRsiStore({ pool }, { schema: "create" });
    cleanup.push(() => store.close());
    await exerciseFullStoreContract(store);

    await pool.query("UPDATE anvia_rsi_meta SET version = 999 WHERE singleton = 1");
    const badVersionStore = createPostgresRsiStore({ pool }, { schema: "verify" });
    await expect(badVersionStore.ensureSchema()).rejects.toThrow(RsiStorageError);
  });

  it("keeps schema: verify strictly read-only and serializes schema: create with an advisory lock", async () => {
    const basePool = createPglitePool();
    const observedCreateSql: string[] = [];
    const trackingPool: PostgresPoolLike = {
      query(text, values) {
        observedCreateSql.push(text);
        return basePool.query(text, values);
      },
      async connect() {
        const client = await basePool.connect();
        return {
          query(text, values) {
            observedCreateSql.push(text);
            return client.query(text, values);
          },
          release: () => client.release(),
        };
      },
    };

    const createdStore = createPostgresRsiStore({ pool: trackingPool }, { schema: "create" });
    cleanup.push(() => createdStore.close());
    await createdStore.ensureSchema();
    expect(observedCreateSql.some((statement) => statement.includes("pg_advisory_xact_lock"))).toBe(
      true,
    );

    const migrationPool = createPglitePool();
    await applyPostgresSchema(migrationPool);
    const guardReadOnly = (text: string): Promise<never> | undefined => {
      if (/^\s*(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)\b/i.test(text)) {
        return Promise.reject(new Error(`Read-only role rejected SQL: ${text}`));
      }

      return undefined;
    };
    const readOnlyPool: PostgresPoolLike = {
      query(text, values) {
        return guardReadOnly(text) ?? migrationPool.query(text, values);
      },
      async connect() {
        const client = await migrationPool.connect();
        return {
          query(text, values) {
            return guardReadOnly(text) ?? client.query(text, values);
          },
          release: () => client.release(),
        };
      },
    };

    const readOnlyStore = createPostgresRsiStore({ pool: readOnlyPool }, { schema: "verify" });
    cleanup.push(() => readOnlyStore.close());
    await expect(readOnlyStore.ensureSchema()).resolves.toBeUndefined();
  });

  it("runs an end-to-end RSI evolution cycle over PostgresRsiStore", async () => {
    const pool = createPglitePool();
    const store = createPostgresRsiStore({ pool }, { schema: "create" });
    await runEndToEndRsiCycle(store);
  });

  it("enforces pool ownership, rejects blank connectionString, and marks broken client on BEGIN failure", async () => {
    expect(() => createPostgresRsiStore({ connectionString: "   " })).toThrow(RsiStorageError);

    let endCalls = 0;
    const pool = createPglitePool();
    const callerOwnedPool: PostgresPoolLike = {
      query: (text, values) => pool.query(text, values),
      connect: () => pool.connect(),
      async end() {
        endCalls += 1;
      },
    };
    const store = createPostgresRsiStore({ pool: callerOwnedPool }, { schema: "create" });
    await store.ensureSchema();
    await store.close();
    expect(endCalls).toBe(0);
    await expect(store.listRollouts("agent-sql")).rejects.toThrow(RsiStorageError);

    const releasedFlags: Array<Error | boolean | undefined> = [];
    const failingBeginPool: PostgresPoolLike = {
      async query() {
        return { rows: [] };
      },
      async connect() {
        return {
          async query(text) {
            if (text === "BEGIN") {
              throw new Error("connection lost during BEGIN");
            }

            return { rows: [] };
          },
          release(err?: Error | boolean) {
            releasedFlags.push(err);
          },
        };
      },
    };
    const failingStore = createPostgresRsiStore({ pool: failingBeginPool }, { schema: "create" });
    await expect(failingStore.ensureSchema()).rejects.toThrow(RsiStorageError);
    expect(releasedFlags).toEqual([true]);
  });
});

describe("DrizzleRsiStore", () => {
  it("runs the full store contract and end-to-end RSI cycle through drizzle-orm PGlite", async () => {
    const client = new PGlite();
    cleanup.push(() => client.close());
    const db = drizzle(client);

    await expect(new DrizzleRsiStore(db).ensureSchema()).rejects.toThrow(
      /RSI schema is missing: anvia_rsi_meta.*drizzle/,
    );

    for (const statement of POSTGRES_DDL) {
      await db.execute(sql.raw(statement));
    }

    const opts: DrizzleRsiStoreOptions = {};
    const store = createDrizzleRsiStore(db, opts);
    await exerciseFullStoreContract(store);
    await runEndToEndRsiCycle(store);

    const driver = drizzleDriver(db);
    const literalRows = await driver.query("SELECT '$1' AS lit, $1::text AS val", ["hello"]);
    expect(literalRows).toEqual([{ lit: "$1", val: "hello" }]);
    await expect(driver.query("SELECT $2::text", ["only-one"])).rejects.toThrow(RsiStorageError);
  });

  it("keeps Drizzle pgTable definitions aligned with POSTGRES_DDL columns", async () => {
    const client = new PGlite();
    cleanup.push(() => client.close());

    for (const statement of POSTGRES_DDL) {
      await client.exec(statement);
    }

    const columns = await client.query<{ table_name: string; column_name: string }>(
      "SELECT table_name, column_name FROM information_schema.columns WHERE table_name LIKE 'anvia_rsi_%'",
    );
    const actual = new Map<string, Set<string>>();

    for (const row of columns.rows) {
      const set = actual.get(row.table_name) ?? new Set<string>();
      set.add(row.column_name);
      actual.set(row.table_name, set);
    }

    const declared = Object.values(anviaRsiTables).map((table) => getTableConfig(table));
    expect(new Set(declared.map((table) => table.name))).toEqual(new Set(actual.keys()));

    for (const table of declared) {
      expect(new Set(table.columns.map((column) => column.name)), table.name).toEqual(
        actual.get(table.name),
      );
    }
  });
});

describe("PrismaRsiStore", () => {
  it("handles Prisma BigInt rows, interactive transactions, and end-to-end RSI cycles", async () => {
    const pool = createPglitePool();
    const unmigratedClient = createPrismaOverPool(pool, true);
    await expect(new PrismaRsiStore(unmigratedClient).ensureSchema()).rejects.toThrow(
      /RSI schema is missing: anvia_rsi_meta.*prisma/,
    );

    await applyPostgresSchema(pool);
    const client = createPrismaOverPool(pool, true);
    const store = createPrismaRsiStore(client);
    await exerciseFullStoreContract(store);
    await runEndToEndRsiCycle(store);
  });

  it("keeps prismaRsiSchema models and mapped columns aligned with POSTGRES_DDL", async () => {
    const client = new PGlite();
    cleanup.push(() => client.close());

    for (const statement of POSTGRES_DDL) {
      await client.exec(statement);
    }

    const columns = await client.query<{ table_name: string; column_name: string }>(
      "SELECT table_name, column_name FROM information_schema.columns WHERE table_name LIKE 'anvia_rsi_%'",
    );
    const actual = new Map<string, Set<string>>();

    for (const row of columns.rows) {
      const set = actual.get(row.table_name) ?? new Set<string>();
      set.add(row.column_name);
      actual.set(row.table_name, set);
    }

    const declared = new Map<string, Set<string>>();

    for (const [, body] of prismaRsiSchema.matchAll(/^model \w+ \{\n([\s\S]*?)^\}/gm)) {
      let table = "";
      const set = new Set<string>();

      for (const line of body!.split("\n")) {
        const map = line.match(/@@map\("(\w+)"\)/);

        if (map) table = map[1]!;

        const field = line.match(/^ {2}(\w+)\s+\S+/);

        if (field && !line.trim().startsWith("@@")) {
          set.add(line.match(/@map\("(\w+)"\)/)?.[1] ?? field[1]!);
        }
      }

      declared.set(table, set);
    }

    expect(declared.size).toBe(prismaRsiModelNames.length);
    expect(new Set(declared.keys())).toEqual(new Set(actual.keys()));

    for (const [table, set] of declared) {
      expect(set, table).toEqual(actual.get(table));
    }
  });
});
