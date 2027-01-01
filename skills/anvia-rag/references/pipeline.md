# Ingest and update documents

Use the same handle for ingestion and retrieval. The examples assume an index
from `createVectorIndex()`, a client's `searchIndex()`, or a writable
`createKnowledgeGraph()`. Check `stores.md` and `graph-rag.md` for setup.

## Choose the write operation

| Input                   | Operation                                       | Effect                                                  |
| ----------------------- | ----------------------------------------------- | ------------------------------------------------------- |
| New or edited documents | `index.ingest(docs)`                            | Replaces each supplied ID and retains omitted documents |
| One removed document    | `index.delete(id)`                              | Removes that stored document and its derived records    |
| Complete source         | `index.sync(docs, { scope: "blog" })`           | Also removes tracked documents absent from this scope   |
| Large iterable          | `index.ingestBatches(rows, { batchSize: 100 })` | Commits successive batches and returns a summary        |

Use stable IDs such as canonical paths or primary keys. An omitted ID derives
from text, so an edit creates another document. Avoid the reserved prefix
`@anvia/` and substring `:chunk:`. Store citation and filter fields in metadata.

```ts
const note = { id: "ops/checkout", text, metadata: { source: path } };
const preview = await index.ingest(note, { dryRun: true });
console.log(preview.summary.documents, preview.summary.chunks);
const { summary } = await index.ingest(note);
console.log(summary.computations, summary.durationMs);
```

A dry run performs no store setup, model calls, or writes. Its computation
counts are zero. Re-ingesting the same ID reconciles chunk occurrences and
reuses model outputs by effective input. Metadata changes can affect model
inputs through custom transforms. Use `force: true` to recompute supplied
documents. Inspect `summary` for skipped documents. Detailed results describe
the work performed in that call.

## Source mapping and sync

```ts
import { chunk, defineSource } from "@anvia/core/documents";

const articles = defineSource<{ slug: string; body: string }>({
  id: (article) => article.slug,
  text: (article) => article.body,
  chunking: chunk.markdown(),
});
const preview = await index.sync(articles.from(rows), { scope: "blog", dryRun: true });
console.log(preview.summary.documents.deleted);
```

For a one-off mapping pass `id`, `text`, and optional `metadata` callbacks directly
to `index.ingest(rows, options)`. Use a fresh iterator after a dry run.
Both `ingest` and `sync` collect the input. For bounded source batches use
`index.ingestBatches(articles.from(stream), { batchSize: 100, sync: true, scope: "blog" })`.
Earlier batches survive interruption. Pruning waits for successful enumeration.

- Sync requires explicit IDs and a nonempty scope. Never sync one page, a
  filtered subset, or a change feed as the whole collection. Use
  `allowEmpty: true` only for an intentional empty replacement.
- Scope namespaces stored IDs. Use the same scope on later `ingest()`,
  `document()` and `delete()` calls. An unscoped ID targets a different document. Enforce
  access separately because scope does not restrict retrieval.

## Choose chunk boundaries

Auto-provisioned search indexes default to recursive splitting at 1,000
JavaScript string units with zero overlap. Plain `createVectorIndex()` and
`createKnowledgeGraph()` default to whole documents without auto-setup.
Pass `chunking: false` for one passage per document.

```ts
const chunking = chunk.markdown({
  split: chunk.recursive({ maxSize: 1200, overlap: 100 }),
});
const passages = await chunking({ id: "guide", text });
```

- Choose `chunk.fixed()` for windows, `chunk.sentences()` for sentences,
  `chunk.contentDefined()` for mutable text, or `chunk.tokens({ maxTokens: 512, tokenizer })`
  with a tokenizer returning lossless text segments. Custom sync or async
  functions return chunks with text and optional ID, metadata, and source offsets.
- Vector indexes group embeddings by document by default. Use
  `granularity: "chunk"` for separate passage hits. Reserve the metadata keys
  `documentId` and `chunkIndex` in that mode.
