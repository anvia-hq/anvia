---
"@anvia/core": minor
"@anvia/chroma": minor
"@anvia/lancedb": minor
"@anvia/milvus": minor
"@anvia/pgvector": minor
"@anvia/pinecone": minor
"@anvia/redis": minor
"@anvia/weaviate": minor
"@anvia/graph": patch
---

Add `searchIndex()` to the Chroma, LanceDB, Milvus, pgvector, Pinecone, Redis, and Weaviate clients. `client.searchIndex({ name, embeddingModel })` finds documents by meaning, reads the vector size from the model, and sets up the database on the first `ingest()`. These adapters have no keyword search, so `keywords: true` throws. `@anvia/core/vector-store` exports `createDenseSearchIndex()` for other adapters.

Fixes:

- Weaviate search works against a real server. Every search used to fail with `no such prop with name '*'`.
- Weaviate uses field tokenization for exact record IDs. Reindex legacy word-tokenized collections before writing.
- Weaviate collection names that start with a lowercase letter work.
- Milvus returns metadata as the keys you stored, not wrapped in `$meta`.
- Milvus failures, including rejected inserts, now throw instead of being ignored.
- Graph ingestion given a hybrid vector store now fails before writing the graph.
