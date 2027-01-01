# @anvia/anthropic

## 1.5.4

### Patch Changes

- 3d9644f: Allow `require()` of every entrypoint, so CommonJS code such as an Electron main process can load the packages on Node.js 22.12 or newer.

## 1.5.3

### Patch Changes

- d24a897: Update provider SDKs, including Google Gen AI 3.12 and Mistral 4.3. Applications that pass SDK clients directly should use the corresponding SDK major versions.

## 1.5.2

### Patch Changes

- 14b4c43: Update upstream dependencies and provider model lists:

  - Bump `@anthropic-ai/sdk`, `@anthropic-ai/vertex-sdk`, `openai`, `@langfuse/otel`, `@langfuse/tracing`, OpenTelemetry 0.303/3.2 packages for Lens, `marked`, `ws`, `temporal-polyfill`, `@hono/node-server`, and Studio's Radix UI packages and `highlight.js` to their latest compatible minor/patch releases.
  - `@anvia/openai`: add `gpt-6.3-astra` with a 1M/128K context limit (reasoning-effort controls apply through the existing `gpt-6*` handling).
  - `@anvia/grok`: add `grok-imagine-image-2.0` and the `GROK_IMAGINE_IMAGE_2_0` constant.

## 1.5.1

### Patch Changes

- af0f8da: Prevent `AnthropicVertexClient` and `createAnthropicVertex` from emitting an unhandled promise rejection when `@anthropic-ai/vertex-sdk`'s eager Google ADC lookup fails before any request is made.

## 1.5.0

### Minor Changes

- 4589509: Add callable provider factories (`openai`, `createOpenAI`, `createOpenAICompatible`, `anthropic`,
  `createAnthropic`, `createAnthropicVertex`, `gemini`, `createGemini`, `grok`, `createGrok`,
  `mistral`, `createMistral`, `azure`, and `createAzureOpenAI`) across all six provider packages while
  preserving existing `<Provider>Client` classes and namespace exports.

## 1.4.5

### Patch Changes

- d9de736: Update upstream runtime dependencies within their current major versions:

  - Provider SDKs: `@anthropic-ai/sdk` 1.19, `@anthropic-ai/vertex-sdk` 1.2, and `openai` 7.72 for `@anvia/openai`, `@anvia/azure`, and `@anvia/grok`.
  - `@modelcontextprotocol/client` 2.5 and `undici` 8.14 for `@anvia/mcp`; `redis` 6.4, `@lancedb/lancedb` 0.42, `weaviate-client` 3.15.4, and `@zilliz/milvus2-sdk-node` 3.0.11 for the vector adapters.
  - `@anvia/lens` moves the OTLP exporters to `0.302.x` and `@opentelemetry/resources`, `sdk-logs`, and `sdk-trace` to 3.1.2.
  - `@anvia/react` and `@anvia/studio` pick up patch releases of Radix, Tiptap, `marked`, `tailwind-merge`, `@fontsource-variable/*`, and TanStack Router.
  - Raise the `@prisma/client` and `drizzle-orm` peer floors to `>=7.10.1` and `>=0.45.4`.

  `@anvia/langfuse` is intentionally unchanged: `@langfuse/otel@6.x` still requires the OpenTelemetry 2.x line, which caps `@opentelemetry/api` below 1.10.0, while the 3.x line requires 1.10.0 or newer.

## 1.4.4

### Patch Changes

