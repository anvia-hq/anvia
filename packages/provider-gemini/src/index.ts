import type { CompletionModelControls } from "@anvia/core/completion";
import * as geminiNamespace from "./gemini/index";
import { createDefaultGeminiProvider, type GeminiProvider } from "./gemini/provider";

type _GeminiClient = geminiNamespace.GeminiClient;
type _GeminiClientOptions = geminiNamespace.GeminiClientOptions;
type _GeminiCompletionModelHandle<
  Controls extends CompletionModelControls = CompletionModelControls,
> = geminiNamespace.GeminiCompletionModelHandle<Controls>;
type _GeminiCompletionModelOptions<
  ModelId extends geminiNamespace.GeminiCompletionModelId = geminiNamespace.GeminiCompletionModelId,
  Controls extends CompletionModelControls = geminiNamespace.GeminiControlsFor<ModelId>,
> = geminiNamespace.GeminiCompletionModelOptions<ModelId, Controls>;
type _GeminiEmbeddingModelHandle = geminiNamespace.GeminiEmbeddingModelHandle;
type _GeminiEmbeddingModelOptions = geminiNamespace.GeminiEmbeddingModelOptions;
type _GeminiEmbeddingTaskType = geminiNamespace.GeminiEmbeddingTaskType;
type _GeminiImageGenerationModelHandle = geminiNamespace.GeminiImageGenerationModelHandle;
type _GeminiImageGenerationModelOptions = geminiNamespace.GeminiImageGenerationModelOptions;
type _GeminiTranscriptionModelHandle = geminiNamespace.GeminiTranscriptionModelHandle;
type _GeminiTranscriptionModelOptions = geminiNamespace.GeminiTranscriptionModelOptions;
type _GeminiControlsFor<ModelId extends geminiNamespace.GeminiCompletionModelId> =
  geminiNamespace.GeminiControlsFor<ModelId>;
type _GeminiReasoningControls = geminiNamespace.GeminiReasoningControls;
type _GeminiReasoningEffort = geminiNamespace.GeminiReasoningEffort;
type _GeminiCompletionModelId = geminiNamespace.GeminiCompletionModelId;
type _GeminiEmbeddingModelId = geminiNamespace.GeminiEmbeddingModelId;
type _GeminiGenerateContentImageModelId = geminiNamespace.GeminiGenerateContentImageModelId;
type _GeminiGenerateImagesModelId = geminiNamespace.GeminiGenerateImagesModelId;
type _GeminiTranscriptionModelId = geminiNamespace.GeminiTranscriptionModelId;
type _KnownGeminiCompletionModelId = geminiNamespace.KnownGeminiCompletionModelId;
type _KnownGeminiEmbeddingModelId = geminiNamespace.KnownGeminiEmbeddingModelId;
type _KnownGeminiGenerateContentImageModelId =
  geminiNamespace.KnownGeminiGenerateContentImageModelId;
type _KnownGeminiGenerateImagesModelId = geminiNamespace.KnownGeminiGenerateImagesModelId;
type _GeminiProvider = geminiNamespace.GeminiProvider;
type _GeminiProviderOptions = geminiNamespace.GeminiProviderOptions;
type _GeminiProviderCompletionModelOptions<
  ModelId extends geminiNamespace.GeminiCompletionModelId = geminiNamespace.GeminiCompletionModelId,
  Controls extends CompletionModelControls = geminiNamespace.GeminiControlsFor<ModelId>,
> = geminiNamespace.GeminiProviderCompletionModelOptions<ModelId, Controls>;
type _GeminiProviderEmbeddingModelOptions = geminiNamespace.GeminiProviderEmbeddingModelOptions;
type _GeminiProviderImageModelOptions = geminiNamespace.GeminiProviderImageModelOptions;

/** Default callable Gemini provider backed by `GEMINI_API_KEY`, preserving namespace exports. */
export type GeminiDefaultProvider = GeminiProvider & typeof geminiNamespace;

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

/** Default callable Gemini provider reading `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) lazily. */
export const gemini: GeminiDefaultProvider = attachReadonlyNamespace(
  createDefaultGeminiProvider(),
  geminiNamespace,
);

export namespace gemini {
  export type GeminiClient = _GeminiClient;
  export type GeminiClientOptions = _GeminiClientOptions;
  export type GeminiCompletionModelHandle<
    Controls extends CompletionModelControls = CompletionModelControls,
  > = _GeminiCompletionModelHandle<Controls>;
  export type GeminiCompletionModelOptions<
    ModelId extends _GeminiCompletionModelId = _GeminiCompletionModelId,
    Controls extends CompletionModelControls = _GeminiControlsFor<ModelId>,
  > = _GeminiCompletionModelOptions<ModelId, Controls>;
  export type GeminiEmbeddingModelHandle = _GeminiEmbeddingModelHandle;
  export type GeminiEmbeddingModelOptions = _GeminiEmbeddingModelOptions;
  export type GeminiEmbeddingTaskType = _GeminiEmbeddingTaskType;
  export type GeminiImageGenerationModelHandle = _GeminiImageGenerationModelHandle;
  export type GeminiImageGenerationModelOptions = _GeminiImageGenerationModelOptions;
  export type GeminiTranscriptionModelHandle = _GeminiTranscriptionModelHandle;
  export type GeminiTranscriptionModelOptions = _GeminiTranscriptionModelOptions;
  export type GeminiControlsFor<ModelId extends _GeminiCompletionModelId> =
    _GeminiControlsFor<ModelId>;
  export type GeminiReasoningControls = _GeminiReasoningControls;
  export type GeminiReasoningEffort = _GeminiReasoningEffort;
  export type GeminiCompletionModelId = _GeminiCompletionModelId;
  export type GeminiEmbeddingModelId = _GeminiEmbeddingModelId;
  export type GeminiGenerateContentImageModelId = _GeminiGenerateContentImageModelId;
  export type GeminiGenerateImagesModelId = _GeminiGenerateImagesModelId;
  export type GeminiTranscriptionModelId = _GeminiTranscriptionModelId;
  export type KnownGeminiCompletionModelId = _KnownGeminiCompletionModelId;
  export type KnownGeminiEmbeddingModelId = _KnownGeminiEmbeddingModelId;
  export type KnownGeminiGenerateContentImageModelId = _KnownGeminiGenerateContentImageModelId;
  export type KnownGeminiGenerateImagesModelId = _KnownGeminiGenerateImagesModelId;
  export type GeminiProvider = _GeminiProvider;
  export type GeminiProviderOptions = _GeminiProviderOptions;
  export type GeminiProviderCompletionModelOptions<
    ModelId extends _GeminiCompletionModelId = _GeminiCompletionModelId,
    Controls extends CompletionModelControls = _GeminiControlsFor<ModelId>,
  > = _GeminiProviderCompletionModelOptions<ModelId, Controls>;
  export type GeminiProviderEmbeddingModelOptions = _GeminiProviderEmbeddingModelOptions;
  export type GeminiProviderImageModelOptions = _GeminiProviderImageModelOptions;
}

export * from "./gemini/index";
