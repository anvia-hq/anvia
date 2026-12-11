import type Anthropic from "@anthropic-ai/sdk";
import type { CompletionModelControls } from "@anvia/core/completion";
import { rejectManagedOptionsWithInjectedClient } from "@anvia/core/internal/provider";
import type { ModelList } from "@anvia/core/model-listing";
import {
  AnthropicClient,
  type AnthropicCompletionModelHandle,
  type AnthropicCompletionModelOptions,
} from "./client";
import type { AnthropicControlsFor } from "./controls";
import type { AnthropicCompletionModelId } from "./models";
import {
  AnthropicVertexClient,
  type AnthropicVertexClientOptions,
  type AnthropicVertexCompletionModelHandle,
} from "./vertex-client";

type AnthropicManagedProviderOptions = {
  apiKey?: string | undefined;
  baseUrl?: string | undefined;
  client?: never;
};

type AnthropicInjectedProviderOptions = {
  client: Anthropic;
  apiKey?: never;
  baseUrl?: never;
};

/** Options for constructing a callable Anthropic provider via {@link createAnthropic}. */
export type AnthropicProviderOptions =
  | AnthropicManagedProviderOptions
  | AnthropicInjectedProviderOptions;

/** Per-model options accepted by {@link AnthropicProvider} and {@link AnthropicVertexProvider}. */
export type AnthropicProviderCompletionModelOptions<
  ModelId extends AnthropicCompletionModelId = AnthropicCompletionModelId,
  Controls extends CompletionModelControls = AnthropicControlsFor<ModelId>,
> = Omit<AnthropicCompletionModelOptions<ModelId, Controls>, "modelId">;

/** Callable Anthropic provider returning typed Anvia model handles. */
export interface AnthropicProvider {
  <
    const ModelId extends AnthropicCompletionModelId,
    const Controls extends CompletionModelControls = AnthropicControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: AnthropicProviderCompletionModelOptions<ModelId, Controls>,
  ): AnthropicCompletionModelHandle<Controls>;
  listModels(options?: { abortSignal?: AbortSignal | undefined }): Promise<ModelList>;
}

/** Callable Anthropic Vertex AI provider returning typed Anvia model handles. */
export interface AnthropicVertexProvider {
  <
    const ModelId extends AnthropicCompletionModelId,
    const Controls extends CompletionModelControls = AnthropicControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: AnthropicProviderCompletionModelOptions<ModelId, Controls>,
  ): AnthropicVertexCompletionModelHandle<Controls>;
}

/** Creates a callable Anthropic provider. */
export function createAnthropic(options: AnthropicProviderOptions = {}): AnthropicProvider {
  const client = buildAnthropicClient(options);
  return createCallableAnthropicProvider(() => client);
}

/** Creates a callable Anthropic Vertex AI provider. */
export function createAnthropicVertex(
  options: AnthropicVertexClientOptions = {},
): AnthropicVertexProvider {
  if ("client" in options && options.client !== undefined) {
    const { client: _client, ...rest } = options;
    const conflict = Object.keys(rest)[0];

    if (conflict !== undefined) {
      throw new TypeError(`createAnthropicVertex cannot combine client with ${conflict}.`);
    }
  }

  const client = new AnthropicVertexClient(options);
  return <
    const ModelId extends AnthropicCompletionModelId,
    const Controls extends CompletionModelControls = AnthropicControlsFor<ModelId>,
  >(
    modelId: ModelId,
    modelOptions?: AnthropicProviderCompletionModelOptions<ModelId, Controls>,
  ): AnthropicVertexCompletionModelHandle<Controls> =>
    client.completionModel({
      ...modelOptions,
      modelId,
    });
}

/** Creates the lazy environment-backed default Anthropic callable provider. */
export function createDefaultAnthropicProvider(): AnthropicProvider {
  let cached:
    | {
        apiKey: string;
        baseUrl: string | undefined;
        client: AnthropicClient;
      }
    | undefined;

  return createCallableAnthropicProvider(() => {
    const apiKey = readEnv("ANTHROPIC_API_KEY");

    if (apiKey === undefined) {
      cached = undefined;
      throw new Error(
        "Missing Anthropic credentials. Set ANTHROPIC_API_KEY or pass apiKey to createAnthropic().",
      );
    }

    const baseUrl = readEnv("ANTHROPIC_BASE_URL");

    if (cached !== undefined && cached.apiKey === apiKey && cached.baseUrl === baseUrl) {
      return cached.client;
    }

    const client = new AnthropicClient({ apiKey, baseUrl });
    cached = { apiKey, baseUrl, client };
    return client;
  });
}

function buildAnthropicClient(options: AnthropicProviderOptions): AnthropicClient {
  if (options.client !== undefined) {
    rejectManagedOptionsWithInjectedClient("createAnthropic", options, ["apiKey", "baseUrl"]);
    return new AnthropicClient({ client: options.client });
  }

  const apiKey = options.apiKey !== undefined ? options.apiKey : readEnv("ANTHROPIC_API_KEY");

  if (apiKey === undefined) {
    throw new Error(
      "Missing Anthropic credentials. Set ANTHROPIC_API_KEY or pass apiKey to createAnthropic().",
    );
  }

  return new AnthropicClient({
    apiKey,
    baseUrl: options.baseUrl ?? readEnv("ANTHROPIC_BASE_URL"),
  });
}

function createCallableAnthropicProvider(getClient: () => AnthropicClient): AnthropicProvider {
  const provider = (<
    const ModelId extends AnthropicCompletionModelId,
    const Controls extends CompletionModelControls = AnthropicControlsFor<ModelId>,
  >(
    modelId: ModelId,
    options?: AnthropicProviderCompletionModelOptions<ModelId, Controls>,
  ): AnthropicCompletionModelHandle<Controls> =>
    getClient().completionModel({
      ...options,
      modelId,
    })) as AnthropicProvider;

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
