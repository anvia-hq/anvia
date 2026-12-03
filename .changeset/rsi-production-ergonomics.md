---
"@anvia/rsi": minor
---

Improve production ergonomics across `@anvia/rsi`:

- Add `memoryRunId` correlation on `RsiRunRecord` (preserving `@anvia/core`'s execution `runId` even during `rsi.stream()`) and make observer trace capture bounds configurable (`coach.maxToolSteps`, `coach.maxSnippetLength`, `coach.maxToolTraceLength`).
- Add typed `evolve({ onProgress })` lifecycle callbacks covering `triaging`, `coaching`, `evaluating_static`, `evaluating_replay`, and `decided` phases.
- Add `reconcileStaleEvaluations()`, `getEvolutionLock()`, `store.getLock()`, optional `evolve({ throwOnLockConflict: true })`, structured `RsiLockError` (`lockKey`, `holderId`, `expiresAt`), and export missing operational defaults/helpers (`buildScopedLockKey`, `selectEvolutionEvidence`, `reconcileStaleEvaluatingRevisions`, and default constants).
- Add prompt-cache-aware `"billable"` coach token budgeting (`budgets.coachTokenBudgetMode`, `budgets.cachedInputTokenWeight`, `computeEffectiveCoachTokens()`), expose `budget` and `abortSignal` on `CoachProposeContext`, and add `minBaselineTokensForCostGate` and `maxTokenDeltaAllowance` to `RsiPromotionPolicy`.
- Add `createOfflineToolTransform()` and `evals.isolation` so static evaluation gates and offline workers can enforce fail-closed tool/MCP/memory isolation without custom wrappers.
- Add `createRsiAdmin()` for lightweight control-plane, API, and dashboard operations without instantiating a `CompletionModel` or agent harness.
