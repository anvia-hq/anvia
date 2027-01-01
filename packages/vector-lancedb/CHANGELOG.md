# @anvia/lancedb

## 1.3.0

### Minor Changes

- afebec1: Add `searchIndex()` to the Chroma, LanceDB, Milvus, pgvector, Pinecone, Redis, and Weaviate clients. `client.searchIndex({ name, embeddingModel })` finds documents by meaning, reads the vector size from the model, and sets up the database on the first `ingest()`. These adapters have no keyword search, so `keywords: true` throws. `@anvia/core/vector-store` exports `createDenseSearchIndex()` for other adapters.

  Fixes:

  - Weaviate search works against a real server. Every search used to fail with `no such prop with name '*'`.
  - Weaviate uses field tokenization for exact record IDs. Reindex legacy word-tokenized collections before writing.
  - Weaviate collection names that start with a lowercase letter work.
  - Milvus returns metadata as the keys you stored, not wrapped in `$meta`.
  - Milvus failures, including rejected inserts, now throw instead of being ignored.
  - Graph ingestion given a hybrid vector store now fails before writing the graph.

## 1.2.2

### Patch Changes

- 3d9644f: Allow `require()` of every entrypoint, so CommonJS code such as an Electron main process can load the packages on Node.js 22.12 or newer.

## 1.2.1

### Patch Changes

- d9de736: Update upstream runtime dependencies within their current major versions:

  - Provider SDKs: `@anthropic-ai/sdk` 1.19, `@anthropic-ai/vertex-sdk` 1.2, and `openai` 7.72 for `@anvia/openai`, `@anvia/azure`, and `@anvia/grok`.
  - `@modelcontextprotocol/client` 2.5 and `undici` 8.14 for `@anvia/mcp`; `redis` 6.4, `@lancedb/lancedb` 0.42, `weaviate-client` 3.15.4, and `@zilliz/milvus2-sdk-node` 3.0.11 for the vector adapters.
  - `@anvia/lens` moves the OTLP exporters to `0.302.x` and `@opentelemetry/resources`, `sdk-logs`, and `sdk-trace` to 3.1.2.
  - `@anvia/react` and `@anvia/studio` pick up patch releases of Radix, Tiptap, `marked`, `tailwind-merge`, `@fontsource-variable/*`, and TanStack Router.
  - Raise the `@prisma/client` and `drizzle-orm` peer floors to `>=7.10.1` and `>=0.45.4`.

  `@anvia/langfuse` is intentionally unchanged: `@langfuse/otel@6.x` still requires the OpenTelemetry 2.x line, which caps `@opentelemetry/api` below 1.10.0, while the 3.x line requires 1.10.0 or newer.

## 1.2.0

### Minor Changes

- ae40e82: Improve developer experience across RAG, vector stores, embeddings, and knowledge graph packages with progressive defaults while retaining full low-level control:

  - **Core RAG (`@anvia/core`)**: default recursive chunking (`strategy`, `maxSize`, `separators`), zero-boilerplate `embedDocuments` overloads for strings and `{ text }` documents, plain-object metadata filter shorthand (`{ key: value }` / `{ key: { gt, in, ... } }`), default `topK = 5`, reranking hook (`rerank` + `candidateTopK`), hybrid and chunk-granularity support in `ingestVectorDocuments`, `VectorStore.delete()` + `matchedText`, `ContextSource` for custom dynamic agent context, clean `TextDocument` formatting in `VectorContext`, and the high-level `createVectorIndex()` facade.
  - **Local embeddings (`@anvia/transformers`)**: default `loadTransformersEmbeddingModel()` to `DEFAULT_TRANSFORMERS_EMBEDDING_MODEL`.
  - **Vector adapters (`@anvia/pgvector`, `@anvia/qdrant`, `@anvia/pinecone`, `@anvia/chroma`, `@anvia/lancedb`, `@anvia/milvus`, `@anvia/redis`, `@anvia/weaviate`)**: add `delete({ documentIds })` and `[Symbol.asyncDispose]()` across all adapters.
  - **Knowledge graphs (`@anvia/graph`, `@anvia/neo4j`, `@anvia/memgraph`)**: compile-time validation for node `identity` and relationship `from`/`to`, auto-strictening of plain `z.object()` schemas, optional `relationships` and relationship `properties`, `onInvalidFact: "warn"` and `onProgress` callbacks, default ingestion conflict/orphan policies, bounded default retrieval options (supporting empty `relationships: []`), `formatGraphContext()`, `createGraphContext()`, `createKnowledgeGraph()`, derived managed graph resource defaults + default `ensure()` timeout in Neo4j/Memgraph, `"dotProduct"` similarity parity in Memgraph, unified `defineGraphSchema`/`extractGraphFacts` exports in Neo4j, and fix Memgraph retrieval when `model.dimensions` is omitted.

## 1.1.7

### Patch Changes

- cae22f9: Update runtime dependencies to their latest compatible minor and patch releases.

## 1.1.6

### Patch Changes

- 8b1bd1a: Update runtime dependencies to the latest compatible minor and patch releases.

## 1.1.5

### Patch Changes

