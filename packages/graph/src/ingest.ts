import { type CompletionModel, type JsonObject, type RetrySetting, Usage } from "@anvia/core";
import {
  chunkTextDocuments,
  type IndexedChunk,
  type ArtifactCache,
  type TextDocument,
  type TextDocumentChunk,
  type TextDocumentChunkingOptions,
  type TextDocumentMetadata,
} from "@anvia/core/documents";
import { embedDocuments, type EmbeddedDocument, type EmbeddingModel } from "@anvia/core/embeddings";
import { extractGraphFacts } from "./extract.js";
import { parseGraphProperties } from "./schema.js";
import type {
  GraphChunk,
  GraphDocument,
  GraphDocumentWriter,
  GraphEntity,
  GraphExtractionProgressEvent,
  GraphExtractionWarning,
  GraphFactConflictOptions,
  GraphInvalidFactPolicy,
  GraphMention,
  GraphOrphanEntityPolicy,
  GraphProperties,
  GraphRelationship,
  GraphSchemaLike,
  GraphWriteConflict,
  GraphWriteResult,
} from "./types.js";

export type GraphIngestionProgressEvent =
  | GraphExtractionProgressEvent
  | Readonly<{
      stage: "chunk" | "embed-chunks" | "embed-entities" | "write-graph" | "write-vector";
      count: number;
    }>;

type PreparedInputs = {
  preparedChunks?: readonly IndexedChunk<TextDocumentMetadata>[];
  cache?: ArtifactCache;
  embeddingText?: ((chunk: IndexedChunk<TextDocumentMetadata>) => string) | undefined;
  extractionText?: ((chunk: IndexedChunk<TextDocumentMetadata>) => string) | undefined;
};
type GraphPreparationOptions<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel,
> = Readonly<{
  graph: Readonly<{ schema: Schema }>;
  documents: readonly TextDocument<TextDocumentMetadata>[];
  extractionModel: ExtractionModel;
  embeddingModel: EmbeddingModel;
  chunking?: TextDocumentChunkingOptions | undefined;
  entityText?: ((entity: GraphEntity<Schema>) => string) | undefined;
  /**
   * Maximum length of the text embedded for each entity. Applies to
   * `defaultGraphEntityText` and to a custom `entityText` function, so a
   * property-heavy entity cannot exceed the embedding model's input limit.
   * Unset means no cap.
   */
  maxEntityTextLength?: number | undefined;
  instructions?: string | undefined;
  retries?: RetrySetting | undefined;
  concurrency?: number | undefined;
  abortSignal?: AbortSignal | undefined;
  factConflicts?: GraphFactConflictOptions | undefined;
  onInvalidFact?: GraphInvalidFactPolicy | undefined;
  onProgress?: ((event: GraphIngestionProgressEvent) => void) | undefined;
  revision?: string | undefined;
}>;

export type PrepareGraphDocumentsOptions<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel = CompletionModel,
> = GraphPreparationOptions<Schema, ExtractionModel>;

export type IngestGraphDocumentsOptions<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel = CompletionModel,
> = Omit<GraphPreparationOptions<Schema, ExtractionModel>, "graph"> &
  Readonly<{
    graph: GraphDocumentWriter<Schema>;
    conflict?: GraphWriteConflict | undefined;
    orphanEntities?: GraphOrphanEntityPolicy | undefined;
  }>;

export type IngestGraphTextOptions<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel = CompletionModel,
> = Omit<IngestGraphDocumentsOptions<Schema, ExtractionModel>, "documents"> &
  Readonly<{ document: TextDocument<TextDocumentMetadata> }>;

export type PreparedGraphDocuments<Schema extends GraphSchemaLike> = Readonly<{
  documents: readonly GraphDocument[];
  chunks: readonly EmbeddedDocument<GraphChunk<TextDocumentMetadata>, TextDocumentMetadata>[];
  vectorDocuments: readonly EmbeddedDocument<
    TextDocument<TextDocumentMetadata>,
    TextDocumentMetadata
  >[];
  entities: readonly EmbeddedDocument<GraphEntity<Schema>>[];
  relationships: readonly GraphRelationship<Schema>[];
  mentions: readonly GraphMention[];
  usage: Usage;
  warnings: readonly GraphExtractionWarning[];
}>;

export type IngestGraphDocumentsResult<Schema extends GraphSchemaLike> =
  PreparedGraphDocuments<Schema> &
    Readonly<{ write: GraphWriteResult; receipt: GraphIngestionReceipt }>;

export type GraphIngestionReceipt = Readonly<{
  documentIds: readonly string[];
  revision?: string | undefined;
  entityKeys: readonly string[];
  relationshipKeys: readonly string[];
  vectorDocumentIds: readonly string[];
  graphWrite: Readonly<{ status: "completed"; result: GraphWriteResult }>;
  vectorWrite: Readonly<{ status: "not-requested" | "completed" | "failed" }>;
  warnings: readonly GraphExtractionWarning[];
}>;

