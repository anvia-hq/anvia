# @anvia/lens

## 1.3.5

### Patch Changes

- 3d9644f: Allow `require()` of every entrypoint, so CommonJS code such as an Electron main process can load the packages on Node.js 22.12 or newer.
- Updated dependencies [3d9644f]
  - @anvia/otel@1.4.3

## 1.3.4

### Patch Changes

- 14b4c43: Update upstream dependencies and provider model lists:

  - Bump `@anthropic-ai/sdk`, `@anthropic-ai/vertex-sdk`, `openai`, `@langfuse/otel`, `@langfuse/tracing`, OpenTelemetry 0.303/3.2 packages for Lens, `marked`, `ws`, `temporal-polyfill`, `@hono/node-server`, and Studio's Radix UI packages and `highlight.js` to their latest compatible minor/patch releases.
  - `@anvia/openai`: add `gpt-6.3-astra` with a 1M/128K context limit (reasoning-effort controls apply through the existing `gpt-6*` handling).
  - `@anvia/grok`: add `grok-imagine-image-2.0` and the `GROK_IMAGINE_IMAGE_2_0` constant.

## 1.3.3

### Patch Changes

- d9de736: Update upstream runtime dependencies within their current major versions:

  - Provider SDKs: `@anthropic-ai/sdk` 1.19, `@anthropic-ai/vertex-sdk` 1.2, and `openai` 7.72 for `@anvia/openai`, `@anvia/azure`, and `@anvia/grok`.
  - `@modelcontextprotocol/client` 2.5 and `undici` 8.14 for `@anvia/mcp`; `redis` 6.4, `@lancedb/lancedb` 0.42, `weaviate-client` 3.15.4, and `@zilliz/milvus2-sdk-node` 3.0.11 for the vector adapters.
  - `@anvia/lens` moves the OTLP exporters to `0.302.x` and `@opentelemetry/resources`, `sdk-logs`, and `sdk-trace` to 3.1.2.
  - `@anvia/react` and `@anvia/studio` pick up patch releases of Radix, Tiptap, `marked`, `tailwind-merge`, `@fontsource-variable/*`, and TanStack Router.
  - Raise the `@prisma/client` and `drizzle-orm` peer floors to `>=7.10.1` and `>=0.45.4`.

  `@anvia/langfuse` is intentionally unchanged: `@langfuse/otel@6.x` still requires the OpenTelemetry 2.x line, which caps `@opentelemetry/api` below 1.10.0, while the 3.x line requires 1.10.0 or newer.

  - @anvia/otel@1.4.2

## 1.3.2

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

- Updated dependencies [3ce5069]
  - @anvia/otel@1.4.2

## 1.3.1

### Patch Changes

- Updated dependencies [2cbb213]
  - @anvia/otel@1.4.1

## 1.3.0

### Minor Changes

- 9348e1d: Upgrade `@anvia/otel` and `@anvia/lens` to OpenTelemetry JS 3.x and fix OpenTelemetry peer dependency mismatches:

  - `@anvia/otel`: drop `@opentelemetry/api-logs` and use the stable Logs API from `@opentelemetry/api@^1.10.0`.
  - `@anvia/lens`: add `@opentelemetry/api@^1.10.0` as a direct dependency, upgrade `@opentelemetry/resources`, `@opentelemetry/sdk-logs`, and the OTLP HTTP exporters to the 3.x / `0.301.x` line, and replace the deprecated `@opentelemetry/sdk-trace-base` and `@opentelemetry/sdk-trace-node` packages with `@opentelemetry/sdk-trace`.
  - `@anvia/langfuse`: cap `@opentelemetry/api` to `>=1.9.1 <1.10.0` and declare the OTel 2.x peers required by `@langfuse/otel@6.x` so all peer dependencies resolve cleanly.

### Patch Changes

- Updated dependencies [9348e1d]
  - @anvia/otel@1.4.0

## 1.2.5

### Patch Changes

- Updated dependencies [cae22f9]
  - @anvia/otel@1.3.2

## 1.2.4

### Patch Changes

- 8b1bd1a: Update runtime dependencies to the latest compatible minor and patch releases.
- Updated dependencies [8b1bd1a]
  - @anvia/otel@1.3.1

## 1.2.3

### Patch Changes

- 4015eca: Fix durable runs staying "Running" in Lens. A run that supplied `trace.traceId` without `trace.parentObservationId`, as every `@anvia/durable` run does, started its root span under a placeholder parent span ID (`0000000000000001`) that was never exported, so backends that find roots by an empty parent never saw the run finish. Such runs now start a real root span in the supplied trace. Explicit parents and generated trace IDs are unchanged.

  OpenTelemetry can only place a parentless span in a chosen trace through the provider's ID generator, so `@anvia/otel` adds `createAnviaIdGenerator()`. Pass it as the `idGenerator` of your tracer provider to keep runs that share a trace ID, such as durable run attempts, in one trace; other providers export those runs as roots of separate traces and log one diagnostic warning. `LensClient` installs it automatically.

- Updated dependencies [4015eca]
  - @anvia/otel@1.3.0

