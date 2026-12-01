# `@anvia/rsi`

Embeddable, eval-gated Recursive Self-Improvement (RSI) for production Anvia agent harnesses.

## Overview

`@anvia/rsi` separates an agent into two explicit layers:

1. **Code-owned immutable skeleton** — `id`, `guardrails`, `outputSchema`, tool implementations (`call`, `parseInput`, `requiresApproval`), `mcpServers`, `memory.store`, `observability`, `middlewares`, `lifecycle`, and the allowlisted `models` catalog. RSI can never weaken or alter these boundaries.
2. **Bounded evolvable surface** — explicitly opted-in harness configuration validated against min/max and allowlist bounds:
   - `instructions`
   - `skills` (virtual playbooks with `allowCreate` / `allowUpdate` / `allowDelete`, `maxSkills`, `maxSkillLength`)
   - `toolDescriptions` (allowlisted tools)
   - `model` (allowlisted model catalog keys)
   - `controls`, `temperature`, `maxTokens`, `maxTurns`, `retries`, `toolChoice`
   - `retrieval` (named `VectorContext` `topK`, `minScore`, `candidateTopK`)
   - `compaction` (`afterTokens`, `recentTurns`, `recentTokens`)

## Production Loop

1. **Hot path (`generate` / `stream` / `resolveAgent`)**:
   - Deterministically routes sessions to the `champion` or sticky `canary` revision (no mid-session switching and zero extra LLM calls).
   - Attaches `RsiObserver` alongside any user `AgentObserver`s, stamps `trace.version = revision.id`, redacts sensitive payloads via `@anvia/core/redaction`, and records automatic implicit failure signals (`run_failed`, `guardrail_blocked`, `max_turns_exhausted`, `tool_error`, `tool_retry_loop`).
   - Accepts explicit application feedback via `recordFeedback(runId, { score, label, comment, metadata })`.
2. **Async Evolution (`evolve()`)**:
   - Acquires an exclusive store lease lock and checks `paused`, active canary, cooldowns, and `maxCyclesPerDay`.
   - Triages failing and negatively scored runs, then invokes the Coach (`coach.model` or custom `coach.propose`) with the champion config, declared bounds, failure clusters, and rejection history.
   - Validates the proposed `HarnessPatch` against bounds and runs `@anvia/core/evals` (`runEvalSuite` + `compareEvalResults`) under a multi-objective `PromotionPolicy` (quality delta, max regressions, cost ratio, latency ratio).
3. **Rollout & Circuit Breaker (`checkRollouts()`)**:
   - `mode: "manual"` (default): parks passing candidates at `pending_approval` until `approve(revisionId)` is called.
   - `mode: "canary"`: rolls out through configured traffic stages (`stages`, `minRunsPerStage`, `minStageDurationMs`) and automatically rolls back to the champion if live `errorRate`, `guardrailBlockRate`, `negativeFeedbackRate`, or `costRatio` exceeds `rollbackOn` thresholds.
   - `mode: "auto"`: promotes immediately after passing the eval gate.

## Subpath Exports

- `@anvia/rsi`: `defineEvolvableAgent`, `createRsi`, `InMemoryRsiStore`, bounds/diff helpers, observer/routing/gate/rollout utilities, and typed errors.
- `@anvia/rsi/sqlite`: `SqliteRsiStore` and `createSqliteRsiStore` backed by Node's built-in `node:sqlite`.

## Control Operations

```ts
await rsi.listRevisions();
await rsi.diffRevisions(fromId, toId);
await rsi.getRevisionMetrics(revisionId);
await rsi.approve(revisionId);
await rsi.reject(revisionId, "Needs manual review");
await rsi.promote(revisionId);
await rsi.rollback({ reason: "Incident mitigation" });
await rsi.pause();
await rsi.resume();
```
