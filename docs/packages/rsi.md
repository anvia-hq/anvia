# `@anvia/rsi`

[Package overview](../../packages/rsi/README.md) · [npm bootstrap and release setup](../releases/rsi.md)

Embeddable, eval-gated Recursive Self-Improvement (RSI) for production Anvia agent harnesses.

## Overview

`@anvia/rsi` separates an agent into two explicit layers:

1. **Code-owned immutable skeleton** — `id`, `guardrails`, `outputSchema`, tool implementations (`call`, `parseInput`, `requiresApproval`), `mcpServers`, `memory.store`, `observability`, `middlewares`, `lifecycle`, and the allowlisted `models` catalog. RSI can never weaken or alter these boundaries.
2. **Bounded evolvable surface** — explicitly opted-in harness configuration validated against min/max and allowlist bounds:
   - `instructions`
   - `skills` (virtual playbooks with `allowCreate` / `allowUpdate` / `allowDelete`, `maxSkills`, `maxSkillLength`, plus `delivery: "instructions" | "tool"` for on-demand loading via `read_rsi_skill`)
   - `toolDescriptions` (allowlisted tools)
   - `model` (allowlisted model catalog keys)
   - `controls`, `temperature`, `maxTokens`, `maxTurns`, `retries`, `toolChoice`
   - `retrieval` (named `VectorContext` `topK`, `minScore`, `candidateTopK`)
   - `compaction` (`afterTokens`, `recentTurns`, `recentTokens`)
   - `custom` (developer-registered `defineCustomValue` and `defineCustomCollection` domain surfaces with Zod schemas, `validate` / `validateItem` invariants, and dynamic `apply()` hooks returning `{ tools?, context?, instructions? }`)

## Production Loop

1. **Hot path (`generate` / `stream` / `resolveAgent`)**:
   - Deterministically routes sessions to the `champion` or sticky `canary` revision (no mid-session switching and zero extra LLM calls).
   - Resolves layered overrides (`code -> global -> scopeKey`) so un-overridden tenants inherit global updates automatically while scoped tenants keep isolated overrides on top of global improvements.
   - Attaches `RsiObserver` alongside any user `AgentObserver`s, stamps `trace.version = revision.id`, redacts sensitive payloads via `@anvia/core/redaction`, and records automatic implicit failure signals (`run_failed`, `guardrail_blocked`, `max_turns_exhausted`, `tool_error`, `tool_retry_loop`).
   - Accepts explicit application feedback via `recordFeedback(runId, { score, label, comment, metadata })`.
2. **Async Evolution (`evolve({ scopeKey? })`)**:
   - Acquires an exclusive store lease lock (per agent or per `(agent, scopeKey)`) with heartbeat renewal and enforces `paused`, active canary, cooldowns, and `maxCyclesPerDay`.
   - Triages failing and negatively scored runs, then invokes the Coach (`coach.model` or custom `coach.propose`) with the champion config, declared bounds, failure clusters, and rejection history.
   - Validates the proposed `HarnessPatch` against bounds and runs `@anvia/core/evals` (`runEvalSuite` + `compareEvalResults`) under a multi-objective `PromotionPolicy` (quality delta, max regressions, cost ratio, latency ratio).
   - When `evals.replay.enabled` is `true`, replays failing production traces against baseline and candidate using fail-closed recorded tool stubs (detaching MCP servers and live memory writes so replay never causes side effects).
3. **Rollout & Circuit Breaker (`checkRollouts({ scopeKey? })`)**:
   - `mode: "manual"` (default): parks passing candidates at `pending_approval` until `approve(revisionId)` is called.
   - `mode: "canary"`: rolls out through configured traffic stages (`stages`, `minRunsPerStage`, `minStageDurationMs`) and automatically rolls back to the champion if live `errorRate`, `guardrailBlockRate`, `negativeFeedbackRate`, or `costRatio` exceeds `rollbackOn` thresholds.
   - `mode: "auto"`: promotes immediately after passing the eval gate.

## Subpath Exports