- a32e40c: Refresh package READMEs with concise product overviews, current quickstarts, and links to detailed guides. Publish the updated documentation on npm.

## 1.1.4

### Patch Changes

- 96bb91d: Update upstream runtime dependencies: Anthropic SDK 0.126.0, Anthropic Vertex SDK 0.19.9, Google GenAI 2.23.0, OpenAI 7.18.0, Hugging Face Transformers 4.3.0, LanceDB 0.39.0, and the Studio router pin at 1.170.38. Workspace override pins for adm-zip, fast-uri, qs, js-yaml, and sharp move to their patched releases, and Vitest moves to 4.1.11 across the workspace.

## 1.1.3

### Patch Changes

- 0d9bce0: Declare compatible workspace peer ranges so additive internal dependency releases do not force major releases of dependents.

## 1.1.2

### Patch Changes

- Updated dependencies [f998fd6]
  - @anvia/core@1.1.2

## 1.1.1

### Patch Changes

- f48bb95: Bump upstream runtime dependencies to their latest versions and align zod to 4.5.4 across all packages and workspaces.
- Updated dependencies [f48bb95]
  - @anvia/core@1.1.1

## 1.0.10

### Patch Changes

- Updated dependencies [2277090]
  - @anvia/core@1.0.10

## 1.0.9

### Patch Changes

- Updated dependencies [68953da]
  - @anvia/core@1.0.9

## 1.0.8

### Patch Changes

- Updated dependencies [18344a2]
  - @anvia/core@1.0.8

## 1.0.7

### Patch Changes

- Updated dependencies [9e5e068]
  - @anvia/core@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [32cffc0]
  - @anvia/core@1.0.6

## 1.0.5

### Patch Changes

- Updated dependencies [c7fb0f8]
  - @anvia/core@1.0.5

## 1.0.4

### Patch Changes

- Updated dependencies [7973ddc]
  - @anvia/core@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [3113e9a]
  - @anvia/core@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [c7c45a9]
  - @anvia/core@1.0.2

## 1.0.1

### Patch Changes

- @anvia/core@1.0.1

## 1.0.0

### Major Changes

- 4564d2f: Prepare the synchronized Anvia 1.0 release train.

### Patch Changes

- 007b132: Apply LanceDB metadata filters through Core's provider-neutral matcher instead of generating SQL
  against the adapter's serialized metadata column. This fixes filtering with LanceDB 0.37, prevents
  filter keys or values from becoming SQL, and removes the unsupported `filterToLanceExpr` export.
- 927f81b: Replace model-bound vector indexes and positional embedding helpers with explicit vector clients,
  raw-vector stores, object-argument embedding helpers, retrieval composition, vector search tools,
  and agent vector contexts. Add lazy provider clients for all vector adapters, explicit resource
  lifecycle methods, replacement upserts, dense and hybrid retrieval, abort propagation, and opt-in
  retries. Normalize provider scores so larger values are consistently better, return `topK` logical
  documents even when documents have multiple chunks, and require explicit Redis metadata indexing
  for filtered search.
- b363c93: Update upstream runtime dependencies and preserve compatibility with the latest Anthropic SDKs.
- Updated dependencies [4564d2f]
- Updated dependencies [9ae0893]
- Updated dependencies [07a1e6c]
- Updated dependencies [0292ede]
- Updated dependencies [007b132]
- Updated dependencies [c0c6cb8]
- Updated dependencies [a90416c]
- Updated dependencies [1dfb4f3]
- Updated dependencies [07a1e6c]
- Updated dependencies [8dc2dfb]
- Updated dependencies [6354116]
- Updated dependencies [475ae22]
- Updated dependencies [c7f4bbc]
- Updated dependencies [45882ab]
- Updated dependencies [9cb661c]
- Updated dependencies [1f6db5c]
- Updated dependencies [5ec61e3]
- Updated dependencies [5476f98]
- Updated dependencies [45882ab]
- Updated dependencies [640dd3c]
- Updated dependencies [593c725]
- Updated dependencies [a4bf9d2]
- Updated dependencies [3d2fd23]
- Updated dependencies [927f81b]
- Updated dependencies [0292ede]
- Updated dependencies [4ab25bb]
- Updated dependencies [809d3b0]
- Updated dependencies [b363c93]
  - @anvia/core@1.0.0

## 1.0.0-rc.11

### Patch Changes

- Updated dependencies [995add8]
- Updated dependencies [9e6df68]
  - @anvia/core@1.0.0-rc.11

## 1.0.0-rc.10

### Patch Changes

- Updated dependencies [ef7ad39]
- Updated dependencies [9b9fe04]
  - @anvia/core@1.0.0-rc.10

## 1.0.0-rc.9

### Patch Changes

- Updated dependencies [c0c6cb8]
  - @anvia/core@1.0.0-rc.9

## 1.0.0-rc.8

### Patch Changes

- Updated dependencies [8dc2dfb]
  - @anvia/core@1.0.0-rc.8

## 1.0.0-rc.7

### Patch Changes

- Updated dependencies [6341fd8]
  - @anvia/core@1.0.0-rc.7

## 1.0.0-rc.6

