import {
  createIngestion,
  chunkTextInput,
  type IngestionConfig,
  type IngestionOptions,
  type IngestionMethods,
  type IndexedChunk,
  type Chunking,
  type SourceDocument,
  type DocumentStream,
} from "../documents";
import { embedTexts, embedSparseTexts, type EmbeddedDocument } from "../embeddings";
import { createVectorContext, type VectorContext } from "../agent/vector-context";
import type { Document, JsonObject } from "../completion";
import type { TextDocument } from "../documents";
import type { EmbeddingModel, SparseEmbeddingModel, VectorMetadata } from "../embeddings";
import { throwIfAborted } from "../internal/abort";
import type { RetrySetting } from "../retry";
import type { Tool } from "../tool/tool";
import {
  validateVectorMetadata,
  collectChunkRecordIds,
  type IngestVectorDocumentsResult,
  type VectorIngestGranularity,
} from "./ingest";
import { matchesVectorFilter } from "./filter";
import { retrieveDocuments } from "./retrieve";
import type {
  HybridVectorStore,
  VectorFilterInput,
  VectorFusion,
  VectorReranker,
  VectorSearchResult,
  VectorStore,
  VectorStoreDeleteOptions,
} from "./types";

export type VectorIndexDocumentInput<Metadata extends VectorMetadata = VectorMetadata> =
  SourceDocument<Metadata>;
export type VectorIndexIngestInput<Metadata extends VectorMetadata = VectorMetadata> =
  | VectorIndexDocumentInput<Metadata>
  | DocumentStream<VectorIndexDocumentInput<Metadata>>;
export type VectorIndexIngestOptions = IngestionOptions &
  Readonly<{
    onProgress?: (event: {
      stage: "chunk" | "embed" | "write";
      completed: number;
      total: number;
    }) => void;
    granularity?: VectorIngestGranularity | undefined;
    retries?: RetrySetting | undefined;
    concurrency?: number | undefined;
    providerOptions?: JsonObject | undefined;
    abortSignal?: AbortSignal | undefined;
  }>;

export type VectorIndexRetrieveOptions<Metadata extends VectorMetadata = VectorMetadata> =
  Readonly<{
    neighbors?: number;
    topK?: number | undefined;
    minScore?: number | undefined;
    filter?: VectorFilterInput | undefined;
    fusion?: VectorFusion | undefined;
    rerank?: VectorReranker<TextDocument<Metadata>, Metadata> | undefined;
    candidateTopK?: number | undefined;
    retries?: RetrySetting | undefined;
    abortSignal?: AbortSignal | undefined;
  }>;

export type VectorIndexToolOptions<Metadata extends VectorMetadata = VectorMetadata> = Readonly<{
  name: string;
  description?: string | undefined;
  topK?: number | undefined;
  minScore?: number | undefined;
  filter?: VectorFilterInput | undefined;
  fusion?: VectorFusion | undefined;
  rerank?: VectorReranker<TextDocument<Metadata>, Metadata> | undefined;
  candidateTopK?: number | undefined;
  retries?: RetrySetting | undefined;
}>;

export type VectorIndexContextOptions<Metadata extends VectorMetadata = VectorMetadata> = Readonly<{
  topK?: number | undefined;
  minScore?: number | undefined;
  filter?: VectorFilterInput | undefined;
  fusion?: VectorFusion | undefined;
  rerank?: VectorReranker<TextDocument<Metadata>, Metadata> | undefined;
  candidateTopK?: number | undefined;
  retries?: RetrySetting | undefined;
  format?(result: VectorSearchResult<TextDocument<Metadata>>): Document;
}>;

type VectorIndexBaseOptions<Metadata extends VectorMetadata = VectorMetadata> = Readonly<{
  chunking?: Chunking | undefined;
  ingestion?: IngestionConfig;
  embeddingText?: (chunk: IndexedChunk<Metadata>) => string;
  keywordText?: (chunk: IndexedChunk<Metadata>) => string;
  granularity?: VectorIngestGranularity | undefined;
  topK?: number | undefined;
  minScore?: number | undefined;
  filter?: VectorFilterInput | undefined;
  rerank?: VectorReranker<TextDocument<Metadata>, Metadata> | undefined;
  candidateTopK?: number | undefined;
  retries?: RetrySetting | undefined;
  concurrency?: number | undefined;
  /** Call `store.ensure()` before the first `ingest()`. Defaults to `false`. */
  autoEnsure?: boolean | undefined;
}>;

export type CreateDenseVectorIndexOptions<Metadata extends VectorMetadata = VectorMetadata> =
  VectorIndexBaseOptions<Metadata> &
    Readonly<{
      store?: VectorStore<TextDocument<Metadata>, Metadata> | undefined;
      model: EmbeddingModel;
      models?: never;
    }>;