- `@anvia/rsi`: `defineEvolvableAgent`, `defineCustomValue`, `defineCustomCollection`, `DEFAULT_RSI_SKILLS_TOOL_NAME`, `createRsi`, `InMemoryRsiStore`, bounds/diff/override helpers, deterministic trace replay helpers (`createRecordedToolStubController`, `buildReplayEvalCases`, `replayRecordedRun`, `createTraceReplayTarget`, `createReplayHealthMetric`, `createReplayToolHygieneMetric`), observer/routing/gate/rollout utilities, and typed errors.
- `@anvia/rsi/sqlite`: `SqliteRsiStore` and `createSqliteRsiStore` backed by `bun:sqlite` on Bun or `node:sqlite` on Node.js.
- `@anvia/rsi/postgres`: `PostgresRsiStore`, `createPostgresRsiStore`, `postgresDriver`, `POSTGRES_DDL`, and `postgresSchemaSql` over `pg.Pool` or a connection string.
- `@anvia/rsi/drizzle`: `DrizzleRsiStore`, `createDrizzleRsiStore`, `drizzleDriver`, and `anviaRsiTables` Drizzle `pgTable` definitions.
- `@anvia/rsi/prisma`: `PrismaRsiStore`, `createPrismaRsiStore`, `prismaDriver`, `prismaRsiSchema`, and `prismaRsiModelNames`.
- `@anvia/rsi/protocol`: browser-safe Zod request/query parsers (`parseRsiFeedbackBody`, `parseRsiSetScopeOverrideBody`, `parseRsiReplayBody`, query parsers, `RsiProtocolError`) and pure UI view-model helpers (`buildRevisionGraph`, `formatHarnessDiff`, `summarizeEvalReceipt`, `summarizeRolloutStatus`, `buildRsiOverviewFromData`).
- `@anvia/rsi/http`: framework-agnostic Web Standard `Request -> Response` handler (`createRsiHttpHandler`), server-side dashboard aggregator (`getRsiOverview`), and sanitized error mapper (`mapRsiErrorToHttp`) supporting both single-runtime and multi-agent registries.
- `@anvia/rsi/client`: zero-Node-dependency, browser-safe typed `fetch` client (`createRsiClient`, `RsiClientError`) for end-user feedback buttons and admin control dashboards.

## Custom Evolvable Surfaces (`evolvable.custom`)

Register domain-specific evolvable artifacts—such as expert knowledge bases, few-shot banks, or escalation rules—using `defineCustomCollection` (keyed `upsert`/`remove` patches) or `defineCustomValue` (single Zod-typed value):

```ts
import { createTool } from "@anvia/core/tool";
import { defineCustomCollection, defineEvolvableAgent } from "@anvia/rsi";
import { z } from "zod";

const ExpertDocSchema = z.object({
  id: z.string().min(1),
  topic: z.string().min(1),
  body: z.string().min(1),
  locked: z.boolean().optional(),
});

const harness = defineEvolvableAgent({
  id: "support-agent",
  models: { fast: fastModel },
  evolvable: {
    custom: {
      expertKnowledge: defineCustomCollection({
        description: "SME playbooks fetched on demand by the agent.",
        itemSchema: ExpertDocSchema,
        initial: expertDocs,
        maxItems: 100,
        validateItem(next, prev) {
          if (prev?.locked && next.body !== prev.body) {
            return "Cannot edit locked expert knowledge.";
          }
        },
        apply(docs) {
          return {
            tools: [
              createTool({
                name: "lookupExpertKnowledge",
                description: "Look up an expert playbook by id.",
                inputSchema: z.object({ id: z.string().min(1) }),
                handler: ({ id }) => docs.find((d) => d.id === id)?.body ?? "not_found",
              }),
            ],
          };
        },
      }),
    },
  },
});
```

Tools returned by `apply()` automatically inherit deterministic trace-replay stubbing, and `collection` surfaces compute minimal `{ upsert, remove }` overrides for per-tenant `scopeKey` layering and per-surface diffs (`custom.<key>`) in `<RsiDiff />` / `<RsiApprovals />` / `<RsiConsole />`. Custom schemas should be JSON-idempotent (re-parsing the JSON output succeeds). When using `evals.replay.enabled: true` alongside `evolvable.skills.delivery: "tool"` or pure in-memory lookup tools from `apply()`, you can add those read-only lookup tools to `evals.replay.stub.allowLiveTools` so candidates that introduce new entries not seen in the recorded trace can still query them during replay.

## Multi-Host Stores

```ts
import { createPostgresRsiStore } from "@anvia/rsi/postgres";
import { createDrizzleRsiStore, anviaRsiTables } from "@anvia/rsi/drizzle";
import { createPrismaRsiStore, prismaRsiSchema } from "@anvia/rsi/prisma";

const pgStore = createPostgresRsiStore({ connectionString }, { schema: "create" });
const drizzleStore = createDrizzleRsiStore(db);
const prismaStore = createPrismaRsiStore(prisma);
```

## Deterministic Trace Replay

