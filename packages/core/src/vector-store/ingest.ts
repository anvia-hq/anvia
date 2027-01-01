import type { JsonObject } from "../completion";
import {
  chunkTextDocuments,
  type TextDocument,
  type TextDocumentChunk,
  type TextDocumentChunkingOptions,
} from "../documents";
import {
  embedDocuments,
  type EmbeddedDocument,
  type EmbeddingModel,
  type SparseEmbeddingModel,
  type VectorMetadata,
  type VectorMetadataValue,
} from "../embeddings";
import type { RetrySetting } from "../retry";
import { throwIfAborted } from "../internal/abort";
import type { VectorStore, VectorStoreDeleteOptions } from "./types";

export type VectorIngestGranularity = "document" | "chunk";

type IngestVectorModelSelection =
  | Readonly<{
      model: EmbeddingModel;
      embeddingModel?: never;
      models?: never;
    }>
  | Readonly<{
      embeddingModel: EmbeddingModel;
      model?: never;
      models?: never;
    }>
  | Readonly<{
      models: { dense: EmbeddingModel; sparse: SparseEmbeddingModel };
      model?: never;
      embeddingModel?: never;
    }>;

type IngestVectorDocumentsBaseOptions<Metadata extends VectorMetadata = VectorMetadata> = Readonly<{
  store: VectorStore<TextDocument<Metadata>, Metadata>;
  documents: readonly TextDocument<Metadata>[];
  chunking?: TextDocumentChunkingOptions | undefined;
  granularity?: VectorIngestGranularity | undefined;
  retries?: RetrySetting | undefined;
  concurrency?: number | undefined;
  providerOptions?: JsonObject | undefined;
  abortSignal?: AbortSignal | undefined;
}>;

export type IngestVectorDocumentsOptions<Metadata extends VectorMetadata = VectorMetadata> =
  IngestVectorDocumentsBaseOptions<Metadata> & IngestVectorModelSelection;

export type IngestVectorTextOptions<Metadata extends VectorMetadata = VectorMetadata> = Omit<
  IngestVectorDocumentsBaseOptions<Metadata>,
  "documents"
> &
  IngestVectorModelSelection &
  Readonly<{ document: TextDocument<Metadata> }>;

export type IngestVectorDocumentsResult<Metadata extends VectorMetadata = VectorMetadata> =
  Readonly<{
    documents: readonly EmbeddedDocument<TextDocument<Metadata>, Metadata>[];
  }>;

export async function ingestVectorText<Metadata extends VectorMetadata = VectorMetadata>(
  options: IngestVectorTextOptions<Metadata>,
): Promise<IngestVectorDocumentsResult<Metadata>> {
  const { document, ...rest } = options;
  return ingestVectorDocuments({
    ...rest,
    documents: [document],
  } as IngestVectorDocumentsOptions<Metadata>);
}

export async function ingestVectorDocuments<Metadata extends VectorMetadata = VectorMetadata>(
  options: IngestVectorDocumentsOptions<Metadata>,
): Promise<IngestVectorDocumentsResult<Metadata>> {
  const granularity = options.granularity ?? "document";
  for (const document of options.documents) {
    validateVectorMetadata(document.metadata, document.id, granularity);
  }
  const chunks = chunkTextDocuments({
    documents: options.documents,
    chunking: options.chunking,
  });

  const embedded =
    granularity === "chunk"
      ? await embedChunkItems(chunks, options)
      : await embedDocumentItems(options.documents, chunks, options);

  const obsolete: string[] = [];

  if (granularity === "chunk" && options.store.inspect && options.store.delete) {
    const current = new Set(chunks.map((c) => c.id));
    const stored = await collectChunkRecordIds(
      options.store,
      options.documents.map((d) => d.id),
      options,
    );
    for (const id of stored) if (!current.has(id)) obsolete.push(id);
  }

  await options.store.upsert({
    documents: embedded.documents,
    providerOptions: options.providerOptions,
  });

  if (obsolete.length)
    await options.store.delete!({
      documentIds: obsolete,
      providerOptions: options.providerOptions,
      abortSignal: options.abortSignal,
    });

  return { documents: embedded.documents };
}

async function embedDocumentItems<Metadata extends VectorMetadata>(
  documents: readonly TextDocument<Metadata>[],
  chunks: readonly TextDocumentChunk<Metadata>[],
  options: IngestVectorDocumentsOptions<Metadata>,
) {
  const chunksByDocument = groupChunksByDocument(chunks);
  const base = {
    documents: [...documents],
    id: (document: TextDocument<Metadata>) => document.id,
    content: (document: TextDocument<Metadata>) => {
      const documentChunks = chunksByDocument.get(document.id);

      if (documentChunks === undefined) {
        throw new TypeError(`Text document ${document.id} has no chunks`);
      }

      return documentChunks.map((chunk) => chunk.text);
    },
    metadata: (document: TextDocument<Metadata>) => document.metadata,
    retries: options.retries,
    concurrency: options.concurrency,
    abortSignal: options.abortSignal,
  };

  if ("models" in options && options.models !== undefined) {
    return embedDocuments({ ...base, models: options.models });
  }

  const model =
    "model" in options && options.model !== undefined ? options.model : options.embeddingModel;
  return embedDocuments({ ...base, model: model as EmbeddingModel });
}

