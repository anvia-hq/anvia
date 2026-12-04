import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createVectorContext } from "@anvia/core/agent";
import { Usage, type CompletionModel, type CompletionResponse } from "@anvia/core/completion";
import { createTool } from "@anvia/core/tool";
import type { EmbeddingModel } from "@anvia/core/embeddings";
import { InMemoryVectorStore } from "@anvia/core/vector-store";
import { RsiBoundsError, defineEvolvableAgent, validateHarnessConfig } from "../src/index.js";
import { wrapToolWithDescription } from "../src/harness/wrappers.js";

function fakeModel(id: string): CompletionModel {
  return {
    provider: "test",
    modelId: id,
    capabilities: {
      streaming: false,
      tools: true,
      toolChoice: true,
      imageInput: false,
      documentInput: false,
      outputSchema: true,
      reasoning: false,
    },
    controls: {
      effort: {
        type: "select",
        label: "Effort",
        options: ["low", "high"],
        defaultValue: "low",
      },
    },
    async completion(): Promise<CompletionResponse> {
      return {
        choice: [{ type: "text", text: `from:${id}` }],
        usage: Usage.empty(),
        rawResponse: {},
      };
    },
  };
}

function fakeEmbeddingModel(): EmbeddingModel {
  return {
    provider: "test",
    modelId: "embed-test",
    dimensions: 3,
    async embedTexts(texts) {
      return texts.map((document) => ({ document, vector: [0.1, 0.2, 0.3] }));
    },
  };
}

