# @anvia/memgraph

Schema-first GraphRAG and graph retrieval for Memgraph 3.6 and newer.

## Installation

```sh
pnpm add @anvia/graph @anvia/memgraph @anvia/core zod
```

## Quick start

`searchIndex()` finds documents by meaning and keywords, then follows the connections between the
things they mention:

```ts
import { defineGraphSchema } from "@anvia/graph";
import { MemgraphClient } from "@anvia/memgraph";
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
| `metric`         | `"cosine"`                 | `"cosine"`, `"euclidean"`, or `"inner-product"`.                                     |
| `search`         | 8 results                  | Search settings such as `{ topK: 5 }`. A `type` or `minScore` replaces the defaults. |
| `traversal`      | all relationships, depth 2 | Which connections to follow, and how far.                                            |

It also accepts the ingestion options of `createKnowledgeGraph()`.

- **Setup:** the first `ingest()` creates the constraints and indexes. To do that at deploy time
  instead, call `search.ensure()`. Several workers can start at once.
- **Turning keywords on later:** open the index without `keywords: false` and call `ensure()`. Memgraph
  indexes the documents already stored.
- **Removing documents:** `search.delete("checkout")` removes a document and the facts only it
  supports.
- **Several graphs in one database** can use the same node types, as long as the others are search
  indexes too or were created with `nodeTypeConstraints: false`.

Use `managedKnowledgeGraph()` when you need to choose label and index names yourself.

## Managed knowledge graph

```ts
import { createGraphSearchTool, defineGraphSchema, ingestGraphText } from "@anvia/graph";
import { MemgraphClient } from "@anvia/memgraph";
import { z } from "zod";

const schema = defineGraphSchema({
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

await using client = new MemgraphClient({
  uri: process.env.MEMGRAPH_URI ?? "bolt://localhost:7687",
  auth: process.env.MEMGRAPH_USERNAME
    ? {
        username: process.env.MEMGRAPH_USERNAME,
        password: process.env.MEMGRAPH_PASSWORD!,
      }
    : undefined,
});

const graph = client.managedKnowledgeGraph({
  name: "support",
  schema,
  resources: {
    labels: {
      document: "SupportDocument",
      chunk: "SupportChunk",
      entity: "SupportEntity",
    },
    indexes: {
      chunks: {
        vector: {
          name: "support_chunks_vector",
          dimensions: 1536,
          similarity: "cosine",
          capacity: 100_000,
          scalarKind: "f16",
        },
        text: { name: "support_chunks_text" },
      },
      entities: {
        vector: {
          name: "support_entities_vector",
          dimensions: 1536,
          similarity: "cosine",
          capacity: 100_000,
        },
        text: {
          name: "support_entities_text",
          properties: ["id", "name", "title"],
        },
      },
    },
  },
});

await graph.ensure();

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
```

Managed graphs use Memgraph-native vector search, Tantivy text search, and bounded BFS traversal.
Vector index `capacity` defaults to `100_000`, `resizeCoefficient` to `2`, and `scalarKind` to
`"f32"` when omitted.

Memgraph vector indexes use `READ_UNCOMMITTED` visibility and text searches use their own index
snapshot. Anvia keeps provisioning queries in auto-commit sessions and document replacement or
deletion in explicit atomic transactions. Conflicts between workers are retried.

Questions are searched as plain words. Tantivy query syntax such as `NOT`, `field:value`, and wildcards
is not interpreted.

## Existing graph

Register application-owned resources without allowing Anvia to provision or mutate them:

```ts
const graph = client.knowledgeGraph({
  schema,
  seeds: {
    incidents: {
      nodeTypes: ["Incident"],
      vectorIndex: {
        name: "incident_vectors",
        property: "embedding",
        dimensions: 1536,
        similarity: "cosine",
      },
      textIndex: {
        name: "incident_text",
        properties: ["title"],
      },
    },
  },
});

await graph.validate();
```

## Graph explorer

Managed and existing graph registrations implement the shared bounded explorer contract:

```ts
const overview = await graph.explore({ mode: "overview", maxNodes: 100 });
const neighborhood = await graph.explore({
  mode: "expand",
  nodeIds: [overview.nodes[0]!.id],
  maxDepth: 1,
});
```

The explorer returns Memgraph internal IDs as opaque strings, limits every query, and omits
embeddings and other `__anvia_*` properties. Use stable graph identity properties for application
logic; use the opaque IDs only to expand the current view.

Existing registrations support `evidence: { type: "none" }`. Chunk evidence is available only for
managed graphs.

## Provider switching and data ownership

Schemas, extracted facts, retrieval options, context results, and graph-bound search tools are
shared with `@anvia/neo4j`. Switching providers also requires adapting resource definitions: Neo4j uses `fulltext` and
`fulltextIndex`, while Memgraph uses `text` and `textIndex`. Neo4j tenant handles are not available
on `MemgraphClient`.

Anvia manages only resources created through `managedKnowledgeGraph()`. Moving existing graph data
between Neo4j and Memgraph remains application-owned. Re-ingest source documents for the cleanest
provider switch, or migrate data separately and register it with `knowledgeGraph()`.

Use `client.nativeDriver()` for application-owned Cypher. A supplied driver remains caller-owned;
a driver created from `uri` is closed with the client. Both clients support `await using`.
