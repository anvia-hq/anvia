# @anvia/qdrant

Qdrant vector client and dense/hybrid store adapter for Anvia.

## Installation

```sh
pnpm add @anvia/qdrant @anvia/core @anvia/openai @anvia/transformers
```

## Quick start

```ts
import { Agent } from "@anvia/core/agent";
import { OpenAIClient } from "@anvia/openai";
import { QdrantVectorClient } from "@anvia/qdrant";

const openai = new OpenAIClient({ apiKey: process.env.OPENAI_API_KEY! });
const qdrant = new QdrantVectorClient({
  url: process.env.QDRANT_URL,
  apiKey: process.env.QDRANT_API_KEY,
});
const search = qdrant.searchIndex({
  name: "docs",
  embeddingModel: openai.embeddingModel({ modelId: "text-embedding-3-small" }),
});

await search.ingest([{ id: "1", text: "Anvia is a TypeScript AI toolkit." }]);

const results = await search.retrieve("What is Anvia?");

const agent = new Agent({
  id: "docs-agent",
  model: openai.completionModel({ modelId: "gpt-5.1", api: "responses" }),
  tools: [search.asTool({ name: "search_docs", description: "Search the product documentation." })],
});
```

`searchIndex()` combines vector search, which matches meaning, with BM25 keyword search, which
matches exact words such as error codes. The first `ingest()` creates the collection; call
`search.ensure()` instead to create it at deploy time. Use `search.asContext()` in `Agent.context` to
search on every message rather than when the model decides to.

| Option       | Default        | Use it to                                                                         |
| ------------ | -------------- | --------------------------------------------------------------------------------- |
| `keywords`   | `true`         | Pass `false` for vector search only, or `{ stopwords, tokenize }` to adjust BM25. |
| `dimensions` | from the model | Set the vector size when the embedding model does not report it.                  |
| `metric`     | `"cosine"`     | Change the vector similarity metric.                                              |
| `fusion`     | `"rrf"`        | Change how both rankings are combined.                                            |

It also accepts the `createVectorIndex()` options, such as `chunking`, `topK`, and `filter`. Keyword
data is written during ingestion, so a collection created with `keywords: false` cannot be switched
to hybrid search: ingest into a new collection instead. `qdrant.tenant(id).searchIndex()` keeps each
customer's documents separate.

The sections below cover the lower-level store API.

## Dense usage

```ts
import { embedDocuments } from "@anvia/core/embeddings";
import { retrieveDocuments } from "@anvia/core/vector-store";
import { OpenAIClient } from "@anvia/openai";
import { QdrantVectorClient } from "@anvia/qdrant";

const openai = new OpenAIClient({ apiKey: process.env.OPENAI_API_KEY! });
const embeddings = openai.embeddingModel({ modelId: "text-embedding-3-small" });
const qdrant = new QdrantVectorClient({
  url: process.env.QDRANT_URL,
  apiKey: process.env.QDRANT_API_KEY,
});
const store = qdrant.vectorStore<{ id: string; text: string }>({
  collectionName: "docs",
  dimensions: 1536,
  metric: "cosine",
});

await store.ensure();

const { documents } = await embedDocuments({
  model: embeddings,
  documents: [{ id: "1", text: "Anvia is a TypeScript AI toolkit." }],
  id: (document) => document.id,
  content: (document) => document.text,
});
await store.upsert({ documents, providerOptions: { wait: true } });

const results = await retrieveDocuments({
  store,
  model: embeddings,
  query: "What is Anvia?",
  topK: 5,
});

await qdrant.close();
```

Constructing a client or store performs no I/O. `ensure()` creates or validates the collection;
`validate()` only validates it. `upsert()` replaces all points previously stored for each incoming
document ID, preventing stale chunks. Raw `store.search()` accepts vectors and never embeds text.

For shared collections, create tenant-scoped handles instead of generating one collection name per
user:

```ts
const tenant = qdrant.tenant(userId);
const store = tenant.vectorStore({ collectionName: "docs", dimensions: 1536 });
```

The tenant ID is deterministically hashed. The namespace is included in point identities and in
every replacement, search, hybrid search, inspection, lookup, and deletion filter. Different
tenant handles can therefore reuse one collection without colliding on logical document IDs.

Tenant handles scope Anvia's vector-store operations; they are not an authorization boundary for
code that can access the underlying Qdrant client or collection credentials.

## Hybrid usage

Pass a sparse model as `sparse` to get a hybrid-capable store. Dense stores do not expose
`searchHybrid()`.

```ts
import { createBm25Model } from "@anvia/core/embeddings";
import { createVectorIndex } from "@anvia/core/vector-store";
import { QdrantVectorClient } from "@anvia/qdrant";
import { loadTransformersEmbeddingModel } from "@anvia/transformers";

const dense = await loadTransformersEmbeddingModel({
  modelId: "Xenova/bge-small-en-v1.5",
});
const sparse = createBm25Model();
const qdrant = new QdrantVectorClient({ url: process.env.QDRANT_URL });
const index = createVectorIndex({
  models: { dense, sparse },
  store: qdrant.vectorStore({ collectionName: "docs_hybrid", dimensions: 384, sparse }),
});

await index.ensure();
await index.ingest([{ id: "1", text: "Anvia is a TypeScript AI toolkit." }]);

const results = await index.retrieve("What is Anvia?", { topK: 5 });
```

Use the same sparse model for the store and the index. BM25 needs inverse document frequency (IDF)
weighting, so `ensure()` creates the collection with Qdrant's `idf` modifier. Learned sparse models
such as SPLADE do not set `requiresIdf`, so their collections are created without it. Qdrant
calculates IDF across the collection, including all tenants that share it.

`ensure()` and `validate()` throw when an existing collection's IDF setting does not fit the model.
Searching with a BM25 model that the store was not given also throws.

`mode: "hybrid"` without `sparse` still creates a hybrid store with no IDF weighting.

Pass `client` to `QdrantVectorClient` to inject the native SDK client. Injected clients remain
caller-owned.
