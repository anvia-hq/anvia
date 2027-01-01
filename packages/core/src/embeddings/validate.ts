import type { Embedding, SparseEmbedding } from "./types";
export function validateDenseEmbedding(
  embedding: Embedding,
  dimensions: number | undefined,
  index: number,
): void {
  if (embedding.vector.length === 0) {
    throw new TypeError(`Embedding model returned an empty vector at index ${index}`);
  }

  if (!embedding.vector.every(Number.isFinite)) {
    throw new TypeError(`Embedding model returned a non-finite vector at index ${index}`);
  }

  if (dimensions !== undefined) {
    if (!Number.isSafeInteger(dimensions) || dimensions < 1)
      throw new TypeError("Embedding model dimensions must be a positive safe integer");

    if (embedding.vector.length !== dimensions) {
      throw new Error(
        `Embedding model returned ${embedding.vector.length} dimensions at index ${index}; expected ${dimensions}`,
      );
    }
  }
}

export function validateSparseEmbedding(embedding: SparseEmbedding, index: number | "query"): void {
  const { indices, values } = embedding.vector;

  if (indices.length !== values.length) {
    throw new Error(`Sparse embedding at ${index} has mismatched indices and values`);
  }

  if (!indices.every((value) => Number.isSafeInteger(value) && value >= 0)) {
    throw new TypeError(`Sparse embedding at ${index} has an invalid index`);
  }

  if (new Set(indices).size !== indices.length) {
    throw new TypeError(`Sparse embedding at ${index} has duplicate indices`);
  }

  if (!values.every(Number.isFinite)) {
    throw new TypeError(`Sparse embedding at ${index} has a non-finite value`);
  }
}
