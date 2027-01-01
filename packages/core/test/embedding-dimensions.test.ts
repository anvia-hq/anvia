import { describe, expect, it } from "vitest";
import { type EmbeddingModel, embedText, resolveEmbeddingDimensions } from "../src/embeddings";

function modelWith(sizes: Pick<EmbeddingModel, "dimensions" | "defaultDimensions">) {
  const model: EmbeddingModel = {
    provider: "test",
    modelId: "sized",
    ...sizes,
    embedTexts: async (texts) => texts.map((document) => ({ document, vector: [1, 0] })),
  };
  return model;
}

describe("resolveEmbeddingDimensions", () => {
  it("prefers explicit, then configured, then default sizes", () => {
    const model = modelWith({ dimensions: 256, defaultDimensions: 1536 });
    expect(resolveEmbeddingDimensions(model, 64)).toBe(64);
    expect(resolveEmbeddingDimensions(model)).toBe(256);
    expect(resolveEmbeddingDimensions(modelWith({ defaultDimensions: 1536 }))).toBe(1536);
    expect(() => resolveEmbeddingDimensions(modelWith({}))).toThrow("Pass dimensions");
  });

  it("does not reject embeddings that differ from the default size", async () => {
    const model = modelWith({ defaultDimensions: 1536 });
    await expect(embedText({ model, text: "cat" })).resolves.toMatchObject({
      embedding: { vector: [1, 0] },
    });
  });
});
