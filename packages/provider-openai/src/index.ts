import type { CompletionModelControls, NoCompletionModelControls } from "@anvia/core/completion";
import * as openaiNamespace from "./openai/index";
import { createDefaultOpenAIProvider, type OpenAIProvider } from "./openai/provider";

type _OpenAIClient = openaiNamespace.OpenAIClient;
type _OpenAIClientOptions = openaiNamespace.OpenAIClientOptions;
type _OpenAICompletionModel<Controls extends CompletionModelControls = CompletionModelControls> =
  openaiNamespace.OpenAICompletionModel<Controls>;
type _OpenAICompletionModelHandle<
  Controls extends CompletionModelControls = CompletionModelControls,
> = openaiNamespace.OpenAICompletionModelHandle<Controls>;
type _OpenAICompletionModelOptions<
  ModelId extends openaiNamespace.OpenAICompletionModelId = openaiNamespace.OpenAICompletionModelId,
  Controls extends CompletionModelControls = openaiNamespace.OpenAIControlsFor<ModelId>,
> = openaiNamespace.OpenAICompletionModelOptions<ModelId, Controls>;
type _OpenAIDecisionModelHandle = openaiNamespace.OpenAIDecisionModelHandle;
type _OpenAIDecisionModelOptions = openaiNamespace.OpenAIDecisionModelOptions;
type _OpenAIEmbeddingModelHandle = openaiNamespace.OpenAIEmbeddingModelHandle;
type _OpenAIEmbeddingModelOptions = openaiNamespace.OpenAIEmbeddingModelOptions;
type _OpenAIImageGenerationModelHandle = openaiNamespace.OpenAIImageGenerationModelHandle;
type _OpenAIImageGenerationModelOptions = openaiNamespace.OpenAIImageGenerationModelOptions;
type _OpenAISpeechGenerationModelHandle = openaiNamespace.OpenAISpeechGenerationModelHandle;
type _OpenAISpeechGenerationModelOptions = openaiNamespace.OpenAISpeechGenerationModelOptions;
type _OpenAITranscriptionModelHandle = openaiNamespace.OpenAITranscriptionModelHandle;
type _OpenAITranscriptionModelOptions = openaiNamespace.OpenAITranscriptionModelOptions;
type _OpenAIControlsFor<ModelId extends openaiNamespace.OpenAICompletionModelId> =
  openaiNamespace.OpenAIControlsFor<ModelId>;
type _OpenAIReasoningControls = openaiNamespace.OpenAIReasoningControls;
type _OpenAIReasoningEffort = openaiNamespace.OpenAIReasoningEffort;
type _KnownOpenAICompletionModelId = openaiNamespace.KnownOpenAICompletionModelId;
type _KnownOpenAIDecisionModelId = openaiNamespace.KnownOpenAIDecisionModelId;
type _KnownOpenAIEmbeddingModelId = openaiNamespace.KnownOpenAIEmbeddingModelId;
type _KnownOpenAIImageGenerationModelId = openaiNamespace.KnownOpenAIImageGenerationModelId;
type _KnownOpenAISpeechGenerationModelId = openaiNamespace.KnownOpenAISpeechGenerationModelId;
type _KnownOpenAITranscriptionModelId = openaiNamespace.KnownOpenAITranscriptionModelId;
type _OpenAICompletionModelId = openaiNamespace.OpenAICompletionModelId;
type _OpenAIDecisionModelId = openaiNamespace.OpenAIDecisionModelId;
type _OpenAIEmbeddingModelId = openaiNamespace.OpenAIEmbeddingModelId;
type _OpenAIImageGenerationModelId = openaiNamespace.OpenAIImageGenerationModelId;
type _OpenAISpeechGenerationModelId = openaiNamespace.OpenAISpeechGenerationModelId;
type _OpenAITranscriptionModelId = openaiNamespace.OpenAITranscriptionModelId;
type _OpenAIProvider = openaiNamespace.OpenAIProvider;
type _OpenAIProviderOptions = openaiNamespace.OpenAIProviderOptions;
type _OpenAIProviderCompletionModelOptions<
  ModelId extends openaiNamespace.OpenAICompletionModelId = openaiNamespace.OpenAICompletionModelId,
  Controls extends CompletionModelControls = openaiNamespace.OpenAIControlsFor<ModelId>,
> = openaiNamespace.OpenAIProviderCompletionModelOptions<ModelId, Controls>;
type _OpenAIProviderVariantModelOptions<
  ModelId extends openaiNamespace.OpenAICompletionModelId = openaiNamespace.OpenAICompletionModelId,
  Controls extends CompletionModelControls = openaiNamespace.OpenAIControlsFor<ModelId>,
> = openaiNamespace.OpenAIProviderVariantModelOptions<ModelId, Controls>;
type _OpenAIProviderEmbeddingModelOptions = openaiNamespace.OpenAIProviderEmbeddingModelOptions;
type _OpenAICompatibleProvider<ModelId extends string = string> =
  openaiNamespace.OpenAICompatibleProvider<ModelId>;
type _OpenAICompatibleProviderOptions = openaiNamespace.OpenAICompatibleProviderOptions;
type _OpenAICompatibleModelOptions<
  Controls extends CompletionModelControls = NoCompletionModelControls,
