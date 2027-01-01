import type { TextDocument } from "@anvia/core/documents";
import { createDenseSearchIndex, type VectorIndex } from "@anvia/core/vector-store";
import type { VectorMetadata } from "@anvia/core/embeddings";
import { ChromaVectorStore } from "./store.js";
import type {
  ChromaClientLike,
  ChromaVectorClientOptions,
  ChromaSearchIndexOptions,
  ChromaVectorStoreOptions,
} from "./types.js";

export class ChromaVectorClient {
  private readonly injected: ChromaClientLike | undefined;
  private clientPromise: Promise<ChromaClientLike> | undefined;
  private closed = false;

  constructor(private readonly options: ChromaVectorClientOptions = {}) {
    this.injected = options.client;
  }

  vectorStore<T, Metadata extends VectorMetadata = VectorMetadata>(
    options: ChromaVectorStoreOptions,
  ): ChromaVectorStore<T, Metadata> {
    this.assertOpen();
    return new ChromaVectorStore<T, Metadata>(this, options);
  }

  /**
   * Opens a search index that finds documents by meaning. The first `ingest()` sets up the store.
   */
  searchIndex<Metadata extends VectorMetadata = VectorMetadata>(
    options: ChromaSearchIndexOptions<Metadata>,
  ): VectorIndex<Metadata> {
    this.assertOpen();
    return createDenseSearchIndex<Metadata>(options, ({ name, ...settings }) =>
      this.vectorStore<TextDocument<Metadata>, Metadata>({ ...settings, collectionName: name }),
    );
  }
  nativeClient(): Promise<ChromaClientLike> {
    this.assertOpen();
    this.clientPromise ??=
      this.injected === undefined ? this.createClient() : Promise.resolve(this.injected);
    return this.clientPromise;
  }

  async close(): Promise<void> {
    if (this.closed) return;

    this.closed = true;

    if (this.injected !== undefined || this.clientPromise === undefined) return;

    const client = await this.clientPromise;
    await client.close?.();
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }

  private async createClient(): Promise<ChromaClientLike> {
    const chroma = await import("chromadb");
    return new chroma.ChromaClient(
      this.options.path === undefined ? undefined : { path: this.options.path },
    ) as ChromaClientLike;
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("ChromaVectorClient is closed.");
  }
}
