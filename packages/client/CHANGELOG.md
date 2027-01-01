# @anvia/client

## 1.12.2

### Patch Changes

- 3d9644f: Allow `require()` of every entrypoint, so CommonJS code such as an Electron main process can load the packages on Node.js 22.12 or newer.

## 1.12.1

### Patch Changes

- f841a82: Report aborted direct client streams with an error status instead of successful completion.

## 1.12.0

### Minor Changes

- 130b483: Upgrade Anvia's generative UI stack with A2UI-inspired capabilities while preserving end-to-end TypeScript/Zod type safety:

  - **@anvia/core**: Add `formatModelOutput` (model-vs-UI payload split), `context.emitData` / `emitUISurface` for live tool surface streaming, RFC 6901 JSON Pointer data bindings (`$path`, `$refToolCallId`), declarative field validation (`evaluateFieldChecks`), streaming partial-JSON extraction (`parsePartialComposedUITree`), expanded `compose_ui` primitives (`metric`, `badge`, `divider`, `tabs`, `list`, `button`, `input`, `select`, `checkbox`) with default worked examples and `requiresResponse` support, mutable UI surfaces (`anvia.ui.surface`), client catalog negotiation (`createUICatalogMetadata`, `filterToolsForUICatalog`), and a bidirectional A2UI v1.0 adapter.
  - **@anvia/client**: Auto-forward agent `data` events through `agentToClientStream`, and add UI surface state reduction (`extractUISurfacesFromMessages`, `extractLiveUISurfaces`, `applyClientStreamEventToSurfaces`), `extractToolOutputsFromMessages`, and catalog metadata helpers.
  - **@anvia/react**: Add `ToolUIErrorBoundary`, overridable `layouts` in `ComposedUITree` / `createComposedUIRenderer`, progressive partial-JSON streaming, interactive form controls with declarative validation, `useToolUIResponse`, chat-wired `useComposedUIRenderer` / `useChatUISurfaces` / `useGenerativeUI` hooks, `HumanInputPrimitive.Responses`, `useUISurfaces`, `UISurfaceRenderer`, and `A2UISurfaceRenderer`.
  - **@anvia/cli**: Add `generative-ui` registry item (`anvia ui add generative-ui`) scaffolding editable Tailwind/shadcn `generativeUILayouts` and `<GenerativeUISurfaces />`.
  - **@anvia/extensions**: Preserve `formatModelOutput` across tool wrappers and add `compose: true` option to the `ui()` toolkit.
  - **@anvia/studio**: Render `compose_ui` tool calls in Playground with Studio layout overrides and support interactive JSON submission for `tool-response` team interactions.

## 1.11.0

### Minor Changes

- ffdad88: Add Phase 2 interactive UI tool support (`tool-response` interaction kind, `requiresResponse` on `createUITool`, runtime `parseOutput` validation, and `useHumanInput().responses`).

## 1.10.1

### Patch Changes

- 4a18c2e: Open a new UI text part when a `text_delta` carries a different id, and keep terminal responses with several text parts as separate parts instead of joining them.

## 1.10.0

### Minor Changes

- 752b501: Add `skills` tracking to context breakdown and surface `contextBreakdown` end-to-end across Agent outcomes/streams, `@anvia/client`, `@anvia/react`, and `@anvia/studio`.

  - `@anvia/core/context`: add the `skills` segment (combining skill catalog instructions, skill tool definitions, and loaded skill tool results) via `skillInstructions` and `skillToolNames`, export `CONTEXT_SEGMENT_IDS` and `isContextBreakdown`, auto-detect skills in `Agent`, and expose scaled `contextBreakdown` on `AgentOutcome`, streaming `turn_end` events, and assistant generation metadata.
  - `@anvia/client`: forward and validate `contextBreakdown` on `message_end`, `turn_end`, `run_end`, and `UIMessage.generation` (including hydration via `messagesToUIMessages`).
  - `@anvia/react`: expose `contextBreakdown` on `useChat` and pass optional `breakdown` through `ContextMeterPrimitive`'s render prop.
  - `@anvia/studio`: add the `Skills` label and theme color to `ContextBreakdown`.

## 1.9.1

### Patch Changes

- d8a6cca: Widen the optional `@anvia/durable` peer dependency range to `>=0.8.0 <2.0.0` to support `@anvia/durable@1.x`.

## 1.9.0

### Minor Changes

- 866cf83: `createDurableChatTransport`'s controller gains `status` (the run's last known durable status), `subscribe(listener)`, and `steer(input)`. `DurableChatClient` accepts an optional `steer`. A resumed run reads its current status once from the snapshot.

