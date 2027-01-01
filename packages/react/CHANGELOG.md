# @anvia/react

## 1.6.3

### Patch Changes

- 3d9644f: Allow `require()` of every entrypoint, so CommonJS code such as an Electron main process can load the packages on Node.js 22.12 or newer.

## 1.6.2

### Patch Changes

- d24a897: Refresh runtime dependencies, including Pinecone 10, Qdrant 1.21, Milvus 3.0.13, MCP client 2.6, Tiptap 3.35.3 and ws 8.23.4. Update Langfuse's OpenTelemetry packages within the supported 2.x SDK and 0.223.x exporter lines.

## 1.6.1

### Patch Changes

- 14b4c43: Update upstream dependencies and provider model lists:

  - Bump `@anthropic-ai/sdk`, `@anthropic-ai/vertex-sdk`, `openai`, `@langfuse/otel`, `@langfuse/tracing`, OpenTelemetry 0.303/3.2 packages for Lens, `marked`, `ws`, `temporal-polyfill`, `@hono/node-server`, and Studio's Radix UI packages and `highlight.js` to their latest compatible minor/patch releases.
  - `@anvia/openai`: add `gpt-6.3-astra` with a 1M/128K context limit (reasoning-effort controls apply through the existing `gpt-6*` handling).
  - `@anvia/grok`: add `grok-imagine-image-2.0` and the `GROK_IMAGINE_IMAGE_2_0` constant.

## 1.6.0

### Minor Changes

- 130b483: Upgrade Anvia's generative UI stack with A2UI-inspired capabilities while preserving end-to-end TypeScript/Zod type safety:

  - **@anvia/core**: Add `formatModelOutput` (model-vs-UI payload split), `context.emitData` / `emitUISurface` for live tool surface streaming, RFC 6901 JSON Pointer data bindings (`$path`, `$refToolCallId`), declarative field validation (`evaluateFieldChecks`), streaming partial-JSON extraction (`parsePartialComposedUITree`), expanded `compose_ui` primitives (`metric`, `badge`, `divider`, `tabs`, `list`, `button`, `input`, `select`, `checkbox`) with default worked examples and `requiresResponse` support, mutable UI surfaces (`anvia.ui.surface`), client catalog negotiation (`createUICatalogMetadata`, `filterToolsForUICatalog`), and a bidirectional A2UI v1.0 adapter.
  - **@anvia/client**: Auto-forward agent `data` events through `agentToClientStream`, and add UI surface state reduction (`extractUISurfacesFromMessages`, `extractLiveUISurfaces`, `applyClientStreamEventToSurfaces`), `extractToolOutputsFromMessages`, and catalog metadata helpers.
  - **@anvia/react**: Add `ToolUIErrorBoundary`, overridable `layouts` in `ComposedUITree` / `createComposedUIRenderer`, progressive partial-JSON streaming, interactive form controls with declarative validation, `useToolUIResponse`, chat-wired `useComposedUIRenderer` / `useChatUISurfaces` / `useGenerativeUI` hooks, `HumanInputPrimitive.Responses`, `useUISurfaces`, `UISurfaceRenderer`, and `A2UISurfaceRenderer`.
  - **@anvia/cli**: Add `generative-ui` registry item (`anvia ui add generative-ui`) scaffolding editable Tailwind/shadcn `generativeUILayouts` and `<GenerativeUISurfaces />`.
  - **@anvia/extensions**: Preserve `formatModelOutput` across tool wrappers and add `compose: true` option to the `ui()` toolkit.
  - **@anvia/studio**: Render `compose_ui` tool calls in Playground with Studio layout overrides and support interactive JSON submission for `tool-response` team interactions.

## 1.5.1

### Patch Changes

