import type { EmbeddingModel } from "./types";

/** Returns the vector size to create a store with, preferring an explicit `dimensions` value. */
export function resolveEmbeddingDimensions(
  model: EmbeddingModel,
  dimensions?: number | undefined,
): number {
  const resolved = dimensions ?? model.dimensions ?? model.defaultDimensions;

  if (resolved === undefined) {
    throw new TypeError(
      `Embedding model "${model.modelId}" does not report its vector size. Pass dimensions.`,
    );
  }

  return resolved;
}
