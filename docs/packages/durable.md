# Durable execution

`@anvia/durable` adds a persisted execution lifecycle to existing Anvia agents. Direct
`agent.generate()` and `agent.stream()` remain available. Durable execution uses
`runtime.submit()` and a `DurableRun` handle instead.

For versioned custom tasks, dynamic owned agents, child joins, timers, and external signals,
see [Durable tasks and owned agent work](./durable-tasks.md).

## Execution model

An agent definition is registered with an explicit version. Submitting a string prompt
atomically stores a queued request and a submission event before starting work. Session
history is captured when that request reaches the head of its session queue. Repeated submission IDs return the original run; conflicting inputs fail.

The runtime uses core's model and tool execution boundaries. Agent registrations use
`generate()` by default; `stream: true` selects `agent.stream()` with the same checkpoint guarantees. Before a model request or an
approved tool call, it commits an operation intent. After the operation returns, it commits
the normalized result and event together. Tool checkpoint errors propagate out of the agent
loop; they are not converted into ordinary tool errors for the model to ignore.

On recovery, the agent reconstructs its loop using recorded model and tool results. This is
operation-result replay, not JavaScript stack restoration. Registered code must remain
compatible: use deterministic, side-effect-free tool definitions, input/output parsers,
schemas, and approval predicates. Change the registration version when their behavior, model,
instructions, or tools change. Restore the original version to resume blocked old work;
automatic checkpoint migrations are not implemented.

Recovery checks saved operation inputs against newly constructed inputs. Stored recovery
policies cannot be relaxed by changing the current registration. Unknown agent versions
become `needs_attention` without executing tools or calling models.

## Storage and ownership

Import `SqliteDurableStore` from `@anvia/durable/sqlite`; the package root does not import
Node's SQLite module. (Postgres, Drizzle and Prisma stores follow below.) Use a dedicated database on a local filesystem. The adapter uses WAL,
full synchronous commits, and atomic transactions for run state, operation results, and events.

One runtime owns a database. A second live owner is rejected. After a crash on the same host,
ownership can be recovered once the old PID no longer exists. PID reuse conservatively blocks
recovery. Cross-host filesystems, shared PID namespaces with ambiguous host identity, worker
leases, and distributed execution are unsupported. Memory-only SQLite (`:memory:`) is useful
for tests but does not survive restart.

`DurableStore` is an async transactional contract (changed in 0.17; before, it was
synchronous). A custom implementation must provide exclusive ownership, atomic writes, detached
read values, validation, ordered event cursors, and the same deduplication and history
semantics. `store.transaction(async (tx) => ...)` must run its callback atomically and one at a
time, reject a nested `transaction()` call, and roll back when the callback throws. Every method
of the transaction returns a promise and must be awaited. Callbacks may await only transaction
calls: never external work, and never retain the transaction handle after the callback settles.
Blob-aware code runs through `tx.blobs((io) => ...)`, a synchronous callback over the
transaction's blob area. `TaskContext` methods (`spawn`, `spawnAgent`, `children`, `agentRun`,
`signalValue`) are async for the same reason.

### Postgres, Drizzle and Prisma

Three more stores run on PostgreSQL. They share one SQL layer, one schema (schema version 12),
and the same guarantees; pick the one that matches how your application talks to the database.

| Import                    | Use it when                                 | Who owns the schema                                                               |
| ------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------- |
| `@anvia/durable/postgres` | you have a `pg` pool or a connection string | the store can create it (`schema: "create"`) or verify it                         |
| `@anvia/durable/drizzle`  | the application uses Drizzle                | you: table definitions plus `anvia-durable-drizzle init`, migrated by drizzle-kit |
| `@anvia/durable/prisma`   | the application uses Prisma                 | you: models plus `anvia-durable-prisma init`, migrated by Prisma                  |

`pg`, `drizzle-orm` and `@prisma/client` are optional peer dependencies: install only the one
you use.

```ts
import { Pool } from "pg";
import { DurableRuntime } from "@anvia/durable";
import { PostgresDurableStore } from "@anvia/durable/postgres";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const runtime = await DurableRuntime.open({
  // schema: "create" runs CREATE TABLE IF NOT EXISTS; the default "verify" only checks.
  store: new PostgresDurableStore({ pool }, { schema: "create" }),
  agents: [{ agent, version: "1" }],
});
```

```ts
// Drizzle: run `npx anvia-durable-drizzle init --write`, then drizzle-kit generate and migrate.
import { DrizzleDurableStore } from "@anvia/durable/drizzle";
const store = new DrizzleDurableStore(db); // any drizzle-orm Postgres database

// Prisma: run `npx anvia-durable-prisma init --write`, then prisma migrate and generate.
import { PrismaDurableStore } from "@anvia/durable/prisma";
const store = new PrismaDurableStore(prisma); // a PrismaClient on PostgreSQL
```

`anvia-durable-drizzle init` writes `anvia-durable.ts` next to your schema, re-exporting the
tables from `@anvia/durable/drizzle`; `anvia-durable-prisma init` writes `anvia-durable.prisma`
with the models (`AnviaDurable*`, mapped to the `anvia_durable_*` tables). Both are dry runs
unless you pass `--write`; `--append-to-schema` appends a marked block to your own schema file
instead, `--schema <path>` points at it, and `--force` replaces a generated file or block.

The Drizzle and Prisma stores never create or alter tables. On `acquire()` they check that every
table exists and that the schema version matches, and throw an error that names the missing
tables and the generator to run. The Postgres store does the same when `schema` is `"verify"`.

**Single owner on Postgres.** One runtime owns a database, as on SQLite, but ownership is a
lease because PIDs mean nothing across hosts. The owner row holds a random token and a lease
expiry. `acquire()` fails with "live owner" while another lease is unexpired; the owner renews it
in the background (`heartbeatMs`, default a third of `leaseMs`; `leaseMs` defaults to 30 seconds);
`close()` releases it at once. After a crash, a replacement waits at most `leaseMs`. Every
transaction begins with `SELECT ... FOR UPDATE` on the owner row and checks the token, so an
owner that stalled past its lease cannot commit once a new owner has taken over: it fails with
"ownership was lost". Writes are serialized by that lock, so event cursors commit in order. The
lease cannot fence external effects (a model call or tool already in flight in the stalled
process); keep `leaseMs` well above your worst event-loop pause.

Other differences from SQLite: ordering columns are `BIGSERIAL`; the fields the scheduler and
listings filter on (`agent_id`, `graph_id`, `dependencies`, `next_attempt_at`, `outcome_type`,
`started_at`) are real columns; record bodies stay `TEXT`, so key order is preserved exactly. A
new database starts at schema version 12, with none of the SQLite upgrade paths. Metrics report
the size of the durable tables. `backupSqlite` and `restoreSqlite` in `@anvia/durable/maintenance`
are SQLite-only: back up Postgres with `pg_dump` or your provider's snapshots, and do not run the
original and a restored copy together. The Prisma store passes `maxWait` and `timeout` to
`$transaction` (10 and 60 seconds by default) because Prisma's five-second default is too short.

Verification: the scenarios in `packages/durable/test` run unchanged against the Postgres store
on PGlite (in-process Postgres), and against a real PostgreSQL 17 server when
`ANVIA_DURABLE_TEST_POSTGRES_URL` is set. A subset runs against the Drizzle and Prisma stores.
Tests that inspect SQLite files, back up databases or kill child processes holding the file are
SQLite-only. Prisma is tested with a Prisma-shaped client over Postgres; **no real Prisma engine
or generated client has been run**, so check `$queryRawUnsafe` result types (BigInt) and
transaction behaviour against your Prisma version. The Drizzle store is tested with real
`drizzle-orm` on PGlite, and with Drizzle's SQL rendering over `pg`; other Drizzle drivers
(postgres-js, Neon) are untested.

The database contains prompts, normalized responses, tool arguments/results, and interaction
state. Keep it in application-private storage. Provider SDK raw responses are not persisted.
Retention, encryption, authentication, and authorization belong to the hosting application.

### Payload limits and blob references

