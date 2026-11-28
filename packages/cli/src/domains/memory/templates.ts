import type { MemoryBackendName, PrismaMajorVersion } from "./catalog";

export const envSectionStart = "# anvia-memory:start";
export const envSectionEnd = "# anvia-memory:end";

export const gitignoreSectionStart = "# anvia-memory:start";
export const gitignoreSectionEnd = "# anvia-memory:end";

export type MemoryTemplateOptions = {
  backend: MemoryBackendName;
  typescript: boolean;
  dbPath?: string;
  envVar?: string;
  prismaVersion?: PrismaMajorVersion;
};

export function renderMemoryHelperFile(options: MemoryTemplateOptions): string {
  if (options.backend === "sqlite") {
    return renderSqliteHelper(options.dbPath ?? "data/anvia-memory.sqlite");
  }

  if (options.backend === "postgres") {
    return renderPostgresHelper(options.envVar ?? "DATABASE_URL", options.typescript);
  }

  if (options.backend === "drizzle") {
    return renderDrizzleHelper(options.typescript);
  }

  return renderPrismaHelper(options.prismaVersion ?? "7", options.typescript);
}

export function renderPostgresEnvSection(envVar: string): string {
  return [
    envSectionStart,
    `${envVar}=postgresql://postgres:postgres@localhost:5432/anvia`,
    envSectionEnd,
  ].join("\n");
}

export function renderSqliteGitignoreSection(dbPath: string): string {
  return [
    gitignoreSectionStart,
    dbPath,
    `${dbPath}-wal`,
    `${dbPath}-shm`,
    gitignoreSectionEnd,
  ].join("\n");
}

function renderSqliteHelper(dbPath: string): string {
  return [
    'import { SqliteMemoryClient } from "@anvia/memory-sqlite";',
    "",
    `const defaultPath = ${JSON.stringify(dbPath)};`,
    "",
    "export async function createMemoryStore(path = defaultPath) {",
    "  const database = new SqliteMemoryClient({ path });",
    "  const store = database.memoryStore();",
    "  await store.ensure();",
    "",
    "  return { database, store };",
    "}",
    "",
  ].join("\n");
}

function renderPostgresHelper(envVar: string, typescript: boolean): string {
  const param = typescript
    ? `connectionString: string | undefined = process.env.${envVar}`
    : `connectionString = process.env.${envVar}`;

  return [
    'import { PostgresMemoryClient } from "@anvia/memory-postgres";',
    "",
    `export async function createMemoryStore(${param}) {`,
    "  if (!connectionString) {",
    `    throw new Error("Missing ${envVar} environment variable for @anvia/memory-postgres.");`,
    "  }",
    "",
    "  const database = new PostgresMemoryClient({ connectionString });",
    "  const store = database.memoryStore();",
    "  await store.ensure();",
    "",
    "  return { database, store };",
    "}",
    "",
  ].join("\n");
}

function renderDrizzleHelper(typescript: boolean): string {
  if (typescript) {
    return [
      'import { DrizzleMemoryStore, type DrizzleMemoryStoreOptions } from "@anvia/memory-drizzle";',
      "",
      'export type MemoryDb = DrizzleMemoryStoreOptions["db"];',
      "",
      "export async function createMemoryStore(db: MemoryDb) {",
      "  const store = new DrizzleMemoryStore({ db });",
      "  await store.validate();",
      "",
      "  return store;",
      "}",
      "",
    ].join("\n");
  }

  return [
    'import { DrizzleMemoryStore } from "@anvia/memory-drizzle";',
    "",
    "export async function createMemoryStore(db) {",
    "  const store = new DrizzleMemoryStore({ db });",
    "  await store.validate();",
    "",
    "  return store;",
    "}",
    "",
  ].join("\n");
}

function renderPrismaHelper(prismaVersion: PrismaMajorVersion, typescript: boolean): string {
  const specifier = prismaVersion === "8" ? "@anvia/memory-prisma/v8" : "@anvia/memory-prisma";

  if (typescript) {
    return [
      `import { PrismaMemoryStore, type PrismaMemoryStoreOptions } from "${specifier}";`,
      "",
      'export type MemoryPrismaClient = NonNullable<PrismaMemoryStoreOptions["client"]>;',
      "",
      "export async function createMemoryStore(client: MemoryPrismaClient) {",
      "  const store = new PrismaMemoryStore({ client });",
      "  await store.validate();",
      "",
      "  return store;",
      "}",
      "",
    ].join("\n");
  }

  return [
    `import { PrismaMemoryStore } from "${specifier}";`,
    "",
    "export async function createMemoryStore(client) {",
    "  const store = new PrismaMemoryStore({ client });",
    "  await store.validate();",
    "",
    "  return store;",
    "}",
    "",
  ].join("\n");
}
