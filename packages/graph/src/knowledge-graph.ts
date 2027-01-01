import { z } from "zod";
import type {
  CompletionModel,
  ContextSource,
  Document,
  JsonObject,
  RetrySetting,
} from "@anvia/core";
import {
  createIngestion,
  chunkTextInput,
  type SourceDocument,
  type DocumentStream,
  type IngestionConfig,
  type IngestionMethods,
  type IngestionOptions,
  type IndexedChunk,
  type Chunking,
  type TextDocumentMetadata,
} from "@anvia/core/documents";
import type { EmbeddingModel } from "@anvia/core/embeddings";
import { createGraphContext } from "./context.js";
import {
  emptyGraphIngestion,
  failedMirrorWrites,
  writeGraphVectors,
  runIngestGraphDocuments,
  runIngestGraphDocumentsToStores,
  type GraphIngestionProgressEvent,
  type GraphVectorWriter,
  type IngestGraphDocumentsResult,
} from "./ingest.js";
import { mergeGraphSearchInput } from "./retrieve-options.js";
import { createGraphSearchTool } from "./tool.js";
import type {
  GraphContext,
  GraphContextRetriever,
  GraphDocumentWriter,
  GraphEntity,
  GraphEvidenceInputFor,
  GraphExploreOptions,
  GraphExploreResult,
  GraphExplorer,
  GraphFactConflictOptions,
  GraphInvalidFactPolicy,
  GraphOrphanEntityPolicy,
  GraphSchemaLike,
  GraphSearchInput,
  GraphSearchTool,
  GraphTraversalInput,
  GraphWriteConflict,
  GraphWriteResult,
} from "./types.js";

export type KnowledgeGraphDocumentInput = SourceDocument<TextDocumentMetadata>;
export type KnowledgeGraphIngestInput =
  | KnowledgeGraphDocumentInput
  | DocumentStream<KnowledgeGraphDocumentInput>;
export type CreateKnowledgeGraphOptions<
  Schema extends GraphSchemaLike,
  Graph extends GraphContextRetriever<Schema> = GraphContextRetriever<Schema>,
  ExtractionModel extends CompletionModel = CompletionModel,
> = Readonly<{
  graph: Graph;
  embeddingModel: EmbeddingModel;
  extractionModel?: ExtractionModel | undefined;
  vectorStore?: GraphVectorWriter | undefined;
  /** Set up the database before the first ingestion. Defaults to `false`. */
  autoEnsure?: boolean | undefined;
  chunking?: Chunking | undefined;
  ingestion?: IngestionConfig;
  embeddingText?: (chunk: IndexedChunk<TextDocumentMetadata>) => string;
  extractionText?: (chunk: IndexedChunk<TextDocumentMetadata>) => string;
  entityText?: ((entity: GraphEntity<Schema>) => string) | undefined;
  maxEntityTextLength?: number | undefined;
  instructions?: string | undefined;
  conflict?: GraphWriteConflict | undefined;
  orphanEntities?: GraphOrphanEntityPolicy | undefined;
  factConflicts?: GraphFactConflictOptions | undefined;
  onInvalidFact?: GraphInvalidFactPolicy | undefined;
  onProgress?: ((event: GraphIngestionProgressEvent) => void) | undefined;
  search?: GraphSearchInput | undefined;
  traversal?: GraphTraversalInput<Schema> | undefined;
  evidence?: GraphEvidenceInputFor<Graph["evidenceCapability"]> | undefined;
  retries?: RetrySetting | undefined;
  concurrency?: number | undefined;
}>;

export type KnowledgeGraphIngestOptions<Schema extends GraphSchemaLike> = IngestionOptions &
  Readonly<{
    extractionModel?: CompletionModel | undefined;

    entityText?: ((entity: GraphEntity<Schema>) => string) | undefined;
    maxEntityTextLength?: number | undefined;
    instructions?: string | undefined;
    conflict?: GraphWriteConflict | undefined;
    orphanEntities?: GraphOrphanEntityPolicy | undefined;
    factConflicts?: GraphFactConflictOptions | undefined;
    onInvalidFact?: GraphInvalidFactPolicy | undefined;
    onProgress?: ((event: GraphIngestionProgressEvent) => void) | undefined;
    revision?: string | undefined;
    vectorStore?: GraphVectorWriter | undefined;
    vectorProviderOptions?: JsonObject | undefined;
    retries?: RetrySetting | undefined;
    concurrency?: number | undefined;
    abortSignal?: AbortSignal | undefined;
  }>;

export type KnowledgeGraphRetrieveOptions<
  Schema extends GraphSchemaLike,
  Graph extends GraphContextRetriever<Schema>,
