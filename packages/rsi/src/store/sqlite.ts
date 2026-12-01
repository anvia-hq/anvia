import { DatabaseSync } from "node:sqlite";
import { RsiNotFoundError, RsiStorageError } from "../errors.js";
import type {
  HarnessRevision,
  ListRunsOptions,
  RevisionStatus,
  RolloutState,
  RsiCycleRecord,
  RsiEvalReceipt,
  RsiLockLease,
  RsiRunRecord,
  RsiSignalRecord,
  RsiStore,
} from "../types.js";

const SCHEMA_VERSION = 1;
const SQLITE_IN_CLAUSE_CHUNK = 400;

/** Options for opening a `SqliteRsiStore`. */
export type SqliteRsiStoreOptions = {
  readonly path: string;
};

/**
 * SQLite-backed `RsiStore` using Node's built-in `node:sqlite` (`DatabaseSync`).
 * Suitable for single-host production agents, local workers, and durable tests.
 */
export class SqliteRsiStore implements RsiStore {
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(options: SqliteRsiStoreOptions) {
    if (options.path.trim().length === 0) {
      throw new RsiStorageError("SQLite store path must not be blank.");
    }

    this.db = new DatabaseSync(options.path);

    try {
      this.db.exec(`
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;

        CREATE TABLE IF NOT EXISTS anvia_rsi_meta (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          version INTEGER NOT NULL
        );
        INSERT OR IGNORE INTO anvia_rsi_meta (singleton, version) VALUES (1, ${SCHEMA_VERSION});

        CREATE TABLE IF NOT EXISTS anvia_rsi_revisions (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL UNIQUE,
          agent_id TEXT NOT NULL,
          status TEXT NOT NULL,
          created_at TEXT NOT NULL,
          record TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS anvia_rsi_revisions_agent ON anvia_rsi_revisions(agent_id, seq DESC);

        CREATE TABLE IF NOT EXISTS anvia_rsi_rollouts (
          agent_id TEXT PRIMARY KEY,
          record TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS anvia_rsi_runs (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          run_id TEXT NOT NULL UNIQUE,
          agent_id TEXT NOT NULL,
          revision_id TEXT NOT NULL,
          role TEXT NOT NULL,
          created_at TEXT NOT NULL,
          record TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS anvia_rsi_runs_agent_rev ON anvia_rsi_runs(agent_id, revision_id, seq DESC);

        CREATE TABLE IF NOT EXISTS anvia_rsi_signals (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL UNIQUE,
          run_id TEXT NOT NULL,
          agent_id TEXT NOT NULL,
          revision_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          record TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS anvia_rsi_signals_agent ON anvia_rsi_signals(agent_id, revision_id, seq DESC);
        CREATE INDEX IF NOT EXISTS anvia_rsi_signals_run ON anvia_rsi_signals(run_id);

        CREATE TABLE IF NOT EXISTS anvia_rsi_eval_receipts (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL UNIQUE,
          agent_id TEXT NOT NULL,
          revision_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          record TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS anvia_rsi_eval_receipts_rev ON anvia_rsi_eval_receipts(revision_id, seq DESC);
        CREATE INDEX IF NOT EXISTS anvia_rsi_eval_receipts_agent ON anvia_rsi_eval_receipts(agent_id, seq DESC);

        CREATE TABLE IF NOT EXISTS anvia_rsi_cycles (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL UNIQUE,
          agent_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          record TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS anvia_rsi_cycles_agent ON anvia_rsi_cycles(agent_id, seq DESC);

        CREATE TABLE IF NOT EXISTS anvia_rsi_locks (
          lock_key TEXT PRIMARY KEY,
          owner TEXT NOT NULL,
          expires_at TEXT NOT NULL
        );
      `);

      const row = this.db
        .prepare("SELECT version FROM anvia_rsi_meta WHERE singleton = 1")
        .get() as { version?: number } | undefined;

      if (row?.version !== SCHEMA_VERSION) {
        throw new RsiStorageError(
          `Unsupported RSI SQLite schema version: ${String(row?.version)}.`,
        );
      }
    } catch (error) {
      this.db.close();

      if (error instanceof RsiStorageError) throw error;

      throw new RsiStorageError("Failed to initialize SQLite RSI store.", { cause: error });
    }
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new RsiStorageError("SQLite RSI store is closed.");
    }
  }

  private safeRollback(): void {
    try {
      this.db.exec("ROLLBACK");
    } catch {
      return;
    }
  }

  async getRevision(revisionId: string): Promise<HarnessRevision | undefined> {
    this.assertOpen();
    const row = this.db
      .prepare("SELECT record FROM anvia_rsi_revisions WHERE id = ?")
      .get(revisionId) as { record?: string } | undefined;
    return row?.record === undefined ? undefined : (JSON.parse(row.record) as HarnessRevision);
  }

  async listRevisions(agentId: string, limit = 100): Promise<readonly HarnessRevision[]> {
    this.assertOpen();

    if (limit <= 0) return [];

    const rows = this.db
      .prepare(
        "SELECT record FROM anvia_rsi_revisions WHERE agent_id = ? ORDER BY seq DESC LIMIT ?",
      )
      .all(agentId, limit) as { record: string }[];
    return rows.map((row) => JSON.parse(row.record) as HarnessRevision);
  }

  async putRevision(revision: HarnessRevision): Promise<void> {
    this.assertOpen();
    this.db
      .prepare(
        `INSERT INTO anvia_rsi_revisions (id, agent_id, status, created_at, record)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET status = excluded.status, record = excluded.record`,
      )
      .run(
        revision.id,
        revision.agentId,
        revision.status,
        revision.createdAt,
        JSON.stringify(revision),
      );
  }

  async updateRevisionStatus(
    revisionId: string,
    status: RevisionStatus,
    options?: { readonly rejectionReason?: string | undefined; readonly updatedAt: string },
  ): Promise<void> {
    this.assertOpen();
    this.db.exec("BEGIN IMMEDIATE");

    try {
      const row = this.db
        .prepare("SELECT record FROM anvia_rsi_revisions WHERE id = ?")
        .get(revisionId) as { record?: string } | undefined;

      if (row?.record === undefined) {
        this.safeRollback();
        throw new RsiNotFoundError(`Revision "${revisionId}" not found.`);
      }

      const existing = JSON.parse(row.record) as HarnessRevision;
      const updated: HarnessRevision = {
        ...existing,
        status,
        rejectionReason: options?.rejectionReason ?? existing.rejectionReason,
        updatedAt: options?.updatedAt ?? new Date().toISOString(),
      };
      this.db
        .prepare("UPDATE anvia_rsi_revisions SET status = ?, record = ? WHERE id = ?")
        .run(status, JSON.stringify(updated), revisionId);
      this.db.exec("COMMIT");
    } catch (error) {
      if (error instanceof RsiNotFoundError) throw error;

      this.safeRollback();
      throw new RsiStorageError("Failed to update revision status in SQLite RSI store.", {
        cause: error,
      });
    }
  }

  async getRollout(agentId: string): Promise<RolloutState | undefined> {
    this.assertOpen();
    const row = this.db
      .prepare("SELECT record FROM anvia_rsi_rollouts WHERE agent_id = ?")
      .get(agentId) as { record?: string } | undefined;
    return row?.record === undefined ? undefined : (JSON.parse(row.record) as RolloutState);
  }

  async putRollout(rollout: RolloutState): Promise<void> {
    this.assertOpen();
    this.db
      .prepare(
        `INSERT INTO anvia_rsi_rollouts (agent_id, record) VALUES (?, ?)
         ON CONFLICT(agent_id) DO UPDATE SET record = excluded.record`,
      )
      .run(rollout.agentId, JSON.stringify(rollout));
  }

  async putRun(run: RsiRunRecord): Promise<void> {
    this.assertOpen();
    this.db
      .prepare(
        `INSERT INTO anvia_rsi_runs (run_id, agent_id, revision_id, role, created_at, record)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(run_id) DO UPDATE SET record = excluded.record`,
      )
      .run(run.runId, run.agentId, run.revisionId, run.role, run.createdAt, JSON.stringify(run));
  }

  async getRun(runId: string): Promise<RsiRunRecord | undefined> {
    this.assertOpen();
    const row = this.db.prepare("SELECT record FROM anvia_rsi_runs WHERE run_id = ?").get(runId) as
      | { record?: string }
      | undefined;
    return row?.record === undefined ? undefined : (JSON.parse(row.record) as RsiRunRecord);
  }

  async listRuns(options: ListRunsOptions): Promise<readonly RsiRunRecord[]> {
    this.assertOpen();
    const limit = options.limit ?? 200;

    if (limit <= 0) return [];

    const clauses = ["agent_id = ?"];
    const params: (string | number)[] = [options.agentId];

    if (options.revisionId !== undefined) {
      clauses.push("revision_id = ?");
      params.push(options.revisionId);
    }

    if (options.role !== undefined) {
      clauses.push("role = ?");
      params.push(options.role);
    }

    if (options.since !== undefined) {
      clauses.push("created_at >= ?");
      params.push(options.since);
    }

    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT record FROM anvia_rsi_runs WHERE ${clauses.join(" AND ")} ORDER BY seq DESC LIMIT ?`,
      )
      .all(...params) as { record: string }[];
    return rows.map((row) => JSON.parse(row.record) as RsiRunRecord);
  }

  async putSignal(signal: RsiSignalRecord): Promise<void> {
    this.assertOpen();
    this.db
      .prepare(
        `INSERT INTO anvia_rsi_signals (id, run_id, agent_id, revision_id, created_at, record)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET record = excluded.record`,
      )
      .run(
        signal.id,
        signal.runId,
        signal.agentId,
        signal.revisionId,
        signal.createdAt,
        JSON.stringify(signal),
      );
  }

  async listSignals(options: {
    readonly agentId: string;
    readonly revisionId?: string | undefined;
    readonly runIds?: readonly string[] | undefined;
    readonly since?: string | undefined;
    readonly limit?: number | undefined;
  }): Promise<readonly RsiSignalRecord[]> {
    this.assertOpen();

    if (options.limit !== undefined && options.limit <= 0) {
      return [];
    }

    if (options.runIds !== undefined && options.runIds.length === 0) {
      return [];
    }

    if (options.runIds !== undefined) {
      const collected: { readonly seq: number; readonly record: RsiSignalRecord }[] = [];

      for (let offset = 0; offset < options.runIds.length; offset += SQLITE_IN_CLAUSE_CHUNK) {
        const chunk = options.runIds.slice(offset, offset + SQLITE_IN_CLAUSE_CHUNK);
        const clauses = ["agent_id = ?"];
        const params: (string | number)[] = [options.agentId];

        if (options.revisionId !== undefined) {
          clauses.push("revision_id = ?");
          params.push(options.revisionId);
        }

        const placeholders = chunk.map(() => "?").join(", ");
        clauses.push(`run_id IN (${placeholders})`);
        params.push(...chunk);

        if (options.since !== undefined) {
          clauses.push("created_at >= ?");
          params.push(options.since);
        }

        const rows = this.db
          .prepare(
            `SELECT seq, record FROM anvia_rsi_signals WHERE ${clauses.join(" AND ")} ORDER BY seq DESC`,
          )
          .all(...params) as { seq: number; record: string }[];

        for (const row of rows) {
          collected.push({
            seq: Number(row.seq),
            record: JSON.parse(row.record) as RsiSignalRecord,
          });
        }
      }

      collected.sort((left, right) => right.seq - left.seq);
      const sliced = options.limit !== undefined ? collected.slice(0, options.limit) : collected;
      return sliced.map((entry) => entry.record);
    }

    const clauses = ["agent_id = ?"];
    const params: (string | number)[] = [options.agentId];

    if (options.revisionId !== undefined) {
      clauses.push("revision_id = ?");
      params.push(options.revisionId);
    }

    if (options.since !== undefined) {
      clauses.push("created_at >= ?");
      params.push(options.since);
    }

    const limit = options.limit ?? 500;
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT record FROM anvia_rsi_signals WHERE ${clauses.join(" AND ")} ORDER BY seq DESC LIMIT ?`,
      )
      .all(...params) as { record: string }[];
    return rows.map((row) => JSON.parse(row.record) as RsiSignalRecord);
  }

  async putEvalReceipt(receipt: RsiEvalReceipt): Promise<void> {
    this.assertOpen();
    this.db
      .prepare(
        `INSERT INTO anvia_rsi_eval_receipts (id, agent_id, revision_id, created_at, record)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET record = excluded.record`,
      )
      .run(
        receipt.id,
        receipt.agentId,
        receipt.revisionId,
        receipt.createdAt,
        JSON.stringify(receipt),
      );
  }

  async getLatestEvalReceipt(revisionId: string): Promise<RsiEvalReceipt | undefined> {
    this.assertOpen();
    const row = this.db
      .prepare(
        "SELECT record FROM anvia_rsi_eval_receipts WHERE revision_id = ? ORDER BY seq DESC LIMIT 1",
      )
      .get(revisionId) as { record?: string } | undefined;
    return row?.record === undefined ? undefined : (JSON.parse(row.record) as RsiEvalReceipt);
  }

  async listEvalReceipts(agentId: string, limit = 100): Promise<readonly RsiEvalReceipt[]> {
    this.assertOpen();

    if (limit <= 0) return [];

    const rows = this.db
      .prepare(
        "SELECT record FROM anvia_rsi_eval_receipts WHERE agent_id = ? ORDER BY seq DESC LIMIT ?",
      )
      .all(agentId, limit) as { record: string }[];
    return rows.map((row) => JSON.parse(row.record) as RsiEvalReceipt);
  }

  async putCycle(cycle: RsiCycleRecord): Promise<void> {
    this.assertOpen();
    this.db
      .prepare(
        `INSERT INTO anvia_rsi_cycles (id, agent_id, created_at, record)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET record = excluded.record`,
      )
      .run(cycle.id, cycle.agentId, cycle.createdAt, JSON.stringify(cycle));
  }

  async listCycles(
    agentId: string,
    options?: { readonly since?: string | undefined; readonly limit?: number | undefined },
  ): Promise<readonly RsiCycleRecord[]> {
    this.assertOpen();
    const limit = options?.limit ?? 100;

    if (limit <= 0) return [];

    const clauses = ["agent_id = ?"];
    const params: (string | number)[] = [agentId];

    if (options?.since !== undefined) {
      clauses.push("created_at >= ?");
      params.push(options.since);
    }

    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT record FROM anvia_rsi_cycles WHERE ${clauses.join(" AND ")} ORDER BY seq DESC LIMIT ?`,
      )
      .all(...params) as { record: string }[];
    return rows.map((row) => JSON.parse(row.record) as RsiCycleRecord);
  }

  async acquireLock(
    key: string,
    owner: string,
    ttlMs: number,
    now: Date,
  ): Promise<RsiLockLease | undefined> {
    this.assertOpen();

    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new RsiStorageError("Lock ttlMs must be a positive finite number.");
    }

    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

    this.db.exec("BEGIN IMMEDIATE");

    try {
      const row = this.db
        .prepare("SELECT owner, expires_at FROM anvia_rsi_locks WHERE lock_key = ?")
        .get(key) as { owner?: string; expires_at?: string } | undefined;

      if (row !== undefined && String(row.expires_at) > nowIso && row.owner !== owner) {
        this.db.exec("COMMIT");
        return undefined;
      }

      this.db
        .prepare(
          `INSERT INTO anvia_rsi_locks (lock_key, owner, expires_at) VALUES (?, ?, ?)
           ON CONFLICT(lock_key) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at`,
        )
        .run(key, owner, expiresAt);
      this.db.exec("COMMIT");
      return { key, owner, expiresAt };
    } catch (error) {
      this.safeRollback();
      throw new RsiStorageError("Failed to acquire SQLite RSI lock.", { cause: error });
    }
  }

  async releaseLock(key: string, owner: string): Promise<void> {
    this.assertOpen();
    this.db.prepare("DELETE FROM anvia_rsi_locks WHERE lock_key = ? AND owner = ?").run(key, owner);
  }

  async close(): Promise<void> {
    if (this.closed) return;

    this.closed = true;
    this.db.close();
  }
}

/** Creates a SQLite-backed `RsiStore`. */
export function createSqliteRsiStore(options: SqliteRsiStoreOptions): SqliteRsiStore {
  return new SqliteRsiStore(options);
}