export type CreateHybridVectorIndexOptions<Metadata extends VectorMetadata = VectorMetadata> =
  VectorIndexBaseOptions<Metadata> &
    Readonly<{
      store: HybridVectorStore<TextDocument<Metadata>, Metadata>;
      model?: never;
      models: { dense: EmbeddingModel; sparse: SparseEmbeddingModel };
      fusion?: VectorFusion | undefined;
    }>;

export type CreateVectorIndexOptions<Metadata extends VectorMetadata = VectorMetadata> =
  | CreateDenseVectorIndexOptions<Metadata>
  | CreateHybridVectorIndexOptions<Metadata>;

export interface VectorIndex<
  Metadata extends VectorMetadata = VectorMetadata,
> extends IngestionMethods<
  Metadata,
  VectorIndexIngestOptions,
  IngestVectorDocumentsResult<Metadata>
> {
  readonly store: VectorStore<TextDocument<Metadata>, Metadata>;
  ensure(): Promise<void>;
  validate(): Promise<void>;
  /**
   * Delete documents by id from the underlying store.
   *
   * Chunk records are resolved from the manifest or via store.inspect().
   * Reopen with the same ingestion path and granularity for persistent indexes.
   */
  delete(
    documentIds: string | readonly string[],
    options?: Omit<VectorStoreDeleteOptions, "documentIds"> & {
      granularity?: VectorIngestGranularity | undefined;
      scope?: string;
    },
  ): Promise<void>;
  retrieve(
    query: string,
    options?: VectorIndexRetrieveOptions<Metadata>,
  ): Promise<
    Array<
      VectorSearchResult<TextDocument<Metadata>, Metadata> & {
        neighbors?: readonly IndexedChunk<Metadata>[];
      }
    >
  >;
  asTool(
    options: VectorIndexToolOptions<Metadata>,
  ): Tool<
    { query: string; topK?: number },
    Array<VectorSearchResult<TextDocument<Metadata>, Metadata>>
  >;
  asContext(options?: VectorIndexContextOptions<Metadata>): VectorContext<TextDocument<Metadata>>;
}

type VectorIndexDependencies = Readonly<{
  createDefaultStore: <Metadata extends VectorMetadata>() => VectorStore<
    TextDocument<Metadata>,
    Metadata
  >;
  createSearchTool: typeof import("./index").createVectorSearchTool;
}>;

