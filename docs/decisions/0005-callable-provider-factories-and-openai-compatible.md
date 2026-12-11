# 0005: Callable provider factories and OpenAI-compatible provider helper

Status: Accepted.

## Context

Constructing a model in Anvia today requires three explicit steps—instantiating a provider client,
wiring credentials manually, and calling a modality factory method:

```ts
const client = new OpenAIClient({ apiKey: process.env.OPENAI_API_KEY ?? "" });
const model = client.completionModel({ modelId: "gpt-6-luna", api: "responses" });
const agent = new Agent({ id: "agent", model });
```

This is explicit and testable, but verbose for everyday scripts, cookbooks, and multi-provider
applications. At the same time, users connecting to third-party OpenAI-compatible servers
(OpenRouter, Ollama, LM Studio, DeepSeek, Groq, Together, vLLM, LiteLLM) currently have to reuse
`OpenAIClient` with a custom `baseUrl`, which:

- hardcodes `model.provider` to `"openai"` in traces, observability, and Studio;
- rejects keyless local servers (such as Ollama and LM Studio) via `requireApiKey`;
- applies OpenAI-specific model tables (`OPENAI_COMPLETION_MODEL_CONTEXT_LIMITS` and
  `openAIControlsForModel`) to non-OpenAI model IDs.

We evaluated Vercel AI SDK-style string model identifiers (`model: "openai/gpt-6-luna"`), which
work either by proxying strings to a hosted gateway or by resolving against a global provider
registry. Anvia's architecture imposes several constraints that make callable provider factories a
better fit:

1. `@anvia/core` intentionally has zero vendor SDK dependencies.
2. `new Agent({ model, controls })` validates `controls` synchronously against `model.controls`, and
   `agent.stream(...)` checks `model.capabilities.streaming` synchronously.
3. Provider packages infer model-specific control types (such as `OpenAIControlsFor<"gpt-6-luna">`
   and `AnthropicControlsFor<ModelId>`) at compile time.
4. Major releases are prohibited (`AGENTS.md`); public package APIs must remain backwards compatible
   and ship as `minor` releases.

## Decision

Introduce **callable provider factories** (`openai("gpt-6-luna")` and `createOpenAI(...)`) across
Anvia provider packages, plus a dedicated **`createOpenAICompatible(...)`** factory in
`@anvia/openai` for OpenAI-compatible gateways and local servers.

### 1. Zero changes to `@anvia/core`

Callable providers live purely inside provider packages and return the exact same
`CompletionModel`, `EmbeddingModel`, `ImageGenerationModel`, `SpeechGenerationModel`,
`TranscriptionModel`, and `DecisionModel` handles that `<Provider>Client` returns today. `Agent`,
`generateCompletion`, `streamCompletion`, `@anvia/durable`, and `@anvia/studio` work unchanged.

### 2. Callable provider surface (`<provider>` + `create<Provider>`)

Each provider package exports:

- A **factory function** (`createOpenAI`, `createAnthropic`, `createGemini`, `createGrok`,
  `createMistral`, `createAzureOpenAI`) that accepts client options and returns a callable provider
  function with modality methods attached.
- A **default lazy callable instance** (`openai`, `anthropic`, `gemini`, `grok`, `mistral`,
  `azure`) that resolves credentials from standard environment variables on first use.

Example user API for `@anvia/openai`:

```ts
import { Agent, embedText, generateImage } from "@anvia/core";
import { createOpenAI, openai } from "@anvia/openai";

// Default env-backed provider (reads OPENAI_API_KEY, optional OPENAI_BASE_URL)
const agent = new Agent({
  id: "assistant",
  model: openai("gpt-6-luna"),
  controls: { reasoningEffort: "high" },
});

// Explicit API variant or per-model options
openai("gpt-6-luna", { api: "responses" });
openai.responses("gpt-6-luna");
openai.chat("gpt-6-luna");

// Other modalities on the same callable object
await embedText({ model: openai.embedding("text-embedding-3-small"), text: "hello" });
await generateImage({ model: openai.image("gpt-image-2"), prompt: "A cabin in snow" });
openai.speech("gpt-4o-mini-tts");
openai.transcription("gpt-transcribe");
openai.decision("gpt-6-luna");
await openai.listModels();

// Custom credentials, proxy, multi-tenant, or injected SDK client
const tenantOpenAI = createOpenAI({
  apiKey: tenant.apiKey,
  baseUrl: "https://proxy.example.com/v1",
  headers: { "x-tenant-id": tenant.id },
});
const tenantModel = tenantOpenAI("gpt-6-luna");
```

