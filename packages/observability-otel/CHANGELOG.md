# @anvia/otel

## 1.4.3

### Patch Changes

- 3d9644f: Allow `require()` of every entrypoint, so CommonJS code such as an Electron main process can load the packages on Node.js 22.12 or newer.

## 1.4.2

### Patch Changes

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

## 1.4.1

### Patch Changes

- 2cbb213: Propagate trace-level correlation context (`trace.name`, `userId`, `sessionId`, `tags`, and `version`) onto child spans in agent, tool, and pipeline observers so observation/run-level queries and filtering work consistently across all spans in a trace.

## 1.4.0

### Minor Changes

- 9348e1d: Upgrade `@anvia/otel` and `@anvia/lens` to OpenTelemetry JS 3.x and fix OpenTelemetry peer dependency mismatches:

  - `@anvia/otel`: drop `@opentelemetry/api-logs` and use the stable Logs API from `@opentelemetry/api@^1.10.0`.
  - `@anvia/lens`: add `@opentelemetry/api@^1.10.0` as a direct dependency, upgrade `@opentelemetry/resources`, `@opentelemetry/sdk-logs`, and the OTLP HTTP exporters to the 3.x / `0.301.x` line, and replace the deprecated `@opentelemetry/sdk-trace-base` and `@opentelemetry/sdk-trace-node` packages with `@opentelemetry/sdk-trace`.
  - `@anvia/langfuse`: cap `@opentelemetry/api` to `>=1.9.1 <1.10.0` and declare the OTel 2.x peers required by `@langfuse/otel@6.x` so all peer dependencies resolve cleanly.

## 1.3.2

### Patch Changes

- cae22f9: Update runtime dependencies to their latest compatible minor and patch releases.

## 1.3.1

### Patch Changes

- 8b1bd1a: Update runtime dependencies to the latest compatible minor and patch releases.

## 1.3.0

### Minor Changes

- 4015eca: Fix durable runs staying "Running" in Lens. A run that supplied `trace.traceId` without `trace.parentObservationId`, as every `@anvia/durable` run does, started its root span under a placeholder parent span ID (`0000000000000001`) that was never exported, so backends that find roots by an empty parent never saw the run finish. Such runs now start a real root span in the supplied trace. Explicit parents and generated trace IDs are unchanged.

  OpenTelemetry can only place a parentless span in a chosen trace through the provider's ID generator, so `@anvia/otel` adds `createAnviaIdGenerator()`. Pass it as the `idGenerator` of your tracer provider to keep runs that share a trace ID, such as durable run attempts, in one trace; other providers export those runs as roots of separate traces and log one diagnostic warning. `LensClient` installs it automatically.

## 1.2.2

### Patch Changes

- d65e000: Trace durable runs cleanly in Lens and other observers. Every execution of a durable run (model retries, crash recovery, explicit retries, and resumed interactions) now shares one trace ID derived from the run ID. The trace is grouped under the submitted session, including task-owned, goal, and graph agent runs, and carries `durableRunId`/`durableEpoch` (plus task or graph IDs) in its metadata. `submit()`, `submitTask()`, `submitGoal()`, and `submitRegisteredTask()` accept an optional `trace` (`name`, `userId`, `tags`, `metadata`, `version`, up to 16 KiB).

  Core's execution protocol gains an optional `replayed()` query. Model, tool, and context steps restored from a checkpoint no longer start observer spans or add to observer-reported usage, so a recovered run no longer shows phantom tool spans or duplicated token usage. `@anvia/otel` records `anvia.run.id` when a run starts, so failed or interrupted runs can still be correlated.

  `@anvia/server`'s `createDurableHandler()` gains a `trace(request, resource)` option to set trace context for authorized submissions. HTTP clients cannot set `trace` themselves, so `@anvia/client` submission types omit it. `@anvia/client` and `@anvia/server` accept `@anvia/durable` 0.11.

## 1.2.1

### Patch Changes

- a32e40c: Refresh package READMEs with concise product overviews, current quickstarts, and links to detailed guides. Publish the updated documentation on npm.

## 1.2.0

### Minor Changes

- 2845d6a: Redact error text and metadata surfaces.

  `@anvia/otel` gains `transformError` and `transformMetadata` hooks. Error messages, span status
  messages, and recorded exception messages and stack traces run through `transformError`; trace
  metadata, run event attributes, tool metadata, score metadata, and evaluation metadata run through
  `transformMetadata`. A `transformMetadata` that does not return a record drops the surface instead
  of exporting it unredacted. Both hooks default to the previous pass-through behavior.

  `@anvia/lens` exposes `redactErrors` and `redactMetadata` for those surfaces, on the client and per
  observer or reporter, so redaction no longer stops at captured bodies. Error text is captured output
  and metadata is captured input, so `redactErrors` follows `redactOutputs` and `redactMetadata`
  follows `redactInputs` unless either is set explicitly.

