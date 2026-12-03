# @anvia/rsi

## 0.3.0

### Minor Changes

- e9082a1: Upsert signals by `id` in `InMemoryRsiStore`, key explicit feedback signals by `feedback:${runId}`, reap stale `evaluating` revisions left by interrupted cycles, select evolution evidence across champion lineage while excluding consumed `evidenceRunIds`, and add `getEvolveReadiness()` to `RsiRuntime`.
- 4b86086: Improve production ergonomics across `@anvia/rsi`:

  - Add `memoryRunId` correlation on `RsiRunRecord` (preserving `@anvia/core`'s execution `runId` even during `rsi.stream()`) and make observer trace capture bounds configurable (`coach.maxToolSteps`, `coach.maxSnippetLength`, `coach.maxToolTraceLength`).
  - Add typed `evolve({ onProgress })` lifecycle callbacks covering `triaging`, `coaching`, `evaluating_static`, `evaluating_replay`, and `decided` phases.
  - Add `reconcileStaleEvaluations()`, `getEvolutionLock()`, `store.getLock()`, optional `evolve({ throwOnLockConflict: true })`, structured `RsiLockError` (`lockKey`, `holderId`, `expiresAt`), and export missing operational defaults/helpers (`buildScopedLockKey`, `selectEvolutionEvidence`, `reconcileStaleEvaluatingRevisions`, and default constants).
  - Add prompt-cache-aware `"billable"` coach token budgeting (`budgets.coachTokenBudgetMode`, `budgets.cachedInputTokenWeight`, `computeEffectiveCoachTokens()`), expose `budget` and `abortSignal` on `CoachProposeContext`, and add `minBaselineTokensForCostGate` and `maxTokenDeltaAllowance` to `RsiPromotionPolicy`.
  - Add `createOfflineToolTransform()` and `evals.isolation` so static evaluation gates and offline workers can enforce fail-closed tool/MCP/memory isolation without custom wrappers.
  - Add `createRsiAdmin()` for lightweight control-plane, API, and dashboard operations without instantiating a `CompletionModel` or agent harness.

## 0.2.0

### Minor Changes

- 5a17c24: Introduce `@anvia/rsi` for embeddable, eval-gated recursive self-improvement of production Anvia agent harnesses, including bounded harness specifications, redacted run and implicit signal capture, Coach patch proposals with rejection memory, `@anvia/core/evals` verification gating, manual/canary/auto rollout with circuit-breaker rollback, and in-memory plus SQLite (`@anvia/rsi/sqlite`) stores.
- 36e9052: Add `evolvable.custom` surfaces (`defineCustomValue` and `defineCustomCollection`) with Zod schema validation, domain invariant hooks (`validate` / `validateItem`), dynamic `apply()` agent extensions (`tools`, `context`, `instructions`), typed Coach proposal schema generation, per-surface diffs, and layered scoped collection overrides; add lazy `delivery: "tool"` mode for `evolvable.skills`.
- 7bf4021: Add v0.2 production scale, deterministic trace replay, and layered scoped overrides to `@anvia/rsi`:

  - Multi-host PostgreSQL `RsiStore` adapters via `@anvia/rsi/postgres`, `@anvia/rsi/drizzle` (with `anviaRsiTables`), and `@anvia/rsi/prisma` (with `prismaRsiSchema`).
  - Deterministic trace-to-eval replay using fail-closed recorded tool stubs (`createRecordedToolStubController`, `replayRecordedRun`, `buildReplayEvalCases`, `createTraceReplayTarget`, `rsi.replayRuns()`, and optional `evals.replay` gating inside `evolve()`).
  - Layered per-tenant overrides (`code -> global -> scopeKey`) with scoped rollouts, isolated budgets and locks, `setScopeOverride()`, `clearScope()`, `listRollouts()`, and `evolve({ scopeKey })`.

- 8806fb6: Add developer API and UI integration utilities in `@anvia/rsi/protocol` (Zod request/query parsers and pure UI view-model helpers), `@anvia/rsi/http` (Web Standard `Request -> Response` handler, `getRsiOverview`, and sanitized error mapper supporting single-runtime and multi-agent registries), and `@anvia/rsi/client` (browser-safe typed `fetch` client).
