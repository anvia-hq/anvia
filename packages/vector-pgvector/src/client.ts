import type { TextDocument } from "@anvia/core/documents";
import { createDenseSearchIndex, type VectorIndex } from "@anvia/core/vector-store";
import type { VectorMetadata } from "@anvia/core/embeddings";
import { defaultPgClient } from "./helpers.js";
import { PgVectorStore } from "./store.js";
import type {
  PgClientLike,
  PgVectorClientOptions,
  PgVectorSearchIndexOptions,
  PgVectorStoreOptions,
} from "./types.js";

export class PgVectorClient {
  private readonly injected: PgClientLike | undefined;
  private clientPromise: Promise<PgClientLike> | undefined;
  private closed = false;
  constructor(private readonly options: PgVectorClientOptions = {}) {
    this.injected = options.client;
  }
  vectorStore<T, Metadata extends VectorMetadata = VectorMetadata>(
    options: PgVectorStoreOptions,
  ): PgVectorStore<T, Metadata> {
    this.assertOpen();
    return new PgVectorStore<T, Metadata>(this, options);
  }
  /**
   * Opens a search index that finds documents by meaning. The first `ingest()` sets up the store.
   */
  searchIndex<Metadata extends VectorMetadata = VectorMetadata>(
    options: PgVectorSearchIndexOptions<Metadata>,
  ): VectorIndex<Metadata> {
    this.assertOpen();
    return createDenseSearchIndex<Metadata>(options, ({ name, ...settings }) =>
      this.vectorStore<TextDocument<Metadata>, Metadata>({ ...settings, tableName: name }),
    );
  }
  nativeClient(): Promise<PgClientLike> {
    this.assertOpen();
    this.clientPromise ??=
      this.injected === undefined
        ? defaultPgClient(this.options.connectionString)
        : Promise.resolve(this.injected);
    return this.clientPromise;
  }
  async close(): Promise<void> {
    if (this.closed) return;

    this.closed = true;

    if (this.injected !== undefined || this.clientPromise === undefined) return;

    await (await this.clientPromise).end?.();
  }
  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
  private assertOpen(): void {
    if (this.closed) throw new Error("PgVectorClient is closed.");
  }
}