- d9de736: Update upstream runtime dependencies within their current major versions:

  - Provider SDKs: `@anthropic-ai/sdk` 1.19, `@anthropic-ai/vertex-sdk` 1.2, and `openai` 7.72 for `@anvia/openai`, `@anvia/azure`, and `@anvia/grok`.
  - `@modelcontextprotocol/client` 2.5 and `undici` 8.14 for `@anvia/mcp`; `redis` 6.4, `@lancedb/lancedb` 0.42, `weaviate-client` 3.15.4, and `@zilliz/milvus2-sdk-node` 3.0.11 for the vector adapters.
  - `@anvia/lens` moves the OTLP exporters to `0.302.x` and `@opentelemetry/resources`, `sdk-logs`, and `sdk-trace` to 3.1.2.
  - `@anvia/react` and `@anvia/studio` pick up patch releases of Radix, Tiptap, `marked`, `tailwind-merge`, `@fontsource-variable/*`, and TanStack Router.
  - Raise the `@prisma/client` and `drizzle-orm` peer floors to `>=7.10.1` and `>=0.45.4`.

  `@anvia/langfuse` is intentionally unchanged: `@langfuse/otel@6.x` still requires the OpenTelemetry 2.x line, which caps `@opentelemetry/api` below 1.10.0, while the 3.x line requires 1.10.0 or newer.

## 1.5.0

### Minor Changes

- fe24613: Add experimental generative UI base primitives: `defineUITool` and `createUITool` under `@anvia/core/ui`, plus `createToolUIRenderer` and `composeToolUIRenderers` in `@anvia/react`.
- 1b4e05e: Add Level 2 composed generative UI: `defineComposeUITool`, `createComposeUITool`, and `validateComposedUITree` in `@anvia/core/ui`, plus layout primitives (`UIStack`, `UIGrid`, `UICard`, `UIText`), `ComposedUITree`, and `createComposedUIRenderer` in `@anvia/react`.
- ffdad88: Add Phase 2 interactive UI tool support (`tool-response` interaction kind, `requiresResponse` on `createUITool`, runtime `parseOutput` validation, and `useHumanInput().responses`).

## 1.4.1

### Patch Changes

- c889681: Allow custom `submitMessage` handlers and explicit `Composer.Input` `disabled` overrides while streaming, guard Enter key submission when a composer trigger menu is active, reconcile smoothed stream items by key, isolate scoped child agent events in `useChat`, and settle in-flight tool parts to `AbortError` on `useChat.stop()`.

## 1.4.0

### Minor Changes

- b65e1f0: `ChatProvider` now accepts `transport` (plus any other `useChat` option) and creates the chat itself, so the common case no longer needs a separate `useChat` call. Passing `controller` works exactly as before; read the controller from `useChatContext()` when you need it.
- 752b501: Add `skills` tracking to context breakdown and surface `contextBreakdown` end-to-end across Agent outcomes/streams, `@anvia/client`, `@anvia/react`, and `@anvia/studio`.

  - `@anvia/core/context`: add the `skills` segment (combining skill catalog instructions, skill tool definitions, and loaded skill tool results) via `skillInstructions` and `skillToolNames`, export `CONTEXT_SEGMENT_IDS` and `isContextBreakdown`, auto-detect skills in `Agent`, and expose scaled `contextBreakdown` on `AgentOutcome`, streaming `turn_end` events, and assistant generation metadata.
  - `@anvia/client`: forward and validate `contextBreakdown` on `message_end`, `turn_end`, `run_end`, and `UIMessage.generation` (including hydration via `messagesToUIMessages`).
  - `@anvia/react`: expose `contextBreakdown` on `useChat` and pass optional `breakdown` through `ContextMeterPrimitive`'s render prop.
  - `@anvia/studio`: add the `Skills` label and theme color to `ContextBreakdown`.

## 1.3.0

### Minor Changes

- 4391550: Merge headless React UI primitives from `@anvia/react-ui` into `@anvia/react` and remove the separate `@anvia/react-ui` package.

  - `@anvia/react` now exports all headless UI primitives, providers, and subpaths (`./attachment`, `./chat`, `./completion`, `./graph-explorer`, `./human-input`, `./image`, `./message`, `./sandbox-terminal`, `./sandbox-desktop`, `./selection-toolbar`, `./stream`, `./shared`, `./thread-list`) alongside `useChat`, `useCompletion`, `useGraphExplorer`, and stream smoothing hooks, with `"sideEffects": false` so hooks-only imports tree-shake UI dependencies.
  - `@anvia/cli` component registry templates and installer now target `@anvia/react`.
  - `@anvia/studio` imports graph explorer and stream markdown primitives directly from `@anvia/react`.

## 1.2.0

### Minor Changes

