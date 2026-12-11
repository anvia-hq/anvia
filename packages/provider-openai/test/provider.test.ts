import type { ModelListingError } from "@anvia/core/model-listing";
import type OpenAI from "openai";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  createOpenAI,
  createOpenAICompatible,
  GPT_6_LUNA,
  openai,
  OpenAIClient,
  type OpenAICompatibleProviderOptions,
  type OpenAIProviderOptions,
} from "../src/index";
import { OpenAIChatCompletionModel } from "../src/openai/chat-completion";
import { OpenAIResponsesCompletionModel } from "../src/openai/responses";

const ORIGINAL_OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const ORIGINAL_OPENAI_BASE_URL = process.env.OPENAI_BASE_URL;
const ORIGINAL_OPENAI_ORG_ID = process.env.OPENAI_ORG_ID;
const ORIGINAL_OPENAI_PROJECT_ID = process.env.OPENAI_PROJECT_ID;
const ORIGINAL_OPENAI_CUSTOM_HEADERS = process.env.OPENAI_CUSTOM_HEADERS;

function restoreEnvVar(name: string, original: string | undefined): void {
  if (original === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = original;
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  restoreEnvVar("OPENAI_API_KEY", ORIGINAL_OPENAI_API_KEY);
  restoreEnvVar("OPENAI_BASE_URL", ORIGINAL_OPENAI_BASE_URL);
  restoreEnvVar("OPENAI_ORG_ID", ORIGINAL_OPENAI_ORG_ID);
  restoreEnvVar("OPENAI_PROJECT_ID", ORIGINAL_OPENAI_PROJECT_ID);
  restoreEnvVar("OPENAI_CUSTOM_HEADERS", ORIGINAL_OPENAI_CUSTOM_HEADERS);
});

