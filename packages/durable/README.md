# @anvia/durable

Run Anvia agents with persisted model and tool checkpoints. Submit work, observe its
progress, and recover unfinished runs after a process restart.

Experimental: this first version supports one runtime owner per local SQLite database,
static local tools, and committed progress events, with opt-in persisted token streaming.

## Install

```sh
pnpm add @anvia/durable @anvia/core @anvia/openai zod
```

**Storage backends.** `@anvia/durable/sqlite` (local file), `@anvia/durable/postgres` (a `pg` pool),
`@anvia/durable/drizzle` and `@anvia/durable/prisma` (your Drizzle database or Prisma client, with
a schema you own: run `anvia-durable-drizzle init` or `anvia-durable-prisma init`). `pg`,
`drizzle-orm` and `@prisma/client` are optional peer dependencies. One runtime owns a database; on
Postgres that is a lease with a heartbeat. The store interfaces are async. See
[docs/packages/durable.md](../../docs/packages/durable.md#postgres-drizzle-and-prisma).

SQLite requires Bun 1.3.14+ (`bun:sqlite`) or Node.js 22.16+ (`node:sqlite`). Use the accompanying core release with the
durable execution protocol; older core versions are rejected when importing this package.

### Registering configurations without restarting

`runtime.registerAgents(registrations)` validates the complete batch before adding any
agents. It uses the same validation as `open()`, rejects duplicate or already registered
IDs, and leaves running work and concurrency limits unchanged. Give each immutable
configuration its own agent ID; this API never replaces an existing implementation.
Custom tasks and graph submissions see the same registrations.

`runtime.unregisterAgent(id)` removes an idle registration and returns whether it existed.
It throws `DurableConflictError` if a run still needs that agent (including queued work,
approvals, retry waits, recovery blocks, and cancelled attempts still settling).
Removal preserves journal history, results, and deduplication records. Re-register
compatible code before retrying a failed run or submitting/spawning new work. Future task
phases must not depend on an unloaded registration unless the host restores it first.

Registrations are process-local. At startup, open without agents, discover unfinished
runs with `listRuns()`, restore their exact registrations, then call `resume()`.
Adding a missing registration does not automatically retry `needs_attention` runs;
recovery remains an explicit `retry()` decision. Custom task definitions still must be
provided to `open()`.

## Quickstart

```ts
import { Agent } from "@anvia/core/agent";
import { DurableRuntime } from "@anvia/durable";
import { SqliteDurableStore } from "@anvia/durable/sqlite";
import { OpenAIClient } from "@anvia/openai";

const client = new OpenAIClient({ apiKey: process.env.OPENAI_API_KEY! });
const researcher = new Agent({
  id: "researcher",
  model: client.completionModel({ modelId: "gpt-5.6", api: "responses" }),
  instructions: "Produce a concise research brief from the supplied material.",
});

const runtime = await DurableRuntime.open({
  store: new SqliteDurableStore("./anvia-runs.sqlite"),
  agents: [{ agent: researcher, version: "1" }],
  maxConcurrentRuns: 4,
});

try {
  await runtime.resume(); // discover unfinished work from the previous process
  const run = await runtime.submit({
    agentId: researcher.id,
    sessionId: "research-session",
    requestId: "research-job-42",
    prompt: "Summarize these research notes: ...",
  });

  for await (const event of run.stream()) {
    console.log(event.type, event.data);
  }
  const outcome = await run.result();
  if (outcome.type === "response") console.log(outcome.output);
} finally {
  await runtime.close();
}
```

Keep the runtime alive at application scope in a server. A client disconnect should close
only that client's subscription. Call `run.cancel()` to explicitly cancel the work.

New submissions continue from the session's latest started settled run, including failed or
cancelled runs. Saved progress preserves completed tool exchanges after approval continuations;
an unfinished tool exchange without a complete checkpoint is omitted from the next run's history.

## Image and document input

Durable prompts use the core `AgentPrompt` contract: a nonblank string or a
structured `UserMessage`. Existing string submissions keep their behavior. To send
an image directly to the model, use an image part:

```ts
const run = await runtime.submit({
  agentId: researcher.id,
  sessionId: "image-chat",
  requestId: "image-message-1",
  prompt: {
    role: "user",
    content: [
      { type: "text", text: "Describe this image." },
      {
        type: "image",
        image: { type: "data", data: imageBase64 }, // raw base64, without a data-URL prefix
        mediaType: "image/png",
      },
    ],
  },
});
```

Image URLs use `image: { type: "url", url: "https://example.com/image.png" }`.
Core file parts work too. Media-only user messages are accepted; empty messages,
non-user roles, and invalid content parts are rejected. The selected model must
support image or document input as appropriate. Validation and capability checks
use the core contracts; durable execution does not fetch or transform media.

The same prompt format works in graph tasks and `ctx.spawnAgent`. Graph dependency
results are appended as text without replacing media parts or user metadata.
Prompts and their media content are persisted for restart, retry, and later session
history. An equivalent JSON prompt deduplicates under the same request ID regardless
of object-key order; changing the content or metadata conflicts. Inline data captures
the bytes. URLs remain external references and must stay accessible and stable for
retries and future turns.

Set the runtime's `limits.maxPayloadBytes` and, when using the HTTP bridge,
`maxBodyBytes` to fit your application's upload policy. Base64 encoding increases
payload size, and history/model checkpoints also count toward runtime payload limits.
The payload limit is per persisted field, so a large session history consumes it
alongside the prompt, and the model request (which repeats the prompt and history
plus the provider envelope) is usually the first value to overflow. The HTTP body
limit is the binding ceiling for uploads: the 64 KiB default rejects most images
and long documents before the payload limit applies. An over-limit admission is a
terminal failure, not a blocked run: `result()` rejects with `DurableRunError`
(`status: "failed"`) and the event stream ends. Retrying recomputes the inherited
history, so raise the limit and restart before retrying.

A single payload leaf over 64 KiB — a tool result, a model response, outcome text or
output, or a large message part — is stored in a content-addressed blob table and
replaced by a bounded reference in the journal record, so one oversized artifact no
longer fails a run or inflates the history later runs inherit. Models and tools always
receive the fully restored content, and `run()`, `snapshot()`, `operationRequest()`,
and event streams restore references for readers. References are written in the same
transaction as the record that points at them and are never dangling. Blobs are not
garbage-collected: stores grow by the full size of every oversized payload.

Reference markers are reserved JSON: `anvia:blob`, `anvia:blobs`, and `metadata.anvia.durableBlobs`.
Only the runtime writes them, so user data that happens to use these keys is escaped on
write and read back unchanged. The stored form adds one leading `~` to any key that starts
with `~` or `anvia:` or equals `durableBlobs`; a real reference is written as-is. Blob
content is stored as the value you wrote, and is never read as a marker.
This release reads existing text-only journals; older releases cannot read journals
containing structured prompts. Hosts reading `run.prompt` must handle both strings
and user messages.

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

## Streaming model output

Set `stream: true` on an agent registration to execute it with `agent.stream()`:

```ts
agents: [{ agent: researcher, version: "1", stream: true }];
```

The model must support streaming. The option is captured when each run is submitted and
also applies to graph nodes and owned agent tasks. Registrations without it use `generate()`.

`run.stream()` then includes `model_attempt_started`, `model_delta`, and
`model_attempt_failed` events. Each carries `operationId` and a unique `attemptId`.
A `model_delta` has an `event` containing a normalized core generation event, such as
`{ type: "text_delta", turn: 1, delta: "Hello" }`, reasoning, or tool-call progress.
Deltas are persisted before subscribers can read them. `model_completed` carries the same
attempt ID and the validated normalized response; only this response is a model checkpoint.
The response commits before local completion observers run. A later observer failure fails
the run while retaining that checkpoint. `model_attempt_failed.failureKind` distinguishes
`model` execution/validation errors from `local` observer or persistence failures.

Partial output is provisional. On a new `model_attempt_started` for the same operation,
replace the previous attempt's partial output. Discard partial output on
`model_attempt_failed` or run cancellation. A crash or shutdown can leave an attempt without
a failure event; recovery starts a new attempt rather than continuing the previous token stream.
Completed checkpoints are reused without emitting duplicate deltas.

Reconnect using the last successfully applied event cursor, or replay `run.stream()` from
zero to reconstruct partial output. Snapshots contain completed responses and the latest
operation attempt ID, but do not include partial token text. Starting after a fresh snapshot's
cursor skips earlier deltas. Structured output follows core's buffering rules: text is not
exposed before schema validation, and the saved result arrives in `model_completed`.

Persisting each exposed delta adds SQLite writes and retained event data. The payload limit
applies to each delta; configure model output limits and database retention in the host application.
SQLite schema 11 adds the blob table for oversized payloads, shared model histories and context projections, and escapes user keys that look like reference markers. Schemas 1–10 upgrade on acquisition; the upgrade rewrites journal rows once. One known gap: a user object that copies an existing blob's marker (same hash and size) in a row written before schema 11 is still read as that reference.
Older engines reject schema 11. Upgrade core and durable together: this runtime requires execution protocol version 5.

## Conversation compaction

Configure `compaction` on the durable registration, rather than `Agent.memory`:

```ts
import { createSummaryMemoryCompactor } from "@anvia/core/memory";

const runtime = await DurableRuntime.open({
  store: new SqliteDurableStore("./anvia-runs.sqlite"),
  agents: [
    {
      agent: researcher,
      version: "researcher-with-compaction-v1",
      compaction: {
        trigger: { afterTokens: 32_000 },
        retention: { recentTurns: 3, recentToolTurns: 0 },
        compactor: createSummaryMemoryCompactor({
          temperature: null, // Omit for summary models that reject temperature.
          model: researcher.model,
          maxTokens: 2_000,
          retries: false,
        }),
      },
    },
  ],
});
```

This is opt-in. A new session run first loads the latest completed history. If the
model-facing projection plus the incoming prompt exceeds `trigger.afterTokens`, the runtime
summarizes an older prefix and retains complete user-led turns (default one; zero is allowed).
A user message and all its following assistant/tool messages remain together. No older prefix
means compaction is skipped. A later compaction includes the previous summary and advances its
covered-message count. Graph tasks have independent dependency-enriched input and are not compacted.

The default counter is core's approximate `estimateMemoryTokens`. Supply `tokenCounter` for a
model-specific count; it must be deterministic, return a nonnegative safe integer, and honor the
same semantics after restart. The threshold covers history and the incoming prompt, not agent
instructions, tool schemas, or output reservations. Budget for those separately. Compaction runs
before model calls inside tool loops as well as at submission boundaries. Live compaction retains
`retention.recentToolTurns` completed tool rounds (default one); use zero to allow summarizing the
latest large result. All results for parallel calls stay with their assistant call message, and
the active user request stays verbatim. A long prior run and newly approved tool results are checked
before the first call too. Explicitly retained rounds, large user prompts, and oversized summaries
can still exceed the model window. There is no automatic retry of arbitrary context-limit errors
and no manual-compaction API.

`run.history` and `outcome.messages` retain canonical messages. `run.contextCheckpoint` contains
only the latest summary and the number of canonical history messages it covers; `run.input`
contains the initial model-facing projection. Per-call projections are saved as `context` operations,
keyed by epoch and model turn; their checkpoints index that epoch's unchanged source transcript.
The next session derives its projection from canonical history and the between-run checkpoint.
Compaction never deletes or rewrites canonical history,
and does not reduce journal storage requirements or bypass payload limits. Omitting compaction
on a future registration sends the full canonical history again.

`createSummaryMemoryCompactor` sends no `temperature` unless one is set; `undefined` and
`null` both omit it. Pass `temperature: 0` to keep deterministic summaries. Upgrade `@anvia/core` to a release
containing this option and configure it on the summary compactor (main-agent sampling
settings do not control summary requests). No durable storage migration is required.

The serializable policy is captured at submission. Restore the same compactor and token counter
implementation after restart, and bump `registration.version` when either changes. A queued run
selects its predecessor's checkpoint when it starts. The summary, prepared input, successful
summary usage, and `compaction_completed` event commit atomically. Even a skipped preparation is
persisted before the next main-model request. Approved continuations reuse their saved
context, then check newly completed tool output. Live preparation decisions (including skips),
successful summary usage, and completion events commit atomically before the prepared messages can
reach the main model. Recovery replays a **completed** context operation's exact saved projection and
usage without calling the counter or summarizer again and without repeating committed tools. A
**started** context operation records intent and its attempt count, not a committed projection;
recovery recomputes that unfinished preparation using the saved policy and deterministic counter.
The summarizer can return different text or usage on this retry. Neither the unfinished projection
nor its usage has been committed or exposed to the main model. New submissions
capture live compaction support; runs created by schema-5 engines retain their old request sequence
when recovered. Failed or cancelled runs do not advance the next run's conversation checkpoint.

`compaction_started` and `compaction_completed` are persisted progress events. Completion includes
core's `MemoryCompactionInfo` token/message counts and usage; counts describe the projection,
while the checkpoint's count refers to canonical messages. Successful summary usage is added once
to the run total, without consuming its main-model turn budget. An interrupted, uncommitted
summary may be requested again and incur another provider charge, including when the provider
returned just before a crash but the projection transaction did not commit. The run total includes
only committed summary usage; it is not an exact provider-billing ledger across crashes. Lost usage
cannot be reconstructed. Compactors must be safe to repeat and honor `abortSignal`; their output
need not be deterministic. The replay guarantee begins at the atomic context-operation commit.

`modelRetry`, when configured, also bounds summarizer calls and invalid summary results with
persisted attempts/backoff. Counter, quota, and journal errors are not provider retries. An
empty summary fails before the main model call and leaves canonical history intact. Explicit
`run.retry()` resets unfinished model and compaction attempt budgets while preserving committed
results. Compaction does not enable the otherwise unsupported agent memory or lifecycle callbacks; use the registration markers for those.

## Agent feature compatibility

A registration runs only the parts of `AgentOptions` that replay deterministically. Everything
else is reported instead of being silently dropped.

Supported beyond static local tools and instructions:

- `skills` are flattened into static instructions and static tools when the agent is constructed,
  so they replay exactly like hand-written instructions and tools. Nothing is re-read on replay.
- `temperature`, `maxTokens`, `providerOptions`, `controls`, `toolChoice`, and `outputSchema` are
  fixed by the registration and sent with every request.
- Observers registered through `observability` still run, and model retries use the registration's
  `modelRetry` policy.

Registering an agent whose resolved options define `retries` throws a `TypeError`. The runtime
executes every run with retries disabled so a replay never repeats an attempt that was not
recorded, which would make an agent-level retry setting silently ineffective. Configure
`modelRetry` on the registration instead, or remove `retries` from the agent. `retries: false`,
`retries: 0`, and `retries: { maxAttempts: 1 }` are accepted because they never retry.

Registering an agent that sets `memory` (without `memory: { mode: "recorded" }`, or with
`memory.compaction` or a store without `loadVersioned()`), `lifecycle` (without `mode: "observe"` on the
registration), `middlewares` (without `mode: "pure"`), `guardrails` (without `mode: "record"`),
`context` (without `context: { mode: "recorded" }`), `mcpServers` (without `mcpServers: { mode: "pinned" }`), provider tools (without
`providerTools: { mode: "stateless" }`), or dynamic tool indexes throws a `TypeError` that names exactly the features that agent uses. With
`lifecycle: { mode: "observe" }`, the agent's lifecycle hooks run once per step, recorded before
each call; a hook that throws is recorded and does not fail the run.

With `hooks: { mode: "record", hook }`, a core `AgentHook` is installed for the run. Durable records
and replays `onToolCall` (`skip`, `terminate`, `approval_request`), `onRunStart` and
`onCompletionCall` (cancel); other callbacks are rejected by name. Each decision is committed before
core applies it, so a restart or retry reuses it and never calls the hook again. A hook that crashed
before recording is not run again (`needs_attention`), a hook that throws fails the run (`retry()`
calls it once more), and a `terminate` decision fails the run with its reason. Core runs tools one
at a time while a hook is active. `compatibility()` reports the hooks in `recordedHooks`.

With `context: { mode: "recorded" }`, an agent with a `createVectorContext(...)` is admitted. Each
retrieval's documents are recorded before the model call that uses them, so a restart or retry
reuses them and does not query the store again. The context settings and embedding model identity
are fingerprinted at submission and checked at every execution start (a change fails the run with
`needs_attention`). The fingerprint cannot cover the embedding model's internals or the store's
contents: bump `version` when they change. An oversized document set is stored in the blob table
behind a whole-value reference, so a large retrieval counts against the blob store, not the
operation payload limit. `compatibility()` reports `recordedContext`.

With `memory: { mode: "recorded" }`, the run reads the agent's memory store once, before the first
model call, and reuses that snapshot on replay. Each write is recorded as a `memory` operation with
an idempotency key the runtime derives from the run and the write's position. Writes happen after the
run's terminal checkpoint. A concurrent change to the memory history makes the run `needs_attention`
with a conflict. `@anvia/memory-sqlite`, `@anvia/memory-postgres`, `@anvia/memory-prisma` and
`@anvia/memory-drizzle` implement the versioned contract. Each needs its idempotency-key table, so
follow that package's migration notes before you enable recorded memory.

Recorded memory cannot be combined with `memory.compaction` or the registration's `compaction`:
both are rejected at registration, because compaction would rewrite history outside the recorded
writes, or act on a run history that recorded memory leaves empty.

Recorded memory works for runs submitted with `runtime.submit()`, streaming or not. A run that pauses for
an approval or a question writes the paused segment's messages before it waits, and the resumed
segment's writes are based on the version the paused one left behind, so a writer that commits
during the pause makes the resume `needs_attention`. Graph tasks and
owned agent tasks (`spawnAgent`) run under a synthetic session, so registering a recorded memory
agent for them is rejected at admission: `submitGraph()` throws, and an owned agent task fails with
a message that names the limit.

A blocked memory write (a conflict, or a write whose outcome is unknown) is settled with
`run.resolveMemoryWrite(operationKey, resolution)`. `"applied"` records that the store already holds
the messages; `"discarded"` drops them. The run then sends its remaining writes without a version
check, because the operator has accepted the divergence, and completes. `retry()` only sends the
same write again, so it clears an unknown outcome but not a conflict.
`@anvia/server` exposes it as `POST /durable/runs/:id/resolve-memory-write`, and
`DurableClient.resolveMemoryWrite()` calls it.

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
value as `toolConcurrency`. Without `memory: { mode: "recorded" }`, durable
session history replaces agent memory.

### Logging the compatibility report

`runtime.compatibility()` and the `onCompatibility` option report what the runtime honours for each
registration. The callback is advisory: throws and rejected promises are ignored.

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
  onCompatibility: (report) => {
    for (const entry of report)
      console.log(
        entry.agentId,
        entry.version,
        entry.tools,
        entry.streaming,
        entry.compaction,
        entry.frozen,
        entry.unavailable,
      );
  },
});

