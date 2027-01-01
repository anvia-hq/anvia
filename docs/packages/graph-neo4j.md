# @anvia/neo4j

Schema-first local GraphRAG for Neo4j 2026.01 and newer.

Provider-neutral schemas from `@anvia/graph` are accepted alongside the compatibility
`defineNeo4jGraphSchema()` API. Registered graphs expose `graph.retrieve()`, and the shared
`createGraphSearchTool()` factory gives Neo4j and Memgraph the same Agent tool API.

## Installation

```sh
pnpm add @anvia/graph @anvia/neo4j @anvia/core zod
```

## Quick start

`searchIndex()` finds documents by meaning and keywords, then follows the connections between the
things they mention:

```ts
import { defineGraphSchema } from "@anvia/graph";
import { Neo4jClient } from "@anvia/neo4j";
import { z } from "zod";

const schema = defineGraphSchema({
  nodes: {
    Service: {
      description: "A software service.",
      identity: ["id"],
      properties: z.object({ id: z.string() }),
    },
    Team: {
      description: "A team of people.",
      identity: ["id"],
      properties: z.object({ id: z.string() }),
    },
  },
  relationships: {
    DEPENDS_ON: { description: "A service needs another.", from: "Service", to: "Service" },
    OWNS: { description: "A team runs a service.", from: "Team", to: "Service" },
  },
});

const search = client.searchIndex({ name: "docs", embeddingModel, extractionModel, schema });

await search.ingest([
  { id: "checkout", text: "Checkout depends on the ledger service." },
  { id: "ledger", text: "The ledger service is owned by the Falcon team." },
]);

const context = await search.retrieve("Who do I contact about checkout?");
const agent = new Agent({ id: "support", model, tools: [search.asTool({ name: "search" })] });
```

The schema says what to look for, and `extractionModel` reads it out of your documents. An app that
only searches can leave `extractionModel` out.

| Option           | Default                    | Description                                                                          |
| ---------------- | -------------------------- | ------------------------------------------------------------------------------------ |
| `name`           | required                   | Graph name. Labels and index names are derived from it.                              |
| `schema`         | required                   | The entities and relationships to find.                                              |
| `embeddingModel` | required                   | Embeds documents, entities, and questions.                                           |
| `keywords`       | `true`                     | Pass `false` to find documents by meaning only. Connections are followed either way. |
| `dimensions`     | reported by the model      | Needed only when the model does not report its vector size.                          |
| `metric`         | `"cosine"`                 | `"cosine"` or `"euclidean"`.                                                         |
| `search`         | 8 results                  | Search settings such as `{ topK: 5 }`. A `type` or `minScore` replaces the defaults. |
| `traversal`      | all relationships, depth 2 | Which connections to follow, and how far.                                            |

It also accepts the ingestion options of `createKnowledgeGraph()`.

- **Setup:** the first `ingest()` creates the constraints and indexes. To do that at deploy time
  instead, call `search.ensure()`. Several workers can start at once.
- **Turning keywords on later:** open the index without `keywords: false` and call `ensure()`. Neo4j
  indexes the documents already stored.
- **Removing documents:** `search.delete("checkout")` removes a document and the facts only it
  supports.
- **Tenants:** `client.tenant(userId).searchIndex(...)` keeps each customer's documents apart.
- **Several graphs in one database** can use the same node types, as long as the others are search
  indexes too or were created with `nodeTypeConstraints: false`.

Use `managedKnowledgeGraph()` when you need to choose label and index names yourself.

## Managed knowledge graph

```ts
import { Agent } from "@anvia/core/agent";
import { createGraphSearchTool, ingestGraphText } from "@anvia/graph";
import { Neo4jClient, defineNeo4jGraphSchema } from "@anvia/neo4j";
import { z } from "zod";

const schema = defineNeo4jGraphSchema({
  nodes: {
    Product: {
      description: "A product or service.",
      identity: ["id"],
      properties: z.strictObject({ id: z.string(), name: z.string() }),
    },
    Incident: {
      description: "An operational incident.",
      identity: ["id"],
      properties: z.strictObject({ id: z.string(), title: z.string() }),
    },
  },
  relationships: {
    AFFECTS: {
      description: "An incident affects a product.",
      from: "Incident",
      to: "Product",
      properties: z.strictObject({ severity: z.enum(["low", "high"]) }),
    },
  },
});

await using client = new Neo4jClient({
  uri: process.env.NEO4J_URI!,
  auth: {
    username: process.env.NEO4J_USERNAME!,
    password: process.env.NEO4J_PASSWORD!,
  },
});
const graph = client.managedKnowledgeGraph({
  name: "support",
  schema,
  resources: {
    labels: { document: "SupportDocument", chunk: "SupportChunk", entity: "SupportEntity" },
    indexes: {
      chunks: {
        vector: { name: "support_chunks_vector", dimensions: 1536, similarity: "cosine" },
        fulltext: { name: "support_chunks_text" },
      },
      entities: {
        vector: { name: "support_entities_vector", dimensions: 1536, similarity: "cosine" },
        fulltext: { name: "support_entities_text", properties: ["id", "name", "title"] },
      },
    },
  },
});

await graph.ensure({ indexTimeoutMs: 60_000 });

const ingestion = await ingestGraphText({
  graph,
  document: { id: "incident-42", text },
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
});
console.log(ingestion.write);

const searchGraph = createGraphSearchTool({
  name: "search_support_graph",
  description: "Search connected support incidents and products.",
  graph,
  model: embeddingModel,
  search: {
    type: "hybrid",
    seeds: ["chunks", "entities"],
    topK: 8,
    candidatesPerSeed: 20,
    rrfK: 60,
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

const agent = new Agent({ id: "support", model: chatModel, tools: [searchGraph] });
```

