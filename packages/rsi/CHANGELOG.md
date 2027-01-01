# @anvia/rsi

## 0.4.1

### Patch Changes

- 3d9644f: Allow `require()` of every entrypoint, so CommonJS code such as an Electron main process can load the packages on Node.js 22.12 or newer.

## 0.4.0

### Minor Changes

- 25b615e: Support `bun:sqlite` automatically under Bun in `@anvia/durable` (including SQLite backup/restore via `VACUUM INTO`), `@anvia/rsi/sqlite`, and `@anvia/studio`, and default `@anvia/cli` package manager detection to `bun` when no lockfile or user agent is present.

## 0.3.1

### Patch Changes

- d9de736: Update upstream runtime dependencies within their current major versions:

  - Provider SDKs: `@anthropic-ai/sdk` 1.19, `@anthropic-ai/vertex-sdk` 1.2, and `openai` 7.72 for `@anvia/openai`, `@anvia/azure`, and `@anvia/grok`.
  - `@modelcontextprotocol/client` 2.5 and `undici` 8.14 for `@anvia/mcp`; `redis` 6.4, `@lancedb/lancedb` 0.42, `weaviate-client` 3.15.4, and `@zilliz/milvus2-sdk-node` 3.0.11 for the vector adapters.
  - `@anvia/lens` moves the OTLP exporters to `0.302.x` and `@opentelemetry/resources`, `sdk-logs`, and `sdk-trace` to 3.1.2.
  - `@anvia/react` and `@anvia/studio` pick up patch releases of Radix, Tiptap, `marked`, `tailwind-merge`, `@fontsource-variable/*`, and TanStack Router.
  - Raise the `@prisma/client` and `drizzle-orm` peer floors to `>=7.10.1` and `>=0.45.4`.

  `@anvia/langfuse` is intentionally unchanged: `@langfuse/otel@6.x` still requires the OpenTelemetry 2.x line, which caps `@opentelemetry/api` below 1.10.0, while the 3.x line requires 1.10.0 or newer.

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