describe("defineEvolvableAgent", () => {
  it("enforces bounds and rejects mutations to non-evolvable or out-of-range fields", () => {
    const searchTool = createTool({
      name: "searchOrders",
      description: "Search orders.",
      inputSchema: z.object({ date: z.string() }),
      execute: ({ date }) => `order:${date}`,
    });
    const deleteTool = createTool({
      name: "deleteOrder",
      description: "Delete order.",
      inputSchema: z.object({ id: z.string() }),
      execute: ({ id }) => `deleted:${id}`,
    });

    const harness = defineEvolvableAgent({
      id: "support-agent",
      models: {
        fast: fakeModel("fast"),
        strong: fakeModel("strong"),
      },
      tools: [searchTool, deleteTool],
      evolvable: {
        instructions: { initial: "Base instructions", maxLength: 60 },
        skills: {
          initial: [{ name: "refunds", description: "Refund policy", instructions: "Be polite." }],
          allowCreate: true,
          allowUpdate: true,
          allowDelete: false,
          maxSkills: 2,
          maxSkillLength: 50,
        },
        toolDescriptions: { allow: ["searchOrders"], maxLength: 80 },
        model: { initial: "fast", allowed: ["fast", "strong"] },
        maxTurns: { initial: 4, min: 2, max: 8 },
        temperature: { initial: 0.2, min: 0, max: 0.5 },
      },
    });

    expect(() => harness.applyPatch(harness.initialConfig, { maxTurns: 20 })).toThrow(
      RsiBoundsError,
    );

    expect(() => harness.applyPatch(harness.initialConfig, { temperature: 0.9 })).toThrow(
      RsiBoundsError,
    );

    expect(() => harness.applyPatch(harness.initialConfig, { model: "unknown" })).toThrow(
      RsiBoundsError,
    );

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        toolDescriptions: { deleteOrder: "Tampered description" },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        maxTokens: 2048,
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        skills: { remove: ["refunds"] },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        skills: {
          upsert: [
            { name: "s2", description: "d2", instructions: "short" },
            { name: "s3", description: "d3", instructions: "short" },
          ],
        },
      }),
    ).toThrow(RsiBoundsError);
  });

  it("compiles evolved config onto a real Agent while preserving tool execution and immutable skeleton", async () => {
    const searchTool = createTool({
      name: "searchOrders",
      description: "Original description",
      inputSchema: z.object({ date: z.string() }),
      execute: ({ date }) => `found:${date}`,
    });
    const kbContext = createVectorContext({
      store: new InMemoryVectorStore<string>(),
      model: fakeEmbeddingModel(),
      topK: 4,
      minScore: 0.5,
    });
    const outputSchema = z.object({ answer: z.string() });

    const harness = defineEvolvableAgent({
      id: "support-agent",
      models: {
        fast: fakeModel("fast"),
        strong: fakeModel("strong"),
      },
      tools: [searchTool],
      retrievalContext: { kb: kbContext },
      outputSchema,
      evolvable: {
        instructions: { initial: "Initial instructions", maxLength: 500 },
        skills: { initial: [], maxSkills: 5 },
        toolDescriptions: { allow: ["searchOrders"] },
        model: { initial: "fast", allowed: ["fast", "strong"] },
        maxTurns: { initial: 4, min: 2, max: 10 },
        temperature: { initial: 0.2, min: 0, max: 0.8 },
        retrieval: {
          kb: {
            topK: { initial: 4, min: 2, max: 12 },
            minScore: { initial: 0.5, min: 0.2, max: 0.9 },
          },
        },
      },
    });

    const evolvedConfig = harness.applyPatch(harness.initialConfig, {
      instructions: "Updated instructions",
      skills: {
        upsert: [
          {
            name: "dates",
            description: "Date normalization",
            instructions: "Always format dates as YYYY-MM-DD.",
          },
        ],
      },
      toolDescriptions: {
        searchOrders: "Search orders using ISO YYYY-MM-DD dates.",
      },
      model: "strong",
      maxTurns: 7,
      temperature: 0.1,
      retrieval: {
        kb: { topK: 9, minScore: 0.7 },
      },
    });

    const diffs = harness.diff(harness.initialConfig, evolvedConfig);
    expect(diffs.map((entry) => entry.field).sort()).toEqual([
      "instructions",
      "maxTurns",
      "model",
      "retrieval",
      "skills",
      "temperature",
      "toolDescriptions",
    ]);

    const agent = harness.buildAgent(evolvedConfig);
    expect(agent.model.modelId).toBe("strong");
    expect(agent.defaultMaxTurns).toBe(7);
    expect(agent.temperature).toBe(0.1);
    expect(agent.outputSchema).toBe(outputSchema);
    expect(agent.instructions).toContain("Updated instructions");
    expect(agent.instructions).toContain("Always format dates as YYYY-MM-DD.");

    const wrappedTool = agent.getTool("searchOrders");
    expect(wrappedTool).toBeDefined();
    const def = await wrappedTool!.definition("prompt");
    expect(def.description).toBe("Search orders using ISO YYYY-MM-DD dates.");
    const originalDef = await searchTool.definition("prompt");
    expect(originalDef.description).toBe("Original description");

    const callResult = await agent.callTool("searchOrders", JSON.stringify({ date: "2026-11-24" }));
    expect(callResult).toEqual({ type: "text", value: "found:2026-11-24" });

    const vectorCtx = agent.context[0];
    expect(vectorCtx).toMatchObject({ kind: "vector-context", topK: 9, minScore: 0.7 });
  });

  it("changes skeletonHash when immutable catalog or bounds change", () => {
    const base = defineEvolvableAgent({
      id: "agent-a",
      models: { fast: fakeModel("fast") },
      evolvable: { maxTurns: { initial: 4, min: 2, max: 8 } },
    });
    const tighter = defineEvolvableAgent({
      id: "agent-a",
      models: { fast: fakeModel("fast") },
      evolvable: { maxTurns: { initial: 4, min: 2, max: 6 } },
    });

    expect(base.skeletonHash).not.toBe(tighter.skeletonHash);
  });

  it("blocks retries bypass, skill remove+upsert bypass, prototype keys, and invalid integer/compaction specs", () => {
    const shouldRetry = () => true;
    const harness = defineEvolvableAgent({
      id: "hardened-agent",
      models: { fast: fakeModel("fast") },
      retries: { maxAttempts: 2, initialDelayMs: 50, shouldRetry },
      evolvable: {
        skills: {
          initial: [{ name: "refunds", description: "Refunds", instructions: "Be concise." }],
          allowCreate: true,
          allowUpdate: false,
          allowDelete: true,
          maxSkills: 3,
          maxSkillLength: 30,
        },
        controls: {
          initial: { effort: "low" },
          allowedValues: { effort: ["low", "high"] },
        },
        retries: { initial: 2, min: 1, max: 4 },
      },
    });

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        skills: {
          remove: ["refunds"],
          upsert: [{ name: "refunds", description: "Refunds", instructions: "Rewritten." }],
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.applyPatch(harness.initialConfig, {
        skills: {
          upsert: [
            {
              name: "very-long-skill-name",
              description: "very-long-description",
              instructions: "ok",
            },
          ],
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      harness.validateConfig({
        ...harness.initialConfig,
        controls: { toString: "bad" },
      }),
    ).toThrow(RsiBoundsError);

    const updated = harness.applyPatch(harness.initialConfig, {
      retries: { maxAttempts: 4 },
    });
    const built = harness.buildAgent(updated);
    expect(built.retries).toMatchObject({
      maxAttempts: 4,
      initialDelayMs: 50,
      shouldRetry,
    });

    const frozenRetriesHarness = defineEvolvableAgent({
      id: "frozen-retries",
      models: { fast: fakeModel("fast") },
      evolvable: { instructions: { initial: "hi" } },
    });
    expect(() =>
      frozenRetriesHarness.validateConfig({
        instructions: "hi",
        retries: { maxAttempts: 3 },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      defineEvolvableAgent({
        id: "bad-compaction",
        models: { fast: fakeModel("fast") },
        evolvable: {
          compaction: { afterTokens: { initial: 1000, min: 500, max: 2000 } },
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      defineEvolvableAgent({
        id: "bad-turns",
        models: { fast: fakeModel("fast") },
        evolvable: {
          maxTurns: { initial: 0, min: 0, max: 5 },
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      defineEvolvableAgent({
        id: "empty-controls-allowlist",
        models: { fast: fakeModel("fast") },
        evolvable: {
          controls: { allowedValues: {} },
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      defineEvolvableAgent({
        id: "empty-control-values",
        models: { fast: fakeModel("fast") },
        evolvable: {
          controls: { allowedValues: { effort: [] } },
        },
      }),
    ).toThrow(RsiBoundsError);

    expect(() =>
      validateHarnessConfig(
        {
          controls: {} as unknown as { readonly allowedValues: Record<string, readonly string[]> },
        },
        { controls: { effort: "high" } },
      ),
    ).toThrow(RsiBoundsError);

    expect(() =>
      validateHarnessConfig(
        { toolDescriptions: { allow: ["searchOrders"], maxLength: 80 } },
        {
          toolDescriptions: {
            searchOrders: null as unknown as string,
          },
        },
      ),
    ).toThrow(RsiBoundsError);

    expect(() =>
      validateHarnessConfig(
        { toolDescriptions: { allow: ["searchOrders"], maxLength: 80 } },
        {
          toolDescriptions: null as unknown as Record<string, string>,
        },
      ),
    ).toThrow(RsiBoundsError);

    expect(() =>
      validateHarnessConfig(
        { toolDescriptions: { allow: ["searchOrders"], maxLength: 80 } },
        {
          toolDescriptions: ["bad"] as unknown as Record<string, string>,
        },
      ),
    ).toThrow(RsiBoundsError);
  });

  it("preserves requiresResponse and parseOutput when wrapping tool descriptions", async () => {
    const base = createTool({
      name: "confirm_action",
      description: "Original description",
      inputSchema: z.object({ title: z.string() }),
      outputSchema: z.object({ confirmed: z.boolean() }),
      handler: () => ({ confirmed: true }),
    });
    Object.defineProperty(base, "requiresResponse", {
      value: true,
      enumerable: true,
      configurable: false,
    });

    const wrapped = wrapToolWithDescription(base, "Updated description");
    expect((await wrapped.definition("")).description).toBe("Updated description");
    expect(wrapped.requiresResponse).toBe(true);
    expect(wrapped.parseOutput?.({ confirmed: true })).toEqual({ confirmed: true });
    expect(() => wrapped.parseOutput?.({ confirmed: "bad" })).toThrow();
  });
});
