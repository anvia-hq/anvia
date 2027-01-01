import type { EmbeddingModel } from "@anvia/core/embeddings";
import { InMemoryVectorStore } from "@anvia/core/vector-store";
import { describe, expect, it, vi } from "vitest";
import { PineconeVectorClient } from "../src/index.js";

const embeddingModel: EmbeddingModel = {
  provider: "test",
  modelId: "embed",
  defaultDimensions: 2,
  embedTexts: async (texts) => texts.map((document) => ({ document, vector: [1, 0] })),
};

describe("PineconeVectorClient.searchIndex", () => {
  it("opens a store sized by the embedding model", async () => {
    const client = new PineconeVectorClient();
    const vectorStore = vi
      .spyOn(client, "vectorStore")
      .mockReturnValue(new InMemoryVectorStore() as never);
    const index = client.searchIndex({
      name: "docs",
      namespace: "team-a",
      spec: { serverless: { cloud: "aws", region: "us-east-1" } },
      embeddingModel,
    });

    expect(vectorStore).toHaveBeenCalledWith(
      expect.objectContaining({
        indexName: "docs",
        namespace: "team-a",
        spec: { serverless: { cloud: "aws", region: "us-east-1" } },
        dimensions: 2,
      }),
    );
    await index.ingest({ id: "one", text: "hello" });
    await expect(index.retrieve("hello")).resolves.toMatchObject([{ id: "one" }]);
  });

  it("rejects keyword search", () => {
    const client = new PineconeVectorClient();
    expect(() =>
      client.searchIndex({ name: "docs", embeddingModel, keywords: true as unknown as false }),
    ).toThrow("searches by meaning only");
  });
});
