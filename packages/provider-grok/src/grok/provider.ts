import type { CompletionModelControls } from "@anvia/core/completion";
import { rejectManagedOptionsWithInjectedClient } from "@anvia/core/internal/provider";
import type { ModelList } from "@anvia/core/model-listing";
import type OpenAI from "openai";
import {
  GrokClient,
  type GrokCompletionModelHandle,
  type GrokCompletionModelOptions,
  type GrokImageGenerationModelHandle,
  type GrokSpeechGenerationModelHandle,
  type GrokTranscriptionModelHandle,
} from "./client";
import type { GrokControlsFor } from "./controls";
import type { GrokCompletionModelId, GrokImageGenerationModelId } from "./models";
import { tools } from "./tools";

type GrokManagedProviderOptions = {
  apiKey?: string | undefined;
  baseUrl?: string | undefined;
  headers?: Record<string, string> | undefined;
  fetch?: typeof fetch | undefined;
  client?: never;
  http?: never;
};

type GrokInjectedProviderOptions = {
  client: OpenAI;
  http: {
    apiKey: string;
    baseUrl?: string | undefined;
    headers?: Record<string, string> | undefined;
    fetch?: typeof fetch | undefined;
  };
  apiKey?: never;
  baseUrl?: never;
  headers?: never;
  fetch?: never;
};

/** Options for constructing a callable Grok provider via {@link createGrok}. */
export type GrokProviderOptions = GrokManagedProviderOptions | GrokInjectedProviderOptions;

/** Per-model options accepted by {@link GrokProvider}. */
export type GrokProviderCompletionModelOptions<
  ModelId extends GrokCompletionModelId = GrokCompletionModelId,
  Controls extends CompletionModelControls = GrokControlsFor<ModelId>,
> = Omit<GrokCompletionModelOptions<ModelId, Controls>, "modelId">;

/** Per-model options accepted by {@link GrokProvider.chat} and {@link GrokProvider.responses}. */
export type GrokProviderVariantModelOptions<
  ModelId extends GrokCompletionModelId = GrokCompletionModelId,
  Controls extends CompletionModelControls = GrokControlsFor<ModelId>,
> = Omit<GrokProviderCompletionModelOptions<ModelId, Controls>, "api">;

/** Callable Grok provider returning typed Anvia model handles. */
export interface GrokProvider {
  <
    const ModelId extends GrokCompletionModelId,
    const Controls extends CompletionModelControls = GrokControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: GrokProviderCompletionModelOptions<ModelId, Controls>,
  ): GrokCompletionModelHandle<Controls>;
  chat<
    const ModelId extends GrokCompletionModelId,
    const Controls extends CompletionModelControls = GrokControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: GrokProviderVariantModelOptions<ModelId, Controls>,
  ): GrokCompletionModelHandle<Controls>;
  responses<
    const ModelId extends GrokCompletionModelId,
    const Controls extends CompletionModelControls = GrokControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: GrokProviderVariantModelOptions<ModelId, Controls>,
  ): GrokCompletionModelHandle<Controls>;
  image(modelId: GrokImageGenerationModelId): GrokImageGenerationModelHandle;
  speech(): GrokSpeechGenerationModelHandle;
  transcription(): GrokTranscriptionModelHandle;
  listModels(options?: { abortSignal?: AbortSignal | undefined }): Promise<ModelList>;
  readonly tools: typeof tools;
}

/** Creates a callable Grok provider defaulting completion models to the Responses API. */
export function createGrok(options: GrokProviderOptions = {}): GrokProvider {
  const client = buildGrokClient(options);
  return createCallableGrokProvider(() => client);
}

/** Creates the lazy environment-backed default Grok callable provider. */
export function createDefaultGrokProvider(): GrokProvider {
  let cached:
    | {
        apiKey: string;
        baseUrl: string | undefined;
        client: GrokClient;
      }
    | undefined;

  return createCallableGrokProvider(() => {
    const apiKey = readEnv("XAI_API_KEY");

    if (apiKey === undefined) {
      cached = undefined;
      throw new Error("Missing Grok credentials. Set XAI_API_KEY or pass apiKey to createGrok().");
    }

    const baseUrl = readEnv("XAI_BASE_URL");

    if (cached !== undefined && cached.apiKey === apiKey && cached.baseUrl === baseUrl) {
      return cached.client;
    }

    const client = new GrokClient({ apiKey, baseUrl });
    cached = { apiKey, baseUrl, client };
    return client;
  });
}

function buildGrokClient(options: GrokProviderOptions): GrokClient {
  if (options.client !== undefined) {
    rejectManagedOptionsWithInjectedClient("createGrok", options, [
      "apiKey",
      "baseUrl",
      "headers",
      "fetch",
    ]);

    if (options.http === undefined || options.http === null || typeof options.http !== "object") {
      throw new TypeError("createGrok requires http options when using an injected client.");
    }

    return new GrokClient({ client: options.client, http: options.http });
  }

  if ("http" in options) {
    throw new TypeError("createGrok cannot combine managed credentials with http.");
  }

  const apiKey = options.apiKey !== undefined ? options.apiKey : readEnv("XAI_API_KEY");

  if (apiKey === undefined) {
    throw new Error("Missing Grok credentials. Set XAI_API_KEY or pass apiKey to createGrok().");
  }

  return new GrokClient({
    apiKey,
    baseUrl: options.baseUrl ?? readEnv("XAI_BASE_URL"),
    headers: options.headers,
    fetch: options.fetch,
  });
}

function createCallableGrokProvider(getClient: () => GrokClient): GrokProvider {
  const provider = (<
    const ModelId extends GrokCompletionModelId,
    const Controls extends CompletionModelControls = GrokControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: GrokProviderCompletionModelOptions<ModelId, Controls>,
  ): GrokCompletionModelHandle<Controls> =>
    getClient().completionModel({
      ...options,
      modelId,
      api: options?.api ?? "responses",
    })) as GrokProvider;

  provider.chat = <
    const ModelId extends GrokCompletionModelId,
    const Controls extends CompletionModelControls = GrokControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: GrokProviderVariantModelOptions<ModelId, Controls>,
  ): GrokCompletionModelHandle<Controls> =>
    getClient().completionModel({
      ...options,
      modelId,
      api: "chat",
    });

  provider.responses = <
    const ModelId extends GrokCompletionModelId,
    const Controls extends CompletionModelControls = GrokControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: GrokProviderVariantModelOptions<ModelId, Controls>,
  ): GrokCompletionModelHandle<Controls> =>
    getClient().completionModel({
      ...options,
      modelId,
      api: "responses",
    });

  provider.image = (modelId: GrokImageGenerationModelId): GrokImageGenerationModelHandle =>
    getClient().imageGenerationModel({ modelId });

  provider.speech = (): GrokSpeechGenerationModelHandle => getClient().speechGenerationModel();

  provider.transcription = (): GrokTranscriptionModelHandle => getClient().transcriptionModel();

  provider.listModels = async (options?: {
    abortSignal?: AbortSignal | undefined;
  }): Promise<ModelList> => getClient().listModels(options);

  Object.defineProperty(provider, "tools", {
    value: tools,
    enumerable: true,
    writable: false,
    configurable: false,
  });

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
