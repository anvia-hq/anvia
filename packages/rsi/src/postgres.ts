import pg from "pg";
import { RsiStorageError } from "./errors.js";
import { POSTGRES_DDL } from "./sql/ddl.js";
import type { SqlDriver, SqlQuery } from "./sql/driver.js";
import { SqlRsiStore, type SqlRsiStoreOptions } from "./sql/store.js";

export { POSTGRES_DDL, SQL_SCHEMA_VERSION, SQL_TABLES } from "./sql/ddl.js";
export type { SqlDriver, SqlQuery, SqlRow } from "./sql/driver.js";
export type { SqlRsiStoreOptions as PostgresRsiStoreOptions } from "./sql/store.js";

/** Subset of `pg.Pool` used by `PostgresRsiStore`. Both `pg.Pool` and test doubles satisfy it. */
export interface PostgresPoolLike {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  connect(): Promise<{
    query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
    release(error?: Error | boolean): void;
  }>;
  end?(): Promise<void>;
}

/** Connection specification for `PostgresRsiStore`. */
export type PostgresStoreConnection =
  | { readonly pool: PostgresPoolLike; readonly connectionString?: never }
  | { readonly connectionString: string; readonly pool?: never };

/**
 * Multi-host PostgreSQL `RsiStore` over a caller-managed `pg.Pool` or a connection string.
 *
 * - Distributed evolution and rollout locks use atomic Postgres `ON CONFLICT DO UPDATE ... WHERE`.
 * - Revision status transitions run inside `BEGIN` / `SELECT ... FOR UPDATE` / `COMMIT`.
 * - Pass `schema: "create"` to create tables idempotently; by default (`"verify"`) it only checks them.
 * - A caller-supplied `pool` is never ended by `close()`; a pool created from `connectionString` is ended.
 */
export class PostgresRsiStore extends SqlRsiStore {
  constructor(connection: PostgresStoreConnection, options: SqlRsiStoreOptions = {}) {
    super(postgresDriver(connection), options, "postgres");
  }
}

/** Creates a `PostgresRsiStore` over a `pg.Pool` or Postgres connection string. */
export function createPostgresRsiStore(
  connection: PostgresStoreConnection,
  options: SqlRsiStoreOptions = {},
): PostgresRsiStore {
  return new PostgresRsiStore(connection, options);
}

/** Wraps a `pg.Pool` or connection string in the minimal `SqlDriver` contract. */
export function postgresDriver(connection: PostgresStoreConnection): SqlDriver {
  const owned = connection.pool === undefined;

  if (owned && connection.connectionString.trim().length === 0) {
    throw new RsiStorageError("Postgres connectionString must not be blank.");
  }

  const pool: PostgresPoolLike =
    connection.pool ?? new pg.Pool({ connectionString: connection.connectionString });

  if (owned) {
    (pool as { on?: (event: "error", listener: () => void) => unknown }).on?.("error", () => {});
  }

  const run = (client: Pick<PostgresPoolLike, "query">): SqlQuery => {
    return async (text, params = []) => (await client.query(text, [...params])).rows;
  };

  return {
    query: run(pool),
    async transaction(fn) {
      const client = await pool.connect();
      let broken = false;

      try {
        try {
          await client.query("BEGIN");
        } catch (error) {
          broken = true;
          throw error;
        }

        try {
          const result = await fn(run(client));
          await client.query("COMMIT");
          return result;
        } catch (error) {
          try {
            await client.query("ROLLBACK");
          } catch {
            broken = true;
          }

          throw error;
        }
      } finally {
        client.release(broken);
      }
    },
    async close() {
      if (owned) {
        await pool.end?.();
      }
    },
  };
}

/** Idempotent Postgres DDL script for use with external migration tooling. */
export const postgresSchemaSql = `${POSTGRES_DDL.join(";\n\n")};\n`;
