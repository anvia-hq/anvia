import { RsiNotFoundError, RsiStorageError } from "../errors.js";
import { normalizeScopeKey, requireScopeKey, toScopeStorageKey } from "../runtime/scope.js";
import type {
  HarnessRevision,
  ListRunsOptions,
  ListScopeFilter,
  RevisionStatus,
  RolloutState,
  RsiCycleRecord,
  RsiEvalReceipt,
  RsiLockLease,
  RsiRunRecord,
  RsiSignalRecord,
  RsiStore,
} from "../types.js";
import { POSTGRES_DDL, SQL_SCHEMA_VERSION, SQL_TABLES } from "./ddl.js";
import type { SqlDriver } from "./driver.js";

const SQL_IN_CLAUSE_CHUNK = 400;

function resolveUpdatedRejectionReason(
  existing: HarnessRevision,
  status: RevisionStatus,
  rejectionReason: string | undefined,
): string | undefined {
  if (rejectionReason !== undefined) {
    return rejectionReason;
  }

  if (status === "active" || status === "canary") {
    return undefined;
  }

  return existing.rejectionReason;
}

/** Options shared by Postgres, Drizzle, and Prisma `RsiStore` adapters. */
export type SqlRsiStoreOptions = {
  /**
   * `"verify"` (default) verifies that all required tables exist at the supported schema version.
   * `"create"` runs idempotent `CREATE TABLE IF NOT EXISTS` statements before verification.
   */
  readonly schema?: "verify" | "create" | undefined;
};

/**
 * Multi-host PostgreSQL `RsiStore` built over the minimal {@link SqlDriver} seam.
 * Shared by `PostgresRsiStore`, `DrizzleRsiStore`, and `PrismaRsiStore`.
 */
export class SqlRsiStore implements RsiStore {
  private readonly schemaMode: "verify" | "create";
  private readyPromise: Promise<void> | undefined;
  private ready = false;
  private closed = false;

