# `@anvia/rsi`

Embeddable, eval-gated Recursive Self-Improvement (RSI) for production Anvia agent harnesses.

`@anvia/rsi` runs inside your application or worker process—backed by `InMemoryRsiStore`, `SqliteRsiStore` (`@anvia/rsi/sqlite`), or multi-host PostgreSQL stores (`@anvia/rsi/postgres`, `@anvia/rsi/drizzle`, `@anvia/rsi/prisma`)—to close the loop from production traces and feedback to bounded, eval-verified harness upgrades with deterministic trace replay, layered per-tenant overrides (`code -> global -> scopeKey`), progressive canary rollout, and automatic circuit-breaker rollback.

## Installation

```sh
pnpm add @anvia/rsi @anvia/core zod
```

For PostgreSQL backends, install the optional peer driver you use (`pg`, `drizzle-orm`, or `@prisma/client`).

## Quickstart

```ts
import { agentEvalTarget } from "@anvia/core/evals";
import { createRsi, defineEvolvableAgent } from "@anvia/rsi";
import { createPostgresRsiStore } from "@anvia/rsi/postgres";

const harness = defineEvolvableAgent({
  id: "support-agent",
  guardrails: [policyGuardrail],
  outputSchema: SupportReplySchema,
  tools: [searchOrders],
  models: {
    fast: fastModel,
    strong: strongModel,
  },
  evolvable: {
    instructions: { initial: "Help customers locate orders.", maxLength: 8_000 },
    toolDescriptions: { allow: ["searchOrders"], maxLength: 500 },
    model: { initial: "fast", allowed: ["fast", "strong"] },
    maxTurns: { initial: 6, min: 3, max: 12 },
  },
});

const rsi = createRsi({
  harness,
  store: createPostgresRsiStore(
    { connectionString: process.env.DATABASE_URL! },
    { schema: "create" },
  ),
  coach: { model: strongModel, minFailedRunsToTrigger: 10 },
  evals: {
    suite: { name: "support-regression", cases, metrics },
    createTarget: (agent) => agentEvalTarget({ agent, output: ({ response }) => response.text }),
    gate: { minQualityDelta: 0.02, maxRegressions: 0, maxCostRatio: 1.15 },
    replay: { enabled: true, maxCases: 10 },
  },
  rollout: { mode: "manual" },
});

const outcome = await rsi.generate({ prompt: userInput, sessionId, scopeKey: tenantId });
await rsi.recordFeedback(outcome.rsi.runId, { score: 0, label: "wrong_date_format" });

await rsi.evolve();
await rsi.evolve({ scopeKey: tenantId });
await rsi.checkRollouts();
```

## Documentation

See the full package guide at [docs/packages/rsi.md](../../docs/packages/rsi.md).
