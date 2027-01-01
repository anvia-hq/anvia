---
"@anvia/memgraph": minor
---

Add `searchIndex()` to the Memgraph client. `memgraph.searchIndex({ name, embeddingModel, extractionModel, schema })` finds documents by meaning and keywords and follows the connections between them. The first `ingest()` sets up the database.

Fixes:

- Hybrid search no longer fails on ordinary questions, such as ones with an apostrophe, a colon, or a trailing `NOT`. Questions are now searched as plain words, so Tantivy query syntax is no longer interpreted.
- Hybrid search works on Memgraph 3.6.
- On Memgraph 3.15, searches no longer fail or miss documents after documents are deleted or ingested again.
- A graph whose name ends another graph's name, such as `docs` and `mydocs`, now gets its own keyword index.
- Setup and writes are retried when several workers conflict.
- `nodeTypeConstraints: false` lets several managed graphs in one database share node types.