> = openaiNamespace.OpenAICompatibleModelOptions<Controls>;
type _OpenAICompatibleVariantModelOptions<
  Controls extends CompletionModelControls = NoCompletionModelControls,
> = openaiNamespace.OpenAICompatibleVariantModelOptions<Controls>;

/** Default callable OpenAI provider backed by `OPENAI_API_KEY`, preserving namespace exports. */
export type OpenAIDefaultProvider = OpenAIProvider & typeof openaiNamespace;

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

/** Default callable OpenAI provider reading `OPENAI_API_KEY` and optional `OPENAI_BASE_URL` lazily. */
export const openai: OpenAIDefaultProvider = attachReadonlyNamespace(
  createDefaultOpenAIProvider(),
  openaiNamespace,
);

export namespace openai {
  export type OpenAIClient = _OpenAIClient;
  export type OpenAIClientOptions = _OpenAIClientOptions;
  export type OpenAICompletionModel<
    Controls extends CompletionModelControls = CompletionModelControls,
  > = _OpenAICompletionModel<Controls>;
  export type OpenAICompletionModelHandle<
    Controls extends CompletionModelControls = CompletionModelControls,
  > = _OpenAICompletionModelHandle<Controls>;
  export type OpenAICompletionModelOptions<
    ModelId extends _OpenAICompletionModelId = _OpenAICompletionModelId,
    Controls extends CompletionModelControls = _OpenAIControlsFor<ModelId>,
  > = _OpenAICompletionModelOptions<ModelId, Controls>;
  export type OpenAIDecisionModelHandle = _OpenAIDecisionModelHandle;
  export type OpenAIDecisionModelOptions = _OpenAIDecisionModelOptions;
  export type OpenAIEmbeddingModelHandle = _OpenAIEmbeddingModelHandle;
  export type OpenAIEmbeddingModelOptions = _OpenAIEmbeddingModelOptions;
  export type OpenAIImageGenerationModelHandle = _OpenAIImageGenerationModelHandle;
  export type OpenAIImageGenerationModelOptions = _OpenAIImageGenerationModelOptions;
  export type OpenAISpeechGenerationModelHandle = _OpenAISpeechGenerationModelHandle;
  export type OpenAISpeechGenerationModelOptions = _OpenAISpeechGenerationModelOptions;
  export type OpenAITranscriptionModelHandle = _OpenAITranscriptionModelHandle;
  export type OpenAITranscriptionModelOptions = _OpenAITranscriptionModelOptions;
  export type OpenAIControlsFor<ModelId extends _OpenAICompletionModelId> =
    _OpenAIControlsFor<ModelId>;
  export type OpenAIReasoningControls = _OpenAIReasoningControls;
  export type OpenAIReasoningEffort = _OpenAIReasoningEffort;
  export type KnownOpenAICompletionModelId = _KnownOpenAICompletionModelId;
  export type KnownOpenAIDecisionModelId = _KnownOpenAIDecisionModelId;
  export type KnownOpenAIEmbeddingModelId = _KnownOpenAIEmbeddingModelId;
  export type KnownOpenAIImageGenerationModelId = _KnownOpenAIImageGenerationModelId;
  export type KnownOpenAISpeechGenerationModelId = _KnownOpenAISpeechGenerationModelId;
  export type KnownOpenAITranscriptionModelId = _KnownOpenAITranscriptionModelId;
  export type OpenAICompletionModelId = _OpenAICompletionModelId;
  export type OpenAIDecisionModelId = _OpenAIDecisionModelId;
  export type OpenAIEmbeddingModelId = _OpenAIEmbeddingModelId;
  export type OpenAIImageGenerationModelId = _OpenAIImageGenerationModelId;
  export type OpenAISpeechGenerationModelId = _OpenAISpeechGenerationModelId;
  export type OpenAITranscriptionModelId = _OpenAITranscriptionModelId;
  export type OpenAIProvider = _OpenAIProvider;
  export type OpenAIProviderOptions = _OpenAIProviderOptions;
  export type OpenAIProviderCompletionModelOptions<
    ModelId extends _OpenAICompletionModelId = _OpenAICompletionModelId,
    Controls extends CompletionModelControls = _OpenAIControlsFor<ModelId>,
  > = _OpenAIProviderCompletionModelOptions<ModelId, Controls>;
  export type OpenAIProviderVariantModelOptions<
    ModelId extends _OpenAICompletionModelId = _OpenAICompletionModelId,
    Controls extends CompletionModelControls = _OpenAIControlsFor<ModelId>,
  > = _OpenAIProviderVariantModelOptions<ModelId, Controls>;
  export type OpenAIProviderEmbeddingModelOptions = _OpenAIProviderEmbeddingModelOptions;
  export type OpenAICompatibleProvider<ModelId extends string = string> =
    _OpenAICompatibleProvider<ModelId>;
  export type OpenAICompatibleProviderOptions = _OpenAICompatibleProviderOptions;
  export type OpenAICompatibleModelOptions<
    Controls extends CompletionModelControls = NoCompletionModelControls,
  > = _OpenAICompatibleModelOptions<Controls>;
  export type OpenAICompatibleVariantModelOptions<
    Controls extends CompletionModelControls = NoCompletionModelControls,
  > = _OpenAICompatibleVariantModelOptions<Controls>;
}

export * from "./openai/index";
