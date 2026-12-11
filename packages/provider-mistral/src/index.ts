import * as mistralNamespace from "./mistral/index";
import { createDefaultMistralProvider, type MistralProvider } from "./mistral/provider";

type _MistralClient = mistralNamespace.MistralClient;
type _MistralClientOptions = mistralNamespace.MistralClientOptions;
type _MistralCompletionModelHandle = mistralNamespace.MistralCompletionModelHandle;
type _MistralCompletionModelOptions = mistralNamespace.MistralCompletionModelOptions;
type _MistralEmbeddingModelHandle = mistralNamespace.MistralEmbeddingModelHandle;
type _MistralEmbeddingModelOptions = mistralNamespace.MistralEmbeddingModelOptions;
type _MistralOcrModelHandle = mistralNamespace.MistralOcrModelHandle;
type _MistralOcrModelOptions = mistralNamespace.MistralOcrModelOptions;
type _KnownMistralCompletionModelId = mistralNamespace.KnownMistralCompletionModelId;
type _KnownMistralEmbeddingModelId = mistralNamespace.KnownMistralEmbeddingModelId;
type _KnownMistralOcrModelId = mistralNamespace.KnownMistralOcrModelId;
type _MistralCompletionModelId = mistralNamespace.MistralCompletionModelId;
type _MistralEmbeddingModelId = mistralNamespace.MistralEmbeddingModelId;
type _MistralOcrModelId = mistralNamespace.MistralOcrModelId;
type _MistralOcrPage = mistralNamespace.MistralOcrPage;
type _MistralOcrRequest = mistralNamespace.MistralOcrRequest;
type _MistralOcrResponse = mistralNamespace.MistralOcrResponse;
type _MistralOcrSource = mistralNamespace.MistralOcrSource;
type _MistralOcrUploadedFile = mistralNamespace.MistralOcrUploadedFile;
type _MistralProvider = mistralNamespace.MistralProvider;
type _MistralProviderOptions = mistralNamespace.MistralProviderOptions;
type _MistralProviderCompletionModelOptions =
  mistralNamespace.MistralProviderCompletionModelOptions;
type _MistralProviderEmbeddingModelOptions = mistralNamespace.MistralProviderEmbeddingModelOptions;

/** Default callable Mistral provider backed by `MISTRAL_API_KEY`, preserving namespace exports. */
export type MistralDefaultProvider = MistralProvider & typeof mistralNamespace;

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

/** Default callable Mistral provider reading `MISTRAL_API_KEY` and optional `MISTRAL_BASE_URL` lazily. */
export const mistral: MistralDefaultProvider = attachReadonlyNamespace(
  createDefaultMistralProvider(),
  mistralNamespace,
);

export namespace mistral {
  export type MistralClient = _MistralClient;
  export type MistralClientOptions = _MistralClientOptions;
  export type MistralCompletionModelHandle = _MistralCompletionModelHandle;
  export type MistralCompletionModelOptions = _MistralCompletionModelOptions;
  export type MistralEmbeddingModelHandle = _MistralEmbeddingModelHandle;
  export type MistralEmbeddingModelOptions = _MistralEmbeddingModelOptions;
  export type MistralOcrModelHandle = _MistralOcrModelHandle;
  export type MistralOcrModelOptions = _MistralOcrModelOptions;
  export type KnownMistralCompletionModelId = _KnownMistralCompletionModelId;
  export type KnownMistralEmbeddingModelId = _KnownMistralEmbeddingModelId;
  export type KnownMistralOcrModelId = _KnownMistralOcrModelId;
  export type MistralCompletionModelId = _MistralCompletionModelId;
  export type MistralEmbeddingModelId = _MistralEmbeddingModelId;
  export type MistralOcrModelId = _MistralOcrModelId;
  export type MistralOcrPage = _MistralOcrPage;
  export type MistralOcrRequest = _MistralOcrRequest;
  export type MistralOcrResponse = _MistralOcrResponse;
  export type MistralOcrSource = _MistralOcrSource;
  export type MistralOcrUploadedFile = _MistralOcrUploadedFile;
  export type MistralProvider = _MistralProvider;
  export type MistralProviderOptions = _MistralProviderOptions;
  export type MistralProviderCompletionModelOptions = _MistralProviderCompletionModelOptions;
  export type MistralProviderEmbeddingModelOptions = _MistralProviderEmbeddingModelOptions;
}

export * from "./mistral/index";