Call `ensure()` once during application startup or deployment initialization, then reuse the graph
handle in jobs. It is idempotent, but calling it for every ingestion job adds version, schema, and
index checks to the hot path. Call `validate()` for readiness checks that must never provision.

## Tenant namespaces

Reuse the same labels, indexes, and Qdrant collection across tenants without constructing resource
names from user input:

```ts
const tenant = client.tenant(userId);
const graph = tenant.managedKnowledgeGraph({ name: "support", schema, resources });

const qdrantTenant = qdrant.tenant(userId);
const vectors = qdrantTenant.vectorStore({
  collectionName: "support_documents",
  dimensions: 1536,
});
```

Both adapters hash the tenant ID using the same deterministic namespace. Neo4j includes that
namespace in managed uniqueness constraints, indexed vector filtering, writes, retrieval,
traversal, evidence, deletion, and exploration. Do not mix namespaced and non-namespaced handles
with the same Neo4j resource definitions; `validate()` reports the incompatible constraint or
index so it can be migrated explicitly.

Tenant handles scope Anvia's managed lifecycle, retrieval, and exploration APIs; they are not a
database authorization boundary. `graph.query()` and `client.nativeDriver()` intentionally expose
raw Cypher access. Use separate Neo4j credentials or databases when untrusted callers require a
hard security boundary.

The application owns file discovery, reading, model loading, retry policy, and Agent lifecycle.
`ingestGraphText()` and `ingestGraphDocuments()` provide the convenient end-to-end path. Advanced
callers can compose `prepareGraphDocuments()`, `extractGraphFacts()`, `embedDocuments()`, and
`replaceDocuments()` directly when they need custom orchestration.

Graph property schemas must use `z.strictObject()` and must not coerce, default, transform,
preprocess, catch, trim, or otherwise overwrite values. This keeps extraction, comparison, and
stored Neo4j properties exact.

Re-ingestion is document-scoped. `replaceDocuments()` removes the old chunks and their provenance
before inserting the new representation. Facts supported by other documents remain. Use
`deleteDocuments({ documentIds, orphanEntities })` for explicit removal.

Both write operations return exact logical before-and-after counts for documents, chunks, entities,
relationships, and mentions. A resource is `created`, `updated`, `deleted`, or `unchanged` by its
stable public identity; the result is produced inside the same transaction as the mutation.

Retrieval always requires an explicit evidence mode. `{ type: "none" }` performs no evidence read.
Managed graphs can use `{ type: "chunks", maxChunks }` to hydrate exact source chunks in ranked
provenance order. Seeds, nodes, and relationships refer to those records through `sourceChunkIds`.

## Existing graph

```ts
const graph = client.knowledgeGraph({
  schema,
  seeds: {
    incidents: {
      nodeTypes: ["Incident"],
      vectorIndex: {
        name: "existing_incident_vectors",
        property: "embedding",
        dimensions: 1536,
        similarity: "cosine",
      },
      fulltextIndex: {
        name: "existing_incident_text",
        properties: ["title"],
      },
    },
    products: {
      nodeTypes: ["Product"],
      vectorIndex: {
        name: "existing_product_vectors",
        property: "embedding",
        dimensions: 1536,
        similarity: "cosine",
      },
      fulltextIndex: {
        name: "existing_product_text",
        properties: ["name"],
      },
    },
  },
});

await graph.validate();
```

## Graph explorer

Managed and existing graph registrations implement the shared `GraphExplorer` contract:

```ts
const overview = await graph.explore({ mode: "overview", maxNodes: 100 });
const neighborhood = await graph.explore({
  mode: "expand",
  nodeIds: [overview.nodes[0]!.id],
  maxDepth: 1,
});
```

Pass `includeProvenance: true` to expose supported source document and chunk IDs on explorer nodes
and relationships. This can drive article-to-entity UI links without a separate identity mapping
table; Neo4j element IDs remain opaque expansion cursors.

## Production ingestion workflow

For a queue worker (including BullMQ), use stable document IDs, attach a monotonic revision, and
call `ingestGraphTextToStores({ graph, vectorStore, ... })`. Persist its receipt as the job result.
Retry extraction/provider failures as a whole. If `GraphIngestionStageError.stage === "vector"`,
the graph transaction already committed; re-run the idempotent job with `conflict: "overwrite"`.
Refresh by replacing the same document ID;
delete from both stores and record each completed stage. Pass the queue cancellation signal through
`abortSignal`, create tenant-scoped handles before processing user-owned jobs, and request explorer
provenance for source attribution.

The explorer returns Neo4j element IDs as opaque strings, limits every query, and omits embeddings
and other `__anvia_*` properties. Use stable graph identity properties for application logic; use the
opaque IDs only to expand the current view.

Existing registrations are read-only and expose no provisioning or write methods. Use
`client.nativeDriver()` for application-owned Cypher.

Existing graph registrations do not own Anvia document and chunk resources, so their retrieval and
tool registrations accept only `evidence: { type: "none" }`.

Each existing seed describes exactly one indexed node type and the complete expected vector and
full-text index definitions. Register additional node types as separate seeds and fuse them with
hybrid retrieval.

Package operations use explicit transactions and do not invoke Neo4j's managed retry APIs. Abort
signals roll back the active transaction. Applications decide whether and how to retry an entire
operation.

`Neo4jClient` supports `await using` and closes a driver that it creates from `uri` and `auth`.
When a caller supplies `driver`, that driver remains caller-owned; closing or disposing the client
only closes the Anvia client handle.

The public property boundary is intentionally JSON-safe. Unsafe Neo4j integers, temporal and
spatial objects, nodes, relationships, paths, maps, and heterogeneous property arrays are rejected
instead of being coerced.