Each persisted field is checked against a byte budget. `limits.maxPayloadBytes` takes one number
for every field, or an object with per-group budgets: `default` (1,048,576 bytes when unset),
`prompt`, `operation`, `event`, and `outcome`; unset groups use `default`. Each budget is checked
on its own, and a value must be a positive safe integer.

- `prompt`: `run.prompt` and `run.input` (the submitted prompt plus inherited history).
- `outcome`: `run.history`, `run.outcome`, and a completed task's `output`.
- `operation`: `operation.input` and `operation.result`.
- `event`: `model_delta` events. Status events are not checked. They stay small by construction
  (status, error text, blocked operation, and retry time; the outcome is read from the run
  snapshot), so a limit there could block a run from reaching `failed` or `needs_attention`.
- Everything else (run trace, responses, steering, context documents, task input and checkpoints)
  uses `default`.

Values above 64 KiB are not stored inline. A tool result, model response, media part, context
document, or prompt moves to a blob table, and its journal record keeps a bounded reference. The
reference is content-addressed, and it is written in the same transaction as the record that names
it. Reads restore the value before the runtime uses it, including after a restart. A prompt is
still checked against its budget as the caller submitted it, so the budget does not change when a
prompt is stored as a reference.

User data is escaped when it is written. A key that starts with `~` or `anvia:`, or that is named
`durableBlobs`, is stored with one extra leading `~`, so user data that looks like a reference is
never read as one. Reads undo the escape, so stored data round-trips unchanged.

## Tool recovery

| Policy             | Interrupted operation                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `manual` (default) | Pause for external reconciliation; do not repeat automatically.                                                     |
| `safe`             | Repeat the operation; use for calls whose repetition is acceptable.                                                 |
| `idempotent`       | Repeat with the same `ToolCallContext.operationId`; the tool must pass it to a service that enforces deduplication. |

The stable external key combines the run ID and checkpoint key. The event's `operationId`
and snapshot's `blockedOperation` are run-local checkpoint keys, used for inspection and
reconciliation. Completed tool results are reused under all three policies. Ordinary tool
errors become recorded error results according to core's normal behavior.

The critical ambiguous interval is: external action succeeds, then the process dies before
its result commits. Durable storage alone cannot guarantee exactly-once external effects.
After inspecting the actual outcome, reconcile it explicitly:

```ts
const run = await runtime.getRun(runId);
const snapshot = await run.snapshot();
if (snapshot.run.status === "needs_attention" && snapshot.run.blockedOperation) {
  // Verify the ticket exists in the external system before supplying its result.
  await run.resolveTool(snapshot.run.blockedOperation, {
    type: "json",
    value: { ticketId: "verified-ticket-id" },
  });
}
```

`run.retry()` reattempts a failed or blocked run, subject to the same recovery checks. It
does not override manual recovery. Retry is rejected if a later submission has started and advanced the
session. Cancelling a successor before it starts does not advance the session. Explicit
retry resets the attempt counters of unfinished model operations; completed results remain
intact. A run whose admission never committed has no saved history, so retry recomputes it from
the session's latest settled run before executing and fails with the same `DurableLimitError` if
it still does not fit; a retry never runs with less context than the original attempt.
Model requests use one core attempt per execution. Model-turn limits and committed usage span approval resumptions and restarts.

## Run discovery and inspection

```ts
const page = await runtime.listRuns({
  sessionId: "research-session", // omit for trusted local administration across sessions
  status: "waiting", // optional: find approvals, failures, or recovery blocks
  limit: 25,
});
for (const summary of page.runs) {
  const run = await runtime.getRun(summary.id);
  const snapshot = await run.snapshot();
  // Inspect snapshot.run.outcome for approvals, or blockedOperation for reconciliation.
}
// Continue with the same filters and after: page.nextCursor when present.
```

Listings return summaries without prompts, histories, or operation results. Filters support
`sessionId`, `agentId`, and `status`. Pages contain at most 100 runs, in insertion order;
`nextCursor` is an exclusive insertion cursor, separate from progress-event cursors. Status
filters reflect live state: restart a listing to discover older runs whose status changed.
For 250 ms status polling, use `runtime.status(id)` (or `await run.status()`), which reads a
bounded `DurableRunSummary` without decoding histories or operation records. `runtime.run(id)`
returns the full `DurableRunRecord` without operations. Use
`runtime.snapshot(id, { operations: false })` for the run record and atomic event cursor;
its `operations` array is empty. Listings use stored summaries, and `runScope`, task graphs,
and default task snapshots do not decode operation payloads.

