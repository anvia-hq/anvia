import type { TextDocument } from "@anvia/core/documents";
import { createDenseSearchIndex, type VectorIndex } from "@anvia/core/vector-store";
import type { VectorMetadata } from "@anvia/core/embeddings";
import { MilvusVectorStore } from "./store.js";
import type {
  MilvusClientLike,
  MilvusVectorClientOptions,
  MilvusSearchIndexOptions,
  MilvusVectorStoreOptions,
} from "./types.js";

export class MilvusVectorClient {
  private readonly injected: MilvusClientLike | undefined;
  private clientPromise: Promise<MilvusClientLike> | undefined;
  private closed = false;

  constructor(private readonly options: MilvusVectorClientOptions = {}) {
    this.injected = options.client;
  }

  vectorStore<T, Metadata extends VectorMetadata = VectorMetadata>(
    options: MilvusVectorStoreOptions,
  ): MilvusVectorStore<T, Metadata> {
    this.assertOpen();
    return new MilvusVectorStore<T, Metadata>(this, options);
  }

  /**
   * Opens a search index that finds documents by meaning. The first `ingest()` sets up the store.
   */
  searchIndex<Metadata extends VectorMetadata = VectorMetadata>(
    options: MilvusSearchIndexOptions<Metadata>,
  ): VectorIndex<Metadata> {
    this.assertOpen();
    return createDenseSearchIndex<Metadata>(options, ({ name, ...settings }) =>
      this.vectorStore<TextDocument<Metadata>, Metadata>({ ...settings, collectionName: name }),
    );
  }
  nativeClient(): Promise<MilvusClientLike> {
    this.assertOpen();
    this.clientPromise ??=
      this.injected === undefined ? this.createClient() : Promise.resolve(this.injected);
    return this.clientPromise;
  }

  async close(): Promise<void> {
    if (this.closed) return;

    this.closed = true;

    if (this.injected !== undefined || this.clientPromise === undefined) return;

    await (await this.clientPromise).closeConnection?.();
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }

  private async createClient(): Promise<MilvusClientLike> {
    const { MilvusClient } = await import("@zilliz/milvus2-sdk-node");
    const options: { address: string; token?: string } = {
      address: this.options.address ?? "localhost:19530",
    };

    if (this.options.token !== undefined) options.token = this.options.token;

    return new MilvusClient(options) as unknown as MilvusClientLike;
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("MilvusVectorClient is closed.");
  }
}
