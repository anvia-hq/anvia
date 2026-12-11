import type { CompletionModelControls } from "@anvia/core/completion";
import { rejectManagedOptionsWithInjectedClient } from "@anvia/core/internal/provider";
import type { ModelList } from "@anvia/core/model-listing";
import type {
  OpenAICompletionModel,
  OpenAICompletionModelId,
  OpenAIControlsFor,
  OpenAIEmbeddingModelHandle,
  OpenAIEmbeddingModelId,
  OpenAIImageGenerationModelHandle,
  OpenAIImageGenerationModelId,
  OpenAIProviderCompletionModelOptions,
  OpenAIProviderEmbeddingModelOptions,
  OpenAIProviderVariantModelOptions,
  OpenAISpeechGenerationModelHandle,
  OpenAISpeechGenerationModelId,
  OpenAITranscriptionModelHandle,
  OpenAITranscriptionModelId,
} from "@anvia/openai";
import type OpenAI from "openai";
import { AzureOpenAIClient } from "./client";
import type { AzureOpenAIClientOptions } from "./sdk";

type AzureOpenAIEndpointProviderOptions =
  | { endpoint?: string | undefined; baseUrl?: never }
  | { baseUrl?: string | undefined; endpoint?: never };

type AzureOpenAICredentialProviderOptions =
  | { apiKey?: string | undefined; azureADTokenProvider?: never }
  | { azureADTokenProvider: () => Promise<string>; apiKey?: never };

type AzureOpenAIManagedProviderOptions = AzureOpenAIEndpointProviderOptions &
  AzureOpenAICredentialProviderOptions & {
    headers?: Record<string, string> | undefined;
    fetch?: typeof fetch | undefined;
    client?: never;
  };

type AzureOpenAIInjectedProviderOptions = {
  client: OpenAI;
  endpoint?: never;
  baseUrl?: never;
  apiKey?: never;
  azureADTokenProvider?: never;
  headers?: never;
  fetch?: never;
};

/** Options for constructing a callable Azure OpenAI provider via {@link createAzureOpenAI}. */
export type AzureOpenAIProviderOptions =
  | AzureOpenAIManagedProviderOptions
  | AzureOpenAIInjectedProviderOptions;

/** Per-model options accepted by {@link AzureOpenAIProvider}. */
export type AzureOpenAIProviderCompletionModelOptions<
  ModelId extends OpenAICompletionModelId = OpenAICompletionModelId,
  Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
> = OpenAIProviderCompletionModelOptions<ModelId, Controls>;

/** Per-model options accepted by `.chat()` and `.responses()` on {@link AzureOpenAIProvider}. */
export type AzureOpenAIProviderVariantModelOptions<
  ModelId extends OpenAICompletionModelId = OpenAICompletionModelId,
  Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
> = OpenAIProviderVariantModelOptions<ModelId, Controls>;

/** Per-model options accepted by {@link AzureOpenAIProvider.embedding}. */
export type AzureOpenAIProviderEmbeddingModelOptions = OpenAIProviderEmbeddingModelOptions;

/** Callable Azure OpenAI provider returning typed Anvia model handles. */
export interface AzureOpenAIProvider {
  <
    const ModelId extends OpenAICompletionModelId,
    const Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: AzureOpenAIProviderCompletionModelOptions<ModelId, Controls>,
  ): OpenAICompletionModel<Controls>;
  chat<
    const ModelId extends OpenAICompletionModelId,
    const Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: AzureOpenAIProviderVariantModelOptions<ModelId, Controls>,
  ): OpenAICompletionModel<Controls>;
  responses<
    const ModelId extends OpenAICompletionModelId,
    const Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: AzureOpenAIProviderVariantModelOptions<ModelId, Controls>,
  ): OpenAICompletionModel<Controls>;
  embedding(
    modelId: OpenAIEmbeddingModelId,
    options?: AzureOpenAIProviderEmbeddingModelOptions,
  ): OpenAIEmbeddingModelHandle;
  image(modelId: OpenAIImageGenerationModelId): OpenAIImageGenerationModelHandle;
  speech(modelId: OpenAISpeechGenerationModelId): OpenAISpeechGenerationModelHandle;
  transcription(modelId: OpenAITranscriptionModelId): OpenAITranscriptionModelHandle;
  listModels(options?: { abortSignal?: AbortSignal | undefined }): Promise<ModelList>;
}