#### Modality methods per provider

| Package            | Exports                                                 | Callable & attached methods                                                                                             | Default env vars                                                          |
| :----------------- | :------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------ |
| `@anvia/openai`    | `openai`, `createOpenAI`, `createOpenAICompatible`      | `fn(id, opts?)`, `.chat`, `.responses`, `.embedding`, `.image`, `.speech`, `.transcription`, `.decision`, `.listModels` | `OPENAI_API_KEY`, `OPENAI_BASE_URL`                                       |
| `@anvia/anthropic` | `anthropic`, `createAnthropic`, `createAnthropicVertex` | `fn(id, opts?)`, `.listModels`                                                                                          | `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`                                 |
| `@anvia/gemini`    | `gemini`, `createGemini`                                | `fn(id, opts?)`, `.embedding`, `.image`, `.transcription`, `.listModels`                                                | `GEMINI_API_KEY` (fallback `GOOGLE_API_KEY`)                              |
| `@anvia/grok`      | `grok`, `createGrok`                                    | `fn(id, opts?)`, `.chat`, `.responses`, `.image`, `.speech`, `.transcription`, `.listModels`, `.tools`                  | `XAI_API_KEY`, `XAI_BASE_URL`                                             |
| `@anvia/mistral`   | `mistral`, `createMistral`                              | `fn(id, opts?)`, `.embedding`, `.ocr`, `.listModels`                                                                    | `MISTRAL_API_KEY`, `MISTRAL_BASE_URL`                                     |
| `@anvia/azure`     | `azure`, `createAzureOpenAI`                            | `fn(id, opts?)`, `.chat`, `.responses`, `.embedding`, `.image`, `.speech`, `.transcription`, `.listModels`              | `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_ENDPOINT` / `AZURE_OPENAI_BASE_URL` |

#### Lazy environment resolution and caching

- Importing a default provider (`import { openai } from "@anvia/openai"`) MUST NOT read environment
  variables or throw at module evaluation time.
- The default callable resolves `process.env` lazily when a model or `listModels()` is invoked,
  safely guarding against environments where `process` is undefined (browsers, edge workers).
- The underlying `<Provider>Client` is cached keyed by the resolved `(apiKey, baseUrl)` tuple so
  repeated `openai("gpt-6-luna")` calls reuse the same SDK client while test suites that mutate
  `process.env` never receive stale credentials.
- In `create<Provider>(options?)`, omitting `apiKey` falls back to the provider's standard
  environment variable; passing an explicit empty/blank string still throws via `requireApiKey`.
  Injected `{ client }` options keep the existing mutual-exclusion checks.

#### Type safety

Callable signatures preserve the exact `const ModelId` generic inference used on `<Provider>Client`
so IDE autocomplete and `controls` narrowing (e.g., `OpenAIControlsFor<"gpt-6-luna">`) behave
identically:

```ts
export type OpenAIProviderCompletionModelOptions<
  ModelId extends OpenAICompletionModelId = OpenAICompletionModelId,
  Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
> = Omit<OpenAICompletionModelOptions<ModelId, Controls>, "modelId">;

export interface OpenAIProvider {
  <
    const ModelId extends OpenAICompletionModelId,
    const Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: OpenAIProviderCompletionModelOptions<ModelId, Controls>,
  ): OpenAICompletionModel<Controls>;
  // ...modality methods
}
```

#### Backwards compatibility with existing exports

- All existing class exports (`OpenAIClient`, `AnthropicClient`, etc.) and constants remain
  supported and unchanged.
- Today, each provider package's `src/index.ts` re-exports a namespace (`export * as openai from
"./openai/index"`). To avoid a breaking change for callers who accessed `openai.OpenAIClient` or
  `openai.GPT_6_LUNA`, the default callable export will attach the existing namespace exports as
  read-only properties on the callable object (none of which collide with the modality methods).

### 3. `createOpenAICompatible` in `@anvia/openai`

Export `createOpenAICompatible` from `@anvia/openai` for third-party gateways and local servers
that speak the OpenAI wire protocol:

```ts
import { Agent, embedText } from "@anvia/core";
import { createOpenAICompatible } from "@anvia/openai";

const openrouter = createOpenAICompatible({
  name: "openrouter",
  baseUrl: "https://openrouter.ai/api/v1",
  apiKey: process.env.OPENROUTER_API_KEY,
  headers: {
    "HTTP-Referer": "https://myapp.com",
    "X-Title": "My App",
  },
});