export type GraphVectorWriter = Readonly<{
  delete?(options: {
    documentIds: readonly string[];
    abortSignal?: AbortSignal | undefined;
    providerOptions?: JsonObject | undefined;
  }): Promise<void>;
  upsert(options: {
    documents: Array<EmbeddedDocument<TextDocument<TextDocumentMetadata>, TextDocumentMetadata>>;
    providerOptions?: JsonObject | undefined;
  }): Promise<void>;
}>;

export type IngestGraphDocumentsToStoresOptions<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel = CompletionModel,
> = IngestGraphDocumentsOptions<Schema, ExtractionModel> &
  Readonly<{
    vectorStore: GraphVectorWriter;
    vectorProviderOptions?: JsonObject | undefined;
  }>;

export type IngestGraphTextToStoresOptions<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel = CompletionModel,
> = Omit<IngestGraphDocumentsToStoresOptions<Schema, ExtractionModel>, "documents"> &
  Readonly<{ document: TextDocument<TextDocumentMetadata> }>;

export const failedMirrorWrites = new WeakMap<Error, IngestGraphDocumentsResult<GraphSchemaLike>>();
export class GraphIngestionStageError extends Error {
  readonly code = "GRAPH_INGESTION_STAGE_FAILED" as const;
  readonly stage = "vector" as const;

  constructor(
    readonly receipt: GraphIngestionReceipt,
    cause: unknown,
  ) {
    super("Graph ingestion completed, but the vector write failed.", { cause });
    this.name = "GraphIngestionStageError";
  }
}

export async function ingestGraphText<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel,
>(
  options: IngestGraphTextOptions<Schema, ExtractionModel>,
): Promise<IngestGraphDocumentsResult<Schema>> {
  return ingestGraphDocuments({
    graph: options.graph,
    documents: [options.document],
    extractionModel: options.extractionModel,
    embeddingModel: options.embeddingModel,
    chunking: options.chunking,
    entityText: options.entityText,
    maxEntityTextLength: options.maxEntityTextLength,
    instructions: options.instructions,
    retries: options.retries,
    concurrency: options.concurrency,
    abortSignal: options.abortSignal,
    factConflicts: options.factConflicts,
    onInvalidFact: options.onInvalidFact,
    onProgress: options.onProgress,
    revision: options.revision,
    conflict: options.conflict,
    orphanEntities: options.orphanEntities,
  });
}

export async function ingestGraphDocuments<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel,
>(
  options: IngestGraphDocumentsOptions<Schema, ExtractionModel>,
): Promise<IngestGraphDocumentsResult<Schema>> {
  return runIngestGraphDocuments(options);
}
export async function runIngestGraphDocuments<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel,
>(
  options: IngestGraphDocumentsOptions<Schema, ExtractionModel> & PreparedInputs,
): Promise<IngestGraphDocumentsResult<Schema>> {
  const prepared = await runPrepareGraphDocuments(options);
  const write = await options.graph.replaceDocuments({
    documents: prepared.documents,
    chunks: prepared.chunks,
    entities: prepared.entities,
    relationships: prepared.relationships,
    mentions: prepared.mentions,
    conflict: options.conflict ?? "overwrite",
    orphanEntities: options.orphanEntities ?? "delete",
    abortSignal: options.abortSignal,
  });
  options.onProgress?.({ stage: "write-graph", count: prepared.documents.length });
  return {
    ...prepared,
    write,
    receipt: ingestionReceipt(prepared, write, options.revision, "not-requested"),
  };
}

export async function ingestGraphTextToStores<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel,
>(
  options: IngestGraphTextToStoresOptions<Schema, ExtractionModel>,
): Promise<IngestGraphDocumentsResult<Schema>> {
  return ingestGraphDocumentsToStores({ ...options, documents: [options.document] });
}

