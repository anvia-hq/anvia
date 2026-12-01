# 0003: Introduce `@anvia/rsi` as an embeddable, eval-gated harness self-improvement package

Status: Accepted.

## Context

Production AI agents frequently encounter recurring failure modes—ambiguous tool descriptions,
missing domain playbooks, suboptimal retrieval `topK`/`minScore`, insufficient `maxTurns`, or
mismatched model tiers—that today require an engineer to inspect traces, edit harness configuration,
re-run evaluations, and deploy manually.

Adding Recursive Self-Improvement (RSI) capabilities to Anvia requires deciding:

1. **Packaging boundary**: whether RSI lives inside `@anvia/core`, as a standalone remote control
   plane service, or as a dedicated embeddable workspace package.
2. **Safety boundary**: how to allow full agent harness evolution in production without permitting
   an LLM to weaken safety guardrails, break typed output contracts, or execute arbitrary code.
3. **Verification and rollout**: how candidate harness revisions are validated and promoted without
   causing silent regressions, unbounded token spend, or mid-session behavior flips.

Anvia's existing primitives—`Agent`, `Tool`, `VectorContext`, `SkillSet`, `AgentObserver`,
`createRedactor`, and `@anvia/core/evals` (`runEvalSuite`, `compareEvalResults`)—already expose the
seams required to observe runs, wrap tool definitions, clone vector context settings, and run
multi-objective evaluation comparisons without modifying `@anvia/core`.

## Decision

Create a dedicated workspace package `packages/rsi` published as `@anvia/rsi`, following the
library-first, store-backed model established by `@anvia/durable` ([0001](./0001-durable-client-worker-split.md)).

1. **Dedicated embeddable package (`@anvia/rsi`) with zero `@anvia/core` breaking changes.**
   - Keeps `@anvia/core` lean and provider-agnostic.
   - Executes inside the host application or worker process, giving the verification gate direct
     access to real TypeScript tools, models, schemas, and `@anvia/core/evals` suites.
   - Persists all state through a pluggable `RsiStore` interface, shipping `InMemoryRsiStore` in
     `.` and `SqliteRsiStore` (on `node:sqlite`) in `./sqlite` for v0.1, leaving room for
     Postgres/Drizzle/Prisma adapters and a `./protocol` control-plane surface in later phases.

2. **Strict split between immutable runtime skeleton and bounded evolvable surface.**
   - `defineEvolvableAgent()` requires code to own `id`, `guardrails`, `outputSchema`, tool
     implementations (`call`, `parseInput`, `requiresApproval`), `mcpServers`, `memory.store`,
     `observability`, `middlewares`, `lifecycle`, and the allowlisted `models` catalog.
   - Only fields explicitly declared under `evolvable` may be mutated by the Coach, and every
     mutable field carries strict runtime bounds checked before persistence and before agent
     instantiation (with Coach proposals also validated by Zod).
   - Supported v0.1 evolvable knobs: `instructions`, virtual `skills`, allowlisted
     `toolDescriptions`, allowlisted `model` key, `controls`, `temperature`, `maxTokens`,
     `maxTurns`, `retries` (`maxAttempts`), `toolChoice`, named `retrieval` (`topK`, `minScore`,
     `candidateTopK`), and `compaction` thresholds (`afterTokens`, `recentTurns` or `recentTokens`).
   - A deterministic `skeletonHash` fingerprints the immutable skeleton and bounds schema so stale
     revisions from prior deploys safely fall back to the code baseline instead of crashing
     production.

3. **Zero hot-path LLM overhead and sticky session routing.**
   - `RsiRuntime` (`generate`, `stream`, `resolveAgent`) resolves the pinned `champion` or sticky
     `canary` revision deterministically by hashing `(agentId, sessionId ?? scopeKey ?? runId)`.
   - `RsiObserver` composes alongside user `AgentObserver`s, stamps `trace.version = revision.id`,
     redacts payloads via `@anvia/core/redaction` (`createRedactor`) before truncation and
     persistence, and records implicit failure signals (`run_failed`, `guardrail_blocked`,
     `max_turns_exhausted`, `tool_error`, `tool_retry_loop`) plus explicit feedback via
     `recordFeedback()`.

4. **Out-of-band Coach, rejection memory, and `@anvia/core/evals` gate.**
   - `evolve()` runs asynchronously under a store lease lock and hard operational budgets
     (`maxCyclesPerDay`, promotion/rollback cooldowns, `minFailedRunsToTrigger`, Coach token caps).
   - The Coach receives redacted failure clusters, allowed bounds, and recently rejected or
     rolled-back patches (rejection memory) to avoid repeating failed mutations.
   - Every candidate patch is validated against bounds and evaluated via `runEvalSuite()` and
     `compareEvalResults()` against a multi-objective `PromotionPolicy` (quality delta, max
     regressions, cost ratio, latency ratio).

5. **Safe-by-default rollout and circuit breaker.**
   - Default rollout mode is `"manual"` (candidates pause at `pending_approval` until approved).
   - Opt-in `"canary"` mode routes staged traffic (`stages`, `minRunsPerStage`,
     `minStageDurationMs`) and `checkRollouts()` automatically rolls back to the champion if live
     error rate, guardrail block rate, negative feedback rate, or cost ratio breaches thresholds.
   - Opt-in `"auto"` mode promotes immediately after passing the eval gate.

## Alternatives Considered

- **Standalone remote control plane service first:** Rejected for v0.1 because a remote service
  lacks direct access to the user's TypeScript tools, `outputSchema`, local eval targets, and
  database access, creating high deployment friction. Keeping the store and control API decoupled
  lets a Studio tab or standalone control plane layer cleanly on top later.
- **Placing RSI inside `@anvia/core`:** Rejected to keep `@anvia/core` focused on core execution
  primitives and avoid adding SQLite/storage lifecycle and evolution policy complexity to core.
- **Unbounded or inline mid-conversation prompt self-editing:** Rejected because unverified online
  mutations risk prompt drift, guardrail bypasses, runaway costs, and non-reproducible production
  incidents.

## Consequences

- Teams can adopt self-improving production harnesses with zero extra infrastructure beyond an
  embedded SQLite database (or custom `RsiStore`), reusing existing `@anvia/core/evals` suites.
- Side-effecting production trace replay via recorded tool-output stubs is deferred to v0.2 so v0.1
  verification runs exclusively against eval-safe targets supplied by the developer.
- Multi-replica production deployments using SQLite remain single-host; multi-host deployments will
  use Postgres/Drizzle/Prisma `RsiStore` adapters in v0.2.