const ollama = createOpenAICompatible({
  name: "ollama",
  baseUrl: "http://localhost:11434/v1",
});

const agent = new Agent({
  id: "assistant",
  model: openrouter("openai/gpt-6-luna"),
});

const localAgent = new Agent({
  id: "local",
  model: ollama("qwen3:32b"),
});

await embedText({
  model: ollama.embedding("nomic-embed-text"),
  text: "hello world",
});
```

Key behavioral differences from `createOpenAI`:

1. **Custom `name` (required):** Non-empty provider identifier stamped onto `model.provider` and
   `traceRequest()` output so observability traces, error messages, and Studio reflect the real
   upstream (e.g. `"openrouter"`, `"ollama"`, `"deepseek"`) instead of `"openai"`.
2. **Optional `apiKey`:** When omitted, the underlying OpenAI SDK client is initialized without
   requiring a secret (using a non-empty placeholder or stripping empty auth headers) so local
   servers like Ollama, LM Studio, and vLLM work out of the box.
3. **Chat Completions by default:** Defaults to `api: "chat"`, with optional `api: "responses"` at
   the provider or per-model level for gateways that implement the Responses API.
4. **No OpenAI model-table assumptions:** Does not attach OpenAI `contextLimits` or
   `openAIControlsForModel` heuristics to arbitrary third-party model IDs. Callers may supply
   explicit `capabilities` overrides at provider or model creation time, and explicit
   `contextLimits` or `controls` at model creation time.
5. **Typed model IDs when desired:** Supports an optional type parameter
   `createOpenAICompatible<ModelId extends string = string>(options)` for teams that want compile-
   time autocomplete over their own allowlisted model list.
6. **URL validation:** Validates `baseUrl` as a well-formed `http:` or `https:` URL (allowing plain
   `http:` for local/private hosts like `localhost` or LAN vLLM servers, rejecting malformed URLs).

### 4. Default wire API and rollout scope

- **Default wire API:** `openai(...)`, `createOpenAI()(...)`, `azure(...)`, `createAzureOpenAI()(...)`,
  `grok(...)`, and `createGrok()(...)` default to `api: "responses"`, with explicit `.chat(...)`
  and `.responses(...)` shorthands (and `{ api: "chat" | "responses" }` option). Existing
  `<Provider>Client.completionModel(...)` methods keep their existing default (`"chat"`) for
  backwards compatibility.
- **Single-pass rollout across all six providers:** Implement `createOpenAI`, `openai`, and
  `createOpenAICompatible` in `@anvia/openai`, and matching `create<Provider>` + callable
  `<provider>` exports across `@anvia/anthropic`, `@anvia/gemini`, `@anvia/grok`, `@anvia/mistral`,
  and `@anvia/azure`.

## Alternatives Considered

- **Global `ModelRegistry` + `"openai/gpt-6-luna"` strings in `@anvia/core`:** Rejected as the
  primary ergonomics layer because it introduces global mutable state, startup registration
  boilerplate, and test-isolation hazards while offering little advantage over
  `openai("gpt-6-luna")`. A registry can still be layered on top later without conflicting with
  callable providers.
- **Built-in HTTP gateway fallback in `@anvia/core` (Vercel AI SDK default):** Rejected because
  Anvia does not operate a mandatory hosted gateway and keeps `@anvia/core` neutral with respect to
  hosted infrastructure.
- **Dynamic `import("@anvia/openai")` auto-loader:** Rejected because dynamic imports are
  asynchronous (incompatible with synchronous `Agent` construction validation and `agent.stream()`
  capability checks) and unreliable across bundlers and edge runtimes.
- **Separate `@anvia/openai-compatible` package in Phase 1:** Deferred in favor of exporting
  `createOpenAICompatible` from `@anvia/openai` so users do not need an extra package or duplicate
  adapter wiring. If desired later, a thin `@anvia/openai-compatible` package can re-export it with
  no breaking change.

## Consequences

- Switching between providers becomes a single-line change (`openai("gpt-6-luna")` to
  `anthropic("claude-sonnet-4-5")` or `openrouter("openai/gpt-6-luna")`) with zero boilerplate and
  zero changes to `@anvia/core`.
- Compile-time inference for `controls` and known model IDs is fully preserved.
- Existing `<Provider>Client` classes and `export * as <provider>` namespace consumers continue to
  work without a breaking release.
- OpenAI-compatible gateways and local inference servers get first-class tracing identity,
  keyless local support, and clean capability/control handling.
