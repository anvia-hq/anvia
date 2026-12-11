import type { GoogleGenAI } from "@google/genai";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  GeminiImageGenerationModel,
  GeminiImagenGenerationModel,
} from "../src/gemini/image-generation";
import {
  createGemini,
  gemini,
  GEMINI_3_PRO_IMAGE,
  GeminiClient,
  type GeminiProviderOptions,
  IMAGEN_4_GENERATE,
} from "../src/index";

const ORIGINAL_GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const ORIGINAL_GOOGLE_API_KEY = process.env.GOOGLE_API_KEY;

afterEach(() => {
  vi.restoreAllMocks();

  if (ORIGINAL_GEMINI_API_KEY === undefined) {
    delete process.env.GEMINI_API_KEY;
  } else {
    process.env.GEMINI_API_KEY = ORIGINAL_GEMINI_API_KEY;
  }

  if (ORIGINAL_GOOGLE_API_KEY === undefined) {
    delete process.env.GOOGLE_API_KEY;
  } else {
    process.env.GOOGLE_API_KEY = ORIGINAL_GOOGLE_API_KEY;
  }
});

describe("createGemini and gemini", () => {
  it("creates typed completion, embedding, image, and transcription models", async () => {
    const provider = createGemini({
      client: {
        models: { list: async () => [{ name: "models/gemini-3.7-flash" }] },
      } as never,
    });

    const model = provider("gemini-3.7-flash");
    expect(model.provider).toBe("gemini");
    expect(model.modelId).toBe("gemini-3.7-flash");
    expectTypeOf(model.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "low" | "medium" | "high"
    >();

    expect(provider.embedding("gemini-embedding-001", { dimensions: 256 }).dimensions).toBe(256);
    expect(provider.image(GEMINI_3_PRO_IMAGE)).toBeInstanceOf(GeminiImageGenerationModel);
    expect(provider.image(IMAGEN_4_GENERATE)).toBeInstanceOf(GeminiImagenGenerationModel);
    expect(provider.image("models/imagen-4.0-generate-001")).toBeInstanceOf(
      GeminiImagenGenerationModel,
    );
    expect(provider.image("custom-image-model", { api: "generateImages" })).toBeInstanceOf(
      GeminiImagenGenerationModel,
    );
    expect(() => provider.image("custom-image-model", { api: "invalid" as never })).toThrow(
      'Gemini image api must be "generateContent" or "generateImages"',
    );
    expect(() => provider.image(undefined as never)).toThrow("modelId must be a non-empty string");
    expect(provider.transcription("gemini-3.7-flash").modelId).toBe("gemini-3.7-flash");
    await expect(provider.listModels()).resolves.toEqual({
      data: [{ id: "gemini-3.7-flash" }],
    });
  });

  it("supports vertexAi options and rejects conflicting or blank options", () => {
    const vertex = createGemini({
      vertexAi: { projectId: "demo-project", location: "us-central1" },
    });
    expect(vertex("gemini-3.7-flash").provider).toBe("gemini");

    expect(() =>
      createGemini({
        vertexAi: { projectId: "demo-project", location: "us-central1" },
        apiKey: "conflict",
      } as never),
    ).toThrow("createGemini cannot combine vertexAi with apiKey");

    process.env.GEMINI_API_KEY = "gemini-env-key";
    expect(() => createGemini({ apiKey: "   " })).toThrow("Missing Gemini apiKey");

    const mixed = { client: {} as GoogleGenAI, apiKey: "key" };
    expectTypeOf(mixed).not.toMatchTypeOf<GeminiProviderOptions>();
    expect(() => createGemini(mixed as never)).toThrow(
      "createGemini cannot combine client with apiKey",
    );
  });

  it("resolves GEMINI_API_KEY with GOOGLE_API_KEY fallback, rejects listModels asynchronously, and preserves namespace compatibility", async () => {
    expect(gemini.GeminiClient).toBe(GeminiClient);
    expect(Object.getOwnPropertyDescriptor(gemini, "GeminiClient")?.writable).toBe(false);
    expectTypeOf<gemini.GeminiClientOptions>().toEqualTypeOf<
      ConstructorParameters<typeof GeminiClient>[0]
    >();

    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    expect(() => createGemini()).toThrow("Missing Gemini credentials");
    expect(() => gemini("gemini-3.7-flash")).toThrow("Missing Gemini credentials");
    await expect(gemini.listModels()).rejects.toThrow("Missing Gemini credentials");

    const sentKeys: (string | undefined)[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      sentKeys.push(request.headers.get("x-goog-api-key") ?? undefined);
      return new Response(JSON.stringify({ models: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    process.env.GOOGLE_API_KEY = "google-fallback-key";
    await gemini.listModels();
    await gemini.listModels();

    process.env.GEMINI_API_KEY = "gemini-primary-key";
    await gemini.listModels();

    process.env.GEMINI_API_KEY = "gemini-rotated-key";
    await gemini.listModels();

    expect(sentKeys).toEqual([
      "google-fallback-key",
      "google-fallback-key",
      "gemini-primary-key",
      "gemini-rotated-key",
    ]);

    delete process.env.GOOGLE_API_KEY;
    expect(createGemini()("gemini-3.7-flash").modelId).toBe("gemini-3.7-flash");

    delete process.env.GEMINI_API_KEY;
    await expect(gemini.listModels()).rejects.toThrow("Missing Gemini credentials");
  });
});
