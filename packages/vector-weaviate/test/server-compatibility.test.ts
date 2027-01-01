import { expect, it, vi } from "vitest";
import { WeaviateVectorClient } from "../src/index.js";

it("uses the names and query a Weaviate server accepts", async () => {
  const nearVector = vi.fn(async (..._args: unknown[]) => ({ objects: [] }));
  const get = vi.fn(() => ({ query: { nearVector } }));
  const client = new WeaviateVectorClient({ client: { collections: { get } } as never });
  const store = client.vectorStore({ collectionName: "docs", dimensions: 2 });

  await store.search({ vector: [1, 0], topK: 1 });

  expect(get).toHaveBeenCalledWith("Docs");
  expect(nearVector.mock.calls[0]?.[1]).not.toHaveProperty("returnProperties");
});

it("requires exact ID matching before replacement and deletion", async () => {
  const ids = new Set<string>();
  let tokenization = "word";
  const remove = vi.fn(async (filter: unknown) => {
    for (const id of (filter as { value: string[] }).value) ids.delete(id);
  });
  const client = new WeaviateVectorClient({
    client: {
      collections: {
        exists: async () => true,
        create: vi.fn(),
        export: async () => ({ properties: [{ name: "__anvia_document_id", tokenization }] }),
        get: () => ({
          query: { nearVector: vi.fn() },
          data: {
            deleteMany: remove,
            insertMany: async (rows) => {
              for (const row of rows)
                ids.add((row.properties as Record<string, string>).__anvia_document_id!);
            },
          },
        }),
      },
    },
  });
  const store = client.vectorStore({ collectionName: "docs", dimensions: 2 });
  const doc = (id: string) => ({
    id,
    document: id,
    embeddings: [{ document: id, vector: [1, 0] }],
  });
  await expect(store.upsert({ documents: [doc("foo")] })).rejects.toThrow("field tokenization");
  await expect(store.delete({ documentIds: ["foo"] })).rejects.toThrow("field tokenization");
  expect(remove).not.toHaveBeenCalled();
  tokenization = "field";
  await store.upsert({ documents: [doc("Foo"), doc("foo")] });
  await store.upsert({ documents: [doc("foo")] });
  expect(ids.size).toBe(2);
  await store.delete({ documentIds: ["foo"] });
  expect([...ids]).toEqual(["Foo"]);
  await expect(store.delete({ documentIds: [" Foo "] })).rejects.toThrow("whitespace");
});
