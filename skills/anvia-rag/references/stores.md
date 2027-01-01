# Vector Store Selection

Core contracts live in `@anvia/core/vector-store`
(`InMemoryVectorStore`, `retrieveDocuments`, `vectorFilter`,
`createVectorSearchTool`). Durable backends live in adapter packages:

| Package           | Backend  | Best for                              |
| ----------------- | -------- | ------------------------------------- |
| `@anvia/chroma`   | Chroma   | local dev with persistence            |
| `@anvia/lancedb`  | LanceDB  | embedded local persistence, no server |
| `@anvia/qdrant`   | Qdrant   | self-hosted production                |
| `@anvia/pgvector` | pgvector | teams already on Postgres             |
| `@anvia/milvus`   | Milvus   | large-scale self-hosted               |
| `@anvia/pinecone` | Pinecone | managed production                    |
| `@anvia/redis`    | Redis    | existing Redis infrastructure         |
| `@anvia/weaviate` | Weaviate | managed or self-hosted Weaviate       |

For connected-entity questions (which incidents affect which products), add a
knowledge graph alongside the vector store — see `graph-rag.md`. Vectors find
similar text; graphs traverse relationships.

## Start with `searchIndex()`

Every client above has `searchIndex()`. It reads the vector size from the embedding model and sets up
the database on the first `ingest()`:

```ts
const search = client.searchIndex({ name: "runbooks", embeddingModel });

await search.ingest(runbooks);
const results = await search.retrieve(query, { topK: 5 });
// search.asTool({ name: "search_runbooks" }) or search.asContext() for an Agent
```

Qdrant searches by meaning and keywords. The other seven search by meaning only and throw on
`keywords: true`. Some need one more option: Pinecone takes `spec` to create a missing index, and
Redis takes `metadataSchema` for the keys you filter on. Use letters, numbers, and underscores in
names for Milvus, pgvector, and Weaviate.

## Hybrid (dense + sparse) retrieval

Test exact identifiers such as "error 0x8007" alongside paraphrases. In `@anvia/qdrant`, `searchIndex()` runs both by default. Neo4j and Memgraph do
the same through their own `searchIndex()` (see `graph-rag.md`).

Pass `keywords: false` to disable keyword search. On Qdrant use `keywords: { stopwords, tokenize }` to
adjust keyword matching. For full control, give `createBm25Model()` to both
`vectorStore({ sparse })` and `createVectorIndex({ models: { dense, sparse } })`.

Reach for hybrid when plain dense search misses exact tokens; keep pure dense
when it does not — hybrid adds an ingestion and store-compatibility cost.

Use `search.asTool()` or `search.asContext()` to retain the configured encoders
and fusion settings. Keep the manifest with the collection across restarts
when relying on incremental updates. See `pipeline.md` for snapshot settings.

## Client store pattern

Use the store directly when you embed and write records yourself.

```ts
import { ChromaVectorClient } from "@anvia/chroma";

const vectorClient = new ChromaVectorClient();
const store = vectorClient.vectorStore<Runbook>({
  collectionName: "anvia_runbooks",
  dimensions: 384, // must match the embedding model output
});
await store.ensure();
await store.upsert({ documents: embedded });
// ... retrieve ...
await vectorClient.close();
```

## Rules

- `dimensions` must match the embedding model — a 384-dim MiniLM index queried
  with another model's vectors fails silently on quality, not loudly on types.
- One model instance (or at least one model id) per collection. Never mix
  embedding models in the same collection.
- `ensure()` before `upsert`; `close()` clients when the process ends.
- Start with `InMemoryVectorStore.fromDocuments` for spikes and tests, then
  migrate to a client store — the `retrieveDocuments` call does not change.
