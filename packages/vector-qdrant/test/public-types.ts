import type { TextDocument } from "@anvia/core/documents";
import { createBm25Model, type EmbeddingModel } from "@anvia/core/embeddings";
import { createVectorIndex } from "@anvia/core/vector-store";
import {
  QdrantVectorClient,
  QdrantVectorStore,
  type QdrantDenseVectorStoreOptions,
} from "../src/index.js";

declare const client: QdrantVectorClient;
declare const options: QdrantDenseVectorStoreOptions;

new QdrantVectorStore(client, options);
// @ts-expect-error Raw namespaces cannot bypass client.tenant().
new QdrantVectorStore(client, options, "raw-user-id");

declare const dense: EmbeddingModel;
const sparse = createBm25Model();
const hybridOptions = { collectionName: "docs", dimensions: 2, sparse };

createVectorIndex({ models: { dense, sparse }, store: client.vectorStore(hybridOptions) });
createVectorIndex({
  models: { dense, sparse },
  store: client.tenant("user-a").vectorStore<TextDocument>(hybridOptions),
});
createVectorIndex({
  models: { dense, sparse },
  store: client.vectorStore({ collectionName: "docs", dimensions: 2, mode: "hybrid" }),
});
createVectorIndex({
  models: { dense, sparse },
  // @ts-expect-error A dense store cannot run hybrid search.
  store: client.vectorStore({ collectionName: "docs", dimensions: 2 }),
});
// @ts-expect-error A dense store does not accept a sparse model.
client.vectorStore({ ...hybridOptions, mode: "dense" });