/** Creates a callable Azure OpenAI provider defaulting completion models to the Responses API. */
export function createAzureOpenAI(options: AzureOpenAIProviderOptions = {}): AzureOpenAIProvider {
  const client = buildAzureOpenAIClient(options);
  return createCallableAzureOpenAIProvider(() => client);
}

/** Creates the lazy environment-backed default Azure OpenAI callable provider. */
export function createDefaultAzureOpenAIProvider(): AzureOpenAIProvider {
  let cached:
    | {
        endpoint: string | undefined;
        baseUrl: string | undefined;
        apiKey: string;
        client: AzureOpenAIClient;
      }
    | undefined;

  return createCallableAzureOpenAIProvider(() => {
    const endpoint = readEnv("AZURE_OPENAI_ENDPOINT");
    const baseUrl = endpoint === undefined ? readEnv("AZURE_OPENAI_BASE_URL") : undefined;

    if (endpoint === undefined && baseUrl === undefined) {
      cached = undefined;
      throw new Error(
        "Missing Azure OpenAI endpoint. Set AZURE_OPENAI_ENDPOINT (or AZURE_OPENAI_BASE_URL) or pass endpoint/baseUrl to createAzureOpenAI().",
      );
    }

    const apiKey = readEnv("AZURE_OPENAI_API_KEY");

    if (apiKey === undefined) {
      cached = undefined;
      throw new Error(
        "Missing Azure OpenAI credentials. Set AZURE_OPENAI_API_KEY or pass apiKey/azureADTokenProvider to createAzureOpenAI().",
      );
    }

    if (
      cached !== undefined &&
      cached.endpoint === endpoint &&
      cached.baseUrl === baseUrl &&
      cached.apiKey === apiKey
    ) {
      return cached.client;
    }

    const clientOptions: AzureOpenAIClientOptions =
      endpoint !== undefined ? { endpoint, apiKey } : { baseUrl: baseUrl as string, apiKey };
    const client = new AzureOpenAIClient(clientOptions);
    cached = { endpoint, baseUrl, apiKey, client };
    return client;
  });
}

function buildAzureOpenAIClient(options: AzureOpenAIProviderOptions): AzureOpenAIClient {
  if ("client" in options && options.client !== undefined) {
    rejectManagedOptionsWithInjectedClient("createAzureOpenAI", options, [
      "endpoint",
      "baseUrl",
      "apiKey",
      "azureADTokenProvider",
      "headers",
      "fetch",
    ]);
    return new AzureOpenAIClient({ client: options.client });
  }

  const target = resolveAzureTarget(options);
  const explicitApiKey = "apiKey" in options ? options.apiKey : undefined;
  const tokenProvider =
    "azureADTokenProvider" in options ? options.azureADTokenProvider : undefined;

  if (explicitApiKey !== undefined && tokenProvider !== undefined) {
    throw new TypeError(
      "createAzureOpenAI requires exactly one of apiKey or azureADTokenProvider.",
    );
  }

  if (tokenProvider !== undefined) {
    const clientOptions: AzureOpenAIClientOptions =
      "endpoint" in target
        ? {
            endpoint: target.endpoint,
            azureADTokenProvider: tokenProvider,
            headers: options.headers,
            fetch: options.fetch,
          }
        : {
            baseUrl: target.baseUrl,
            azureADTokenProvider: tokenProvider,
            headers: options.headers,
            fetch: options.fetch,
          };
    return new AzureOpenAIClient(clientOptions);
  }

  const apiKey = explicitApiKey !== undefined ? explicitApiKey : readEnv("AZURE_OPENAI_API_KEY");

  if (apiKey === undefined) {
    throw new Error(
      "Missing Azure OpenAI credentials. Set AZURE_OPENAI_API_KEY or pass apiKey/azureADTokenProvider to createAzureOpenAI().",
    );
  }

  const clientOptions: AzureOpenAIClientOptions =
    "endpoint" in target
      ? {
          endpoint: target.endpoint,
          apiKey,
          headers: options.headers,
          fetch: options.fetch,
        }
      : {
          baseUrl: target.baseUrl,
          apiKey,
          headers: options.headers,
          fetch: options.fetch,
        };
  return new AzureOpenAIClient(clientOptions);
}