> = Readonly<{
  neighbors?: number;
  search?: GraphSearchInput | undefined;
  traversal?: GraphTraversalInput<Schema> | undefined;
  evidence?: GraphEvidenceInputFor<Graph["evidenceCapability"]> | undefined;
  retries?: RetrySetting | undefined;
  abortSignal?: AbortSignal | undefined;
}>;

export type KnowledgeGraphToolOptions<
  Schema extends GraphSchemaLike,
  Graph extends GraphContextRetriever<Schema>,
  Formatted = GraphContext,
> = Readonly<{
  name: string;
  description?: string | undefined;
  search?: GraphSearchInput | undefined;
  traversal?: GraphTraversalInput<Schema> | undefined;
  evidence?: GraphEvidenceInputFor<Graph["evidenceCapability"]> | undefined;
  retries?: RetrySetting | undefined;
  format?: ((context: GraphContext) => Formatted) | undefined;
}>;

export type KnowledgeGraphContextOptions<
  Schema extends GraphSchemaLike,
  Graph extends GraphContextRetriever<Schema>,
> = Readonly<{
  id?: string | undefined;
  search?: GraphSearchInput | undefined;
  traversal?: GraphTraversalInput<Schema> | undefined;
  evidence?: GraphEvidenceInputFor<Graph["evidenceCapability"]> | undefined;
  retries?: RetrySetting | undefined;
  format?: ((context: GraphContext) => readonly Document[]) | undefined;
}>;

export type KnowledgeGraphEnsureOptions = Readonly<{ abortSignal?: AbortSignal | undefined }>;

export type KnowledgeGraphDeleteOptions = Readonly<{
  scope?: string;
  vectorStore?: GraphVectorWriter | undefined;
  vectorProviderOptions?: JsonObject | undefined;
  /** What to do with entities no other document mentions. Defaults to the graph's own policy. */
  orphanEntities?: GraphOrphanEntityPolicy | undefined;
  abortSignal?: AbortSignal | undefined;
}>;

export interface KnowledgeGraphHandle<
  Schema extends GraphSchemaLike,
  Graph extends GraphContextRetriever<Schema> = GraphContextRetriever<Schema>,
> extends IngestionMethods<
  TextDocumentMetadata,
  KnowledgeGraphIngestOptions<Schema>,
  IngestGraphDocumentsResult<Schema>
> {
  readonly graph: Graph;
  /** Create the constraints and indexes the graph needs. Safe to call again. */
  ensure(options?: KnowledgeGraphEnsureOptions): Promise<void>;
  /** Delete documents, their chunks, and the facts only they support. */
  delete(
    documentIds: string | readonly string[],
    options?: KnowledgeGraphDeleteOptions,
  ): Promise<GraphWriteResult>;
  retrieve(
    query: string,
    options?: KnowledgeGraphRetrieveOptions<Schema, Graph>,
  ): Promise<GraphContext>;
  asTool(
    options: Omit<KnowledgeGraphToolOptions<Schema, Graph, GraphContext>, "format"> & {
      format?: undefined;
    },
  ): GraphSearchTool<GraphContext>;
  asTool<Formatted>(
    options: Omit<KnowledgeGraphToolOptions<Schema, Graph, Formatted>, "format"> & {
      format: (context: GraphContext) => Formatted;
    },
  ): GraphSearchTool<Formatted>;
  asContext(options?: KnowledgeGraphContextOptions<Schema, Graph>): ContextSource;
  explore(options: GraphExploreOptions<Schema>): Promise<GraphExploreResult>;
}

export function createKnowledgeGraph<
  Schema extends GraphSchemaLike,
  Graph extends GraphContextRetriever<Schema>,
  ExtractionModel extends CompletionModel = CompletionModel,
