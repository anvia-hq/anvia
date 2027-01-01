import { describe, expect, it, vi } from "vitest";
import {
  createDenseSearchIndex,
  InMemoryVectorStore,
  type DenseSearchIndexOptions,
} from "../src/vector-store";
import type { TextDocument } from "../src/documents";
import type { EmbeddingModel } from "../src/embeddings";

const embeddingModel: EmbeddingModel = {
  provider: "test",
  modelId: "embed",
  defaultDimensions: 2,
  embedTexts: async (texts) => texts.map((document) => ({ document, vector: [1, 0] })),
};

function open(
  store = new InMemoryVectorStore<TextDocument>(),
  options: Partial<DenseSearchIndexOptions> = {},
) {
  const createStore = vi.fn(() => store);
  const index = createDenseSearchIndex({ name: "docs", embeddingModel, ...options }, createStore);
  return { index, store, createStore };
}

describe("createDenseSearchIndex", () => {
  it("sizes the store from the model and sets it up on the first ingest", async () => {
    const store = new InMemoryVectorStore<TextDocument>();
    const ensure = vi.spyOn(store, "ensure");
    const { index, createStore } = open(store);
    expect(createStore).toHaveBeenCalledWith({ name: "docs", dimensions: 2, metric: undefined });
    await index.ingest("one");
    await index.ingest("two");
    expect(ensure).toHaveBeenCalledTimes(1);
    await expect(index.retrieve("one")).resolves.toHaveLength(2);
  });

  it("rejects keyword search", () => {
    expect(() => open(undefined, { keywords: true as unknown as false })).toThrow(
      "searches by meaning only",
    );
  });

  it("accepts setup that another worker finished, and gives up on one that cannot work", async () => {
    const raced = new InMemoryVectorStore<TextDocument>();
    vi.spyOn(raced, "ensure").mockRejectedValue(new Error("already exists"));
    await expect(open(raced).index.ensure()).resolves.toBeUndefined();

    const broken = new InMemoryVectorStore<TextDocument>();
    const ensure = vi.spyOn(broken, "ensure").mockRejectedValue(new Error("offline"));
    vi.spyOn(broken, "validate").mockRejectedValue(new Error("offline"));
    await expect(open(broken).index.ensure()).rejects.toThrow("offline");
    expect(ensure).toHaveBeenCalledTimes(5);
  });

  it("explains a search that fails before setup, and keeps other failures", async () => {
    const missing = new InMemoryVectorStore<TextDocument>();
    vi.spyOn(missing, "search").mockRejectedValue(new Error("not found"));
    const validate = vi
      .spyOn(missing, "validate")
      .mockRejectedValueOnce(new Error("Table docs does not exist"));
    const { index } = open(missing);
    await expect(index.retrieve("one")).rejects.toThrow(
      'Search on "docs" failed. If nothing has been ingested yet, call ingest() or ensure() first. Table docs does not exist',
    );
    await expect(index.retrieve("one")).rejects.toThrow(/^not found$/);
    expect(validate).toHaveBeenCalledTimes(2);
  });
});
