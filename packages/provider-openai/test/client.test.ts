import type { ModelListingError } from "@anvia/core/model-listing";
import type OpenAI from "openai";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  OpenAIClient,
  type OpenAIClientOptions,
  type OpenAICompletionModelId,
  type OpenAIEmbeddingModelId,
  type OpenAIImageGenerationModelId,
  type OpenAISpeechGenerationModelId,
  type OpenAITranscriptionModelId,
} from "../src/index";
import { OpenAIChatCompletionModel } from "../src/openai/chat-completion";
import { OpenAIResponsesCompletionModel } from "../src/openai/responses";

describe("OpenAIClient", () => {
  it("rejects mixed injected and managed configuration", () => {
    const mixed = { client: {} as OpenAI, apiKey: "ignored" };
    expectTypeOf(mixed).not.toMatchTypeOf<OpenAIClientOptions>();
    expect(() => new OpenAIClient(mixed as never)).toThrow(
      "OpenAIClient cannot combine client with apiKey",
    );
  });

  it("defaults to chat completions when api is omitted", () => {
    const client = new OpenAIClient({ client: {} as never });

    expect(client.completionModel({ modelId: "custom-model" })).toBeInstanceOf(
      OpenAIChatCompletionModel,
    );
    expect(client.completionModel({ modelId: "custom-model", api: "responses" })).toBeInstanceOf(
      OpenAIResponsesCompletionModel,
    );
  });

  it("types known provider models while accepting custom model strings", () => {
    const client = new OpenAIClient({
      client: { models: { list: async () => ({ data: [] }) } } as never,
    });

    expectTypeOf(
      client.completionModel({ modelId: "gpt-5", api: "responses" }).modelId,
    ).toEqualTypeOf<string>();
    expectTypeOf("gpt-5").toMatchTypeOf<OpenAICompletionModelId>();
    const reasoningModel = client.completionModel({ modelId: "gpt-5.1", api: "responses" });
    expectTypeOf(reasoningModel.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "none" | "low" | "medium" | "high"
    >();
    const latestReasoningModel = client.completionModel({
      modelId: "gpt-5.6",
      api: "responses",
    });
    expectTypeOf(latestReasoningModel.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "none" | "low" | "medium" | "high" | "xhigh" | "max"
    >();
    const astraModel = client.completionModel({ modelId: "gpt-6-astra", api: "responses" });
    expectTypeOf(astraModel.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "low" | "medium" | "high" | "xhigh" | "max"
    >();
    const astra62Model = client.completionModel({ modelId: "gpt-6.2-astra", api: "responses" });
    expectTypeOf(astra62Model.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "low" | "medium" | "high" | "xhigh" | "max"
    >();
    const astra63Model = client.completionModel({ modelId: "gpt-6.3-astra", api: "responses" });
    expectTypeOf(astra63Model.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "low" | "medium" | "high" | "xhigh" | "max"
    >();
    const sol62Model = client.completionModel({ modelId: "gpt-6.2-sol", api: "responses" });
    expectTypeOf(sol62Model.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "low" | "medium" | "high" | "xhigh" | "max"
    >();
    const proReasoningModel = client.completionModel({
      modelId: "gpt-5.4-pro",
      api: "responses",
    });
    expectTypeOf(proReasoningModel.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "medium" | "high" | "xhigh"
    >();
    const compatibleModel = client.completionModel({
      modelId: "custom-completion-model",
      api: "chat",
      controls: {
        reasoningEffort: {
          type: "select",
          label: "Reasoning effort",
          options: ["fast", "deep"] as const,
        },
      },
    });
    expectTypeOf(compatibleModel.controls!.reasoningEffort.options).items.toEqualTypeOf<
      "fast" | "deep"
    >();
    client.completionModel({ modelId: "custom-completion-model", api: "chat" });

    expectTypeOf(client.embeddingModel({ modelId: "text-embedding-3-small" })).toMatchTypeOf<{
      embedTexts(texts: string[]): unknown;
    }>();
    expectTypeOf("text-embedding-3-small").toMatchTypeOf<OpenAIEmbeddingModelId>();
    client.embeddingModel({ modelId: "custom-embedding-model" });

    expectTypeOf("gpt-image-2").toMatchTypeOf<OpenAIImageGenerationModelId>();
    expectTypeOf("gpt-image-2.6-sunburst").toMatchTypeOf<OpenAIImageGenerationModelId>();
    expectTypeOf("gpt-image-2.6-flare").toMatchTypeOf<OpenAIImageGenerationModelId>();
    client.imageGenerationModel({ modelId: "custom-image-model" });

    expectTypeOf("tts-1-hd").toMatchTypeOf<OpenAISpeechGenerationModelId>();
    client.speechGenerationModel({ modelId: "custom-speech-model" });

    expectTypeOf("whisper-1").toMatchTypeOf<OpenAITranscriptionModelId>();
    client.transcriptionModel({ modelId: "custom-transcription-model" });
  });

  it("lists OpenAI and compatible gateway models", async () => {
    const client = new OpenAIClient({
      client: {
        models: {
          list: async () => ({
            data: [
              {
                id: "gpt-5",
                object: "model",
                created: 1_700_000_000,
                owned_by: "openai",
              },
              {
                id: "anthropic/claude-opus",
                name: "Claude Opus",
                context_length: 200_000,
              },
            ],
          }),
        },
      } as never,
    });

    await expect(client.listModels()).resolves.toEqual({
      data: [
        {
          id: "gpt-5",
          type: "model",
          createdAt: 1_700_000_000,
          ownedBy: "openai",
        },
        {
          id: "anthropic/claude-opus",
          name: "Claude Opus",
          contextLength: 200_000,
        },
      ],
    });
  });

  it("preserves model field precedence across compatible aliases", async () => {
    const client = new OpenAIClient({
      client: {
        models: {
          list: async () => ({
            data: [
              {
                id: "compatible-model",
                type: "preferred-type",
                object: "fallback-type",
                created: 100,
                created_at: 200,
                context_length: 300,
                contextLength: 400,
              },
            ],
          }),
        },
      } as never,
    });

    await expect(client.listModels()).resolves.toEqual({
      data: [
        {
          id: "compatible-model",
          type: "preferred-type",
          createdAt: 200,
          contextLength: 400,
        },
      ],
    });
  });

  it("preserves advertised reasoning metadata and rejects invalid shapes", async () => {
    const reasoning = { supported_efforts: ["high", "none"], default_effort: "high" };
    const client = new OpenAIClient({
      client: {
        models: {
          list: async () => ({
            data: [
              { id: "reasoner", supported_parameters: ["reasoning_effort"], reasoning },
              { id: "invalid", supported_parameters: [42], reasoning: [] },
            ],
          }),
        },
      } as never,
    });
    await expect(client.listModels()).resolves.toEqual({
      data: [
        { id: "reasoner", supportedParameters: ["reasoning_effort"], reasoning },
        { id: "invalid" },
      ],
    });
  });

  it("preserves advertised pricing metadata and rejects invalid shapes", async () => {
    const pricing = { prompt: "0.000001", completion: "0.000004", currency: "USD" };
    const client = new OpenAIClient({
      client: {
        models: {
          list: async () => ({
            data: [
              { id: "priced", pricing },
              { id: "invalid", pricing: ["not-an-object"] },
            ],
          }),
        },
      } as never,
    });
    await expect(client.listModels()).resolves.toEqual({
      data: [{ id: "priced", pricing }, { id: "invalid" }],
    });
  });

  it("wraps model listing failures", async () => {
    const client = new OpenAIClient({
      client: {
        models: {
          list: async () => {
            throw Object.assign(new Error("unauthorized"), { status: 401 });
          },
        },
      } as never,
    });

    await expect(client.listModels()).rejects.toMatchObject({
      name: "ModelListingError",
      provider: "OpenAI",
      statusCode: 401,
    } satisfies Partial<ModelListingError>);
  });
});
