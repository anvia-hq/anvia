import type { TextDocument } from "../documents";
import {
  type EmbeddingModel,
  resolveEmbeddingDimensions,
  type VectorMetadata,
} from "../embeddings";
import { createVectorIndex } from "./index";
import type { VectorMetric, VectorStore } from "./types";
import type { CreateDenseVectorIndexOptions, VectorIndex } from "./vector-index";

export type DenseSearchIndexOptions<Metadata extends VectorMetadata = VectorMetadata> = Omit<
  CreateDenseVectorIndexOptions<Metadata>,
  "store" | "model" | "models" | "autoEnsure"
> &
  Readonly<{
    /** The name of the collection, table, or index that holds the documents. */
    name: string;
    embeddingModel: EmbeddingModel;
    /** This database adapter searches by meaning only, so keyword search cannot be turned on. */
    keywords?: false | undefined;
    /** The vector size. Needed only when the embedding model does not report its own. */
    dimensions?: number | undefined;
    /** Vector similarity metric. Defaults to `"cosine"`. */
    metric?: VectorMetric | undefined;
  }>;

export type SearchIndexStoreSettings = Readonly<{
  name: string;
  dimensions: number;
  metric: VectorMetric | undefined;
}>;

/**
 * Builds the `searchIndex()` of a vector database adapter that has no keyword search. The first
 * `ingest()` sets up the store.
 */
export function createDenseSearchIndex<Metadata extends VectorMetadata = VectorMetadata>(
  options: DenseSearchIndexOptions<Metadata>,
  createStore: (
    settings: SearchIndexStoreSettings,
  ) => VectorStore<TextDocument<Metadata>, Metadata>,
): VectorIndex<Metadata> {
  const { name, embeddingModel, keywords, dimensions, metric, ...indexOptions } = options;

  if ((keywords as boolean | undefined) === true) {
    throw new TypeError(
      "This database adapter searches by meaning only. Leave keywords out, or use Qdrant, Neo4j, or Memgraph for keyword search.",
    );
  }

  const store = createStore({
    name,
    metric,
    dimensions: resolveEmbeddingDimensions(embeddingModel, dimensions),
  });
  guardStore(store, name);
  return createVectorIndex<Metadata>({
    ...indexOptions,
    autoEnsure: true,
    model: embeddingModel,
    store,
  });
}

const SETUP_ATTEMPTS = 5;

/** Lets several workers set up one store at once, and explains a search that fails before setup. */
function guardStore<T, Metadata extends VectorMetadata>(
  store: VectorStore<T, Metadata>,
  name: string,
): void {
  const ensure = store.ensure.bind(store);
  const search = store.search.bind(store);
  const problem = (): Promise<unknown> =>
    store.validate().then(
      () => undefined,
      (error: unknown) => error,
    );

  store.ensure = async () => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await ensure();
        return;
      } catch (error) {
        if ((await problem()) === undefined) return;

        if (attempt === SETUP_ATTEMPTS) throw error;

        await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
      }
    }
  };

  store.search = async (request) => {
    try {
      return await search(request);
    } catch (error) {
      const cause = request.abortSignal?.aborted === true ? undefined : await problem();

      if (cause === undefined) throw error;

      throw new Error(
        `Search on "${name}" failed. If nothing has been ingested yet, call ingest() or ensure() first. ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause: error },
      );
    }
  };
}
