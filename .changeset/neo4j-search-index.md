---
"@anvia/graph": minor
"@anvia/neo4j": minor
---

Add `searchIndex()` to the Neo4j client and its tenant handles. `neo4j.searchIndex({ name, embeddingModel, extractionModel, schema })` finds documents by meaning and keywords and follows the connections between them. The first `ingest()` sets up the database.

`createKnowledgeGraph()` handles now have `ensure()` and `delete()`, and accept `autoEnsure: true`. Passing `search: { topK }` to `retrieve()`, `asTool()`, or `asContext()` now keeps the handle's default search type instead of switching to vector search.

Neo4j fixes:

- Tenant graphs can create their vector indexes on databases that default to Cypher 5, where setup used to fail.
- Questions containing uppercase `AND`, `OR`, or `NOT` no longer fail or exclude results in hybrid search.
- Setup and writes are retried when several workers conflict, instead of failing with a deadlock.
- `nodeTypeConstraints: false` lets several managed graphs in one database share node types.
- Searching before setup, and opening a graph with the wrong vector size, now explain the problem.
