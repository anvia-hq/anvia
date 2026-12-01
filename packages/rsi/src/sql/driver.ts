/** One result row, keyed by column name. */
export type SqlRow = Record<string, unknown>;

/**
 * Runs one parameterized statement. Placeholders are numbered (`$1`, `$2`, ...) and every
 * parameter is a string, number, boolean, or null. SQL statements cast parameters explicitly
 * (`$1::text`, `$2::integer`) so drivers never have to infer parameter types.
 */
export type SqlQuery = (text: string, params?: readonly unknown[]) => Promise<SqlRow[]>;

/** Minimal Postgres client seam shared by Postgres, Drizzle, and Prisma `RsiStore` adapters. */
export interface SqlDriver {
  /** Executes a single SQL statement outside an explicit transaction. */
  query: SqlQuery;
  /** Runs `fn` inside a transaction (`BEGIN` / `COMMIT`, rolling back on error). */
  transaction<T>(fn: (query: SqlQuery) => Promise<T>): Promise<T>;
  /** Releases resources owned by the driver. Never closes caller-owned pools. */
  close?(): Promise<void>;
}