describe("createOpenAI and openai", () => {
  it("defaults to Responses API and supports explicit chat/responses variants", () => {
    const provider = createOpenAI({
      client: { models: { list: async () => ({ data: [{ id: "gpt-6-luna" }] }) } } as never,
    });

    const defaultModel = provider("gpt-6-luna");
    expect(defaultModel).toBeInstanceOf(OpenAIResponsesCompletionModel);
    expect(defaultModel.provider).toBe("openai");
    expect(defaultModel.modelId).toBe("gpt-6-luna");
    expectTypeOf(defaultModel.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "low" | "medium" | "high" | "xhigh" | "max"
    >();

    expect(provider("gpt-6-luna", { api: "chat" })).toBeInstanceOf(OpenAIChatCompletionModel);
    expect(provider.chat("gpt-6-luna")).toBeInstanceOf(OpenAIChatCompletionModel);
    expect(provider.responses("gpt-6-luna")).toBeInstanceOf(OpenAIResponsesCompletionModel);
  });

  it("exposes all OpenAI modalities on the callable provider", async () => {
    const provider = createOpenAI({
      client: {
        models: { list: async () => ({ data: [{ id: "gpt-6-luna" }] }) },
      } as never,
    });

    expect(provider.embedding("text-embedding-3-small", { dimensions: 512 }).dimensions).toBe(512);
    expect(provider.image("gpt-image-2").modelId).toBe("gpt-image-2");
    expect(provider.speech("gpt-4o-mini-tts").modelId).toBe("gpt-4o-mini-tts");
    expect(provider.transcription("gpt-transcribe").modelId).toBe("gpt-transcribe");
    expect(provider.decision(GPT_6_LUNA).modelId).toBe(GPT_6_LUNA);
    await expect(provider.listModels()).resolves.toEqual({ data: [{ id: "gpt-6-luna" }] });
  });

  it("reads OPENAI_API_KEY and OPENAI_BASE_URL when omitted and rejects mixed or blank options", async () => {
    delete process.env.OPENAI_API_KEY;
    expect(() => createOpenAI()).toThrow("Missing OpenAI credentials");

    const capturedUrls: string[] = [];
    const fetchStub = vi.fn(async (url: string | URL | Request) => {
      capturedUrls.push(String(url));
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    process.env.OPENAI_API_KEY = "sk-env-key";
    process.env.OPENAI_BASE_URL = "https://proxy.example.com/v1 ";
    const envProvider = createOpenAI({ fetch: fetchStub as typeof fetch });
    expect(envProvider("gpt-6-luna")).toBeInstanceOf(OpenAIResponsesCompletionModel);
    await envProvider.listModels();
    expect(capturedUrls).toEqual(["https://proxy.example.com/v1/models"]);

    expect(() => createOpenAI({ apiKey: "   " })).toThrow(
      "Missing OpenAI credentials. Set OPENAI_API_KEY or pass apiKey to createOpenAI().",
    );
    expect(() => createOpenAI({ baseUrl: "   " })).toThrow(
      "createOpenAI baseUrl must be a non-empty string when provided.",
    );

    const mixed = { client: {} as OpenAI, apiKey: "sk-test" };
    expectTypeOf(mixed).not.toMatchTypeOf<OpenAIProviderOptions>();
    expect(() => createOpenAI(mixed as never)).toThrow(
      "createOpenAI cannot combine client with apiKey",
    );
  });

  it("lazily resolves env, invalidates cache on env changes, rejects listModels asynchronously, and preserves namespace compatibility", async () => {
    expect(openai.OpenAIClient).toBe(OpenAIClient);
    expect(openai.GPT_6_LUNA).toBe(GPT_6_LUNA);
    expect(Object.getOwnPropertyDescriptor(openai, "OpenAIClient")?.writable).toBe(false);
    expectTypeOf<openai.OpenAIClientOptions>().toEqualTypeOf<
      ConstructorParameters<typeof OpenAIClient>[0]
    >();

    delete process.env.OPENAI_API_KEY;
    expect(() => openai("gpt-6-luna")).toThrow("Missing OpenAI credentials");
    await expect(openai.listModels()).rejects.toThrow("Missing OpenAI credentials");

    const calls: { url: string; auth: string | undefined; org: string | undefined }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(url),
        auth: headers.get("authorization") ?? undefined,
        org: headers.get("openai-organization") ?? undefined,
      });
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    process.env.OPENAI_API_KEY = "sk-first";
    process.env.OPENAI_BASE_URL = "https://first.example.com/v1";
    delete process.env.OPENAI_ORG_ID;
    await openai.listModels();
    await openai.listModels();

    process.env.OPENAI_API_KEY = "sk-second";
    await openai.listModels();

    process.env.OPENAI_BASE_URL = "https://second.example.com/v1";
    await openai.listModels();

    process.env.OPENAI_ORG_ID = "org-updated";
    await openai.listModels();

    expect(calls).toEqual([
      { url: "https://first.example.com/v1/models", auth: "Bearer sk-first", org: undefined },
      { url: "https://first.example.com/v1/models", auth: "Bearer sk-first", org: undefined },
      { url: "https://first.example.com/v1/models", auth: "Bearer sk-second", org: undefined },
      { url: "https://second.example.com/v1/models", auth: "Bearer sk-second", org: undefined },
      {
        url: "https://second.example.com/v1/models",
        auth: "Bearer sk-second",
        org: "org-updated",
      },
    ]);

    delete process.env.OPENAI_API_KEY;
    await expect(openai.listModels()).rejects.toThrow("Missing OpenAI credentials");
  });
});

describe("createOpenAICompatible", () => {
  it("validates name, baseUrl, apiKey, and injected client conflicts", () => {
    expect(() =>
      createOpenAICompatible({ name: "  ", baseUrl: "http://localhost:11434/v1" }),
    ).toThrow("createOpenAICompatible name must be a non-empty string.");
    expect(() => createOpenAICompatible({ name: "ollama", baseUrl: "not-a-url" })).toThrow(
      "createOpenAICompatible baseUrl must be a valid HTTP(S) URL.",
    );
    expect(() => createOpenAICompatible({ name: "ollama", baseUrl: "ftp://localhost/v1" })).toThrow(
      "createOpenAICompatible baseUrl must use http: or https:.",
    );
    expect(() =>
      createOpenAICompatible({
        name: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: "   ",
      }),
    ).toThrow("createOpenAICompatible apiKey must be a non-empty string when provided.");

    const mixed = { name: "custom", client: {} as OpenAI, baseUrl: "http://localhost:11434/v1" };
    expectTypeOf(mixed).not.toMatchTypeOf<OpenAICompatibleProviderOptions>();
    expect(() => createOpenAICompatible(mixed as never)).toThrow(
      "createOpenAICompatible cannot combine client with baseUrl",
    );
  });

  it("defaults to chat completions with custom provider identity and supports responses/model overrides", () => {
    const provider = createOpenAICompatible<"qwen3:32b" | "llama4">({
      name: "ollama",
      client: {
        models: { list: async () => ({ data: [{ id: "qwen3:32b" }] }) },
      } as never,
    });

    const chatModel = provider("qwen3:32b");
    expect(chatModel).toBeInstanceOf(OpenAIChatCompletionModel);
    expect(chatModel.provider).toBe("ollama");
    expect(chatModel.controls).toBeUndefined();
    expect(chatModel.contextLimits).toBeUndefined();
    expect(
      chatModel.traceRequest?.({
        chatHistory: [{ role: "user", content: "hi" }],
        documents: [],
        tools: [],
      }),
    ).toMatchObject({ provider: "ollama-chat" });

    const responsesModel = provider.responses("llama4", {
      contextLimits: { contextWindow: 64_000, maxOutputTokens: 8_192 },
      controls: {
        reasoningEffort: {
          type: "select",
          label: "Reasoning",
          options: ["low", "high"] as const,
        },
      },
    });
    expect(responsesModel).toBeInstanceOf(OpenAIResponsesCompletionModel);
    expect(responsesModel.provider).toBe("ollama");
    expect(responsesModel.capabilities.providerTools).toBe(false);
    expect(responsesModel.contextLimits).toEqual({ contextWindow: 64_000, maxOutputTokens: 8_192 });
    expect(responsesModel.controls?.reasoningEffort.options).toEqual(["low", "high"]);
    expect(
      responsesModel.traceRequest?.({
        chatHistory: [{ role: "user", content: "hi" }],
        documents: [],
        tools: [],
      }),
    ).toMatchObject({ provider: "ollama" });

    const responsesDefault = createOpenAICompatible({
      name: "gateway",
      api: "responses",
      capabilities: { outputSchema: false },
      client: {} as OpenAI,
    });
    expect(responsesDefault("model-a")).toBeInstanceOf(OpenAIResponsesCompletionModel);
    expect(responsesDefault("model-a").capabilities.outputSchema).toBe(false);
    expect(
      responsesDefault.chat("model-a", { capabilities: { outputSchema: true } }),
    ).toBeInstanceOf(OpenAIChatCompletionModel);
    expect(
      responsesDefault.chat("model-a", { capabilities: { outputSchema: true } }).capabilities
        .outputSchema,
    ).toBe(true);

    const embeddingModel = provider.embedding("nomic-embed-text", { dimensions: 768 });
    expect(embeddingModel.provider).toBe("ollama");
    expect(embeddingModel.dimensions).toBe(768);
  });

  it("ignores undefined capability overrides and enforces false capability overrides during completion", async () => {
    const createChat = vi.fn();
    const provider = createOpenAICompatible({
      name: "local-llm",
      client: {
        chat: { completions: { create: createChat } },
      } as never,
      capabilities: { outputSchema: undefined } as never,
    });

    expect(provider("model-with-undefined-override").capabilities.outputSchema).toBe(true);

    const restricted = provider("small-model", { capabilities: { outputSchema: false } });
    expect(restricted.capabilities.outputSchema).toBe(false);

    await expect(
      restricted.completion({
        chatHistory: [{ role: "user", content: "hi" }],
        documents: [],
        tools: [],
        outputSchema: { type: "object" },
      }),
    ).rejects.toThrow("local-llm:small-model does not support output schemas.");
    expect(createChat).not.toHaveBeenCalled();
  });

  it("trims baseUrl and never leaks OPENAI_API_KEY, OPENAI_ORG_ID, OPENAI_PROJECT_ID, or OPENAI_CUSTOM_HEADERS", async () => {
    process.env.OPENAI_API_KEY = "sk-secret-do-not-leak";
    process.env.OPENAI_ORG_ID = "org-secret-do-not-leak";
    process.env.OPENAI_PROJECT_ID = "proj-secret-do-not-leak";
    process.env.OPENAI_CUSTOM_HEADERS = "X-Secret-Proxy: leak-me\nX-Another-Secret: nope";

    const captured: { url: string; headers: Record<string, string> }[] = [];
    const fetchStub = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      captured.push({
        url: String(url),
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
      });
      return new Response(JSON.stringify({ data: [{ id: "qwen3:32b" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const ollama = createOpenAICompatible({
      name: "ollama",
      baseUrl: "  http://localhost:11434/v1  ",
      headers: { Authorization: undefined } as unknown as Record<string, string>,
      fetch: fetchStub as typeof fetch,
    });

    await expect(ollama.listModels()).resolves.toEqual({ data: [{ id: "qwen3:32b" }] });
    expect(captured).toHaveLength(1);
    expect(captured[0]?.url).toBe("http://localhost:11434/v1/models");
    expect(captured[0]?.headers.authorization).toBeUndefined();
    expect(captured[0]?.headers["openai-organization"]).toBeUndefined();
    expect(captured[0]?.headers["openai-project"]).toBeUndefined();
    expect(captured[0]?.headers["x-secret-proxy"]).toBeUndefined();
    expect(captured[0]?.headers["x-another-secret"]).toBeUndefined();
  });

  it("preserves explicit Authorization header in keyless mode and sends Bearer token when apiKey is set", async () => {
    const capturedHeaders: Record<string, string>[] = [];
    const fetchStub = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      capturedHeaders.push(Object.fromEntries(new Headers(init?.headers).entries()));
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const customAuth = createOpenAICompatible({
      name: "proxy",
      baseUrl: "https://proxy.example.com/v1",
      headers: { authorization: "Custom token-123" },
      fetch: fetchStub as typeof fetch,
    });
    await customAuth.listModels();

    const openrouter = createOpenAICompatible({
      name: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "or-key-456",
      fetch: fetchStub as typeof fetch,
    });
    await openrouter.listModels();

    expect(capturedHeaders[0]?.authorization).toBe("Custom token-123");
    expect(capturedHeaders[1]?.authorization).toBe("Bearer or-key-456");
  });

  it("labels ModelListingError with the compatible provider name", async () => {
    const provider = createOpenAICompatible({
      name: "openrouter",
      client: {
        models: {
          list: async () => {
            throw Object.assign(new Error("Unauthorized"), { status: 401 });
          },
        },
      } as never,
    });

    let caught: unknown;

    try {
      await provider.listModels();
    } catch (error) {
      caught = error;
    }

    expect((caught as ModelListingError).provider).toBe("openrouter");
    expect((caught as ModelListingError).statusCode).toBe(401);
  });
});
