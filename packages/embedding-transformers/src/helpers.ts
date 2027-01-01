import type { TransformersFeatureExtractionPipeline } from "./types.js";

/** Reads the vector size from the loaded model's configuration, when it is available. */
export function hiddenSize(runtime: TransformersFeatureExtractionPipeline): number | undefined {
  const size = (runtime as { model?: { config?: { hidden_size?: unknown } } }).model?.config
    ?.hidden_size;
  return typeof size === "number" && Number.isSafeInteger(size) && size > 0 ? size : undefined;
}

export function parseVectors(value: unknown, expectedLength: number): number[][] {
  if (!Array.isArray(value) || value.length !== expectedLength) {
    throw new Error(
      `Transformers embedding model returned ${Array.isArray(value) ? value.length : 0} embeddings for ${expectedLength} texts`,
    );
  }

  return value.map((vector, index) => {
    if (!Array.isArray(vector) || !vector.every((item) => typeof item === "number")) {
      throw new Error(`Transformers embedding model returned an invalid vector at index ${index}`);
    }

    return vector;
  });
}
