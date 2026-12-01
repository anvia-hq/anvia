import { desc, sql } from "drizzle-orm";
import { bigserial, check, index, integer, pgTable, primaryKey, text } from "drizzle-orm/pg-core";

/**
 * Drizzle PostgreSQL table definitions for `@anvia/rsi`.
 * Re-export these tables from your application's Drizzle schema so `drizzle-kit` manages migrations.
 */
export const anviaRsiMeta = pgTable(
  "anvia_rsi_meta",
  {
    singleton: integer("singleton").primaryKey(),
    version: integer("version").notNull(),
  },
  (table) => [check("anvia_rsi_meta_singleton_check", sql`${table.singleton} = 1`)],
);

export const anviaRsiRevisions = pgTable(
  "anvia_rsi_revisions",
  {
    seq: bigserial("seq", { mode: "number" }).notNull().unique(),
    id: text("id").primaryKey(),
    agentId: text("agent_id").notNull(),
    scopeKey: text("scope_key").notNull().default(""),
    status: text("status").notNull(),
    createdAt: text("created_at").notNull(),
    record: text("record").notNull(),
  },
  (table) => [
    index("anvia_rsi_revisions_agent").on(table.agentId, table.scopeKey, desc(table.seq)),
  ],
);

export const anviaRsiRollouts = pgTable(
  "anvia_rsi_rollouts",
  {
    agentId: text("agent_id").notNull(),
    scopeKey: text("scope_key").notNull().default(""),
    record: text("record").notNull(),
  },
  (table) => [primaryKey({ columns: [table.agentId, table.scopeKey] })],
);

export const anviaRsiRuns = pgTable(
  "anvia_rsi_runs",
  {
    seq: bigserial("seq", { mode: "number" }).notNull().unique(),
    runId: text("run_id").primaryKey(),
    agentId: text("agent_id").notNull(),
    revisionId: text("revision_id").notNull(),
    role: text("role").notNull(),
    scopeKey: text("scope_key"),
    createdAt: text("created_at").notNull(),
    record: text("record").notNull(),
  },
  (table) => [
    index("anvia_rsi_runs_agent_rev").on(table.agentId, table.revisionId, desc(table.seq)),
    index("anvia_rsi_runs_agent_scope").on(table.agentId, table.scopeKey, desc(table.seq)),
  ],
);

export const anviaRsiSignals = pgTable(
  "anvia_rsi_signals",
  {
    seq: bigserial("seq", { mode: "number" }).notNull().unique(),
    id: text("id").primaryKey(),
    runId: text("run_id").notNull(),
    agentId: text("agent_id").notNull(),
    revisionId: text("revision_id").notNull(),
    createdAt: text("created_at").notNull(),
    record: text("record").notNull(),
  },
  (table) => [
    index("anvia_rsi_signals_agent").on(table.agentId, table.revisionId, desc(table.seq)),
    index("anvia_rsi_signals_run").on(table.runId),
  ],
);

export const anviaRsiEvalReceipts = pgTable(
  "anvia_rsi_eval_receipts",
  {
    seq: bigserial("seq", { mode: "number" }).notNull().unique(),
    id: text("id").primaryKey(),
    agentId: text("agent_id").notNull(),
    revisionId: text("revision_id").notNull(),
    createdAt: text("created_at").notNull(),
    record: text("record").notNull(),
  },
  (table) => [
    index("anvia_rsi_eval_receipts_rev").on(table.revisionId, desc(table.seq)),
    index("anvia_rsi_eval_receipts_agent").on(table.agentId, desc(table.seq)),
  ],
);

export const anviaRsiCycles = pgTable(
  "anvia_rsi_cycles",
  {
    seq: bigserial("seq", { mode: "number" }).notNull().unique(),
    id: text("id").primaryKey(),
    agentId: text("agent_id").notNull(),
    scopeKey: text("scope_key").notNull().default(""),
    createdAt: text("created_at").notNull(),
    record: text("record").notNull(),
  },
  (table) => [index("anvia_rsi_cycles_agent").on(table.agentId, table.scopeKey, desc(table.seq))],
);

export const anviaRsiLocks = pgTable("anvia_rsi_locks", {
  lockKey: text("lock_key").primaryKey(),
  owner: text("owner").notNull(),
  expiresAt: text("expires_at").notNull(),
});

/** All Drizzle table definitions required by `@anvia/rsi/drizzle`. */
export const anviaRsiTables = {
  anviaRsiMeta,
  anviaRsiRevisions,
  anviaRsiRollouts,
  anviaRsiRuns,
  anviaRsiSignals,
  anviaRsiEvalReceipts,
  anviaRsiCycles,
  anviaRsiLocks,
} as const;

export const drizzleRsiExportNames = Object.keys(anviaRsiTables) as ReadonlyArray<
  keyof typeof anviaRsiTables
>;
