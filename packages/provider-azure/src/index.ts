import type { CompletionModelControls } from "@anvia/core/completion";
import type { OpenAICompletionModelId, OpenAIControlsFor } from "@anvia/openai";
import * as azureNamespace from "./azure/index";
import { createDefaultAzureOpenAIProvider, type AzureOpenAIProvider } from "./azure/provider";

type _AzureOpenAIClient = azureNamespace.AzureOpenAIClient;
type _AzureOpenAIClientOptions = azureNamespace.AzureOpenAIClientOptions;
type _AzureOpenAICompletionModel<
  Controls extends CompletionModelControls = CompletionModelControls,
> = azureNamespace.AzureOpenAICompletionModel<Controls>;
type _AzureOpenAICompletionModelHandle<
  Controls extends CompletionModelControls = CompletionModelControls,
> = azureNamespace.AzureOpenAICompletionModelHandle<Controls>;
type _AzureOpenAICompletionModelOptions<
  ModelId extends OpenAICompletionModelId = OpenAICompletionModelId,
  Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
> = azureNamespace.AzureOpenAICompletionModelOptions<ModelId, Controls>;
type _AzureOpenAIEmbeddingModelHandle = azureNamespace.AzureOpenAIEmbeddingModelHandle;
type _AzureOpenAIEmbeddingModelOptions = azureNamespace.AzureOpenAIEmbeddingModelOptions;
type _AzureOpenAIImageGenerationModelHandle = azureNamespace.AzureOpenAIImageGenerationModelHandle;
type _AzureOpenAIImageGenerationModelOptions =
  azureNamespace.AzureOpenAIImageGenerationModelOptions;
type _AzureOpenAISpeechGenerationModelHandle =
  azureNamespace.AzureOpenAISpeechGenerationModelHandle;
type _AzureOpenAISpeechGenerationModelOptions =
  azureNamespace.AzureOpenAISpeechGenerationModelOptions;
type _AzureOpenAITranscriptionModelHandle = azureNamespace.AzureOpenAITranscriptionModelHandle;
type _AzureOpenAITranscriptionModelOptions = azureNamespace.AzureOpenAITranscriptionModelOptions;
type _AzureOpenAIProvider = azureNamespace.AzureOpenAIProvider;
type _AzureOpenAIProviderOptions = azureNamespace.AzureOpenAIProviderOptions;
type _AzureOpenAIProviderCompletionModelOptions<
  ModelId extends OpenAICompletionModelId = OpenAICompletionModelId,
  Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
> = azureNamespace.AzureOpenAIProviderCompletionModelOptions<ModelId, Controls>;
type _AzureOpenAIProviderVariantModelOptions<
  ModelId extends OpenAICompletionModelId = OpenAICompletionModelId,
  Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
> = azureNamespace.AzureOpenAIProviderVariantModelOptions<ModelId, Controls>;
type _AzureOpenAIProviderEmbeddingModelOptions =
  azureNamespace.AzureOpenAIProviderEmbeddingModelOptions;

/** Default callable Azure OpenAI provider backed by `AZURE_OPENAI_*`, preserving namespace exports. */
export type AzureDefaultProvider = AzureOpenAIProvider & typeof azureNamespace;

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

/** Default callable Azure OpenAI provider reading `AZURE_OPENAI_ENDPOINT` (or `AZURE_OPENAI_BASE_URL`) and `AZURE_OPENAI_API_KEY` lazily. */
export const azure: AzureDefaultProvider = attachReadonlyNamespace(
  createDefaultAzureOpenAIProvider(),
  azureNamespace,
);

export namespace azure {
  export type AzureOpenAIClient = _AzureOpenAIClient;
  export type AzureOpenAIClientOptions = _AzureOpenAIClientOptions;
  export type AzureOpenAICompletionModel<
    Controls extends CompletionModelControls = CompletionModelControls,
  > = _AzureOpenAICompletionModel<Controls>;
  export type AzureOpenAICompletionModelHandle<
    Controls extends CompletionModelControls = CompletionModelControls,
  > = _AzureOpenAICompletionModelHandle<Controls>;
  export type AzureOpenAICompletionModelOptions<
    ModelId extends OpenAICompletionModelId = OpenAICompletionModelId,
    Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  > = _AzureOpenAICompletionModelOptions<ModelId, Controls>;
  export type AzureOpenAIEmbeddingModelHandle = _AzureOpenAIEmbeddingModelHandle;
  export type AzureOpenAIEmbeddingModelOptions = _AzureOpenAIEmbeddingModelOptions;
  export type AzureOpenAIImageGenerationModelHandle = _AzureOpenAIImageGenerationModelHandle;
  export type AzureOpenAIImageGenerationModelOptions = _AzureOpenAIImageGenerationModelOptions;
  export type AzureOpenAISpeechGenerationModelHandle = _AzureOpenAISpeechGenerationModelHandle;
  export type AzureOpenAISpeechGenerationModelOptions = _AzureOpenAISpeechGenerationModelOptions;
  export type AzureOpenAITranscriptionModelHandle = _AzureOpenAITranscriptionModelHandle;
  export type AzureOpenAITranscriptionModelOptions = _AzureOpenAITranscriptionModelOptions;
  export type AzureOpenAIProvider = _AzureOpenAIProvider;
  export type AzureOpenAIProviderOptions = _AzureOpenAIProviderOptions;
  export type AzureOpenAIProviderCompletionModelOptions<
    ModelId extends OpenAICompletionModelId = OpenAICompletionModelId,
    Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  > = _AzureOpenAIProviderCompletionModelOptions<ModelId, Controls>;
  export type AzureOpenAIProviderVariantModelOptions<
    ModelId extends OpenAICompletionModelId = OpenAICompletionModelId,
    Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  > = _AzureOpenAIProviderVariantModelOptions<ModelId, Controls>;
  export type AzureOpenAIProviderEmbeddingModelOptions = _AzureOpenAIProviderEmbeddingModelOptions;
}

export * from "./azure/index";
