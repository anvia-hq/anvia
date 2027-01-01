import type { TextDocument } from "@anvia/core/documents";
import { createDenseSearchIndex, type VectorIndex } from "@anvia/core/vector-store";
import type { VectorMetadata } from "@anvia/core/embeddings";
import { defaultLanceDBConnection } from "./helpers.js";
import { LanceDBVectorStore } from "./store.js";
import type {
  LanceDBConnectionLike,
  LanceDBVectorClientOptions,
  LanceDBSearchIndexOptions,
  LanceDBVectorStoreOptions,
} from "./types.js";

export class LanceDBVectorClient {
  private readonly injected: LanceDBConnectionLike | undefined;
  private clientPromise: Promise<LanceDBConnectionLike> | undefined;
  private closed = false;

  constructor(private readonly options: LanceDBVectorClientOptions = {}) {
    this.injected = options.client;
  }

  vectorStore<T, Metadata extends VectorMetadata = VectorMetadata>(
    options: LanceDBVectorStoreOptions,
  ): LanceDBVectorStore<T, Metadata> {
    this.assertOpen();
    return new LanceDBVectorStore<T, Metadata>(this, options);
  }

  /**
   * Opens a search index that finds documents by meaning. The first `ingest()` sets up the store.
   */
  searchIndex<Metadata extends VectorMetadata = VectorMetadata>(
    options: LanceDBSearchIndexOptions<Metadata>,
  ): VectorIndex<Metadata> {
    this.assertOpen();
    return createDenseSearchIndex<Metadata>(options, ({ name, ...settings }) =>
      this.vectorStore<TextDocument<Metadata>, Metadata>({ ...settings, tableName: name }),
    );
  }
  nativeClient(): Promise<LanceDBConnectionLike> {
    this.assertOpen();
    this.clientPromise ??=
      this.injected === undefined
        ? defaultLanceDBConnection(this.options.uri)
        : Promise.resolve(this.injected);
    return this.clientPromise;
  }

  async close(): Promise<void> {
    if (this.closed) return;

    this.closed = true;

    if (this.injected !== undefined || this.clientPromise === undefined) return;

    await (await this.clientPromise).close?.();
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("LanceDBVectorClient is closed.");
  }
}
