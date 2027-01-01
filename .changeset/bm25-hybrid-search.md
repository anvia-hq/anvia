---
"@anvia/core": minor
"@anvia/qdrant": minor
---

Add `searchIndex()` to the Qdrant client and its tenant handles. `qdrant.searchIndex({ name, embeddingModel })` gives you vector and keyword search in one call, and the first `ingest()` creates the collection. Pass `keywords: false` for vector search only.

For more control, `createBm25Model()` from `@anvia/core/embeddings` is a built-in keyword model for hybrid search. Pass it as `sparse` to a Qdrant store and as `models.sparse` to `createVectorIndex()`. A collection or store that is not set up for the model throws an error instead of returning poorly ranked results. Stores that use `mode: "hybrid"` work as before.

`createVectorIndex()` accepts `autoEnsure: true` to prepare the store before the first `ingest()`. Qdrant searches now explain when a collection is missing or does not fit the store.
