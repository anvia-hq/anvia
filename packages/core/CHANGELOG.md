# @anvia/core

## 1.30.0

### Minor Changes

- afebec1: Add `searchIndex()` to the Qdrant client and its tenant handles. `qdrant.searchIndex({ name, embeddingModel })` gives you vector and keyword search in one call, and the first `ingest()` creates the collection. Pass `keywords: false` for vector search only.

  For more control, `createBm25Model()` from `@anvia/core/embeddings` is a built-in keyword model for hybrid search. Pass it as `sparse` to a Qdrant store and as `models.sparse` to `createVectorIndex()`. A collection or store that is not set up for the model throws an error instead of returning poorly ranked results. Stores that use `mode: "hybrid"` work as before.

  `createVectorIndex()` accepts `autoEnsure: true` to prepare the store before the first `ingest()`. Qdrant searches now explain when a collection is missing or does not fit the store.

- afebec1: Embedding models report their usual vector size as `defaultDimensions`, so you no longer need to look it up when creating a search index. `resolveEmbeddingDimensions()` from `@anvia/core/embeddings` returns the size to use. Requests and embedding checks still use only the `dimensions` you set.
- afebec1: Search indexes now reconcile documents by stable ID, reuse embeddings and extracted facts,
  and remove obsolete chunk records. Add composable chunkers, typed source mapping, scoped
  sync, structured chunk edits, dry runs, bounded batches and optional local snapshots.
  High-level auto-provisioned indexes split long text recursively by default. Pass
  `chunking: false` to keep one passage per document.
- afebec1: Add `recallAtK()` and `reciprocalRank()` to `@anvia/core/evals`, which score search results against the document ids you expect. They need no model, and work with `compareEvalTargets()` to compare search settings such as vector-only and hybrid.
- afebec1: Add `searchIndex()` to the Chroma, LanceDB, Milvus, pgvector, Pinecone, Redis, and Weaviate clients. `client.searchIndex({ name, embeddingModel })` finds documents by meaning, reads the vector size from the model, and sets up the database on the first `ingest()`. These adapters have no keyword search, so `keywords: true` throws. `@anvia/core/vector-store` exports `createDenseSearchIndex()` for other adapters.

  Fixes:

  - Weaviate search works against a real server. Every search used to fail with `no such prop with name '*'`.
  - Weaviate uses field tokenization for exact record IDs. Reindex legacy word-tokenized collections before writing.
  - Weaviate collection names that start with a lowercase letter work.
  - Milvus returns metadata as the keys you stored, not wrapped in `$meta`.
  - Milvus failures, including rejected inserts, now throw instead of being ignored.
  - Graph ingestion given a hybrid vector store now fails before writing the graph.

- 2afbfdc: Keep to-do lists and notes separate for each session. `todo()` and `scratchpad()` kept one list for the whole agent, so users of the same agent could read each other's data. They now keep one for each session, or for each run without a session. To share one list across runs as before, pass a store object as `store`. To separate users in a custom store, pass a function that returns the store for a tool call.

  Tools now receive the run's session as `context.session`, and `context.originRunId`, which stays the same when a run resumes after an approval or question.

## 1.29.1

### Patch Changes

- 3d9644f: Fix esbuild bundles of `@anvia/core` and packages that depend on it failing when the optional `@valibot/to-json-schema` peer dependency is not installed.

## 1.29.0

### Minor Changes

- 56cd12d: Link Agent runs to their Pipeline trace in more cases. Pipeline stage callbacks now receive `trace`, so a `.step()` can pass it to `agent.generate({ trace })`. When `primaryTrace` is omitted and only one observer is configured, Agent stages link through that observer.

## 1.28.0

### Minor Changes

- 130b483: Upgrade Anvia's generative UI stack with A2UI-inspired capabilities while preserving end-to-end TypeScript/Zod type safety:

  - **@anvia/core**: Add `formatModelOutput` (model-vs-UI payload split), `context.emitData` / `emitUISurface` for live tool surface streaming, RFC 6901 JSON Pointer data bindings (`$path`, `$refToolCallId`), declarative field validation (`evaluateFieldChecks`), streaming partial-JSON extraction (`parsePartialComposedUITree`), expanded `compose_ui` primitives (`metric`, `badge`, `divider`, `tabs`, `list`, `button`, `input`, `select`, `checkbox`) with default worked examples and `requiresResponse` support, mutable UI surfaces (`anvia.ui.surface`), client catalog negotiation (`createUICatalogMetadata`, `filterToolsForUICatalog`), and a bidirectional A2UI v1.0 adapter.
  - **@anvia/client**: Auto-forward agent `data` events through `agentToClientStream`, and add UI surface state reduction (`extractUISurfacesFromMessages`, `extractLiveUISurfaces`, `applyClientStreamEventToSurfaces`), `extractToolOutputsFromMessages`, and catalog metadata helpers.
  - **@anvia/react**: Add `ToolUIErrorBoundary`, overridable `layouts` in `ComposedUITree` / `createComposedUIRenderer`, progressive partial-JSON streaming, interactive form controls with declarative validation, `useToolUIResponse`, chat-wired `useComposedUIRenderer` / `useChatUISurfaces` / `useGenerativeUI` hooks, `HumanInputPrimitive.Responses`, `useUISurfaces`, `UISurfaceRenderer`, and `A2UISurfaceRenderer`.
  - **@anvia/cli**: Add `generative-ui` registry item (`anvia ui add generative-ui`) scaffolding editable Tailwind/shadcn `generativeUILayouts` and `<GenerativeUISurfaces />`.
  - **@anvia/extensions**: Preserve `formatModelOutput` across tool wrappers and add `compose: true` option to the `ui()` toolkit.
  - **@anvia/studio**: Render `compose_ui` tool calls in Playground with Studio layout overrides and support interactive JSON submission for `tool-response` team interactions.

## 1.27.1

### Patch Changes

- d9de736: Update upstream runtime dependencies within their current major versions:

  - Provider SDKs: `@anthropic-ai/sdk` 1.19, `@anthropic-ai/vertex-sdk` 1.2, and `openai` 7.72 for `@anvia/openai`, `@anvia/azure`, and `@anvia/grok`.
  - `@modelcontextprotocol/client` 2.5 and `undici` 8.14 for `@anvia/mcp`; `redis` 6.4, `@lancedb/lancedb` 0.42, `weaviate-client` 3.15.4, and `@zilliz/milvus2-sdk-node` 3.0.11 for the vector adapters.
  - `@anvia/lens` moves the OTLP exporters to `0.302.x` and `@opentelemetry/resources`, `sdk-logs`, and `sdk-trace` to 3.1.2.
  - `@anvia/react` and `@anvia/studio` pick up patch releases of Radix, Tiptap, `marked`, `tailwind-merge`, `@fontsource-variable/*`, and TanStack Router.
  - Raise the `@prisma/client` and `drizzle-orm` peer floors to `>=7.10.1` and `>=0.45.4`.

  `@anvia/langfuse` is intentionally unchanged: `@langfuse/otel@6.x` still requires the OpenTelemetry 2.x line, which caps `@opentelemetry/api` below 1.10.0, while the 3.x line requires 1.10.0 or newer.

## 1.27.0

### Minor Changes

- fe24613: Add experimental generative UI base primitives: `defineUITool` and `createUITool` under `@anvia/core/ui`, plus `createToolUIRenderer` and `composeToolUIRenderers` in `@anvia/react`.
- 1b4e05e: Add Level 2 composed generative UI: `defineComposeUITool`, `createComposeUITool`, and `validateComposedUITree` in `@anvia/core/ui`, plus layout primitives (`UIStack`, `UIGrid`, `UICard`, `UIText`), `ComposedUITree`, and `createComposedUIRenderer` in `@anvia/react`.
- ffdad88: Add Phase 2 interactive UI tool support (`tool-response` interaction kind, `requiresResponse` on `createUITool`, runtime `parseOutput` validation, and `useHumanInput().responses`).

## 1.26.0

### Minor Changes

- 2ab9225: Expose `Pipeline.inputSchema` (kept through every derived stage) and let Studio render typed input fields for a pipeline from its JSON Schema instead of a raw JSON box. Pipeline run `stage_started` and `stage_completed` events now carry the stage `input` and `output`, and Studio persists a record per stage for each pipeline run.

  Studio's run streams now report the underlying error name and message to the Studio UI instead of a generic failure message, so provider and tool errors are visible while debugging.

### Patch Changes

- f6d1f84: Accept streams whose terminal response splits text into several parts. `text_delta` events may now carry an `id`; deltas with different ids become separate text parts, and a single streamed text part may match consecutive terminal text parts. Previously a model that sent two messages in one turn failed with "Completion provider returned an invalid stream event."

## 1.25.3

### Patch Changes

- 910e5be: Race tool execution against `abortSignal` and propagate aborts instead of converting them to tool errors, and populate `toolCallId` on `agent_tool_event` payloads from `toolCall.toolCallId`.

## 1.25.2

### Patch Changes

- ecfff5d: Fix runtime and gateway compatibility across `@anvia/core`, `@anvia/durable`, `@anvia/neo4j`, and `@anvia/jev`:

  - Add `"default"` export conditions to `@anvia/core`, `@anvia/durable`, `@anvia/neo4j`, and `@anvia/jev` so `require(esm)` and CJS loaders such as `drizzle-kit` can resolve package entrypoints.
  - Cast `$3` via `$3::text::jsonb` in `SqlDurableStore.claim()` so strict Postgres drivers (such as `bun-sql` with Drizzle) handle `agentIds` filters consistently with other `jsonb` queries.
  - Accept Neo4j 2026's `NODE_PROPERTY_UNIQUENESS` constraint type alongside `UNIQUENESS` during managed graph constraint validation in `@anvia/neo4j`.
  - Add `decisionEndpoint`, `compression`, and `fetch` options to `JevClientOptions` in `@anvia/jev` for custom gateways such as OpenRouter.

## 1.25.1

### Patch Changes

- 27cb7ae: Add `sandboxToolkit` and `desktopToolkit` (`Toolkit` factories with full `ToolkitOptions` support and Studio discovery metadata), add `pull?: "never" | "if-missing" | "always"` to `DockerSandboxClient.createSandbox`, make `studioSandbox(...)` support local `DockerSandbox`/`SandboxRuntime` handles in addition to `RemoteSandboxHub`, preserve Studio sandbox metadata through `@anvia/core`'s `createToolkit`, and add automatic sandbox discovery plus opt-in shutdown disposal in `@anvia/studio`.

## 1.25.0

### Minor Changes

