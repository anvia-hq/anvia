# @anvia/neo4j

## 1.3.0

### Minor Changes

- afebec1: Add `searchIndex()` to the Neo4j client and its tenant handles. `neo4j.searchIndex({ name, embeddingModel, extractionModel, schema })` finds documents by meaning and keywords and follows the connections between them. The first `ingest()` sets up the database.

  `createKnowledgeGraph()` handles now have `ensure()` and `delete()`, and accept `autoEnsure: true`. Passing `search: { topK }` to `retrieve()`, `asTool()`, or `asContext()` now keeps the handle's default search type instead of switching to vector search.

  Neo4j fixes:

  - Tenant graphs can create their vector indexes on databases that default to Cypher 5, where setup used to fail.
  - Questions containing uppercase `AND`, `OR`, or `NOT` no longer fail or exclude results in hybrid search.
  - Setup and writes are retried when several workers conflict, instead of failing with a deadlock.
  - `nodeTypeConstraints: false` lets several managed graphs in one database share node types.
  - Searching before setup, and opening a graph with the wrong vector size, now explain the problem.

### Patch Changes

- Updated dependencies [afebec1]
- Updated dependencies [afebec1]
- Updated dependencies [afebec1]
  - @anvia/graph@1.4.0

## 1.2.2

### Patch Changes

- Updated dependencies [3d9644f]
  - @anvia/graph@1.3.1

## 1.2.1

### Patch Changes

- ecfff5d: Fix runtime and gateway compatibility across `@anvia/core`, `@anvia/durable`, `@anvia/neo4j`, and `@anvia/jev`:

  - Add `"default"` export conditions to `@anvia/core`, `@anvia/durable`, `@anvia/neo4j`, and `@anvia/jev` so `require(esm)` and CJS loaders such as `drizzle-kit` can resolve package entrypoints.
  - Cast `$3` via `$3::text::jsonb` in `SqlDurableStore.claim()` so strict Postgres drivers (such as `bun-sql` with Drizzle) handle `agentIds` filters consistently with other `jsonb` queries.
  - Accept Neo4j 2026's `NODE_PROPERTY_UNIQUENESS` constraint type alongside `UNIQUENESS` during managed graph constraint validation in `@anvia/neo4j`.
  - Add `decisionEndpoint`, `compression`, and `fetch` options to `JevClientOptions` in `@anvia/jev` for custom gateways such as OpenRouter.
  - @anvia/graph@1.3.0

## 1.2.0

### Minor Changes

- ae40e82: Improve developer experience across RAG, vector stores, embeddings, and knowledge graph packages with progressive defaults while retaining full low-level control:

  - **Core RAG (`@anvia/core`)**: default recursive chunking (`strategy`, `maxSize`, `separators`), zero-boilerplate `embedDocuments` overloads for strings and `{ text }` documents, plain-object metadata filter shorthand (`{ key: value }` / `{ key: { gt, in, ... } }`), default `topK = 5`, reranking hook (`rerank` + `candidateTopK`), hybrid and chunk-granularity support in `ingestVectorDocuments`, `VectorStore.delete()` + `matchedText`, `ContextSource` for custom dynamic agent context, clean `TextDocument` formatting in `VectorContext`, and the high-level `createVectorIndex()` facade.
  - **Local embeddings (`@anvia/transformers`)**: default `loadTransformersEmbeddingModel()` to `DEFAULT_TRANSFORMERS_EMBEDDING_MODEL`.
  - **Vector adapters (`@anvia/pgvector`, `@anvia/qdrant`, `@anvia/pinecone`, `@anvia/chroma`, `@anvia/lancedb`, `@anvia/milvus`, `@anvia/redis`, `@anvia/weaviate`)**: add `delete({ documentIds })` and `[Symbol.asyncDispose]()` across all adapters.
  - **Knowledge graphs (`@anvia/graph`, `@anvia/neo4j`, `@anvia/memgraph`)**: compile-time validation for node `identity` and relationship `from`/`to`, auto-strictening of plain `z.object()` schemas, optional `relationships` and relationship `properties`, `onInvalidFact: "warn"` and `onProgress` callbacks, default ingestion conflict/orphan policies, bounded default retrieval options (supporting empty `relationships: []`), `formatGraphContext()`, `createGraphContext()`, `createKnowledgeGraph()`, derived managed graph resource defaults + default `ensure()` timeout in Neo4j/Memgraph, `"dotProduct"` similarity parity in Memgraph, unified `defineGraphSchema`/`extractGraphFacts` exports in Neo4j, and fix Memgraph retrieval when `model.dimensions` is omitted.

### Patch Changes

- Updated dependencies [ae40e82]
  - @anvia/graph@1.3.0

## 1.1.9

### Patch Changes

- 59b308b: Update runtime dependencies to their latest compatible minor and patch releases.

## 1.1.8

### Patch Changes

- Updated dependencies [b5c7820]
  - @anvia/graph@1.2.0

## 1.1.7

### Patch Changes

- cae22f9: Update runtime dependencies to their latest compatible minor and patch releases.

## 1.1.6

### Patch Changes

- 46e6f4f: Update upstream runtime dependencies to their latest releases, including `@anthropic-ai/sdk` and `@anthropic-ai/vertex-sdk` 1.x, `@mistralai/mistralai` 3.x and `@langfuse/otel` and `@langfuse/tracing` 6.x. The `zod` peer range is now `^4.6.7`. `@anvia/jev` adapts to `@typesafe-ai/sdk` 0.7, which no longer accepts a `null` state.
- Updated dependencies [46e6f4f]
  - @anvia/graph@1.1.6