- 7602177: Add a `maxRetainedEvents` option to `useChat` and `useCompletion` so a long stream can keep only the newest events in React state without changing the transcript.
- 866cf83: Add `useDurableChat({ transport })`: `useChat` over a durable chat transport that also returns `run` with the durable run id, status, and `steer`, `cancel`, `retry`, `resolveTool` and `resolveMemoryWrite` controls.

## 1.1.5

### Patch Changes

- 068e15c: Preserve detailed chat stream errors and report them once when the stream ends with an error status.

## 1.1.4

### Patch Changes

- a32e40c: Refresh package READMEs with concise product overviews, current quickstarts, and links to detailed guides. Publish the updated documentation on npm.

## 1.1.3

### Patch Changes

- 0d9bce0: Declare compatible workspace peer ranges so additive internal dependency releases do not force major releases of dependents.

## 1.1.2

### Patch Changes

- Updated dependencies [f998fd6]
  - @anvia/core@1.1.2
  - @anvia/graph@1.1.2
  - @anvia/client@1.1.2

## 1.1.1

### Patch Changes

- Updated dependencies [f48bb95]
  - @anvia/core@1.1.1
  - @anvia/graph@1.1.1
  - @anvia/client@1.1.1

## 1.0.12

### Patch Changes

- Updated dependencies [2277090]
  - @anvia/core@1.0.10
  - @anvia/client@1.0.11
  - @anvia/graph@1.0.12

## 1.0.11

### Patch Changes

- 828dc20: Add renderer-agnostic graph explorer state and headless primitives for loading, expanding, searching,
  selecting, refreshing, and rendering bounded `@anvia/graph` exploration results. Keep asynchronous
  controller ownership in React and renderer composition in React UI.

## 1.0.10

### Patch Changes

- c8bea68: Hydrate persisted assistant usage, context usage, and sources into replayed UI messages while keeping
  per-generation usage separate from aggregate run usage. Keep latest-context state aligned when a
  new response omits context information. Expose the latest aggregate run usage as
  `useChat().runUsage` and completion usage as `useCompletion().usage`.
- Updated dependencies [c8bea68]
  - @anvia/client@1.0.10

## 1.0.9

### Patch Changes

- Updated dependencies [68953da]
  - @anvia/core@1.0.9
  - @anvia/client@1.0.9

## 1.0.8

### Patch Changes

- Updated dependencies [18344a2]
  - @anvia/core@1.0.8
  - @anvia/client@1.0.8

## 1.0.7

### Patch Changes

- Updated dependencies [9e5e068]
  - @anvia/core@1.0.7
  - @anvia/client@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [32cffc0]
  - @anvia/core@1.0.6
  - @anvia/client@1.0.6

## 1.0.5

### Patch Changes

- Updated dependencies [c7fb0f8]
  - @anvia/client@1.0.5
  - @anvia/core@1.0.5

## 1.0.4

### Patch Changes

- Updated dependencies [7973ddc]
  - @anvia/core@1.0.4
  - @anvia/client@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [3113e9a]
  - @anvia/core@1.0.3
  - @anvia/client@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [c7c45a9]
  - @anvia/core@1.0.2
  - @anvia/client@1.0.2

## 1.0.1

### Patch Changes

- @anvia/client@1.0.1
- @anvia/core@1.0.1

## 1.0.0

### Major Changes

- 4564d2f: Prepare the synchronized Anvia 1.0 release train.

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
- a4bf9d2: Bind provider and local-model handles to explicit model IDs, make remote provider factories
  object-only, and introduce honest local loading and ownership boundaries.
- 3d2fd23: Replace message factories with strict JSON-safe structural messages, add canonical Core and UI
  parsers, move custom data validation to typed transports, and adopt the `anvia.client.v2` framed
  protocol. Make Client and Server calls object-only, make React transport-only with standalone
  completion state, and require canonical structural message requests in Studio.
- 809d3b0: Finalize the 1.0 generation API around `generateCompletion`, `streamCompletion`, `generateImage`,
  `generateSpeech`, and `transcribe`, with one options object, `prompt` or `messages` completion
  input, schema-backed typed output, normalized result shapes, `providerOptions`, shared retries, and
  end-to-end cancellation. Move Agent retry defaults to Agent construction with explicit per-run
  inherit, disable, and replace behavior; make tool-call deltas automatic; nest stream terminal data
  under `final.result`; expose blocked and typed Agent results consistently through tools, pipelines,
  observers, React, and Studio; and rename audio-generation contracts to speech-generation.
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
  - @anvia/client@1.0.0