## 1.2.2

### Patch Changes

- Updated dependencies [d65e000]
  - @anvia/otel@1.2.2

## 1.2.1

### Patch Changes

- a32e40c: Refresh package READMEs with concise product overviews, current quickstarts, and links to detailed guides. Publish the updated documentation on npm.
- Updated dependencies [a32e40c]
  - @anvia/otel@1.2.1

## 1.2.0

### Minor Changes

- b43ad50: Apply the client capture policy to eval reporters and validate Lens base URLs eagerly.

  `lens.evalReporter()` now inherits the client-level `redactInputs`, `redactOutputs`, `redaction`,
  and `captureMaxBytes` settings, and accepts those fields as per-reporter overrides. Eval payloads
  are redacted before serialization and bounded by `captureMaxBytes`; payloads over the limit are
  recorded as `anvia.eval.payload.status: "size_limit"` instead of being exported. Byte limits that are
  not integers of at least 96 bytes are rejected when the observer or reporter is created, since
  OpenTelemetry treats those values as unbounded.

  `baseUrl` must now be an absolute `http`/`https` URL without query or fragment, including a trailing
  empty `?` or `#`. Malformed values throw a `TypeError` when the client, prompt client, or dataset
  client is created rather than failing on the first request or, for OTLP exports, silently at export
  time.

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

### Patch Changes

- Updated dependencies [2845d6a]
  - @anvia/otel@1.2.0

## 1.1.3

### Patch Changes

- 0d9bce0: Declare compatible workspace peer ranges so additive internal dependency releases do not force major releases of dependents.
- Updated dependencies [0d9bce0]
  - @anvia/otel@1.1.3

## 1.1.2

### Patch Changes

- Updated dependencies [f998fd6]
  - @anvia/core@1.1.2
  - @anvia/otel@1.1.2

## 1.1.1

### Patch Changes

- f48bb95: Bump upstream runtime dependencies to their latest versions and align zod to 4.5.4 across all packages and workspaces.
- Updated dependencies [f48bb95]
  - @anvia/core@1.1.1
  - @anvia/otel@1.1.1

## 1.0.11

### Patch Changes

- Updated dependencies [2277090]
  - @anvia/core@1.0.10
  - @anvia/otel@1.0.11

## 1.0.10

### Patch Changes

- 68953da: Add typed completion model controls with provider-neutral reasoning effort support, Agent defaults,
  per-run overrides, Studio selectors and persistence, and normalized observability attributes.
- Updated dependencies [68953da]
  - @anvia/core@1.0.9
  - @anvia/otel@1.0.10

## 1.0.9

### Patch Changes

- Updated dependencies [18344a2]
  - @anvia/core@1.0.8
  - @anvia/otel@1.0.9

## 1.0.8

### Patch Changes

- Updated dependencies [9e5e068]
  - @anvia/core@1.0.7
  - @anvia/otel@1.0.8

## 1.0.7

### Patch Changes

- Updated dependencies [32cffc0]
  - @anvia/core@1.0.6
  - @anvia/otel@1.0.7

## 1.0.6

### Patch Changes

- 344866a: Add trace-correlated runtime scoring with explicit end-user feedback provenance, and expose it
  through both the OpenTelemetry scorer and `LensClient.score()`.
- Updated dependencies [344866a]
  - @anvia/otel@1.0.6

## 1.0.5

### Patch Changes

- Updated dependencies [c7fb0f8]
  - @anvia/core@1.0.5
  - @anvia/otel@1.0.5

## 1.0.4

### Patch Changes

- 7973ddc: Add constructor-level named Pipeline observability with run and stage lifecycles, primary trace
  results, and automatic parent propagation into Agent stages. Add OpenTelemetry and Lens Pipeline
  observers that export nested spans for composed, parallel, Agent, extraction, and custom stages.
- Updated dependencies [7973ddc]
  - @anvia/core@1.0.4
  - @anvia/otel@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [3113e9a]
  - @anvia/core@1.0.3
  - @anvia/otel@1.0.3

## 1.0.2

### Patch Changes

- c7c45a9: Report cancelled Agent runs explicitly and gracefully drain active Studio runs before observability
  providers shut down on SIGINT or SIGTERM.
- Updated dependencies [c7c45a9]
  - @anvia/core@1.0.2
  - @anvia/otel@1.0.2

## 1.0.1

### Patch Changes

- @anvia/core@1.0.1
- @anvia/otel@1.0.1

## 1.0.0

### Major Changes

- 4564d2f: Prepare the synchronized Anvia 1.0 release train.

### Patch Changes

- 640dd3c: Redesign observability around named Agent observers, explicit primary trace provenance, and
  object-only eval targets and reporter error policies. Add owned, lazy, asynchronously disposable
  Langfuse and Lens clients; make OpenTelemetry and logger observers lifecycle-free registrations;
  and preserve observer identity through client streams and Studio traces.
  Eval trace resolution now preserves observer provenance, and reporters reject traces owned by a
  different backend unless explicitly mapped. Langfuse clients use isolated tracer providers, and
  strict observer startup/terminal dispatch cleans up partial starts without duplicate terminal calls.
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
  - @anvia/otel@1.0.0

