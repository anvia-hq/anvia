import type { DecisionModel } from "@anvia/core/decision";
import {
  ModelListingError,
  type ModelList,
  type ModelListingClient,
} from "@anvia/core/model-listing";
import { type Compression, type Fetch, TypeSafeClient } from "@typesafe-ai/sdk";
import { JevDecisionModel } from "./decision";
import type { JevDecisionModelId } from "./models";
import { normalizeJevError } from "./errors";

export type JevClientOptions =
  | {
      apiKey?: string | undefined;
      baseUrl?: string | undefined;
      decisionEndpoint?: string | undefined;
      headers?: Record<string, string> | undefined;
      compression?: Compression | undefined;
      fetch?: Fetch | undefined;
      client?: never;
    }
  | {
      client: TypeSafeClient;
      apiKey?: never;
      baseUrl?: never;
      decisionEndpoint?: never;
      headers?: never;
      compression?: never;
      fetch?: never;
    };

export type JevDecisionModelOptions = { modelId: JevDecisionModelId };
export type JevDecisionModelHandle = DecisionModel<unknown>;

function parseDecisionEndpoint(endpoint: string): { url: string; origin: string } {
  if (typeof endpoint !== "string") {
    throw new TypeError("JevClient decisionEndpoint must be a valid http(s) URL.");
  }

  const trimmed = endpoint.trim();

  if (trimmed.length === 0) {
    throw new TypeError("JevClient decisionEndpoint must be a valid http(s) URL.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new TypeError("JevClient decisionEndpoint must be a valid http(s) URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new TypeError("JevClient decisionEndpoint must be a valid http(s) URL.");
  }

  return { url: trimmed, origin: parsed.origin };
}

export class JevClient implements ModelListingClient {
  private readonly sdk: TypeSafeClient;

  constructor(options: JevClientOptions) {
    if (options.client !== undefined) {
      if (
        ["apiKey", "baseUrl", "decisionEndpoint", "headers", "compression", "fetch"].some(
          (key) => key in options,
        )
      ) {
        throw new TypeError("JevClient cannot combine an injected client with managed options.");
      }

      this.sdk = options.client;
      return;
    }

    const apiKey = options.apiKey ?? process.env.TYPESAFE_API_KEY;

    if (typeof apiKey !== "string" || apiKey.trim().length === 0) {
      throw new TypeError("JevClient requires apiKey or TYPESAFE_API_KEY.");
    }

    const clientOptions: ConstructorParameters<typeof TypeSafeClient>[0] = {
      apiKey,
      retry: { maxRetries: 0 },
      logLevel: "off",
    };

    if (options.baseUrl !== undefined) {
      clientOptions.baseURL = options.baseUrl;
    }

    if (options.headers !== undefined) {
      clientOptions.defaultHeaders = options.headers;
    }

    if (options.compression !== undefined) {
      clientOptions.compression = options.compression;
    }

    let expectedSystemOneUrl: string | undefined;

    if (options.decisionEndpoint !== undefined) {
      const decisionEndpoint = parseDecisionEndpoint(options.decisionEndpoint);

      if (options.baseUrl === undefined) {
        clientOptions.baseURL = decisionEndpoint.origin;
      }

      if (options.fetch === undefined && typeof globalThis.fetch !== "function") {
        throw new TypeError("JevClient requires a fetch implementation.");
      }

      const baseFetch: Fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
      clientOptions.fetch = (input, init) => {
        const method = (init?.method ?? "GET").toUpperCase();

        if (
          method === "POST" &&
          expectedSystemOneUrl !== undefined &&
          input === expectedSystemOneUrl
        ) {
          return baseFetch(decisionEndpoint.url, init);
        }

        return baseFetch(input, init);
      };
    } else if (options.fetch !== undefined) {
      clientOptions.fetch = options.fetch;
    }

    this.sdk = new TypeSafeClient(clientOptions);

    if (options.decisionEndpoint !== undefined) {
      expectedSystemOneUrl = `${this.sdk.baseURL}/v1/systemone`;
    }
  }

  decisionModel(options: JevDecisionModelOptions): JevDecisionModelHandle {
    if (typeof options.modelId !== "string" || options.modelId.trim().length === 0) {
      throw new TypeError("Jev modelId must be a non-empty string.");
    }

    return new JevDecisionModel(this.sdk, options.modelId);
  }

  async listModels(options?: { abortSignal?: AbortSignal | undefined }): Promise<ModelList> {
    try {
      const requestOptions: NonNullable<Parameters<TypeSafeClient["models"]["list"]>[0]> = {
        retry: { maxRetries: 0 },
      };

      if (options?.abortSignal !== undefined) {
        requestOptions.signal = options.abortSignal;
      }

      const models = await this.sdk.models.list(requestOptions);

      if (
        !Array.isArray(models) ||
        models.some(
          (model) =>
            typeof model?.name !== "string" ||
            typeof model.description !== "string" ||
            typeof model.release_date !== "string",
        )
      ) {
        throw new TypeError("Jev returned invalid model metadata.");
      }

      return {
        data: models.map((model) => ({
          id: model.name,
          name: model.name,
          description: model.description,
          type: "decision",
        })),
      };
    } catch (error) {
      const normalized = normalizeJevError(error, options?.abortSignal);

      if (options?.abortSignal?.aborted) {
        throw normalized;
      }

      throw new ModelListingError("Failed to list Jev models.", {
        provider: "jev",
        cause: normalized,
      });
    }
  }
}