Starting in durable 0.7, SQLite operation snapshots use shared message-log references.
For a model operation with `historyEncoding: "linked-v1"`, `input.request.chatHistory`
is an opaque `{ head, length }` reference. Reconstruct the original request with
`runtime.operationRequest(id, operation.key)`; this also reads legacy embedded requests.
Context operation inputs and prepared messages are likewise compact. Task snapshots default
to no operations; request `task.snapshot({ operations: true })` to inspect effects.
This is a breaking snapshot shape change. Event payloads and cursors remain unchanged.
See the [package migration details](../../packages/durable/README.md#queues-inspection-and-http)
for custom stores and the schema upgrade.

Use `getRun(id).snapshot()` for full execution details and existing handle methods for retry,
cancellation, interaction responses, and reconciliation.

## Scheduling and model backoff

```ts
const runtime = await DurableRuntime.open({
  store: new SqliteDurableStore("./anvia-runs.sqlite"),
  maxConcurrentRuns: 4,
  agents: [
    {
      agent: researcher,
      version: "1",
      modelRetry: { maxAttempts: 3, initialDelayMs: 1000, maxDelayMs: 30_000 },
    },
  ],
});
await runtime.resume();
await runtime.submit(
  {
    agentId: researcher.id,
    sessionId: "research-session",
    requestId: "follow-up",
    prompt: "Expand the previous findings.",
  },
  { enqueue: true },
);
```

`maxConcurrentRuns` defaults to 4 (range 1–1000). Only the oldest unfinished run in each
session is eligible. `enqueue: true` accepts a persisted successor; otherwise submitting into
an unfinished session still fails. Repeated request IDs return the original run regardless
of the enqueue option. Queued work survives shutdown and restart.

A queued run receives the latest started settled session history when execution starts,
including failed or cancelled predecessors. Saved exhaustion/context checkpoints preserve partial
work; without loop compaction, saved model requests also provide a recovery transcript. Approval
continuations retain completed tool call/result pairs without repeating earlier history. An
unfinished tool exchange with no complete checkpoint is omitted from the inherited history.
Approvals and `needs_attention` block their session queue while releasing global execution
capacity. Cancelling an active run keeps its slot occupied until its callbacks settle.

`modelRetry` is opt-in and copied into the submission. It retries **errors thrown within the core completion attempt**, including permanent provider
errors and capability/response/structured-output validation errors, up to a bounded attempt
budget. It does not retry observer, local post-processing, checkpoint, quota, model-turn-budget,
or tool failures. There is no transient-error classifier in this version. Each model operation
has its own attempt count, persisted before entering core completion; crashes consume an
attempt. A counted attempt may fail validation before contacting the provider.
The initial request counts toward `maxAttempts`. Recovery refuses an exhausted operation
until a caller explicitly invokes `run.retry()`, which resets unfinished model counters.

Backoff doubles from `initialDelayMs`, capped at `maxDelayMs`, without jitter. The runtime
persists `retry_wait` and `nextAttemptAt` atomically with the failure. Waiting releases the
execution slot but preserves session order. Restarting before the deadline waits out the
remaining delay; changing the registration does not change the saved policy. Cancellation
removes the deadline. Scheduling timers do not keep a Node process alive on their own; a
server/worker host must remain running. This is a single-owner scheduler, not a distributed
worker service.

## Task dependencies and exposed graphs

`runtime.submitGraph()` persists a static DAG of registered-agent tasks. Graph definition,
child run IDs, node submissions, and their events commit in one transaction. The graph has
its own `(sessionId, requestId)` deduplication scope, separate from ordinary submissions.
An identical definition returns the existing graph; changing it under the same key fails.
Duplicate IDs, unknown agents/dependencies, and cycles are rejected before work starts.
The first version allows 1–100 tasks, with stable alphanumeric/dash/underscore task IDs.

```ts
const graph = await runtime.submitGraph({
  sessionId: "research-project",
  requestId: "report-42",
  tasks: [
    { id: "market", agentId: "researcher", prompt: "Research the market." },
    { id: "product", agentId: "researcher", prompt: "Research the product." },
    {
      id: "report",
      agentId: "writer",
      prompt: "Synthesize the dependency results.",
      dependsOn: ["market", "product"],
    },
  ],
});
```

```mermaid
flowchart LR
  market[Market research] --> report[Report]
  product[Product research] --> report
```

The two roots can run concurrently within `maxConcurrentRuns`. The report becomes eligible
only after **both** prerequisites commit a `response` outcome. A failed/cancelled prerequisite
or a completed non-response outcome does not release its dependents. Independent branches
continue. Failed dependencies leave the graph blocked until the caller retries the failed
node or cancels the graph; there is no implicit skip or continue-on-error policy.

Each task is an ordinary durable agent run with a generated, reserved session. This isolates
branch histories and permits parallel work. Graph tasks do not append to the owning session's
conversation history. On first activation, the node receives its prompt followed by
`Task dependency results (JSON):` and a JSON object keyed by prerequisite task ID containing
each full response output. That resolved input is persisted before execution and reused on
recovery. Arbitrary JavaScript input-mapping callbacks are not replayed.

Inspect and observe the exposed graph:

```ts
const snapshot = await graph.snapshot();
// snapshot.nodes: { id, agentId, runId, status, wait?, output?, interaction?, error? }
// snapshot.edges: { source, target }[]
// snapshot.status: running | waiting | blocked | completed | cancelled
renderGraph(snapshot);
for await (const event of graph.stream({ after: snapshot.cursor })) {
  // Each committed event carries graphId, taskId, runId, and its global sequence.
  // Refresh the atomic snapshot to update nodes, dependency readiness, and aggregate status.
  renderGraph(await graph.snapshot());
}
```

A node's `status` is its underlying durable run status. Its `wait` explains why it cannot
currently run:

| Wait type           | Meaning                                                                         | What resumes it                                          |
| ------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `dependencies`      | Direct prerequisites have not succeeded                                         | Their successful completion, automatically               |
| `dependency_failed` | A direct prerequisite failed, was cancelled, or produced a non-response outcome | Successful retry where supported, or a new graph         |
| `capacity`          | Ready but waiting for an execution slot                                         | Capacity becoming available, automatically               |
| `interaction`       | Approval or question pending                                                    | An explicit `run.respond()`                              |
| `retry`             | Persisted completion retry deadline                                             | Deadline, automatically while the host is alive          |
| `recovery`          | Version mismatch or uncertain tool effect                                       | Restore compatible code and retry, or reconcile the tool |

Graph status is `running` while some task is running or ready; otherwise it is `blocked`
when a task has failed/cancelled or needs recovery, and `waiting` for interactions or retry
deadlines. `completed` requires every task to have a successful response. A graph stream
stays open during blocked/waiting states and ends on graph completion or explicit graph
cancellation. Its event payloads describe individual run transitions; use a fresh snapshot
for the current graph-wide view.

Use `snapshot.nodes[i].runId` with `runtime.getRun()` and existing `respond`, `retry`,
`resolveTool`, or `cancel` methods. Resolving a prerequisite automatically makes its children
eligible. `graph.cancel()` atomically cancels unfinished tasks and records graph cancellation,
then aborts active callbacks; it cannot undo completed external effects. Cancelled graphs
cannot be restarted by retrying their nodes. A completed graph remains completed.

After process restart, call `runtime.resume()` once. It discovers eligible graph nodes from
the saved dependencies and run states. Completed prerequisite outputs are reused. A pending
approval remains pending; a retry deadline remains scheduled; exhausted retry budgets and
uncertain effects still require explicit intervention. The runtime does not restart its host
process. Deployments must arrange process startup themselves.

`runtime.getGraph(id)` returns a handle. `runtime.listGraphs({ sessionId, after, limit })`
returns insertion-ordered identity summaries, capped at 100 per page. These graph cursors
are separate from event cursors. Ordinary `listRuns({sessionId})` lists that conversation's
runs; graph child runs use their isolated sessions and are discovered through the graph.

The same functionality is available through `DurableClient.submitGraph`, `graphSnapshot`,
`listGraphs`, `streamGraph`, and `cancelGraph`, and the following HTTP routes:

| Method | Path                                   | Result                                                  |
| ------ | -------------------------------------- | ------------------------------------------------------- |
| POST   | `/durable/graphs`                      | Submit the graph definition and return a snapshot (202) |
| GET    | `/durable/graphs?sessionId=...`        | List graph identities with optional `after`, `limit`    |
| GET    | `/durable/graphs/:id`                  | Atomic topology, live node state, and event cursor      |
| GET    | `/durable/graphs/:id/events?after=...` | SSE task events; `Last-Event-ID` fallback               |
| POST   | `/durable/graphs/:id/cancel`           | Cancel unfinished graph work (204)                      |

Graph-wide submission, inspection, streaming, and cancellation authorize **every task**.
The authorization context includes its agent and task IDs, plus graph/run IDs when available.
Existing `/runs/:id` routes authorize graph children against the graph's owning `sessionId`,
not their generated execution session. Graph listing requires owning-session access.

SQLite schema version 2 added graph records and dependency-aware scheduling. Schema version 10
adds the blob table for oversized payloads, and version 12 (the current version) moves oversized
prompts behind blob references. Earlier stores (versions 1–11) upgrade on ownership acquisition,
preserving existing runs. Stores at version 11 have their oversized prompts moved once. Older engines reject the upgraded
database. Downgrading the database is unsupported.

`submitGraph()` remains a static agent-task DAG. For dynamic children, custom work, timers,
and external signals, use the [custom task API](./durable-tasks.md). Editing submitted DAGs,
conditional DAG edges, durable core Pipeline execution, and a Studio graph UI remain future work.

## Observing and reconnecting

`run.stream()` yields persisted `submitted`, `status`, `model_started`, `model_completed`,
`tool_started`, and `tool_completed` events. Model completion events include the normalized
response. With `stream: true` on the agent registration, the iterator also yields
`model_attempt_started`, `model_delta`, and `model_attempt_failed`. These carry an
`operationId` and unique `attemptId`; each delta wraps a normalized core generation `event`.
The validated response in `model_completed` carries that attempt ID and remains the checkpoint.
Streaming completion observers run after that response is committed, so their failure does
not discard the model result or automatically invoke the provider again. An attempt failure's
`failureKind` distinguishes `model` execution/validation from `local` failures.

See [streaming model output](../../packages/durable/README.md#streaming-model-output) for
configuration and recovery semantics. Replace partial output when a new attempt starts for
an operation, and discard it on attempt failure or cancellation. A restarted model request
starts a new stream; it does not continue previous partial tokens. Committed model/tool results
are reused without appending duplicate delta events. The streaming option is captured at
submission for root runs, graph nodes, and owned agents.

Snapshots atomically include the run, its saved operations (including intermediate model
and tool results), and an event cursor. For reconnection, restore the snapshot and then
subscribe after its cursor. Snapshots omit partial token text: for a streaming UI, replay
from zero or resume after the last event cursor already rendered instead:

```ts
const run = await runtime.getRun(runId);
const snapshot = await run.snapshot();
render(snapshot);
for await (const event of run.stream({ after: snapshot.cursor, abortSignal })) {
  renderEvent(event);
}
```

The iterator reads bounded pages and polls while idle. Closing it or aborting its subscription
does not cancel the run. Streams finish on completed, failed, or cancelled runs. They remain
open during approvals and recovery blocks. `run.result({ abortSignal })` waits for a terminal
outcome, throwing `DurableRunError` for failure/cancellation. An application must separately
observe and resolve pending interactions; waiting for the result does not approve them.

A run in `needs_attention` is not terminal, so `result()` keeps waiting for an operator to settle
it. A caller with no operator path can opt out with `run.result({ onBlocked: "throw" })`, which
rejects with `DurableBlockedError` (carrying `runId` and `blockedOperation`) instead of hanging.
The run stays blocked: settle it with `resolveTool()`, `resolveMemoryWrite()`, or `retry()`.

### Typed events

`DurableEvent.data` is `JsonValue`. `isDurableEvent` narrows an event by type and gives its payload
the shape the runtime writes:

```ts
import { isDurableEvent } from "@anvia/durable";

for await (const event of run.stream()) {
  if (isDurableEvent(event, "model_delta")) render(event.data.event);
  if (isDurableEvent(event, "tool_started", "tool_completed")) track(event.data.operationId);
}
```

`DurableEventPayloads` lists every type's payload and `DurableEventOf<"tool_completed">` names one
narrowed event. The guard checks the type tag only; it does not validate the payload. Payload
fields holding user or model content are `JsonValue`, and large values may be blob references, so
read `snapshot()` for hydrated content. Run, graph and task events share the stream, so
`submitted` and `status` carry optional fields for each shape. Treat payloads as open: new fields
can appear in a minor release.

## Observing from another process

`DurableObserver` reads runs from a process that does not own the database, such as a dashboard
or an API server streaming progress while a `DurableRuntime` elsewhere executes the work:

```ts
const store = new SqliteDurableStore("./runs.sqlite", { readOnly: true });
const observer = await DurableObserver.connect({ store });
const run = await observer.getRun(runId); // DurableRunView: id, snapshot, status, stream, result
for await (const event of run.stream({ after })) render(event);
const { runs } = await observer.listRuns({ sessionId });
await observer.close();
```

It takes no lease, runs no migration, and is read-only: the database enforces it (SQLite
`query_only`, Postgres `SET TRANSACTION READ ONLY`), so it cannot change a run and never blocks the
owner's writes. Mutations (`submit`, `cancel`, `respond`, `retry`, `steer`) stay on the owning
runtime, or use [`DurableClient`](#clients-that-execute-nothing) when workers share a
Postgres, Drizzle, or Prisma database ([ADR 0001](../decisions/0001-durable-client-worker-split.md)).
An observer needs a database an owner has already set up: it fails on a missing schema and on a
SQLite database below the current schema version, and it never creates or upgrades either. For
SQLite the store must be built with `{ readOnly: true }`: the file is opened read-only and none of
the constructor's setup runs, so a mistyped path fails instead of creating an empty database, and
the observer never contends for the owner's write lock. A writable SQLite store refuses
`connect()`, and a read-only one can only `connect()`; it cannot be acquired by a runtime. On
Postgres, Drizzle and Prisma the schema and the owner row must already exist. Custom
`DurableStore` implementations must now provide `connect()`.

## Noticing changes made by another process

By default the runtime reacts only to its own calls and timers. Set `pollIntervalMs` to make it
re-read the store on an interval, so work written by another process is noticed:

```ts
const runtime = await DurableRuntime.open({ store, agents, pollIntervalMs: 1000 });
```

Each tick schedules runs that became eligible and aborts an active attempt whose run was cancelled
by another writer, as if `runtime.cancel()` had been called here. A tick is skipped while the
previous one is still running. Polling covers agent runs; tasks and graphs are not polled yet. It
is off by default, and the interval is a latency and store-load trade-off. Nothing in this package
writes from another process yet (the observer is read-only), so this is groundwork for per-run
claims ([ADR 0001](../decisions/0001-durable-client-worker-split.md)).

## Shared workers

On Postgres, Drizzle, and Prisma stores several runtimes can share one database as workers instead
of one exclusive owner:

```ts
const runtime = await DurableRuntime.open({
  store, // a Postgres, Drizzle, or Prisma store
  agents,
  worker: { workerId: "api-1", leaseMs: 30_000 }, // opts in; every field is optional
});
```

Each worker claims runs, renews its claims on a heartbeat, and releases them when a run settles or
the runtime closes. A run is claimed by one worker at a time and a session's oldest unfinished run
is the only one claimable, so a session never runs twice at once. If a worker crashes, its runs are
taken over after `leaseMs`. Every write a worker makes for a run is fenced by its claim: a worker
that lost its claim (taken over after a stall, or the run was cancelled elsewhere) is stopped and
cannot overwrite the result, and a run settled elsewhere is never overwritten. Losing a claim stops
one run, not the runtime. `runtime.cancel()` from any worker stops the run on whichever worker holds
it, within one heartbeat.

Limits today: a `DurableClient` serves agent runs, graphs and tasks, but not task submission over
HTTP. The poll
interval defaults to one second here because retry waits and task timers are not driven by
in-process timers. An owning runtime and
shared workers cannot run together: a worker fails to start while an owner is live, and an owner
fails to start while a worker holds a live claim. SQLite stays single-owner. Drizzle and Prisma
users must add the `anvia_durable_claims` table (the generators include it); owner-only databases
keep working without it.

### The store layer

The runtime uses these store methods, which you can also drive directly when building coordination
of your own:

```ts
await store.join(); // read-write, no owner lease
const claims = await store.claim({ workerId, now, limit: 4, leaseMs: 30_000, agentIds: ["a"] });
await store.renew({ workerId, claims, leaseMs: 30_000 }); // { lost: runIds to stop }
await store.transaction((tx) => tx.assertClaim(runId, claimId)); // throws DurableClaimLostError
await store.release(claims);
```

See [ADR 0001](../decisions/0001-durable-client-worker-split.md) for the protocol. A worker passes
the agent ids it registers as `agentIds`, so it never claims a run it has no registration for; such
a run stays queued until a worker that registers its agent starts.

## Clients that execute nothing

A process that only submits and controls runs (an API server, a CLI) uses `DurableClient`. It holds
no agent code and no lease; a worker executes what it submits.

```ts
const client = await DurableClient.connect({ store }); // Postgres, Drizzle, or Prisma store
const run = await client.agent<string>("researcher").submit({
  sessionId: "s1",
  requestId: "req-1", // idempotent: the same pair returns the same run
  prompt: "Summarise the report.",
});

for await (const event of run.stream()) console.log(event.type);
const outcome = await run.result();

await run.cancel(); // from any process, to a run any worker is executing
await client.run(id); // snapshot/status/events/list work the same way
```

`submit`, `cancel`, `respond`, `resolveTool`, `resolveMemoryWrite`, `retry` and `steer` follow the
same rules as on `DurableRuntime`; both call one set of store transactions.

The client has no agent definition, so a run it submits is recorded as `unadmitted`: the worker
that claims it fills in the agent version, turn limit, frozen context and fingerprints from its own
registration before the first attempt. Consequences:

- `submit()` does not check that the agent exists. A run for an agent no worker registers waits,
  queued, until one does. `agent<Output>()` types `result()` but cannot check it.
- `retry()` of a run with no committed history hands the run back as `queued` so the worker
  rebuilds history; an over-limit history surfaces as a failed run rather than a rejected call.
- `cancel()` settles the run at once. The worker holding it notices on its next lease renewal,
  within one heartbeat, and stops; its later writes cannot replace the cancelled outcome.

Run rows are locked while a transaction reads them for writing, and submissions to one session are
serialised, so clients and workers can write the same run without losing updates. A client cannot
share a database with an owning runtime: `connect()` fails while one is live.

## Graphs with workers and clients

Static graphs (`submitGraph`) work with shared workers and clients, because each graph task is an
ordinary agent run in its own session with dependencies the claim query already honours:

```ts
const graph = await client.submitGraph({
  sessionId: "report",
  requestId: "q3",
  tasks: [
    { id: "left", agentId: "researcher", prompt: "Collect sales." },
    { id: "right", agentId: "analyst", prompt: "Collect costs." },
    { id: "join", agentId: "writer", prompt: "Write it up.", dependsOn: ["left", "right"] },
  ],
});
for await (const event of graph.stream()) render(event);
await graph.cancel(); // from any process
```

Different tasks can run on different workers, each registering only its own agents. A graph
submitted without registrations (by a `DurableClient`, or by a worker for agents it does not
register) stores its tasks unadmitted; the worker that runs a task admits it. That worker also
refuses a task whose agent records memory, which graphs do not support, by failing the task, where
an owning runtime rejects the submission up front.

## Custom tasks and goals with workers

Shared workers run custom tasks and goals too. A runtime in worker mode submits a task with
`submitTask()` (or `submitGoal()`) and any worker that registers its definition may execute it:

```ts
const runtime = await DurableRuntime.open({
  store,
  agents,
  tasks: [reviewTask, researchGoal], // definitions this worker can run
  worker: {},
});
const handle = await runtime.submitTask(reviewTask, { sessionId, requestId, input });
await handle.signal("approved", "req-1", true); // from any worker
await handle.result();
```

`DurableWorker.start({ store, agents, tasks })` executes tasks but has no submit methods; submit
from a `DurableClient`, or from a runtime in worker mode.

- A worker claims only tasks whose definition name it registers, one invocation at a time per
  task, and renews the claim while the phase runs. A crashed worker's task resumes from its saved
  checkpoint on another worker after `leaseMs`; a worker that closes releases at once.
- `signal()`, `cancel()`, `retry()` and `resolveEffect()` work from any worker. Cancelling stops
  the invocation on whichever worker holds it, within one heartbeat.
- Every transaction that changes a task tree takes a per-tree lock first, so signals, joins and
  settling from different workers cannot overwrite each other. A task owned by an agent run
  settles from the run's outcome whichever worker ran it.
- Timer waits and joins are noticed by polling, not in-process timers: each poll re-reconciles every
  unsettled tree, so the cost grows with the number of open trees. Keep `pollIntervalMs` modest.
- `spawnAgent()` needs the agent registered on the worker that runs the task; the spawned run may
  then execute on any worker that registers it.
- A `DurableClient` submits and controls tasks too; see below.

A process that only fronts the API submits and controls tasks with `DurableClient`:

```ts
const client = await DurableClient.connect({ store });
const handle = await client.submitTask(reviewTask, { sessionId, requestId, input });
await handle.signal("approved", "req-1", true);
await handle.cancel(); // stops the invocation on whichever worker holds it
await client.getTask(id); // listTasks(), taskGraph() as on a runtime
```

The client has no definition to parse the input or build the checkpoint, so the task is stored
`unadmitted` and the worker that claims it does both, then clears the flag. Consequences: an
input that does not parse **fails the task** (it cannot be fixed by a retry) rather than rejecting
the call; a task for a name or version no worker registers waits `pending`, or ends
`needs_attention` with the version mismatch named when a worker registers a different version;
`submitTask` takes the definition only for its name, version and types, and the input must be JSON.
A worker claims an unadmitted task only if it registers exactly that version, so during a rolling
upgrade the workers on the older code run it. A client stores the input as given, whereas a runtime
stores it parsed; if the schema applies defaults or transforms, resubmitting one key from both a
client and a runtime can report a conflict.

## Worker processes

`DurableWorker` is the executing half of a client/worker deployment. It takes the same agent
registrations as `DurableRuntime`, claims runs from the shared store, and exposes no submit or
control methods, which belong to `DurableClient`:

```ts
const worker = await DurableWorker.start({
  store, // Postgres, Drizzle, or Prisma
  agents: [{ agent: researcher, version: "1" }],
  workerId: "worker-eu-1", // optional; generated if omitted
  leaseMs: 30_000,
  maxConcurrentRuns: 4,
});

worker.health(); // { status, ready, activeRuns, ... }
await worker.close(); // aborts active attempts and releases their claims
```

Add workers freely; each claims only runs of agents it registers. `worker.unregisterAgent(id)`
stops claiming that agent (it fails while an attempt of it is active here); runs already queued
in the store wait for a worker that registers it. It is `DurableRuntime.open({ worker })` under the
hood, so the limits in [Shared workers](#shared-workers) apply: agent runs and graphs only, and no owning
runtime on the same database.

## Automatic registration versions

A run records the registration `version` it started under, and a restart refuses to resume it under
a different version. Bumping that string by hand is easy to forget. Let the runtime derive it from
the agent's declared configuration instead:

```ts
const runtime = await DurableRuntime.open({
  store,
  agents: [{ agent: researcher, version: "auto" }], // also in DurableWorker.start()
});

// or compute it yourself, for registerAgents() and runtime.agent():
runtime.registerAgents([{ agent, version: await agentVersion(agent) }]);
```

`agentVersion()` hashes the model provider and id, instructions, sampling settings and controls, tool
choice, turn limit, output schema, provider tools, and each tool's definition and approval flag. It is stable across
processes. If any of that changes while a run is unfinished, the run stops with a message naming
the configuration change, and `result()` reports it as blocked, instead of replaying against a
different agent.

It cannot see code: a tool's implementation, guardrails, middlewares and lifecycle hooks are not
part of the hash, so changing only those still needs an explicit version. MCP servers, tool
indexes and context have their own fingerprints. `"auto"` is resolved in `open()` because tool
definitions are read asynchronously; `registerAgents()` rejects it and points at `agentVersion()`.

## Typed agent handles

`runtime.agent(registration)` registers an agent and returns a `DurableAgentHandle<Output>`.
Submitting through it drops the `agentId` string, and the returned `DurableRun<Output>` types
`result()` from the agent's output:

```ts
const researcher = runtime.agent({ agent, version: "1" });
const run = await researcher.submit({ sessionId, requestId, prompt });
const outcome = await run.result(); // AgentOutcome<Output>
```

`runtime.agent()` follows `registerAgents()` rules, so an agent that pins MCP servers must be
passed to `DurableRuntime.open()`. Use `runtime.handle(agent)` to get the same typed handle for an
agent already registered there. `runtime.submit()` is unchanged. Design direction for splitting
the client from the worker is in [ADR 0001](../decisions/0001-durable-client-worker-split.md).

## Tracing with Lens and OpenTelemetry

Attach observers to the registered agent as usual. Durable work passes trace context to every
execution of a run:

```ts
import { LensClient } from "@anvia/lens";

const lens = new LensClient();
const agent = new Agent({
  id: "researcher",
  model,
  observability: { observers: { lens: lens.observer() } },
});
const runtime = await DurableRuntime.open({ store, agents: [{ agent, version: "1" }] });

await runtime.submit({
  agentId: "researcher",
  sessionId: "conversation-42",
  requestId: "message-7",
  prompt: "Summarize the incident.",
  trace: { userId: "user-1", tags: ["support"], metadata: { plan: "pro" } },
});
```

- The trace `sessionId` defaults to the session the application submitted. Task-owned and goal
  agent runs use their task's session, and graph nodes use the graph's session, never an internal
  durable session ID.
- Set `trace.sessionId` to group work from several execution sessions under one observability
  session, such as every turn, goal, and subagent of one chat. Task-owned runs, including goal
  rounds and spawned subagents, use the root task's value. It only affects observers: execution
  sessions, histories, and ownership stay separate, and `metadata.durableSessionId` records the
  execution session. Observability backends group by this value alone, so use one that is unique
  across users, such as a chat ID, and set `userId` as well.
- Every execution of a run, including model retries, crash recovery, explicit retries, and
  resumed approvals, shares one trace ID derived from the durable run ID, and each run is a
  separate trace. Observers that honor `trace.traceId`, such as `@anvia/lens` and `@anvia/otel`,
  show the executions as one trace with one root span per execution. With `@anvia/otel` and your
  own tracer provider, install `createAnviaIdGenerator()`; see the
  [`@anvia/otel` guide](./observability-otel.md#supplied-trace-ids).
- Metadata includes `durableRunId` and `durableEpoch`, plus `durableSessionId` when
  `trace.sessionId` differs from the execution session, `durableTaskId` and `durableRootTaskId`
  for task-owned runs, or `durableGraphId` for graph nodes. These keys are reserved: application
  metadata with the same names is dropped, even when the runtime does not set that key.
- Optional `trace` accepts `sessionId`, `name`, `userId`, `tags`, `metadata`, and `version`, up
  to 16 KiB in total. It is ignored for request deduplication, so a duplicate submission keeps the
  first value. `submitTask()`, `submitGoal()`, and `submitRegisteredTask()` accept the same option
  and apply it to every agent run in the task tree. Graph submissions do not accept it.
- Model, tool, and context steps restored from a checkpoint are not observed again, and their
  usage is not reported again. Observer usage can still differ from `run.usage`: session
  compaction before a run is not observed, and an execution that crashes reports no usage.
  Tool calls that never executed, such as denied approvals, can be observed again on recovery.
- HTTP clients cannot set `trace`. Derive it on the server with the `trace(request, resource)`
  option of `createDurableHandler()`, for example from the authenticated user.

Call `lens.flush()` or `lens.close()` during shutdown, after `runtime.close()`.
`DurableRuntime` does not own observer clients, so spans that are still buffered are otherwise
lost.

## Approvals and questions

Existing `requiresApproval` tools and question tools use core's interaction protocol. A
waiting snapshot contains the `AgentInteractionOutcome`, including the continuation:

```ts
const { run: snapshot } = await run.snapshot();
if (snapshot.status === "waiting" && snapshot.outcome?.type === "interaction") {
  const interaction = snapshot.outcome.interaction;
  if (interaction.type === "tool-approval") {
    // Obtain and authorize the person's decision in your application first.
    await run.respond(interaction.id, { type: "tool-approval", approved });
  }
}
```

Responses are validated and persisted atomically with the continuation transition. Repeating
the same response is harmless; a conflicting response fails. Reopening the runtime does not
discard a pending interaction or execute its tool before approval.

## Steering an active run

```ts
const receipt = await run.steer(
  { prompt: "Focus on the recovery behavior." },
  { requestId: "correction-123" }, // optional; reuse when retrying delivery
);
// receipt: { id: "correction-123", status: "queued" }
```

`runtime.steer(runId, input, options)` provides the same control. Input accepts exactly
one of `prompt` (text or a structured user message) and `messages` (a nonempty array of
user messages). The receipt confirms persistence, not model consumption. Reusing a request
ID with equivalent messages returns the original receipt; different input conflicts.

Steering is applied in acceptance order at the next safe boundary: before the first model
call, after the current tool batch, or after a model answer before finalization. It never
interrupts an in-flight model/tool call. `steering_queued` and `steering_applied` are committed
progress events; the latter includes the receipt `id`, `epoch`, and boundary `turn` (`0`
before the initial model call). Snapshots retain pending input and applied checkpoints.
Empty boundaries are saved too, so restart/retry cannot change an already saved model request.
Applied messages remain in the canonical conversation and subsequent session history.

Waiting approvals and recovery blocks accept steering but still require `respond()` or
reconciliation before execution continues. Steering consumes the existing model-turn budget;
it does not extend it or guarantee another model call if the run fails or is cancelled.
New input is rejected once finalization begins or the run is terminal. Duplicate request IDs
can still acknowledge earlier acceptance. Owned runs also obey their parent task's controls.

Steering is available on runs submitted by this release, including graph and owned-agent
runs. Legacy runs keep their old replay boundaries and reject steering. Custom task handlers
continue to use `signal()`. Steering state counts toward `limits.maxPayloadBytes`.

## HTTP server and client

Import `createDurableHandler` from `@anvia/server/durable` and `DurableClient` from
`@anvia/client/durable`. These opt-in subpaths require `@anvia/durable`; the existing server
and client entrypoints do not load the durable runtime or SQLite. The browser client uses
the validated `@anvia/durable/protocol` entrypoint.

```ts
import { createDurableHandler } from "@anvia/server/durable";

const handleRequest = createDurableHandler({
  runtime,
  basePath: "/durable",
  authorize: async (request, resource) => {
    const user = await authenticate(request); // supplied by your application
    return user !== null && (await canAccessSession(user, resource.sessionId, resource.action));
  },
});
// Mount handleRequest in your Fetch-compatible server; retain runtime at application scope.
```

### Over a store-only client

`createDurableHandler` also accepts a [`DurableClient`](#clients-that-execute-nothing) from
`@anvia/durable` as `runtime`, so the HTTP API can run in a process that holds no agents while
workers execute the runs:

```ts
import { DurableClient } from "@anvia/durable";

const backend = await DurableClient.connect({ store }); // Postgres, Drizzle, or Prisma
const handleRequest = createDurableHandler({ runtime: backend, authorize });
// Workers elsewhere: DurableWorker.start({ store, agents })
```

Runs and graphs are served, with the same authorization, and so are task reads and controls.
Submitting a task over HTTP answers `503`, because authorizing it needs the definitions' agent
dependencies, which a client does not have; submit tasks from your own code with
`client.submitTask()`. Submission checks nothing about the agent: a run for an
agent no worker registers waits queued. The body-size warning is skipped, since the client does not
know the workers' payload limit.

Authorization is required for every operation, including event subscriptions and inspection.
The callback receives `action`, `sessionId`, and, for existing runs, `runId` and `agentId`;
submission authorization also receives `agentId`. Enforce agent access as needed. Existing
run authorization uses the session stored in the database, not a client-supplied session.
HTTP listings require `sessionId`. Your host supplies identity, CORS/CSRF policy where
applicable, and startup/shutdown lifecycle. An authorized SSE subscription lasts until it
ends or disconnects; authorization is checked at connection time.

Submissions over HTTP cannot carry `trace`, so a client cannot claim another user's identity
in your traces. To attach trace context, add a `trace(request, resource)` option. It runs after
authorization for run and task submissions:

```ts
const handleRequest = createDurableHandler({
  runtime,
  authorize,
  trace: async (request) => ({ userId: (await authenticate(request))?.id }),
});
```

| Method | Path                                     | Result                                                                            |
| ------ | ---------------------------------------- | --------------------------------------------------------------------------------- |
| POST   | `/durable/runs`                          | Submit `{agentId, sessionId, requestId, prompt, enqueue?}`; return snapshot (202) |
| GET    | `/durable/runs?sessionId=...`            | List summaries; optional `agentId`, `status`, `after`, `limit`                    |
| GET    | `/durable/runs/:id`                      | Atomic snapshot                                                                   |
| GET    | `/durable/runs/:id/events?after=...`     | SSE committed events; `Last-Event-ID` is the fallback cursor                      |
| POST   | `/durable/runs/:id/steer`                | `{input: {prompt} or {messages}, requestId?}`; returns a receipt (202)            |
| POST   | `/durable/runs/:id/respond`              | `{interactionId, response}`                                                       |
| POST   | `/durable/runs/:id/resolve-tool`         | `{operationId, output}`                                                           |
| POST   | `/durable/runs/:id/resolve-memory-write` | `{operationKey, resolution: "applied" \| "discarded"}`                            |
| POST   | `/durable/runs/:id/retry`                | Explicitly retry                                                                  |
| POST   | `/durable/runs/:id/cancel`               | Persist cancellation                                                              |

Mutation endpoints other than submit and steer return 204. JSON bodies default to a 64 KiB limit,
configurable through `maxBodyBytes`. That body limit is the binding ceiling for uploads: it rejects
base64 images and long documents long before the runtime's payload limit applies, so configure it
for the largest request you accept. Validation errors return 400, denial 403, missing runs
404, conflicts 409, oversized bodies 413, unsupported media types 415, and unexpected errors
500 without internal diagnostics. Admission over the payload limit returns 413 with
`{ error, code: "payload_too_large", field }`; capacity returns 429 with
`{ error, code: "capacity_exceeded" }` and a `Retry-After: 1` header. `DurableClient` rejects
with a `DurableHttpError` that carries `status`, `code`, `field`, the server's message (`error`, or
`message` from a gateway), and `retryAfterSeconds` from `Retry-After`. An over-limit admission is a terminal run failure, so
`result()` rejects and the event stream ends instead of waiting. Responses disable caching. SSE
frames include the durable event sequence as `id`; transport errors close the stream without
cancelling execution.

```ts
import { DurableClient } from "@anvia/client/durable";

const client = new DurableClient({
  endpoint: "https://your-app.example/durable",
  headers: () => ({ Authorization: `Bearer ${getAccessToken()}` }),
});
const accepted = await client.submit(
  {
    agentId: "researcher",
    sessionId: "research-session",
    requestId: "research-job-42",
    prompt: "Summarize these notes...",
  },
  { enqueue: true },
);
const snapshot = await client.snapshot(accepted.run.id);
render(snapshot);
for await (const event of client.stream(accepted.run.id, { after: snapshot.cursor })) {
  renderEvent(event);
}
```

Use `client.steer(runId, { prompt: "Focus on recovery" }, { requestId: "correction-123" })`
for the same persisted control over HTTP. The handler authorizes it with action `steer`.

The client also exposes `listRuns`, `respond`, `resolveTool`, `retry`, and `cancel`. Request
options accept `abortSignal`; streaming cancellation only detaches that subscriber. The
client validates incoming snapshots and events and rejects wrong-run or out-of-order events.
On a connection failure, reconnect explicitly from a new snapshot, or from the last event
cursor your application successfully applied. It does not retry HTTP mutations automatically.
Durable progress is not the existing token-delta chat protocol.

## Chat UI adapter

`@anvia/client/durable-chat` adapts a durable endpoint to the `ClientTransport` contract used by
`useChat` and the chat primitives from `@anvia/react`. Create one transport per
chat session: the agent and session identity live in the transport because a chat request carries
only messages.

```ts
import { useChat } from "@anvia/react";
import { DurableClient } from "@anvia/client/durable";
import { createDurableChatTransport } from "@anvia/client/durable-chat";

const client = new DurableClient({ endpoint: "https://your-app.example/durable" });
const transport = createDurableChatTransport({
  client,
  agentId: "researcher",
  sessionId: "research-session",
});

const chat = useChat({ transport });
```

The adapter submits the last user message with `enqueue: true` by default and maps committed
durable events to `anvia.client.v3` frames. Durable keeps the transcript, so earlier messages in
the hook's array are not sent. Interaction responses (`tool-approval`, `tool-question`) are routed
to the run that produced them. A stored `{ streamId, after }` resume cursor is the durable run id
and event sequence.

### `useDurableChat`

`useDurableChat` from `@anvia/react` is `useChat` over this transport plus the durable run's id,
status, and controls. Create the transport once per agent and session (module scope, or `useMemo`
keyed on both): it remembers the active run, so a transport rebuilt on every render loses it.

```tsx
import { useDurableChat } from "@anvia/react";

const chat = useDurableChat({ transport, resume: { key: `chat:${sessionId}` } });

chat.messages; // everything useChat returns
chat.run.id; // durable run id, undefined before the first send
chat.run.status; // "queued" | "running" | "waiting" | "retry_wait" | "needs_attention" | ...
await chat.run.steer({ prompt: "use metric units" }); // add input to a running run
await chat.run.cancel(); // cancels the run; chat.stop() only detaches from its stream
await chat.run.retry();
await chat.run.resolveTool(operationId, output);
```

With `resume: { key }`, a reload reattaches to the run through the saved `{ streamId, after }`
cursor and reads the run's current status once before streaming. `run.status` comes from the submit
response, that snapshot, and status events; it is advisory and `chat.status` still reports only
whether a stream is open. `transport.controller` exposes the same controls plus `subscribe` for
non-React code.

Known limitations:

- Client-side history is discarded; durable's session history is authoritative. After a reset or a
  reconnect, the hook's messages can diverge from the stored session.
- `stop()` aborts the subscription only. The run keeps executing; use
  `transport.controller.cancel()` to cancel it, `retry()` for a failed run, and
  `reattach(runId, after)` to resume streaming.
- A 409 from a busy session is reported as `DurableBusyError` with the active run id; call
  `reattach()` instead of submitting again.
- `regenerate()` and `reset()` are approximate; submit a new turn with a fresh request id.
- Thread lists are not covered; durable sessions are server data (`runtime.listRuns`).

## Agent feature compatibility

Durable registrations execute only the `AgentOptions` that replay deterministically. The runtime
names what it accepts and reports what it does not expose, so a registration never silently loses a
setting.

- `skills` are supported: they are flattened into static instructions and static tools when the
  agent is constructed, so they replay exactly like hand-written instructions and tools.
- `temperature`, `maxTokens`, `providerOptions`, `controls`, `toolChoice`, and `outputSchema` are
  fixed by the registration and sent with every request.
- Agent-level `retries` is rejected. The runtime executes every run with retries disabled so a
  replay never repeats an attempt that was not recorded, which would make the setting silently
  ineffective. Configure `modelRetry` on the registration instead, or remove `retries` from the
  agent. `retries: false`, `retries: 0`, and `retries: { maxAttempts: 1 }` are accepted because they
  never retry.
- Static `Document` entries in `context` are supported. The resolved documents are frozen into the
  run record at submission, so restarts and retries replay identical context. If the registration's
  documents change under the same `version`, the run fails with `needs_attention` naming both
  content hashes; restore the original documents and `retry()`, or bump the version for a context
  change.
- Live vector context: set `context: { mode: "recorded" }` to admit an agent whose `context`
  holds a `createVectorContext(...)`. Each context's retrieved documents (after `format`) are
  recorded as an `effect` operation (`epoch:context-docs:turn:index`) before the model call that
  uses them, so a restart or retry shows the model the same documents and does not query the
  store again. The settings (position, `topK`, `minScore`, `filter`, `retries`, `fusion`, the
  `format` source, embedding model provider, id and dimensions, store class name) are fingerprinted
  at submission and checked at every execution start; a change under the same `version` fails the
  run with `needs_attention`. The fingerprint cannot see the embedding model's internals or the
  store's contents, so bump `version` when the model or index changes. An oversized document set
  is stored in the blob table behind a whole-value reference, so a large retrieval counts against
  the blob store, not the operation payload limit. Without the marker, vector
  `context` is rejected. The runtime needs `@anvia/core` execution protocol 5.
- Observational lifecycle: set `lifecycle: { mode: "observe" }` on the registration to admit the
  agent's `lifecycle` hooks. Each of `onStart`, `onStepFinish`, `onToolStart`, `onToolFinish`,
  `onFinish` and `onError` runs at most once per step. A record is committed before each hook,
  so a restart or retry never repeats a recorded hook; a hook that was started and never finished
  (a crash inside it) is not run again either, so delivery is at most once. A hook that throws is
  recorded and does not change the run outcome. Events are deep-frozen snapshots, so a hook cannot
  change the request. Without the marker, `lifecycle` is rejected.
- Control hooks: set `hooks: { mode: "record", hook }` on the registration to install a core
  `AgentHook` (an agent has no public hook option, so the registration carries it). Durable
  records and replays only the hooks that steer a run: `onToolCall` (`skip`, `terminate`,
  `approval_request`), and `onRunStart` / `onCompletionCall` (cancel). Any other callback in the
  object is rejected by name. Each decision is an `effect` operation committed before core applies
  it (key `epoch:hook:name:position:toolCallId`), so a restart or retry reuses it and never calls
  the hook again. A hook that started and never recorded (a crash inside it) is not run again: the
  run fails with `needs_attention` naming the operation. A hook that throws is recorded and fails
  the run, because carrying on could skip a block or an approval the hook meant to apply; `retry()`
  calls it once more under a new key. A `terminate` decision fails the run with the reason and is
  final, and an approval request suspends the run like a tool that requires approval. Core runs
  tools one at a time while a hook is active, so `toolConcurrency` has no effect on these agents.
  `compatibility()` lists the recorded hooks in `recordedHooks`.
- `middlewares` with `middlewares: { mode: "pure" }` on the registration. Declare
  the hooks deterministic and free of external effects; durable cannot check that. Middleware runs
  again on replay before each model or tool step, and its result is compared with the persisted
  request or tool input. A different transformation under the same step fails with a recovery error
  (`needs_attention`). Tool output middleware runs inside the tool and is not re-run.
- `guardrails` with `guardrails: { mode: "record" }`. Each check's outcome is recorded
  before core applies it, so a restart or retry reuses it and does not call the check again. A
  blocking input decision is a terminal `blocked` outcome. A check that was started and never
  recorded (a crash inside it) is not run again: an enforced policy fails the run with
  `needs_attention`, and recovering it needs an operator decision. Observe-mode policies record it as
  an error decision instead.
- Registering an agent that sets `memory` (without `memory: { mode: "recorded" }`), `lifecycle` (without the observational marker),
  `middlewares` (without `mode: "pure"`), `guardrails` (without `mode: "record"`), vector `context` (without `context: { mode: "recorded" }`),
  `mcpServers` (without `mcpServers: { mode: "pinned" }`), provider tools (without
  `providerTools: { mode: "stateless" }`), or tool indexes (without `toolIndexes: { mode: "recorded" }`)
  throws a `TypeError` naming exactly the features that agent uses, with the marker to set where one
  exists. Pinned agents must be passed to `DurableRuntime.open()`; `registerAgents()` rejects them.
  Provider tools require that the provider keeps no state between calls. Their definitions are part of the persisted model request, so a changed definition under the same
  version fails replay with `needs_attention`, and a restart reuses the persisted provider response.
  Provider tool `configuration` must be JSON; anything else is rejected at registration.
- `mcpServers` with `mcpServers: { mode: "pinned" }` on the registration. Pinned agents
  must be passed to `DurableRuntime.open()`; `registerAgents()` rejects them. Discovery
  happens in the application (`McpClient.connect()`) before the agent is built, and durable does not
  call `listTools` itself. At submission the run stores a fingerprint of the servers: each server's
  name, `serverInfo`, `capabilities`, `instructions`, and each tool's exposed and remote names and
  definition. Every execution start checks it; a different tool list under the same version fails
  the run with `needs_attention` before any model call. Each call is an ordinary tool operation with
  the registration's `toolRecovery` policy (default `manual`), so an interrupted call blocks for
  reconciliation. Functions such as `requiresApproval` cannot be fingerprinted, and transport and
  auth failures follow the normal tool-failure path.
- `toolIndexes` with `toolIndexes: { mode: "recorded" }` on the registration. Each
  model call's tool selection (the static tools plus the index search results, with their
  definitions) is recorded as an effect operation `${epoch}:tools:${turn}` before the model call. A
  restart or retry offers the recorded tools and does not run the search again. The run stores a
  fingerprint of the indexes at submission (each index's search settings, its embedding model, the
  text it embedded, and its tools' definitions), checked at every execution start: a change under
  the same version fails the run with `needs_attention`. The embedded text is covered through what
  the index recorded; a structurally supplied `ToolIndex` that does not carry `embeddingModel` or
  `embeddedDocuments` hashes without them, so two such indexes with the same settings and tools
  stay interchangeable.

These per-run settings are not exposed: `retries`, `maxTurns`, and `controls` (the runtime captures
the agent-level values at submission), plus `lifecycle`, `guardrails`, `middlewares`,
`toolConcurrency` (set it on the registration instead, see below), and the memory-scoped `session`.

### Concurrent tools

Set `toolConcurrency` on an agent registration to run the tool calls of one model turn at once:

```ts
await DurableRuntime.open({
  store,
  agents: [{ agent, version: "1", toolConcurrency: 4, toolRecovery: { search: "safe" } }],
});
```

It defaults to 1 and must be a positive integer. It is fixed per registration, not per run. Core
still runs a turn in order when it calls a question tool or a tool that may require approval, so it can suspend and resume; other turns of the same agent stay concurrent. Each tool call
is journaled under its own operation, so after a crash the committed calls are replayed and only
the interrupted ones follow their `toolRecovery` policy. `compatibility()` reports the effective
value as `toolConcurrency`.

### Reporting compatibility

`runtime.compatibility()` returns a detached, immutable report per registered agent, and
`onCompatibility` receives the same report after `open()` and after each successful
`registerAgents()`. The hook is advisory: a throw or rejected promise is ignored, so a logging
failure cannot change whether open or registration succeeds.

```ts
const runtime = await DurableRuntime.open({
  store: new SqliteDurableStore("./anvia-runs.sqlite"),
  agents: [
    {
      agent: researcher,
      version: "1",
      modelRetry: { maxAttempts: 2, initialDelayMs: 100, maxDelayMs: 1_000 },
    },
  ],
  onCompatibility: (report) => console.log("durable agents", report),
});

const reports = runtime.compatibility();
for (const entry of reports) {
  console.log(entry.agentId, entry.version, entry.tools); // static tool names, including skill tools
  console.log(entry.frozen); // e.g. ["maxTurns", "controls"]
  console.log(entry.unavailable); // per-run settings durable does not expose
}
```

Each entry has `agentId`, `version`, `tools`, `streaming`, `compaction`, `modelRetry`, `frozen`
(agent options fixed for the life of the registration), and `unavailable`. Reports are copies:
retaining one cannot change the runtime's registrations.

## Shutdown and current scope

- `runtime.resume()` schedules pending and interrupted runs without waiting for completion.
- `runtime.close()` aborts attempts, waits for callbacks to settle, and releases storage.
  Interrupted work retains its checkpoints. Tools and models must honor abort signals for
  prompt shutdown; closing cannot force-stop arbitrary JavaScript callbacks.
- `run.cancel()` persists explicit cancellation. It cannot undo an external effect. A new
  run in the same session is rejected while the cancelled callback is still settling.
- Each session executes one run at a time; opt-in persisted successors wait in FIFO order.
  The runtime bounds cross-session concurrency. Steering applies at the next safe boundary (see
  "Steering an active run").
- Supported: static local tools, approvals/questions, JSON-serializable structured output,
  provider-neutral completion models, persisted session history, and `skills` (flattened into
  static instructions and tools).
- Agent memory (unless declared `mode: "recorded"`, and never with `memory.compaction`), lifecycle callbacks (unless declared observational), middleware (unless declared
  `mode: "pure"`), guardrails (unless declared `mode: "record"`), context sources, MCP (unless
  pinned), provider tools, and dynamic tool indexes (without their recorded marker) are rejected at
  registration because they need additional persistence boundaries. Agent-level `retries` is
  rejected too: use the registration's `modelRetry`. With `memory: { mode: "recorded" }`, the agent's memory store holds the session conversation instead, and durable does not copy the previous run's history in. See
  [agent feature compatibility](#agent-feature-compatibility) for the supported surface, the
  per-run settings that are not exposed, and the compatibility report.
- Each execution of a run starts a new observer run. Replayed checkpointed model, tool, and
  context steps are not observed again, but other callbacks may repeat during
  reconstruction. Observers are not the authoritative execution journal.
- Pipeline/team recovery, Studio integration,
  Postgres, retention, general migration tooling, and distributed worker deployment are follow-up work.
  Database records are experimental. Upgrades on acquisition are described in
  [storage and ownership](#storage-and-ownership). Core execution protocol 5 is required.

## Operational readiness

See the [operations guide](./durable-operations.md) for fail-closed storage handling, readiness,
metrics, admission limits, offline backup/restore, upgrade/rollback, and staged rollout.
The SQLite package requires Bun 1.3.14+ (`bun:sqlite`) or Node.js 22.16+ (`node:sqlite`). Custom task HTTP controls are covered
in the [task guide](./durable-tasks.md#remote-task-controls).

## Verification

Run from the repository root:

```sh
bun --filter @anvia/core build
bun --filter @anvia/durable typecheck
bun --filter @anvia/durable test
bun --filter @anvia/durable build
bun --filter @anvia/client build
bun --filter @anvia/server build
bun --filter @anvia/client test
bun --filter @anvia/server test
```

Tests use fake models and local SQLite. Recovery tests kill child processes at real model/tool
boundaries, then reopen the same database to verify completed-result reuse and conservative
handling of uncertain effects. No provider credentials or Docker are required.

## Conversation compaction

Durable registrations accept an opt-in `compaction` policy with `trigger.afterTokens`,
`retention.recentTurns` / `retention.recentToolTurns`, a core-compatible `compactor`, and optional `tokenCounter`.
It summarizes completed history before a new session run and completed exchanges inside tool loops,
then persists the model-facing
projection separately from canonical history. Summary results, usage, and progress commit
atomically and survive replay. Agent memory compaction remains unsupported; agent memory is admitted with `memory: { mode: "recorded" }`.

See the [configuration, recovery, and budgeting details](../../packages/durable/README.md#conversation-compaction).
