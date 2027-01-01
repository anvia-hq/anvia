import { createHash } from "node:crypto";
import type { VectorMetadata } from "@anvia/core/embeddings";
import type { VectorIndex } from "@anvia/core/vector-store";
import { defaultQdrantClient } from "./helpers.js";
import { createQdrantSearchIndex, type QdrantSearchIndexOptions } from "./search-index.js";
import {
  QdrantHybridVectorStore,
  qdrantTenantScope,
  QdrantVectorStore,
  type QdrantTenantScope,
} from "./store.js";
import type {
  QdrantClientLike,
  QdrantDenseVectorStoreOptions,
  QdrantHybridVectorStoreOptions,
  QdrantVectorClientOptions,
  QdrantVectorStoreOptions,
} from "./types.js";
export class QdrantVectorClient {
  private readonly injected: QdrantClientLike | undefined;
  private clientPromise: Promise<QdrantClientLike> | undefined;
  private closed = false;
  constructor(private readonly options: QdrantVectorClientOptions = {}) {
    this.injected = options.client;
  }
  vectorStore<T, Metadata extends VectorMetadata = VectorMetadata>(
    options: QdrantHybridVectorStoreOptions,
  ): QdrantHybridVectorStore<T, Metadata>;
  vectorStore<T, Metadata extends VectorMetadata = VectorMetadata>(
    options: QdrantDenseVectorStoreOptions,
  ): QdrantVectorStore<T, Metadata>;
  vectorStore<T, Metadata extends VectorMetadata = VectorMetadata>(
    options: QdrantVectorStoreOptions,
  ): QdrantVectorStore<T, Metadata> | QdrantHybridVectorStore<T, Metadata> {
    this.assertOpen();
    return isHybridOptions(options)
      ? new QdrantHybridVectorStore<T, Metadata>(this, options)
      : new QdrantVectorStore<T, Metadata>(this, options);
  }
  /**
   * Creates a search index over one collection, with vector and keyword search by default.
   *
   * The first `ingest()` creates the collection if it does not exist.
   */
  searchIndex<Metadata extends VectorMetadata = VectorMetadata>(
    options: QdrantSearchIndexOptions<Metadata>,
  ): VectorIndex<Metadata> {
    return createQdrantSearchIndex(this, options);
  }
  tenant(tenantId: string): QdrantTenant {
    this.assertOpen();
    return new QdrantTenant(this, qdrantTenantScope(tenantNamespace(tenantId)));
  }
  nativeClient(): Promise<QdrantClientLike> {
    this.assertOpen();
    const { client: _client, ...clientOptions } = this.options;
    this.clientPromise ??=
      this.injected === undefined
        ? defaultQdrantClient(clientOptions)
        : Promise.resolve(this.injected);
    return this.clientPromise;
  }
  async close(): Promise<void> {
    this.closed = true;
  }
  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }
  private assertOpen(): void {
    if (this.closed) throw new Error("QdrantVectorClient is closed.");
  }
}

export class QdrantTenant {
  constructor(
    private readonly owner: QdrantVectorClient,
    private readonly scope: QdrantTenantScope,
  ) {}

  get namespace(): string {
    return this.scope.namespace;
  }

  vectorStore<T, Metadata extends VectorMetadata = VectorMetadata>(
    options: QdrantHybridVectorStoreOptions,
  ): QdrantHybridVectorStore<T, Metadata>;
  vectorStore<T, Metadata extends VectorMetadata = VectorMetadata>(
    options: QdrantDenseVectorStoreOptions,
  ): QdrantVectorStore<T, Metadata>;
  vectorStore<T, Metadata extends VectorMetadata = VectorMetadata>(
    options: QdrantVectorStoreOptions,
  ): QdrantVectorStore<T, Metadata> | QdrantHybridVectorStore<T, Metadata> {
    return isHybridOptions(options)
      ? new QdrantHybridVectorStore<T, Metadata>(this.owner, options, this.scope)
      : new QdrantVectorStore<T, Metadata>(this.owner, options, this.scope);
  }

  /** Creates a search index whose documents are visible only through this tenant handle. */
  searchIndex<Metadata extends VectorMetadata = VectorMetadata>(
    options: QdrantSearchIndexOptions<Metadata>,
  ): VectorIndex<Metadata> {
    return createQdrantSearchIndex(this, options);
  }
}

function isHybridOptions(
  options: QdrantVectorStoreOptions,
): options is QdrantHybridVectorStoreOptions {
  return options.mode === "hybrid" || options.sparse !== undefined;
}

function tenantNamespace(tenantId: string): string {
  if (typeof tenantId !== "string" || tenantId.trim().length === 0)
    throw new TypeError("Qdrant tenant id must be a non-empty string.");

  return createHash("sha256").update(tenantId).digest("hex");
}
