import { closeSync, openSync } from "node:fs";
import { createRequire } from "node:module";
import type { DatabaseSync as NodeDatabaseSync } from "node:sqlite";

type BunStatement = {
  all(...params: unknown[]): unknown[];
  get(...params: unknown[]): unknown;
  iterate(...params: unknown[]): IterableIterator<unknown>;
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
};

type BunDatabase = {
  readonly inTransaction: boolean;
  exec(sql: string): unknown;
  prepare(sql: string): BunStatement;
  close(): void;
};

type BunDatabaseConstructor = new (path: string, options?: { readonly?: boolean }) => BunDatabase;

type NodeDatabaseConstructor = new (
  path: string,
  options?: { readOnly?: boolean },
) => NodeDatabaseSync;

type NodeSqliteModule = {
  DatabaseSync: NodeDatabaseConstructor;
  backup(source: NodeDatabaseSync, destination: string): Promise<number>;
};

let cachedDriver:
  | {
      kind: "bun";
      DatabaseSync: NodeDatabaseConstructor;
    }
  | {
      kind: "node";
      DatabaseSync: NodeDatabaseConstructor;
      backup: NodeSqliteModule["backup"];
    }
  | undefined;

export function openSqliteDatabase(
  path: string,
  options?: { readOnly?: boolean },
): NodeDatabaseSync {
  const driver = loadSqliteDriver();
  return options === undefined
    ? new driver.DatabaseSync(path)
    : new driver.DatabaseSync(path, options);
}

export async function backupSqliteDatabase(
  source: NodeDatabaseSync,
  destination: string,
): Promise<void> {
  const driver = loadSqliteDriver();

  if (driver.kind === "bun") {
    source.prepare("VACUUM INTO ?").run(destination);
    return;
  }

  closeSync(openSync(destination, "wx", 0o600));
  await driver.backup(source, destination);
}

function loadSqliteDriver() {
  if (cachedDriver !== undefined) {
    return cachedDriver;
  }

  const require = createRequire(import.meta.url);

  if (process.versions.bun !== undefined) {
    try {
      const bunSqlite = require("bun:sqlite") as { Database: BunDatabaseConstructor };
      cachedDriver = {
        kind: "bun",
        DatabaseSync: createBunAdapterConstructor(bunSqlite.Database),
      };
      return cachedDriver;
    } catch {
      cachedDriver = undefined;
    }
  }

  try {
    const nodeSqlite = require("node:sqlite") as NodeSqliteModule;
    cachedDriver = {
      kind: "node",
      DatabaseSync: nodeSqlite.DatabaseSync,
      backup: nodeSqlite.backup,
    };
    return cachedDriver;
  } catch (error) {
    throw new Error("@anvia/durable requires a runtime with node:sqlite or bun:sqlite support.", {
      cause: error,
    });
  }
}

function createBunAdapterConstructor(
  BunDatabaseCtor: BunDatabaseConstructor,
): NodeDatabaseConstructor {
  class BunDatabaseSyncAdapter {
    private readonly db: BunDatabase;

    constructor(path: string, options?: { readOnly?: boolean }) {
      this.db =
        options?.readOnly === true
          ? new BunDatabaseCtor(path, { readonly: true })
          : new BunDatabaseCtor(path);
    }

    get isTransaction(): boolean {
      return this.db.inTransaction;
    }

    exec(sql: string): void {
      this.db.exec(sql);
    }

    prepare(sql: string) {
      const statement = this.db.prepare(sql);
      return {
        all: (...params: unknown[]) => statement.all(...params),
        get: (...params: unknown[]) => {
          const row = statement.get(...params);
          return row === null ? undefined : row;
        },
        iterate: (...params: unknown[]) => statement.iterate(...params),
        run: (...params: unknown[]) => statement.run(...params),
      };
    }

    close(): void {
      this.db.close();
    }
  }

  return BunDatabaseSyncAdapter as unknown as NodeDatabaseConstructor;
}