## 1.8.1

### Patch Changes

- 9c5bf31: Declare the optional `@anvia/durable` peer as `>=0.8.0 <1.0.0` instead of a list of caret ranges, so each durable minor release no longer needs a peer-range edit.
- 14a3e9c: Accept `@anvia/durable` 0.15 as an optional peer, so the durable minor release does not force a major bump of these packages.

## 1.8.0

### Minor Changes

- bf0a3bc: Add `POST /durable/runs/:id/resolve-memory-write` to `createDurableHandler`, with body `{ operationKey, resolution: "applied" | "discarded" }`, and `DurableClient.resolveMemoryWrite()` plus `controller.resolveMemoryWrite()` on the durable chat transport. They settle a recorded memory write that blocked a run. The route returns 404 when the registered `@anvia/durable` predates `resolveMemoryWrite`, 409 when no matching blocked write exists, and uses the same authorization callback as the other mutations under the action `"resolve-memory-write"`.

### Patch Changes

- 2190826: Surface the `message` of a durable error response when it has no `error` field.

  - `DurableClient` already copied Anvia's `error` text and `Retry-After` into `DurableHttpError`. A
    rejection from a gateway or proxy that sends its text as `message` lost that text; it now keeps it.
  - When both fields are present, `error` still wins.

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

## 1.7.0

### Minor Changes

- 7337a42: Add `@anvia/client/durable-chat`, a `ClientTransport` adapter that lets `useChat` from
  `@anvia/react` and the `@anvia/react-ui` chat primitives talk to `@anvia/durable`.

  - `createDurableChatTransport({ client, agentId, sessionId, requestId?, enqueue? })` submits the
    last user message, maps durable journal events to `anvia.client.v3` frames, routes interaction
    responses to the active run, and uses the durable run id and sequence for resume.
  - The transport exposes `controller` with `activeRunId`, `reattach`, `cancel`, `retry`, and
    `resolveTool`. Aborting the stream detaches only and never cancels the run.
  - A busy session (HTTP 409) surfaces as `DurableBusyError` with the run to reattach to.
  - The pure event mapping is exported from the same entry point for reuse by a future server bridge.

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

## 1.6.0

### Minor Changes

- 068e15c: Reset unfinished generation attempts before emitting retry content, retaining message identity and completed turns. Add the validated message_reset event; upgrade server and frontend Client packages together.

## 1.5.0

### Minor Changes

- 5a8f712: Harden the JSONL and SSE stream readers: malformed JSON frames are now skipped and reported through an optional `onParseError` callback (or thrown with `strict: true`) instead of aborting the stream, SSE parsing follows the spec for `event`, `id`, `retry`, multi-line `data`, and comments, and CRLF, LF, and bare CR line endings are handled across chunk boundaries. Adds `readSseFrames` and `EventStreamParseError`, and `onParseError` on fetch and HTTP client transports. Durable client streams stay strict.

## 1.4.4

### Patch Changes

- 4015eca: Group durable work under an application-chosen observability session. Durable `trace` options accept `sessionId`, which observers such as Lens use to group traces, for example every turn, goal round, subagent, retry, and resumed attempt of one chat. Task-owned runs, including goal rounds and spawned subagents, use the root task's value. It only affects observers: execution sessions, histories, and ownership stay separate, each run keeps its own trace, and `metadata.durableSessionId` records the execution session when the two differ. Without it, the submitted session is used as before. Application `trace.metadata` keys named after runtime-owned durable keys (`durableRunId`, `durableEpoch`, `durableSessionId`, `durableTaskId`, `durableRootTaskId`, `durableGraphId`) are now always dropped, so they cannot pose as runtime identifiers on runs where the runtime does not set them. `createDurableHandler()`'s `trace(request, resource)` hook can return it. `@anvia/client` and `@anvia/server` accept `@anvia/durable` 0.12.

## 1.4.3

### Patch Changes

- d65e000: Trace durable runs cleanly in Lens and other observers. Every execution of a durable run (model retries, crash recovery, explicit retries, and resumed interactions) now shares one trace ID derived from the run ID. The trace is grouped under the submitted session, including task-owned, goal, and graph agent runs, and carries `durableRunId`/`durableEpoch` (plus task or graph IDs) in its metadata. `submit()`, `submitTask()`, `submitGoal()`, and `submitRegisteredTask()` accept an optional `trace` (`name`, `userId`, `tags`, `metadata`, `version`, up to 16 KiB).

  Core's execution protocol gains an optional `replayed()` query. Model, tool, and context steps restored from a checkpoint no longer start observer spans or add to observer-reported usage, so a recovered run no longer shows phantom tool spans or duplicated token usage. `@anvia/otel` records `anvia.run.id` when a run starts, so failed or interrupted runs can still be correlated.

  `@anvia/server`'s `createDurableHandler()` gains a `trace(request, resource)` option to set trace context for authorized submissions. HTTP clients cannot set `trace` themselves, so `@anvia/client` submission types omit it. `@anvia/client` and `@anvia/server` accept `@anvia/durable` 0.11.

