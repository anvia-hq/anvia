# @anvia/rsi

## 0.2.0

### Minor Changes

- 5a17c24: Introduce `@anvia/rsi` for embeddable, eval-gated recursive self-improvement of production Anvia agent harnesses, including bounded harness specifications, redacted run and implicit signal capture, Coach patch proposals with rejection memory, `@anvia/core/evals` verification gating, manual/canary/auto rollout with circuit-breaker rollback, and in-memory plus SQLite (`@anvia/rsi/sqlite`) stores.
- 36e9052: Add `evolvable.custom` surfaces (`defineCustomValue` and `defineCustomCollection`) with Zod schema validation, domain invariant hooks (`validate` / `validateItem`), dynamic `apply()` agent extensions (`tools`, `context`, `instructions`), typed Coach proposal schema generation, per-surface diffs, and layered scoped collection overrides; add lazy `delivery: "tool"` mode for `evolvable.skills`.
- 7bf4021: Add v0.2 production scale, deterministic trace replay, and layered scoped overrides to `@anvia/rsi`:

  - Multi-host PostgreSQL `RsiStore` adapters via `@anvia/rsi/postgres`, `@anvia/rsi/drizzle` (with `anviaRsiTables`), and `@anvia/rsi/prisma` (with `prismaRsiSchema`).
  - Deterministic trace-to-eval replay using fail-closed recorded tool stubs (`createRecordedToolStubController`, `replayRecordedRun`, `buildReplayEvalCases`, `createTraceReplayTarget`, `rsi.replayRuns()`, and optional `evals.replay` gating inside `evolve()`).
  - Layered per-tenant overrides (`code -> global -> scopeKey`) with scoped rollouts, isolated budgets and locks, `setScopeOverride()`, `clearScope()`, `listRollouts()`, and `evolve({ scopeKey })`.

- 8806fb6: Add developer API and UI integration utilities in `@anvia/rsi/protocol` (Zod request/query parsers and pure UI view-model helpers), `@anvia/rsi/http` (Web Standard `Request -> Response` handler, `getRsiOverview`, and sanitized error mapper supporting single-runtime and multi-agent registries), and `@anvia/rsi/client` (browser-safe typed `fetch` client).