- 60f6709: Add `Toolkit` support (`createToolkit`, `isToolkit`) to `Agent.tools` and `createToolIndex`, add array composition support to `Agent.lifecycle`, and introduce the `@anvia/extensions` package with standard toolkits (`web-search`, `web-fetch`, `fs`, `http`, `todo`), `withToolCache`, guardrails, middlewares, and lifecycle hooks.

### Patch Changes

- 5035786: Add optional `forcedToolChoice` capability to `CompletionModelCapabilities`, fall back to `toolChoice: "auto"` in `extract()` (and LLM eval judges) when `forcedToolChoice === false`, and mark Claude 5.5 / Fable 5.1+ / Mythos 5.1+ Anthropic models with `forcedToolChoice: false`.

## 1.24.1

### Patch Changes

- a37f7d2: Fix eval judge temperature defaults, Anthropic temperature capability handling, extractor error diagnostics and 4xx retry behavior, and TypeScript 7 tuple mapping for `defineEvalSuite`:

  - Omit `temperature` by default in `runJudge()` (and add opt-in `temperature` to LLM judge metrics) so models that reject `temperature` work out of the box.
  - Add optional `temperature` capability validation to `CompletionModelCapabilities` and declare `temperature: false` on `AnthropicCompletionModel`, omitting `temperature` from Anthropic Messages request serialization.
  - Include the underlying cause message in `ExtractionError` and `EvalOutcome.fromError()`, skip retrying non-retryable 4xx HTTP errors in `extract()`, and classify provider API errors as `kind: "provider"`.
  - Keep `EvalCasesForMetrics` and `DefinedEvalSuite` tuple mapping homomorphic under both TypeScript 5.9 and TypeScript 7.

## 1.24.0

### Minor Changes

- 752b501: Add `skills` tracking to context breakdown and surface `contextBreakdown` end-to-end across Agent outcomes/streams, `@anvia/client`, `@anvia/react`, and `@anvia/studio`.

  - `@anvia/core/context`: add the `skills` segment (combining skill catalog instructions, skill tool definitions, and loaded skill tool results) via `skillInstructions` and `skillToolNames`, export `CONTEXT_SEGMENT_IDS` and `isContextBreakdown`, auto-detect skills in `Agent`, and expose scaled `contextBreakdown` on `AgentOutcome`, streaming `turn_end` events, and assistant generation metadata.
  - `@anvia/client`: forward and validate `contextBreakdown` on `message_end`, `turn_end`, `run_end`, and `UIMessage.generation` (including hydration via `messagesToUIMessages`).
  - `@anvia/react`: expose `contextBreakdown` on `useChat` and pass optional `breakdown` through `ContextMeterPrimitive`'s render prop.
  - `@anvia/studio`: add the `Skills` label and theme color to `ContextBreakdown`.

## 1.23.0

### Minor Changes

- ae40e82: Improve developer experience across RAG, vector stores, embeddings, and knowledge graph packages with progressive defaults while retaining full low-level control:

  - **Core RAG (`@anvia/core`)**: default recursive chunking (`strategy`, `maxSize`, `separators`), zero-boilerplate `embedDocuments` overloads for strings and `{ text }` documents, plain-object metadata filter shorthand (`{ key: value }` / `{ key: { gt, in, ... } }`), default `topK = 5`, reranking hook (`rerank` + `candidateTopK`), hybrid and chunk-granularity support in `ingestVectorDocuments`, `VectorStore.delete()` + `matchedText`, `ContextSource` for custom dynamic agent context, clean `TextDocument` formatting in `VectorContext`, and the high-level `createVectorIndex()` facade.
  - **Local embeddings (`@anvia/transformers`)**: default `loadTransformersEmbeddingModel()` to `DEFAULT_TRANSFORMERS_EMBEDDING_MODEL`.
  - **Vector adapters (`@anvia/pgvector`, `@anvia/qdrant`, `@anvia/pinecone`, `@anvia/chroma`, `@anvia/lancedb`, `@anvia/milvus`, `@anvia/redis`, `@anvia/weaviate`)**: add `delete({ documentIds })` and `[Symbol.asyncDispose]()` across all adapters.
  - **Knowledge graphs (`@anvia/graph`, `@anvia/neo4j`, `@anvia/memgraph`)**: compile-time validation for node `identity` and relationship `from`/`to`, auto-strictening of plain `z.object()` schemas, optional `relationships` and relationship `properties`, `onInvalidFact: "warn"` and `onProgress` callbacks, default ingestion conflict/orphan policies, bounded default retrieval options (supporting empty `relationships: []`), `formatGraphContext()`, `createGraphContext()`, `createKnowledgeGraph()`, derived managed graph resource defaults + default `ensure()` timeout in Neo4j/Memgraph, `"dotProduct"` similarity parity in Memgraph, unified `defineGraphSchema`/`extractGraphFacts` exports in Neo4j, and fix Memgraph retrieval when `model.dimensions` is omitted.

## 1.22.0

### Minor Changes

- 3ce5069: Improve `@anvia/core/evals` developer experience and propagate new eval metadata across observability adapters:

  - **Core (`@anvia/core`)**:
    - Fix core runner traps: attach `caseResult` and `partialResults` to `EvalFailFastError`, populate per-case `usage` and `cost` before `case-complete` progress events, and accept 3-argument `EvalTargetContext` targets in `defineEvalSuite`.
    - Add `passed`, per-metric `metricSummaries`, case `tags` filtering, multi-trial execution (`trials` / `pass@k` / `minPassRate`), and target caching (`createMemoryEvalCache`, `createFileEvalCache`, `cachedEvalTarget`).
    - Pass `trial`, `trialCount`, and `cached` to `EvalReportArgs`, and `passed` / `metricSummaries` to `EvalRunEndArgs`.
    - Simplify `agentEvalTarget(agent)` for string-prompt agents and add concise metric shorthands (`contains`, `notContains`, `containsAll`, `containsAny`, `matches`, `doesNotMatch`, `maxLength`, `requiredFields`), `caseSensitive`/`trim` options, `notBlank`, `schemaMatch`, `predicate`, and agent trajectory/budget metrics (`toolCalled`, `toolNotCalled`, `toolCallOrder`, `maxTurns`, `maxTokens`, `maxDurationMs`).
    - Improve LLM judge ergonomics with `createJudgeMetrics`, `includeReason: "on-fail"`, `llmJudge` auto-comment extraction and `BOOLEAN` projection, and model identity metadata for cost calculation.
    - Upgrade `runEvalCli` and `formatEvalResult` with `parseEvalCliArgs` / `argv` flag support, live stderr progress, per-metric summary output, `--failed-only`, optional ANSI colors, `assertEvalPassed`, baseline comparison (`compareEvalResults`, `compareEvalTargets`, `saveEvalResult`, `loadEvalResult`), and JSON/JSONL dataset loading (`loadEvalCases`).
  - **OTEL & Lens (`@anvia/otel`, `@anvia/lens`)**:
    - Forward `case.tags`, `metric.model` (`provider`/`modelId`), `trial`, `trialCount`, `cached`, and `anvia.eval.run.passed` from `createOtelEvalReporter` (inherited by `LensClient.evalReporter`).
    - Parse optional `tags` on `LensDatasetItem` and align `LensDatasetItem.metadata` with `JsonObject` so `dataset.items` passes directly into `runEvalSuite`.
  - **Langfuse (`@anvia/langfuse`)**:
    - Forward `caseTags`, `metricModel`, `trial`, `trialCount`, and `cached` into Langfuse score metadata.
    - Fix `runLangfuseEvalExperiment` to post only filtered/executed suite cases, resolve traces via `resolveEvalTraceRef` / `suite.trace`, preserve typed `Metrics`, and align `LangfuseDatasetItem.metadata` with `JsonObject`.

- 6f99473: Extract shared internal provider utilities into `@anvia/core/internal/provider`, decompose monolithic provider completion/decision modules into request, response, stream, and model-listing modules, align provider package structure and single-source-of-truth model controls, and guard against non-object responses in embedding, image generation, and transcription adapters.

## 1.21.1

### Patch Changes

- a8f607a: Align agent observability and replay behavior across `generate()` and `stream()` runs, guard aborted team members from re-entering the waiting state during cancellation, lazily load Node built-ins in local skills, and decompose oversized core runtime and eval modules.

## 1.21.0

### Minor Changes

- 3488f61: Add a context breakdown: `@anvia/core/context` splits an assembled request into the buckets that spend input tokens (instructions, messages, tool results, documents, tool definitions, MCP tools, provider tools, output schema) with `estimateContextBreakdown`, and `scaleContextBreakdown` rescales the split so its segments add up to the provider's reported input tokens. Agent runs pass the estimate through `AgentGenerationStartArgs.context` and the scaled split through `AgentGenerationEndArgs.context`. Studio records it per generation and shows a **Context** panel in the trace inspector plus a compact split in the playground's response metrics.

## 1.20.0

### Minor Changes

- e0f5c42: `AgentGenerationStartArgs` gains optional `toolMatches`: the tools each index returned for the turn's text, with the score that ranked them. Observers see which candidates were considered, not only the definitions that made it into the request.
- fd6354e: Add `searchTool()`: one tool that searches its own domain, returned as a `ToolIndex` so it registers through `Agent.tools` unchanged.

  A flat tool index ranks a generic tool like `search_runbooks` by its own name and description, so a query about a deployment checklist never reaches it. `searchTool` embeds the _entries_ instead and returns their text and detail, so the model finds the runbook and reads the steps. Without a `model` it matches terms case-insensitively over the same text, which covers a few dozen entries with no embedding provider.

  The tool answers a call from the search the agent just ran for that turn; `format` renders the hits, and a miss returns "No matching entries." rather than an empty prompt.

- 1813ccc: Add `examples` to `createTool()`. Each example is an input, validated against the tool's `inputSchema` when the tool is created, and an optional note; they render into the tool definition's description as `name({"arg":1}) note` lines.

  This matters most for retrieved tools: a tool index hands the model a schema for a tool it has never seen, and a worked call for the common case is what keeps the call shape right. Examples render on static definitions too, which costs prompt tokens on every turn, so keep the list short.

- 0dd59aa: Add `embeddingText: "compact"` to `createToolIndex()` and `embedTools()`. The compact mode embeds a tool's name, description, parameter names and `describe()` text instead of the stringified JSON schema, so a query shares more words with the tool and the identical schema scaffolding no longer dilutes the vector. It only reads `properties` keys and their `description`, so an output schema rendered into the same slot cannot make a tool retrievable by its result fields.

  The full-definition text stays the default: switching it silently would re-rank every existing `ToolIndex`, and `content` still overrides both modes.