## 1.0.0-rc.11

### Patch Changes

- Updated dependencies [995add8]
- Updated dependencies [9e6df68]
  - @anvia/core@1.0.0-rc.11
  - @anvia/client@1.0.0-rc.11

## 1.0.0-rc.10

### Patch Changes

- Updated dependencies [ef7ad39]
- Updated dependencies [9b9fe04]
  - @anvia/core@1.0.0-rc.10
  - @anvia/client@1.0.0-rc.10

## 1.0.0-rc.9

### Patch Changes

- Updated dependencies [c0c6cb8]
  - @anvia/core@1.0.0-rc.9
  - @anvia/client@1.0.0-rc.9

## 1.0.0-rc.8

### Patch Changes

- Updated dependencies [8dc2dfb]
  - @anvia/core@1.0.0-rc.8
  - @anvia/client@1.0.0-rc.8

## 1.0.0-rc.7

### Patch Changes

- Updated dependencies [6341fd8]
  - @anvia/core@1.0.0-rc.7
  - @anvia/client@1.0.0-rc.7

## 1.0.0-rc.6

### Patch Changes

- Updated dependencies [706b321]
  - @anvia/core@1.0.0-rc.6
  - @anvia/client@1.0.0-rc.6

## 1.0.0-rc.5

### Patch Changes

- e96d038: Move Agent interaction contracts and parsers to the browser-safe
  `@anvia/core/agent/interactions` subpath. Prevent Client and React bundles from loading the Agent
  runtime, MCP stdio, Node built-ins, or undici through Core's server barrels.
- Updated dependencies [e96d038]
- Updated dependencies [e96d038]
  - @anvia/core@1.0.0-rc.5
  - @anvia/client@1.0.0-rc.5

## 1.0.0-rc.4

### Patch Changes

- Updated dependencies [007b132]
  - @anvia/core@1.0.0-rc.4
  - @anvia/client@1.0.0-rc.4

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
  - @anvia/client@1.0.0-rc.3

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
- a4bf9d2: Bind provider and local-model handles to explicit model IDs, make remote provider factories
  object-only, and introduce honest local loading and ownership boundaries.
- 3d2fd23: Replace message factories with strict JSON-safe structural messages, add canonical Core and UI
  parsers, move custom data validation to typed transports, and adopt the `anvia.client.v2` framed
  protocol. Make Client and Server calls object-only, make React transport-only with standalone
  completion state, and require canonical structural message requests in Studio.
- 809d3b0: Finalize the 1.0 generation API around `generateCompletion`, `streamCompletion`, `generateImage`,
  `generateSpeech`, and `transcribe`, with one options object, `prompt` or `messages` completion
  input, schema-backed typed output, normalized result shapes, `providerOptions`, shared retries, and
  end-to-end cancellation. Move Agent retry defaults to Agent construction with explicit per-run
  inherit, disable, and replace behavior; make tool-call deltas automatic; nest stream terminal data
  under `final.result`; expose blocked and typed Agent results consistently through tools, pipelines,
  observers, React, and Studio; and rename audio-generation contracts to speech-generation.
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
  - @anvia/client@1.0.0-rc.2
  - @anvia/core@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Updated dependencies
  - @anvia/core@1.0.0-rc.1

## 1.0.0-rc.0

### Major Changes

- 4564d2f: Prepare the synchronized Anvia 1.0 release train.

### Patch Changes

- Updated dependencies [4564d2f]
- Updated dependencies [4ab25bb]
  - @anvia/core@1.0.0-rc.0

## 0.11.6

### Patch Changes

- 0b8c4bb: Use the consumer's `@anvia/core` installation from React and Server so Studio targets do not
  resolve incompatible Agent and Pipeline class declarations from nested Core versions.

## 0.11.5

### Patch Changes

- Updated dependencies [461a04d]
  - @anvia/core@0.26.0

## 0.11.4

### Patch Changes

- Updated dependencies [615b767]
  - @anvia/core@0.25.1

## 0.11.3

### Patch Changes

- Updated dependencies [36f8324]
  - @anvia/core@0.25.0

## 0.11.2

### Patch Changes

- Updated dependencies [e55a792]
  - @anvia/core@0.24.0

