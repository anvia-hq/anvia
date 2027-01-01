# @anvia/graph

Provider-neutral schema, extraction, retrieval-context, and tool primitives for knowledge graphs.

```ts
import { defineGraphSchema, extractGraphFacts } from "@anvia/graph";
import { z } from "zod";

const schema = defineGraphSchema({
  nodes: {
    Product: {
      description: "A product or service.",
      identity: ["id"],
      properties: z.strictObject({ id: z.string(), name: z.string() }),
    },
  },
  relationships: {},
});

const facts = await extractGraphFacts({ model, schema, chunks });
```

Database provisioning, persistence, and query execution belong to graph adapter packages such as
`@anvia/neo4j` and `@anvia/memgraph`.

## Ingestion

Managed graphs accept the same raw text document shape as vector ingestion:

```ts
import { ingestGraphText } from "@anvia/graph";

const ingestion = await ingestGraphText({
  graph,
  document: {
    id: "incident-42",
    text,
    metadata: { tenant: "acme" },
  },
  extractionModel,
  embeddingModel,
  chunking: {
    strategy: "recursive",
    maxSize: 1_000,
    overlap: 100,
    separators: ["\n\n", "\n", " "],
  },
  conflict: "error",
  orphanEntities: "delete",
  factConflicts: {
    entity: {
      properties: {
        summary: "prefer-longest",
        aliases: "union",
        confidence: "max",
      },
    },
  },
});
```

Extraction conflicts and stored-graph write conflicts are separate policies. `factConflicts`
resolves disagreements between chunks before persistence; `conflict` controls collisions with facts
already stored by the graph adapter. Extraction rejects disagreements by default. Built-in
property strategies include `prefer-first`, `prefer-last`, `prefer-defined`, `prefer-longest`,
`union`, `max`, and `min`; a custom resolver receives structured candidate and source chunk data.
Conflict errors and resolved warnings include the fact type, stable key, parsed identity, property,
candidate values, and source chunk IDs. Resolved disagreements are returned in `warnings`.

Use `ingestGraphDocuments()` for a batch. Both functions extract facts, embed chunks and entities,
and atomically replace each source document in the managed graph. Existing graph registrations are
read-only and are rejected as ingestion targets by TypeScript.

The result also exposes `vectorDocuments`, grouped by source document ID, so a vector store can
reuse the chunk embeddings without another model call:

```ts
await vectorStore.upsert({ documents: [...ingestion.vectorDocuments] });
```

Every ingestion result includes a `receipt` with document, entity, relationship, and vector IDs,
the graph write counts, warnings, an optional caller-supplied `revision`, and vector-stage status.
Use `ingestGraphTextToStores()` or `ingestGraphDocumentsToStores()` to write the graph followed by
the vector store. If the second stage fails, `GraphIngestionStageError` exposes a receipt with a
completed graph stage and failed vector stage for queue reconciliation.

The graph and vector writes are separate transactions. Applications that require cross-store
reconciliation should persist their own ingestion status and retry the incomplete write. Advanced
callers can use `prepareGraphDocuments()` to run chunking, extraction, and embedding without writing,
then pass its graph fields to `graph.replaceDocuments()` and its `vectorDocuments` to a vector store.

Entity embedding text is the entity type plus its properties, which can outgrow a model's input
limit for a property-heavy entity. Set `maxEntityTextLength` to truncate it, for the default text
and for a custom `entityText` function alike. Chunk text is unaffected.

## Search tool

Create the same Agent tool for any graph adapter implementing `GraphContextRetriever`:

```ts
import { createGraphSearchTool } from "@anvia/graph";

const searchGraph = createGraphSearchTool({
  name: "search_graph",
  description: "Search connected entities and supporting evidence.",
  graph,
  model: embeddingModel,
  search: {
    type: "vector",
    seeds: ["entities"],
    topK: 8,
  },
  traversal: {
    relationships: ["AFFECTS"],
    direction: "both",
    maxDepth: 2,
    maxNodes: 40,
    maxRelationships: 80,
  },
  evidence: { type: "chunks", maxChunks: 12 },
});
```

The graph registration controls which evidence modes are valid. Managed graphs can hydrate stored
chunks, while existing graph registrations use `{ type: "none" }`.

## One handle for ingestion and search

`createKnowledgeGraph({ graph, embeddingModel, extractionModel })` binds a graph to its models and
defaults. It returns `ensure()`, `ingest()`, `delete()`, `retrieve()`, `asTool()`, `asContext()`, and
`explore()`. Pass `autoEnsure: true` to set up the database before the first `ingest()`.

Search settings are applied on top of the defaults, so `retrieve(query, { search: { topK: 3 } })`
keeps a default of hybrid search. Naming a `type` replaces the defaults, and so does `minScore`, which
only vector search supports.

`client.searchIndex()` creates the graph and this handle in one call on both
[Neo4j](./graph-neo4j.md#quick-start) and [Memgraph](./graph-memgraph.md#quick-start).

## Exploration

Adapters implementing `GraphExplorer` expose a portable, bounded view for visualization:

```ts
const overview = await graph.explore({
  mode: "overview",
  nodeTypes: ["Product"],
  includeProvenance: true,
  maxNodes: 100,
  maxRelationships: 200,
});

const neighborhood = await graph.explore({
  mode: "expand",
  nodeIds: [overview.nodes[0]!.id],
  direction: "both",
  maxDepth: 1,
});
```

Explorer IDs are opaque and provider-specific. They are intended for follow-up expansion within the
same graph, not persistence or cross-provider migration. Adapters cap overview and expansion requests,
return truncation metadata, and omit reserved Anvia properties such as stored embeddings.

When `includeProvenance` is true, supported adapters attach source `documentIds` and `chunkIds` to
nodes and relationships.

## Incremental graph ingestion

Graph handles share [incremental ingestion](./core.md#incremental-ingestion), including
`sync`, `ingestBatches`, dry runs, structured documents and optional single-writer snapshots.
Use `embeddingText` and `extractionText` on the handle to contextualize individual passages.
Extraction reuse depends on the effective text, model, instructions and schema. Reused raw facts
are normalized again with the current chunk IDs before replacing the affected documents.
When a member of an input batch changes, the graph handle reconciles the complete batch, including unchanged members, so conflict policies see all submitted facts. Batch boundaries matter when using `ingestBatches`.
Entity embeddings are reused when the rendered input stays the same. Use
`retrieve(query, { neighbors: 1 })` to expand returned evidence from the local manifest.

If a configured dense vector mirror fails after graph replacement, retry the same input on
the same handle to resume the pending vector write. The pending result lives in memory.
After restarting, re-ingest the input to reconcile both destinations. Mirrored deletion
requires a vector writer with `delete()`. Use a consistent mirror for the lifetime of the index.