- 7773bf1: `ToolIndex` can describe itself: `createToolIndex()` sets optional `embeddingModel` and `embeddedDocuments` (each tool's id and the text that was embedded), and the agent's registered snapshot keeps them.

  This closes a durable hole. The tool-index fingerprint hashed the search settings and tool definitions but not the embedding model or the embedded text, so changing the model, the `content` callback, or `embeddingText` under one registration version replayed a stale recorded selection silently. The docs told users to bump the version by hand instead.

- 176e590: Add the `tool_selection` stream event: the tools a turn offered, plus every tool each tool index returned with its score and the index it came from.

  Selection used to be invisible once the request was built, so "why wasn't my tool offered" could only be guessed at. The event fires only when the turn's text actually hit an index. A replayed durable turn reports the recorded selection with no matches, because it does not search again.

  **Widens the `AgentStreamEvent` union**, which breaks a consumer that handles every variant exhaustively (`switch` with a `never` default, or a `Record<AgentStreamEvent["type"], ...>`). `@anvia/client` maps it through its existing custom-event fallback.

### Patch Changes

- ccd3ce7: Keep redacted objects from adopting a `__proto__` payload as their prototype, so a redacted copy always has an ordinary object prototype.
- 85377c9: Default a run's trace `sessionId` and `userId` to its memory `session`, so multi-turn conversations group into one session in Lens, Langfuse and OpenTelemetry. An explicit `trace.sessionId` or `trace.userId` still wins.

## 1.19.2

### Patch Changes

- ee43c17: Add Postgres, Drizzle and Prisma storage: `@anvia/durable/postgres` (`PostgresDurableStore` over a `pg` pool), `@anvia/durable/drizzle` and `@anvia/durable/prisma`, with user-owned schemas and the `anvia-durable-drizzle` / `anvia-durable-prisma` generators. `pg`, `drizzle-orm` and `@prisma/client` are optional peer dependencies. On Postgres one runtime owns the database through a lease row with a heartbeat; every transaction locks the owner row, so a stalled owner cannot commit after a takeover.

  **Breaking:** the store interfaces are now async. `DurableStore`, `DurableTransaction` and `TaskTransaction` return promises, and `store.transaction(callback)` takes an async callback, serializes concurrent transactions and rejects nested ones. `DurableTransaction` replaces synchronous blob access with `tx.blobs(fn)`, and `putBlob`/`getBlob` are async. `TaskContext.spawn`, `spawnAgent`, `children`, `agentRun` and `signalValue` now return promises, and the `DurableRuntime` methods that read or write the store are async too: `run`, `status`, `snapshot`, `events`, `operationRequest`, `runScope`, `taskSubmissionScope`, `graphSnapshot`, `graphEvents`, `cancelGraph`, `steer`, `respond`, `resolveTool`, `resolveMemoryWrite`, `retry`, `cancel`, `metrics` and `unregisterAgent`. `SqliteDurableStore` keeps its behaviour and schema, but its methods (`acquire`, `close`, `transaction`, listings) are async. Custom stores and task definitions must await these calls.

  Event streams now read the run status before its events, so a final event committed just before completion is never skipped.

  `@anvia/core` and `@anvia/server`: the internal execution hooks `replayed` and `drainSteering` may return promises, and the durable HTTP handlers await the now-async `runScope` and `taskSubmissionScope`.

## 1.19.1

### Patch Changes

- b92ca64: Redact PEM private key blocks and context-labelled AWS secret access keys in the default redactor. `pemPrivateKey`, `pemPrivateKeyTruncated` and `awsSecretAccessKey` join the credential patterns, so `createRedactor()` scrubs private keys that previously passed through untouched. A bare 40-character base64 run is still kept, because the AWS pattern requires the setting name in front of the value.
- 2654ab0: Add an internal `selectContext` step to the agent run execution seam so a durable runtime can record and replay vector context retrievals. The execution protocol version is now 5. Public API is unchanged.

## 1.19.0

### Minor Changes

- d6708db: Add `handler` to `createTool()` as the tool implementation. `execute` keeps working with the same signature but is deprecated and will be removed in the next major release. Pass exactly one of them: setting both, or neither, throws a `TypeError`.
- 14a3e9c: `toolConcurrency` is now applied per turn. An agent with a question tool or a tool that may require approval used to run every tool call in order. Now only a turn that calls such a tool runs in order, so it can still suspend and resume. Other turns of the same agent run their tool calls concurrently. Runs with an active internal hook stay ordered.

## 1.18.0

### Minor Changes

- 86bf97f: Add an optional versioned, idempotent memory store contract. `MemoryStore.loadVersioned()` returns the history with a version, and `append()` accepts `idempotencyKey` and `expectedVersion` and returns a `MemoryAppendResult` (`committed`, `duplicate` or `conflict`). Existing stores that return `void` from `append()` keep working. Adds `InMemoryMemoryStore`, a process-local reference implementation for tests and prototypes.

### Patch Changes

- 5c4535b: Reject a provider tool whose configuration is not JSON. Agent construction and completion requests now throw a `TypeError` that names the tool, instead of sending the malformed entry to the local tool list where it was silently dropped.
- 4482e82: Let an internal run option replace the memory store and session scope for one run. Durable uses it to record memory reads and writes. The option is internal; the public `Agent` API does not change.
- bea47fa: Add an internal execution hook that wraps each model call's tool selection, so a durable runtime can record and replay tool-index results. The public API is unchanged.

## 1.17.3

### Patch Changes

- 896a40c: Count inline image and file data as a bounded amount in `estimateMemoryTokens`, so one pasted screenshot no longer triggers premature compaction. `createSummaryMemoryCompactor` now sends no `temperature` unless one is set, so models that reject the parameter no longer fail compaction. Pass `temperature: 0` to keep the previous deterministic behavior. `MemoryCompactionError` now includes the provider's error message when the summary request fails.

## 1.17.2

### Patch Changes

- 46e6f4f: Update upstream runtime dependencies to their latest releases, including `@anthropic-ai/sdk` and `@anthropic-ai/vertex-sdk` 1.x, `@mistralai/mistralai` 3.x and `@langfuse/otel` and `@langfuse/tracing` 6.x. The `zod` peer range is now `^4.6.7`. `@anvia/jev` adapts to `@typesafe-ai/sdk` 0.7, which no longer accepts a `null` state.

## 1.17.1

### Patch Changes

- 978458e: Port the aven-harness settled-history and model-pricing fixes into source. Durable sessions now continue from started failed/cancelled runs and carry their settled progress (exhaustion tail or latest context checkpoint) into the next run's history instead of dropping it. OpenAI model listing now preserves advertised `pricing` metadata alongside `reasoning`.

  Preserve completed tool exchanges after failed approval continuations, using saved model requests
  when loop compaction is disabled. Omit unfinished tool exchanges from inherited history so a new
  submission never receives a pending tool call without its result.

- 42b37ee: In-memory vector store `inspect` now validates its cursor with a strict non-negative integer parser (`parseVectorInspectCursor`, also exported from `@anvia/core/vector-store`). Invalid cursors such as `"abc"`, `"-1"`, `"1.5"`, `"1e999"`, or values outside the safe-integer range now throw a `RangeError` instead of silently replaying the first page or returning an empty page.

## 1.17.0

### Minor Changes

- 068e15c: Expose advertised supported parameters and provider-specific reasoning metadata in model listings. Clarify the single-consumer AgentStream final-promise contract.

## 1.16.0

### Minor Changes

- cc993bd: Add a `metric` option (`"cosine" | "euclidean" | "dotProduct"`) to `InMemoryVectorStore`. Cosine remains the default. Euclidean scores are negated distances (nearest first, `minScore` acts as a negative distance threshold), matching the pgvector, Chroma, LanceDB, and Milvus adapters.
- 85d6cf4: Add richer vector metadata filters. `VectorFilter` now supports `ne`, `in`, `gte`, and `lte`, and `and`/`or` accept any non-empty list of child filters (existing two-element filters keep working). `vectorFilter` gains matching builders, and `and(...)`/`or(...)` are variadic. The in-memory store and LanceDB post-filtering evaluate the new operators, and the Chroma, Milvus, PgVector, Pinecone, Qdrant, Redis, and Weaviate adapters translate them to native operators, throwing a descriptive error for combinations a backend cannot express. The bundled `anvia-rag` skill documents the new operators.

### Patch Changes

- 3f1e8c1: Treat empty or whitespace-only tool-call argument strings as `{}` instead of failing with `malformed-tool-arguments`, so zero-argument tool calls from OpenAI-compatible backends (OpenRouter, Ollama, vLLM) and Mistral succeed. Malformed non-empty JSON arguments are still rejected.

## 1.15.0

### Minor Changes

- a2af885: Add Pipeline `.decide()` stages for typed decision questions and `.route()` stages that run only the branch selected by a choice decision. Graph branch nodes now carry `branchOf` (`"parallel"` or `"route"`). Studio logs decision stages, route stages, and route branches under a `decision` category.

## 1.14.1

### Patch Changes

- d65e000: Trace durable runs cleanly in Lens and other observers. Every execution of a durable run (model retries, crash recovery, explicit retries, and resumed interactions) now shares one trace ID derived from the run ID. The trace is grouped under the submitted session, including task-owned, goal, and graph agent runs, and carries `durableRunId`/`durableEpoch` (plus task or graph IDs) in its metadata. `submit()`, `submitTask()`, `submitGoal()`, and `submitRegisteredTask()` accept an optional `trace` (`name`, `userId`, `tags`, `metadata`, `version`, up to 16 KiB).

  Core's execution protocol gains an optional `replayed()` query. Model, tool, and context steps restored from a checkpoint no longer start observer spans or add to observer-reported usage, so a recovered run no longer shows phantom tool spans or duplicated token usage. `@anvia/otel` records `anvia.run.id` when a run starts, so failed or interrupted runs can still be correlated.

  `@anvia/server`'s `createDurableHandler()` gains a `trace(request, resource)` option to set trace context for authorized submissions. HTTP clients cannot set `trace` themselves, so `@anvia/client` submission types omit it. `@anvia/client` and `@anvia/server` accept `@anvia/durable` 0.11.

## 1.14.0

### Minor Changes

- d028d71: Report observer failures that the active error policy swallows instead of discarding them. Adds
  `onObserverError` to `AgentObservabilityOptions` so applications can route these reports into their
  own logger or silence them; the default writes one line per failure to `console.error`, and an error
  thrown by the handler is ignored so a faulty sink cannot fail the run. Handler promises are not
  awaited, and their rejections are caught to prevent unhandled rejections. Ignored failures are now
  reported for startup (`startRun`, `startGeneration`, `startTool`) and terminal phases alike, and each
  report carries the phase, observer name, and original error rather than a formatted array, so log
  aggregators receive a deterministic shape. `AgentObserverErrorHandler` and
  `AgentObserverFailureReport` are exported from `@anvia/core/observability`. Pipeline observer
  dispatch is unchanged.

## 1.13.0

### Minor Changes

- f03bcbf: Add durable queued steering through `run.steer()`, `runtime.steer()`, and the HTTP client/handler. Steering accepts user prompts or messages, persists receipts and application boundaries, and optionally deduplicates delivery by request ID. Replay preserves saved requests and completed effects; pending approval and recovery decisions remain explicit, and steering respects the original turn budget.

  Upgrade core and durable together for internal execution protocol 4. SQLite schemas 1–8 upgrade to schema 9; existing runs retain their original execution behavior, while newly submitted runs support steering. The HTTP packages require the matching durable release for steering protocol exports.

## 1.12.0

### Minor Changes

- a39be24: Allow `createQuestionTool()` without options, defaulting to `ask_user` and built-in instructions
  for asking necessary questions. Export `DEFAULT_QUESTION_TOOL_NAME` and
  `DEFAULT_QUESTION_TOOL_DESCRIPTION` from the tool and root entrypoints.

  Validate new tool inputs as 1–4 questions with unique IDs and optional 2–4 choices with unique
  values, with clear errors for blank fields. Stored interaction requests and continuations retain
  their existing parsing rules, and response validation continues to require one valid answer per
  question.

## 1.11.1

### Patch Changes

- c905486: Allow `createSummaryMemoryCompactor({ temperature: null })` to omit temperature from summary
  model requests, including durable mid-tool-loop compaction. Omitted or undefined temperature
  continues to default to 0; explicit finite numbers are forwarded unchanged.

## 1.11.0

### Minor Changes

- 4867aef: Compact model-facing context during active tool loops and approval continuations. Preserve complete
  parallel tool exchanges, the active user request, and canonical history. Add
  `retention.recentToolTurns` (default one; zero allows summarizing the latest completed tool output).
  Normal and streaming runs include summary usage and emit compaction progress.

  Durable executions atomically checkpoint each model-call projection and its usage/events, including
  skipped decisions. Recovery reuses committed projections and tools; uncommitted summaries use the
  persisted retry budget. Existing submissions retain their original request sequence. SQLite schemas
  1–5 upgrade to schema 6; upgrade core and durable together for execution protocol version 3.

### Patch Changes

- 4c74492: Omit `error.stack` from serialized observer errors by default so host filesystem paths stay out of
  shared logs, and add `includeErrorStack` to `LoggerObserverOptions` to opt stacks (including nested
  `Error.cause` chains) back in for local debugging. Extend core's default redaction patterns with
  well-known Google API key, GitHub token, AWS access key id, and Slack token credential shapes.

  Match Google keys ending in hyphens and redact provider credentials before overlapping PII patterns
  so card-like or IP-like segments cannot leave credential suffixes exposed.

## 1.10.0

### Minor Changes

- 603d652: Add OpenAI decision models through `OpenAIClient.decisionModel()`, with native choice, score,
  and predicate mappings and composed independent multi-label checks. Export decision model-ID
  and handle types plus `GPT_6_LUNA`. Upgrade the OpenAI SDK minimum to 7.30.0 for Decisions support.
  Validate response identities, distributions, rubric labels, and token usage while preserving
  provider confidence and raw responses. Encode structured state and criteria as text, disable SDK
  retries, and use Core retries, cancellation, and ordered batches. Reject requests above OpenAI's
  10 rubric levels or 200 questions, counted after multi-label expansion, before network work.

  Add the provider-neutral `DecisionRefusalError` with refused application question names and the
  raw provider response. Refusals fail a complete decision without changing successful answer types.
  Document mappings, limitations, and refusal handling in package guides; external documentation
  should add OpenAI to the decision-provider catalog and describe the new error export.

  Align the Azure and Grok adapters on OpenAI SDK 7.30.0 because they share SDK clients
  and delegate to the OpenAI adapter. This preserves SDK client-type compatibility across adapters.

## 1.9.0

### Minor Changes

- aa4fb85: Add provider-neutral typed decisions through `@anvia/core/decision`: choice, multiple labels,
  rubric scores, boolean probabilities, validated execution, and ordered batches with retries
  and cancellation. Export the same operations and contracts from the Core root.

  Add `@anvia/jev` using TypeSafe's official SDK, including mixed questions, multi-label composition,
  normalized usage, raw responses, model listing, and injected clients. Score responses validate
  returned legends against the sent rubric criteria before normalization. Package guides document
  standalone application use and adapter contracts; external documentation should add the decision
  API and Jev package to the public catalog.

## 1.8.0

### Minor Changes

- ee52a9f: Add opt-in durable agent streaming with persisted generation deltas, unique model-attempt identities, and validated streamed response checkpoints. Preserve completed model/tool results across retries and restarts, and support reconnecting through the existing event cursor APIs. Upgrade SQLite records to schema 4 and the core execution protocol to version 2.

  Exclude observer failures from automatic model retries, commit streamed responses before local completion callbacks, and preserve primary stream errors when iterator cleanup also fails.

## 1.7.1

### Patch Changes

- 5afc6e0: Fix Responses API stream finalization when empty or encrypted reasoning arrives only in the final response, including Azure Responses streams. Preserve encrypted reasoning for subsequent turns and allow final-only encryption to enrich matching streamed reasoning while continuing to reject conflicting text, reasoning, and tool calls.

## 1.7.0

### Minor Changes

- a1c7b45: Add experimental SQLite-backed durable agent execution with deduplicated submissions,
  model/tool checkpoints, restart recovery, persisted approvals, and reconnectable progress
  events. Interrupted tools require reconciliation unless explicitly declared safe to repeat
  or backed by external idempotency. Add core execution boundaries and stable tool operation
  IDs while preserving direct agent execution behavior.

  External documentation should introduce the durable execution package and explain its
  single-owner scope, supported agent features, recovery policies, and progress-event API.

## 1.6.1

### Patch Changes

- a32e40c: Refresh package READMEs with concise product overviews, current quickstarts, and links to detailed guides. Publish the updated documentation on npm.

## 1.6.0

### Minor Changes

- 329b71f: Add opt-in Anvia terminal-error serialization to `toReadableStream`. Preserve safe diagnostics and valid usage without exposing stack, cause, arbitrary details, or raw provider payloads. Keep generic JSONL serialization unchanged by default, and finish terminal or cancelled iterators once.

  Omit terminal usage when any token counter or usage detail is negative or non-finite.

### Patch Changes

- 2d11164: Forward evaluation case cancellation through agent generation, approval resumes, embeddings, and judge retries. Preserve original invocation abort reasons, including explicit null. Keep shared G-Eval preparation alive for independent waiters, cancel it when the last waiter leaves, and preserve successful setup deduplication and usage attribution.

  Preserve explicit null abort reasons through suite cancellation and retain shared preparation usage for the first valid scoring outcome when earlier scorers cancel or fail.

- e814af3: Cancel built-in skill scripts with their tool invocation. Wait for direct-child exit, escalate ignored termination signals, and clean up abort listeners and timers without changing normal output or timeout diagnostics. Closing an agent stream consumer now aborts the existing run signal before failure cleanup so active tools receive cancellation.
- 8d8a403: Preserve terminal metadata, including context usage and source or provider-tool updates, when a completion stream ends with an empty terminal choice. Accumulated content and message ID fallback remain available without replacing terminal metadata.
- 872b87f: Validate dense and sparse embedding counts for each provider batch before flattening or document regrouping. Reject malformed successful batches without retrying, and preserve accepted batch containers while concurrent siblings finish.
- fdb9ec3: Copy Standard Schema converter data before provider strict-object refinement. Cached and frozen schemas remain reusable, and aliased literal values remain unchanged. Reject cyclic or unsupported converter data with a TypeError before calling a model.

## 1.5.1

### Patch Changes

- b7fbbf4: Bound tool results in memory compaction prompts. `createSummaryMemoryCompactor`
  already capped inline file text (`MAX_FILE_TEXT_CHARS`), but tool results were serialized
  in full: a large text or JSON tool output was embedded verbatim into the compaction
  prompt, which could overflow the compaction model's context and inflate token cost.
  Tool output is now truncated with the same `[truncated N chars]` marker used for file
  text, so compaction prompts stay bounded.

## 1.5.0

### Minor Changes

- 7d0ab5a: Add deterministic `recentTurns` memory-compaction retention and retain deprecated `recentTokens`
  behavior as an explicit migration path. This changes omitted retention from a token budget of 25%
  of `afterTokens` to one complete user-led turn.

## 1.4.0

### Minor Changes

- 2845d6a: Share one PII redactor across the observability adapters.

  `@anvia/core/redaction` now owns the redaction implementation and its default patterns, and
  `@anvia/lens` and `@anvia/langfuse` re-export it through their existing `createLensRedactor` and
  `createPiiRedactor` APIs. A pattern or traversal fix only has to land once instead of twice.

  Behavior that comes with the shared implementation:

  - Card matches no longer consume a trailing separator, so `card 4111-1111-1111-1111 today` keeps its
    spacing.
  - Card matches require an issuer prefix and a valid Luhn checksum, and phone matches are skipped when
    they are part of a longer grouped digit run, so `1234 5678 9012 3456` survives untouched.
  - Numeric values are inspected only by patterns that opt in (`numeric: true`, the card pattern), and
    a matched number becomes the replacement text.
  - Values nested deeper than 16 levels become `<max-depth>` instead of being exported unredacted, and
    circular references become `<circular>`.
  - Every adapter gains the `bearer` pattern and the wider `sk-`/`pk-`/`api-`/`key-`/`token-` key
    prefixes. `@anvia/langfuse` replacement text stays `[REDACTED]` and `@anvia/lens` stays
    `<redacted>`.

## 1.3.2

### Patch Changes

- 8b65a6c: Clarify the default think tool description to encourage step-by-step task planning and reassessment as new information becomes available.

## 1.3.1

### Patch Changes

- 8a873c8: Update upstream runtime dependencies and align SDK, React, and schema dependencies across the workspace. Update the browser image and host Playwright pins together to 1.63.0. Schema peers now require Zod ^4.6.5 and, for core's optional Valibot adapter, @valibot/to-json-schema ^1.8.0.

## 1.3.0

### Minor Changes

- 07a7df9: Accept any Standard Schema as the `outputSchema` of `generateCompletion` and `streamCompletion`.
  Zod schemas keep their existing behavior; Valibot schemas now work end to end when the optional
  peer dependency `@valibot/to-json-schema` is installed. Other Standard Schema libraries are
  supported when they implement the Standard JSON Schema interface (`~standard.jsonSchema`); vendor
  conversion support is resolved by `~standard.vendor`. Schemas without conversion support fail
  before any model call with a descriptive error.

  Transformed schemas whose validation input and output differ (for example `string -> number`) are
  supported. Providers receive the schema's input representation — the raw response is what
  `~standard.validate` accepts — while the validated, possibly transformed value becomes the
  completion output. Generic and Valibot conversion always describe the input side; Zod conversion
  uses the output side only when it describes the same accepted values as the input side (keeping
  strict-object refinements such as `additionalProperties: false` for provider strict modes) and
  falls back to the input side otherwise, including transformed and piped schemas which previously
  failed conversion. Object schema nodes reached through schema positions (properties, items,
  combinators, definitions) without an explicit `additionalProperties` are completed with `false`
  in every provider payload so payloads remain eligible for provider strict modes such as OpenAI
  structured outputs; literal values under `const`, `enum`, `default`, and `examples` are preserved.

  Output validation now runs through the schema's `~standard.validate`, so schemas that validate
  asynchronously are rejected with a `CompletionStructuredOutputError` in the `schema` phase instead
  of being limited to Zod.

  Exports `StandardSchemaV1`, `StandardJSONSchemaV1`, and `isStandardSchema` from the root entrypoint.
  `streamCompletion` keeps its eager abort, streaming, input, and capability checks; only JSON Schema
  conversions that require loading a vendor converter are deferred to the first stream pull.

## 1.2.2

### Patch Changes

- c47d74e: Sanitize tool error messages returned to the LLM. Previously, `handleToolError` used `error.toString()` which on custom Error subclasses can include stack traces, file paths, and credentials. The function now extracts only the error name and message, preventing information leakage through LLM context.

## 1.2.1

### Patch Changes

- 13e7346: Preserve error diagnostics in `toReadableStream` error lines. Well-known fields
  such as `code` and `details` are now copied explicitly because runtime-specific
  Error subclasses (for example `bun:sqlite`'s `SqliteError` under JavaScriptCore)
  define them on the prototype, where `JSON.stringify` drops them. Thrown values
  that are not JSON-safe no longer serialize as `{}` and degrade to a
  `{ message }` payload instead.

## 1.2.0

### Minor Changes

- d748c6a: Add AgentTeam for coordinator-led collaboration between ordinary Agent definitions.
  Teams support dynamic instances, attributed parent-child messages, retained conversation
  follow-ups, application-owned approvals, streaming, steering, cancellation, and shared
  concurrency, instance, and turn limits.
  Require full Agent definitions at the type boundary and bound unread stream events with
  configurable overflow cancellation.
- c855a16: Add opt-in sibling communication and per-definition recursive spawning to AgentTeam.
  Share depth, concurrency, instance, and turn limits across the tree, route outcomes to
  immediate parents, and cascade cancellation and parent failure to descendants.
  Expose parent IDs and depth in member listings and summaries.
- e13fa7c: Register AgentTeam targets in Studio and expose attributed JSONL team runs, coordinator
  steering, cancellation, and application-only interaction responses scoped to each active run.
  Cancel disconnected runs and clean up pending interactions on completion or shutdown.
  Emit AgentTeam agent_queued events when instances are spawned, before they acquire a concurrency slot.

### Patch Changes

- e9fa1e8: Preserve source-module boundaries in the ESM build and import Zod's JSON Schema converter directly so bundlers can remove unrelated schema initialization from lightweight consumers such as `createTool`. Public exports, type declarations, and runtime behavior are unchanged.
- 3d14e41: Omit stack traces from `toReadableStream` error events. Error JSON lines emitted
  when the wrapped async iterable throws now carry only the error name and message,
  matching the safe serializers already used by `@anvia/server` and Studio run
  failure responses.

## 1.1.2

### Patch Changes

- f998fd6: Move `zod` from `dependencies` to `peerDependencies` (`^4.4.0`). These packages expose zod types in their public API, so declaring zod as a regular dependency forced consumers to install a second, incompatible copy whenever their own zod version differed. Typechecks against such projects failed with `TS2769` (`ZodSchema`/`def.checks` incompatibility between the two copies) and type instantiation could become slow enough to crash `tsc` on large codebases. With zod as a peer dependency, consumers compile and run against a single shared copy. Local development and tests now resolve zod through `devDependencies` (`^4.5.4`); zod 4.4.x is verified to satisfy the floor.

## 1.1.1

### Patch Changes

- f48bb95: Bump upstream runtime dependencies to their latest versions and align zod to 4.5.4 across all packages and workspaces.

## 1.0.10

### Patch Changes

- 2277090: Enforce exact `maxTurns` boundary in agent execution loop. The agent loop now stops after the configured turn limit rather than allowing extra completion attempts.

## 1.0.9

### Patch Changes

- 68953da: Add typed completion model controls with provider-neutral reasoning effort support, Agent defaults,
  per-run overrides, Studio selectors and persistence, and normalized observability attributes.

## 1.0.8

### Patch Changes

- 18344a2: Improve evaluation developer experience with structural exact matching, explicit target status,
  structured invalid errors, per-case timing/usage/cost diagnostics, typed case requirements and CI
  expectations, safe result formatting, progress events, timeouts, abort signals, independent target
  and metric concurrency, filtering, sharding, fail-fast execution, and rerun case selection.

## 1.0.7

### Patch Changes

- 9e5e068: Preserve canonical memory messages during compaction and store the latest summary as a separate
  model-context checkpoint. Memory loads and inspection now remain fully replayable, while compacted
  model requests receive the summary plus only the unsummarized tail.

## 1.0.6

### Patch Changes

- 32cffc0: Remove local PDF text extraction and the optional `pdfjs-dist` dependency from Core. PDF attachment
  contracts remain available for provider adapters, while applications retain ownership of document
  parsing before using Core text chunking.

## 1.0.5

### Patch Changes

- c7fb0f8: Declare and verify Bun 1.3.14 runtime compatibility for the built packages, public Core exports,
  Client and Server streaming, OpenAI SDK transport and media paths, and MCP HTTP/SSE and stdio
  transports. Make structured tool output branding stable across multiple Core module instances.

## 1.0.4

### Patch Changes

- 7973ddc: Add constructor-level named Pipeline observability with run and stage lifecycles, primary trace
  results, and automatic parent propagation into Agent stages. Add OpenTelemetry and Lens Pipeline
  observers that export nested spans for composed, parallel, Agent, extraction, and custom stages.

## 1.0.3

### Patch Changes

- 3113e9a: Add matching raw-text ingestion helpers for vector stores and managed knowledge graphs, including
  shared deterministic chunking and reusable graph/vector embeddings.

## 1.0.2

### Patch Changes

- c7c45a9: Report cancelled Agent runs explicitly and gracefully drain active Studio runs before observability
  providers shut down on SIGINT or SIGTERM.

## 1.0.1

## 1.0.0

### Major Changes

- 4564d2f: Prepare the synchronized Anvia 1.0 release train.

### Minor Changes

- 4ab25bb: Expose `new Agent(options)` with direct `generate()` and steerable `stream()` execution, add run IDs
  to agent responses and observer starts, remove the prompt-request API and request subpath, remove
  singular builder registrations, and remove agent event stores in favor of observability integrations.
  Unify direct model calls around input-first completion, image, speech, and transcription functions,
  share retry options across agents and model calls, internalize request builders, and rename the
  pipeline agent stage to `agent()`. Rename `createTool()` schema options from `input` and `output` to
  `inputSchema` and `outputSchema`. Remove `ToolSet`, `AgentBuilder.useToolSet()`, and dynamic/provider
  tool registration methods in favor of a single `tools` option that accepts executable tools,
  provider-native tools, and tool indexes. Move dynamic tool selection settings onto
  `createToolIndex()` and expose each agent's executable inventory through readonly `agent.tools`.
  Unify static documents and searchable context indexes under the `context` option, move retrieval
  settings onto `createContextIndex()`, and expose the declaration inventory through readonly
  `agent.context`. Replace controlling hooks on `new Agent()` with observational `lifecycle`
  callbacks, rename tool approval configuration to `requiresApproval`, and add resumable
  `approval_required` results and stream events through `agent.resume()`. Remove `AgentBuilder`, its
  legacy approval handlers, and the controlling hooks entrypoint; Studio keeps its question workflow
  through an internal runtime hook while bridging resumable approvals to its existing routes and events.
  Replace `PipelineBuilder` and its `build()` phase with an immutable, directly executable
  `new Pipeline({ id, inputSchema })` API while preserving typed fluent composition and graph
  inspection.
  Replace `ExtractorBuilder` with a focused `new Extractor({ model, outputSchema })` API that accepts
  text directly, uses call-level generation and retry options, and returns either parsed data or a
  detailed extraction result without exposing Agent, context, history, or builder configuration.
  Internalize the eval suite's metric factory type and consolidate direct completion and Agent request
  normalization behind one internal request factory, removing the final Core builder abstractions.

### Patch Changes

- 9ae0893: Add a framework-neutral, runtime-validated client stream protocol with explicit completion and Agent
  adapters, lossless Message/UIMessage conversion, automatic tool-call deltas, masked client errors,
  typed data events, HTTP and direct transports, and always-framed resumable streams. Remove Core's UI
  message surface and the ambiguous Server and React event-stream APIs. Require React hooks to use an
  endpoint or canonical transport, expose four-state request lifecycle status, and migrate Studio to
  the same explicit boundary. Preserve provider tool identity, final sources, reasoning, transformed
  data, application metadata, and resumable stream identity across that boundary.
- 07a1e6c: Move MCP clients, transports, tool discovery, result mapping, and URL safety into the dedicated
  `@anvia/mcp` package. Core keeps only the lightweight MCP registration contracts consumed by Agent;
  applications now import `McpClient` and `McpClientGroup` from `@anvia/mcp`.
- 0292ede: Move Agent interaction contracts and parsers to the browser-safe
  `@anvia/core/agent/interactions` subpath. Prevent Client and React bundles from loading the Agent
  runtime, MCP stdio, Node built-ins, or undici through Core's server barrels.
- 007b132: Apply LanceDB metadata filters through Core's provider-neutral matcher instead of generating SQL
  against the adapter's serialized metadata column. This fixes filtering with LanceDB 0.37, prevents
  filter keys or values from becoming SQL, and removes the unsupported `filterToLanceExpr` export.
- c0c6cb8: Install workspace dependencies in the OIDC publish job before packing the synchronized release train.
- a90416c: Classify malformed provider tool arguments as typed retryable output failures, validate all tool
  calls before execution, preserve failed-attempt usage without exposing raw arguments, and reject
  truncated, filtered, incomplete, ambiguous, or non-JSON tool-call responses across first-party
  providers. Reject blank tool arguments and non-JSON provider options instead of inventing or
  coercing values. Align `JsonObject` with runtime validation by excluding explicit `undefined`
  properties while accepting immutable JSON arrays. Apply the same strict provider-options boundary
  to completion, image, speech, and transcription calls. Require finite strict JSON for eval inputs
  and parsed results instead of coercing them. Keep streaming retries disabled after observable
  provider progress.
  Validate React composer entity data as finite strict JSON at trigger, submission, and message
  rendering boundaries.
  Require MCP tool arguments to be strict JSON objects; only an explicit `undefined` direct call
  omits the remote arguments field.
  Make client tool-part states exact: completed results retain their original input, impossible state
  combinations are rejected, and partial streamed arguments can never be replayed as model input.
- 1dfb4f3: Preserve normalized and provider-native completion finish reasons across first-party adapters,
  identify output-limit truncation before structured parsing, rebuild Agent repairs from the original
  request with omitted or bounded text-only output, and log safe per-attempt retry diagnostics through
  named observer events.
- 07a1e6c: Make `pdfjs-dist` an optional peer dependency so applications that do not use PDF text extraction
  avoid installing PDF.js and its native canvas dependency. Applications using `extractPdfText` must
  install `pdfjs-dist` directly.
- 8dc2dfb: Publish the synchronized Anvia package train through npm Trusted Publishing with GitHub OIDC and
  provenance instead of a long-lived npm access token.
- 6354116: Prepare the synchronized Anvia 1.0 package train for its first public release candidate.
- 475ae22: Replace process-local approval continuations and Studio-only questions with JSON-safe Agent
  interactions resumed through `generate()` or `stream()`. Add first-class question tools, explicit
  interaction response message parts, linked phase-local runs, suspension-aware nested composition,
  queued steering receipts, and eval responders. Upgrade the Client protocol to v3, unify React and
  Studio interaction handling, preserve suspensions through memory, traces, and resumable streams,
  and reject unresolved interaction parts at provider boundaries.
- c7f4bbc: Move durable memory selection onto the object-only Agent generate and stream boundaries, remove
  AgentSession and positional execution signatures, and distinguish stateful prompts from stateless
  transcripts. Replace implicit compaction summaries with explicit MemoryScope, store capability,
  typed compaction-message, result metadata, and stream-event contracts. Persist compaction messages
  atomically in every memory adapter and carry compaction events through Client, React, resumable
  server streams, and Studio logs without creating synthetic chat messages.
- 45882ab: Replace Agent status results with explicit `response`, `interaction`, and `blocked` outcomes. Add
  `Agent.resume()` and a stream handle exposing events, text deltas, final text and outcome promises,
  steering, and cancellation. Flatten terminal Agent stream outcomes instead of wrapping them in a
  `final` event, and migrate Studio, client adapters, and observability integrations to the new API.
- 9cb661c: Replace the stateful filesystem and PDF loader API with explicit in-memory `chunkText` strategies
  and abortable `extractPdfText` parsing under `@anvia/core/documents`. Applications now own file
  discovery, reads, source metadata, document mapping, and error policy.
- 1f6db5c: Replace MCP connection factories with lifecycle-owning `McpClient` and `McpClientGroup` classes,
  immutable Agent `mcpServers` registrations, typed tool provenance, fixed paginated discovery, and
  explicit transport and result boundaries. Studio now consumes Agent registrations directly.
- 5ec61e3: Allow applications to explicitly disable Streamable HTTP SSRF protection for trusted local or
  private-network MCP servers while retaining strict public-only validation by default. Replace the
  arbitrary `requestInit` escape hatch with strictly validated string `headers` scoped to the exact MCP
  endpoint while keeping protocol-owned request fields and OAuth traffic isolated.
- 5476f98: Redesign durable memory adapter construction, provisioning, validation, scope keys, and native
  connection ownership around explicit application lifecycle boundaries.
- 45882ab: Replace message-count memory compaction thresholds with token-aware trigger and retention budgets.
  Add a customizable token counter, token counts to compaction results and stream events, and
  `Agent.compactMemory()` for explicit manual compaction.
- 640dd3c: Redesign observability around named Agent observers, explicit primary trace provenance, and
  object-only eval targets and reporter error policies. Add owned, lazy, asynchronously disposable
  Langfuse and Lens clients; make OpenTelemetry and logger observers lifecycle-free registrations;
  and preserve observer identity through client streams and Studio traces.
  Eval trace resolution now preserves observer provenance, and reporters reject traces owned by a
  different backend unless explicitly mapped. Langfuse clients use isolated tracer providers, and
  strict observer startup/terminal dispatch cleans up partial starts without duplicate terminal calls.
- 593c725: Replace the stateful Extractor class with object-only tool-based extraction and detailed completion
  results. Redesign Pipeline stages and execution around stable stage IDs, explicit input mappers,
  named run results, settled batches, abort propagation, and hierarchical graph and event paths.
- a4bf9d2: Bind provider and local-model handles to explicit model IDs, make remote provider factories
  object-only, and introduce honest local loading and ownership boundaries.
- 3d2fd23: Replace message factories with strict JSON-safe structural messages, add canonical Core and UI
  parsers, move custom data validation to typed transports, and adopt the `anvia.client.v2` framed
  protocol. Make Client and Server calls object-only, make React transport-only with standalone
  completion state, and require canonical structural message requests in Studio.
- 927f81b: Replace model-bound vector indexes and positional embedding helpers with explicit vector clients,
  raw-vector stores, object-argument embedding helpers, retrieval composition, vector search tools,
  and agent vector contexts. Add lazy provider clients for all vector adapters, explicit resource
  lifecycle methods, replacement upserts, dense and hybrid retrieval, abort propagation, and opt-in
  retries. Normalize provider scores so larger values are consistently better, return `topK` logical
  documents even when documents have multiple chunks, and require explicit Redis metadata indexing
  for filtered search.
- 0292ede: Accept only complete outer JSON Markdown fences as a strict structured-output compatibility
  fallback, retry Agent parsing and schema failures within the configured total-attempt budget, and
  surface phase-aware errors without embedding rejected output. Preserve nested Error cause details
  in logger observer records with bounded traversal and redact parser/schema causes that may contain
  rejected structured output.
- 809d3b0: Finalize the 1.0 generation API around `generateCompletion`, `streamCompletion`, `generateImage`,
  `generateSpeech`, and `transcribe`, with one options object, `prompt` or `messages` completion
  input, schema-backed typed output, normalized result shapes, `providerOptions`, shared retries, and
  end-to-end cancellation. Move Agent retry defaults to Agent construction with explicit per-run
  inherit, disable, and replace behavior; make tool-call deltas automatic; nest stream terminal data
  under `final.result`; expose blocked and typed Agent results consistently through tools, pipelines,
  observers, React, and Studio; and rename audio-generation contracts to speech-generation.
- b363c93: Update upstream runtime dependencies and preserve compatibility with the latest Anthropic SDKs.

## 1.0.0-rc.11

### Patch Changes

- 995add8: Replace Agent status results with explicit `response`, `interaction`, and `blocked` outcomes. Add
  `Agent.resume()` and a stream handle exposing events, text deltas, final text and outcome promises,
  steering, and cancellation. Flatten terminal Agent stream outcomes instead of wrapping them in a
  `final` event, and migrate Studio, client adapters, and observability integrations to the new API.
- 9e6df68: Replace message-count memory compaction thresholds with token-aware trigger and retention budgets.
  Add a customizable token counter, token counts to compaction results and stream events, and
  `Agent.compactMemory()` for explicit manual compaction.

## 1.0.0-rc.10

### Patch Changes

- ef7ad39: Move MCP clients, transports, tool discovery, result mapping, and URL safety into the dedicated
  `@anvia/mcp` package. Core keeps only the lightweight MCP registration contracts consumed by Agent;
  applications now import `McpClient` and `McpClientGroup` from `@anvia/mcp`.
- 9b9fe04: Make `pdfjs-dist` an optional peer dependency so applications that do not use PDF text extraction
  avoid installing PDF.js and its native canvas dependency. Applications using `extractPdfText` must
  install `pdfjs-dist` directly.

## 1.0.0-rc.9

### Patch Changes

- c0c6cb8: Install workspace dependencies in the OIDC publish job before packing the synchronized release train.

## 1.0.0-rc.8

### Patch Changes

- 8dc2dfb: Publish the synchronized Anvia package train through npm Trusted Publishing with GitHub OIDC and
  provenance instead of a long-lived npm access token.

## 1.0.0-rc.7

### Patch Changes

- 6341fd8: Classify malformed provider tool arguments as typed retryable output failures, validate all tool
  calls before execution, preserve failed-attempt usage without exposing raw arguments, and reject
  truncated, filtered, incomplete, ambiguous, or non-JSON tool-call responses across first-party
  providers. Reject blank tool arguments and non-JSON provider options instead of inventing or
  coercing values. Align `JsonObject` with runtime validation by excluding explicit `undefined`
  properties while accepting immutable JSON arrays. Apply the same strict provider-options boundary
  to completion, image, speech, and transcription calls. Require finite strict JSON for eval inputs
  and parsed results instead of coercing them. Keep streaming retries disabled after observable
  provider progress.
  Validate React composer entity data as finite strict JSON at trigger, submission, and message
  rendering boundaries.
  Require MCP tool arguments to be strict JSON objects; only an explicit `undefined` direct call
  omits the remote arguments field.
  Make client tool-part states exact: completed results retain their original input, impossible state
  combinations are rejected, and partial streamed arguments can never be replayed as model input.

## 1.0.0-rc.6

### Patch Changes

- 706b321: Preserve normalized and provider-native completion finish reasons across first-party adapters,
  identify output-limit truncation before structured parsing, rebuild Agent repairs from the original
  request with omitted or bounded text-only output, and log safe per-attempt retry diagnostics through
  named observer events.

## 1.0.0-rc.5

### Patch Changes

- e96d038: Move Agent interaction contracts and parsers to the browser-safe
  `@anvia/core/agent/interactions` subpath. Prevent Client and React bundles from loading the Agent
  runtime, MCP stdio, Node built-ins, or undici through Core's server barrels.
- e96d038: Accept only complete outer JSON Markdown fences as a strict structured-output compatibility
  fallback, retry Agent parsing and schema failures within the configured total-attempt budget, and
  surface phase-aware errors without embedding rejected output. Preserve nested Error cause details
  in logger observer records with bounded traversal and redact parser/schema causes that may contain
  rejected structured output.

## 1.0.0-rc.4

### Patch Changes

- 007b132: Apply LanceDB metadata filters through Core's provider-neutral matcher instead of generating SQL
  against the adapter's serialized metadata column. This fixes filtering with LanceDB 0.37, prevents
  filter keys or values from becoming SQL, and removes the unsupported `filterToLanceExpr` export.

## 1.0.0-rc.3

### Patch Changes

- 475ae22: Replace process-local approval continuations and Studio-only questions with JSON-safe Agent
  interactions resumed through `generate()` or `stream()`. Add first-class question tools, explicit
  interaction response message parts, linked phase-local runs, suspension-aware nested composition,
  queued steering receipts, and eval responders. Upgrade the Client protocol to v3, unify React and
  Studio interaction handling, preserve suspensions through memory, traces, and resumable streams,
  and reject unresolved interaction parts at provider boundaries.
- 9cb661c: Replace the stateful filesystem and PDF loader API with explicit in-memory `chunkText` strategies
  and abortable `extractPdfText` parsing under `@anvia/core/documents`. Applications now own file
  discovery, reads, source metadata, document mapping, and error policy.
- 5ec61e3: Allow applications to explicitly disable Streamable HTTP SSRF protection for trusted local or
  private-network MCP servers while retaining strict public-only validation by default. Replace the
  arbitrary `requestInit` escape hatch with strictly validated string `headers` scoped to the exact MCP
  endpoint while keeping protocol-owned request fields and OAuth traffic isolated.

## 1.0.0-rc.2

### Patch Changes

- 9ae0893: Add a framework-neutral, runtime-validated client stream protocol with explicit completion and Agent
  adapters, lossless Message/UIMessage conversion, automatic tool-call deltas, masked client errors,
  typed data events, HTTP and direct transports, and always-framed resumable streams. Remove Core's UI
  message surface and the ambiguous Server and React event-stream APIs. Require React hooks to use an
  endpoint or canonical transport, expose four-state request lifecycle status, and migrate Studio to
  the same explicit boundary. Preserve provider tool identity, final sources, reasoning, transformed
  data, application metadata, and resumable stream identity across that boundary.
- c7f4bbc: Move durable memory selection onto the object-only Agent generate and stream boundaries, remove
  AgentSession and positional execution signatures, and distinguish stateful prompts from stateless
  transcripts. Replace implicit compaction summaries with explicit MemoryScope, store capability,
  typed compaction-message, result metadata, and stream-event contracts. Persist compaction messages
  atomically in every memory adapter and carry compaction events through Client, React, resumable
  server streams, and Studio logs without creating synthetic chat messages.
- 1f6db5c: Replace MCP connection factories with lifecycle-owning `McpClient` and `McpClientGroup` classes,
  immutable Agent `mcpServers` registrations, typed tool provenance, fixed paginated discovery, and
  explicit transport and result boundaries. Studio now consumes Agent registrations directly.
- 5476f98: Redesign durable memory adapter construction, provisioning, validation, scope keys, and native
  connection ownership around explicit application lifecycle boundaries.
- 640dd3c: Redesign observability around named Agent observers, explicit primary trace provenance, and
  object-only eval targets and reporter error policies. Add owned, lazy, asynchronously disposable
  Langfuse and Lens clients; make OpenTelemetry and logger observers lifecycle-free registrations;
  and preserve observer identity through client streams and Studio traces.
  Eval trace resolution now preserves observer provenance, and reporters reject traces owned by a
  different backend unless explicitly mapped. Langfuse clients use isolated tracer providers, and
  strict observer startup/terminal dispatch cleans up partial starts without duplicate terminal calls.
- 593c725: Replace the stateful Extractor class with object-only tool-based extraction and detailed completion
  results. Redesign Pipeline stages and execution around stable stage IDs, explicit input mappers,
  named run results, settled batches, abort propagation, and hierarchical graph and event paths.
- a4bf9d2: Bind provider and local-model handles to explicit model IDs, make remote provider factories
  object-only, and introduce honest local loading and ownership boundaries.
- 3d2fd23: Replace message factories with strict JSON-safe structural messages, add canonical Core and UI
  parsers, move custom data validation to typed transports, and adopt the `anvia.client.v2` framed
  protocol. Make Client and Server calls object-only, make React transport-only with standalone
  completion state, and require canonical structural message requests in Studio.
- 927f81b: Replace model-bound vector indexes and positional embedding helpers with explicit vector clients,
  raw-vector stores, object-argument embedding helpers, retrieval composition, vector search tools,
  and agent vector contexts. Add lazy provider clients for all vector adapters, explicit resource
  lifecycle methods, replacement upserts, dense and hybrid retrieval, abort propagation, and opt-in
  retries. Normalize provider scores so larger values are consistently better, return `topK` logical
  documents even when documents have multiple chunks, and require explicit Redis metadata indexing
  for filtered search.
- 809d3b0: Finalize the 1.0 generation API around `generateCompletion`, `streamCompletion`, `generateImage`,
  `generateSpeech`, and `transcribe`, with one options object, `prompt` or `messages` completion
  input, schema-backed typed output, normalized result shapes, `providerOptions`, shared retries, and
  end-to-end cancellation. Move Agent retry defaults to Agent construction with explicit per-run
  inherit, disable, and replace behavior; make tool-call deltas automatic; nest stream terminal data
  under `final.result`; expose blocked and typed Agent results consistently through tools, pipelines,
  observers, React, and Studio; and rename audio-generation contracts to speech-generation.
- b363c93: Update upstream runtime dependencies and preserve compatibility with the latest Anthropic SDKs.

## 1.0.0-rc.1

### Patch Changes

- Prepare the synchronized Anvia 1.0 package train for its first public release candidate.

## 1.0.0-rc.0

### Major Changes

- 4564d2f: Prepare the synchronized Anvia 1.0 release train.

### Minor Changes

- 4ab25bb: Expose `new Agent(options)` with direct `generate()` and steerable `stream()` execution, add run IDs
  to agent responses and observer starts, remove the prompt-request API and request subpath, remove
  singular builder registrations, and remove agent event stores in favor of observability integrations.
  Unify direct model calls around input-first completion, image, speech, and transcription functions,
  share retry options across agents and model calls, internalize request builders, and rename the
  pipeline agent stage to `agent()`. Rename `createTool()` schema options from `input` and `output` to
  `inputSchema` and `outputSchema`. Remove `ToolSet`, `AgentBuilder.useToolSet()`, and dynamic/provider
  tool registration methods in favor of a single `tools` option that accepts executable tools,
  provider-native tools, and tool indexes. Move dynamic tool selection settings onto
  `createToolIndex()` and expose each agent's executable inventory through readonly `agent.tools`.
  Unify static documents and searchable context indexes under the `context` option, move retrieval
  settings onto `createContextIndex()`, and expose the declaration inventory through readonly
  `agent.context`. Replace controlling hooks on `new Agent()` with observational `lifecycle`
  callbacks, rename tool approval configuration to `requiresApproval`, and add resumable
  `approval_required` results and stream events through `agent.resume()`. Remove `AgentBuilder`, its
  legacy approval handlers, and the controlling hooks entrypoint; Studio keeps its question workflow
  through an internal runtime hook while bridging resumable approvals to its existing routes and events.
  Replace `PipelineBuilder` and its `build()` phase with an immutable, directly executable
  `new Pipeline({ id, inputSchema })` API while preserving typed fluent composition and graph
  inspection.
  Replace `ExtractorBuilder` with a focused `new Extractor({ model, outputSchema })` API that accepts
  text directly, uses call-level generation and retry options, and returns either parsed data or a
  detailed extraction result without exposing Agent, context, history, or builder configuration.
  Internalize the eval suite's metric factory type and consolidate direct completion and Agent request
  normalization behind one internal request factory, removing the final Core builder abstractions.

## 0.26.0

### Minor Changes

- 461a04d: Harden MCP HTTP and SSE connections against SSRF by validating and pinning DNS results for every
  outbound origin, including redirects and OAuth metadata endpoints. Custom transport fetch
  implementations are rejected so they cannot bypass these protections.

## 0.25.1

### Patch Changes

- 615b767: Publish the updated upstream runtime dependencies.

## 0.25.0

### Minor Changes

- 36f8324: Add first-party eval CLI result handling, deterministic and abstention metrics, explicit case and
  metric totals, score direction, usage and optional cost aggregation, and negative-control
  assertions. Add optional Lens environment configuration, bundled eval setup, and run-end flushing,
  and migrate observability and Studio consumers to the richer eval result contract. Improve eval
  type safety with readonly suite definitions, metric-aware case requirements, literal-name score
  maps, contravariant reporters, suite-bound custom metrics, and explicit prompt output selectors.

## 0.24.0

### Minor Changes

- e55a792: Add first-class evaluation run identity and lifecycle reporting so Anvia Lens can group completed
  suites, compare releases, and apply quality gates.

## 0.23.0

### Minor Changes

- 1285e70: Add provider-neutral answer relevancy, G-Eval, prompt alignment, JSON correctness,
  summarization, hallucination, faithfulness, turn relevancy, and knowledge retention metrics.
  Carry trace references through eval reporters, publish eval scores to Langfuse experiments,
  and emit OpenTelemetry `gen_ai.evaluation.result` events correlated with model traces.

## 0.22.0

### Minor Changes

- cf1dff7: Add model-aware context limits and provider-reported active context usage to completion responses,
  agent results, streams, persisted generation metadata, memory-backed agent sessions, React hooks,
  server UI streams, and a React context meter primitive.

## 0.21.0

### Minor Changes

- 1ff8304: Add first-class stream resume to the shared request and response APIs.

  `UIStreamRequest` now includes optional `resume: { streamId, after }`. `@anvia/server` adds a
  `createEventStream({ resume })` / `createUIStreamResponse({ resume })` overload so routes can
  continue in-flight streams without manually composing `resumeStreamEvents`.

## 0.20.0

### Minor Changes

- f7eef6c: Add sparse embedding contracts and Qdrant hybrid RRF search.

  Core gains `SparseVector` / `SparseEmbeddingModel`, plus `embedSparseTexts`, `embedSparseQuery`,
  and `embedHybridDocuments`. `@anvia/fastembed` wraps FastEmbed SPLADE++. `@anvia/qdrant` supports
  named dense+sparse collections and fused hybrid search via the same `index(...).search(...)` path.

## 0.19.0

### Minor Changes

- d570f84: **Breaking:** Remove deprecated middleware and hook aliases.

  Use `createMiddleware`, `AgentMiddleware`, `.middleware(...)` / `.middlewares(...)`, `.withMiddleware(...)` / `.withMiddlewares(...)`, `.withHook(...)`, and `onToolOutput` instead of `createToolMiddleware`, `ToolMiddleware`, `.toolMiddleware(...)` / `.toolMiddlewares(...)`, `.withToolMiddleware(...)` / `.withToolMiddlewares(...)`, `.requestHook(...)`, and `onResult`.

## 0.18.0

### Minor Changes

- eff30fb: Add opt-in, model-generated durable memory compaction with atomic conflict detection, official
  database-adapter support, aggregate usage accounting, and React hydration that hides synthetic
  summary messages by default.

## 0.17.0

### Minor Changes

- 693ce2a: Trace complete model inputs and nested agent generations in Langfuse with safe and full capture
  modes, consistent redaction, native prompt and time-to-first-token attributes, and reliable score
  queue flushing. Normalize provider token totals and expose mutually exclusive usage detail buckets
  for accurate cache- and reasoning-aware cost inference.

## 0.16.0

### Minor Changes

- 32634d6: Add provider-executed tool contracts to the unified tools API, normalize citations and provider
  tool events, and expose Grok live search, code interpreter, collections search, remote MCP, batch
  TTS/STT, Grok 4.5 defaults, and documented image ratio handling.

## 0.15.0

### Minor Changes

- ca24a5e: Emit public tool-call deltas by default for responsive application status, provide an explicit
  legacy opt-out, propagate the setting through streaming agent tools, and handle append-versus-replace
  argument snapshots consistently in React clients.

## 0.14.0

### Minor Changes

- d9ac48c: Expose cumulative authoritative usage on failed agent stream events, include provider-reported usage
  from failed OpenAI Responses requests, and retain failed child-agent usage in built-in observability
  and Studio traces. Agent error event producers must now provide `usage`; unavailable provider usage
  remains empty rather than estimated.

## 0.13.5

### Patch Changes

- 9e190bc: Persist provider, model, and per-generation token usage on generated assistant messages, and show
  those durable response metrics in Studio's Memory inspector.
- ede828b: Add optional read-only memory inspection, implement it across the database memory adapters, and let
  Studio discover persisted agent conversations before falling back to Studio session storage.

## 0.13.4

### Patch Changes

- d196025: Add prompt-scoped completion retries for transient non-streaming and pre-output streaming failures.

## 0.13.3

### Patch Changes

- 8b7fe0d: Reject malformed JSON tool arguments before execution or persistence while preserving valid scalar and blank inputs.

## 0.13.2

### Patch Changes

- b5f285a: Preserve streamed tool call names and provider call IDs when continuation chunks contain empty metadata placeholders.

## 0.13.1

### Patch Changes

- 433f642: Simplify internal optional-property construction while preserving the existing public API and runtime behavior.

## 0.13.0

### Minor Changes

- b52c479: Persist strict JSON message metadata across UI and core message conversions while keeping it out of provider requests and model-generation trace inputs.

## 0.12.8

### Patch Changes

- 26efea0: Match persisted tool results by unique call ID before reused provider IDs and store tool names on new results.

## 0.12.7

### Patch Changes

- b54fba5: Scope live UI tool result matching by turn when reducer events include turn metadata.

## 0.12.6

### Patch Changes

- 70ae42c: Preserve streamed and replayed tool result ordering across text/tool boundaries.

## 0.12.5

### Patch Changes

- 384c8f0: Preserve tool result names when rehydrating persisted UI messages from core messages.

## 0.12.4

### Patch Changes

- 327261f: Preserve streamed assistant content part order when reconstructing final streaming responses.

## 0.12.3

### Patch Changes

- 6cd352e: Fix agent option isolation, deterministic regex eval metrics, and MCP client version metadata.

## 0.12.2

### Patch Changes

- 7b398eb: Add composable React UI primitives for Anvia chat, completion, message parts, and human-input workflows.
  Merge raw agent tool-call results back into the originating tool part when provider and internal call ids differ.
  Add UI attachment contracts, chat suggestions, composer attachments, auto-resizing composer input, Markdown rendering, granular tool primitives, thread status helpers, expanded human-input controls, controlled composer state, custom composer submit handlers, optional empty collection mounting, and thinner headless defaults.

## 0.12.1

### Patch Changes

- 2735197: Remove experimental tool and tool-result guardrails. Guardrail policies now cover input and final output boundaries only; use tool approvals, hooks, middleware, and service-level validation for tool execution behavior.

## 0.12.0

### Minor Changes

- eed8b5f: Add experimental guardrail policies for input, tool calls, tool results, and final output.

## 0.11.3

### Patch Changes

- 32171dc: Add provider model-name types for autocomplete while preserving custom string model IDs.

## 0.11.2

### Patch Changes

- 730c23d: Clean up request internals by moving prompt runtime implementation details behind the internal source boundary while preserving the public request API.

## 0.11.1

### Patch Changes

- 9fc55c9: Update upstream runtime dependencies to their latest npm releases.

## 0.11.0

### Minor Changes

- 4068a2a: Send converted core messages from React hooks and keep completion helpers limited to core `Message` input.

## 0.10.0

### Minor Changes

- 9e4de00: Improve completion stream DX by allowing `createCompletionStream()` and `createCompletion()` to accept UI messages directly, and by letting React hooks consume raw completion or agent stream events without a separate UI stream adapter.

## 0.9.0

### Minor Changes

- ca25fca: Add the shared UI message stream protocol for React-facing completions and agents.

  `@anvia/core` now exposes `@anvia/core/ui` with UI message types, core/UI message conversion helpers, and adapters for completion and agent streams. `@anvia/server` adds `createUIStreamResponse`. `@anvia/react` now standardizes `useChat` and `useCompletion` around `UIMessage[]` state and the `{ messages, stream: true }` request shape.

## 0.8.0

### Minor Changes

- 3de3cce: Add an optional `update?` hook on `AgentGenerationObserver` so
  observability adapters can record streaming deltas as they arrive.

  The agent loop now awaits `observer.update?.({ turn, delta })` for
  every delta produced by the underlying completion stream. The new
  method is optional, so existing adapters keep working. A new
  `AgentGenerationUpdateArgs` type is exported alongside.

- 3de3cce: Add an optional `event?` hook on `AgentRunObserver` so
  observability adapters can record ad-hoc checkpoints (e.g.
  retrieval, validation) during a run.

  The new method accepts an `AgentRunEventArgs` value with a `name`,
  optional `attributes` map, optional `level`, and optional
  `timestamp`. The hook is optional, so existing adapters keep
  working without modification.

- 3de3cce: Add an optional `promptRef?: { name; version? }` field on
  `AgentRunStartArgs`. Observability adapters can use this to
  record the prompt name and version on the trace root and on
  each generation in the run.

  The new field is optional, so existing call sites keep
  compiling. The `AgentRunPromptRef` type is also exported
  alongside.

- 3de3cce: Extend the `EvalMetric` type with optional Langfuse-related
  annotations: `dataType`, `scoreConfigId`, `configId`, and
  `metadata`. All fields are optional, so existing metric definitions
  keep compiling unchanged.

  Add a `defineMetric()` identity helper that wraps a metric
  definition for clearer intent at call sites. Re-export it from
  `@anvia/core/evals`.

## 0.7.1

### Patch Changes

- 2559d04: Refresh upstream runtime dependencies and make pipeline construction schema-first.

## 0.7.0

### Minor Changes

- ef5e727: Add centralized tool approval handling with tool-level approval policies and `.approvals(...)` decision handlers.

  Add React `useChat` human-input state for tool approvals and `ask_question` prompts, including helpers for approving, rejecting, and answering pending human input.

## 0.6.3

### Patch Changes

- 369b6c4: Refactor internal code quality: consolidate duplicate utilities, eliminate conditional spread patterns, and improve file organization.

## 0.6.2

### Patch Changes

- 4806f3e: Add `PromptRequest.steer()` for enqueueing user messages at safe model-turn boundaries during active prompt runs.

## 0.6.1

### Patch Changes

- 2d039f6: Add ergonomic tool result message helpers and export `ToolContent` from the root entrypoint.

## 0.6.0

### Minor Changes

- e54aece: Add direct completion helpers for non-streaming, streaming, and parsed structured output flows.

  `createCompletion` now always returns a final completion result, `createCompletionStream` exposes raw normalized model stream events, and `createParsedCompletion` returns schema-validated data from direct completions.

## 0.5.0

### Minor Changes

- 4ab66c9: Broaden agent runtime hooks and add general middleware for completion requests, completion responses, tool inputs, and tool outputs while keeping existing tool middleware APIs as deprecated aliases.

## 0.4.2

### Patch Changes

- 4c1620d: Harden MCP connection cleanup and vector dimension validation, and organize loader internals without changing public loader APIs.

## 0.4.1

### Patch Changes

- 95712d8: Refactor core internals for improved maintainability while preserving public API and behavior.

## 0.4.0

### Minor Changes

- e84d775: Clean up the `@anvia/core` public import surface by keeping common app-authoring APIs on the root export, moving advanced APIs to focused subpaths, and exposing runtime agent internals through `@anvia/core/internal/agent` for Anvia integration packages.

## 0.3.1

### Patch Changes

- b12932d: Update upstream dependencies for PDF loading, globbing, Langfuse tracing, and pgvector support.

  The PDF loader now destroys the `pdfjs-dist` loading task after reading pages, matching the v6 cleanup API.

## 0.3.0

### Minor Changes

- 09c70f5: Add first-class multimodal tool result support.

  Tools can now return `ToolResultContent[]` directly, or use `ToolOutput.content(...)`, and agent execution will pass structured text/image tool results to model turns instead of JSON-stringifying them. Tool middleware, hooks, observers, stream events, and Studio transcript surfaces keep the existing display string while exposing optional structured result content.

  OpenAI Responses and Anthropic now serialize multimodal tool result images as provider-visible image blocks. Text-only provider fallbacks render image results as media-type placeholders instead of raw base64.

  Update provider and tracing wrapper dependencies to the latest checked upstream releases.

## 0.2.4

### Patch Changes

- a0a5def: Preserve accumulated streamed tool arguments when a provider final response contains an empty tool input.
