import type OpenAI from "openai";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { AzureOpenAIResponsesCompletionModel } from "../src/azure/responses";
import {
  azure,
  AzureOpenAIClient,
  type AzureOpenAIProviderOptions,
  createAzureOpenAI,
} from "../src/index";

const ORIGINAL_AZURE_ENDPOINT = process.env.AZURE_OPENAI_ENDPOINT;
const ORIGINAL_AZURE_BASE_URL = process.env.AZURE_OPENAI_BASE_URL;
const ORIGINAL_AZURE_API_KEY = process.env.AZURE_OPENAI_API_KEY;

afterEach(() => {
  vi.restoreAllMocks();

  if (ORIGINAL_AZURE_ENDPOINT === undefined) {
    delete process.env.AZURE_OPENAI_ENDPOINT;
  } else {
    process.env.AZURE_OPENAI_ENDPOINT = ORIGINAL_AZURE_ENDPOINT;
  }

  if (ORIGINAL_AZURE_BASE_URL === undefined) {
    delete process.env.AZURE_OPENAI_BASE_URL;
  } else {
    process.env.AZURE_OPENAI_BASE_URL = ORIGINAL_AZURE_BASE_URL;
  }

  if (ORIGINAL_AZURE_API_KEY === undefined) {
    delete process.env.AZURE_OPENAI_API_KEY;
  } else {
    process.env.AZURE_OPENAI_API_KEY = ORIGINAL_AZURE_API_KEY;
  }
});

describe("createAzureOpenAI and azure", () => {
  it("defaults to Responses API and supports explicit chat/responses and all modalities", async () => {
    const provider = createAzureOpenAI({
      client: {
        models: { list: async () => ({ data: [{ id: "gpt-6-luna" }] }) },
      } as never,
    });

    const defaultModel = provider("gpt-6-luna");
    expect(defaultModel).toBeInstanceOf(AzureOpenAIResponsesCompletionModel);
    expect(defaultModel.provider).toBe("azure-openai");
    expectTypeOf(defaultModel.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "low" | "medium" | "high" | "xhigh" | "max"
    >();

    const responsesModel = provider.responses("gpt-6-luna");
    const chatModel = provider.chat("gpt-6-luna");
    expectTypeOf(responsesModel.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "low" | "medium" | "high" | "xhigh" | "max"
    >();
    expectTypeOf(chatModel.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "low" | "medium" | "high" | "xhigh" | "max"
    >();
    expect(provider("gpt-6-luna", { api: "chat" })).not.toBeInstanceOf(
      AzureOpenAIResponsesCompletionModel,
    );
    expect(responsesModel).toBeInstanceOf(AzureOpenAIResponsesCompletionModel);
    expect(chatModel.provider).toBe("azure-openai");
    expect(chatModel).not.toBeInstanceOf(AzureOpenAIResponsesCompletionModel);
    expect(provider.embedding("text-embedding-3-small").provider).toBe("azure-openai");
    expect(provider.image("gpt-image-2").provider).toBe("azure-openai");
    expect(provider.speech("gpt-4o-mini-tts").provider).toBe("azure-openai");
    expect(provider.transcription("gpt-transcribe").provider).toBe("azure-openai");
    await expect(provider.listModels()).resolves.toEqual({ data: [{ id: "gpt-6-luna" }] });
  });

  it("validates endpoint, credential, blank apiKey, and injected client conflicts", () => {
    process.env.AZURE_OPENAI_ENDPOINT = "https://example.openai.azure.com";
    process.env.AZURE_OPENAI_API_KEY = "azure-env-key";

    expect(() =>
      createAzureOpenAI({
        endpoint: "https://example.openai.azure.com",
        baseUrl: "https://example.services.ai.azure.com/openai/v1",
      } as never),
    ).toThrow("createAzureOpenAI requires exactly one of endpoint or baseUrl.");

    expect(() =>
      createAzureOpenAI({
        endpoint: "https://example.openai.azure.com",
        apiKey: "azure-key",
        azureADTokenProvider: async () => "entra-token",
      } as never),
    ).toThrow("createAzureOpenAI requires exactly one of apiKey or azureADTokenProvider.");

    expect(() => createAzureOpenAI({ apiKey: "   " })).toThrow(
      "AzureOpenAIClient apiKey must be a non-empty string.",
    );

    const entraProvider = createAzureOpenAI({
      azureADTokenProvider: async () => "entra-token",
    });
    expect(entraProvider("my-deployment")).toBeInstanceOf(AzureOpenAIResponsesCompletionModel);

    const mixed = { client: {} as OpenAI, endpoint: "https://example.openai.azure.com" };
    expectTypeOf(mixed).not.toMatchTypeOf<AzureOpenAIProviderOptions>();
    expect(() => createAzureOpenAI(mixed as never)).toThrow(
      "createAzureOpenAI cannot combine client with endpoint",
    );
  });

  it("resolves env lazily, rejects listModels asynchronously, invalidates cache, and preserves namespace compatibility", async () => {
    expect(azure.AzureOpenAIClient).toBe(AzureOpenAIClient);
    expect(Object.getOwnPropertyDescriptor(azure, "AzureOpenAIClient")?.writable).toBe(false);
    expectTypeOf<azure.AzureOpenAIClientOptions>().toEqualTypeOf<
      ConstructorParameters<typeof AzureOpenAIClient>[0]
    >();

    delete process.env.AZURE_OPENAI_ENDPOINT;
    delete process.env.AZURE_OPENAI_BASE_URL;
    delete process.env.AZURE_OPENAI_API_KEY;
    expect(() => createAzureOpenAI()).toThrow("Missing Azure OpenAI endpoint");
    expect(() => azure("my-deployment")).toThrow("Missing Azure OpenAI endpoint");
    await expect(azure.listModels()).rejects.toThrow("Missing Azure OpenAI endpoint");

    process.env.AZURE_OPENAI_ENDPOINT = "https://first.openai.azure.com";
    expect(() => azure("my-deployment")).toThrow("Missing Azure OpenAI credentials");
    await expect(azure.listModels()).rejects.toThrow("Missing Azure OpenAI credentials");

    const calls: { url: string; auth: string | undefined }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      calls.push({
        url: String(url),
        auth: new Headers(init?.headers).get("authorization") ?? undefined,
      });
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    process.env.AZURE_OPENAI_API_KEY = "azure-first";
    await azure.listModels();
    await azure.listModels();

    process.env.AZURE_OPENAI_API_KEY = "azure-second";
    await azure.listModels();

    delete process.env.AZURE_OPENAI_ENDPOINT;
    process.env.AZURE_OPENAI_BASE_URL = "https://second.services.ai.azure.com/openai/v1";
    await azure.listModels();

    expect(calls).toEqual([
      { url: "https://first.openai.azure.com/openai/v1/models", auth: "Bearer azure-first" },
      { url: "https://first.openai.azure.com/openai/v1/models", auth: "Bearer azure-first" },
      { url: "https://first.openai.azure.com/openai/v1/models", auth: "Bearer azure-second" },
      {
        url: "https://second.services.ai.azure.com/openai/v1/models",
        auth: "Bearer azure-second",
      },
    ]);

    delete process.env.AZURE_OPENAI_API_KEY;
    await expect(azure.listModels()).rejects.toThrow("Missing Azure OpenAI credentials");
  });
});
