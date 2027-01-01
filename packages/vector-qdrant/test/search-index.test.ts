import type { EmbeddingModel } from "@anvia/core/embeddings";
import { describe, expect, it, vi } from "vitest";
import { type QdrantClientLike, QdrantVectorClient } from "../src/index.js";

const embeddingModel: EmbeddingModel = {
  provider: "test",
  modelId: "dense",
  defaultDimensions: 2,
  embedTexts: async (texts) => texts.map((document) => ({ document, vector: [1, 0] })),
};

const hybridParams = {
  vectors: { dense: { size: 2, distance: "Cosine" } },
  sparse_vectors: { sparse: { modifier: "idf" } },
};
const denseParams = { vectors: { size: 2, distance: "Cosine" } };

function requestError(status: number): Error {
  return Object.assign(new Error("Server error"), { status });
}

function fixture(params: unknown, exists = true) {
  return {
    getCollection: vi.fn(async () => ({ result: { config: { params } } })),
    createCollection: vi.fn(async () => undefined),
    collectionExists: vi.fn(async () => ({ exists })),
    upsert: vi.fn(async () => undefined),
    batchUpdate: vi.fn(async () => undefined),
    query: vi.fn(async (_name: string, _options: Record<string, unknown>) => ({
      result: { points: [] },
    })),
  } satisfies QdrantClientLike;
}

describe("searchIndex", () => {
  it("creates a hybrid collection on the first ingest and uses both searches", async () => {
    const client = fixture(hybridParams, false);
    const search = new QdrantVectorClient({ client }).searchIndex({ name: "docs", embeddingModel });
    expect(client.createCollection).not.toHaveBeenCalled();
    await search.ingest("first");
    await search.ingest("second");
    expect(client.createCollection).toHaveBeenCalledTimes(1);
    expect(client.createCollection).toHaveBeenCalledWith("docs", {
      vectors: { dense: { size: 2, distance: "Cosine" } },
      sparse_vectors: { sparse: { modifier: "idf" } },
    });
    await search.retrieve("first");
    expect(client.query.mock.calls[0]?.[1].prefetch).toHaveLength(2);
  });

  it("creates a plain vector collection when keywords are off", async () => {
    const client = fixture(denseParams, false);
    const search = new QdrantVectorClient({ client }).searchIndex({
      name: "docs",
      embeddingModel,
      keywords: false,
    });
    await search.ingest("first");
    expect(client.createCollection).toHaveBeenCalledWith("docs", {
      vectors: { size: 2, distance: "Cosine" },
    });
    await search.retrieve("first");
    expect(client.query.mock.calls[0]?.[1]).toMatchObject({ query: [1, 0] });
  });

  it("validates IDF before the first read and retries failed validation", async () => {
    const client = fixture(hybridParams);
    client.getCollection.mockResolvedValueOnce({
      result: { config: { params: { ...hybridParams, sparse_vectors: { sparse: {} } } } },
    });
    const index = new QdrantVectorClient({ client }).searchIndex({ name: "docs", embeddingModel });
    await expect(index.retrieve("test")).rejects.toThrow("no IDF");
    expect(client.query).not.toHaveBeenCalled();
    await Promise.all([index.retrieve("test"), index.retrieve("test")]);
    await index.retrieve("again");
    expect(client.getCollection).toHaveBeenCalledTimes(2);
  });
  it("applies custom keyword options", async () => {
    const client = fixture(hybridParams);
    const search = new QdrantVectorClient({ client }).searchIndex({
      name: "docs",
      embeddingModel,
      keywords: { stopwords: ["yang"] },
    });
    await search.retrieve("yang");
    const prefetch = client.query.mock.calls[0]?.[1].prefetch as Array<{ query: unknown }>;
    expect(prefetch[1]?.query).toEqual({ indices: [], values: [] });
  });

  it("scopes documents to a tenant", async () => {
    const client = fixture(hybridParams);
    const tenant = new QdrantVectorClient({ client }).tenant("acme");
    await tenant.searchIndex({ name: "docs", embeddingModel }).retrieve("first");
    expect(JSON.stringify(client.query.mock.calls[0]?.[1])).toContain(tenant.namespace);
  });

  it("requires dimensions only when the model does not report a size", () => {
    const client = new QdrantVectorClient({ client: fixture(hybridParams) });
    const unknown = { ...embeddingModel, defaultDimensions: undefined };
    expect(() => client.searchIndex({ name: "docs", embeddingModel: unknown })).toThrow(
      "Pass dimensions",
    );
    expect(() =>
      client.searchIndex({ name: "docs", embeddingModel: unknown, dimensions: 2 }),
    ).not.toThrow();
  });

  it("explains that an older vector-only collection cannot run keyword search", async () => {
    const client = fixture(denseParams);
    client.query.mockRejectedValue(requestError(400));
    const search = new QdrantVectorClient({ client }).searchIndex({ name: "docs", embeddingModel });
    await expect(search.ingest("first")).rejects.toThrow("keywords: false");
    await expect(search.retrieve("first")).rejects.toThrow("keywords: false");
    expect(client.batchUpdate).not.toHaveBeenCalled();
  });

  it("explains a missing collection but passes other server errors through", async () => {
    const client = fixture(hybridParams);
    const search = new QdrantVectorClient({ client }).searchIndex({ name: "docs", embeddingModel });
    const busy = requestError(503);
    client.query.mockRejectedValueOnce(busy);
    await expect(search.retrieve("first")).rejects.toBe(busy);
    client.query.mockRejectedValueOnce(requestError(404));
    client.getCollection.mockRejectedValueOnce(requestError(404));
    await expect(search.retrieve("first")).rejects.toThrow('"docs" does not exist');
  });

  it("continues when another process creates the collection first", async () => {
    const client = fixture(hybridParams, false);
    client.createCollection.mockRejectedValueOnce(requestError(409));
    client.getCollection.mockRejectedValueOnce(requestError(404));
    const search = new QdrantVectorClient({ client }).searchIndex({ name: "docs", embeddingModel });
    await search.ingest("first");
    expect(client.batchUpdate).toHaveBeenCalledTimes(1);
  });

  it("reports a failed creation and tries again on the next ingest", async () => {
    const client = fixture(hybridParams, false);
    const failure = requestError(500);
    client.createCollection.mockRejectedValueOnce(failure);
    const search = new QdrantVectorClient({ client }).searchIndex({ name: "docs", embeddingModel });
    await expect(search.ingest("first")).rejects.toBe(failure);
    await search.ingest("first");
    expect(client.createCollection).toHaveBeenCalledTimes(2);
  });
});
