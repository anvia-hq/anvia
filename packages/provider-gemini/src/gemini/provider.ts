import type { CompletionModelControls } from "@anvia/core/completion";
import { rejectManagedOptionsWithInjectedClient } from "@anvia/core/internal/provider";
import type { ModelList } from "@anvia/core/model-listing";
import type { GoogleGenAI, GoogleGenAIOptions } from "@google/genai";
import {
  GeminiClient,
  type GeminiCompletionModelHandle,
  type GeminiCompletionModelOptions,
  type GeminiEmbeddingModelHandle,
  type GeminiImageGenerationModelHandle,
  type GeminiTranscriptionModelHandle,
} from "./client";
import type { GeminiControlsFor } from "./controls";
import type { GeminiEmbeddingModelOptions } from "./embedding";
import type {
  GeminiCompletionModelId,
  GeminiEmbeddingModelId,
  GeminiGenerateContentImageModelId,
  GeminiGenerateImagesModelId,
  GeminiTranscriptionModelId,
} from "./models";

type GeminiApiProviderOptions = {
  apiKey?: string | undefined;
  vertexAi?: never;
  client?: never;
};

type GeminiVertexProviderOptions = {
  vertexAi: {
    projectId: string;
    location: string;
    googleAuthOptions?: GoogleGenAIOptions["googleAuthOptions"];
  };
  apiKey?: never;
  client?: never;
};

type GeminiInjectedProviderOptions = {
  client: GoogleGenAI;
  apiKey?: never;
  vertexAi?: never;
};

/** Options for constructing a callable Gemini provider via {@link createGemini}. */
export type GeminiProviderOptions =
  | GeminiApiProviderOptions
  | GeminiVertexProviderOptions
  | GeminiInjectedProviderOptions;

/** Per-model options accepted by {@link GeminiProvider}. */
export type GeminiProviderCompletionModelOptions<
  ModelId extends GeminiCompletionModelId = GeminiCompletionModelId,
  Controls extends CompletionModelControls = GeminiControlsFor<ModelId>,
> = Omit<GeminiCompletionModelOptions<ModelId, Controls>, "modelId">;

/** Per-model options accepted by {@link GeminiProvider.embedding}. */
export type GeminiProviderEmbeddingModelOptions = Omit<GeminiEmbeddingModelOptions, "modelId">;

/** Per-model options accepted by {@link GeminiProvider.image}. */
export type GeminiProviderImageModelOptions = {
  api?: "generateContent" | "generateImages" | undefined;
};

/** Callable Gemini provider returning typed Anvia model handles. */
export interface GeminiProvider {
  <
    const ModelId extends GeminiCompletionModelId,
    const Controls extends CompletionModelControls = GeminiControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: GeminiProviderCompletionModelOptions<ModelId, Controls>,
  ): GeminiCompletionModelHandle<Controls>;
  embedding(
    modelId: GeminiEmbeddingModelId,
    options?: GeminiProviderEmbeddingModelOptions,
  ): GeminiEmbeddingModelHandle;
  image(
    modelId: GeminiGenerateContentImageModelId | GeminiGenerateImagesModelId,
    options?: GeminiProviderImageModelOptions,
  ): GeminiImageGenerationModelHandle;
  transcription(modelId: GeminiTranscriptionModelId): GeminiTranscriptionModelHandle;
  listModels(options?: { abortSignal?: AbortSignal | undefined }): Promise<ModelList>;
}

/** Creates a callable Gemini provider. */
export function createGemini(options: GeminiProviderOptions = {}): GeminiProvider {
  const client = buildGeminiClient(options);
  return createCallableGeminiProvider(() => client);
}

/** Creates the lazy environment-backed default Gemini callable provider. */
export function createDefaultGeminiProvider(): GeminiProvider {
  let cached:
    | {
        apiKey: string;
        client: GeminiClient;
      }
    | undefined;

  return createCallableGeminiProvider(() => {
    const apiKey = readGeminiApiKey();

    if (apiKey === undefined) {
      cached = undefined;
      throw new Error(
        "Missing Gemini credentials. Set GEMINI_API_KEY (or GOOGLE_API_KEY) or pass apiKey to createGemini().",
      );
    }

    if (cached !== undefined && cached.apiKey === apiKey) {
      return cached.client;
    }

    const client = new GeminiClient({ apiKey });
    cached = { apiKey, client };
    return client;
  });
}

function buildGeminiClient(options: GeminiProviderOptions): GeminiClient {
  if ("client" in options && options.client !== undefined) {
    rejectManagedOptionsWithInjectedClient("createGemini", options, ["apiKey", "vertexAi"]);
    return new GeminiClient({ client: options.client });
  }

  if ("vertexAi" in options && options.vertexAi !== undefined) {
    if ("apiKey" in options && options.apiKey !== undefined) {
      throw new TypeError("createGemini cannot combine vertexAi with apiKey.");
    }

    return new GeminiClient({ vertexAi: options.vertexAi });
  }

  const apiKey =
    "apiKey" in options && options.apiKey !== undefined ? options.apiKey : readGeminiApiKey();

  if (apiKey === undefined) {
    throw new Error(
      "Missing Gemini credentials. Set GEMINI_API_KEY (or GOOGLE_API_KEY) or pass apiKey to createGemini().",
    );
  }

  return new GeminiClient({ apiKey });
}

function createCallableGeminiProvider(getClient: () => GeminiClient): GeminiProvider {
  const provider = (<
    const ModelId extends GeminiCompletionModelId,
    const Controls extends CompletionModelControls = GeminiControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: GeminiProviderCompletionModelOptions<ModelId, Controls>,
  ): GeminiCompletionModelHandle<Controls> =>
    getClient().completionModel({
      ...options,
      modelId,
    })) as GeminiProvider;

  provider.embedding = (
    modelId: GeminiEmbeddingModelId,
    options?: GeminiProviderEmbeddingModelOptions,
  ): GeminiEmbeddingModelHandle =>
    getClient().embeddingModel({
      ...options,
      modelId,
    });

  provider.image = (
    modelId: GeminiGenerateContentImageModelId | GeminiGenerateImagesModelId,
    options?: GeminiProviderImageModelOptions,
  ): GeminiImageGenerationModelHandle => {
    const client = getClient();

    if (
      options?.api !== undefined &&
      options.api !== "generateContent" &&
      options.api !== "generateImages"
    ) {
      throw new TypeError(
        `Gemini image api must be "generateContent" or "generateImages", received ${String(options.api)}.`,
      );
    }

    const isImagenModel =
      typeof modelId === "string" &&
      (modelId.startsWith("imagen-") || modelId.startsWith("models/imagen-"));
    const api = options?.api ?? (isImagenModel ? "generateImages" : "generateContent");
    return client.imageGenerationModel(
      api === "generateImages"
        ? { api: "generateImages", modelId }
        : { api: "generateContent", modelId },
    );
  };

  provider.transcription = (modelId: GeminiTranscriptionModelId): GeminiTranscriptionModelHandle =>
    getClient().transcriptionModel({ modelId });

  provider.listModels = async (options?: {
    abortSignal?: AbortSignal | undefined;
  }): Promise<ModelList> => getClient().listModels(options);

  return provider;
}

function readGeminiApiKey(): string | undefined {
  return readEnv("GEMINI_API_KEY") ?? readEnv("GOOGLE_API_KEY");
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