  constructor(
    private readonly driver: SqlDriver,
    options: SqlRsiStoreOptions = {},
    private readonly adapterHint = "postgres",
  ) {
    this.schemaMode = options.schema ?? "verify";
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new RsiStorageError("SQL RSI store is closed.");
    }
  }

  /**
   * Verifies (and optionally creates when `schema: "create"`) the RSI tables and schema version.
   * Also called lazily on the first store operation if not invoked eagerly at startup.
   */
  async ensureSchema(): Promise<void> {
    this.assertOpen();

    if (this.ready) return;

    if (this.readyPromise === undefined) {
      this.readyPromise = this.initializeSchema().then(
        () => {
          this.ready = true;
        },
        (error) => {
          this.readyPromise = undefined;
          throw error;
        },
      );
    }

    await this.readyPromise;
    this.assertOpen();
  }

  private async initializeSchema(): Promise<void> {
    try {
      if (this.schemaMode === "create") {
        await this.driver.transaction(async (query) => {
          await query(
            "SELECT pg_advisory_xact_lock(hashtext('anvia_rsi'), hashtext('schema_init'))",
          );

          for (const statement of POSTGRES_DDL) {
            await query(statement);
          }

          await query(
            "INSERT INTO anvia_rsi_meta (singleton, version) VALUES (1, $1::integer) ON CONFLICT (singleton) DO NOTHING",
            [SQL_SCHEMA_VERSION],
          );
        });
      }

      const missing: string[] = [];

      for (const table of SQL_TABLES) {
        const rows = await this.driver.query("SELECT to_regclass($1::text) AS name", [table]);

        if (rows[0]?.name === null || rows[0]?.name === undefined) {
          missing.push(table);
        }
      }

      if (missing.length > 0) {
        throw new RsiStorageError(
          `RSI schema is missing: ${missing.join(", ")}. Run your ${this.adapterHint} migrations (or pass schema: "create" for PostgresRsiStore).`,
        );
      }

      const versionRows = await this.driver.query(
        "SELECT version FROM anvia_rsi_meta WHERE singleton = 1",
      );

      if (versionRows.length > 0) {
        const version = Number(versionRows[0]?.version);

        if (version !== SQL_SCHEMA_VERSION) {
          throw new RsiStorageError(
            `Unsupported RSI Postgres schema version: ${String(versionRows[0]?.version)} (expected ${SQL_SCHEMA_VERSION}).`,
          );
        }
      }
    } catch (error) {
      if (error instanceof RsiStorageError) throw error;

      throw new RsiStorageError("Failed to initialize SQL RSI store.", { cause: error });
    }
  }

  async getRevision(revisionId: string): Promise<HarnessRevision | undefined> {
    await this.ensureSchema();
    const rows = await this.driver.query(
      "SELECT record FROM anvia_rsi_revisions WHERE id = $1::text",
      [revisionId],
    );
    const record = rows[0]?.record;
    return typeof record === "string" ? (JSON.parse(record) as HarnessRevision) : undefined;
  }

  async listRevisions(
    agentId: string,
    limit = 100,
    filter?: ListScopeFilter,
  ): Promise<readonly HarnessRevision[]> {
    await this.ensureSchema();

    if (limit <= 0) return [];

    if (filter?.allScopes === true) {
      const rows = await this.driver.query(
        "SELECT record FROM anvia_rsi_revisions WHERE agent_id = $1::text ORDER BY seq DESC LIMIT $2::integer",
        [agentId, limit],
      );
      return rows.map((row) => JSON.parse(String(row.record)) as HarnessRevision);
    }

    const scopeKey = toScopeStorageKey(normalizeScopeKey(filter?.scopeKey));
    const rows = await this.driver.query(
      "SELECT record FROM anvia_rsi_revisions WHERE agent_id = $1::text AND scope_key = $2::text ORDER BY seq DESC LIMIT $3::integer",
      [agentId, scopeKey, limit],
    );
    return rows.map((row) => JSON.parse(String(row.record)) as HarnessRevision);
  }

  async putRevision(revision: HarnessRevision): Promise<void> {
    await this.ensureSchema();
    const normalizedScope = normalizeScopeKey(revision.scopeKey);
    const scopeKey = toScopeStorageKey(normalizedScope);
    const stored: HarnessRevision = {
      ...revision,
      scopeKey: normalizedScope,
    };
    await this.driver.query(
      `INSERT INTO anvia_rsi_revisions (id, agent_id, scope_key, status, created_at, record)
       VALUES ($1::text, $2::text, $3::text, $4::text, $5::text, $6::text)
       ON CONFLICT (id) DO UPDATE SET
         scope_key = EXCLUDED.scope_key,
         status = EXCLUDED.status,
         created_at = EXCLUDED.created_at,
         record = EXCLUDED.record`,
      [
        stored.id,
        stored.agentId,
        scopeKey,
        stored.status,
        stored.createdAt,
        JSON.stringify(stored),
      ],
    );
  }

  async updateRevisionStatus(
    revisionId: string,
    status: RevisionStatus,
    options?: { readonly rejectionReason?: string | undefined; readonly updatedAt: string },
  ): Promise<void> {
    await this.ensureSchema();
    await this.driver.transaction(async (query) => {
      const rows = await query(
        "SELECT record FROM anvia_rsi_revisions WHERE id = $1::text FOR UPDATE",
        [revisionId],
      );
      const record = rows[0]?.record;

      if (typeof record !== "string") {
        throw new RsiNotFoundError(`Revision "${revisionId}" not found.`);
      }

      const existing = JSON.parse(record) as HarnessRevision;
      const updated: HarnessRevision = {
        ...existing,
        status,
        rejectionReason: resolveUpdatedRejectionReason(existing, status, options?.rejectionReason),
        updatedAt: options?.updatedAt ?? new Date().toISOString(),
      };
      await query(
        "UPDATE anvia_rsi_revisions SET status = $1::text, record = $2::text WHERE id = $3::text",
        [status, JSON.stringify(updated), revisionId],
      );
    });
  }

  async getRollout(agentId: string, scopeKey?: string): Promise<RolloutState | undefined> {
    await this.ensureSchema();
    const storageScope = toScopeStorageKey(normalizeScopeKey(scopeKey));
    const rows = await this.driver.query(
      "SELECT record FROM anvia_rsi_rollouts WHERE agent_id = $1::text AND scope_key = $2::text",
      [agentId, storageScope],
    );
    const record = rows[0]?.record;
    return typeof record === "string" ? (JSON.parse(record) as RolloutState) : undefined;
  }

  async listRollouts(agentId: string): Promise<readonly RolloutState[]> {
    await this.ensureSchema();
    const rows = await this.driver.query(
      "SELECT record FROM anvia_rsi_rollouts WHERE agent_id = $1::text ORDER BY scope_key ASC",
      [agentId],
    );
    return rows.map((row) => JSON.parse(String(row.record)) as RolloutState);
  }

  async putRollout(rollout: RolloutState): Promise<void> {
    await this.ensureSchema();
    const normalizedScope = normalizeScopeKey(rollout.scopeKey);
    const storageScope = toScopeStorageKey(normalizedScope);
    const stored: RolloutState = {
      ...rollout,
      scopeKey: normalizedScope,
    };
    await this.driver.query(
      `INSERT INTO anvia_rsi_rollouts (agent_id, scope_key, record)
       VALUES ($1::text, $2::text, $3::text)
       ON CONFLICT (agent_id, scope_key) DO UPDATE SET record = EXCLUDED.record`,
      [rollout.agentId, storageScope, JSON.stringify(stored)],
    );
  }

  async deleteRollout(agentId: string, scopeKey: string): Promise<void> {
    await this.ensureSchema();
    const storageScope = requireScopeKey(scopeKey);
    await this.driver.query(
      "DELETE FROM anvia_rsi_rollouts WHERE agent_id = $1::text AND scope_key = $2::text",
      [agentId, storageScope],
    );
  }

  async putRun(run: RsiRunRecord): Promise<void> {
    await this.ensureSchema();
    const normalizedScope = normalizeScopeKey(run.scopeKey);
    const scopeKey = normalizedScope ?? null;
    const stored: RsiRunRecord = {
      ...run,
      scopeKey: normalizedScope,
    };
    await this.driver.query(
      `INSERT INTO anvia_rsi_runs (run_id, agent_id, revision_id, role, scope_key, created_at, record)
       VALUES ($1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text)
       ON CONFLICT (run_id) DO UPDATE SET
         revision_id = EXCLUDED.revision_id,
         role = EXCLUDED.role,
         scope_key = EXCLUDED.scope_key,
         created_at = EXCLUDED.created_at,
         record = EXCLUDED.record`,
      [
        stored.runId,
        stored.agentId,
        stored.revisionId,
        stored.role,
        scopeKey,
        stored.createdAt,
        JSON.stringify(stored),
      ],
    );
  }

  async getRun(runId: string): Promise<RsiRunRecord | undefined> {
    await this.ensureSchema();
    const rows = await this.driver.query(
      "SELECT record FROM anvia_rsi_runs WHERE run_id = $1::text",
      [runId],
    );
    const record = rows[0]?.record;
    return typeof record === "string" ? (JSON.parse(record) as RsiRunRecord) : undefined;
  }

  async listRuns(options: ListRunsOptions): Promise<readonly RsiRunRecord[]> {
    await this.ensureSchema();
    const limit = options.limit ?? 200;

    if (limit <= 0) return [];

    const clauses = ["agent_id = $1::text"];
    const params: unknown[] = [options.agentId];

    if (options.revisionId !== undefined) {
      params.push(options.revisionId);
      clauses.push(`revision_id = $${params.length}::text`);
    }

    if (options.role !== undefined) {
      params.push(options.role);
      clauses.push(`role = $${params.length}::text`);
    }

    const scopeFilter = normalizeScopeKey(options.scopeKey);

    if (scopeFilter !== undefined) {
      params.push(scopeFilter);
      clauses.push(`scope_key = $${params.length}::text`);
    } else if (options.globalOnly === true) {
      clauses.push("scope_key IS NULL");
    }

    if (options.since !== undefined) {
      params.push(options.since);
      clauses.push(`created_at >= $${params.length}::text`);
    }

    params.push(limit);
    const limitParam = `$${params.length}::integer`;

    const rows = await this.driver.query(
      `SELECT record FROM anvia_rsi_runs WHERE ${clauses.join(" AND ")} ORDER BY seq DESC LIMIT ${limitParam}`,
      params,
    );
    return rows.map((row) => JSON.parse(String(row.record)) as RsiRunRecord);
  }

  async putSignal(signal: RsiSignalRecord): Promise<void> {
    await this.ensureSchema();
    await this.driver.query(
      `INSERT INTO anvia_rsi_signals (id, run_id, agent_id, revision_id, created_at, record)
       VALUES ($1::text, $2::text, $3::text, $4::text, $5::text, $6::text)
       ON CONFLICT (id) DO UPDATE SET
         run_id = EXCLUDED.run_id,
         revision_id = EXCLUDED.revision_id,
         created_at = EXCLUDED.created_at,
         record = EXCLUDED.record`,
      [
        signal.id,
        signal.runId,
        signal.agentId,
        signal.revisionId,
        signal.createdAt,
        JSON.stringify(signal),
      ],
    );
  }

  async listSignals(options: {
    readonly agentId: string;
    readonly revisionId?: string | undefined;
    readonly runIds?: readonly string[] | undefined;
    readonly since?: string | undefined;
    readonly limit?: number | undefined;
  }): Promise<readonly RsiSignalRecord[]> {
    await this.ensureSchema();

    if (options.limit !== undefined && options.limit <= 0) {
      return [];
    }

    if (options.runIds !== undefined && options.runIds.length === 0) {
      return [];
    }

    if (options.runIds !== undefined) {
      const uniqueRunIds = [...new Set(options.runIds)];
      const collected: { readonly seq: bigint; readonly record: RsiSignalRecord }[] = [];

      for (let offset = 0; offset < uniqueRunIds.length; offset += SQL_IN_CLAUSE_CHUNK) {
        const chunk = uniqueRunIds.slice(offset, offset + SQL_IN_CLAUSE_CHUNK);
        const clauses = ["agent_id = $1::text"];
        const params: unknown[] = [options.agentId];

        if (options.revisionId !== undefined) {
          params.push(options.revisionId);
          clauses.push(`revision_id = $${params.length}::text`);
        }

        const placeholders: string[] = [];

        for (const runId of chunk) {
          params.push(runId);
          placeholders.push(`$${params.length}::text`);
        }

        clauses.push(`run_id IN (${placeholders.join(", ")})`);

        if (options.since !== undefined) {
          params.push(options.since);
          clauses.push(`created_at >= $${params.length}::text`);
        }

        const rows = await this.driver.query(
          `SELECT seq, record FROM anvia_rsi_signals WHERE ${clauses.join(" AND ")} ORDER BY seq DESC`,
          params,
        );

        for (const row of rows) {
          collected.push({
            seq: BigInt(String(row.seq)),
            record: JSON.parse(String(row.record)) as RsiSignalRecord,
          });
        }
      }

      collected.sort((left, right) => {
        if (right.seq > left.seq) return 1;

        if (right.seq < left.seq) return -1;

        return 0;
      });
      const sliced = options.limit !== undefined ? collected.slice(0, options.limit) : collected;
      return sliced.map((entry) => entry.record);
    }

    const clauses = ["agent_id = $1::text"];
    const params: unknown[] = [options.agentId];

    if (options.revisionId !== undefined) {
      params.push(options.revisionId);
      clauses.push(`revision_id = $${params.length}::text`);
    }

    if (options.since !== undefined) {
      params.push(options.since);
      clauses.push(`created_at >= $${params.length}::text`);
    }

    const limit = options.limit ?? 500;
    params.push(limit);
    const limitParam = `$${params.length}::integer`;

    const rows = await this.driver.query(
      `SELECT record FROM anvia_rsi_signals WHERE ${clauses.join(" AND ")} ORDER BY seq DESC LIMIT ${limitParam}`,
      params,
    );
    return rows.map((row) => JSON.parse(String(row.record)) as RsiSignalRecord);
  }

  async putEvalReceipt(receipt: RsiEvalReceipt): Promise<void> {
    await this.ensureSchema();
    await this.driver.query(
      `INSERT INTO anvia_rsi_eval_receipts (id, agent_id, revision_id, created_at, record)
       VALUES ($1::text, $2::text, $3::text, $4::text, $5::text)
       ON CONFLICT (id) DO UPDATE SET
         revision_id = EXCLUDED.revision_id,
         created_at = EXCLUDED.created_at,
         record = EXCLUDED.record`,
      [receipt.id, receipt.agentId, receipt.revisionId, receipt.createdAt, JSON.stringify(receipt)],
    );
  }

  async getLatestEvalReceipt(revisionId: string): Promise<RsiEvalReceipt | undefined> {
    await this.ensureSchema();
    const rows = await this.driver.query(
      "SELECT record FROM anvia_rsi_eval_receipts WHERE revision_id = $1::text ORDER BY seq DESC LIMIT 1",
      [revisionId],
    );
    const record = rows[0]?.record;
    return typeof record === "string" ? (JSON.parse(record) as RsiEvalReceipt) : undefined;
  }

  async listEvalReceipts(agentId: string, limit = 100): Promise<readonly RsiEvalReceipt[]> {
    await this.ensureSchema();

    if (limit <= 0) return [];

    const rows = await this.driver.query(
      "SELECT record FROM anvia_rsi_eval_receipts WHERE agent_id = $1::text ORDER BY seq DESC LIMIT $2::integer",
      [agentId, limit],
    );
    return rows.map((row) => JSON.parse(String(row.record)) as RsiEvalReceipt);
  }

  async putCycle(cycle: RsiCycleRecord): Promise<void> {
    await this.ensureSchema();
    const normalizedScope = normalizeScopeKey(cycle.scopeKey);
    const scopeKey = toScopeStorageKey(normalizedScope);
    const stored: RsiCycleRecord = {
      ...cycle,
      scopeKey: normalizedScope,
    };
    await this.driver.query(
      `INSERT INTO anvia_rsi_cycles (id, agent_id, scope_key, created_at, record)
       VALUES ($1::text, $2::text, $3::text, $4::text, $5::text)
       ON CONFLICT (id) DO UPDATE SET
         scope_key = EXCLUDED.scope_key,
         created_at = EXCLUDED.created_at,
         record = EXCLUDED.record`,
      [stored.id, stored.agentId, scopeKey, stored.createdAt, JSON.stringify(stored)],
    );
  }

  async listCycles(
    agentId: string,
    options?: {
      readonly since?: string | undefined;
      readonly limit?: number | undefined;
      readonly scopeKey?: string | undefined;
      readonly allScopes?: boolean | undefined;
    },
  ): Promise<readonly RsiCycleRecord[]> {
    await this.ensureSchema();
    const limit = options?.limit ?? 100;

    if (limit <= 0) return [];

    const clauses = ["agent_id = $1::text"];
    const params: unknown[] = [agentId];

    if (options?.allScopes !== true) {
      params.push(toScopeStorageKey(normalizeScopeKey(options?.scopeKey)));
      clauses.push(`scope_key = $${params.length}::text`);
    }

    if (options?.since !== undefined) {
      params.push(options.since);
      clauses.push(`created_at >= $${params.length}::text`);
    }

    params.push(limit);
    const limitParam = `$${params.length}::integer`;

    const rows = await this.driver.query(
      `SELECT record FROM anvia_rsi_cycles WHERE ${clauses.join(" AND ")} ORDER BY seq DESC LIMIT ${limitParam}`,
      params,
    );
    return rows.map((row) => JSON.parse(String(row.record)) as RsiCycleRecord);
  }

  async acquireLock(
    key: string,
    owner: string,
    ttlMs: number,
    now: Date,
  ): Promise<RsiLockLease | undefined> {
    await this.ensureSchema();

    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new RsiStorageError("Lock ttlMs must be a positive finite number.");
    }

    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();
    const rows = await this.driver.query(
      `INSERT INTO anvia_rsi_locks (lock_key, owner, expires_at)
       VALUES ($1::text, $2::text, $3::text)
       ON CONFLICT (lock_key) DO UPDATE
         SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at
         WHERE anvia_rsi_locks.expires_at <= $4::text OR anvia_rsi_locks.owner = EXCLUDED.owner
       RETURNING lock_key, owner, expires_at`,
      [key, owner, expiresAt, nowIso],
    );
    const row = rows[0];

    if (row === undefined) {
      return undefined;
    }

    return {
      key: String(row.lock_key),
      owner: String(row.owner),
      expiresAt: String(row.expires_at),
    };
  }

  async getLock(key: string, now = new Date()): Promise<RsiLockLease | undefined> {
    await this.ensureSchema();
    const rows = await this.driver.query(
      "SELECT lock_key, owner, expires_at FROM anvia_rsi_locks WHERE lock_key = $1::text AND expires_at > $2::text",
      [key, now.toISOString()],
    );
    const row = rows[0];

    if (row === undefined) {
      return undefined;
    }

    return {
      key: String(row.lock_key),
      owner: String(row.owner),
      expiresAt: String(row.expires_at),
    };
  }

  async releaseLock(key: string, owner: string): Promise<void> {
    await this.ensureSchema();
    await this.driver.query(
      "DELETE FROM anvia_rsi_locks WHERE lock_key = $1::text AND owner = $2::text",
      [key, owner],
    );
  }

  async close(): Promise<void> {
    if (this.closed) return;

    this.closed = true;
    await this.driver.close?.();
  }
}
