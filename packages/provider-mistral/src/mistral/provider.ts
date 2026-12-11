import { rejectManagedOptionsWithInjectedClient } from "@anvia/core/internal/provider";
import type { ModelList } from "@anvia/core/model-listing";
import type { Mistral } from "@mistralai/mistralai";
import {
  MistralClient,
  type MistralCompletionModelHandle,
  type MistralCompletionModelOptions,
  type MistralEmbeddingModelHandle,
  type MistralOcrModelHandle,
} from "./client";
import type { MistralEmbeddingModelOptions } from "./embedding";
import {
  MISTRAL_OCR_LATEST,
  type MistralCompletionModelId,
  type MistralEmbeddingModelId,
  type MistralOcrModelId,
} from "./models";

type MistralManagedProviderOptions = {
  apiKey?: string | undefined;
  baseUrl?: string | undefined;
  client?: never;
};

type MistralInjectedProviderOptions = {
  client: Mistral;
  apiKey?: never;
  baseUrl?: never;
};

/** Options for constructing a callable Mistral provider via {@link createMistral}. */
export type MistralProviderOptions = MistralManagedProviderOptions | MistralInjectedProviderOptions;

/** Per-model options accepted by {@link MistralProvider}. */
export type MistralProviderCompletionModelOptions = Omit<MistralCompletionModelOptions, "modelId">;

/** Per-model options accepted by {@link MistralProvider.embedding}. */
export type MistralProviderEmbeddingModelOptions = Omit<MistralEmbeddingModelOptions, "modelId">;

/** Callable Mistral provider returning typed Anvia model handles. */
export interface MistralProvider {
  (
    modelId: MistralCompletionModelId,
    options?: MistralProviderCompletionModelOptions,
  ): MistralCompletionModelHandle;
  embedding(
    modelId: MistralEmbeddingModelId,
    options?: MistralProviderEmbeddingModelOptions,
  ): MistralEmbeddingModelHandle;
  ocr(modelId?: MistralOcrModelId): MistralOcrModelHandle;
  listModels(options?: { abortSignal?: AbortSignal | undefined }): Promise<ModelList>;
}

/** Creates a callable Mistral provider. */
export function createMistral(options: MistralProviderOptions = {}): MistralProvider {
  const client = buildMistralClient(options);
  return createCallableMistralProvider(() => client);
}

/** Creates the lazy environment-backed default Mistral callable provider. */
export function createDefaultMistralProvider(): MistralProvider {
  let cached:
    | {
        apiKey: string;
        baseUrl: string | undefined;
        client: MistralClient;
      }
    | undefined;

  return createCallableMistralProvider(() => {
    const apiKey = readEnv("MISTRAL_API_KEY");

    if (apiKey === undefined) {
      cached = undefined;
      throw new Error(
        "Missing Mistral credentials. Set MISTRAL_API_KEY or pass apiKey to createMistral().",
      );
    }

    const baseUrl = readEnv("MISTRAL_BASE_URL");

    if (cached !== undefined && cached.apiKey === apiKey && cached.baseUrl === baseUrl) {
      return cached.client;
    }

    const client = new MistralClient({ apiKey, baseUrl });
    cached = { apiKey, baseUrl, client };
    return client;
  });
}

function buildMistralClient(options: MistralProviderOptions): MistralClient {
  if (options.client !== undefined) {
    rejectManagedOptionsWithInjectedClient("createMistral", options, ["apiKey", "baseUrl"]);
    return new MistralClient({ client: options.client });
  }

  const apiKey = options.apiKey !== undefined ? options.apiKey : readEnv("MISTRAL_API_KEY");

  if (apiKey === undefined) {
    throw new Error(
      "Missing Mistral credentials. Set MISTRAL_API_KEY or pass apiKey to createMistral().",
    );
  }

  return new MistralClient({
    apiKey,
    baseUrl: options.baseUrl ?? readEnv("MISTRAL_BASE_URL"),
  });
}

function createCallableMistralProvider(getClient: () => MistralClient): MistralProvider {
  const provider = ((
    modelId: MistralCompletionModelId,
    options?: MistralProviderCompletionModelOptions,
  ): MistralCompletionModelHandle =>
    getClient().completionModel({
      ...options,
      modelId,
    })) as MistralProvider;

  provider.embedding = (
    modelId: MistralEmbeddingModelId,
    options?: MistralProviderEmbeddingModelOptions,
  ): MistralEmbeddingModelHandle =>
    getClient().embeddingModel({
      ...options,
      modelId,
    });

  provider.ocr = (modelId: MistralOcrModelId = MISTRAL_OCR_LATEST): MistralOcrModelHandle =>
    getClient().ocrModel({ modelId });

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
