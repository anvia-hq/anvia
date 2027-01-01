import { resolveEmbeddingDimensions } from "@anvia/core/embeddings";
import {
  createKnowledgeGraph,
  type CreateKnowledgeGraphOptions,
  type KnowledgeGraphHandle,
  mergeGraphSearchInput,
} from "@anvia/graph";
import type { Neo4jClient } from "./client.js";
import type { ManagedNeo4jKnowledgeGraph } from "./graph.js";
import type { Neo4jGraphSchema } from "./types.js";

export type Neo4jSearchIndexOptions<Schema extends Neo4jGraphSchema> = Omit<
  CreateKnowledgeGraphOptions<Schema, ManagedNeo4jKnowledgeGraph<Schema>>,
  "graph" | "vectorStore" | "autoEnsure"
> &
  Readonly<{
    /** The graph name. Labels and index names are derived from it. */
    name: string;
    /** The entities and relationships to find in your documents. */
    schema: Schema;
    /**
     * Keyword search alongside vector search. On by default. Pass `false` to find documents by
     * meaning only. Connections are followed either way.
     */
    keywords?: boolean | undefined;
    /** The vector size. Needed only when the embedding model does not report its own. */
    dimensions?: number | undefined;
    /** Vector similarity metric. Defaults to `"cosine"`. */
    metric?: "cosine" | "euclidean" | undefined;
  }>;

export type Neo4jSearchIndex<Schema extends Neo4jGraphSchema> = KnowledgeGraphHandle<
  Schema,
  ManagedNeo4jKnowledgeGraph<Schema>
>;

export function createNeo4jSearchIndex<Schema extends Neo4jGraphSchema>(
  client: Pick<Neo4jClient, "managedKnowledgeGraph">,
  options: Neo4jSearchIndexOptions<Schema>,
): Neo4jSearchIndex<Schema> {
  const { name, schema, keywords = true, dimensions, metric, search, ...graphOptions } = options;
  return createKnowledgeGraph<Schema, ManagedNeo4jKnowledgeGraph<Schema>>({
    ...graphOptions,
    autoEnsure: true,
    search: mergeGraphSearchInput(
      keywords ? { type: "hybrid" } : { type: "vector", seeds: ["chunks"] },
      search,
    ),
    graph: client.managedKnowledgeGraph({
      name,
      schema,
      dimensions: resolveEmbeddingDimensions(options.embeddingModel, dimensions),
      similarity: metric,
      fulltext: keywords,
      nodeTypeConstraints: false,
    }),
  });
}