- Use `embeddingText` for contextual dense input, `keywordText` for sparse
  input on hybrid vector indexes, and `extractionText` for graph facts.
  Keep these callbacks deterministic. Original text remains available for citations.
- Inspect `await index.document(id).chunks()` for hashes, positions and available
  offsets. Treat order as mutable. Try `index.retrieve(query, { neighbors: 1 })`
  before increasing overlap. Use chunk granularity if grouped hits lack unique matched text. Vector hits expose neighbors separately and graph
  results expand evidence.

## Edit application-owned chunks

```ts
await index.ingest({
  id: "faq",
  chunks: [
    { id: "install", text: "Install with Bun." },
    { id: "update", text: "Run bun update." },
  ],
});
const faq = index.document("faq");
await faq.upsert({ id: "install", text: "Install with Bun or npm." });
await faq.delete("update");
```

Only structured documents support these edits. Delete the document to remove
its last chunk. For automatically split text, ingest the complete edited source.

## Persist state across restarts

The manifest lives on the handle by default, even with a persistent database.
For cross-process restarts configure `ingestion: { path: "./private/docs.json", version: "1" }`
on the index. Use an existing private directory, a separate snapshot per index
and tenant, and one writer. The snapshot contains source text and cached outputs.
Removed content can remain cached until eviction. `maxArtifacts: 0` disables
output retention between successful calls. The whole manifest is rewritten.

Keep the snapshot and store together. Without the manifest a reopened index
cannot reconstruct sync membership, neighbors, or structured edits. Chunk
cleanup can use `store.inspect()` where supported. Keep the same granularity.
Bump `ingestion.version` when changing behavior the index cannot infer, such as a
custom tokenizer. Use a fresh snapshot when rebuilding an empty database.

## Low-level embedding and retrieval

Use these primitives when the application owns record preparation and replacement.
`chunkText({ text })` returns source ranges for manual splitting. Maintain your
own mapping from records to source IDs and remove obsolete records on edits.

`embedDocuments` from `@anvia/core/embeddings` maps domain objects to embedded
documents with explicit selectors. Use compatible encoders for documents and queries.

```ts
import { embedDocuments } from "@anvia/core/embeddings";
import { loadTransformersEmbeddingModel } from "@anvia/transformers";

const model = await loadTransformersEmbeddingModel({ modelId: "Xenova/all-MiniLM-L6-v2" });
const { documents: embedded } = await embedDocuments({
  model,
  documents: reports,
  id: (report) => report.id,
  content: (report) => report.text,
  metadata: (report) => ({ desk: report.desk, priority: report.priority }),
});
```

- `id` must be stable across re-index runs or upserts will duplicate.
- `content` is what gets embedded — keep titles with bodies, drop boilerplate.
- `metadata` carries everything you will filter or display on (`desk`,
  `priority`, `source`). You cannot filter on what you did not store.
- Custom models implement `EmbeddingModel` (`provider`, `modelId`,
  `embedTexts`, optional `dimensions` and `cacheKey`). Production embeddings can also come from
  provider packages (e.g. Mistral) — same `embedDocuments` contract.

## Retrieve

```ts
import { InMemoryVectorStore, retrieveDocuments, vectorFilter } from "@anvia/core/vector-store";

const store = InMemoryVectorStore.fromDocuments({
  documents: embedded,
  index: { type: "lsh", numTables: 8, numHyperplanes: 1, seed: 11 }, // opt-in for scale
});
const results = await retrieveDocuments({
  store,
  model,
  query: "earnings risk remains elevated",
  topK: 3,
  filter: vectorFilter.and(vectorFilter.eq("desk", "markets"), vectorFilter.gt("priority", 2)),
});
```

`vectorFilter` supports `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in(key, values)`, and
n-ary `and(...filters)` / `or(...filters)`. Adapters translate these to native
backend operators and throw when a backend cannot express one.

Start with exact retrieval (`topK`, metadata filters) before adding approximate
indexes — LSH trades recall for speed and needs a fixed `seed` for reproducible
evals.