>(
  options: CreateKnowledgeGraphOptions<Schema, Graph, ExtractionModel>,
): KnowledgeGraphHandle<Schema, Graph> {
  let ensured: Promise<void> | undefined;

  async function ensureGraph(ensureOptions: KnowledgeGraphEnsureOptions = {}): Promise<void> {
    if (!isProvisioner(options.graph)) {
      throw new TypeError("The configured graph registration does not support ensure().");
    }

    await options.graph.ensure(ensureOptions);
  }

  function ensureOnce(): Promise<void> {
    ensured ??= ensureGraph().catch((error: unknown) => {
      ensured = undefined;
      throw error;
    });
    return ensured;
  }

  let pending: { revision: string; result: IngestGraphDocumentsResult<Schema> } | undefined;
  const schema = options.graph.schema;
  const schemaKey = schema
    ? [schema.nodes, schema.relationships].map((group) =>
        Object.entries(group).map(([name, definition]) => [
          name,
          {
            ...definition,
            properties: z.toJSONSchema(definition.properties, { unrepresentable: "any" }),
          },
        ]),
      )
    : undefined;
  function deletionTargets(deleteOptions: KnowledgeGraphDeleteOptions) {
    const graph = options.graph;

    if (!isDocumentDeleter(graph))
      throw new TypeError("The configured graph registration does not support delete().");

    const vectorStore = deleteOptions.vectorStore ?? options.vectorStore;

    if (vectorStore && !vectorStore.delete)
      throw new TypeError("Mirrored document deletion requires vectorStore.delete()");

    return { graph, vectorStore };
  }
  async function remove(
    documentIds: string | readonly string[],
    deleteOptions: KnowledgeGraphDeleteOptions = {},
  ) {
    const { graph, vectorStore } = deletionTargets(deleteOptions);
    pending = undefined;
    const ids = [...new Set(typeof documentIds === "string" ? [documentIds] : documentIds)];
    const result = await graph.deleteDocuments({
      documentIds: ids,
      orphanEntities: deleteOptions.orphanEntities ?? options.orphanEntities ?? "delete",
      abortSignal: deleteOptions.abortSignal,
    });
    await vectorStore?.delete?.({
      documentIds: ids,
      abortSignal: deleteOptions.abortSignal,
      providerOptions: deleteOptions.vectorProviderOptions,
    });
    return result;
  }
  const embeddingText = chunkTextInput(options.embeddingText);
  const extractionText = chunkTextInput(options.extractionText);
  const lifecycle = createIngestion<
    TextDocumentMetadata,
    KnowledgeGraphIngestOptions<Schema>,
    IngestGraphDocumentsResult<Schema>
  >({
    ingestion: options.ingestion,
    chunking: options.chunking ?? (options.autoEnsure ? {} : false),
    layout: () => "graph",
    reconcileTogether: true,
    validatePruning: deletionTargets,
    fingerprint: (o, parts) => {
      const model = o.extractionModel ?? options.extractionModel;
      return [
        parts.map((c) => [embeddingText(c), extractionText(c)]),
        schemaKey,
        model?.provider,
        model?.modelId,
        options.embeddingModel.provider,
        options.embeddingModel.modelId,
        options.embeddingModel.dimensions,
        options.embeddingModel.cacheKey,
        o.instructions ?? options.instructions,
        o.maxEntityTextLength ?? options.maxEntityTextLength,
        o.conflict ?? options.conflict,
        o.factConflicts ?? options.factConflicts,
        o.onInvalidFact ?? options.onInvalidFact,
        o.orphanEntities ?? options.orphanEntities,
        o.revision,
        !!(o.vectorStore ?? options.vectorStore),
      ];
    },
    remove,
    write: async ({ documents, chunks, cache, revision }, ingestOptions) => {
      if (ingestOptions.dryRun || !documents.length)
        return emptyGraphIngestion<Schema>(ingestOptions.revision);

      if (!isDocumentWriter<Schema>(options.graph)) {
        throw new TypeError(
          "The configured graph registration is read-only and cannot ingest documents.",
        );
      }

      const extractionModel = ingestOptions.extractionModel ?? options.extractionModel;

      if (extractionModel === undefined) {
        throw new TypeError("Knowledge graph ingestion requires an extractionModel.");
      }

      const vectorStore = ingestOptions.vectorStore ?? options.vectorStore;
      const shared = {
        graph: options.graph,
        documents,
        extractionModel,
        embeddingModel: cache.dense(options.embeddingModel),
        preparedChunks: chunks,
        cache,
        embeddingText,
        extractionText,
        entityText: ingestOptions.entityText ?? options.entityText,
        maxEntityTextLength: ingestOptions.maxEntityTextLength ?? options.maxEntityTextLength,
        instructions: ingestOptions.instructions ?? options.instructions,
        conflict: ingestOptions.conflict ?? options.conflict,
        orphanEntities: ingestOptions.orphanEntities ?? options.orphanEntities,
        factConflicts: ingestOptions.factConflicts ?? options.factConflicts,
        onInvalidFact: ingestOptions.onInvalidFact ?? options.onInvalidFact,
        onProgress: ingestOptions.onProgress ?? options.onProgress,
        revision: ingestOptions.revision,
        retries: ingestOptions.retries ?? options.retries,
        concurrency: ingestOptions.concurrency ?? options.concurrency,
        abortSignal: ingestOptions.abortSignal,
      };

      if (options.autoEnsure === true) {
        ingestOptions.abortSignal?.throwIfAborted();
        await ensureOnce();
      }

      const retry = pending;
      pending = undefined;

      if (vectorStore !== undefined) {
        const request = {
          ...shared,
          vectorStore,
          vectorProviderOptions: ingestOptions.vectorProviderOptions,
        };
        try {
          if (retry?.revision === revision && !ingestOptions.force)
            return await writeGraphVectors(retry.result, request);

          return await runIngestGraphDocumentsToStores(request);
        } catch (error) {
          const failed = error instanceof Error ? failedMirrorWrites.get(error) : undefined;

          if (failed) pending = { revision, result: failed as IngestGraphDocumentsResult<Schema> };

          throw error;
        }
      }

      return runIngestGraphDocuments(shared);
    },
  });
  const handle: KnowledgeGraphHandle<Schema, Graph> = {
    graph: options.graph,
    ensure: ensureGraph,
    ...lifecycle.methods,
    delete: async (ids, o) => {
      const keys = lifecycle.resolveIds(ids, o?.scope);
      return lifecycle.forget(keys, () => remove(keys, o));
    },
    retrieve: async (query, retrieveOptions = {}) => {
      const result = await options.graph.retrieve({
        model: options.embeddingModel,
        query,
        search: mergeGraphSearchInput(options.search, retrieveOptions.search),
        traversal: retrieveOptions.traversal ?? options.traversal,
        evidence: retrieveOptions.evidence ?? options.evidence,
        retries: retrieveOptions.retries ?? options.retries,
        abortSignal: retrieveOptions.abortSignal,
      });

      if (!retrieveOptions.neighbors) return result;

      await lifecycle.ready();
      const evidence = new Map(result.evidence.map((c) => [c.chunkId, c]));
      for (const hit of result.evidence) {
        for (const c of lifecycle.neighbors(hit.documentId, hit.index, retrieveOptions.neighbors)) {
          if (!evidence.has(c.id))
            evidence.set(c.id, {
              chunkId: c.id,
              documentId: c.documentId,
              index: c.index,
              text: c.text,
              metadata: c.metadata ?? {},
            });
        }
      }
      return { ...result, evidence: [...evidence.values()] };
    },
    asTool: ((toolOptions: KnowledgeGraphToolOptions<Schema, Graph, unknown>) => {
      const shared = {
        name: toolOptions.name,
        description: toolOptions.description,
        graph: options.graph,
        model: options.embeddingModel,
        search: mergeGraphSearchInput(options.search, toolOptions.search),
        traversal: toolOptions.traversal ?? options.traversal,
        evidence: toolOptions.evidence ?? options.evidence,
        retries: toolOptions.retries ?? options.retries,
      };

      if (toolOptions.format !== undefined) {
        return createGraphSearchTool({ ...shared, format: toolOptions.format });
      }

      return createGraphSearchTool(shared);
    }) as KnowledgeGraphHandle<Schema, Graph>["asTool"],
    asContext: (contextOptions = {}) =>
      createGraphContext({
        id: contextOptions.id,
        graph: options.graph,
        model: options.embeddingModel,
        search: mergeGraphSearchInput(options.search, contextOptions.search),
        traversal: contextOptions.traversal ?? options.traversal,
        evidence: contextOptions.evidence ?? options.evidence,
        retries: contextOptions.retries ?? options.retries,
        format: contextOptions.format,
      }),
    explore: (exploreOptions) => {
      if (!isExplorer<Schema>(options.graph)) {
        throw new TypeError("The configured graph registration does not support explore().");
      }

      return options.graph.explore(exploreOptions);
    },
  };
  return handle;
}