export function buildVectorIndex<Metadata extends VectorMetadata = VectorMetadata>(
  options: CreateVectorIndexOptions<Metadata>,
  deps: VectorIndexDependencies,
): VectorIndex<Metadata> {
  const store = options.store ?? deps.createDefaultStore<Metadata>();
  const isHybrid = "models" in options && options.models !== undefined;
  let usesChunkGranularity = options.granularity === "chunk";
  let ensured: Promise<void> | undefined;

  function ensureOnce(): Promise<void> {
    ensured ??= store.ensure().catch((error: unknown) => {
      ensured = undefined;
      throw error;
    });
    return ensured;
  }

  async function remove(
    documentIds: string | readonly string[],
    deleteOptions: Omit<VectorStoreDeleteOptions, "documentIds"> & {
      granularity?: VectorIngestGranularity | undefined;
    } = {},
    previous: readonly {
      id: string;
      layout: string;
      pendingIds?: string[];
      chunks: IndexedChunk<Metadata>[];
    }[] = [],
  ) {
    if (store.delete === undefined) {
      throw new TypeError("The configured vector store does not support delete().");
    }

    throwIfAborted(deleteOptions.abortSignal);
    const rawIds = Array.isArray(documentIds) ? documentIds : [documentIds];
    const ids = [...new Set(rawIds)];

    if (ids.length === 0) {
      return;
    }

    const recordIds = new Set(ids);
    const known = new Set<string>();
    for (const entry of previous) {
      if (entry.layout !== "pending" || (!store.inspect && entry.pendingIds?.length))
        known.add(entry.id);

      if (entry.layout === "chunk") for (const part of entry.chunks) recordIds.add(part.id);

      for (const id of entry.pendingIds ?? []) recordIds.add(id);
    }
    const unknown = ids.filter((id) => !known.has(id));
    const deleteAsChunks =
      deleteOptions.granularity === "chunk" ||
      (deleteOptions.granularity === undefined && usesChunkGranularity);

    if (unknown.length && deleteAsChunks) {
      if (store.inspect === undefined) {
        throw new TypeError(
          "Deleting by document id on a chunk-granularity vector index requires a store that implements inspect(); call store.delete() directly with chunk record ids instead.",
        );
      }

      for (const id of await collectChunkRecordIds(store, unknown, deleteOptions))
        recordIds.add(id);
    }

    await store.delete({
      documentIds: [...recordIds],
      providerOptions: deleteOptions.providerOptions,
      abortSignal: deleteOptions.abortSignal,
    });
  }
  const dense = isHybrid ? options.models.dense : options.model;
  const embeddingText = chunkTextInput(options.embeddingText);
  const keywordText = chunkTextInput(options.keywordText);
  const lifecycle = createIngestion<
    Metadata,
    VectorIndexIngestOptions,
    IngestVectorDocumentsResult<Metadata>
  >({
    ingestion: options.ingestion,
    chunking: options.chunking ?? (options.autoEnsure ? {} : false),
    layout: (o) => o.granularity ?? options.granularity ?? "document",
    fingerprint: (o, parts) => [
      dense.provider,
      dense.modelId,
      dense.dimensions,
      dense.cacheKey,
      options.models?.sparse.provider,
      options.models?.sparse.modelId,
      options.models?.sparse.cacheKey,
      o.providerOptions,
      parts.map((c) => [embeddingText(c), keywordText(c)]),
    ],
    remove,
    validatePruning() {
      if (!store.delete) throw new TypeError("Sync pruning requires vector store delete().");
    },
    validate({ documents, chunks }, o) {
      const granularity = o.granularity ?? options.granularity ?? "document";
      for (const doc of documents) validateVectorMetadata(doc.metadata, doc.id, granularity);
      for (const part of chunks)
        validateVectorMetadata(part.metadata, part.documentId, granularity);
    },
    async write({ documents, chunks, previous, cache, changed }, o) {
      const granularity = o.granularity ?? options.granularity ?? "document";
      const progress = (stage: "chunk" | "embed" | "write") =>
        o.onProgress?.({ stage, completed: chunks.length, total: chunks.length });
      progress("chunk");

      if (o.dryRun || !documents.length) return { documents: [] };

      if (options.autoEnsure) await ensureOnce();

      const byChunk = granularity === "chunk";
      usesChunkGranularity ||= byChunk;
      const obsolete = new Set<string>();

      if (
        byChunk ||
        previous.some(
          (entry) => entry.layout === "chunk" || entry.pendingIds.some((id) => id !== entry.id),
        )
      ) {
        if (!store.delete) throw new Error("Chunk replacement requires delete()");

        const ids = documents.map((doc) => doc.id);
        const current = new Set(byChunk ? chunks.map((c) => c.id) : ids);
        const known = previous
          .filter((entry) => entry.layout === "chunk")
          .flatMap((entry) => entry.chunks.map((c) => c.id));
        const stored = new Set(known.concat(previous.flatMap((entry) => entry.pendingIds ?? [])));

        if (store.inspect)
          for (const id of await collectChunkRecordIds(store, ids, o)) stored.add(id);

        for (const id of stored) if (!current.has(id)) obsolete.add(id);

        if (byChunk)
          for (const entry of previous) if (entry.layout === "document") obsolete.add(entry.id);
      }

      if (byChunk) chunks = chunks.filter((c) => changed.has(c.id));

      const shared = {
        concurrency: o.concurrency ?? options.concurrency,
        retries: o.retries ?? options.retries,
        abortSignal: o.abortSignal,
      };
      const [vectors, keywords] = await Promise.all([
        embedTexts({
          ...shared,
          model: cache.dense(dense),
          texts: chunks.map((c) => embeddingText(c)),
        }),
        isHybrid
          ? embedSparseTexts({
              ...shared,
              model: cache.sparse(options.models.sparse),
              texts: chunks.map((c) => keywordText(c)),
            })
          : undefined,
      ]);
      progress("embed");
      const records = new Map<string, EmbeddedDocument<TextDocument<Metadata>, Metadata>>();
      const sources = new Map(documents.map((doc) => [doc.id, doc]));
      for (const [i, c] of chunks.entries()) {
        const metadata = byChunk
          ? ({
              ...c.metadata,
              documentId: c.documentId,
              chunkIndex: c.index,
            } as unknown as Metadata)
          : sources.get(c.documentId)?.metadata;
        const document = byChunk
          ? { id: c.id, text: c.text, metadata }
          : sources.get(c.documentId)!;
        const record =
          records.get(document.id) ??
          ({
            id: document.id,
            document,
            metadata,
            embeddings: [],
            sparseEmbeddings: keywords ? [] : undefined,
          } as EmbeddedDocument<TextDocument<Metadata>, Metadata>);
        record.embeddings.push({ ...vectors.embeddings[i]!, document: c.text });

        if (keywords)
          record.sparseEmbeddings!.push({ ...keywords.embeddings[i]!, document: c.text });

        records.set(document.id, record);
      }
      const embedded = [...records.values()];
      o.abortSignal?.throwIfAborted();

      if (embedded.length)
        await store.upsert({ documents: embedded, providerOptions: o.providerOptions });

      if (obsolete.size)
        await store.delete!({
          documentIds: [...obsolete],
          providerOptions: o.providerOptions,
          abortSignal: o.abortSignal,
        });

      progress("write");
      return { documents: embedded };
    },
  });
  return {
    store,
    ensure: () => store.ensure(),
    validate: () => store.validate(),
    ...lifecycle.methods,
    delete: async (ids, o) => {
      const keys = lifecycle.resolveIds(ids, o?.scope);
      return lifecycle.forget(keys, (prior) => remove(keys, o, prior));
    },
    retrieve: async (query, retrieveOptions = {}) => {
      const shared = {
        query,
        topK: retrieveOptions.topK ?? options.topK,
        minScore: retrieveOptions.minScore ?? options.minScore,
        filter: retrieveOptions.filter ?? options.filter,
        rerank: retrieveOptions.rerank ?? options.rerank,
        candidateTopK: retrieveOptions.candidateTopK ?? options.candidateTopK,
        retries: retrieveOptions.retries ?? options.retries,
        abortSignal: retrieveOptions.abortSignal,
      };
      const results = await (isHybrid
        ? retrieveDocuments({
            ...shared,
            store: store as HybridVectorStore<TextDocument<Metadata>, Metadata>,
            models: options.models,
            fusion: retrieveOptions.fusion ?? options.fusion,
          })
        : retrieveDocuments({ ...shared, store, model: options.model }));

      if (!retrieveOptions.neighbors) return results;

      await lifecycle.ready();
      return results.map((result) => {
        const id =
          typeof result.metadata?.documentId === "string" &&
          result.id.startsWith(result.metadata.documentId + ":chunk:")
            ? result.metadata.documentId
            : result.id;
        const index =
          id === result.id
            ? lifecycle.matchedIndex(id, result.matchedText)
            : Number(result.metadata?.chunkIndex);

        if (index === undefined || !Number.isSafeInteger(index))
          return { ...result, neighbors: [] };

        const neighbors = lifecycle
          .neighbors(id, index, retrieveOptions.neighbors!)
          .filter((c) => c.index !== index && matchesVectorFilter(c.metadata, shared.filter));
        return { ...result, neighbors };
      });
    },
    asTool: (toolOptions) => {
      const shared = {
        name: toolOptions.name,
        description: toolOptions.description,
        topK: toolOptions.topK ?? options.topK,
        minScore: toolOptions.minScore ?? options.minScore,
        filter: toolOptions.filter ?? options.filter,
        rerank: toolOptions.rerank ?? options.rerank,
        candidateTopK: toolOptions.candidateTopK ?? options.candidateTopK,
        retries: toolOptions.retries ?? options.retries,
      };
      return isHybrid
        ? deps.createSearchTool({
            ...shared,
            store: store as HybridVectorStore<TextDocument<Metadata>, Metadata>,
            models: options.models,
            fusion: toolOptions.fusion ?? options.fusion,
          })
        : deps.createSearchTool({ ...shared, store, model: options.model });
    },
    asContext: (contextOptions = {}) => {
      const rerank = (contextOptions.rerank ?? options.rerank) as
        | VectorReranker<TextDocument<Metadata>>
        | undefined;
      const shared: {
        topK?: number | undefined;
        minScore?: number | undefined;
        filter?: VectorFilterInput | undefined;
        rerank?: VectorReranker<TextDocument<Metadata>>;
        candidateTopK?: number | undefined;
        retries?: RetrySetting | undefined;
        format?: (result: VectorSearchResult<TextDocument<Metadata>>) => Document;
      } = {
        topK: contextOptions.topK ?? options.topK,
        minScore: contextOptions.minScore ?? options.minScore,
        filter: contextOptions.filter ?? options.filter,
        candidateTopK: contextOptions.candidateTopK ?? options.candidateTopK,
        retries: contextOptions.retries ?? options.retries,
      };

      if (rerank !== undefined) {
        shared.rerank = rerank;
      }

      if (contextOptions.format !== undefined) {
        shared.format = contextOptions.format;
      }

      return isHybrid
        ? createVectorContext({
            ...shared,
            store: store as unknown as HybridVectorStore<TextDocument<Metadata>>,
            models: options.models,
            fusion: contextOptions.fusion ?? options.fusion,
          })
        : createVectorContext({
            ...shared,
            store: store as unknown as VectorStore<TextDocument<Metadata>>,
            model: options.model,
          });
    },
  };
}