### Patch Changes

- Updated dependencies [706b321]
  - @anvia/core@1.0.0-rc.6

## 1.0.0-rc.5

### Patch Changes

- Updated dependencies [e96d038]
- Updated dependencies [e96d038]
  - @anvia/core@1.0.0-rc.5

## 1.0.0-rc.4

### Patch Changes

- 007b132: Apply LanceDB metadata filters through Core's provider-neutral matcher instead of generating SQL
  against the adapter's serialized metadata column. This fixes filtering with LanceDB 0.37, prevents
  filter keys or values from becoming SQL, and removes the unsupported `filterToLanceExpr` export.
- Updated dependencies [007b132]
  - @anvia/core@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- Updated dependencies [475ae22]
- Updated dependencies [9cb661c]
- Updated dependencies [5ec61e3]
  - @anvia/core@1.0.0-rc.3

## 1.0.0-rc.2

### Patch Changes

- 927f81b: Replace model-bound vector indexes and positional embedding helpers with explicit vector clients,
  raw-vector stores, object-argument embedding helpers, retrieval composition, vector search tools,
  and agent vector contexts. Add lazy provider clients for all vector adapters, explicit resource
  lifecycle methods, replacement upserts, dense and hybrid retrieval, abort propagation, and opt-in
  retries. Normalize provider scores so larger values are consistently better, return `topK` logical
  documents even when documents have multiple chunks, and require explicit Redis metadata indexing
  for filtered search.
- b363c93: Update upstream runtime dependencies and preserve compatibility with the latest Anthropic SDKs.
- Updated dependencies [9ae0893]
- Updated dependencies [c7f4bbc]
- Updated dependencies [1f6db5c]
- Updated dependencies [5476f98]
- Updated dependencies [640dd3c]
- Updated dependencies [593c725]
- Updated dependencies [a4bf9d2]
- Updated dependencies [3d2fd23]
- Updated dependencies [927f81b]
- Updated dependencies [809d3b0]
- Updated dependencies [b363c93]
  - @anvia/core@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Updated dependencies
  - @anvia/core@1.0.0-rc.1

## 1.0.0-rc.0

### Major Changes

- 4564d2f: Prepare the synchronized Anvia 1.0 release train.

### Patch Changes

- Updated dependencies [4564d2f]
- Updated dependencies [4ab25bb]
  - @anvia/core@1.0.0-rc.0

## 0.2.7

### Patch Changes

- f1d078c: **SECURITY FIX: SQL Injection in filter construction**

  Fixed critical SQL injection vulnerability in `filterToLanceExpr()` function that allowed attackers to inject malicious SQL through column names and numeric values.

  **Vulnerability Details:**

  - Column names (`filter.key`) were directly interpolated into SQL expressions without validation
  - Numeric values in `gt`/`lt` filters were not validated for type safety
  - Attackers could inject SQL keywords, special characters, and malicious payloads

  **Security Improvements:**

  - Added `sanitizeColumnName()` function that validates column names using strict regex pattern
  - Rejects SQL keywords (SELECT, DROP, DELETE, etc.) in column names
  - Rejects special SQL characters (quotes, semicolons, dashes, etc.)
  - Added `sanitizeNumericValue()` to ensure only finite numbers are used
  - Supports safe nested field access with dot notation (e.g., `user.name`)
  - Comprehensive test coverage for injection attempts

  **Breaking Changes:**

  - Column names must now follow strict naming rules: start with letter/underscore, contain only alphanumeric/underscore/dots
  - Non-finite numeric values (NaN, Infinity) now throw errors instead of being silently accepted
  - SQL keywords cannot be used as column names

  **Migration:**

  - Existing valid column names (alphanumeric with underscores and dots) continue to work
  - Invalid column names will now throw clear error messages
  - No action required for applications using standard column naming conventions

## 0.2.6

### Patch Changes

- 615b767: Publish the updated upstream runtime dependencies.

## 0.2.5

### Patch Changes

- 433f642: Simplify optional vector query and result construction while preserving vector store behavior.

## 0.2.4

### Patch Changes

- 8f7ba97: Update upstream runtime dependencies for provider, vector, and observability adapters.

## 0.2.3

### Patch Changes

- 2559d04: Refresh upstream runtime dependencies and make pipeline construction schema-first.
- Updated dependencies [2559d04]
  - @anvia/core@0.7.1

## 0.2.2

### Patch Changes

- 94362c9: Move @anvia/core to peer dependencies for packages that expose or consume core types, preventing duplicate private-type incompatibilities in consumer apps.

## 0.2.1

### Patch Changes

- Updated dependencies [ef5e727]
  - @anvia/core@0.7.0

## 0.2.0

### Minor Changes

- 473af86: Add Weaviate, Redis, and LanceDB vector store adapters.

  - `@anvia/weaviate` -- Weaviate v3 client adapter with `collections` API and `nearVector` queries.
  - `@anvia/redis` -- Redis vector store using RediSearch `FT.CREATE`/`FT.SEARCH` with HNSW indexing.
  - `@anvia/lancedb` -- Embedded LanceDB adapter with columnar storage and SQL-like filters.
