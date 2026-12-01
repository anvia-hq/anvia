import { sql, type SQL } from "drizzle-orm";
import { RsiStorageError } from "./errors.js";
import type { SqlDriver, SqlQuery, SqlRow } from "./sql/driver.js";
import { SqlRsiStore, type SqlRsiStoreOptions } from "./sql/store.js";

export * from "./drizzle-schema.js";

/** Options for `DrizzleRsiStore` (schema ownership stays with Drizzle migrations). */
export type DrizzleRsiStoreOptions = Omit<SqlRsiStoreOptions, "schema">;

/**
 * Subset of a Drizzle PostgreSQL database used by `DrizzleRsiStore`.
 * Satisfied by node-postgres, postgres-js, PGlite, Neon, and other Drizzle Postgres drivers.
 */
export interface DrizzleDatabaseLike {
  // oxlint-disable-next-line typescript/no-explicit-any
  execute(query: any): PromiseLike<any>;
  // oxlint-disable-next-line typescript/no-explicit-any
  transaction<T>(fn: (tx: any) => Promise<T>): Promise<T>;
}

/**
 * Multi-host RSI storage over a Drizzle PostgreSQL database.
 * Re-export {@link anviaRsiTables} in your Drizzle schema and manage migrations with `drizzle-kit`.
 * By default (`schema: "verify"`), the store only verifies tables and never alters your schema.
 */
export class DrizzleRsiStore extends SqlRsiStore {
  constructor(db: DrizzleDatabaseLike, options: DrizzleRsiStoreOptions = {}) {
    super(drizzleDriver(db), { ...options, schema: "verify" }, "drizzle");
  }
}

/** Creates a `DrizzleRsiStore` backed by a Drizzle PostgreSQL database instance. */
export function createDrizzleRsiStore(
  db: DrizzleDatabaseLike,
  options: DrizzleRsiStoreOptions = {},
): DrizzleRsiStore {
  return new DrizzleRsiStore(db, options);
}

/** Adapts a Drizzle PostgreSQL database to the `SqlDriver` seam. */
export function drizzleDriver(db: DrizzleDatabaseLike): SqlDriver {
  const run =
    (target: Pick<DrizzleDatabaseLike, "execute">): SqlQuery =>
    async (text, params = []) =>
      rowsOf(await target.execute(toSql(text, params)));

  return {
    query: run(db),
    transaction: (fn) => db.transaction((tx) => fn(run(tx))),
  };
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isDollarTagStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

function isDollarTagChar(code: number): boolean {
  return isDollarTagStart(code) || isDigit(code);
}

function matchDollarQuoteTag(text: string, start: number): string | undefined {
  if (text[start] !== "$") return undefined;

  if (text[start + 1] === "$") return "$$";

  const first = text.charCodeAt(start + 1);

  if (Number.isNaN(first) || !isDollarTagStart(first)) return undefined;

  let cursor = start + 2;

  while (cursor < text.length && isDollarTagChar(text.charCodeAt(cursor))) {
    cursor += 1;
  }

  if (text[cursor] === "$") {
    return text.slice(start, cursor + 1);
  }

  return undefined;
}

function toSql(text: string, params: readonly unknown[]): SQL {
  const chunks: SQL[] = [];
  let rawStart = 0;
  let index = 0;

  while (index < text.length) {
    const ch = text[index];

    if (ch === "'" || ch === '"') {
      const quote = ch;
      index += 1;

      while (index < text.length) {
        if (text[index] === quote) {
          if (text[index + 1] === quote) {
            index += 2;
            continue;
          }

          index += 1;
          break;
        }

        index += 1;
      }

      continue;
    }

    if (ch === "-" && text[index + 1] === "-") {
      index += 2;

      while (index < text.length && text[index] !== "\n") {
        index += 1;
      }

      continue;
    }

    if (ch === "/" && text[index + 1] === "*") {
      index += 2;

      while (index < text.length) {
        if (text[index] === "*" && text[index + 1] === "/") {
          index += 2;
          break;
        }

        index += 1;
      }

      continue;
    }

    if (ch === "$") {
      const dollarTag = matchDollarQuoteTag(text, index);

      if (dollarTag !== undefined) {
        const closingIndex = text.indexOf(dollarTag, index + dollarTag.length);
        index = closingIndex === -1 ? text.length : closingIndex + dollarTag.length;
        continue;
      }

      let digitEnd = index + 1;

      while (digitEnd < text.length && isDigit(text.charCodeAt(digitEnd))) {
        digitEnd += 1;
      }

      if (digitEnd > index + 1) {
        const paramIndex = Number(text.slice(index + 1, digitEnd));

        if (!Number.isSafeInteger(paramIndex) || paramIndex < 1 || paramIndex > params.length) {
          throw new RsiStorageError(
            `SQL parameter placeholder $${paramIndex} is out of range for ${params.length} bound parameter(s).`,
          );
        }

        if (index > rawStart) {
          chunks.push(sql.raw(text.slice(rawStart, index)));
        }

        chunks.push(sql`${params[paramIndex - 1] ?? null}`);
        index = digitEnd;
        rawStart = index;
        continue;
      }
    }

    index += 1;
  }

  if (rawStart < text.length || chunks.length === 0) {
    chunks.push(sql.raw(text.slice(rawStart)));
  }

  return sql.join(chunks, sql.raw(""));
}

function rowsOf(result: unknown): SqlRow[] {
  if (Array.isArray(result)) return result as SqlRow[];

  const rows = (result as { rows?: unknown } | null)?.rows;
  return Array.isArray(rows) ? (rows as SqlRow[]) : [];
}
