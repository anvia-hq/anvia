import type { Mistral } from "@mistralai/mistralai";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  createMistral,
  mistral,
  MISTRAL_OCR_LATEST,
  MistralClient,
  type MistralProviderOptions,
} from "../src/index";

const ORIGINAL_MISTRAL_API_KEY = process.env.MISTRAL_API_KEY;
const ORIGINAL_MISTRAL_BASE_URL = process.env.MISTRAL_BASE_URL;

afterEach(() => {
  vi.restoreAllMocks();

  if (ORIGINAL_MISTRAL_API_KEY === undefined) {
    delete process.env.MISTRAL_API_KEY;
  } else {
    process.env.MISTRAL_API_KEY = ORIGINAL_MISTRAL_API_KEY;
  }

  if (ORIGINAL_MISTRAL_BASE_URL === undefined) {
    delete process.env.MISTRAL_BASE_URL;
  } else {
    process.env.MISTRAL_BASE_URL = ORIGINAL_MISTRAL_BASE_URL;
  }
});

describe("createMistral and mistral", () => {
  it("creates completion, embedding, and OCR models and lists models", async () => {
    const provider = createMistral({
      client: {
        models: { list: async () => ({ data: [{ id: "mistral-medium-3-5" }] }) },
      } as never,
    });

    const model = provider("mistral-medium-3-5");
    expect(model.provider).toBe("mistral");
    expect(model.modelId).toBe("mistral-medium-3-5");
    expect(provider.embedding("mistral-embed").modelId).toBe("mistral-embed");
    expect(provider.ocr().modelId).toBe(MISTRAL_OCR_LATEST);
    expect(provider.ocr("custom-ocr").modelId).toBe("custom-ocr");
    await expect(provider.listModels()).resolves.toEqual({
      data: [{ id: "mistral-medium-3-5" }],
    });
  });

  it("resolves env lazily, rejects listModels asynchronously, invalidates cache, and preserves namespace compatibility", async () => {
    expect(mistral.MistralClient).toBe(MistralClient);
    expect(Object.getOwnPropertyDescriptor(mistral, "MistralClient")?.writable).toBe(false);
    expectTypeOf<mistral.MistralClientOptions>().toEqualTypeOf<
      ConstructorParameters<typeof MistralClient>[0]
    >();

    delete process.env.MISTRAL_API_KEY;
    expect(() => createMistral()).toThrow("Missing Mistral credentials");
    expect(() => mistral("mistral-medium-3-5")).toThrow("Missing Mistral credentials");
    await expect(mistral.listModels()).rejects.toThrow("Missing Mistral credentials");

    const calls: { url: string; auth: string | undefined }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      calls.push({
        url: request.url,
        auth: request.headers.get("authorization") ?? undefined,
      });
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    process.env.MISTRAL_API_KEY = "mistral-first";
    process.env.MISTRAL_BASE_URL = "https://first.mistral.example.com";
    await mistral.listModels();
    await mistral.listModels();

    process.env.MISTRAL_API_KEY = "mistral-second";
    await mistral.listModels();

    process.env.MISTRAL_BASE_URL = "https://second.mistral.example.com";
    await mistral.listModels();

    expect(calls[0]?.url).toContain("https://first.mistral.example.com");
    expect(calls[0]?.auth).toBe("Bearer mistral-first");
    expect(calls[1]?.url).toContain("https://first.mistral.example.com");
    expect(calls[1]?.auth).toBe("Bearer mistral-first");
    expect(calls[2]?.url).toContain("https://first.mistral.example.com");
    expect(calls[2]?.auth).toBe("Bearer mistral-second");
    expect(calls[3]?.url).toContain("https://second.mistral.example.com");
    expect(calls[3]?.auth).toBe("Bearer mistral-second");

    expect(createMistral()("mistral-medium-3-5").modelId).toBe("mistral-medium-3-5");
    expect(() => createMistral({ apiKey: "   " })).toThrow("Missing Mistral credentials");

    delete process.env.MISTRAL_API_KEY;
    await expect(mistral.listModels()).rejects.toThrow("Missing Mistral credentials");

    const mixed = { client: {} as Mistral, apiKey: "mistral-key" };
    expectTypeOf(mixed).not.toMatchTypeOf<MistralProviderOptions>();
    expect(() => createMistral(mixed as never)).toThrow(
      "createMistral cannot combine client with apiKey",
    );
  });
});