export async function ingestGraphDocumentsToStores<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel,
>(
  options: IngestGraphDocumentsToStoresOptions<Schema, ExtractionModel>,
): Promise<IngestGraphDocumentsResult<Schema>> {
  return runIngestGraphDocumentsToStores(options);
}
export async function runIngestGraphDocumentsToStores<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel,
>(
  options: IngestGraphDocumentsToStoresOptions<Schema, ExtractionModel> & PreparedInputs,
): Promise<IngestGraphDocumentsResult<Schema>> {
  /** A hybrid store needs keyword vectors, which graph ingestion does not make. */
  if ((options.vectorStore as { mode?: unknown }).mode === "hybrid") {
    throw new TypeError(
      "Graph ingestion cannot write to a hybrid vector store. Use a dense vector store, or ingest the documents into a searchIndex() separately.",
    );
  }

  const result = await runIngestGraphDocuments(options);
  return writeGraphVectors(result, options);
}
export async function writeGraphVectors<Schema extends GraphSchemaLike>(
  result: IngestGraphDocumentsResult<Schema>,
  options: {
    vectorStore: GraphVectorWriter;
    vectorProviderOptions?: JsonObject | undefined;
    onProgress?: ((event: GraphIngestionProgressEvent) => void) | undefined;
  },
) {
  try {
    await options.vectorStore.upsert({
      documents: [...result.vectorDocuments],
      providerOptions: options.vectorProviderOptions,
    });
    options.onProgress?.({ stage: "write-vector", count: result.vectorDocuments.length });
  } catch (error) {
    const failure = new GraphIngestionStageError(
      { ...result.receipt, vectorWrite: { status: "failed" } },
      error,
    );
    failedMirrorWrites.set(failure, result);
    throw failure;
  }
  return {
    ...result,
    receipt: { ...result.receipt, vectorWrite: { status: "completed" as const } },
  };
}

export async function prepareGraphDocuments<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel,
>(
  options: PrepareGraphDocumentsOptions<Schema, ExtractionModel>,
): Promise<PreparedGraphDocuments<Schema>> {
  return runPrepareGraphDocuments(options);
}
export async function runPrepareGraphDocuments<
  Schema extends GraphSchemaLike,
  ExtractionModel extends CompletionModel,
>(
  options: PrepareGraphDocumentsOptions<Schema, ExtractionModel> & PreparedInputs,
): Promise<PreparedGraphDocuments<Schema>> {
  if (options.revision !== undefined && options.revision.trim().length === 0) {
    throw new TypeError("Graph ingestion revision must be a non-empty string.");
  }

  if (
    options.maxEntityTextLength !== undefined &&
    (!Number.isSafeInteger(options.maxEntityTextLength) || options.maxEntityTextLength < 1)
  ) {
    throw new RangeError("Graph maxEntityTextLength must be a positive safe integer.");
  }

  validatePortableMetadata(options.documents);
  const chunks =
    options.preparedChunks ??
    chunkTextDocuments({
      documents: options.documents,
      chunking: options.chunking,
    });
  options.onProgress?.({ stage: "chunk", count: chunks.length });
  const inputs = options.preparedChunks;
  const graphChunks: GraphChunk<TextDocumentMetadata>[] = chunks.map((chunk) => graphChunk(chunk));
  const entityText = options.entityText ?? defaultGraphEntityText;
  const maxEntityTextLength = options.maxEntityTextLength;
  const entityContent =
    maxEntityTextLength === undefined
      ? entityText
      : (entity: GraphEntity<Schema>) => entityText(entity).slice(0, maxEntityTextLength);
  const [facts, embeddedChunks] = await Promise.all([
    extractGraphFacts(
      {
        model: options.extractionModel,
        schema: options.graph.schema,
        chunks:
          inputs && options.extractionText
            ? inputs.map((c) => ({ ...graphChunk(c), text: options.extractionText!(c) }))
            : graphChunks,
        instructions: options.instructions,
        retries: options.retries,
        concurrency: options.concurrency,
        abortSignal: options.abortSignal,
        conflicts: options.factConflicts,
        onInvalidFact: options.onInvalidFact,
        onProgress: options.onProgress,
      },
      options.cache,
    ),
    embedDocuments({
      model: options.embeddingModel,
      documents: graphChunks,
      id: (chunk) => chunk.id,
      content: (chunk, index) =>
        inputs && options.embeddingText ? options.embeddingText(inputs[index]!) : chunk.text,
      metadata: (chunk) => chunk.metadata,
      retries: options.retries,
      concurrency: options.concurrency,
      abortSignal: options.abortSignal,
    }),
  ]);
  options.onProgress?.({ stage: "embed-chunks", count: embeddedChunks.documents.length });
  const embeddedEntities = await embedDocuments({
    model: options.embeddingModel,
    documents: [...facts.output.entities],
    id: (entity) => entity.key,
    content: entityContent,
    retries: options.retries,
    concurrency: options.concurrency,
    abortSignal: options.abortSignal,
  });
  options.onProgress?.({ stage: "embed-entities", count: embeddedEntities.documents.length });

  if (inputs && options.embeddingText)
    for (const record of embeddedChunks.documents)
      for (const embedding of record.embeddings) embedding.document = record.document.text;

  const vectorDocuments = groupVectorDocuments(options.documents, embeddedChunks.documents);
  return {
    documents: options.documents.map((document) => graphDocument(document)),
    chunks: embeddedChunks.documents,
    vectorDocuments,
    entities: embeddedEntities.documents,
    relationships: facts.output.relationships,
    mentions: facts.output.mentions,
    usage: facts.usage,
    warnings: facts.warnings,
  };
}

