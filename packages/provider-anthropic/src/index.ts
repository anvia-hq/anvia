import type { CompletionModelControls } from "@anvia/core/completion";
import * as anthropicNamespace from "./anthropic/index";
import { createDefaultAnthropicProvider, type AnthropicProvider } from "./anthropic/provider";

type _AnthropicClient = anthropicNamespace.AnthropicClient;
type _AnthropicClientOptions = anthropicNamespace.AnthropicClientOptions;
type _AnthropicCompletionModelHandle<
  Controls extends CompletionModelControls = CompletionModelControls,
> = anthropicNamespace.AnthropicCompletionModelHandle<Controls>;
type _AnthropicCompletionModelOptions<
  ModelId extends anthropicNamespace.AnthropicCompletionModelId =
    anthropicNamespace.AnthropicCompletionModelId,
  Controls extends CompletionModelControls = anthropicNamespace.AnthropicControlsFor<ModelId>,
> = anthropicNamespace.AnthropicCompletionModelOptions<ModelId, Controls>;
type _AnthropicControlsFor<ModelId extends anthropicNamespace.AnthropicCompletionModelId> =
  anthropicNamespace.AnthropicControlsFor<ModelId>;
type _AnthropicReasoningControls = anthropicNamespace.AnthropicReasoningControls;
type _AnthropicReasoningEffort = anthropicNamespace.AnthropicReasoningEffort;
type _AnthropicCompletionModelId = anthropicNamespace.AnthropicCompletionModelId;
type _KnownAnthropicCompletionModelId = anthropicNamespace.KnownAnthropicCompletionModelId;
type _AnthropicPromptCacheOptions = anthropicNamespace.AnthropicPromptCacheOptions;
type _AnthropicPromptCacheSettings = anthropicNamespace.AnthropicPromptCacheSettings;
type _AnthropicPromptCacheTtl = anthropicNamespace.AnthropicPromptCacheTtl;
type _AnthropicVertexClient = anthropicNamespace.AnthropicVertexClient;
type _AnthropicVertexClientOptions = anthropicNamespace.AnthropicVertexClientOptions;
type _AnthropicVertexCompletionModelHandle<
  Controls extends CompletionModelControls = CompletionModelControls,
> = anthropicNamespace.AnthropicVertexCompletionModelHandle<Controls>;
type _AnthropicVertexCompletionModelOptions<
  ModelId extends anthropicNamespace.AnthropicCompletionModelId =
    anthropicNamespace.AnthropicCompletionModelId,
  Controls extends CompletionModelControls = anthropicNamespace.AnthropicControlsFor<ModelId>,
> = anthropicNamespace.AnthropicVertexCompletionModelOptions<ModelId, Controls>;
type _AnthropicProvider = anthropicNamespace.AnthropicProvider;
type _AnthropicProviderOptions = anthropicNamespace.AnthropicProviderOptions;
type _AnthropicProviderCompletionModelOptions<
  ModelId extends anthropicNamespace.AnthropicCompletionModelId =
    anthropicNamespace.AnthropicCompletionModelId,
  Controls extends CompletionModelControls = anthropicNamespace.AnthropicControlsFor<ModelId>,
> = anthropicNamespace.AnthropicProviderCompletionModelOptions<ModelId, Controls>;
type _AnthropicVertexProvider = anthropicNamespace.AnthropicVertexProvider;

/** Default callable Anthropic provider backed by `ANTHROPIC_API_KEY`, preserving namespace exports. */
export type AnthropicDefaultProvider = AnthropicProvider & typeof anthropicNamespace;

function attachReadonlyNamespace<Target extends object, Namespace extends Record<string, unknown>>(
  target: Target,
  namespace: Namespace,
): Target & Namespace {
  for (const [key, value] of Object.entries(namespace)) {
    if (key in target) {
      continue;
    }

    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      writable: false,
      configurable: false,
    });
  }

  return target as Target & Namespace;
}

/** Default callable Anthropic provider reading `ANTHROPIC_API_KEY` and optional `ANTHROPIC_BASE_URL` lazily. */
export const anthropic: AnthropicDefaultProvider = attachReadonlyNamespace(
  createDefaultAnthropicProvider(),
  anthropicNamespace,
);

export namespace anthropic {
  export type AnthropicClient = _AnthropicClient;
  export type AnthropicClientOptions = _AnthropicClientOptions;
  export type AnthropicCompletionModelHandle<
    Controls extends CompletionModelControls = CompletionModelControls,
  > = _AnthropicCompletionModelHandle<Controls>;
  export type AnthropicCompletionModelOptions<
    ModelId extends _AnthropicCompletionModelId = _AnthropicCompletionModelId,
    Controls extends CompletionModelControls = _AnthropicControlsFor<ModelId>,
  > = _AnthropicCompletionModelOptions<ModelId, Controls>;
  export type AnthropicControlsFor<ModelId extends _AnthropicCompletionModelId> =
    _AnthropicControlsFor<ModelId>;
  export type AnthropicReasoningControls = _AnthropicReasoningControls;
  export type AnthropicReasoningEffort = _AnthropicReasoningEffort;
  export type AnthropicCompletionModelId = _AnthropicCompletionModelId;
  export type KnownAnthropicCompletionModelId = _KnownAnthropicCompletionModelId;
  export type AnthropicPromptCacheOptions = _AnthropicPromptCacheOptions;
  export type AnthropicPromptCacheSettings = _AnthropicPromptCacheSettings;
  export type AnthropicPromptCacheTtl = _AnthropicPromptCacheTtl;
  export type AnthropicVertexClient = _AnthropicVertexClient;
  export type AnthropicVertexClientOptions = _AnthropicVertexClientOptions;
  export type AnthropicVertexCompletionModelHandle<
    Controls extends CompletionModelControls = CompletionModelControls,
  > = _AnthropicVertexCompletionModelHandle<Controls>;
  export type AnthropicVertexCompletionModelOptions<
    ModelId extends _AnthropicCompletionModelId = _AnthropicCompletionModelId,
    Controls extends CompletionModelControls = _AnthropicControlsFor<ModelId>,
  > = _AnthropicVertexCompletionModelOptions<ModelId, Controls>;
  export type AnthropicProvider = _AnthropicProvider;
  export type AnthropicProviderOptions = _AnthropicProviderOptions;
  export type AnthropicProviderCompletionModelOptions<
    ModelId extends _AnthropicCompletionModelId = _AnthropicCompletionModelId,
    Controls extends CompletionModelControls = _AnthropicControlsFor<ModelId>,
  > = _AnthropicProviderCompletionModelOptions<ModelId, Controls>;
  export type AnthropicVertexProvider = _AnthropicVertexProvider;
}

export * from "./anthropic/index";
