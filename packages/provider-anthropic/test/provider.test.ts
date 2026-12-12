import type Anthropic from "@anthropic-ai/sdk";
import type { AnthropicVertex } from "@anthropic-ai/vertex-sdk";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { Message } from "../../core/test/helpers/imports";
import {
  anthropic,
  AnthropicClient,
  type AnthropicProviderOptions,
  createAnthropic,
  createAnthropicVertex,
} from "../src/index";

const ORIGINAL_ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const ORIGINAL_ANTHROPIC_BASE_URL = process.env.ANTHROPIC_BASE_URL;
const ORIGINAL_CLOUD_ML_REGION = process.env.CLOUD_ML_REGION;
const ORIGINAL_VERTEX_PROJECT = process.env.ANTHROPIC_VERTEX_PROJECT_ID;

function restoreEnvVar(name: string, original: string | undefined): void {
  if (original === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = original;
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  restoreEnvVar("ANTHROPIC_API_KEY", ORIGINAL_ANTHROPIC_API_KEY);
  restoreEnvVar("ANTHROPIC_BASE_URL", ORIGINAL_ANTHROPIC_BASE_URL);
  restoreEnvVar("CLOUD_ML_REGION", ORIGINAL_CLOUD_ML_REGION);
  restoreEnvVar("ANTHROPIC_VERTEX_PROJECT_ID", ORIGINAL_VERTEX_PROJECT);
});

describe("createAnthropic and anthropic", () => {
  it("creates typed completion models and lists models", async () => {
    const provider = createAnthropic({
      client: {
        models: { list: async () => ({ data: [{ id: "claude-opus-5" }] }) },
      } as never,
    });

    const model = provider("claude-opus-5");
    expect(model.provider).toBe("anthropic");
    expect(model.modelId).toBe("claude-opus-5");
    expectTypeOf(model.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "low" | "medium" | "high" | "xhigh" | "max"
    >();

    await expect(provider.listModels()).resolves.toEqual({ data: [{ id: "claude-opus-5" }] });
  });

  it("supports createAnthropicVertex with injected client and zero-argument defaults", () => {
    const vertex = createAnthropicVertex({ client: {} as AnthropicVertex });
    const model = vertex("claude-sonnet-4-5");
    expect(model.provider).toBe("anthropic");
    expect(model.modelId).toBe("claude-sonnet-4-5");

    expect(() =>
      createAnthropicVertex({ client: {} as AnthropicVertex, projectId: "conflict" } as never),
    ).toThrow("createAnthropicVertex cannot combine client with projectId");

    process.env.CLOUD_ML_REGION = "us-east5";
    process.env.ANTHROPIC_VERTEX_PROJECT_ID = "demo-project";
    expect(createAnthropicVertex()("claude-sonnet-4-5").provider).toBe("anthropic");
  });

  it("does not emit an unhandled rejection when eager Vertex auth fails before any request", async () => {
    const unhandled: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandledRejection);

    try {
      const vertex = createAnthropicVertex({
        region: "us-east5",
        projectId: "demo-project",
        googleAuth: {
          getClient: () => Promise.reject(new Error("ADC unavailable")),
        } as never,
      });
      const model = vertex("claude-sonnet-4-5");

      await new Promise((resolve) => setTimeout(resolve, 25));

      expect(unhandled).toEqual([]);
      await expect(
        model.completion({
          chatHistory: [Message.user("hello")],
          documents: [],
          tools: [],
        }),
      ).rejects.toThrow("Failed to acquire Google OAuth credentials.");
    } finally {
      process.off("unhandledRejection", onUnhandledRejection);
    }
  });

  it("resolves env lazily, rejects listModels asynchronously, invalidates cache, and preserves namespace compatibility", async () => {
    expect(anthropic.AnthropicClient).toBe(AnthropicClient);
    expect(Object.getOwnPropertyDescriptor(anthropic, "AnthropicClient")?.writable).toBe(false);
    expectTypeOf<anthropic.AnthropicClientOptions>().toEqualTypeOf<
      ConstructorParameters<typeof AnthropicClient>[0]
    >();

    delete process.env.ANTHROPIC_API_KEY;
    expect(() => createAnthropic()).toThrow("Missing Anthropic credentials");
    expect(() => anthropic("claude-sonnet-4-5")).toThrow("Missing Anthropic credentials");
    await expect(anthropic.listModels()).rejects.toThrow("Missing Anthropic credentials");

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

    process.env.ANTHROPIC_API_KEY = "ant-first";
    process.env.ANTHROPIC_BASE_URL = "https://first.anthropic.example.com";
    await anthropic.listModels();
    await anthropic.listModels();

    process.env.ANTHROPIC_API_KEY = "ant-second";
    await anthropic.listModels();

    process.env.ANTHROPIC_BASE_URL = "https://second.anthropic.example.com";
    await anthropic.listModels();

    expect(calls[0]?.url).toContain("https://first.anthropic.example.com");
    expect(calls[0]?.auth).toBe("Bearer ant-first");
    expect(calls[1]?.url).toContain("https://first.anthropic.example.com");
    expect(calls[1]?.auth).toBe("Bearer ant-first");
    expect(calls[2]?.url).toContain("https://first.anthropic.example.com");
    expect(calls[2]?.auth).toBe("Bearer ant-second");
    expect(calls[3]?.url).toContain("https://second.anthropic.example.com");
    expect(calls[3]?.auth).toBe("Bearer ant-second");

    expect(createAnthropic()("claude-sonnet-4-5").modelId).toBe("claude-sonnet-4-5");
    expect(() => createAnthropic({ apiKey: " " })).toThrow("Missing Anthropic credentials");

    delete process.env.ANTHROPIC_API_KEY;
    await expect(anthropic.listModels()).rejects.toThrow("Missing Anthropic credentials");

    const mixed = { client: {} as Anthropic, apiKey: "ant-key" };
    expectTypeOf(mixed).not.toMatchTypeOf<AnthropicProviderOptions>();
    expect(() => createAnthropic(mixed as never)).toThrow(
      "createAnthropic cannot combine client with apiKey",
    );
  });
});
