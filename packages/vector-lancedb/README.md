# @anvia/lancedb

Store and search Anvia documents in LanceDB. Pair the store with your choice of
embedding model to add semantic retrieval to agents and applications.

## Install

```sh
pnpm add @anvia/lancedb @anvia/core @anvia/openai
```

`@anvia/openai` supplies the embedding model in this example; other embedding adapters work too.

## Quickstart

`searchIndex()` is the shortest way in. The first `ingest()` sets up the database, and the vector
size comes from the embedding model.

```ts
import { OpenAIClient } from "@anvia/openai";
import { LanceDBVectorClient } from "@anvia/lancedb";

const openai = new OpenAIClient({ apiKey: process.env.OPENAI_API_KEY! });
const client = new LanceDBVectorClient({ uri: "./data/lancedb" });
const search = client.searchIndex({
  name: "support_docs",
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

This adapter searches by meaning only. For keyword and meaning search together, use `@anvia/qdrant`,
`@anvia/neo4j`, or `@anvia/memgraph`. Call `search.ensure()` to set up the database at deploy time
instead of on the first `ingest()`.

## Using the vector store directly

Set `OPENAI_API_KEY`. This example stores vectors in a local LanceDB directory.

```ts
import { embedDocuments } from "@anvia/core/embeddings";
import { retrieveDocuments } from "@anvia/core/vector-store";
import { OpenAIClient } from "@anvia/openai";
import { LanceDBVectorClient } from "@anvia/lancedb";

const openai = new OpenAIClient({ apiKey: process.env.OPENAI_API_KEY! });
const model = openai.embeddingModel({ modelId: "text-embedding-3-small" });
const client = new LanceDBVectorClient({ uri: "./data/lancedb" });
const store = client.vectorStore<{ id: string; text: string }>({
  tableName: "support_docs",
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

Use a local directory for embedded storage or supply a caller-owned LanceDB connection.

Pass `client` to use a preconfigured native SDK client. Injected clients remain caller-owned.

## Learn more

- [Anvia overview](https://github.com/anvia-hq/anvia/blob/main/README.md)
- [Contributing](https://github.com/anvia-hq/anvia/blob/main/CONTRIBUTING.md)
