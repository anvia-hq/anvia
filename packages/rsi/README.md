# `@anvia/rsi`

Embeddable, eval-gated Recursive Self-Improvement (RSI) for production Anvia agent harnesses.

`@anvia/rsi` runs inside your application or worker process—backed by your own store (`InMemoryRsiStore` or `SqliteRsiStore` via `@anvia/rsi/sqlite`)—to close the loop from production traces and feedback to bounded, eval-verified harness upgrades with progressive canary rollout and automatic circuit-breaker rollback.

## Installation

```sh
pnpm add @anvia/rsi @anvia/core zod
```

## Quickstart

```ts
import { agentEvalTarget, defineEvalCases, defineMetric, EvalOutcome } from "@anvia/core/evals";
import { createRsi, defineEvolvableAgent } from "@anvia/rsi";
import { createSqliteRsiStore } from "@anvia/rsi/sqlite";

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
  store: createSqliteRsiStore({ path: "./data/rsi.db" }),
  coach: { model: strongModel, minFailedRunsToTrigger: 10 },
  evals: {
    suite: { name: "support-regression", cases, metrics },
    createTarget: (agent) => agentEvalTarget({ agent, output: ({ response }) => response.text }),
    gate: { minQualityDelta: 0.02, maxRegressions: 0, maxCostRatio: 1.15 },
  },
  rollout: { mode: "manual" },
});

const outcome = await rsi.generate({ prompt: userInput, sessionId });
await rsi.recordFeedback(outcome.rsi.runId, { score: 0, label: "wrong_date_format" });

await rsi.evolve();
await rsi.checkRollouts();
```

## Documentation

See the full package guide at [docs/packages/rsi.md](../../docs/packages/rsi.md).