## 0.11.1

### Patch Changes

- Updated dependencies [1285e70]
  - @anvia/core@0.23.0

## 0.11.0

### Minor Changes

- cf1dff7: Add model-aware context limits and provider-reported active context usage to completion responses,
  agent results, streams, persisted generation metadata, memory-backed agent sessions, React hooks,
  server UI streams, and a React context meter primitive.

### Patch Changes

- Updated dependencies [cf1dff7]
  - @anvia/core@0.22.0

## 0.10.3

### Patch Changes

- 1ff8304: Add first-class stream resume to the shared request and response APIs.

  `UIStreamRequest` now includes optional `resume: { streamId, after }`. `@anvia/server` adds a
  `createEventStream({ resume })` / `createUIStreamResponse({ resume })` overload so routes can
  continue in-flight streams without manually composing `resumeStreamEvents`.

- Updated dependencies [1ff8304]
  - @anvia/core@0.21.0

## 0.10.2

### Patch Changes

- Updated dependencies [f7eef6c]
  - @anvia/core@0.20.0

## 0.10.1

### Patch Changes

- Updated dependencies [d570f84]
  - @anvia/core@0.19.0

## 0.10.0

### Minor Changes

- eff30fb: Add opt-in, model-generated durable memory compaction with atomic conflict detection, official
  database-adapter support, aggregate usage accounting, and React hydration that hides synthetic
  summary messages by default.

### Patch Changes

- Updated dependencies [eff30fb]
  - @anvia/core@0.18.0

## 0.9.4

### Patch Changes

- Updated dependencies [693ce2a]
  - @anvia/core@0.17.0

## 0.9.3

### Patch Changes

- Updated dependencies [32634d6]
  - @anvia/core@0.16.0

## 0.9.2

### Patch Changes

- ca24a5e: Emit public tool-call deltas by default for responsive application status, provide an explicit
  legacy opt-out, propagate the setting through streaming agent tools, and handle append-versus-replace
  argument snapshots consistently in React clients.
- Updated dependencies [ca24a5e]
  - @anvia/core@0.15.0

## 0.9.1

### Patch Changes

- Updated dependencies [d9ac48c]
  - @anvia/core@0.14.0

## 0.9.0

### Minor Changes

- 129f37c: Replace stream animation presets with lifecycle-driven, buffered smoothing for text and ordered
  mixed items. Add stable-block live Markdown rendering and use the pipeline in the Studio Playground
  transcript.

## 0.8.13

### Patch Changes

- Updated dependencies [9e190bc]
- Updated dependencies [ede828b]
  - @anvia/core@0.13.5

## 0.8.12

### Patch Changes

- 891caf2: Add cancellable Studio agent streams with partial transcript persistence, cancelled human-input states, and persisted response durations.

## 0.8.11

### Patch Changes

- Updated dependencies [d196025]
  - @anvia/core@0.13.4

## 0.8.10

### Patch Changes

- Updated dependencies [8b7fe0d]
  - @anvia/core@0.13.3

## 0.8.9

### Patch Changes

- Updated dependencies [b5f285a]
  - @anvia/core@0.13.2

## 0.8.8

### Patch Changes

- 433f642: Simplify optional object construction across runtime integrations without changing public behavior.
- Updated dependencies [433f642]
  - @anvia/core@0.13.1

## 0.8.7

### Patch Changes

- b52c479: Persist strict JSON message metadata across UI and core message conversions while keeping it out of provider requests and model-generation trace inputs.
- Updated dependencies [b52c479]
  - @anvia/core@0.13.0

## 0.8.6

### Patch Changes

- 6448b3e: Add opt-in, reduced-motion-aware display smoothing for streamed text and Markdown without changing chat state or transport behavior.

## 0.8.5

### Patch Changes

- Updated dependencies [26efea0]
  - @anvia/core@0.12.8

## 0.8.4

### Patch Changes

- b54fba5: Scope live UI tool result matching by turn when reducer events include turn metadata.
- Updated dependencies [b54fba5]
  - @anvia/core@0.12.7

## 0.8.3

### Patch Changes

- 70ae42c: Preserve streamed and replayed tool result ordering across text/tool boundaries.
- Updated dependencies [70ae42c]
  - @anvia/core@0.12.6

## 0.8.2

### Patch Changes

