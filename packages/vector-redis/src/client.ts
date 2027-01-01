import type { TextDocument } from "@anvia/core/documents";
import { createDenseSearchIndex, type VectorIndex } from "@anvia/core/vector-store";
import type { VectorMetadata } from "@anvia/core/embeddings";
import { RedisVectorStore } from "./store.js";
import type {
  RedisClientLike,
  RedisVectorClientOptions,
  RedisSearchIndexOptions,
  RedisVectorStoreOptions,
} from "./types.js";
export class RedisVectorClient {
  private readonly injected: RedisClientLike | undefined;
  private clientPromise: Promise<RedisClientLike> | undefined;
  private closed = false;
  constructor(private readonly options: RedisVectorClientOptions = {}) {
    this.injected = options.client;
  }
  vectorStore<T, Metadata extends VectorMetadata = VectorMetadata>(
    options: RedisVectorStoreOptions,
  ): RedisVectorStore<T, Metadata> {
    this.assertOpen();
    return new RedisVectorStore<T, Metadata>(this, options);
  }
  /**
   * Opens a search index that finds documents by meaning. The first `ingest()` sets up the store.
   */
  searchIndex<Metadata extends VectorMetadata = VectorMetadata>(
    options: RedisSearchIndexOptions<Metadata>,
  ): VectorIndex<Metadata> {
    this.assertOpen();
    const { keyPrefix, metadataSchema, ...indexOptions } = options;
    return createDenseSearchIndex<Metadata>(indexOptions, ({ name, ...settings }) =>
      this.vectorStore<TextDocument<Metadata>, Metadata>({
        ...settings,
        indexName: name,
        keyPrefix,
        metadataSchema,
      }),
    );
  }
  nativeClient(): Promise<RedisClientLike> {
    this.assertOpen();
    this.clientPromise ??=
      this.injected === undefined ? this.createClient() : Promise.resolve(this.injected);
    return this.clientPromise;
  }
  async close(): Promise<void> {
    if (this.closed) return;

    this.closed = true;

    if (this.injected !== undefined || this.clientPromise === undefined) return;

    await (await this.clientPromise).quit?.();
  }
  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
  private async createClient(): Promise<RedisClientLike> {
    const redis = await import("redis");
    const client = redis.createClient({
      url: this.options.url ?? process.env.REDIS_URL ?? "redis://localhost:6379",
    });
    await client.connect();
    return client as unknown as RedisClientLike;
  }
  private assertOpen(): void {
    if (this.closed) throw new Error("RedisVectorClient is closed.");
  }
}
