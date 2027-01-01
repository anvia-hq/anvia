import { resolveEmbeddingDimensions } from "@anvia/core/embeddings";
import {
  createKnowledgeGraph,
  type CreateKnowledgeGraphOptions,
  type GraphSchemaLike,
  type KnowledgeGraphHandle,
  mergeGraphSearchInput,
} from "@anvia/graph";
import type { MemgraphClient } from "./client.js";
import type { ManagedMemgraphKnowledgeGraph } from "./graph.js";
import type { MemgraphVectorSimilarity } from "./types.js";

export type MemgraphSearchIndexOptions<Schema extends GraphSchemaLike> = Omit<
  CreateKnowledgeGraphOptions<Schema, ManagedMemgraphKnowledgeGraph<Schema>>,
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
    metric?: MemgraphVectorSimilarity | undefined;
  }>;

export type MemgraphSearchIndex<Schema extends GraphSchemaLike> = KnowledgeGraphHandle<
  Schema,
  ManagedMemgraphKnowledgeGraph<Schema>
>;

export function createMemgraphSearchIndex<Schema extends GraphSchemaLike>(
  client: Pick<MemgraphClient, "managedKnowledgeGraph">,
  options: MemgraphSearchIndexOptions<Schema>,
): MemgraphSearchIndex<Schema> {
  const { name, schema, keywords = true, dimensions, metric, search, ...graphOptions } = options;
  return createKnowledgeGraph<Schema, ManagedMemgraphKnowledgeGraph<Schema>>({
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
      text: keywords,
      nodeTypeConstraints: false,
    }),
  });
}