```ts
const replayResults = await rsi.replayRuns([failedRunId], {
  revisionId: candidateRevisionId,
  stub: {
    matchMode: "exact",
    onUnmatched: "error",
  },
});
```

## Layered Per-Tenant Overrides

```ts
await rsi.setScopeOverride("tenant-acme", {
  toolDescriptions: { searchOrders: "Use Acme order prefixes AC-*" },
  maxTurns: 8,
});

await rsi.evolve({ scopeKey: "tenant-acme" });
await rsi.listRollouts();
await rsi.rollback({ scopeKey: "tenant-acme", reason: "Revert tenant override" });
await rsi.clearScope("tenant-acme");
```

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

## API & UI Integration

### Mounting the HTTP Handler (`@anvia/rsi/http`)

`createRsiHttpHandler()` exposes a standard `(request: Request) => Promise<Response>` handler that works across Next.js App Router, Hono, Bun, Deno, and Node fetch servers. Pass an optional `authenticate(request)` hook to reject unauthenticated requests (`401`) before any body bytes are read, plus a mandatory `authorize(request, resource)` check (fail-closed `403`) on every read and write route.

```ts
import { createRsiHttpHandler } from "@anvia/rsi/http";

export const handler = createRsiHttpHandler({
  runtimes: { support: supportRsi, billing: billingRsi },
  basePath: "/api/rsi",
  authenticate: (request) => hasValidSessionOrToken(request),
  authorize: async (request, resource) => {
    if (resource.action === "record_feedback") {
      return isAuthenticatedEndUser(request);
    }

    return isAdminOperator(request);
  },
});
```

Single-runtime mode (`{ runtime }`) mounts routes directly under `basePath` (`/overview`, `/revisions`, `/runs/:runId/feedback`, `/feedback`, `/revisions/:id/approve`, `/scopes/:scopeKey/override`, etc.) and also accepts `/agents/:agentId/...`. Multi-agent mode (`{ runtimes }`) mounts `GET /agents` and `/agents/:agentId/...`.

On revision-ID routes (`get_revision`, `get_receipt`, `approve`, `reject`, `promote`, `diff_revisions`), `authorize` receives `revisionId` (and `fromRevisionId` for diffs) before storage is queried so unauthenticated callers cannot probe revision existence; tenant-scoped authorizers should verify revision scope ownership via `runtime.getRevision(resource.revisionId)` (and `resource.fromRevisionId` for `diff_revisions`). Collection endpoints (`/overview`, `/revisions`, `/cycles`, `/runs`) default to the global scope unless `scopeKey` or `allScopes=true` is passed and authorized.

### Browser-Safe Client & UI View-Models (`@anvia/rsi/client`, `@anvia/rsi/protocol`)

Both `@anvia/rsi/client` and `@anvia/rsi/protocol` have zero `node:*` dependencies and can be imported directly in browser bundles:

```ts
import { createRsiClient } from "@anvia/rsi/client";
import { buildRevisionGraph, formatHarnessDiff, summarizeEvalReceipt } from "@anvia/rsi/protocol";

const client = createRsiClient({
  baseUrl: "/api/rsi",
  agentId: "support",
  credentials: "include",
});

const overview = await client.getOverview({ scopeKey: "tenant-acme" });
const lineage = overview.lineage;
const diff = await client.diffRevisions(overview.rollout.championId, candidateId);
```

When authenticating browser requests with cookies (`credentials: "include"`), enforce CSRF protection (`Origin` / `Referer` validation, `SameSite=Lax|Strict` cookies, or a custom CSRF header checked inside `authorize`).

### Editable UI Components (`@anvia/cli ui`)

Scaffold editable, Tailwind/shadcn-styled React components wired to `@anvia/rsi/client` and `@anvia/rsi/protocol` directly into your app:

```sh
pnpm dlx @anvia/cli ui add rsi-feedback rsi-console
```

Available RSI registry items:

- `rsi-feedback` — Thumbs up/down and optional comment/tag widget for end-user chat messages.
- `rsi-diff` — Structured harness configuration diff viewer (`formatHarnessDiff`).
- `rsi-rollout` — Live rollout status, canary vs. champion metrics, and pause/resume/check/evolve/rollback controls.
- `rsi-approvals` — Pending approval queue with Coach rationale, eval/replay proofs, inline diff inspection, and approve/promote/reject actions.
- `rsi-console` — Complete composite RSI admin console combining multi-agent selector, tenant `scopeKey` switcher, rollout controls, approvals, revision lineage, and cycle history.
