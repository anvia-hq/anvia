import type { CompletionModelControls } from "@anvia/core/completion";
import * as grokNamespace from "./grok/index";
import { createDefaultGrokProvider, type GrokProvider } from "./grok/provider";

type _GrokClient = grokNamespace.GrokClient;
type _GrokClientOptions = grokNamespace.GrokClientOptions;
type _GrokCompletionModelHandle<
  Controls extends CompletionModelControls = CompletionModelControls,
> = grokNamespace.GrokCompletionModelHandle<Controls>;
type _GrokCompletionModelOptions<
  ModelId extends grokNamespace.GrokCompletionModelId = grokNamespace.GrokCompletionModelId,
  Controls extends CompletionModelControls = grokNamespace.GrokControlsFor<ModelId>,
> = grokNamespace.GrokCompletionModelOptions<ModelId, Controls>;
type _GrokControlsFor<ModelId extends grokNamespace.GrokCompletionModelId> =
  grokNamespace.GrokControlsFor<ModelId>;
type _GrokReasoningControls = grokNamespace.GrokReasoningControls;
type _GrokReasoningEffort = grokNamespace.GrokReasoningEffort;
type _GrokImageGenerationModelHandle = grokNamespace.GrokImageGenerationModelHandle;
type _GrokImageGenerationModelOptions = grokNamespace.GrokImageGenerationModelOptions;
type _GrokSpeechGenerationModelHandle = grokNamespace.GrokSpeechGenerationModelHandle;
type _GrokTranscriptionModelHandle = grokNamespace.GrokTranscriptionModelHandle;
type _GrokCompletionModelId = grokNamespace.GrokCompletionModelId;
type _GrokImageGenerationModelId = grokNamespace.GrokImageGenerationModelId;
type _KnownGrokCompletionModelId = grokNamespace.KnownGrokCompletionModelId;
type _KnownGrokImageGenerationModelId = grokNamespace.KnownGrokImageGenerationModelId;
type _GrokFileSearchOptions = grokNamespace.GrokFileSearchOptions;
type _GrokMcpOptions = grokNamespace.GrokMcpOptions;
type _GrokProviderTool = grokNamespace.GrokProviderTool;
type _GrokWebSearchOptions = grokNamespace.GrokWebSearchOptions;
type _GrokXSearchOptions = grokNamespace.GrokXSearchOptions;
type _GrokProvider = grokNamespace.GrokProvider;
type _GrokProviderOptions = grokNamespace.GrokProviderOptions;
type _GrokProviderCompletionModelOptions<
  ModelId extends grokNamespace.GrokCompletionModelId = grokNamespace.GrokCompletionModelId,
  Controls extends CompletionModelControls = grokNamespace.GrokControlsFor<ModelId>,
> = grokNamespace.GrokProviderCompletionModelOptions<ModelId, Controls>;
type _GrokProviderVariantModelOptions<
  ModelId extends grokNamespace.GrokCompletionModelId = grokNamespace.GrokCompletionModelId,
  Controls extends CompletionModelControls = grokNamespace.GrokControlsFor<ModelId>,
> = grokNamespace.GrokProviderVariantModelOptions<ModelId, Controls>;

/** Default callable Grok provider backed by `XAI_API_KEY`, preserving namespace exports. */
export type GrokDefaultProvider = GrokProvider & typeof grokNamespace;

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

/** Default callable Grok provider reading `XAI_API_KEY` and optional `XAI_BASE_URL` lazily. */
export const grok: GrokDefaultProvider = attachReadonlyNamespace(
  createDefaultGrokProvider(),
  grokNamespace,
);

export namespace grok {
  export type GrokClient = _GrokClient;
  export type GrokClientOptions = _GrokClientOptions;
  export type GrokCompletionModelHandle<
    Controls extends CompletionModelControls = CompletionModelControls,
  > = _GrokCompletionModelHandle<Controls>;
  export type GrokCompletionModelOptions<
    ModelId extends _GrokCompletionModelId = _GrokCompletionModelId,
    Controls extends CompletionModelControls = _GrokControlsFor<ModelId>,
  > = _GrokCompletionModelOptions<ModelId, Controls>;
  export type GrokControlsFor<ModelId extends _GrokCompletionModelId> = _GrokControlsFor<ModelId>;
  export type GrokReasoningControls = _GrokReasoningControls;
  export type GrokReasoningEffort = _GrokReasoningEffort;
  export type GrokImageGenerationModelHandle = _GrokImageGenerationModelHandle;
  export type GrokImageGenerationModelOptions = _GrokImageGenerationModelOptions;
  export type GrokSpeechGenerationModelHandle = _GrokSpeechGenerationModelHandle;
  export type GrokTranscriptionModelHandle = _GrokTranscriptionModelHandle;
  export type GrokCompletionModelId = _GrokCompletionModelId;
  export type GrokImageGenerationModelId = _GrokImageGenerationModelId;
  export type KnownGrokCompletionModelId = _KnownGrokCompletionModelId;
  export type KnownGrokImageGenerationModelId = _KnownGrokImageGenerationModelId;
  export type GrokFileSearchOptions = _GrokFileSearchOptions;
  export type GrokMcpOptions = _GrokMcpOptions;
  export type GrokProviderTool = _GrokProviderTool;
  export type GrokWebSearchOptions = _GrokWebSearchOptions;
  export type GrokXSearchOptions = _GrokXSearchOptions;
  export type GrokProvider = _GrokProvider;
  export type GrokProviderOptions = _GrokProviderOptions;
  export type GrokProviderCompletionModelOptions<
    ModelId extends _GrokCompletionModelId = _GrokCompletionModelId,
    Controls extends CompletionModelControls = _GrokControlsFor<ModelId>,
  > = _GrokProviderCompletionModelOptions<ModelId, Controls>;
  export type GrokProviderVariantModelOptions<
    ModelId extends _GrokCompletionModelId = _GrokCompletionModelId,
    Controls extends CompletionModelControls = _GrokControlsFor<ModelId>,
  > = _GrokProviderVariantModelOptions<ModelId, Controls>;
}

export * from "./grok/index";
