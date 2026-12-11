import type OpenAI from "openai";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  createGrok,
  grok,
  GROK_4_6,
  GROK_IMAGINE_IMAGE,
  GrokClient,
  type GrokProviderOptions,
  tools,
} from "../src/index";

const ORIGINAL_XAI_API_KEY = process.env.XAI_API_KEY;
const ORIGINAL_XAI_BASE_URL = process.env.XAI_BASE_URL;

afterEach(() => {
  vi.restoreAllMocks();

  if (ORIGINAL_XAI_API_KEY === undefined) {
    delete process.env.XAI_API_KEY;
  } else {
    process.env.XAI_API_KEY = ORIGINAL_XAI_API_KEY;
  }

  if (ORIGINAL_XAI_BASE_URL === undefined) {
    delete process.env.XAI_BASE_URL;
  } else {
    process.env.XAI_BASE_URL = ORIGINAL_XAI_BASE_URL;
  }
});

describe("createGrok and grok", () => {
  it("defaults to Responses API with providerTools enabled and exposes all modalities", async () => {
    const provider = createGrok({
      client: {
        models: { list: async () => ({ data: [{ id: GROK_4_6 }] }) },
      } as never,
      http: { apiKey: "xai-test" },
    });

    const defaultModel = provider(GROK_4_6);
    expect(defaultModel.provider).toBe("grok");
    expect(defaultModel.capabilities.providerTools).toBe(true);
    expectTypeOf(defaultModel.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "low" | "medium" | "high" | "xhigh"
    >();

    const responsesModel = provider.responses(GROK_4_6);
    const chatModel = provider.chat(GROK_4_6);
    expectTypeOf(responsesModel.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "low" | "medium" | "high" | "xhigh"
    >();
    expectTypeOf(chatModel.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "low" | "medium" | "high" | "xhigh"
    >();
    expect(provider(GROK_4_6, { api: "chat" }).capabilities.providerTools).toBeUndefined();
    expect(responsesModel.capabilities.providerTools).toBe(true);
    expect(chatModel.capabilities.providerTools).toBeUndefined();
    expect(provider.image(GROK_IMAGINE_IMAGE).modelId).toBe(GROK_IMAGINE_IMAGE);
    expect(provider.speech().provider).toBe("grok");
    expect(provider.transcription().provider).toBe("grok");
    expect(provider.tools).toBe(tools);
    await expect(provider.listModels()).resolves.toEqual({ data: [{ id: GROK_4_6 }] });
  });

  it("validates injected and managed option conflicts", () => {
    process.env.XAI_API_KEY = "xai-env-key";
    expect(() => createGrok({ apiKey: "   " })).toThrow("Missing Grok credentials");
    expect(() => createGrok({ http: { apiKey: "xai-key" } } as never)).toThrow(
      "createGrok cannot combine managed credentials with http",
    );
    expect(() => createGrok({ client: {} as OpenAI } as never)).toThrow(
      "createGrok requires http options when using an injected client",
    );

    const mixed = {
      client: {} as OpenAI,
      http: { apiKey: "xai-key" },
      apiKey: "xai-key",
    };
    expectTypeOf(mixed).not.toMatchTypeOf<GrokProviderOptions>();
    expect(() => createGrok(mixed as never)).toThrow(
      "createGrok cannot combine client with apiKey",
    );
  });

  it("resolves env lazily, rejects listModels asynchronously, invalidates cache, and preserves namespace compatibility", async () => {
    expect(grok.GrokClient).toBe(GrokClient);
    expect(grok.tools).toBe(tools);
    expect(Object.getOwnPropertyDescriptor(grok, "GrokClient")?.writable).toBe(false);
    expectTypeOf<grok.GrokClientOptions>().toEqualTypeOf<
      ConstructorParameters<typeof GrokClient>[0]
    >();

    delete process.env.XAI_API_KEY;
    expect(() => createGrok()).toThrow("Missing Grok credentials");
    expect(() => grok(GROK_4_6)).toThrow("Missing Grok credentials");
    await expect(grok.listModels()).rejects.toThrow("Missing Grok credentials");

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

    process.env.XAI_API_KEY = "xai-first";
    process.env.XAI_BASE_URL = "https://first.xai.example.com/v1";
    await grok.listModels();
    await grok.listModels();

    process.env.XAI_API_KEY = "xai-second";
    await grok.listModels();

    process.env.XAI_BASE_URL = "https://second.xai.example.com/v1";
    await grok.listModels();

    expect(calls).toEqual([
      { url: "https://first.xai.example.com/v1/models", auth: "Bearer xai-first" },
      { url: "https://first.xai.example.com/v1/models", auth: "Bearer xai-first" },
      { url: "https://first.xai.example.com/v1/models", auth: "Bearer xai-second" },
      { url: "https://second.xai.example.com/v1/models", auth: "Bearer xai-second" },
    ]);

    delete process.env.XAI_API_KEY;
    await expect(grok.listModels()).rejects.toThrow("Missing Grok credentials");
  });
});
