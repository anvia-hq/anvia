import {
  type CompletionModelCapabilities,
  type CompletionModelControls,
  defineCompletionModelControls,
  type ModelContextLimits,
  type NoCompletionModelControls,
} from "@anvia/core/completion";
import {
  rejectManagedOptionsWithInjectedClient,
  requireModelId,
  validateOptionalPositiveSafeInteger,
} from "@anvia/core/internal/provider";
import type { ModelList } from "@anvia/core/model-listing";
import OpenAI from "openai";
import { OpenAIChatCompletionModel } from "./chat-completion";
import type { OpenAICompletionModel, OpenAIEmbeddingModelHandle } from "./client";
import { OpenAIEmbeddingModel } from "./embedding";
import { listOpenAIModels } from "./model-listing";
import {
  mergeCompletionCapabilities,
  OPENAI_CHAT_DEFAULT_CAPABILITIES,
  OPENAI_RESPONSES_DEFAULT_CAPABILITIES,
} from "./model-metadata";
import type { OpenAIProviderEmbeddingModelOptions } from "./provider";
import { OpenAIResponsesCompletionModel } from "./responses";

const KEYLESS_API_KEY_PLACEHOLDER = "anvia-no-api-key";

type OpenAICompatibleSharedOptions = {
  /** Provider identifier stamped on models, traces, and listing errors. */
  name: string;
  /** Default wire API for completion models. Defaults to `"chat"`. */
  api?: "chat" | "responses" | undefined;
  /** Default capability overrides merged into created completion models. */
  capabilities?: Partial<CompletionModelCapabilities> | undefined;
};

type OpenAICompatibleManagedOptions = OpenAICompatibleSharedOptions & {
  baseUrl: string;
  apiKey?: string | undefined;
  headers?: Record<string, string> | undefined;
  fetch?: typeof fetch | undefined;
  client?: never;
};

type OpenAICompatibleInjectedOptions = OpenAICompatibleSharedOptions & {
  client: OpenAI;
  baseUrl?: never;
  apiKey?: never;
  headers?: never;
  fetch?: never;
};

/** Options for constructing an OpenAI-compatible provider via {@link createOpenAICompatible}. */
export type OpenAICompatibleProviderOptions =
  | OpenAICompatibleManagedOptions
  | OpenAICompatibleInjectedOptions;

/** Per-model options accepted by {@link OpenAICompatibleProvider}. */
export type OpenAICompatibleModelOptions<
  Controls extends CompletionModelControls = NoCompletionModelControls,
> = {
  api?: "chat" | "responses" | undefined;
  contextLimits?: ModelContextLimits | undefined;
  controls?: Controls | undefined;
  capabilities?: Partial<CompletionModelCapabilities> | undefined;
};

/** Per-model options accepted by `.chat()` and `.responses()` on {@link OpenAICompatibleProvider}. */
export type OpenAICompatibleVariantModelOptions<
  Controls extends CompletionModelControls = NoCompletionModelControls,
> = Omit<OpenAICompatibleModelOptions<Controls>, "api">;

/** Callable provider for third-party and local OpenAI-compatible endpoints. */
export interface OpenAICompatibleProvider<ModelId extends string = string> {
  <const Controls extends CompletionModelControls = NoCompletionModelControls>(
    modelId: ModelId,
    options?: OpenAICompatibleModelOptions<Controls>,
  ): OpenAICompletionModel<Controls>;
  chat<const Controls extends CompletionModelControls = NoCompletionModelControls>(
    modelId: ModelId,
    options?: OpenAICompatibleVariantModelOptions<Controls>,
  ): OpenAICompletionModel<Controls>;
  responses<const Controls extends CompletionModelControls = NoCompletionModelControls>(
    modelId: ModelId,
    options?: OpenAICompatibleVariantModelOptions<Controls>,
  ): OpenAICompletionModel<Controls>;
  embedding(
    modelId: string,
    options?: OpenAIProviderEmbeddingModelOptions,
  ): OpenAIEmbeddingModelHandle;
  listModels(options?: { abortSignal?: AbortSignal | undefined }): Promise<ModelList>;
}

