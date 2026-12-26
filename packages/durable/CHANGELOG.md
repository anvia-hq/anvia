# @anvia/durable

## 1.1.1

### Patch Changes

- 806d365: Support native Windows workspaces in the local sandbox, run the Drizzle schema CLI on Windows, and use portable separators in CLI output.

## 1.1.0

### Minor Changes

- 25b615e: Support `bun:sqlite` automatically under Bun in `@anvia/durable` (including SQLite backup/restore via `VACUUM INTO`), `@anvia/rsi/sqlite`, and `@anvia/studio`, and default `@anvia/cli` package manager detection to `bun` when no lockfile or user agent is present.

## 1.0.3

### Patch Changes

- d9de736: Update upstream runtime dependencies within their current major versions:

  - Provider SDKs: `@anthropic-ai/sdk` 1.19, `@anthropic-ai/vertex-sdk` 1.2, and `openai` 7.72 for `@anvia/openai`, `@anvia/azure`, and `@anvia/grok`.
  - `@modelcontextprotocol/client` 2.5 and `undici` 8.14 for `@anvia/mcp`; `redis` 6.4, `@lancedb/lancedb` 0.42, `weaviate-client` 3.15.4, and `@zilliz/milvus2-sdk-node` 3.0.11 for the vector adapters.
  - `@anvia/lens` moves the OTLP exporters to `0.302.x` and `@opentelemetry/resources`, `sdk-logs`, and `sdk-trace` to 3.1.2.
  - `@anvia/react` and `@anvia/studio` pick up patch releases of Radix, Tiptap, `marked`, `tailwind-merge`, `@fontsource-variable/*`, and TanStack Router.
  - Raise the `@prisma/client` and `drizzle-orm` peer floors to `>=7.10.1` and `>=0.45.4`.

  `@anvia/langfuse` is intentionally unchanged: `@langfuse/otel@6.x` still requires the OpenTelemetry 2.x line, which caps `@opentelemetry/api` below 1.10.0, while the 3.x line requires 1.10.0 or newer.

## 1.0.2

### Patch Changes

- ecfff5d: Fix runtime and gateway compatibility across `@anvia/core`, `@anvia/durable`, `@anvia/neo4j`, and `@anvia/jev`:

  - Add `"default"` export conditions to `@anvia/core`, `@anvia/durable`, `@anvia/neo4j`, and `@anvia/jev` so `require(esm)` and CJS loaders such as `drizzle-kit` can resolve package entrypoints.
  - Cast `$3` via `$3::text::jsonb` in `SqlDurableStore.claim()` so strict Postgres drivers (such as `bun-sql` with Drizzle) handle `agentIds` filters consistently with other `jsonb` queries.
  - Accept Neo4j 2026's `NODE_PROPERTY_UNIQUENESS` constraint type alongside `UNIQUENESS` during managed graph constraint validation in `@anvia/neo4j`.
  - Add `decisionEndpoint`, `compression`, and `fetch` options to `JevClientOptions` in `@anvia/jev` for custom gateways such as OpenRouter.

## 1.0.1

### Patch Changes

- ae40e82: Improve developer experience across RAG, vector stores, embeddings, and knowledge graph packages with progressive defaults while retaining full low-level control:

  - **Core RAG (`@anvia/core`)**: default recursive chunking (`strategy`, `maxSize`, `separators`), zero-boilerplate `embedDocuments` overloads for strings and `{ text }` documents, plain-object metadata filter shorthand (`{ key: value }` / `{ key: { gt, in, ... } }`), default `topK = 5`, reranking hook (`rerank` + `candidateTopK`), hybrid and chunk-granularity support in `ingestVectorDocuments`, `VectorStore.delete()` + `matchedText`, `ContextSource` for custom dynamic agent context, clean `TextDocument` formatting in `VectorContext`, and the high-level `createVectorIndex()` facade.
  - **Local embeddings (`@anvia/transformers`)**: default `loadTransformersEmbeddingModel()` to `DEFAULT_TRANSFORMERS_EMBEDDING_MODEL`.
  - **Vector adapters (`@anvia/pgvector`, `@anvia/qdrant`, `@anvia/pinecone`, `@anvia/chroma`, `@anvia/lancedb`, `@anvia/milvus`, `@anvia/redis`, `@anvia/weaviate`)**: add `delete({ documentIds })` and `[Symbol.asyncDispose]()` across all adapters.
  - **Knowledge graphs (`@anvia/graph`, `@anvia/neo4j`, `@anvia/memgraph`)**: compile-time validation for node `identity` and relationship `from`/`to`, auto-strictening of plain `z.object()` schemas, optional `relationships` and relationship `properties`, `onInvalidFact: "warn"` and `onProgress` callbacks, default ingestion conflict/orphan policies, bounded default retrieval options (supporting empty `relationships: []`), `formatGraphContext()`, `createGraphContext()`, `createKnowledgeGraph()`, derived managed graph resource defaults + default `ensure()` timeout in Neo4j/Memgraph, `"dotProduct"` similarity parity in Memgraph, unified `defineGraphSchema`/`extractGraphFacts` exports in Neo4j, and fix Memgraph retrieval when `model.dimensions` is omitted.

## 0.18.0

### Minor Changes