function isDocumentWriter<Schema extends GraphSchemaLike>(
  value: unknown,
): value is GraphDocumentWriter<Schema> {
  return (
    typeof value === "object" &&
    value !== null &&
    "replaceDocuments" in value &&
    typeof (value as { replaceDocuments?: unknown }).replaceDocuments === "function"
  );
}

function isProvisioner(
  value: unknown,
): value is { ensure(options?: KnowledgeGraphEnsureOptions): Promise<void> } {
  return (
    typeof value === "object" &&
    value !== null &&
    "ensure" in value &&
    typeof value.ensure === "function"
  );
}

function isDocumentDeleter(value: unknown): value is {
  deleteDocuments(
    options: Readonly<{
      documentIds: readonly string[];
      orphanEntities: GraphOrphanEntityPolicy;
      abortSignal?: AbortSignal | undefined;
    }>,
  ): Promise<GraphWriteResult>;
} {
  return (
    typeof value === "object" &&
    value !== null &&
    "deleteDocuments" in value &&
    typeof value.deleteDocuments === "function"
  );
}

function isExplorer<Schema extends GraphSchemaLike>(
  value: unknown,
): value is GraphExplorer<Schema> {
  return (
    typeof value === "object" &&
    value !== null &&
    "explore" in value &&
    typeof (value as { explore?: unknown }).explore === "function"
  );
}
