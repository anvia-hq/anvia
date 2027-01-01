import type { TextDocument } from "@anvia/core/documents";
import { createDenseSearchIndex, type VectorIndex } from "@anvia/core/vector-store";
import type { VectorMetadata } from "@anvia/core/embeddings";
import { PineconeVectorStore } from "./store.js";
import type {
  PineconeClientLike,
  PineconeVectorClientOptions,
  PineconeSearchIndexOptions,
  PineconeVectorStoreOptions,
} from "./types.js";
export class PineconeVectorClient {
  private readonly injected: PineconeClientLike | undefined;
  private clientPromise: Promise<PineconeClientLike> | undefined;
  private closed = false;
  constructor(private readonly options: PineconeVectorClientOptions = {}) {
    this.injected = options.client;
  }
  vectorStore<T, Metadata extends VectorMetadata = VectorMetadata>(
    options: PineconeVectorStoreOptions,
  ): PineconeVectorStore<T, Metadata> {
    this.assertOpen();
    return new PineconeVectorStore<T, Metadata>(this, options);
  }
  /**
   * Opens a search index that finds documents by meaning. The first `ingest()` sets up the store.
   */
  searchIndex<Metadata extends VectorMetadata = VectorMetadata>(
    options: PineconeSearchIndexOptions<Metadata>,
  ): VectorIndex<Metadata> {
    this.assertOpen();
    const { namespace, spec, ...indexOptions } = options;
    return createDenseSearchIndex<Metadata>(indexOptions, ({ name, ...settings }) =>
      this.vectorStore<TextDocument<Metadata>, Metadata>({
        ...settings,
        indexName: name,
        namespace,
        spec,
      }),
    );
  }
  nativeClient(): Promise<PineconeClientLike> {
    this.assertOpen();
    this.clientPromise ??=
      this.injected === undefined ? this.createClient() : Promise.resolve(this.injected);
    return this.clientPromise;
  }
  async close(): Promise<void> {
    this.closed = true;
  }
  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
  private async createClient(): Promise<PineconeClientLike> {
    const { Pinecone } = await import("@pinecone-database/pinecone");
    return new Pinecone(
      this.options.apiKey === undefined ? undefined : { apiKey: this.options.apiKey },
    ) as unknown as PineconeClientLike;
  }
  private assertOpen(): void {
    if (this.closed) throw new Error("PineconeVectorClient is closed.");
  }
}