- Updated dependencies [384c8f0]
  - @anvia/core@0.12.5

## 0.8.1

### Patch Changes

- Updated dependencies [327261f]
  - @anvia/core@0.12.4

## 0.8.0

### Minor Changes

- 3236568: Add resumable chat stream support with server-side resumable event envelopes, replay/tail helpers,
  an in-memory resumable stream store, and `useChat({ resume })` client resume state.

## 0.7.11

### Patch Changes

- 8e6fc0c: Add `initialMessagesFromMemory` for hydrating React chat state from Anvia memory messages.

## 0.7.10

### Patch Changes

- Updated dependencies [6cd352e]
  - @anvia/core@0.12.3

## 0.7.9

### Patch Changes

- 7b398eb: Add composable React UI primitives for Anvia chat, completion, message parts, and human-input workflows.
  Merge raw agent tool-call results back into the originating tool part when provider and internal call ids differ.
  Add UI attachment contracts, chat suggestions, composer attachments, auto-resizing composer input, Markdown rendering, granular tool primitives, thread status helpers, expanded human-input controls, controlled composer state, custom composer submit handlers, optional empty collection mounting, and thinner headless defaults.
- Updated dependencies [7b398eb]
  - @anvia/core@0.12.2

## 0.7.8

### Patch Changes

- Updated dependencies [2735197]
  - @anvia/core@0.12.1

## 0.7.7

### Patch Changes

- Updated dependencies [eed8b5f]
  - @anvia/core@0.12.0

## 0.7.6

### Patch Changes

- 264b92d: Restore React human-input hook state, harden overlapping chat sends, make fetch transports avoid implicit GET/HEAD bodies, and validate server-sent event control fields.

## 0.7.5

### Patch Changes

- Updated dependencies [32171dc]
  - @anvia/core@0.11.3

## 0.7.4

### Patch Changes

- Updated dependencies [730c23d]
  - @anvia/core@0.11.2

## 0.7.3

### Patch Changes

- Updated dependencies [9fc55c9]
  - @anvia/core@0.11.1

## 0.7.2

### Patch Changes

- 4a3771d: Append `useCompletion` turns to existing message state before sending requests.

## 0.7.1

### Patch Changes

- 4068a2a: Send converted core messages from React hooks and keep completion helpers limited to core `Message` input.
- Updated dependencies [4068a2a]
  - @anvia/core@0.11.0

## 0.7.0

### Minor Changes

- 9e4de00: Improve completion stream DX by allowing `createCompletionStream()` and `createCompletion()` to accept UI messages directly, and by letting React hooks consume raw completion or agent stream events without a separate UI stream adapter.

### Patch Changes

- Updated dependencies [9e4de00]
  - @anvia/core@0.10.0

## 0.6.0

### Minor Changes

- ca25fca: Add the shared UI message stream protocol for React-facing completions and agents.

  `@anvia/core` now exposes `@anvia/core/ui` with UI message types, core/UI message conversion helpers, and adapters for completion and agent streams. `@anvia/server` adds `createUIStreamResponse`. `@anvia/react` now standardizes `useChat` and `useCompletion` around `UIMessage[]` state and the `{ messages, stream: true }` request shape.

### Patch Changes

- Updated dependencies [ca25fca]
  - @anvia/core@0.9.0

## 0.5.0

### Minor Changes

- ef5e727: Add centralized tool approval handling with tool-level approval policies and `.approvals(...)` decision handlers.

  Add React `useChat` human-input state for tool approvals and `ask_question` prompts, including helpers for approving, rejecting, and answering pending human input.

## 0.4.0

### Minor Changes

- da736e9: Add `useCompletion` hook for single-prompt text completion streaming and `createDirectTransport` for in-process transport without HTTP.

## 0.3.1

### Patch Changes

- b80f013: Refactor stream helpers into focused internal modules, add coverage-gated tests, and omit stack traces from default streamed server error events.

## 0.3.0

### Minor Changes

- e84d775: Clean up the `@anvia/core` public import surface by keeping common app-authoring APIs on the root export, moving advanced APIs to focused subpaths, and exposing runtime agent internals through `@anvia/core/internal/agent` for Anvia integration packages.

## 0.2.0

### Minor Changes

- eb90638: Add server stream response helpers and React client transports for JSONL and Server-Sent Event agent streams.
