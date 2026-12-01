/** Schema version read and written by SQL-backed `RsiStore` adapters. */
export const SQL_SCHEMA_VERSION = 2;

/** Every table required by the Postgres, Drizzle, and Prisma `RsiStore` adapters. */
export const SQL_TABLES = [
  "anvia_rsi_meta",
  "anvia_rsi_revisions",
  "anvia_rsi_rollouts",
  "anvia_rsi_runs",
  "anvia_rsi_signals",
  "anvia_rsi_eval_receipts",
  "anvia_rsi_cycles",
  "anvia_rsi_locks",
] as const;

/**
 * Idempotent Postgres DDL statements matching the Drizzle (`@anvia/rsi/drizzle`) and
 * Prisma (`@anvia/rsi/prisma`) table definitions.
 */
export const POSTGRES_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS anvia_rsi_meta (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    version INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS anvia_rsi_revisions (
    seq BIGSERIAL NOT NULL UNIQUE,
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    scope_key TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    record TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS anvia_rsi_revisions_agent ON anvia_rsi_revisions (agent_id, scope_key, seq DESC)`,
  `CREATE TABLE IF NOT EXISTS anvia_rsi_rollouts (
    agent_id TEXT NOT NULL,
    scope_key TEXT NOT NULL DEFAULT '',
    record TEXT NOT NULL,
    PRIMARY KEY (agent_id, scope_key)
  )`,
  `CREATE TABLE IF NOT EXISTS anvia_rsi_runs (
    seq BIGSERIAL NOT NULL UNIQUE,
    run_id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    revision_id TEXT NOT NULL,
    role TEXT NOT NULL,
    scope_key TEXT,
    created_at TEXT NOT NULL,
    record TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS anvia_rsi_runs_agent_rev ON anvia_rsi_runs (agent_id, revision_id, seq DESC)`,
  `CREATE INDEX IF NOT EXISTS anvia_rsi_runs_agent_scope ON anvia_rsi_runs (agent_id, scope_key, seq DESC)`,
  `CREATE TABLE IF NOT EXISTS anvia_rsi_signals (
    seq BIGSERIAL NOT NULL UNIQUE,
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    revision_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    record TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS anvia_rsi_signals_agent ON anvia_rsi_signals (agent_id, revision_id, seq DESC)`,
  `CREATE INDEX IF NOT EXISTS anvia_rsi_signals_run ON anvia_rsi_signals (run_id)`,
  `CREATE TABLE IF NOT EXISTS anvia_rsi_eval_receipts (
    seq BIGSERIAL NOT NULL UNIQUE,
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    revision_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    record TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS anvia_rsi_eval_receipts_rev ON anvia_rsi_eval_receipts (revision_id, seq DESC)`,
  `CREATE INDEX IF NOT EXISTS anvia_rsi_eval_receipts_agent ON anvia_rsi_eval_receipts (agent_id, seq DESC)`,
  `CREATE TABLE IF NOT EXISTS anvia_rsi_cycles (
    seq BIGSERIAL NOT NULL UNIQUE,
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    scope_key TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    record TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS anvia_rsi_cycles_agent ON anvia_rsi_cycles (agent_id, scope_key, seq DESC)`,
  `CREATE TABLE IF NOT EXISTS anvia_rsi_locks (
    lock_key TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    expires_at TEXT NOT NULL
  )`,
];
