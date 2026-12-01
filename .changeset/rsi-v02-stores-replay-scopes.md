---
"@anvia/rsi": minor
---

Add v0.2 production scale, deterministic trace replay, and layered scoped overrides to `@anvia/rsi`:

- Multi-host PostgreSQL `RsiStore` adapters via `@anvia/rsi/postgres`, `@anvia/rsi/drizzle` (with `anviaRsiTables`), and `@anvia/rsi/prisma` (with `prismaRsiSchema`).
- Deterministic trace-to-eval replay using fail-closed recorded tool stubs (`createRecordedToolStubController`, `replayRecordedRun`, `buildReplayEvalCases`, `createTraceReplayTarget`, `rsi.replayRuns()`, and optional `evals.replay` gating inside `evolve()`).
- Layered per-tenant overrides (`code -> global -> scopeKey`) with scoped rollouts, isolated budgets and locks, `setScopeOverride()`, `clearScope()`, `listRollouts()`, and `evolve({ scopeKey })`.