## 1.4.2

### Patch Changes

- c2d1454: Add continuing goal rounds. `defineGoal({ rounds: "continue" })` keeps one conversation across a goal's sessions: each session after the first continues the previous session's conversation, including a turn-limited session's partial work, with a short continuation prompt. Assessors receive `session.roundMessages` with only the round's own messages, so an application can let the agent declare completion itself. Owned agent children accept `continueFrom` to continue a finished sibling's conversation. The default `rounds: "fresh"` is unchanged. `@anvia/client` and `@anvia/server` accept `@anvia/durable` 0.10.

## 1.4.1

### Patch Changes

- c4254d4: Add running-goal controls. Goals now read indexed `pause:N`, `edit:N`, and `message:N` signals before admitting each session: a pause stops after the current session with pause reason `requested`, an edit replaces the objective or acceptance criteria for later sessions and assessments, and a message reaches exactly one later session. `goalControlSignal(task, family)` returns the next unused signal name. Goals persisted by earlier versions continue unchanged. Assessments may also return `context`, which reaches the next session inside `previous`, so later sessions can build on the previous answer and changed files. `@anvia/client` and `@anvia/server` accept `@anvia/durable` 0.8 and 0.9.

## 1.4.0

### Minor Changes

- f03bcbf: Add durable queued steering through `run.steer()`, `runtime.steer()`, and the HTTP client/handler. Steering accepts user prompts or messages, persists receipts and application boundaries, and optionally deduplicates delivery by request ID. Replay preserves saved requests and completed effects; pending approval and recovery decisions remain explicit, and steering respects the original turn budget.

  Upgrade core and durable together for internal execution protocol 4. SQLite schemas 1–8 upgrade to schema 9; existing runs retain their original execution behavior, while newly submitted runs support steering. The HTTP packages require the matching durable release for steering protocol exports.

## 1.3.6

### Patch Changes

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

## 1.3.5

### Patch Changes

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

## 1.3.4

### Patch Changes

- 676050a: Add durable goals that continue across bounded agent sessions with persisted handoffs,
  application-verified completion, cumulative model-turn budgets, admission token/deadline limits,
  stall detection, and explicit signal-based resumption. Preserve typed turn exhaustion and partial
  messages, and expose capped owned-agent spawning and direct child run inspection.

  SQLite journals upgrade to schema 7; older engines reject upgraded databases.
  Allow the new durable minor line in client/server peer dependencies.
  Document goal orchestration in the bundled durable skill.

## 1.3.3

### Patch Changes

- 0f2a6a6: Add opt-in conversation compaction on durable agent registrations. Summarize completed history
  while retaining recent complete turns and preserving canonical messages. Persist summary
  checkpoints, projected input, usage, and progress atomically for recovery, with bounded summary
  attempts using the model retry policy.

  SQLite schemas 1–5 upgrade to schema 6 when acquired. Use matching durable runtime and protocol
  consumers; older engines reject the upgraded database. Compaction runs between session runs and inside active tool loops; graph tasks remain excluded.

  Allow the durable 0.4 minor line in client and server peer compatibility ranges.

## 1.3.2

### Patch Changes

- 9320061: Accept core structured user messages as durable prompts, enabling image and document inputs in runs, graph tasks, and owned agents. Validate multimodal content, preserve it across history and recovery, and compare request identities by canonical JSON. Existing string prompts remain supported. Allow the durable 0.3 release line in the client and server peer ranges.

## 1.3.1

### Patch Changes

- ee52a9f: Declare compatibility with both durable 0.1 and 0.2 through an optional peer range. Keep client and server on their existing major versions when durable receives a minor release.

## 1.3.0

### Minor Changes

- a1c7b45: Fail closed on durable storage errors across agent and custom-task execution. Add readiness,
  aggregate metrics, configurable admission/payload/operation limits, and offline SQLite backup
  and restoration to new files. Durable now requires Node.js 22.16 or newer and custom stores
  must implement capacity-count and metrics methods.

  Expose registered custom-task submission, snapshots, ownership graphs, signals, effect
  reconciliation, retry, cancellation, and reconnectable events through the server and browser
  client. Map owned agent authorization to its parent session and include root task identity
  in task event envelopes. The durable package remains experimental.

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