async function embedChunkItems<Metadata extends VectorMetadata>(
  chunks: readonly TextDocumentChunk<Metadata>[],
  options: IngestVectorDocumentsOptions<Metadata>,
) {
  const chunkDocuments: Array<TextDocument<Metadata>> = chunks.map((chunk) => {
    const metadata = {
      ...chunk.metadata,
      documentId: chunk.documentId,
      chunkIndex: chunk.index,
    } as unknown as Metadata;
    return {
      id: chunk.id,
      text: chunk.text,
      metadata,
    };
  });
  const base = {
    documents: chunkDocuments,
    id: (document: TextDocument<Metadata>) => document.id,
    content: (document: TextDocument<Metadata>) => document.text,
    metadata: (document: TextDocument<Metadata>) => document.metadata,
    retries: options.retries,
    concurrency: options.concurrency,
    abortSignal: options.abortSignal,
  };

  if ("models" in options && options.models !== undefined) {
    return embedDocuments({ ...base, models: options.models });
  }

  const model =
    "model" in options && options.model !== undefined ? options.model : options.embeddingModel;
  return embedDocuments({ ...base, model: model as EmbeddingModel });
}

const RESERVED_CHUNK_METADATA_KEYS = new Set(["documentId", "chunkIndex"]);

export function validateVectorMetadata(
  metadata: VectorMetadata | undefined,
  documentId: string,
  granularity: VectorIngestGranularity,
): void {
  if (metadata === undefined) {
    return;
  }

  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) {
    throw new TypeError(`Text document ${documentId} metadata must be an object`);
  }

  for (const [key, value] of Object.entries(metadata)) {
    if (granularity === "chunk" && RESERVED_CHUNK_METADATA_KEYS.has(key)) {
      throw new TypeError(
        `Text document ${documentId} metadata cannot use reserved key "${key}" when granularity is "chunk".`,
      );
    }

    validateVectorMetadataValue(value, `Text document ${documentId} metadata.${key}`);
  }
}

function validateVectorMetadataValue(value: VectorMetadataValue, label: string): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return;
  }

  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite vector metadata value`);
  }

  if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
    throw new TypeError(`${label} must be a safe integer`);
  }
}

function groupChunksByDocument<Metadata>(
  chunks: readonly TextDocumentChunk<Metadata>[],
): ReadonlyMap<string, readonly TextDocumentChunk<Metadata>[]> {
  const grouped = new Map<string, TextDocumentChunk<Metadata>[]>();
  for (const chunk of chunks) {
    const documentChunks = grouped.get(chunk.documentId);

    if (documentChunks === undefined) {
      grouped.set(chunk.documentId, [chunk]);
    } else {
      documentChunks.push(chunk);
    }
  }
  return grouped;
}

const INSPECT_DELETE_BATCH_SIZE = 500;
const INSPECT_DELETE_PAGE_SIZE = 1000;

export async function collectChunkRecordIds<Metadata extends VectorMetadata>(
  store: VectorStore<TextDocument<Metadata>, Metadata>,
  documentIds: readonly string[],
  options: Omit<VectorStoreDeleteOptions, "documentIds">,
): Promise<string[]> {
  const inspect = store.inspect;

  if (inspect === undefined) {
    return [];
  }

  const chunkIds: string[] = [];
  for (let start = 0; start < documentIds.length; start += INSPECT_DELETE_BATCH_SIZE) {
    const batch = documentIds.slice(start, start + INSPECT_DELETE_BATCH_SIZE);
    let cursor: string | undefined;
    const seenCursors = new Set<string>();

    do {
      throwIfAborted(options.abortSignal);
      const page = await inspect.call(store, {
        limit: INSPECT_DELETE_PAGE_SIZE,
        cursor,
        filter: { type: "in", key: "documentId", values: batch },
        providerOptions: options.providerOptions,
        abortSignal: options.abortSignal,
      });
      for (const item of page.items) {
        if (
          batch.some((id) => item.id.startsWith(id + ":chunk:") && item.metadata?.documentId === id)
        )
          chunkIds.push(item.id);
      }

      if (page.nextCursor === undefined) {
        break;
      }

      if (seenCursors.has(page.nextCursor)) {
        throw new Error(
          `Vector store inspect() returned a repeated cursor (${page.nextCursor}) while resolving chunk ids for deletion.`,
        );
      }

      seenCursors.add(page.nextCursor);
      cursor = page.nextCursor;
    } while (cursor !== undefined);
  }
  return chunkIds;
}