// Or inspect the current registrations at any time.
console.log(runtime.compatibility());
```

Each entry has `agentId`, `version`, `tools` (static tool names, including skill tools),
`streaming`, `compaction`, `modelRetry`, `frozen` (agent options the runtime fixes, such as
`maxTurns` and `controls`), and `unavailable` (the per-run settings above). `onCompatibility` fires
once after `open()` and after each successful `registerAgents()`. Reports are detached copies, so
retaining or logging one cannot change what the runtime executes.

## What survives a restart

- Submissions, deduplicated by `(sessionId, requestId)`; changed content with the same ID is rejected.
- Completed normalized model responses and tool results, reused during recovery.
- Pending approvals and questions, with responses accepted once per interaction ID.
- Session history, operation IDs, model-turn counts, usage, and progress-event cursors.
- Explicit cancellations, which are never restarted automatically.

Interrupted model requests may be sent again. A provider may bill both attempts; usage
records only completed responses received and committed by this runtime.

Tools default to `manual` recovery. Mark read-only tools `safe`, or use `idempotent` only
when the external service deduplicates requests using `context.operationId`:

```ts
const runtime = await DurableRuntime.open({
  store: new SqliteDurableStore("./anvia-runs.sqlite"),
  agents: [
    {
      agent: researcher,
      version: "1",
      toolRecovery: { search: "safe", createTicket: "idempotent" },
    },
  ],
});
```

The tools in `toolRecovery` must be registered on that agent. A committed tool result is
never executed again, regardless of policy. An interrupted `manual` tool becomes
`needs_attention`; inspect the external system and supply its actual result with
`run.resolveTool(operationId, output)`. Merely selecting `idempotent` does not make an API safe.

## Tracing

Observers on the registered agent, such as `@anvia/lens` or `@anvia/otel`, see one trace per
durable run across retries and recovery, grouped under the submitted session. Replayed steps are
not traced or counted again. Pass optional `trace` (`name`, `userId`, `tags`, `metadata`,
`version`) to `submit()`, `submitTask()`, or `submitGoal()`. See
[tracing with Lens and OpenTelemetry](../../docs/packages/durable.md#tracing-with-lens-and-opentelemetry).

## Queues, inspection, and HTTP

Use `runtime.listRuns({ sessionId, status: "waiting", limit: 25 })` to discover pending
approvals. Listings also support agent/status filters and insertion cursors. Inspect the
full record with `runtime.run(id)`, or obtain a handle with `runtime.getRun(id)`.

For frequent status polling, use the bounded summary rather than decoding a transcript:

```ts
const status = await runtime.status(runId); // DurableRunSummary; independent of turn count
const record = await runtime.run(runId); // DurableRunRecord; no operation reads
const view = await runtime.snapshot(runId, { operations: false }); // record + cursor, operations: []
const request = runtime.operationRequest(runId, "0:model:2"); // complete CompletionRequest
```

Run handles also expose `await run.status()` and `await run.snapshot({ operations: false })`.
`run()` and snapshots still decode the run's history/outcome; choose `status()` when those
are unnecessary. `listRuns()` reads the same bounded summaries. `runScope()`, task graphs,
and default task snapshots never load operation payloads. Pass `{ operations: true }` to
`task.snapshot()` when inspecting task effects.

**Breaking in 0.7:** SQLite snapshots retain compact operation envelopes. Model operations
marked `historyEncoding: "linked-v1"` contain an opaque `{ head, length }` reference at
`input.request.chatHistory`; context inputs and prepared messages use the same representation.
Use `operationRequest(runId, operation.key)` to reconstruct one model request on demand,
including requests from before compaction or an approval continuation. It returns a detached
copy and also supports legacy embedded requests. Do not treat stored references as message arrays.

Messages and immutable list prefixes are shared across operations. Writes commit the referenced
content atomically with the operation, preserve JSON property order, and replay the expanded
request through the existing checkpoint comparison. Model-started events use the shared log
on disk but return their original full payloads; event semantics and cursors are unchanged.
Existing 0.6.x operations are read in place and compacted only if rewritten. Registration
`version` fencing is unchanged; the storage upgrade does not require changing agent versions.
Backups include the entire shared log. There is no automatic pruning or vacuum of old records.

Custom stores must implement `DurableTransaction.getRunSummary(id)` as a bounded read.
`getOperation()` must return expanded histories; `operations()` returns stored envelopes.
These storage interfaces and the snapshot shape are the migration points for custom adapters.

`runtime.submit(input, { enqueue: true })` persists a successor behind the current session
run. Different sessions execute up to `maxConcurrentRuns` (default 4). Approvals and recovery
blocks pause their session queue while freeing capacity for other sessions.

Opt into persisted model backoff on a registration:

```ts
{ agent: researcher, version: "1", modelRetry: {
  maxAttempts: 3, initialDelayMs: 1000, maxDelayMs: 30_000,
} }
```

The policy applies to model execution and completion-validation errors. Observer failures and
local response processing, checkpoint, and quota failures do not trigger another provider request.
Attempt counts include interrupted requests; retry deadlines survive restart. Tool recovery
policies remain separate.

`@anvia/server/durable` provides an authorized Fetch handler, and `@anvia/client/durable`
provides a browser-safe HTTP/SSE client. Reconnect using an atomic snapshot and its event
cursor. See the [HTTP guide](../../docs/packages/durable.md#http-server-and-client).

## Task graphs

`runtime.submitGraph({ sessionId, requestId, tasks })` creates a persisted static DAG.
Each task specifies `id`, `agentId`, `prompt`, and optional `dependsOn` task IDs. Independent
nodes run concurrently; a dependent starts only after all prerequisites return successfully.
Their committed outputs are supplied as JSON data in the dependent's input.

`graph.snapshot()` exposes nodes, edges, outputs, interactions, waiting reasons, and an event
cursor. `graph.stream()` emits committed task events; refresh the snapshot for live graph
state. Use each node's `runId` for existing approval, retry, and reconciliation methods.
`runtime.resume()` recovers eligible graph nodes after restart. Approvals and uncertain
external effects still require explicit decisions.

The HTTP client exposes `submitGraph`, `graphSnapshot`, `listGraphs`, `streamGraph`, and
`cancelGraph`. See the [task graph guide](../../docs/packages/durable.md#task-dependencies-and-exposed-graphs).
This version exposes graph data and execution;
Studio visualization and durable core Pipeline execution remain future work.

## Custom tasks and dynamic ownership

Use `defineTask()` for schema-validated input, checkpoints, and output. Register definitions
in `DurableRuntime.open({ store, tasks, agents })`, then call `runtime.submitTask()`.
A phase can spawn custom or agent children, persist a child join, wait for a timer or named
signal, and journal external effects with explicit recovery policies. Waiting phases release
capacity; cancelling a tree fences new work and waits for owned callbacks to settle.

`task.graph()` exposes the complete bounded ownership tree and current waits. `task.stream()`
emits committed tree changes. The HTTP/client integration also exposes custom-task submission,
signals, reconciliation, cancellation, snapshots, and graph/event reads. See the
[custom task guide](../../docs/packages/durable-tasks.md) for contracts, examples, and limits.

## Goals spanning multiple sessions

Register a `defineGoal()` controller in `tasks` and call `runtime.submitGoal()` to pursue an
objective across bounded agent sessions. A required application assessor verifies progress and
completion; persisted handoffs, cumulative model-turn budgets, token/deadline admission limits,
and signal waits govern continuation. See the [durable goal guide](../../docs/packages/durable-goals.md)
for recovery guarantees, budget semantics, and an example.

## Operational controls

Use `runtime.health()` for readiness, `runtime.metrics()` for aggregate status counts, and
`onFatalError` to notify your supervisor. Storage failures stop both schedulers and reject
new work. Configurable pending-work, payload, and operation limits bound admission.

`@anvia/durable/maintenance` provides offline `backupSqlite` and `restoreSqlite`; both write
new files only. See the [operations guide](../../docs/packages/durable-operations.md) for
restore, upgrade, rollback, and rollout procedures. The package remains experimental.

## Learn more

- [Execution, recovery, and API guide](../../docs/packages/durable.md)
- [Anvia overview](../../README.md)