## 1.2.1

### Patch Changes

- a32e40c: Refresh package READMEs with concise product overviews, current quickstarts, and links to detailed guides. Publish the updated documentation on npm.

## 1.2.0

### Minor Changes

- 13e7346: Export the `isJsonValue` JSON-safety guard from the package entrypoint so server
  and application stream serializers can validate payloads with the same rules the
  client protocol uses.

## 1.1.3

### Patch Changes

- 0d9bce0: Declare compatible workspace peer ranges so additive internal dependency releases do not force major releases of dependents.

## 1.1.2

### Patch Changes

- Updated dependencies [f998fd6]
  - @anvia/core@1.1.2

## 1.1.1

### Patch Changes

- Updated dependencies [f48bb95]
  - @anvia/core@1.1.1

## 1.0.11

### Patch Changes

- Updated dependencies [2277090]
  - @anvia/core@1.0.10

## 1.0.10

### Patch Changes

- c8bea68: Hydrate persisted assistant usage, context usage, and sources into replayed UI messages while keeping
  per-generation usage separate from aggregate run usage. Keep latest-context state aligned when a
  new response omits context information. Expose the latest aggregate run usage as
  `useChat().runUsage` and completion usage as `useCompletion().usage`.

## 1.0.9

### Patch Changes

- Updated dependencies [68953da]
  - @anvia/core@1.0.9

## 1.0.8

### Patch Changes

- Updated dependencies [18344a2]
  - @anvia/core@1.0.8

## 1.0.7

### Patch Changes

- Updated dependencies [9e5e068]
  - @anvia/core@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [32cffc0]
  - @anvia/core@1.0.6

## 1.0.5

### Patch Changes

- c7fb0f8: Declare and verify Bun 1.3.14 runtime compatibility for the built packages, public Core exports,
  Client and Server streaming, OpenAI SDK transport and media paths, and MCP HTTP/SSE and stdio
  transports. Make structured tool output branding stable across multiple Core module instances.
- Updated dependencies [c7fb0f8]
  - @anvia/core@1.0.5

## 1.0.4

### Patch Changes

- Updated dependencies [7973ddc]
  - @anvia/core@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [3113e9a]
  - @anvia/core@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [c7c45a9]
  - @anvia/core@1.0.2

## 1.0.1

### Patch Changes

- @anvia/core@1.0.1

## 1.0.0

### Patch Changes

- 9ae0893: Add a framework-neutral, runtime-validated client stream protocol with explicit completion and Agent
  adapters, lossless Message/UIMessage conversion, automatic tool-call deltas, masked client errors,
  typed data events, HTTP and direct transports, and always-framed resumable streams. Remove Core's UI
  message surface and the ambiguous Server and React event-stream APIs. Require React hooks to use an
  endpoint or canonical transport, expose four-state request lifecycle status, and migrate Studio to
  the same explicit boundary. Preserve provider tool identity, final sources, reasoning, transformed
  data, application metadata, and resumable stream identity across that boundary.
- 0292ede: Move Agent interaction contracts and parsers to the browser-safe
  `@anvia/core/agent/interactions` subpath. Prevent Client and React bundles from loading the Agent
  runtime, MCP stdio, Node built-ins, or undici through Core's server barrels.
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
- a4bf9d2: Bind provider and local-model handles to explicit model IDs, make remote provider factories
  object-only, and introduce honest local loading and ownership boundaries.
- 3d2fd23: Replace message factories with strict JSON-safe structural messages, add canonical Core and UI
  parsers, move custom data validation to typed transports, and adopt the `anvia.client.v2` framed
  protocol. Make Client and Server calls object-only, make React transport-only with standalone
  completion state, and require canonical structural message requests in Studio.
- Updated dependencies [4564d2f]
- Updated dependencies [9ae0893]
- Updated dependencies [07a1e6c]
- Updated dependencies [0292ede]
- Updated dependencies [007b132]
- Updated dependencies [c0c6cb8]
- Updated dependencies [a90416c]
- Updated dependencies [1dfb4f3]
- Updated dependencies [07a1e6c]
- Updated dependencies [8dc2dfb]
- Updated dependencies [6354116]
- Updated dependencies [475ae22]
- Updated dependencies [c7f4bbc]
- Updated dependencies [45882ab]
- Updated dependencies [9cb661c]
- Updated dependencies [1f6db5c]
- Updated dependencies [5ec61e3]
- Updated dependencies [5476f98]
- Updated dependencies [45882ab]
- Updated dependencies [640dd3c]
- Updated dependencies [593c725]
- Updated dependencies [a4bf9d2]
- Updated dependencies [3d2fd23]
- Updated dependencies [927f81b]
- Updated dependencies [0292ede]
- Updated dependencies [4ab25bb]
- Updated dependencies [809d3b0]
- Updated dependencies [b363c93]
  - @anvia/core@1.0.0

