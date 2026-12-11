import { createRequire } from "node:module";

export type SqliteStatement = {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  run(...params: unknown[]): unknown;
};

export type SqliteDatabase = {
  exec(sql: string): unknown;
  prepare(sql: string): SqliteStatement;
  close(): void;
};

type SqliteDatabaseConstructor = new (path: string) => SqliteDatabase;

let cachedConstructor: SqliteDatabaseConstructor | undefined;

export function openSqliteDatabase(path: string): SqliteDatabase {
  const DatabaseCtor = loadSqliteConstructor();
  return new DatabaseCtor(path);
}

function loadSqliteConstructor(): SqliteDatabaseConstructor {
  if (cachedConstructor !== undefined) {
    return cachedConstructor;
  }

  const require = createRequire(import.meta.url);
  const bunCtor = loadBunSqlite(require);

  if (bunCtor !== undefined) {
    cachedConstructor = createBunAdapterConstructor(bunCtor);
    return cachedConstructor;
  }

  try {
    const nodeSqlite = require("node:sqlite") as { DatabaseSync: SqliteDatabaseConstructor };
    cachedConstructor = nodeSqlite.DatabaseSync;
    return cachedConstructor;
  } catch (error) {
    throw new Error(
      "@anvia/rsi/sqlite requires a runtime with node:sqlite or bun:sqlite support.",
      {
        cause: error,
      },
    );
  }
}

function loadBunSqlite(require: NodeJS.Require): SqliteDatabaseConstructor | undefined {
  if (process.versions.bun === undefined) {
    return undefined;
  }

  try {
    return (require("bun:sqlite") as { Database: SqliteDatabaseConstructor }).Database;
  } catch {
    return undefined;
  }
}

function createBunAdapterConstructor(
  BunDatabaseCtor: SqliteDatabaseConstructor,
): SqliteDatabaseConstructor {
  return class BunDatabaseAdapter implements SqliteDatabase {
    private readonly db: SqliteDatabase;

    constructor(path: string) {
      this.db = new BunDatabaseCtor(path);
    }

    exec(sql: string): void {
      this.db.exec(sql);
    }

    prepare(sql: string): SqliteStatement {
      const statement = this.db.prepare(sql);
      return {
        all: (...params: unknown[]) => statement.all(...params),
        get: (...params: unknown[]) => {
          const row = statement.get(...params);
          return row === null ? undefined : row;
        },
        run: (...params: unknown[]) => statement.run(...params),
      };
    }

    close(): void {
      this.db.close();
    }
  };
}