## 1.1.5

### Patch Changes

- a32e40c: Refresh package READMEs with concise product overviews, current quickstarts, and links to detailed guides. Publish the updated documentation on npm.
- Updated dependencies [a32e40c]
  - @anvia/graph@1.1.5

## 1.1.4

### Patch Changes

- 8a873c8: Update upstream runtime dependencies and align SDK, React, and schema dependencies across the workspace. Update the browser image and host Playwright pins together to 1.63.0. Schema peers now require Zod ^4.6.5 and, for core's optional Valibot adapter, @valibot/to-json-schema ^1.8.0.
- Updated dependencies [8a873c8]
  - @anvia/graph@1.1.4

## 1.1.3

### Patch Changes

- 0d9bce0: Declare compatible workspace peer ranges so additive internal dependency releases do not force major releases of dependents.
- Updated dependencies [0d9bce0]
  - @anvia/graph@1.1.3

## 1.1.2

### Patch Changes

- f998fd6: Move `zod` from `dependencies` to `peerDependencies` (`^4.4.0`). These packages expose zod types in their public API, so declaring zod as a regular dependency forced consumers to install a second, incompatible copy whenever their own zod version differed. Typechecks against such projects failed with `TS2769` (`ZodSchema`/`def.checks` incompatibility between the two copies) and type instantiation could become slow enough to crash `tsc` on large codebases. With zod as a peer dependency, consumers compile and run against a single shared copy. Local development and tests now resolve zod through `devDependencies` (`^4.5.4`); zod 4.4.x is verified to satisfy the floor.
- Updated dependencies [f998fd6]
  - @anvia/core@1.1.2
  - @anvia/graph@1.1.2

## 1.1.1

### Patch Changes

- f48bb95: Bump upstream runtime dependencies to their latest versions and align zod to 4.5.4 across all packages and workspaces.
- Updated dependencies [f48bb95]
  - @anvia/core@1.1.1
  - @anvia/graph@1.1.1

## 1.0.12

### Patch Changes

- Updated dependencies [2277090]
  - @anvia/core@1.0.10
  - @anvia/graph@1.0.12

## 1.0.11

### Patch Changes

- Updated dependencies [68953da]
  - @anvia/core@1.0.9
  - @anvia/graph@1.0.11

## 1.0.10

### Patch Changes

- 0891239: Add configurable property-level graph extraction conflict resolution with structured warnings and
  errors, durable ingestion receipts with optional graph-plus-vector orchestration, explorer source
  provenance, and shared-resource tenant namespaces for managed Neo4j graphs and Qdrant stores.
- Updated dependencies [0891239]
  - @anvia/graph@1.0.10

## 1.0.9

### Patch Changes

- Updated dependencies [18344a2]
  - @anvia/core@1.0.8
  - @anvia/graph@1.0.9

## 1.0.8

### Patch Changes

- Updated dependencies [9e5e068]
  - @anvia/core@1.0.7
  - @anvia/graph@1.0.8

## 1.0.7

### Patch Changes

- Updated dependencies [32cffc0]
  - @anvia/core@1.0.6
  - @anvia/graph@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [c7fb0f8]
  - @anvia/core@1.0.5
  - @anvia/graph@1.0.6

## 1.0.5

### Patch Changes

- Updated dependencies [7973ddc]
  - @anvia/core@1.0.4
  - @anvia/graph@1.0.5

## 1.0.4

### Patch Changes

- Updated dependencies [3113e9a]
  - @anvia/core@1.0.3
  - @anvia/graph@1.0.4

## 1.0.3

### Patch Changes

- 5ca833e: Add provider-neutral knowledge graph primitives, a schema-first Memgraph GraphRAG adapter, and
  graph-bound retrieval for portable Neo4j and Memgraph applications. Standardize Agent integration
  on the shared `createGraphSearchTool()` factory with evidence-aware typing. Add bounded graph
  exploration to both adapters and a searchable, expandable graph explorer in Studio.
- Updated dependencies [5ca833e]
  - @anvia/graph@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [c7c45a9]
  - @anvia/core@1.0.2

## 1.0.1

### Patch Changes

- f29f2f6: Refresh upstream SDK and runtime dependencies to their latest supported releases.
  - @anvia/core@1.0.1

## 1.0.0

### Patch Changes

- b955d89: Add schema-first Neo4j GraphRAG with explicit graph extraction, chunk and entity embeddings,
  document-scoped replacement and deletion, vector and hybrid retrieval, bounded traversal, and an
  Agent graph-search tool. Managed retrieval can explicitly hydrate provenance-linked source chunks,
  and document writes return exact logical before-and-after change counts. Registrations enforce
  exact property schemas and provenance, retrieval validates vector dimensions and traversal modes,
  and the ownership-aware client supports async disposal.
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

- Updated dependencies [007b132]
  - @anvia/core@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- b955d89: Add schema-first Neo4j GraphRAG with explicit graph extraction, chunk and entity embeddings,
  document-scoped replacement and deletion, vector and hybrid retrieval, bounded traversal, and an
  Agent graph-search tool. Managed retrieval can explicitly hydrate provenance-linked source chunks,
  and document writes return exact logical before-and-after change counts. Registrations enforce
  exact property schemas and provenance, retrieval validates vector dimensions and traversal modes,
  and the ownership-aware client supports async disposal.
- Updated dependencies [475ae22]
- Updated dependencies [9cb661c]
- Updated dependencies [5ec61e3]
  - @anvia/core@1.0.0-rc.3