- 86ce309: Raise the default Anthropic `max_tokens` from `1024` to a model-aware `16384` (capped by each model's `maxOutputTokens` and non-streaming threshold, with a `4096` fallback for unknown models), preserve `providerOptions.max_tokens` when `maxTokens` is omitted, strip `providerOptions.stream` from normalized request params, and transparently stream `completion()` calls through the strict SSE collector when `max_tokens` exceeds `@anthropic-ai/sdk`'s non-streaming threshold.

## 1.4.3

### Patch Changes

- 5035786: Add optional `forcedToolChoice` capability to `CompletionModelCapabilities`, fall back to `toolChoice: "auto"` in `extract()` (and LLM eval judges) when `forcedToolChoice === false`, and mark Claude 5.5 / Fable 5.1+ / Mythos 5.1+ Anthropic models with `forcedToolChoice: false`.

## 1.4.2

### Patch Changes

- a37f7d2: Fix eval judge temperature defaults, Anthropic temperature capability handling, extractor error diagnostics and 4xx retry behavior, and TypeScript 7 tuple mapping for `defineEvalSuite`:

  - Omit `temperature` by default in `runJudge()` (and add opt-in `temperature` to LLM judge metrics) so models that reject `temperature` work out of the box.
  - Add optional `temperature` capability validation to `CompletionModelCapabilities` and declare `temperature: false` on `AnthropicCompletionModel`, omitting `temperature` from Anthropic Messages request serialization.
  - Include the underlying cause message in `ExtractionError` and `EvalOutcome.fromError()`, skip retrying non-retryable 4xx HTTP errors in `extract()`, and classify provider API errors as `kind: "provider"`.
  - Keep `EvalCasesForMetrics` and `DefinedEvalSuite` tuple mapping homomorphic under both TypeScript 5.9 and TypeScript 7.

## 1.4.1

### Patch Changes

- 6f99473: Extract shared internal provider utilities into `@anvia/core/internal/provider`, decompose monolithic provider completion/decision modules into request, response, stream, and model-listing modules, align provider package structure and single-source-of-truth model controls, and guard against non-object responses in embedding, image generation, and transcription adapters.

## 1.4.0

### Minor Changes

- 4ca1e68: Align provider model ID types, context limits, and reasoning-effort controls with the latest vendor model lineups:

  - `@anvia/anthropic`: add `claude-fable-5-1`, `claude-fable-5-2`, `claude-mythos-5-1`, `claude-mythos-5-2`, `claude-haiku-5-5`, `claude-sonnet-5-5`, and `claude-opus-5-5` with 1M/128K context limits and effort controls.
  - `@anvia/openai`: add GPT-6/6.1/6.2 (`gpt-6-sol`, `gpt-6-luna`, `gpt-6.1-sol`, `gpt-6.1-terra`, `gpt-6.2-astra`, `gpt-6.2-astra-law`, `gpt-6.2-sol`, `gpt-5.6-cyber`, `gpt-6-cyber`, `gpt-6-rosalind`, `gpt-rosalind-research`, `gpt-daybreak-blue-latest`, `gpt-daybreak-red-latest`) and GPT-Image 2.5/2.6 (`gpt-image-2.5-*`, `gpt-image-2.6-*`) model IDs, context limits, and reasoning-effort controls.
  - `@anvia/gemini`: add `gemini-3.8-flash`, `gemini-4-argon`, `gemini-4-carbon`, `gemini-4-hydrogen`, and `gemini-4-neon`, plus `"xhigh"` thinking level support for `gemini-4-hydrogen` and `gemini-4-neon`.
  - `@anvia/grok`: add `GROK_4_7`, `grok-4.7`, and `grok-4.7-latest` with 500K context limits and `["low", "medium", "high", "xhigh"]` reasoning controls.
  - `@anvia/mistral`: add `mistral-large-4` and `mistral-large-4-0` with 1M context / 256K output limits.
  - `@anvia/jev`: add `JEV_PREVIEW` (`"jev-preview"`) to known decision model IDs.

### Patch Changes

- 59b308b: Update runtime dependencies to their latest compatible minor and patch releases.

## 1.3.0

### Minor Changes

- ad56366: Add Anthropic prompt caching. `client.completionModel({ modelId, promptCache: true })` places ephemeral cache breakpoints on the last tool definition, the system prompt and the last cacheable block of the conversation, so a later turn reads the input prefix from cache. `promptCache: { ttl: "1h" }` uses the extended cache. The same breakpoints are available for hand-built Messages params through `withAnthropicPromptCache(params, options)`, and the existing usage mapping already reports `cachedInputTokens` and `cacheCreationInputTokens`.

## 1.2.2

### Patch Changes

- cae22f9: Update runtime dependencies to their latest compatible minor and patch releases.

## 1.2.1

### Patch Changes

- 5487ec2: Fix failures when a conversation continues on another model provider.

  - Anthropic: reasoning produced by another provider is no longer replayed. Only signed thinking from Anthropic (or history with unknown origin) is sent, so OpenAI summaries, unsigned text and Gemini thought signatures no longer reach Anthropic as `thinking` blocks. Assistant turns left empty are omitted, and tool-call ids are made unique within a request.
  - Gemini: thought signatures from another provider are no longer sent as `thoughtSignature`.
  - OpenAI Responses (and Azure, which uses it): a tool call's `id` is left out when the turn came from another provider, such as Anthropic (`toolu_...`). `call_id` still links the result.
  - Studio: controls remembered from an earlier turn are kept only if the newly selected model offers them, so switching to a model without that control no longer fails with HTTP 400.

## 1.2.0

### Minor Changes

- 46e6f4f: Update upstream runtime dependencies to their latest releases, including `@anthropic-ai/sdk` and `@anthropic-ai/vertex-sdk` 1.x, `@mistralai/mistralai` 3.x and `@langfuse/otel` and `@langfuse/tracing` 6.x. The `zod` peer range is now `^4.6.7`. `@anvia/jev` adapts to `@typesafe-ai/sdk` 0.7, which no longer accepts a `null` state.

## 1.1.9

### Patch Changes

- 068e15c: Accept empty argument deltas for no-argument tools without weakening malformed or truncated tool argument validation.

## 1.1.8

### Patch Changes

- 8b1bd1a: Update runtime dependencies to the latest compatible minor and patch releases.

## 1.1.7

### Patch Changes

- a32e40c: Refresh package READMEs with concise product overviews, current quickstarts, and links to detailed guides. Publish the updated documentation on npm.

## 1.1.6

### Patch Changes

- a8a830b: Update `@anthropic-ai/sdk` to ^0.128.0 and `@anthropic-ai/vertex-sdk` to ^0.19.11.

## 1.1.5

### Patch Changes

- 96bb91d: Update upstream runtime dependencies: Anthropic SDK 0.126.0, Anthropic Vertex SDK 0.19.9, Google GenAI 2.23.0, OpenAI 7.18.0, Hugging Face Transformers 4.3.0, LanceDB 0.39.0, and the Studio router pin at 1.170.38. Workspace override pins for adm-zip, fast-uri, qs, js-yaml, and sharp move to their patched releases, and Vitest moves to 4.1.11 across the workspace.

## 1.1.4

### Patch Changes

- 8a873c8: Update upstream runtime dependencies and align SDK, React, and schema dependencies across the workspace. Update the browser image and host Playwright pins together to 1.63.0. Schema peers now require Zod ^4.6.5 and, for core's optional Valibot adapter, @valibot/to-json-schema ^1.8.0.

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

## 1.0.10

### Patch Changes

- Updated dependencies [2277090]
  - @anvia/core@1.0.10

## 1.0.9

### Patch Changes

- 68953da: Add typed completion model controls with provider-neutral reasoning effort support, Agent defaults,
  per-run overrides, Studio selectors and persistence, and normalized observability attributes.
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

- f29f2f6: Refresh upstream SDK and runtime dependencies to their latest supported releases.
  - @anvia/core@1.0.1

## 1.0.0

### Major Changes

- 4564d2f: Prepare the synchronized Anvia 1.0 release train.

### Patch Changes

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
- 475ae22: Replace process-local approval continuations and Studio-only questions with JSON-safe Agent
  interactions resumed through `generate()` or `stream()`. Add first-class question tools, explicit
  interaction response message parts, linked phase-local runs, suspension-aware nested composition,
  queued steering receipts, and eval responders. Upgrade the Client protocol to v3, unify React and
  Studio interaction handling, preserve suspensions through memory, traces, and resumable streams,
  and reject unresolved interaction parts at provider boundaries.
- a4bf9d2: Bind provider and local-model handles to explicit model IDs, make remote provider factories
  object-only, and introduce honest local loading and ownership boundaries.
- 3d2fd23: Replace message factories with strict JSON-safe structural messages, add canonical Core and UI
  parsers, move custom data validation to typed transports, and adopt the `anvia.client.v2` framed
  protocol. Make Client and Server calls object-only, make React transport-only with standalone
  completion state, and require canonical structural message requests in Studio.
- 45882ab: Refresh the built-in provider model IDs and context metadata for current OpenAI, Anthropic,
  Gemini, Grok, and Mistral models.
- 809d3b0: Finalize the 1.0 generation API around `generateCompletion`, `streamCompletion`, `generateImage`,
  `generateSpeech`, and `transcribe`, with one options object, `prompt` or `messages` completion
  input, schema-backed typed output, normalized result shapes, `providerOptions`, shared retries, and
  end-to-end cancellation. Move Agent retry defaults to Agent construction with explicit per-run
  inherit, disable, and replace behavior; make tool-call deltas automatic; nest stream terminal data
  under `final.result`; expose blocked and typed Agent results consistently through tools, pipelines,
  observers, React, and Studio; and rename audio-generation contracts to speech-generation.
- b363c93: Update upstream runtime dependencies and preserve compatibility with the latest Anthropic SDKs.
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

- 995add8: Refresh the built-in provider model IDs and context metadata for current OpenAI, Anthropic,
  Gemini, Grok, and Mistral models.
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

- 706b321: Preserve normalized and provider-native completion finish reasons across first-party adapters,
  identify output-limit truncation before structured parsing, rebuild Agent repairs from the original
  request with omitted or bounded text-only output, and log safe per-attempt retry diagnostics through
  named observer events.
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
- b363c93: Update upstream runtime dependencies and preserve compatibility with the latest Anthropic SDKs.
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

- Updated dependencies [4564d2f]
- Updated dependencies [4ab25bb]
  - @anvia/core@1.0.0-rc.0

## 0.5.1

### Patch Changes

- 615b767: Publish the updated upstream runtime dependencies.

## 0.5.0

### Minor Changes

- cf1dff7: Add model-aware context limits and provider-reported active context usage to completion responses,
  agent results, streams, persisted generation metadata, memory-backed agent sessions, React hooks,
  server UI streams, and a React context meter primitive.

## 0.4.1

### Patch Changes

- 693ce2a: Trace complete model inputs and nested agent generations in Langfuse with safe and full capture
  modes, consistent redaction, native prompt and time-to-first-token attributes, and reliable score
  queue flushing. Normalize provider token totals and expose mutually exclusive usage detail buckets
  for accurate cache- and reasoning-aware cost inference.

## 0.4.0

### Minor Changes

- fa8a398: Add first-class Google Vertex authentication options for Gemini and a dedicated Anthropic Vertex
  client with Application Default Credentials and custom Google authentication support.

## 0.3.16

### Patch Changes

- 2ae2087: Update upstream runtime dependencies for provider, vector store, observability, React UI,
  and Studio packages.

## 0.3.15

### Patch Changes

- 433f642: Simplify provider request and response object construction while preserving adapter behavior.

## 0.3.14

### Patch Changes

- 8f7ba97: Update upstream runtime dependencies for provider, vector, and observability adapters.

## 0.3.13

### Patch Changes

- 7326e6a: Update upstream runtime dependencies for provider, vector store, observability, and Studio packages.

## 0.3.12

### Patch Changes

- 32171dc: Add provider model-name types for autocomplete while preserving custom string model IDs.

## 0.3.11

### Patch Changes

- 0e33272: Update upstream runtime dependencies to their latest checked releases.

## 0.3.10

### Patch Changes

- 2559d04: Refresh upstream runtime dependencies and make pipeline construction schema-first.
- Updated dependencies [2559d04]
  - @anvia/core@0.7.1

## 0.3.9

### Patch Changes

- 94362c9: Move @anvia/core to peer dependencies for packages that expose or consume core types, preventing duplicate private-type incompatibilities in consumer apps.

## 0.3.8

### Patch Changes

- Updated dependencies [ef5e727]
  - @anvia/core@0.7.0

## 0.3.7

### Patch Changes

- ae9296f: Report Anthropic Messages streaming usage from message start and delta events.

## 0.3.6

### Patch Changes

- 3572881: Flatten package folders to the top-level `packages/*` workspace layout. This only updates repository layout metadata and does not change package behavior.

## 0.3.5

### Patch Changes

- Updated dependencies [e54aece]
  - @anvia/core@0.6.0

## 0.3.4

### Patch Changes

- 4c76d8d: Harden non-OpenAI provider response validation and package-local build scripts.

## 0.3.3

### Patch Changes

- Updated dependencies [4ab66c9]
  - @anvia/core@0.5.0

## 0.3.2

### Patch Changes

- 7eb7027: Update upstream wrapper dependencies to the latest available releases.

## 0.3.1

### Patch Changes

- c9728d4: Update upstream runtime dependencies to their latest compatible releases.

## 0.3.0

### Minor Changes

- e84d775: Clean up the `@anvia/core` public import surface by keeping common app-authoring APIs on the root export, moving advanced APIs to focused subpaths, and exposing runtime agent internals through `@anvia/core/internal/agent` for Anvia integration packages.

### Patch Changes

- Updated dependencies [e84d775]
  - @anvia/core@0.4.0

## 0.2.0

### Minor Changes

- 09c70f5: Add first-class multimodal tool result support.

  Tools can now return `ToolResultContent[]` directly, or use `ToolOutput.content(...)`, and agent execution will pass structured text/image tool results to model turns instead of JSON-stringifying them. Tool middleware, hooks, observers, stream events, and Studio transcript surfaces keep the existing display string while exposing optional structured result content.

  OpenAI Responses and Anthropic now serialize multimodal tool result images as provider-visible image blocks. Text-only provider fallbacks render image results as media-type placeholders instead of raw base64.

  Update provider and tracing wrapper dependencies to the latest checked upstream releases.

### Patch Changes

- Updated dependencies [09c70f5]
  - @anvia/core@0.3.0

## 0.1.10

### Patch Changes

- 49e43a3: Update upstream runtime dependencies for Anthropic, Gemini, OpenAI, and Studio.

## 0.1.9

### Patch Changes

- 896ae21: Update upstream provider and runtime dependencies.

## 0.1.8

### Patch Changes

- 1ad360d: Fix Anthropic-compatible streaming tool inputs and update provider dependencies.