## 1.0.0-rc.11

### Patch Changes

- Updated dependencies [995add8]
- Updated dependencies [9e6df68]
  - @anvia/core@1.0.0-rc.11
  - @anvia/otel@1.0.0-rc.11

## 1.0.0-rc.10

### Patch Changes

- Updated dependencies [ef7ad39]
- Updated dependencies [9b9fe04]
  - @anvia/core@1.0.0-rc.10
  - @anvia/otel@1.0.0-rc.10

## 1.0.0-rc.9

### Patch Changes

- Updated dependencies [c0c6cb8]
  - @anvia/core@1.0.0-rc.9
  - @anvia/otel@1.0.0-rc.9

## 1.0.0-rc.8

### Patch Changes

- Updated dependencies [8dc2dfb]
  - @anvia/core@1.0.0-rc.8
  - @anvia/otel@1.0.0-rc.8

## 1.0.0-rc.7

### Patch Changes

- Updated dependencies [6341fd8]
  - @anvia/core@1.0.0-rc.7
  - @anvia/otel@1.0.0-rc.7

## 1.0.0-rc.6

### Patch Changes

- Updated dependencies [706b321]
  - @anvia/core@1.0.0-rc.6
  - @anvia/otel@1.0.0-rc.6

## 1.0.0-rc.5

### Patch Changes

- Updated dependencies [e96d038]
- Updated dependencies [e96d038]
  - @anvia/core@1.0.0-rc.5
  - @anvia/otel@1.0.0-rc.5

## 1.0.0-rc.4

### Patch Changes

- Updated dependencies [007b132]
  - @anvia/core@1.0.0-rc.4
  - @anvia/otel@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- Updated dependencies [475ae22]
- Updated dependencies [9cb661c]
- Updated dependencies [5ec61e3]
  - @anvia/core@1.0.0-rc.3
  - @anvia/otel@1.0.0-rc.3

## 1.0.0-rc.2

### Patch Changes

- 640dd3c: Redesign observability around named Agent observers, explicit primary trace provenance, and
  object-only eval targets and reporter error policies. Add owned, lazy, asynchronously disposable
  Langfuse and Lens clients; make OpenTelemetry and logger observers lifecycle-free registrations;
  and preserve observer identity through client streams and Studio traces.
  Eval trace resolution now preserves observer provenance, and reporters reject traces owned by a
  different backend unless explicitly mapped. Langfuse clients use isolated tracer providers, and
  strict observer startup/terminal dispatch cleans up partial starts without duplicate terminal calls.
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
  - @anvia/otel@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Updated dependencies
  - @anvia/core@1.0.0-rc.1
  - @anvia/otel@1.0.0-rc.1

## 1.0.0-rc.0

### Major Changes

- 4564d2f: Prepare the synchronized Anvia 1.0 release train.

### Patch Changes

- Updated dependencies [4564d2f]
- Updated dependencies [4ab25bb]
  - @anvia/core@1.0.0-rc.0
  - @anvia/otel@1.0.0-rc.0

## 0.5.2

### Patch Changes

- Updated dependencies [4b9f9cc]
  - @anvia/otel@0.8.0

## 0.5.1

### Patch Changes

- 615b767: Publish the updated upstream runtime dependencies.
- Updated dependencies [615b767]
  - @anvia/otel@0.7.1

## 0.5.0

### Minor Changes

- 36f8324: Add first-party eval CLI result handling, deterministic and abstention metrics, explicit case and
  metric totals, score direction, usage and optional cost aggregation, and negative-control
  assertions. Add optional Lens environment configuration, bundled eval setup, and run-end flushing,
  and migrate observability and Studio consumers to the richer eval result contract. Improve eval
  type safety with readonly suite definitions, metric-aware case requirements, literal-name score
  maps, contravariant reporters, suite-bound custom metrics, and explicit prompt output selectors.

### Patch Changes

- Updated dependencies [36f8324]
  - @anvia/otel@0.7.0

## 0.4.0

### Minor Changes

- 3a4186a: Add an authenticated managed-dataset client that fetches immutable published versions with
  automatic pagination and returns cases ready for `@anvia/core/evals`.

## 0.3.0

### Minor Changes

- 6a8810b: Add opt-in evaluation case payload capture with inherited redaction and size limits.

### Patch Changes

- Updated dependencies [6a8810b]
  - @anvia/otel@0.6.0

## 0.2.0

### Minor Changes

- e55a792: Add first-class evaluation run identity and lifecycle reporting so Anvia Lens can group completed
  suites, compare releases, and apply quality gates.

### Patch Changes

- Updated dependencies [e55a792]
  - @anvia/otel@0.5.0

## 0.1.1

### Patch Changes

- Updated dependencies [d02b1f5]
  - @anvia/otel@0.4.0

## 0.1.0

### Minor Changes

- Add native Anvia Lens agent tracing and correlated OpenTelemetry evaluation reporting.
