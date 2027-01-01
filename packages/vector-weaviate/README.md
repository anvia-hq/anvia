# @anvia/weaviate

Store and search Anvia documents in Weaviate. Pair the store with your choice of
embedding model to add semantic retrieval to agents and applications.

## Install

```sh
pnpm add @anvia/weaviate @anvia/core @anvia/openai
```

`@anvia/openai` supplies the embedding model in this example; other embedding adapters work too.

## Existing collections

Writes require `field` tokenization on `__anvia_document_id` so replacement and deletion preserve case
and punctuation. Reindex older collections with word tokenization into a new collection. Use
nonempty IDs without surrounding whitespace.

## Quickstart

`searchIndex()` is the shortest way in. The first `ingest()` sets up the database, and the vector
size comes from the embedding model.

```ts
import { OpenAIClient } from "@anvia/openai";
import { WeaviateVectorClient } from "@anvia/weaviate";

const openai = new OpenAIClient({ apiKey: process.env.OPENAI_API_KEY! });
const client = new WeaviateVectorClient({ httpHost: "localhost", grpcHost: "localhost" });
const search = client.searchIndex({
  name: "SupportDocs",
  embeddingModel: openai.embeddingModel({ modelId: "text-embedding-3-small" }),
});

await search.ingest({
  id: "password-reset",
  text: "Reset links expire after 30 minutes.",
  metadata: { team: "auth" },
});
const results = await search.retrieve("How long does a reset link last?", { topK: 3 });
// For an Agent: search.asTool({ name: "search_support" }) or search.asContext()
await client.close();
```

Names may contain only letters, numbers, and underscores. Weaviate capitalizes the first letter.

This adapter searches by meaning only. For keyword and meaning search together, use `@anvia/qdrant`,
`@anvia/neo4j`, or `@anvia/memgraph`. Call `search.ensure()` to set up the database at deploy time
instead of on the first `ingest()`.

## Using the vector store directly

Run Weaviate locally with HTTP port 8080 and gRPC port 50051; set `OPENAI_API_KEY`.

```ts
import { embedDocuments } from "@anvia/core/embeddings";
import { retrieveDocuments } from "@anvia/core/vector-store";
import { OpenAIClient } from "@anvia/openai";
import { WeaviateVectorClient } from "@anvia/weaviate";

const openai = new OpenAIClient({ apiKey: process.env.OPENAI_API_KEY! });
const model = openai.embeddingModel({ modelId: "text-embedding-3-small" });
const client = new WeaviateVectorClient({ httpHost: "localhost", grpcHost: "localhost" });
const store = client.vectorStore<{ id: string; text: string }>({
  collectionName: "SupportDocs",
  dimensions: 1536,
  metric: "cosine",
});

try {
  await store.ensure();
  const { documents } = await embedDocuments({
    model,
    documents: [{ id: "password-reset", text: "Reset links expire after 30 minutes." }],
    id: (document) => document.id,
    content: (document) => document.text,
  });
  await store.upsert({ documents });

  const results = await retrieveDocuments({
    store,
    model,
    query: "How long does a reset link last?",
    topK: 3,
  });
  console.log(results);
} finally {
  await client.close();
}
```

## Store capabilities

- Explicit provisioning with `ensure()` and readiness checks with `validate()`.
- Document replacement, vector search, and metadata filtering.
- Bring your own embedding model; `store.search()` accepts vectors directly.

Configure HTTP and gRPC endpoints, or inject a preconfigured native client for custom authentication.

Pass `client` to use a preconfigured native SDK client. Injected clients remain caller-owned.

## Learn more

- [Anvia overview](https://github.com/anvia-hq/anvia/blob/main/README.md)
- [Contributing](https://github.com/anvia-hq/anvia/blob/main/CONTRIBUTING.md)
