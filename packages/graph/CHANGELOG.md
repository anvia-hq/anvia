# @anvia/graph

## 1.4.0

### Minor Changes

- afebec1: Search indexes now reconcile documents by stable ID, reuse embeddings and extracted facts,
  and remove obsolete chunk records. Add composable chunkers, typed source mapping, scoped
  sync, structured chunk edits, dry runs, bounded batches and optional local snapshots.
  High-level auto-provisioned indexes split long text recursively by default. Pass
  `chunking: false` to keep one passage per document.
- afebec1: Add `searchIndex()` to the Neo4j client and its tenant handles. `neo4j.searchIndex({ name, embeddingModel, extractionModel, schema })` finds documents by meaning and keywords and follows the connections between them. The first `ingest()` sets up the database.

  `createKnowledgeGraph()` handles now have `ensure()` and `delete()`, and accept `autoEnsure: true`. Passing `search: { topK }` to `retrieve()`, `asTool()`, or `asContext()` now keeps the handle's default search type instead of switching to vector search.

  Neo4j fixes:

  - Tenant graphs can create their vector indexes on databases that default to Cypher 5, where setup used to fail.
  - Questions containing uppercase `AND`, `OR`, or `NOT` no longer fail or exclude results in hybrid search.
  - Setup and writes are retried when several workers conflict, instead of failing with a deadlock.
  - `nodeTypeConstraints: false` lets several managed graphs in one database share node types.
  - Searching before setup, and opening a graph with the wrong vector size, now explain the problem.

### Patch Changes

- afebec1: Add `searchIndex()` to the Chroma, LanceDB, Milvus, pgvector, Pinecone, Redis, and Weaviate clients. `client.searchIndex({ name, embeddingModel })` finds documents by meaning, reads the vector size from the model, and sets up the database on the first `ingest()`. These adapters have no keyword search, so `keywords: true` throws. `@anvia/core/vector-store` exports `createDenseSearchIndex()` for other adapters.

  Fixes:

  - Weaviate search works against a real server. Every search used to fail with `no such prop with name '*'`.
  - Weaviate uses field tokenization for exact record IDs. Reindex legacy word-tokenized collections before writing.
  - Weaviate collection names that start with a lowercase letter work.
  - Milvus returns metadata as the keys you stored, not wrapped in `$meta`.
  - Milvus failures, including rejected inserts, now throw instead of being ignored.
  - Graph ingestion given a hybrid vector store now fails before writing the graph.

## 1.3.1

### Patch Changes

- 3d9644f: Allow `require()` of every entrypoint, so CommonJS code such as an Electron main process can load the packages on Node.js 22.12 or newer.

## 1.3.0

### Minor Changes

- ae40e82: Improve developer experience across RAG, vector stores, embeddings, and knowledge graph packages with progressive defaults while retaining full low-level control:

  - **Core RAG (`@anvia/core`)**: default recursive chunking (`strategy`, `maxSize`, `separators`), zero-boilerplate `embedDocuments` overloads for strings and `{ text }` documents, plain-object metadata filter shorthand (`{ key: value }` / `{ key: { gt, in, ... } }`), default `topK = 5`, reranking hook (`rerank` + `candidateTopK`), hybrid and chunk-granularity support in `ingestVectorDocuments`, `VectorStore.delete()` + `matchedText`, `ContextSource` for custom dynamic agent context, clean `TextDocument` formatting in `VectorContext`, and the high-level `createVectorIndex()` facade.
  - **Local embeddings (`@anvia/transformers`)**: default `loadTransformersEmbeddingModel()` to `DEFAULT_TRANSFORMERS_EMBEDDING_MODEL`.
  - **Vector adapters (`@anvia/pgvector`, `@anvia/qdrant`, `@anvia/pinecone`, `@anvia/chroma`, `@anvia/lancedb`, `@anvia/milvus`, `@anvia/redis`, `@anvia/weaviate`)**: add `delete({ documentIds })` and `[Symbol.asyncDispose]()` across all adapters.
  - **Knowledge graphs (`@anvia/graph`, `@anvia/neo4j`, `@anvia/memgraph`)**: compile-time validation for node `identity` and relationship `from`/`to`, auto-strictening of plain `z.object()` schemas, optional `relationships` and relationship `properties`, `onInvalidFact: "warn"` and `onProgress` callbacks, default ingestion conflict/orphan policies, bounded default retrieval options (supporting empty `relationships: []`), `formatGraphContext()`, `createGraphContext()`, `createKnowledgeGraph()`, derived managed graph resource defaults + default `ensure()` timeout in Neo4j/Memgraph, `"dotProduct"` similarity parity in Memgraph, unified `defineGraphSchema`/`extractGraphFacts` exports in Neo4j, and fix Memgraph retrieval when `model.dimensions` is omitted.