## 1.0.0-rc.11

### Patch Changes

- 995add8: Replace Agent status results with explicit `response`, `interaction`, and `blocked` outcomes. Add
  `Agent.resume()` and a stream handle exposing events, text deltas, final text and outcome promises,
  steering, and cancellation. Flatten terminal Agent stream outcomes instead of wrapping them in a
  `final` event, and migrate Studio, client adapters, and observability integrations to the new API.
- 9e6df68: Replace message-count memory compaction thresholds with token-aware trigger and retention budgets.
  Add a customizable token counter, token counts to compaction results and stream events, and
  `Agent.compactMemory()` for explicit manual compaction.
- Updated dependencies [995add8]
- Updated dependencies [9e6df68]
  - @anvia/core@1.0.0-rc.11

## 1.0.0-rc.10

### Patch Changes

- Updated dependencies [ef7ad39]
- Updated dependencies [9b9fe04]
  - @anvia/core@1.0.0-rc.10

## 1.0.0-rc.9

### Patch Changes

- Updated dependencies [c0c6cb8]
  - @anvia/core@1.0.0-rc.9

## 1.0.0-rc.8

### Patch Changes

- Updated dependencies [8dc2dfb]
  - @anvia/core@1.0.0-rc.8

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
- Updated dependencies [6341fd8]
  - @anvia/core@1.0.0-rc.7

## 1.0.0-rc.6

### Patch Changes

- Updated dependencies [706b321]
  - @anvia/core@1.0.0-rc.6

## 1.0.0-rc.5

### Patch Changes

- e96d038: Move Agent interaction contracts and parsers to the browser-safe
  `@anvia/core/agent/interactions` subpath. Prevent Client and React bundles from loading the Agent
  runtime, MCP stdio, Node built-ins, or undici through Core's server barrels.
- Updated dependencies [e96d038]
- Updated dependencies [e96d038]
  - @anvia/core@1.0.0-rc.5

## 1.0.0-rc.4

### Patch Changes

- Updated dependencies [007b132]
  - @anvia/core@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- 475ae22: Replace process-local approval continuations and Studio-only questions with JSON-safe Agent
  interactions resumed through `generate()` or `stream()`. Add first-class question tools, explicit
  interaction response message parts, linked phase-local runs, suspension-aware nested composition,
  queued steering receipts, and eval responders. Upgrade the Client protocol to v3, unify React and
  Studio interaction handling, preserve suspensions through memory, traces, and resumable streams,
  and reject unresolved interaction parts at provider boundaries.
- Updated dependencies [475ae22]
- Updated dependencies [9cb661c]
- Updated dependencies [5ec61e3]
  - @anvia/core@1.0.0-rc.3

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
- 640dd3c: Redesign observability around named Agent observers, explicit primary trace provenance, and
  object-only eval targets and reporter error policies. Add owned, lazy, asynchronously disposable
  Langfuse and Lens clients; make OpenTelemetry and logger observers lifecycle-free registrations;
  and preserve observer identity through client streams and Studio traces.
  Eval trace resolution now preserves observer provenance, and reporters reject traces owned by a
  different backend unless explicitly mapped. Langfuse clients use isolated tracer providers, and
  strict observer startup/terminal dispatch cleans up partial starts without duplicate terminal calls.
- a4bf9d2: Bind provider and local-model handles to explicit model IDs, make remote provider factories
  object-only, and introduce honest local loading and ownership boundaries.
- 3d2fd23: Replace message factories with strict JSON-safe structural messages, add canonical Core and UI
  parsers, move custom data validation to typed transports, and adopt the `anvia.client.v2` framed
  protocol. Make Client and Server calls object-only, make React transport-only with standalone
  completion state, and require canonical structural message requests in Studio.
- Updated dependencies [9ae0893]
- Updated dependencies [c7f4bbc]
- Updated dependencies [1f6db5c]
- Updated dependencies [5476f98]
- Updated dependencies [640dd3c]
- Updated dependencies [593c725]
- Updated dependencies [a4bf9d2]
- Updated dependencies [3d2fd23]
- Updated dependencies [927f81b]
- Updated dependencies [809d3b0]
- Updated dependencies [b363c93]
  - @anvia/core@1.0.0-rc.2
