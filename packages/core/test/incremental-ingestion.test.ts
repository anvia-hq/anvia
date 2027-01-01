import { snapshotValues } from "../src/documents/artifacts";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect, vi } from "vitest";
import { chunk, defineSource, type TextDocument } from "../src/documents";
import { createVectorIndex, InMemoryVectorStore } from "../src/vector-store";
import type { VectorMetadata } from "../src/embeddings";

function setup() {
  const model = {
    provider: "test",
    modelId: "dense",
    embedTexts: vi.fn(async (texts: string[]) =>
      texts.map((document) => ({ document, vector: [1, 0] })),
    ),
  };
  const store = new InMemoryVectorStore<TextDocument<VectorMetadata>>();
  return { model, store };
}
it("reconciles moved, duplicate and retired chunks and skips unchanged writes", async () => {
  const { model, store } = setup();
  const write = vi.spyOn(store, "upsert");
  const index = createVectorIndex({
    model,
    store,
    granularity: "chunk",
    chunking: chunk.fixed({ maxSize: 1 }),
  });
  const ingest = (text: string) => index.ingest({ id: "a", text });
  await ingest("abbc");
  expect(model.embedTexts.mock.calls[0]?.[0]).toEqual(["a", "b", "c"]);
  expect((await ingest("abbc")).summary.documents.unchanged).toBe(1);
  expect(write).toHaveBeenCalledTimes(1);
  await ingest("zabbc");
  expect(model.embedTexts.mock.calls[1]?.[0]).toEqual(["z"]);
  const parts = await index.document("a").chunks();
  expect(parts.slice(1).map((c) => c.id)).toEqual([0, 1, 2, 3].map((i) => "a:chunk:" + i));
  expect((await ingest("b")).summary.chunks.removed).toBe(4);
  expect((await store.inspect({ limit: 20 })).items.map((c) => c.id)).toEqual(["a:chunk:1"]);
  await index.delete("a");
  expect((await ingest("b")).summary.documents.added).toBe(1);
});
it("plans without writes, scopes sync, handles async input and never prunes on source failure", async () => {
  const { model, store } = setup();
  const index = createVectorIndex({ model, store });
  const rows = [{ slug: "x", body: "doc" }];
  const mapping = {
    id: (r: (typeof rows)[number]) => r.slug,
    text: (r: (typeof rows)[number]) => r.body,
  };
  const planned = await index.ingest(rows, { ...mapping, dryRun: true });
  expect(planned.summary.documents.added).toBe(1);
  expect(model.embedTexts).not.toHaveBeenCalled();
  const source = defineSource(mapping);
  await index.sync(source.from(rows), { scope: "one" });
  await index.sync(rows, { ...mapping, scope: "two" });
  async function* fail() {
    yield { id: "y", text: "y" };
    throw new Error("failed");
  }
  await expect(index.sync(fail(), { scope: "one" })).rejects.toThrow("failed");
  await expect(index.sync([], { scope: "one" })).rejects.toThrow(/allowEmpty/);
  expect((await store.inspect({ limit: 10 })).items).toHaveLength(2);
  await index.sync([], { scope: "two", allowEmpty: true });
  expect((await store.inspect({ limit: 10 })).items).toHaveLength(1);
});
it("persists structured edits, contextual embeddings and neighbors across handles", async () => {
  const dir = await mkdtemp(join(tmpdir(), "anvia-"));
  try {
    const { model, store } = setup();
    const open = () =>
      createVectorIndex({
        store,
        model,
        ingestion: { path: join(dir, "docs.json") },
        embeddingText: (c) => "title " + c.text,
      });
    const first = open();
    await first.ingest({
      id: "a",
      chunks: [
        { id: "x", text: "one" },
        { id: "y", text: "two" },
      ],
    });
    const second = open();
    const doc = second.document("a");
    await doc.upsert({ id: "x", text: "new" });
    expect(model.embedTexts.mock.calls[1]?.[0]).toEqual(["title new"]);
    expect((await second.retrieve("test", { neighbors: 1 }))[0]?.neighbors?.[0]?.text).toBe("two");
    await doc.delete("y");
    expect((await doc.chunks()).map((c) => c.text)).toEqual(["new"]);
    await expect(doc.delete("x")).rejects.toThrow(/last chunk/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it("preserves offsets and supports composed, token, sentence and content-defined boundaries", async () => {
  const doc = { id: "d", text: "# First\nHello. Hi!\n# Second\nBye." };
  for (const split of [
    chunk.markdown({ split: chunk.fixed({ maxSize: 10 }) }),
    chunk.tokens({ maxTokens: 4, tokenizer: (t) => [...t] }),
    chunk.sentences(),
    chunk.contentDefined({ minSize: 3, targetSize: 5, maxSize: 8 }),
  ]) {
    const parts = await split(doc);
    expect(parts.map((c) => c.text).join("")).toBe(doc.text);
    for (const c of parts) expect(doc.text.slice(c.start, c.end)).toBe(c.text);
  }
});
it("serializes writes and retries after a failed upsert without committing the failed revision", async () => {
  const { model, store } = setup();
  const index = createVectorIndex({ model, store });
  vi.spyOn(store, "upsert").mockRejectedValueOnce(new Error("offline"));
  const input = { id: "x", text: "body" };
  await expect(index.ingest(input)).rejects.toThrow("offline");
  const results = await Promise.all([index.ingest(input), index.ingest(input)]);
  expect(results.map((r) => r.summary.documents.unchanged)).toEqual([0, 1]);
  await index.ingest({ ...input, metadata: { category: "new" } });
  expect(model.embedTexts).toHaveBeenCalledTimes(1);
  await index.ingest(input, { force: true });
  expect(model.embedTexts).toHaveBeenCalledTimes(2);
});
it("uses manifest record ids when a store cannot inspect records", async () => {
  const { model, store } = setup();
  const index = createVectorIndex({
    model,
    granularity: "chunk",
    chunking: chunk.fixed({ maxSize: 1 }),
    store: {
      ensure: store.ensure.bind(store),
      validate: store.validate.bind(store),
      upsert: store.upsert.bind(store),
      delete: store.delete.bind(store),
      search: store.search.bind(store),
    },
  });
  await index.ingest({ id: "a", text: "abc" });
  await index.ingest({ id: "a", text: "a" });
  expect(store.len()).toBe(1);
  await index.delete("a");
  expect(store.len()).toBe(0);
});
it("commits bounded batches, pruning only after successful enumeration", async () => {
  const { model, store } = setup();
  const index = createVectorIndex({ model, store });
  const opts = { scope: "docs", sync: true, batchSize: 1 };
  await index.ingestBatches([{ id: "old", text: "old" }], opts);
  async function* fail() {
    yield { id: "a", text: "a" };
    expect(store.len()).toBe(2);
    throw new Error("interrupted");
  }
  await expect(index.ingestBatches(fail(), opts)).rejects.toThrow("interrupted");
  expect(store.len()).toBe(2);
  const result = await index.ingestBatches(
    [
      { id: "a", text: "a" },
      { id: "b", text: "b" },
    ],
    opts,
  );
  expect(result.documents).toEqual({ added: 1, updated: 0, unchanged: 1, deleted: 1 });
  expect(store.len()).toBe(2);
});
it("invalidates sparse encoding independently and preserves original passages", async () => {
  const dir = await mkdtemp(join(tmpdir(), "anvia-hybrid-"));
  try {
    const { model, store } = setup();
    const sparse = vi.fn(async (texts: string[]) =>
      texts.map((document) => ({ document, vector: { indices: [1], values: [1] } })),
    );
    const open = (cacheKey: string) =>
      createVectorIndex({
        models: {
          dense: model,
          sparse: {
            provider: "test",
            modelId: "bm",
            cacheKey,
            embedTexts: sparse,
            async embedQuery(document) {
              return { document, vector: { indices: [1], values: [1] } };
            },
          },
        },
        store: Object.assign(store, {
          async searchHybrid() {
            return [];
          },
        }),
        ingestion: { path: join(dir, "hybrid.json") },
        keywordText: (c) => "heading " + c.text,
        embeddingText: (c) => "context " + c.text,
      });
    const input = { id: "x", text: "passage" };
    await open("a").ingest(input);
    const result = await open("b").ingest(input);
    expect(model.embedTexts).toHaveBeenCalledTimes(1);
    expect(sparse).toHaveBeenCalledTimes(2);
    expect(sparse.mock.calls[0]?.[0]).toEqual(["heading passage"]);
    expect(result.documents[0]?.embeddings[0]?.document).toBe("passage");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("repairs a partially applied update even when the desired version matches the last snapshot", async () => {
  const dir = await mkdtemp(join(tmpdir(), "anvia-recovery-"));
  try {
    const { model, store } = setup();
    const open = () =>
      createVectorIndex({ model, store, ingestion: { path: join(dir, "state.json") } });
    const original = { id: "a", text: "original" };
    const first = open();
    await first.ingest(original);
    const upsert = store.upsert.bind(store);
    vi.spyOn(store, "upsert").mockImplementationOnce(async (request) => {
      await upsert(request);
      throw new Error("lost acknowledgement");
    });
    await expect(first.ingest({ ...original, text: "changed" })).rejects.toThrow(
      "lost acknowledgement",
    );
    await open().ingest(original);
    expect((await store.inspect({ limit: 1 })).items[0]?.document.text).toBe("original");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("writes only changed chunk records and deletes a retired suffix without a new upsert", async () => {
  const { model, store } = setup();
  const spy = vi.spyOn(store, "upsert");
  const index = createVectorIndex({
    model,
    store,
    granularity: "chunk",
    chunking: chunk.fixed({ maxSize: 1 }),
  });
  await index.ingest({ id: "a", text: "abc" });
  await index.ingest({ id: "a", text: "axc" });
  expect(spy.mock.calls[1]?.[0].documents.map((c) => c.document.text)).toEqual(["x"]);
  await index.ingest({ id: "a", text: "ax" });
  expect(spy).toHaveBeenCalledTimes(2);
  expect(store.len()).toBe(2);
});

it.each(["chunk", "document"] as const)(
  "repairs a lost layout change when retrying %s",
  async (granularity) => {
    const { model, store } = setup();
    const index = createVectorIndex({ model, store });
    const doc = { id: "a", text: "original" };
    await index.ingest(doc, { granularity: "chunk" });
    const upsert = store.upsert.bind(store);
    vi.spyOn(store, "upsert").mockImplementationOnce(async (request) => {
      await upsert(request);
      throw new Error("lost");
    });
    const updated = { ...doc, text: "replacement" };
    await expect(index.ingest(updated)).rejects.toThrow("lost");
    await index.ingest(granularity === "chunk" ? doc : updated, { granularity });
    expect((await store.inspect({ limit: 10 })).items.map((item) => item.id)).toEqual([
      granularity === "chunk" ? "a:chunk:0" : "a",
    ]);
  },
);

it("keeps rejected and pending first inserts out of committed state after reopening", async () => {
  const dir = await mkdtemp(join(tmpdir(), "anvia-pending-"));
  try {
    const { model, store } = setup();
    const open = () =>
      createVectorIndex({
        model,
        store,
        granularity: "chunk",
        ingestion: { path: join(dir, "state.json") },
      });
    const index = open();
    await expect(
      index.ingest({ id: "invalid", text: "test", metadata: { chunkIndex: 5 } }),
    ).rejects.toThrow("reserved");
    expect(await index.document("invalid").chunks()).toEqual([]);
    vi.spyOn(store, "upsert").mockRejectedValueOnce(new Error("offline"));
    await expect(index.ingest({ id: "a", chunks: [{ id: "x", text: "test" }] })).rejects.toThrow(
      "offline",
    );
    const reopened = open();
    expect(await reopened.document("a").chunks()).toEqual([]);
    await expect(reopened.document("a").upsert({ id: "x", text: "edited" })).rejects.toThrow(
      "structured",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("expands only unambiguous passage matches", async () => {
  const { model, store } = setup();
  const index = createVectorIndex({ model, store, chunking: chunk.fixed({ maxSize: 1 }) });
  const document = { id: "a", text: "abac" };
  await index.ingest(document);
  const search = vi.spyOn(store, "search");
  for (const matchedText of [undefined, "a", "c"]) {
    search.mockResolvedValueOnce([{ id: "a", score: 1, document, matchedText }]);
    const [hit] = await index.retrieve("q", { neighbors: 1 });
    expect(hit?.neighbors?.map((c) => c.index)).toEqual(matchedText === "c" ? [2] : []);
  }
});

it("deletes only the scoped record", async () => {
  const { model, store } = setup();
  const index = createVectorIndex({ model, store });
  const doc = { id: "a", text: "a" };
  await index.ingest(doc);
  await index.ingest(doc, { scope: "blog" });
  await index.delete("a", { scope: "blog" });
  expect((await store.inspect({ limit: 10 })).items.map((item) => item.id)).toEqual(["a"]);
});

it("persists cached vectors only after the store write completes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "anvia-cache-"));
  try {
    const path = join(dir, "state.json");
    const { store, model } = setup();
    const index = createVectorIndex({ model, store, ingestion: { path } });
    const snapshot = async () => JSON.parse(await readFile(path, "utf8"));
    await index.ingest({ id: "a", text: "first" });
    expect((await snapshot()).values).toHaveLength(1);
    const upsert = store.upsert.bind(store);
    vi.spyOn(store, "upsert").mockImplementationOnce(async (request) => {
      expect((await snapshot()).values).toHaveLength(0);
      await upsert(request);
    });
    await index.ingest({ id: "b", text: "second" });
    expect((await snapshot()).values).toHaveLength(2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("budgets serialized artifacts in UTF-8 bytes and keeps the newest entries in order", () => {
  const values = new Map([
    ["a", "old"],
    ["b", "🍋"],
    ["c", "recent"],
  ]);
  const recent = [...values]
    .slice(1)
    .map((pair) => JSON.stringify(pair))
    .join(",");
  const budget = Buffer.byteLength(recent);
  expect(snapshotValues(values, budget)).toBe(recent);
  expect(snapshotValues(values, budget - 1)).toBe(JSON.stringify(["c", "recent"]));
  expect(snapshotValues(values, 0)).toBe("");
});

it("rejects sync pruning before writing to a vector store without delete support", async () => {
  const { model, store } = setup();
  const upsert = vi.fn(store.upsert.bind(store));
  const index = createVectorIndex({
    model,
    store: {
      ensure: store.ensure.bind(store),
      validate: store.validate.bind(store),
      upsert,
      search: store.search.bind(store),
    },
  });
  const opts = { scope: "blog" };
  await index.ingest({ id: "old", text: "before" }, opts);
  const docs = [{ id: "new", text: "after" }];
  await expect(index.sync(docs, opts)).rejects.toThrow("requires vector store delete");
  await expect(index.ingestBatches(docs, { ...opts, sync: true, batchSize: 1 })).rejects.toThrow(
    "requires vector store delete",
  );
  expect(upsert).toHaveBeenCalledTimes(1);
});

it("keeps known chunk ids when deleting mixed ids after reopening", async () => {
  const dir = await mkdtemp(join(tmpdir(), "anvia-delete-"));
  try {
    const { model, store } = setup();
    const open = () =>
      createVectorIndex({ model, store, ingestion: { path: join(dir, "manifest.json") } });
    await open().ingest(
      { id: "known", text: "abc" },
      { granularity: "chunk", chunking: chunk.fixed({ maxSize: 1 }) },
    );
    await open().delete(["known", "unknown"]);
    expect(store.len()).toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("serves committed neighbors before the batch source finishes", async () => {
  const { model, store } = setup();
  const index = createVectorIndex({ model, store, chunking: chunk.fixed({ maxSize: 1 }) });
  async function* stream() {
    yield { id: "first", text: "ab" };
    const [hit] = await index.retrieve("a", { neighbors: 1 });
    expect(hit?.neighbors?.map((c) => c.text)).toEqual(["b"]);
    expect(await index.document("first").chunks()).toHaveLength(2);
    yield { id: "second", text: "cd" };
  }
  await index.ingestBatches(stream(), { batchSize: 1 });
});

it("uses pending IDs to clean up an unacknowledged first write without inspect", async () => {
  const { model, store } = setup();
  const index = createVectorIndex({
    model,
    granularity: "chunk",
    store: {
      ensure: store.ensure.bind(store),
      validate: store.validate.bind(store),
      delete: store.delete.bind(store),
      search: store.search.bind(store),
      async upsert(request) {
        await store.upsert(request);
        throw new Error("lost acknowledgement");
      },
    },
  });
  await expect(index.ingest({ id: "a", text: "body" })).rejects.toThrow("lost acknowledgement");
  expect(store.len()).toBe(1);
  await index.delete("a");
  expect(store.len()).toBe(0);
  await expect(index.delete("unknown")).rejects.toThrow("inspect");
  await expect(index.delete("unknown")).rejects.toThrow("inspect");
});
