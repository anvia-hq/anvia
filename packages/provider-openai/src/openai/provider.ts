import type { CompletionModelControls } from "@anvia/core/completion";
import { rejectManagedOptionsWithInjectedClient } from "@anvia/core/internal/provider";
import type { ModelList } from "@anvia/core/model-listing";
import type OpenAI from "openai";
import {
  OpenAIClient,
  type OpenAICompletionModel,
  type OpenAICompletionModelOptions,
  type OpenAIDecisionModelHandle,
  type OpenAIEmbeddingModelHandle,
  type OpenAIImageGenerationModelHandle,
  type OpenAISpeechGenerationModelHandle,
  type OpenAITranscriptionModelHandle,
} from "./client";
import type { OpenAIControlsFor } from "./controls";
import type { OpenAIEmbeddingModelOptions } from "./embedding";
import type {
  OpenAICompletionModelId,
  OpenAIDecisionModelId,
  OpenAIEmbeddingModelId,
  OpenAIImageGenerationModelId,
  OpenAISpeechGenerationModelId,
  OpenAITranscriptionModelId,
} from "./models";

type OpenAIManagedProviderOptions = {
  apiKey?: string | undefined;
  baseUrl?: string | undefined;
  headers?: Record<string, string> | undefined;
  fetch?: typeof fetch | undefined;
  client?: never;
};

type OpenAIInjectedProviderOptions = {
  client: OpenAI;
  apiKey?: never;
  baseUrl?: never;
  headers?: never;
  fetch?: never;
};

/** Options for constructing a callable OpenAI provider via {@link createOpenAI}. */
export type OpenAIProviderOptions = OpenAIManagedProviderOptions | OpenAIInjectedProviderOptions;

/** Per-model options accepted by {@link OpenAIProvider}. */
export type OpenAIProviderCompletionModelOptions<
  ModelId extends OpenAICompletionModelId = OpenAICompletionModelId,
  Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
> = Omit<OpenAICompletionModelOptions<ModelId, Controls>, "modelId">;

/** Per-model options accepted by {@link OpenAIProvider.chat} and {@link OpenAIProvider.responses}. */
export type OpenAIProviderVariantModelOptions<
  ModelId extends OpenAICompletionModelId = OpenAICompletionModelId,
  Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
> = Omit<OpenAIProviderCompletionModelOptions<ModelId, Controls>, "api">;

/** Per-model options accepted by {@link OpenAIProvider.embedding}. */
export type OpenAIProviderEmbeddingModelOptions = Omit<OpenAIEmbeddingModelOptions, "modelId">;

/** Callable OpenAI provider returning typed Anvia model handles. */
export interface OpenAIProvider {
  <
    const ModelId extends OpenAICompletionModelId,
    const Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: OpenAIProviderCompletionModelOptions<ModelId, Controls>,
  ): OpenAICompletionModel<Controls>;
  chat<
    const ModelId extends OpenAICompletionModelId,
    const Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: OpenAIProviderVariantModelOptions<ModelId, Controls>,
  ): OpenAICompletionModel<Controls>;
  responses<
    const ModelId extends OpenAICompletionModelId,
    const Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: OpenAIProviderVariantModelOptions<ModelId, Controls>,
  ): OpenAICompletionModel<Controls>;
  embedding(
    modelId: OpenAIEmbeddingModelId,
    options?: OpenAIProviderEmbeddingModelOptions,
  ): OpenAIEmbeddingModelHandle;
  image(modelId: OpenAIImageGenerationModelId): OpenAIImageGenerationModelHandle;
  speech(modelId: OpenAISpeechGenerationModelId): OpenAISpeechGenerationModelHandle;
  transcription(modelId: OpenAITranscriptionModelId): OpenAITranscriptionModelHandle;
  decision(modelId: OpenAIDecisionModelId): OpenAIDecisionModelHandle;
  listModels(options?: { abortSignal?: AbortSignal | undefined }): Promise<ModelList>;
}

