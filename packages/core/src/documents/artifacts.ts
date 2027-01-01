import { createHash } from "node:crypto";
import type { EmbeddingModel, SparseEmbeddingModel } from "../embeddings";
import { validateDenseEmbedding, validateSparseEmbedding } from "../embeddings/validate";
import type { IngestionSummary } from "./ingestion";

export function hash(value: unknown): string {
  return createHash("sha256")
    .update(
      JSON.stringify(value, (_, v: unknown) => {
        if (v && typeof v === "object" && !Array.isArray(v))
          return Object.fromEntries(
            Object.entries(v).sort(([a], [b]) => Number(a > b) - Number(a < b)),
          );

        return v;
      }),
    )
    .digest("hex");
}
export interface ArtifactCache {
  get<T>(key: unknown, compute: () => Promise<T>, onHit?: () => void): Promise<T>;
  dense(model: EmbeddingModel): EmbeddingModel;
  sparse(model: SparseEmbeddingModel): SparseEmbeddingModel;
}
export function artifacts(
  values: Map<string, unknown>,
  namespace: unknown,
  force: boolean,
  stats: IngestionSummary["computations"],
): ArtifactCache {
  const pending = new Map<string, Promise<unknown>>();
  async function get<T>(key: unknown, compute: () => Promise<T>, onHit?: () => void): Promise<T> {
    const id = hash([namespace, key]);

    if (!force && values.has(id)) {
      stats.reused++;
      onHit?.();
      return structuredClone(values.get(id)) as T;
    }

    if (pending.has(id)) {
      stats.reused++;
      onHit?.();
      return structuredClone(await pending.get(id)) as T;
    }

    stats.generated++;
    const work = compute();
    pending.set(id, work);
    try {
      const value = await work;
      values.set(id, structuredClone(value));
      return value;
    } finally {
      pending.delete(id);
    }
  }
  /** Collect cache misses synchronously before dispatching a single provider batch. */
  function batch<T>(key: unknown, texts: string[], run: (missing: string[]) => Promise<T[]>) {
    const missing: string[] = [];
    let response: Promise<T[]> | undefined;
    return Promise.all(
      texts.map((text) =>
        get([key, text], async () => {
          const index = missing.push(text) - 1;
          await Promise.resolve();
          response ??= run(missing);
          const result = await response;

          if (result.length !== missing.length) throw new Error("Unexpected embedding count");

          return result[index]!;
        }),
      ),
    );
  }
  return {
    get,
    dense: (model) => ({
      provider: model.provider,
      modelId: model.modelId,
      dimensions: model.dimensions,
      maxBatchSize: model.maxBatchSize,
      embedTexts: (texts, opts) =>
        batch(
          ["dense", model.provider, model.modelId, model.dimensions, model.cacheKey],
          texts,
          async (t) => {
            const result = await model.embedTexts(t, opts);
            result.forEach((value, index) =>
              validateDenseEmbedding(value, model.dimensions, index),
            );
            return result;
          },
        ),
    }),
    sparse: (model) => ({
      provider: model.provider,
      modelId: model.modelId,
      maxBatchSize: model.maxBatchSize,
      embedQuery: model.embedQuery.bind(model),
      embedTexts: (texts, opts) =>
        batch(["sparse", model.provider, model.modelId, model.cacheKey], texts, async (t) => {
          const result = await model.embedTexts(t, opts);
          result.forEach((value, index) => validateSparseEmbedding(value, index));
          return result;
        }),
    }),
  };
}

/** Cache entries are expendable. Limit their serialized contribution independently of the manifest. */
export function snapshotValues(values: ReadonlyMap<string, unknown>, budget = 32 * 1024 * 1024) {
  const serialized: string[] = [];
  for (const pair of [...values].reverse()) {
    const item = JSON.stringify(pair);
    budget -= Buffer.byteLength(item) + Number(serialized.length > 0);

    if (budget < 0) break;

    serialized.push(item);
  }
  return serialized.reverse().join(",");
}