function resolveAzureTarget(
  options: AzureOpenAIManagedProviderOptions,
): { endpoint: string } | { baseUrl: string } {
  const endpoint = "endpoint" in options ? options.endpoint : undefined;
  const baseUrl = "baseUrl" in options ? options.baseUrl : undefined;

  if (endpoint !== undefined && baseUrl !== undefined) {
    throw new TypeError("createAzureOpenAI requires exactly one of endpoint or baseUrl.");
  }

  if (endpoint !== undefined) {
    return { endpoint };
  }

  if (baseUrl !== undefined) {
    return { baseUrl };
  }

  const envEndpoint = readEnv("AZURE_OPENAI_ENDPOINT");

  if (envEndpoint !== undefined) {
    return { endpoint: envEndpoint };
  }

  const envBaseUrl = readEnv("AZURE_OPENAI_BASE_URL");

  if (envBaseUrl !== undefined) {
    return { baseUrl: envBaseUrl };
  }

  throw new Error(
    "Missing Azure OpenAI endpoint. Set AZURE_OPENAI_ENDPOINT (or AZURE_OPENAI_BASE_URL) or pass endpoint/baseUrl to createAzureOpenAI().",
  );
}

function createCallableAzureOpenAIProvider(
  getClient: () => AzureOpenAIClient,
): AzureOpenAIProvider {
  const provider = (<
    const ModelId extends OpenAICompletionModelId,
    const Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: AzureOpenAIProviderCompletionModelOptions<ModelId, Controls>,
  ): OpenAICompletionModel<Controls> =>
    getClient().completionModel({
      ...options,
      modelId,
      api: options?.api ?? "responses",
    })) as AzureOpenAIProvider;

  provider.chat = <
    const ModelId extends OpenAICompletionModelId,
    const Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: AzureOpenAIProviderVariantModelOptions<ModelId, Controls>,
  ): OpenAICompletionModel<Controls> =>
    getClient().completionModel({
      ...options,
      modelId,
      api: "chat",
    });

  provider.responses = <
    const ModelId extends OpenAICompletionModelId,
    const Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: AzureOpenAIProviderVariantModelOptions<ModelId, Controls>,
  ): OpenAICompletionModel<Controls> =>
    getClient().completionModel({
      ...options,
      modelId,
      api: "responses",
    });

  provider.embedding = (
    modelId: OpenAIEmbeddingModelId,
    options?: AzureOpenAIProviderEmbeddingModelOptions,
  ): OpenAIEmbeddingModelHandle =>
    getClient().embeddingModel({
      ...options,
      modelId,
    });

  provider.image = (modelId: OpenAIImageGenerationModelId): OpenAIImageGenerationModelHandle =>
    getClient().imageGenerationModel({ modelId });

  provider.speech = (modelId: OpenAISpeechGenerationModelId): OpenAISpeechGenerationModelHandle =>
    getClient().speechGenerationModel({ modelId });

  provider.transcription = (modelId: OpenAITranscriptionModelId): OpenAITranscriptionModelHandle =>
    getClient().transcriptionModel({ modelId });

  provider.listModels = async (options?: {
    abortSignal?: AbortSignal | undefined;
  }): Promise<ModelList> => getClient().listModels(options);

  return provider;
}

function readEnv(name: string): string | undefined {
  if (typeof process === "undefined" || process.env === undefined) {
    return undefined;
  }

  const value = process.env[name];

  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