function ingestionReceipt<Schema extends GraphSchemaLike>(
  prepared: PreparedGraphDocuments<Schema>,
  write: GraphWriteResult,
  revision: string | undefined,
  vectorStatus: GraphIngestionReceipt["vectorWrite"]["status"],
): GraphIngestionReceipt {
  const head: {
    documentIds: readonly string[];
    revision?: string | undefined;
  } = {
    documentIds: prepared.documents.map((document) => document.id),
  };

  if (revision !== undefined) head.revision = revision;

  return {
    ...head,
    entityKeys: prepared.entities.map((entity) => entity.id),
    relationshipKeys: prepared.relationships.map((relationship) => relationship.key),
    vectorDocumentIds: prepared.vectorDocuments.map((document) => document.id),
    graphWrite: { status: "completed", result: write },
    vectorWrite: { status: vectorStatus },
    warnings: prepared.warnings,
  };
}

function validatePortableMetadata(documents: readonly TextDocument<TextDocumentMetadata>[]): void {
  for (const document of documents) {
    if (document.metadata === undefined) {
      continue;
    }

    const metadata = parseGraphProperties(
      document.metadata,
      `Text document ${document.id} metadata`,
    );
    for (const [key, value] of Object.entries(metadata)) {
      if (Array.isArray(value)) {
        throw new TypeError(
          `Text document ${document.id} metadata.${key} must be a portable primitive value`,
        );
      }
    }
  }
}

function groupVectorDocuments(
  documents: readonly TextDocument<TextDocumentMetadata>[],
  chunks: readonly EmbeddedDocument<GraphChunk<TextDocumentMetadata>, TextDocumentMetadata>[],
): readonly EmbeddedDocument<TextDocument<TextDocumentMetadata>, TextDocumentMetadata>[] {
  const chunksByDocument = new Map<
    string,
    EmbeddedDocument<GraphChunk<TextDocumentMetadata>, TextDocumentMetadata>[]
  >();
  for (const chunk of chunks) {
    const documentChunks = chunksByDocument.get(chunk.document.documentId);

    if (documentChunks === undefined) {
      chunksByDocument.set(chunk.document.documentId, [chunk]);
    } else {
      documentChunks.push(chunk);
    }
  }
  return documents.map((document) => {
    const documentChunks = chunksByDocument.get(document.id);

    if (documentChunks === undefined) {
      throw new TypeError(`Text document ${document.id} has no embedded graph chunks`);
    }

    const embeddedDocument: EmbeddedDocument<
      TextDocument<TextDocumentMetadata>,
      TextDocumentMetadata
    > = {
      id: document.id,
      document,
      embeddings: documentChunks.flatMap((chunk) => chunk.embeddings),
    };

    if (document.metadata !== undefined) {
      embeddedDocument.metadata = document.metadata;
    }

    return embeddedDocument;
  });
}

function graphDocument(document: TextDocument<TextDocumentMetadata>): GraphDocument {
  if (document.metadata === undefined) {
    return { id: document.id };
  }

  return { id: document.id, properties: document.metadata };
}

function graphChunk(
  chunk: TextDocumentChunk<TextDocumentMetadata>,
): GraphChunk<TextDocumentMetadata> {
  if (chunk.metadata === undefined) {
    return {
      id: chunk.id,
      documentId: chunk.documentId,
      index: chunk.index,
      text: chunk.text,
    };
  }

  return {
    id: chunk.id,
    documentId: chunk.documentId,
    index: chunk.index,
    text: chunk.text,
    metadata: chunk.metadata,
  };
}

function defaultGraphEntityText(entity: GraphEntity<GraphSchemaLike>): string {
  const properties = Object.entries(entity.properties)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}: ${formatGraphProperty(value)}`)
    .join("\n");
  return properties.length === 0 ? entity.type : `${entity.type}\n${properties}`;
}

function formatGraphProperty(value: GraphProperties[string]): string {
  if (Array.isArray(value)) {
    return value.join(", ");
  }

  return String(value);
}

export function emptyGraphIngestion<Schema extends GraphSchemaLike>(
  revision?: string,
): IngestGraphDocumentsResult<Schema> {
  const counts = { created: 0, updated: 0, deleted: 0, unchanged: 0 };
  const write = {
    documents: counts,
    chunks: counts,
    entities: counts,
    relationships: counts,
    mentions: counts,
  };
  const prepared = {
    documents: [],
    chunks: [],
    vectorDocuments: [],
    entities: [],
    relationships: [],
    mentions: [],
    usage: Usage.empty(),
    warnings: [],
  };
  return {
    ...prepared,
    write,
    receipt: ingestionReceipt<Schema>(prepared, write, revision, "not-requested"),
  };
}