## 1.2.0

### Minor Changes

- b5c7820: Add `maxEntityTextLength` to the ingestion options. It truncates the text embedded for each entity, for `defaultGraphEntityText` and for a custom `entityText` function, so a property-heavy entity cannot exceed the embedding model's input limit. Chunk text is unchanged.

## 1.1.6

### Patch Changes

- 46e6f4f: Update upstream runtime dependencies to their latest releases, including `@anthropic-ai/sdk` and `@anthropic-ai/vertex-sdk` 1.x, `@mistralai/mistralai` 3.x and `@langfuse/otel` and `@langfuse/tracing` 6.x. The `zod` peer range is now `^4.6.7`. `@anvia/jev` adapts to `@typesafe-ai/sdk` 0.7, which no longer accepts a `null` state.

## 1.1.5

### Patch Changes

- a32e40c: Refresh package READMEs with concise product overviews, current quickstarts, and links to detailed guides. Publish the updated documentation on npm.

## 1.1.4

### Patch Changes

- 8a873c8: Update upstream runtime dependencies and align SDK, React, and schema dependencies across the workspace. Update the browser image and host Playwright pins together to 1.63.0. Schema peers now require Zod ^4.6.5 and, for core's optional Valibot adapter, @valibot/to-json-schema ^1.8.0.

## 1.1.3

### Patch Changes

- 0d9bce0: Declare compatible workspace peer ranges so additive internal dependency releases do not force major releases of dependents.

## 1.1.2

### Patch Changes

- f998fd6: Move `zod` from `dependencies` to `peerDependencies` (`^4.4.0`). These packages expose zod types in their public API, so declaring zod as a regular dependency forced consumers to install a second, incompatible copy whenever their own zod version differed. Typechecks against such projects failed with `TS2769` (`ZodSchema`/`def.checks` incompatibility between the two copies) and type instantiation could become slow enough to crash `tsc` on large codebases. With zod as a peer dependency, consumers compile and run against a single shared copy. Local development and tests now resolve zod through `devDependencies` (`^4.5.4`); zod 4.4.x is verified to satisfy the floor.
- Updated dependencies [f998fd6]
  - @anvia/core@1.1.2

## 1.1.1

### Patch Changes

- f48bb95: Bump upstream runtime dependencies to their latest versions and align zod to 4.5.4 across all packages and workspaces.
- Updated dependencies [f48bb95]
  - @anvia/core@1.1.1

## 1.0.12

### Patch Changes

- Updated dependencies [2277090]
  - @anvia/core@1.0.10

## 1.0.11

### Patch Changes

- Updated dependencies [68953da]
  - @anvia/core@1.0.9

## 1.0.10

### Patch Changes

- 0891239: Add configurable property-level graph extraction conflict resolution with structured warnings and
  errors, durable ingestion receipts with optional graph-plus-vector orchestration, explorer source
  provenance, and shared-resource tenant namespaces for managed Neo4j graphs and Qdrant stores.

## 1.0.9

### Patch Changes

- Updated dependencies [18344a2]
  - @anvia/core@1.0.8

## 1.0.8

### Patch Changes

- Updated dependencies [9e5e068]
  - @anvia/core@1.0.7

## 1.0.7

### Patch Changes

- Updated dependencies [32cffc0]
  - @anvia/core@1.0.6

## 1.0.6

### Patch Changes

- Updated dependencies [c7fb0f8]
  - @anvia/core@1.0.5

## 1.0.5

### Patch Changes

- Updated dependencies [7973ddc]
  - @anvia/core@1.0.4

## 1.0.4

### Patch Changes

- 3113e9a: Add matching raw-text ingestion helpers for vector stores and managed knowledge graphs, including
  shared deterministic chunking and reusable graph/vector embeddings.
- Updated dependencies [3113e9a]
  - @anvia/core@1.0.3

## 1.0.3

### Patch Changes

- 5ca833e: Add provider-neutral knowledge graph primitives, a schema-first Memgraph GraphRAG adapter, and
  graph-bound retrieval for portable Neo4j and Memgraph applications. Standardize Agent integration
  on the shared `createGraphSearchTool()` factory with evidence-aware typing. Add bounded graph
  exploration to both adapters and a searchable, expandable graph explorer in Studio.