/** Creates a callable provider for an OpenAI-compatible endpoint such as OpenRouter or Ollama. */
export function createOpenAICompatible<ModelId extends string = string>(
  options: OpenAICompatibleProviderOptions,
): OpenAICompatibleProvider<ModelId> {
  const providerName = requireProviderName(options.name);
  const defaultApi = options.api ?? "chat";
  const defaultCapabilities = options.capabilities;
  const sdk = buildCompatibleSdk(options);

  const createCompletionModel = <
    const Controls extends CompletionModelControls = NoCompletionModelControls,
  >(
    modelId: ModelId,
    api: "chat" | "responses",
    modelOptions?: OpenAICompatibleVariantModelOptions<Controls>,
  ): OpenAICompletionModel<Controls> => {
    const validatedModelId = requireModelId(modelId);
    const controls = (
      modelOptions?.controls === undefined
        ? undefined
        : defineCompletionModelControls(modelOptions.controls)
    ) as Controls | undefined;

    if (api === "responses") {
      return new OpenAIResponsesCompletionModel(
        sdk,
        validatedModelId,
        modelOptions?.contextLimits,
        controls,
        {
          provider: providerName,
          capabilities: mergeCompletionCapabilities(
            OPENAI_RESPONSES_DEFAULT_CAPABILITIES,
            { providerTools: false },
            defaultCapabilities,
            modelOptions?.capabilities,
          ),
        },
      );
    }

    return new OpenAIChatCompletionModel(
      sdk,
      validatedModelId,
      modelOptions?.contextLimits,
      controls,
      {
        provider: providerName,
        capabilities: mergeCompletionCapabilities(
          OPENAI_CHAT_DEFAULT_CAPABILITIES,
          defaultCapabilities,
          modelOptions?.capabilities,
        ),
      },
    );
  };

  const provider = (<const Controls extends CompletionModelControls = NoCompletionModelControls>(
    modelId: ModelId,
    modelOptions?: OpenAICompatibleModelOptions<Controls>,
  ): OpenAICompletionModel<Controls> =>
    createCompletionModel(
      modelId,
      modelOptions?.api ?? defaultApi,
      modelOptions,
    )) as OpenAICompatibleProvider<ModelId>;

  provider.chat = <const Controls extends CompletionModelControls = NoCompletionModelControls>(
    modelId: ModelId,
    modelOptions?: OpenAICompatibleVariantModelOptions<Controls>,
  ): OpenAICompletionModel<Controls> => createCompletionModel(modelId, "chat", modelOptions);

  provider.responses = <const Controls extends CompletionModelControls = NoCompletionModelControls>(
    modelId: ModelId,
    modelOptions?: OpenAICompatibleVariantModelOptions<Controls>,
  ): OpenAICompletionModel<Controls> => createCompletionModel(modelId, "responses", modelOptions);

  provider.embedding = (
    modelId: string,
    modelOptions?: OpenAIProviderEmbeddingModelOptions,
  ): OpenAIEmbeddingModelHandle => {
    const validatedModelId = requireModelId(modelId);
    validateOptionalPositiveSafeInteger(modelOptions?.dimensions, "dimensions");
    validateOptionalPositiveSafeInteger(modelOptions?.maxBatchSize, "maxBatchSize");
    return new OpenAIEmbeddingModel(
      sdk,
      {
        ...modelOptions,
        modelId: validatedModelId,
      },
      providerName,
    );
  };

  provider.listModels = async (listOptions?: {
    abortSignal?: AbortSignal | undefined;
  }): Promise<ModelList> => listOpenAIModels(sdk, listOptions, providerName);

  return provider;
}

function buildCompatibleSdk(options: OpenAICompatibleProviderOptions): OpenAI {
  if (options.client !== undefined) {
    rejectManagedOptionsWithInjectedClient("createOpenAICompatible", options, [
      "baseUrl",
      "apiKey",
      "headers",
      "fetch",
    ]);
    return options.client;
  }

  const baseURL = validateBaseUrl(options.baseUrl);
  const hasApiKey = options.apiKey !== undefined;

  if (hasApiKey && (typeof options.apiKey !== "string" || options.apiKey.trim().length === 0)) {
    throw new TypeError("createOpenAICompatible apiKey must be a non-empty string when provided.");
  }

  const defaultHeaders = buildDefaultHeaders(options.headers, !hasApiKey);
  return new OpenAI({
    apiKey: hasApiKey ? options.apiKey : KEYLESS_API_KEY_PLACEHOLDER,
    organization: null,
    project: null,
    adminAPIKey: null,
    webhookSecret: null,
    baseURL,
    defaultHeaders,
    fetch: options.fetch,
    maxRetries: 0,
  });
}

function buildDefaultHeaders(
  headers: Record<string, string> | undefined,
  stripDefaultAuthorization: boolean,
): Record<string, string | null> | undefined {
  const result: Record<string, string | null> = {};
  let hasEntries = false;

  for (const name of readEnvCustomHeaderNames()) {
    result[name] = null;
    hasEntries = true;
  }

  let hasExplicitAuthorization = false;

  if (headers !== undefined) {
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined) {
        continue;
      }

      if (key.toLowerCase() === "authorization") {
        hasExplicitAuthorization = true;
      }

      result[key] = value;
      hasEntries = true;
    }
  }

  if (stripDefaultAuthorization && !hasExplicitAuthorization) {
    result.Authorization = null;
    hasEntries = true;
  }

  return hasEntries ? result : undefined;
}

function readEnvCustomHeaderNames(): string[] {
  if (typeof process === "undefined" || process.env === undefined) {
    return [];
  }

  const raw = process.env.OPENAI_CUSTOM_HEADERS;

  if (typeof raw !== "string" || raw.trim().length === 0) {
    return [];
  }

  const names: string[] = [];

  for (const line of raw.split(/\r?\n/)) {
    const colonIndex = line.indexOf(":");

    if (colonIndex <= 0) {
      continue;
    }

    const name = line.slice(0, colonIndex).trim();

    if (name.length > 0) {
      names.push(name);
    }
  }

  return names;
}

function requireProviderName(name: unknown): string {
  if (typeof name !== "string" || name.trim().length === 0) {
    throw new TypeError("createOpenAICompatible name must be a non-empty string.");
  }

  return name.trim();
}

function validateBaseUrl(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError("createOpenAICompatible baseUrl must be a non-empty HTTP(S) URL.");
  }

  const trimmed = value.trim();
  let url: URL;

  try {
    url = new URL(trimmed);
  } catch {
    throw new TypeError("createOpenAICompatible baseUrl must be a valid HTTP(S) URL.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TypeError("createOpenAICompatible baseUrl must use http: or https:.");
  }

  return trimmed;
}