- c467b51: Add automatic registration versions: `version: "auto"` in `DurableRuntime.open()` or `DurableWorker.start()`, and `agentVersion(agent)` for other paths, derive the version from the agent's model, instructions, sampling settings, tool definitions and output schema. A run recorded under one configuration is refused with an explanatory message if the configuration changed before it finished. Tool implementations, guardrails, middlewares and lifecycle hooks are not covered. Explicit versions behave as before.
- 84da9ad: `DurableClient` gains `runScope(runId)`, the owning-scope lookup used to authorize HTTP access to a run, sharing one implementation with `DurableRuntime`.
- 6594439: `DurableClient` now submits and controls custom tasks: `submitTask(definition, ...)`, `submitRegisteredTask(...)`, `getTask`, `listTasks` and `taskGraph`, plus `signal`, `cancel`, `retry` and `resolveEffect` on the returned handle. A client-submitted task is stored `unadmitted`; the worker that claims it parses the input and builds the checkpoint, failing the task if the input is invalid. `TaskRecord` gains an optional `unadmitted` flag.
- 18006b2: Add `DurableClient`: `await DurableClient.connect({ store })` submits, cancels, responds to, resolves, retries and steers durable runs from a process that holds no agent code and no lease, while `DurableRuntime` workers (`worker: {}`) execute them. A client-submitted run is admitted by the worker that claims it, using that worker's registration. Workers now claim only runs of agents they register, run rows are locked while shared writers read them, and submissions to one session are serialised. A client cannot share a database with an owning runtime. `DurableRunRecord` gains an optional `unadmitted` flag.
- aefdd57: Graphs now work with shared workers and `DurableClient`: `submitGraph`, `getGraph`, `listGraphs`, `graphSnapshot` and `cancelGraph` are available in worker mode and on the client. Graph tasks for agents the submitter does not register are stored unadmitted and admitted by the worker that runs them, which fails a task whose agent records memory. Custom tasks and goals remain owner-only.
- fe1390f: Add `DurableObserver`, which reads runs (status, snapshot, event stream, result, list) from a process that does not own the database. It is backed by a new `DurableStore.connect()` that opens a store without a lease or migration and is read-only, enforced by SQLite `query_only` and Postgres read-only transactions. `DurableRun` now extends a read-only `DurableRunView`. `new SqliteDurableStore(path, { readOnly: true })` opens the file read-only without creating anything, and is required to `connect()` a SQLite store; a writable SQLite store refuses it. Postgres, Drizzle and Prisma `connect()` also require an owner row that a runtime has initialised. Custom `DurableStore` implementations must add `connect()`.
- f930fae: Add a `pollIntervalMs` runtime option that re-reads the store on an interval, so runs another process made eligible are scheduled and an active run cancelled by another writer is aborted. It is off by default and covers agent runs, not tasks or graphs.
- 9f2d27f: Add per-run claims to the SQL (Postgres, Drizzle, Prisma) stores: `join()`, `claim()`, `renew()`, `release()` and `tx.assertClaim()`, backed by a new `anvia_durable_claims` table, with `DurableClaimLostError`. An owning runtime and shared workers exclude each other. The runtime does not use claims yet. Drizzle and Prisma users should add the new table to their schema (the generators include it) before using `join()`; owner-only databases keep working without it.
- 3304954: Add `runtime.agent(registration)` and `runtime.handle(agent)`, which return a `DurableAgentHandle` that submits without an `agentId` string and returns a `DurableRun<Output>` typed from the agent. `DurableRun.result()` now accepts `onBlocked: "throw"` to reject with the new `DurableBlockedError` when a run needs attention, instead of waiting for an operator. The default behaviour is unchanged.
- 18006b2: Add typed durable events: `isDurableEvent(event, "model_delta", ...)` narrows a `DurableEvent` by type and types its payload, with `DurableEventPayloads`, `DurableEventOf`, and `DurableEventType` exported. `DurableEvent` itself is unchanged, so existing code keeps compiling. The guard checks the type tag only and does not validate payloads.
- 18006b2: Add `DurableWorker`: `await DurableWorker.start({ store, agents, workerId, leaseMs })` runs the executing half of a client/worker deployment, claiming only runs of the agents it registers and exposing no submit or control methods (those are `DurableClient`'s). In worker mode `unregisterAgent()` no longer refuses because of unfinished runs in the store, since another worker may execute them.
- 4370d51: Add shared worker mode: `DurableRuntime.open({ store, agents, worker: { workerId, leaseMs, heartbeatMs } })` lets several runtimes divide runs on one Postgres, Drizzle, or Prisma database. Workers claim runs, renew on a heartbeat, stop a run whose claim they lose, and fence every write for a run with its claim. The completion and failure writes no longer overwrite a run that was settled elsewhere. Agent runs only; tasks, graphs, and goals are rejected in worker mode. An owning runtime and shared workers cannot run together.
- 99222aa: Custom tasks and goals now work with shared workers: `DurableRuntime.open({ worker, tasks })` and `DurableWorker.start({ tasks })` claim tasks by definition name, renew their claims, resume a crashed worker's task from its checkpoint, and let any worker `signal`, `cancel`, `retry` or `resolveEffect`. Task-tree transactions take a per-tree lock, and timer waits are found by polling instead of in-process timers. `reconcileTree` takes a busy predicate in place of in-process sets. No schema change. `DurableClient` cannot submit tasks yet.

### Patch Changes

- 7773bf1: Include a tool index's embedding model and embedded text in its fingerprint. A run submitted before this change records a different hash than the same registration produces afterwards, so an in-flight run resumed across the upgrade fails with `needs_attention` and needs its registration version bumped.

## 0.17.0

### Minor Changes

- ee43c17: Add Postgres, Drizzle and Prisma storage: `@anvia/durable/postgres` (`PostgresDurableStore` over a `pg` pool), `@anvia/durable/drizzle` and `@anvia/durable/prisma`, with user-owned schemas and the `anvia-durable-drizzle` / `anvia-durable-prisma` generators. `pg`, `drizzle-orm` and `@prisma/client` are optional peer dependencies. On Postgres one runtime owns the database through a lease row with a heartbeat; every transaction locks the owner row, so a stalled owner cannot commit after a takeover.

  **Breaking:** the store interfaces are now async. `DurableStore`, `DurableTransaction` and `TaskTransaction` return promises, and `store.transaction(callback)` takes an async callback, serializes concurrent transactions and rejects nested ones. `DurableTransaction` replaces synchronous blob access with `tx.blobs(fn)`, and `putBlob`/`getBlob` are async. `TaskContext.spawn`, `spawnAgent`, `children`, `agentRun` and `signalValue` now return promises, and the `DurableRuntime` methods that read or write the store are async too: `run`, `status`, `snapshot`, `events`, `operationRequest`, `runScope`, `taskSubmissionScope`, `graphSnapshot`, `graphEvents`, `cancelGraph`, `steer`, `respond`, `resolveTool`, `resolveMemoryWrite`, `retry`, `cancel`, `metrics` and `unregisterAgent`. `SqliteDurableStore` keeps its behaviour and schema, but its methods (`acquire`, `close`, `transaction`, listings) are async. Custom stores and task definitions must await these calls.

  Event streams now read the run status before its events, so a final event committed just before completion is never skipped.

  `@anvia/core` and `@anvia/server`: the internal execution hooks `replayed` and `drainSteering` may return promises, and the durable HTTP handlers await the now-async `runScope` and `taskSubmissionScope`.

## 0.16.0

### Minor Changes

- e96c650: Add `hooks: { mode: "record", hook }` to the registration. It admits a core control hook (`onToolCall` skip, terminate and approval request, `onRunStart` and `onCompletionCall` cancel) and records each decision before it is applied, so a restart or retry reuses it and never calls the hook again.
- 2654ab0: Add `context: { mode: "recorded" }` to the registration. It admits an agent with a live `VectorContext`: each retrieval is recorded before the model call and reused on replay, and the context settings are fingerprinted per run.

  An oversized retrieved document set is stored in the blob table behind a whole-value reference, so one retrieval cannot exceed the operation payload limit. The peer dependency on `@anvia/core` now requires execution protocol 5 (`>=1.19.1 <2`), since the runtime refuses older core anyway.

## 0.15.0

### Minor Changes

- 14a3e9c: Add `toolConcurrency` to `DurableAgentRegistration` so the tool calls of one model turn can run concurrently. It is validated, forwarded to every run of the agent, and reported by `compatibility()`.

## 0.14.0

### Minor Changes

- 887dd02: Keep `status` events small: they no longer embed the run's outcome.

  - `@anvia/durable`: a `status` event carries `status`, `error`, `blockedOperation` and
    `nextAttemptAt`. The run's `outcome` is stored once, on the run, and is read from the run
    snapshot. Status events are not payload-checked, so a limit cannot block a run from reaching a
    terminal status. Journals written by older versions still carry `outcome` on the event, and
    clients still read it.
  - `@anvia/client`: the durable chat transport reads the outcome from the snapshot when a settled
    (`completed`, `waiting`, `failed`) status event has none. If the run has already moved past that
    status, the event maps without an outcome. The chat output for completed, waiting and failed
    runs is unchanged.
  - `@anvia/server`: peer range updated for `@anvia/durable` 0.14.

- bf0a3bc: Allow a recorded memory run to pause for a human interaction. The paused segment's memory writes are flushed before the run waits. Core does not read memory on resume, so no message is offered twice. The resumed segment's writes use keys under the next epoch and are based on the version the previous segment left behind, so a writer that commits during the pause makes the resume `needs_attention` instead of overwriting it. Such a run used to fail with a `TypeError`.
- 01f9f4c: Admit observational lifecycle hooks. Set `lifecycle: { mode: "observe" }` on a registration and the agent's `onStart`, `onStepFinish`, `onToolStart`, `onToolFinish`, `onFinish` and `onError` hooks run at most once per step. Each invocation is recorded before the hook runs, so a restart or retry does not repeat it. A throwing hook is recorded and does not fail the run. Without the marker, `lifecycle` is still rejected at registration.
- 803c42f: Accept per-field payload budgets in `maxPayloadBytes`.

  - `@anvia/durable`: `maxPayloadBytes` takes either a number (one budget for every field, as before)
    or an object with `prompt`, `operation`, `event`, and `outcome` budgets. Each omitted group falls
    back to `default`, which defaults to 1,048,576 bytes. `runtime.limits()` returns the resolved
    object. Payload errors keep their fields (`code`, `field`, `limit`, `actual`), and `limit` is the
    effective budget for that field. Unknown keys and non-positive values are rejected at open.
  - `@anvia/server`: the startup body-limit warning compares `maxBodyBytes` with the largest per-field
    budget, so it reads the new shape. The warning text for a number is unchanged.
  - Docs: `durable-operations.md` has the field-to-budget table and notes that a prompt is also
    copied into the history and outcome.

- 1edefb8: Admit MCP servers behind an explicit marker (parity phase 6).

  - Registration accepts `mcpServers: { mode: "pinned" }`. Without it, MCP servers are still rejected,
    and the error names the marker.
  - The run stores a fingerprint of each server (name, server info, capabilities, instructions, and
    each tool's names and definition) at submission. A changed tool list under the same registration
    version fails the run with `needs_attention` before any model call.
  - Each MCP call is an ordinary tool operation with the registration's `toolRecovery` policy (default
    `manual`). An interrupted call blocks for reconciliation.
  - Discovery stays in the application (`McpClient.connect()`); durable does not call `listTools`.
  - Pinned agents are registered in `DurableRuntime.open()`, which computes their fingerprint before any
    run starts. `registerAgents()` rejects a pinned agent, because the fingerprint reads tool definitions
    that may be asynchronous. Owned agent task children and graph tasks record the same fingerprint.

- b64163d: Admit middleware and guardrails. Set `middlewares: { mode: "pure" }` on a registration to admit the agent's middleware, which must be deterministic and free of external effects; replay compares the transformed request or tool input with the persisted one and fails with a recovery error if it changed. Set `guardrails: { mode: "record" }` to admit guardrail policies: each check's outcome is recorded before it is applied, and a restart reuses it. A blocking input decision is a terminal outcome. A check that threw is run again after `retry()`. Two checks with the same id in one policy are rejected at registration. Without the markers both features are still rejected at registration, and the error names the marker.
- 4482e82: Admit agent memory behind an explicit marker (parity phase 7).

  - Registration accepts `memory: { mode: "recorded" }`. Without it, memory is still rejected, and the error names the `memory` field and the marker.
  - The run reads the memory store once, before the first model call, and reuses that snapshot on replay.
  - Each write is a `memory` operation keyed by an idempotency key the runtime derives from the run and the write's position. Writes run after the terminal checkpoint, and a crash before they finish keeps the run open until they do.
  - A concurrent change to the memory history fails the run with `needs_attention` and writes nothing.
  - Rejected under the marker: `memory.compaction`, and a store without `loadVersioned()`. A run that pauses for a human interaction fails under the marker. Adapter packages do not implement the versioned contract yet.

- bea47fa: Admit dynamic tool indexes behind an explicit marker (parity phase 5).

  - Registration accepts `toolIndexes: { mode: "recorded" }`. Without it, tool indexes are still
    rejected, and the error names the marker.
  - Each model call's tool selection is recorded before the call. A restart or retry offers the
    recorded tools and does not run the index search again.
  - The run stores a fingerprint of the indexes (search settings and tool definitions) at submission.
    A change under the same registration version fails the run with `needs_attention`. The embedding
    model is not part of the fingerprint, so bump the version when it changes.

- 2ab41f5: Add `run.resolveMemoryWrite(operationKey, "applied" | "discarded")` and `DurableRuntime.resolveMemoryWrite()`. A recorded memory write that blocked a run, because the store reported a conflict or its outcome is unknown, can now be settled by an operator. `"applied"` says the store already holds the messages, `"discarded"` drops them, and the run sends its remaining writes without a version check and completes. `retry()` still only sends the same write again.
- 519d170: Admit provider-executed tools. Set `providerTools: { mode: "stateless" }` on a registration to admit the agent's `ProviderTool` entries; the provider must keep no state between calls. The definitions are part of the persisted model request, so a changed definition under the same version fails replay with `needs_attention`, and a restart reuses the persisted provider response. A provider tool whose configuration is not JSON is rejected at registration. Without the marker, provider tools are still rejected at registration, and the error names the marker.
- b9e98c5: Accept static `Document` context in durable agents (parity Phase 1).

  - Registration no longer rejects an agent `context` that contains only static `Document` entries.
    `VectorContext` entries are still rejected, with the same message naming `context`.
  - The resolved documents are snapshotted into the run record at submission (`contextDocuments`,
    with a content hash), so a restart or retry replays exactly the same context. Large document sets
    persist through the blob table; the hash stays inline.
  - At every execution start the runtime re-hashes the registration's current documents and compares
    them with the run's snapshot. A mismatch under the same registration version fails the run with a
    `DurableRecoveryError` (status `needs_attention`) naming both hashes, instead of silently changing
    context. Restoring the original documents and calling `retry()` resumes the run.

- b9e98c5: Store oversized payloads as blob references instead of failing the run (DUR-05).

  - The SQLite schema moves from version 9 to 11, adding an `anvia_durable_blobs` table. The table is
    created on open and existing stores (versions 1–10) migrate on ownership acquisition, keeping all
    runs readable. Backup/restore accepts versions up to 11.
  - Tool results, model results, run outcomes (text, output, and messages), exhaustion transcripts,
    context-operation transcripts, and large message leaves (text, reasoning, image/file data,
    tool-call inputs, tool-result outputs) larger than 64 KiB move to the blob table, inside the same
    transaction as the record that references them. Journal records keep a bounded, content-addressed
    reference (`anvia:blob` markers), so an oversized tool result or model outcome no longer fails a
    run or inflates session history.
  - Execution is unchanged for models and tools: requests sent to the provider and results returned
    to the agent loop are always fully restored from the blob table. `run()`, `snapshot()`,
    `operationRequest()`, and event reads hydrate references as well. Replay comparisons run on the
    deterministic stored forms, so a replayed run produces byte-identical references.
  - `DurableTransaction` gains `putBlob`/`getBlob`. Payload limits still apply to the stored
    (bounded) forms; blob writes themselves are not limit-checked.
  - Not covered: media in submitted prompts still counts against the prompt budget at admission, and
    blobs are never garbage-collected (there is no retention yet).

### Patch Changes

- 393e691: Stop user data shaped like blob references from being read as references.

  - Data containing `anvia:blob`, `anvia:blobs`, or `metadata.anvia.durableBlobs` used to be
    interpreted as a reference: a missing blob threw, and an existing hash returned another blob's
    content. Those keys are now escaped when a record is written (a leading `~`) and restored when
    it is read, so the data round-trips unchanged. Only runtime-created references are interpreted.
  - The SQLite schema moves from version 10 to 11. Opening a version 10 or older store rewrites its
    journal rows once: user keys are escaped, well-formed references whose blobs exist are kept, and
    message histories are re-hashed with their references renamed. Maintenance and backup accept
    version 11.
  - Known limit: in rows written before this version, a user object that copies an existing blob's
    marker (same hash and size) cannot be told apart from a real reference.

- 2c5dc61: Drop the "experimental" label from the lifecycle, middleware, guardrail, provider tool, MCP and tool index marker docs. The markers are unchanged and their behaviour is the same.
- b693331: Serialize each payload once per limit check.

  - A completed task output is measured once. The change check used to serialize the whole outcome,
    and the size check then serialized the output again.
  - Every value is serialized at most once per check, and the change check and size check share that
    string. No stored format or limit changes. Status events are still not payload-checked.

- 2ab41f5: Document that the SQLite, Postgres, Prisma and Drizzle memory adapters implement the versioned contract that recorded memory needs. Adds end-to-end tests of recorded memory against the SQLite adapter and a process-kill test of a memory write. No behaviour changes.
- bf0a3bc: Reject a registration that sets both `compaction` and `memory: { mode: "recorded" }`. Registration compaction works on the run's history, which recorded memory keeps in the memory store, so the policy would silently do nothing.
- 7bd64bf: Correct the recorded memory docs. The README no longer says durable session history always replaces agent memory, and the bundled `anvia-durable` skill names the `memory: { mode: "recorded" }` marker. No behaviour changes.
- 2ab41f5: Reject recorded memory agents in graph tasks and owned agent tasks at admission. They run under a synthetic session id, so the agent would read an empty history and write to a scope no caller names. `submitGraph()` throws a `TypeError` naming the agent, and `spawnAgent` fails the task with the same message. Submit the agent with `runtime.submit()` instead.
- d1127b7: Document the effective payload budget per field, and stringify each field once per write.

  - Docs: `durable-operations.md` gains a per-field budget table and says that status events are not
    payload-checked and duplicate the outcome. The stale "no startup warning" sentence is replaced
    with the current `createDurableHandler` warning.
  - Limit checks serialize each persisted field once per write, not up to three times. Behaviour and
    error metadata are unchanged.
  - Test: a single over-limit write names the field, the limit, and the actual size.

- acd260a: Store oversized prompts as blob references instead of inline JSON.

  - A submitted prompt above 64 KiB is written to the blob table. The run record, its `input`
    messages, and the `submitted` event keep a bounded reference. The run and its events read back the
    full prompt, after a restart too. Prompts below the threshold stay inline, as before.
  - Prompt byte budgets still apply to the logical prompt, so admission does not change.
  - The SQLite schema moves from version 11 to 12. Opening a version 11 or older store rewrites its
    oversized prompts once. Maintenance and backup accept version 12.

- 4a3aa88: Warn when the durable HTTP body limit is below the payload limit, and send `Retry-After` on capacity
  rejections.

  - `@anvia/server`: `createDurableHandler` logs one warning at creation when `maxBodyBytes` is below
    the runtime's `maxPayloadBytes`. The default 64 KiB body limit is below the default 1 MiB payload
    limit, so the warning appears for default setups. It is advisory only: it never throws and the
    defaults are unchanged. The check is exported as `durableBodyLimitWarning` for tests and tooling.
    No warning is given when the runtime does not report its payload limit (older `@anvia/durable`).
  - `@anvia/server`: capacity rejections (`code: "capacity_exceeded"`) return `429` with an integer
    `Retry-After: 1` header. This is a conservative hint, not a guarantee. Payload rejections (`413`)
    do not send it.
  - `@anvia/durable`: add a read-only `runtime.limits()` that returns a copy of the effective limits
    after defaults. The server uses it for the startup check. This is additive, so it is a patch.
  - `@anvia/client`: `DurableHttpError` gains `retryAfterSeconds`, read from an integer `Retry-After`
    header, so callers can back off on capacity 429s.

## 0.13.0

### Minor Changes

- 24860e6: Make the durable agent contract honest for agent-level retries and unsupported features.

  - Registering an agent whose resolved options define `retries` now throws a `TypeError` naming the
    agent and pointing at the registration's `modelRetry`. Previously the runtime forced
    `retries: false` on every run, so the setting looked effective but never applied. `retries:
false`, `retries: 0`, and `retries: { maxAttempts: 1 }` are accepted because they never retry.
  - The combined registration rejection now lists only the feature groups the agent actually sets
    (memory, lifecycle, middleware, guardrails, context, MCP servers, provider tools, tool indexes)
    instead of all eight.
  - Add `runtime.compatibility()` and the `DurableRuntimeOptions.onCompatibility` callback, which
    report `agentId`, `version`, static tool names, `streaming`, `compaction`, `modelRetry`, `frozen`
    agent options, and the per-run settings durable does not expose. The callback fires after
    `open()` and after each successful `registerAgents()`, and every report is a detached copy.
  - Document that `skills` are supported because they flatten into static instructions and tools.

  No new agent features are supported; this release makes rejection and reporting explicit.

- 3eca2cb: Make payload-limit admission honest and stop losing session history.

  - A run that cannot start because its prompt, input, or inherited history exceeds
    `maxPayloadBytes` now ends in terminal `failed` instead of parking in
    `needs_attention`. `run.result()` rejects with `DurableRunError` (`status: "failed"`) and
    the event stream ends, so no supervisor action or stuck SSE subscription is left behind.
  - `retry()` of a run whose admission rolled back recomputes the inherited history from the
    session's latest settled run and persists it before execution. If the history still does
    not fit, `retry()` rejects with the same `DurableLimitError` and the run stays failed; a
    retry never executes with a shorter history (previously it ran with only the prompt and
    silently truncated the session).
  - `DurableLimitError` gains `code` (`"payload_too_large" | "capacity_exceeded"`), `field`,
    `limit`, and `actual`. Messages name the offending field and byte counts, for example
    `Durable payload byte limit exceeded: run.input is 2048 bytes; limit is 2000 bytes.`
  - `createDurableHandler` maps payload limits to HTTP 413 and capacity to 429, returning
    `{ error, code, field? }`. The body-too-large 413 also reports the `maxBodyBytes` limit.
  - `DurableHttpError` in `@anvia/client` now exposes `status`, `code`, `field`, and the
    server's error message instead of discarding the response body.
  - Docs state which limit applies to what, that the HTTP body limit is the binding ceiling for
    uploads, and that an over-limit admission is a terminal failure.
  - `@anvia/server` and `@anvia/client` widen their optional `@anvia/durable` peer range to
    `^0.13.0` so the new minor line stays resolvable.

## 0.12.2

### Patch Changes

- 46e6f4f: Update upstream runtime dependencies to their latest releases, including `@anthropic-ai/sdk` and `@anthropic-ai/vertex-sdk` 1.x, `@mistralai/mistralai` 3.x and `@langfuse/otel` and `@langfuse/tracing` 6.x. The `zod` peer range is now `^4.6.7`. `@anvia/jev` adapts to `@typesafe-ai/sdk` 0.7, which no longer accepts a `null` state.

## 0.12.1

### Patch Changes

- 978458e: Port the aven-harness settled-history and model-pricing fixes into source. Durable sessions now continue from started failed/cancelled runs and carry their settled progress (exhaustion tail or latest context checkpoint) into the next run's history instead of dropping it. OpenAI model listing now preserves advertised `pricing` metadata alongside `reasoning`.

  Preserve completed tool exchanges after failed approval continuations, using saved model requests
  when loop compaction is disabled. Omit unfinished tool exchanges from inherited history so a new
  submission never receives a pending tool call without its result.

## 0.12.0

### Minor Changes

- 4015eca: Group durable work under an application-chosen observability session. Durable `trace` options accept `sessionId`, which observers such as Lens use to group traces, for example every turn, goal round, subagent, retry, and resumed attempt of one chat. Task-owned runs, including goal rounds and spawned subagents, use the root task's value. It only affects observers: execution sessions, histories, and ownership stay separate, each run keeps its own trace, and `metadata.durableSessionId` records the execution session when the two differ. Without it, the submitted session is used as before. Application `trace.metadata` keys named after runtime-owned durable keys (`durableRunId`, `durableEpoch`, `durableSessionId`, `durableTaskId`, `durableRootTaskId`, `durableGraphId`) are now always dropped, so they cannot pose as runtime identifiers on runs where the runtime does not set them. `createDurableHandler()`'s `trace(request, resource)` hook can return it. `@anvia/client` and `@anvia/server` accept `@anvia/durable` 0.12.

## 0.11.0

### Minor Changes

- d65e000: Trace durable runs cleanly in Lens and other observers. Every execution of a durable run (model retries, crash recovery, explicit retries, and resumed interactions) now shares one trace ID derived from the run ID. The trace is grouped under the submitted session, including task-owned, goal, and graph agent runs, and carries `durableRunId`/`durableEpoch` (plus task or graph IDs) in its metadata. `submit()`, `submitTask()`, `submitGoal()`, and `submitRegisteredTask()` accept an optional `trace` (`name`, `userId`, `tags`, `metadata`, `version`, up to 16 KiB).

  Core's execution protocol gains an optional `replayed()` query. Model, tool, and context steps restored from a checkpoint no longer start observer spans or add to observer-reported usage, so a recovered run no longer shows phantom tool spans or duplicated token usage. `@anvia/otel` records `anvia.run.id` when a run starts, so failed or interrupted runs can still be correlated.

  `@anvia/server`'s `createDurableHandler()` gains a `trace(request, resource)` option to set trace context for authorized submissions. HTTP clients cannot set `trace` themselves, so `@anvia/client` submission types omit it. `@anvia/client` and `@anvia/server` accept `@anvia/durable` 0.11.

## 0.10.0

### Minor Changes

- c2d1454: Add continuing goal rounds. `defineGoal({ rounds: "continue" })` keeps one conversation across a goal's sessions: each session after the first continues the previous session's conversation, including a turn-limited session's partial work, with a short continuation prompt. Assessors receive `session.roundMessages` with only the round's own messages, so an application can let the agent declare completion itself. Owned agent children accept `continueFrom` to continue a finished sibling's conversation. The default `rounds: "fresh"` is unchanged. `@anvia/client` and `@anvia/server` accept `@anvia/durable` 0.10.

## 0.9.0

### Minor Changes

- c4254d4: Add running-goal controls. Goals now read indexed `pause:N`, `edit:N`, and `message:N` signals before admitting each session: a pause stops after the current session with pause reason `requested`, an edit replaces the objective or acceptance criteria for later sessions and assessments, and a message reaches exactly one later session. `goalControlSignal(task, family)` returns the next unused signal name. Goals persisted by earlier versions continue unchanged. Assessments may also return `context`, which reaches the next session inside `previous`, so later sessions can build on the previous answer and changed files. `@anvia/client` and `@anvia/server` accept `@anvia/durable` 0.8 and 0.9.

## 0.8.0

### Minor Changes

- f03bcbf: Add durable queued steering through `run.steer()`, `runtime.steer()`, and the HTTP client/handler. Steering accepts user prompts or messages, persists receipts and application boundaries, and optionally deduplicates delivery by request ID. Replay preserves saved requests and completed effects; pending approval and recovery decisions remain explicit, and steering respects the original turn budget.

  Upgrade core and durable together for internal execution protocol 4. SQLite schemas 1–8 upgrade to schema 9; existing runs retain their original execution behavior, while newly submitted runs support steering. The HTTP packages require the matching durable release for steering protocol exports.

## 0.7.0

### Minor Changes

- Store durable model histories and loop-context checkpoints in an immutable, content-addressed
  message log with shared list prefixes. Model operation storage grows with unique messages
  instead of copying the entire transcript on every turn. SQLite schema 8 reads legacy embedded
  requests and lets unfinished 0.6.x runs finish without changing registration version fencing.
  Model-started events share physical history storage too; event payloads, ordering and cursors
  remain unchanged when read through the public APIs.

  Breaking snapshot change: new SQLite model operations have `historyEncoding: "linked-v1"`
  and `input.request.chatHistory` is an opaque `{ head, length }` reference, not a message array.
  Context operations likewise reference their input and prepared messages. Use
  `runtime.operationRequest(runId, key)` for a detached, fully reconstructed `CompletionRequest`.
  Existing embedded operations remain readable in both forms.

  Add `runtime.status(runId)` and `run.status()` for bounded status polling,
  `runtime.run(runId)` for an operation-free run record, and
  `runtime.snapshot(runId, { operations: false })` (also on run handles) for a record plus cursor.
  Listings read bounded summaries. Task snapshots omit operations by default; pass
  `{ operations: true }` to inspect task effects. Custom stores must implement
  `DurableTransaction.getRunSummary`; `getOperation` returns expanded histories while
  `operations` returns stored envelopes. Backups include the shared log, and older engines
  reject upgraded schema-8 databases. Client/server peer ranges accept durable 0.7.

## 0.6.0

### Minor Changes

- 27f8bc3: Allow durable goals to select an agent per submission, with an optional definition-level
  default. Capture the effective agent in the goal checkpoint and expose it to assessment code.
  Validate registration before accepting submissions through both goal and task APIs.

  Preserve legacy goal inputs and assessment journals across recovery. Missing registrations
  between sessions now require attention and can be retried after re-registering the agent.
  Extend the client and server peer ranges to accept the compatible durable 0.6 minor release.

  Authorize HTTP task submissions against each effective registered agent before creating work,
  including definition defaults and persisted goal bindings. Reject bindings changed during
  authorization. HTTP task submission requires durable 0.6 or newer and fails closed on older
  runtimes; existing run routes keep their compatibility.

## 0.5.0

### Minor Changes

- 676050a: Add durable goals that continue across bounded agent sessions with persisted handoffs,
  application-verified completion, cumulative model-turn budgets, admission token/deadline limits,
  stall detection, and explicit signal-based resumption. Preserve typed turn exhaustion and partial
  messages, and expose capped owned-agent spawning and direct child run inspection.

  SQLite journals upgrade to schema 7; older engines reject upgraded databases.
  Allow the new durable minor line in client/server peer dependencies.
  Document goal orchestration in the bundled durable skill.

## 0.4.0

### Minor Changes

- 0f2a6a6: Add opt-in conversation compaction on durable agent registrations. Summarize completed history
  while retaining recent complete turns and preserving canonical messages. Persist summary
  checkpoints, projected input, usage, and progress atomically for recovery, with bounded summary
  attempts using the model retry policy.

  SQLite schemas 1–5 upgrade to schema 6 when acquired. Use matching durable runtime and protocol
  consumers; older engines reject the upgraded database. Compaction runs between session runs and inside active tool loops; graph tasks remain excluded.

  Allow the durable 0.4 minor line in client and server peer compatibility ranges.

- 4867aef: Compact model-facing context during active tool loops and approval continuations. Preserve complete
  parallel tool exchanges, the active user request, and canonical history. Add
  `retention.recentToolTurns` (default one; zero allows summarizing the latest completed tool output).
  Normal and streaming runs include summary usage and emit compaction progress.

  Durable executions atomically checkpoint each model-call projection and its usage/events, including
  skipped decisions. Recovery reuses committed projections and tools; uncommitted summaries use the
  persisted retry budget. Existing submissions retain their original request sequence. SQLite schemas
  1–5 upgrade to schema 6; upgrade core and durable together for execution protocol version 3.

### Patch Changes

- 699c865: Fix `backupSqlite`/`restoreSqlite` on Windows: `fsync` was called on a read-only handle, which Windows rejects with `EPERM`. The handle now opens with write access on Windows (POSIX keeps the read-only handle so directory syncs still work). Also make the crash-signal assertion in the backup hardening test platform-aware, since Windows force-terminates the process instead of delivering `SIGKILL`.

## 0.3.0

### Minor Changes

- 9320061: Accept core structured user messages as durable prompts, enabling image and document inputs in runs, graph tasks, and owned agents. Validate multimodal content, preserve it across history and recovery, and compare request identities by canonical JSON. Existing string prompts remain supported. Allow the durable 0.3 release line in the client and server peer ranges.

## 0.2.1

### Patch Changes

- bf847ed: Add validated runtime agent registration and safe removal of idle registrations. Hosts can admit new immutable configurations without closing unrelated executions, and unload archived configurations while retaining their journal history. Existing agent IDs cannot be overwritten; unfinished runs and settling attempts prevent removal.

## 0.2.0

### Minor Changes

- ee52a9f: Add opt-in durable agent streaming with persisted generation deltas, unique model-attempt identities, and validated streamed response checkpoints. Preserve completed model/tool results across retries and restarts, and support reconnecting through the existing event cursor APIs. Upgrade SQLite records to schema 4 and the core execution protocol to version 2.

  Exclude observer failures from automatic model retries, commit streamed responses before local completion callbacks, and preserve primary stream errors when iterator cleanup also fails.

## 0.1.1

### Patch Changes

- a1c7b45: Add experimental SQLite-backed durable agent execution with deduplicated submissions,
  model/tool checkpoints, restart recovery, persisted approvals, and reconnectable progress
  events. Interrupted tools require reconciliation unless explicitly declared safe to repeat
  or backed by external idempotency. Add core execution boundaries and stable tool operation
  IDs while preserving direct agent execution behavior.

  External documentation should introduce the durable execution package and explain its
  single-owner scope, supported agent features, recovery policies, and progress-event API.

- a1c7b45: Fail closed on durable storage errors across agent and custom-task execution. Add readiness,
  aggregate metrics, configurable admission/payload/operation limits, and offline SQLite backup
  and restoration to new files. Durable now requires Node.js 22.16 or newer and custom stores
  must implement capacity-count and metrics methods.

  Expose registered custom-task submission, snapshots, ownership graphs, signals, effect
  reconciliation, retry, cancellation, and reconnectable events through the server and browser
  client. Map owned agent authorization to its parent session and include root task identity
  in task event envelopes. The durable package remains experimental.

- a1c7b45: Add schema-validated, versioned custom tasks with persisted checkpoints, dynamic child ownership,
  all-settled and fail-fast joins, owned Anvia agent runs, and inspectable task trees. Add durable
  named signals and timers, conservative external-effect journaling and reconciliation, fair phase
  scheduling, and checkpoint migrations. Extend the store contract and upgrade SQLite to schema 3.
  Custom-task APIs are currently in-process; the package remains experimental.
- a1c7b45: Add paginated durable run discovery, opt-in persisted session queues, bounded concurrency,
  and opt-in model retries with persisted attempt budgets and backoff deadlines. Capture queued
  session history only when execution starts and preserve conservative tool recovery policies.

  Add authorized Fetch-compatible durable HTTP routes and a browser-safe client with validated
  snapshots and cursor-based SSE reconnection. Add native SSE event IDs and producer cancellation
  callbacks to server stream helpers. Preserve node:sqlite imports in the durable package build.

  Document the scheduling and HTTP contracts. External documentation should include the new subpath exports,
  queue/retry statuses, authorization boundary, and reconnect flow.

- a1c7b45: Add persisted static task graphs with validated dependencies, parallel ready tasks, successful
  prerequisite gating, and committed dependency outputs. Expose atomic topology/state snapshots,
  explicit waiting reasons, correlated task events, graph discovery, and cancellation.

  Add graph HTTP/client methods and authorize child-run access against the owning graph session.
  Upgrade SQLite schema 1 to 2 on acquisition so older engines cannot bypass dependency scheduling.
  Document automatic readiness/recovery versus explicit approvals and reconciliation, with
  SIGKILL recovery and authorization test coverage.
