import type { TextDocument } from "@anvia/core/documents";
import {
  type Bm25ModelOptions,
  createBm25Model,
  type EmbeddingModel,
  resolveEmbeddingDimensions,
  type VectorMetadata,
} from "@anvia/core/embeddings";
import {
  type CreateDenseVectorIndexOptions,
  createVectorIndex,
  type VectorFusion,
  type VectorIndex,
  type VectorMetric,
} from "@anvia/core/vector-store";
import type { QdrantVectorClient } from "./client.js";

export type QdrantSearchIndexOptions<Metadata extends VectorMetadata = VectorMetadata> = Omit<
  CreateDenseVectorIndexOptions<Metadata>,
  "store" | "model" | "models" | "autoEnsure"
> &
  Readonly<{
    /** The Qdrant collection name. */
    name: string;
    embeddingModel: EmbeddingModel;
    /**
     * Keyword search alongside vector search. On by default. Pass `false` for vector search only, or
     * BM25 options such as `stopwords` and `tokenize` to adjust it.
     */
    keywords?: boolean | Bm25ModelOptions | undefined;
    /** The vector size. Needed only when the embedding model does not report its own. */
    dimensions?: number | undefined;
    /** Vector similarity metric. Defaults to `"cosine"`. */
    metric?: VectorMetric | undefined;
    /** How keyword and vector rankings are combined. Defaults to `"rrf"`. */
    fusion?: VectorFusion | undefined;
  }>;

export function createQdrantSearchIndex<Metadata extends VectorMetadata>(
  client: Pick<QdrantVectorClient, "vectorStore">,
  options: QdrantSearchIndexOptions<Metadata>,
): VectorIndex<Metadata> {
  const { name, embeddingModel, keywords = true, metric, fusion, ...indexOptions } = options;
  const storeOptions = {
    collectionName: name,
    dimensions: resolveEmbeddingDimensions(embeddingModel, options.dimensions),
    metric,
  };

  if (keywords === false) {
    return createVectorIndex<Metadata>({
      ...indexOptions,
      autoEnsure: true,
      model: embeddingModel,
      store: client.vectorStore<TextDocument<Metadata>, Metadata>(storeOptions),
    });
  }

  const sparse = createBm25Model(keywords === true ? {} : keywords);
  return createVectorIndex<Metadata>({
    ...indexOptions,
    autoEnsure: true,
    models: { dense: embeddingModel, sparse },
    store: client.vectorStore<TextDocument<Metadata>, Metadata>({ ...storeOptions, sparse }),
    fusion,
  });
}
