import { assertNoReservedMetadata } from "../src/helpers.js";
import { describe, expect, it, vi } from "vitest";
import {
  type PineconeClientLike,
  type PineconeNamespaceLike,
  PineconeVectorClient,
} from "../src/index.js";

describe("PineconeVectorClient", () => {
  it.each(["__proto__", "constructor", "prototype"])("rejects reserved metadata key %s", (key) => {
    expect(() => assertNoReservedMetadata({ [key]: "value" })).toThrow("is reserved");
    expect(() => assertNoReservedMetadata({ [key + "Label"]: "value" })).not.toThrow();
  });

  it("provisions explicitly and uses raw-vector store operations", async () => {
    const namespace: PineconeNamespaceLike = {
      deleteMany: vi.fn(async () => undefined),
      upsert: vi.fn(async () => undefined),
      query: vi.fn(async () => ({
        matches: [
          {
            id: "point",
            score: 0.9,
            metadata: {
              __anvia_document_id: "doc",
              __anvia_document: JSON.stringify({ text: "cat" }),
            },
          },
        ],
      })),
    };
    const client: PineconeClientLike = {
      listIndexes: vi.fn(async () => ({ indexes: [{ name: "docs" }] })),
      createIndex: vi.fn(async () => undefined),
      index: vi.fn(() => ({ namespace: () => namespace })),
    };
    const store = new PineconeVectorClient({ client }).vectorStore<{ text: string }>({
      indexName: "docs",
      dimensions: 2,
    });
    expect(client.listIndexes).not.toHaveBeenCalled();
    await store.validate();
    await store.upsert({
      documents: [
        { id: "doc", document: { text: "cat" }, embeddings: [{ document: "cat", vector: [1, 0] }] },
      ],
    });
    expect(namespace.deleteMany).toHaveBeenCalled();
    expect(namespace.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        records: [expect.objectContaining({ id: expect.any(String), values: [1, 0] })],
      }),
    );
    await store.search({ vector: [1, 0], topK: 1 });
    expect(namespace.query).toHaveBeenCalledWith(expect.objectContaining({ vector: [1, 0] }));
  });

  it("normalizes Euclidean distance so larger scores are better", async () => {
    const namespace: PineconeNamespaceLike = {
      deleteMany: vi.fn(async () => undefined),
      upsert: vi.fn(async () => undefined),
      query: vi.fn(async () => ({
        matches: [
          {
            id: "near",
            score: 0.2,
            metadata: { __anvia_document_id: "near", __anvia_document: "near" },
          },
          {
            id: "far",
            score: 0.8,
            metadata: { __anvia_document_id: "far", __anvia_document: "far" },
          },
        ],
      })),
    };
    const client: PineconeClientLike = {
      listIndexes: vi.fn(async () => ({ indexes: [{ name: "docs" }] })),
      createIndex: vi.fn(async () => undefined),
      index: vi.fn(() => ({ namespace: () => namespace })),
    };
    const store = new PineconeVectorClient({ client }).vectorStore<string>({
      indexName: "docs",
      dimensions: 2,
      metric: "euclidean",
    });

    await expect(store.search({ vector: [1, 0], topK: 2, minScore: -0.5 })).resolves.toEqual([
      { id: "near", document: "near", score: -0.2 },
    ]);
  });

  it("expands physical candidates until topK logical documents are available", async () => {
    const query = vi.fn(async (options: Record<string, unknown>) => {
      const matches = [
        {
          id: "a-1",
          score: 0.9,
          metadata: { __anvia_document_id: "a", __anvia_document: "A" },
        },
        {
          id: "a-2",
          score: 0.8,
          metadata: { __anvia_document_id: "a", __anvia_document: "A" },
        },
      ];

      if (options.topK !== 2) {
        matches.push(
          {
            id: "b",
            score: 0.7,
            metadata: { __anvia_document_id: "b", __anvia_document: "B" },
          },
          {
            id: "c",
            score: 0.6,
            metadata: { __anvia_document_id: "c", __anvia_document: "C" },
          },
        );
      }

      return { matches };
    });
    const namespace: PineconeNamespaceLike = {
      deleteMany: vi.fn(async () => undefined),
      upsert: vi.fn(async () => undefined),
      query,
    };
    const client: PineconeClientLike = {
      listIndexes: vi.fn(async () => ({ indexes: [{ name: "docs" }] })),
      createIndex: vi.fn(async () => undefined),
      index: vi.fn(() => ({ namespace: () => namespace })),
    };
    const store = new PineconeVectorClient({ client }).vectorStore<string>({
      indexName: "docs",
      dimensions: 2,
    });

    await expect(store.search({ vector: [1, 0], topK: 2 })).resolves.toMatchObject([
      { id: "a" },
      { id: "b" },
    ]);
    expect(query.mock.calls.map(([options]) => options.topK)).toEqual([2, 4]);
  });

  it("deletes documents by id and supports AsyncDisposable", async () => {
    const deleteMany = vi.fn(async () => undefined);
    const namespace: PineconeNamespaceLike = {
      deleteMany,
      upsert: vi.fn(async () => undefined),
      query: vi.fn(async () => ({ matches: [] })),
    };
    const client: PineconeClientLike = {
      listIndexes: vi.fn(async () => ({ indexes: [{ name: "docs" }] })),
      createIndex: vi.fn(async () => undefined),
      index: vi.fn(() => ({ namespace: () => namespace })),
    };
    const owner = new PineconeVectorClient({ client });
    const store = owner.vectorStore<string>({ indexName: "docs", dimensions: 2 });

    await store.delete({ documentIds: ["a", "a", "b"] });
    expect(deleteMany).toHaveBeenCalledWith({
      filter: { __anvia_document_id: { $in: ["a", "b"] } },
    });
    await owner[Symbol.asyncDispose]();
    expect(() => owner.nativeClient()).toThrow("closed");
  });
});