## 1.1.3

### Patch Changes

- 0d9bce0: Declare compatible workspace peer ranges so additive internal dependency releases do not force major releases of dependents.

## 1.1.2

### Patch Changes

- Updated dependencies [f998fd6]
  - @anvia/core@1.1.2

## 1.1.1

### Patch Changes

- f48bb95: Bump upstream runtime dependencies to their latest versions and align zod to 4.5.4 across all packages and workspaces.
- Updated dependencies [f48bb95]
  - @anvia/core@1.1.1

## 1.0.11

### Patch Changes

- Updated dependencies [2277090]
  - @anvia/core@1.0.10

## 1.0.10

### Patch Changes

- 68953da: Add typed completion model controls with provider-neutral reasoning effort support, Agent defaults,
  per-run overrides, Studio selectors and persistence, and normalized observability attributes.
- Updated dependencies [68953da]
  - @anvia/core@1.0.9

## 1.0.9

### Patch Changes

- Updated dependencies [18344a2]
  - @anvia/core@1.0.8

## 1.0.8

### Patch Changes

- Updated dependencies [9e5e068]
  - @anvia/core@1.0.7

## 1.0.7

### Patch Changes

- Updated dependencies [32cffc0]
  - @anvia/core@1.0.6

## 1.0.6

### Patch Changes

- 344866a: Add trace-correlated runtime scoring with explicit end-user feedback provenance, and expose it
  through both the OpenTelemetry scorer and `LensClient.score()`.

## 1.0.5

### Patch Changes

- Updated dependencies [c7fb0f8]
  - @anvia/core@1.0.5

## 1.0.4

### Patch Changes

- 7973ddc: Add constructor-level named Pipeline observability with run and stage lifecycles, primary trace
  results, and automatic parent propagation into Agent stages. Add OpenTelemetry and Lens Pipeline
  observers that export nested spans for composed, parallel, Agent, extraction, and custom stages.
- Updated dependencies [7973ddc]
  - @anvia/core@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [3113e9a]
  - @anvia/core@1.0.3

## 1.0.2

### Patch Changes

- c7c45a9: Report cancelled Agent runs explicitly and gracefully drain active Studio runs before observability
  providers shut down on SIGINT or SIGTERM.
- Updated dependencies [c7c45a9]
  - @anvia/core@1.0.2

## 1.0.1

### Patch Changes

- @anvia/core@1.0.1

## 1.0.0

### Major Changes

- 4564d2f: Prepare the synchronized Anvia 1.0 release train.

### Patch Changes

- 475ae22: Replace process-local approval continuations and Studio-only questions with JSON-safe Agent
  interactions resumed through `generate()` or `stream()`. Add first-class question tools, explicit
  interaction response message parts, linked phase-local runs, suspension-aware nested composition,
  queued steering receipts, and eval responders. Upgrade the Client protocol to v3, unify React and
  Studio interaction handling, preserve suspensions through memory, traces, and resumable streams,
  and reject unresolved interaction parts at provider boundaries.
- 45882ab: Replace Agent status results with explicit `response`, `interaction`, and `blocked` outcomes. Add
  `Agent.resume()` and a stream handle exposing events, text deltas, final text and outcome promises,
  steering, and cancellation. Flatten terminal Agent stream outcomes instead of wrapping them in a
  `final` event, and migrate Studio, client adapters, and observability integrations to the new API.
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

## 1.0.0-rc.11

### Patch Changes

- 995add8: Replace Agent status results with explicit `response`, `interaction`, and `blocked` outcomes. Add
  `Agent.resume()` and a stream handle exposing events, text deltas, final text and outcome promises,
  steering, and cancellation. Flatten terminal Agent stream outcomes instead of wrapping them in a
  `final` event, and migrate Studio, client adapters, and observability integrations to the new API.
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

- Updated dependencies [6341fd8]
  - @anvia/core@1.0.0-rc.7

## 1.0.0-rc.6

### Patch Changes

- Updated dependencies [706b321]
  - @anvia/core@1.0.0-rc.6

## 1.0.0-rc.5

### Patch Changes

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
  - @anvia/core@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Updated dependencies
  - @anvia/core@1.0.0-rc.1

## 1.0.0-rc.0

### Major Changes

- 4564d2f: Prepare the synchronized Anvia 1.0 release train.

### Patch Changes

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
- Updated dependencies [4564d2f]
- Updated dependencies [4ab25bb]
  - @anvia/core@1.0.0-rc.0