/** Creates a callable OpenAI provider defaulting completion models to the Responses API. */
export function createOpenAI(options: OpenAIProviderOptions = {}): OpenAIProvider {
  const client = buildOpenAIClient(options);
  return createCallableOpenAIProvider(() => client);
}

/** Creates the lazy environment-backed default OpenAI callable provider. */
export function createDefaultOpenAIProvider(): OpenAIProvider {
  let cached:
    | {
        apiKey: string;
        baseUrl: string | undefined;
        organization: string | undefined;
        project: string | undefined;
        customHeaders: string | undefined;
        client: OpenAIClient;
      }
    | undefined;

  return createCallableOpenAIProvider(() => {
    const apiKey = readEnv("OPENAI_API_KEY");

    if (apiKey === undefined) {
      cached = undefined;
      throw new Error(
        "Missing OpenAI credentials. Set OPENAI_API_KEY or pass apiKey to createOpenAI().",
      );
    }

    const baseUrl = readEnv("OPENAI_BASE_URL");
    const organization = readEnv("OPENAI_ORG_ID");
    const project = readEnv("OPENAI_PROJECT_ID");
    const customHeaders = readEnv("OPENAI_CUSTOM_HEADERS");

    if (
      cached !== undefined &&
      cached.apiKey === apiKey &&
      cached.baseUrl === baseUrl &&
      cached.organization === organization &&
      cached.project === project &&
      cached.customHeaders === customHeaders
    ) {
      return cached.client;
    }

    const client = new OpenAIClient({ apiKey, baseUrl });
    cached = { apiKey, baseUrl, organization, project, customHeaders, client };
    return client;
  });
}

function buildOpenAIClient(options: OpenAIProviderOptions): OpenAIClient {
  if (options.client !== undefined) {
    rejectManagedOptionsWithInjectedClient("createOpenAI", options, [
      "apiKey",
      "baseUrl",
      "headers",
      "fetch",
    ]);
    return new OpenAIClient({ client: options.client });
  }

  const apiKey = options.apiKey !== undefined ? options.apiKey : readEnv("OPENAI_API_KEY");

  if (typeof apiKey !== "string" || apiKey.trim().length === 0) {
    throw new Error(
      "Missing OpenAI credentials. Set OPENAI_API_KEY or pass apiKey to createOpenAI().",
    );
  }

  if (
    options.baseUrl !== undefined &&
    (typeof options.baseUrl !== "string" || options.baseUrl.trim().length === 0)
  ) {
    throw new TypeError("createOpenAI baseUrl must be a non-empty string when provided.");
  }

  return new OpenAIClient({
    apiKey,
    baseUrl: options.baseUrl !== undefined ? options.baseUrl.trim() : readEnv("OPENAI_BASE_URL"),
    headers: options.headers,
    fetch: options.fetch,
  });
}

function createCallableOpenAIProvider(getClient: () => OpenAIClient): OpenAIProvider {
  const provider = (<
    const ModelId extends OpenAICompletionModelId,
    const Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: OpenAIProviderCompletionModelOptions<ModelId, Controls>,
  ): OpenAICompletionModel<Controls> =>
    getClient().completionModel({
      ...options,
      modelId,
      api: options?.api ?? "responses",
    })) as OpenAIProvider;

  provider.chat = <
    const ModelId extends OpenAICompletionModelId,
    const Controls extends CompletionModelControls = OpenAIControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: OpenAIProviderVariantModelOptions<ModelId, Controls>,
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
    options?: OpenAIProviderVariantModelOptions<ModelId, Controls>,
  ): OpenAICompletionModel<Controls> =>
    getClient().completionModel({
      ...options,
      modelId,
      api: "responses",
    });

  provider.embedding = (
    modelId: OpenAIEmbeddingModelId,
    options?: OpenAIProviderEmbeddingModelOptions,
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

  provider.decision = (modelId: OpenAIDecisionModelId): OpenAIDecisionModelHandle =>
    getClient().decisionModel({ modelId });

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
