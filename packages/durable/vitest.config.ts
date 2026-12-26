import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const shimFor = (name: string) =>
  fileURLToPath(new URL(`./test/helpers/${name}-as-sqlite.ts`, import.meta.url));

/** The Drizzle and Prisma adapters share the SQL layer, so a core subset is enough for them. */
const adapterScenarios = [
  "test/runtime.test.ts",
  "test/tasks.test.ts",
  "test/goals.test.ts",
  "test/graph.test.ts",
  "test/scheduling.test.ts",
  "test/steering.test.ts",
  "test/blob-references.test.ts",
  "test/blob-outcomes.test.ts",
  "test/compaction.test.ts",
  "test/execution.test.ts",
];

/** Test files that inspect SQLite files, backups, child processes or SQLite internals directly. */
const sqliteOnly = [
  "test/postgres-store.test.ts",
  "test/claims.test.ts",
  "test/worker-mode.test.ts",
  "test/client.test.ts",
  "test/worker-class.test.ts",
  "test/graph-claims.test.ts",
  "test/task-claims.test.ts",
  "test/client-tasks.test.ts",
  "test/drizzle-store.test.ts",
  "test/prisma-store.test.ts",
  "test/hardening.test.ts",
  "test/storage.test.ts",
  "test/journal.test.ts",
  "test/goal-recovery.test.ts",
  "test/task-recovery.test.ts",
  "test/recorded-memory-sqlite.test.ts",
];

const groupOrders: Record<string, number> = {
  postgres: 1,
  drizzle: 2,
};

export default defineConfig({
  test: {
    environment: "node",
    /**
     * The sqlite project runs the same scenarios as the adapter projects, many of which coordinate
     * real workers, polling and PGlite. The adapter projects already allow 30s; leaving sqlite on the
     * 5s default made the identical scenario fail there but pass on an adapter project under load.
     */
    testTimeout: 30_000,
    hookTimeout: 30_000,
    /** `expect.poll` has its own limit, 1s by default, which slow CI runners exceed on PGlite. */
    expect: { poll: { timeout: 10_000 } },
    setupFiles: [fileURLToPath(new URL("./test/helpers/wait-limits.ts", import.meta.url))],
    projects: [
      { extends: true, test: { name: "sqlite" } },
      project("postgres", "postgres"),
      project("drizzle", "drizzle", adapterScenarios),
      project("prisma", "prisma", adapterScenarios),
    ],
  },
});

function project(name: string, shim: string, only?: string[]) {
  return {
    extends: true as const,
    resolve: { alias: [{ find: /^(\.\.\/)+src\/sqlite\.js$/, replacement: shimFor(shim) }] },
    test: {
      name,
      env: { ANVIA_TEST_STORE: "postgres" },
      maxWorkers: 4,
      sequence: { groupOrder: groupOrders[name] ?? 3 },
      include: only ?? ["**/*.{test,spec}.?(c|m)[jt]s?(x)"],
      exclude: ["**/node_modules/**", ...sqliteOnly],
    },
  };
}