## 0.8.0

### Minor Changes

- 4b9f9cc: Include request instructions in top-level and streamed child-agent generation inputs. Full-capture
  `anvia.generation.input` payloads now use `{ instructions, messages }`; input transforms receive the
  same structured object. Safe capture continues to omit the payload.

## 0.7.1

### Patch Changes

- 615b767: Publish the updated upstream runtime dependencies.

## 0.7.0

### Minor Changes

- 36f8324: Add first-party eval CLI result handling, deterministic and abstention metrics, explicit case and
  metric totals, score direction, usage and optional cost aggregation, and negative-control
  assertions. Add optional Lens environment configuration, bundled eval setup, and run-end flushing,
  and migrate observability and Studio consumers to the richer eval result contract. Improve eval
  type safety with readonly suite definitions, metric-aware case requirements, literal-name score
  maps, contravariant reporters, suite-bound custom metrics, and explicit prompt output selectors.

## 0.6.0

### Minor Changes

- 6a8810b: Add opt-in evaluation case payload capture with inherited redaction and size limits.

## 0.5.0

### Minor Changes

- e55a792: Add first-class evaluation run identity and lifecycle reporting so Anvia Lens can group completed
  suites, compare releases, and apply quality gates.

## 0.4.0

### Minor Changes

- d02b1f5: Add safe and bounded capture controls, richer generation and tool attributes, prompt and release
  context, run events, and stable evaluation result identifiers for native observability backends.

## 0.3.0

### Minor Changes

- 1285e70: Add provider-neutral answer relevancy, G-Eval, prompt alignment, JSON correctness,
  summarization, hallucination, faithfulness, turn relevancy, and knowledge retention metrics.
  Carry trace references through eval reporters, publish eval scores to Langfuse experiments,
  and emit OpenTelemetry `gen_ai.evaluation.result` events correlated with model traces.

## 0.2.14

### Patch Changes

- d9ac48c: Expose cumulative authoritative usage on failed agent stream events, include provider-reported usage
  from failed OpenAI Responses requests, and retain failed child-agent usage in built-in observability
  and Studio traces. Agent error event producers must now provide `usage`; unavailable provider usage
  remains empty rather than estimated.

## 0.2.13

### Patch Changes

- 433f642: Simplify optional object construction across runtime integrations without changing public behavior.

## 0.2.12

### Patch Changes

- b52c479: Persist strict JSON message metadata across UI and core message conversions while keeping it out of provider requests and model-generation trace inputs.

## 0.2.11

### Patch Changes

- f8b8538: Refactor package entrypoints into barrel exports with focused internal modules.

## 0.2.10

### Patch Changes

- 94362c9: Move @anvia/core to peer dependencies for packages that expose or consume core types, preventing duplicate private-type incompatibilities in consumer apps.

## 0.2.9

### Patch Changes

- Updated dependencies [ef5e727]
  - @anvia/core@0.7.0

## 0.2.8

### Patch Changes

- Updated dependencies [369b6c4]
  - @anvia/core@0.6.3

## 0.2.7

### Patch Changes

- Updated dependencies [4806f3e]
  - @anvia/core@0.6.2

## 0.2.6

### Patch Changes

- 3572881: Flatten package folders to the top-level `packages/*` workspace layout. This only updates repository layout metadata and does not change package behavior.

## 0.2.5

### Patch Changes

- Updated dependencies [2d039f6]
  - @anvia/core@0.6.1

## 0.2.4

### Patch Changes

- Updated dependencies [e54aece]
  - @anvia/core@0.6.0

## 0.2.3

### Patch Changes

- Updated dependencies [4ab66c9]
  - @anvia/core@0.5.0

## 0.2.2

### Patch Changes

- Updated dependencies [4c1620d]
  - @anvia/core@0.4.2

## 0.2.1

### Patch Changes

- Updated dependencies [95712d8]
  - @anvia/core@0.4.1

## 0.2.0

### Minor Changes

- e84d775: Clean up the `@anvia/core` public import surface by keeping common app-authoring APIs on the root export, moving advanced APIs to focused subpaths, and exposing runtime agent internals through `@anvia/core/internal/agent` for Anvia integration packages.

### Patch Changes

- Updated dependencies [e84d775]
  - @anvia/core@0.4.0

## 0.1.5

### Patch Changes

- Updated dependencies [b12932d]
  - @anvia/core@0.3.1

## 0.1.4

### Patch Changes

- Updated dependencies [09c70f5]
  - @anvia/core@0.3.0

## 0.1.3

### Patch Changes

- Updated dependencies [a0a5def]
  - @anvia/core@0.2.4
