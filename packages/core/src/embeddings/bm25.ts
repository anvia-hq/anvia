import { randomUUID } from "node:crypto";
import type { SparseEmbedding, SparseEmbeddingModel } from "./types";

export type Bm25ModelOptions = {
  /** Term-frequency saturation: higher values reward repeated terms more. Defaults to `1.2`. */
  k1?: number | undefined;
  /** Length normalization from `0` (ignore length) to `1` (full normalization). Defaults to `0.75`. */
  b?: number | undefined;
  /** Typical number of terms in an embedded chunk. Defaults to `256`. */
  averageDocumentLength?: number | undefined;
  /** Terms to ignore, in lowercase. Defaults to common English words; pass `[]` to keep every term. */
  stopwords?: Iterable<string> | undefined;
  /** Stable identity for custom tokenization. Change it when the tokenizer changes. */
  tokenizerVersion?: string;
  /** Splits text into terms. Supply one for stemming or for languages written without spaces. */
  tokenize?: ((text: string) => string[]) | undefined;
};

const defaultStopwords =
  "a about above after again against all am an and any are as at be because been before being below between both but by can did do does doing don down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own s same she should so some such t than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will with you your yours yourself yourselves";

const compoundPattern = /[\p{L}\p{M}\p{N}]+(?:[-_.][\p{L}\p{M}\p{N}]+)*/gu;
const separatorPattern = /[-_.]/;

/**
 * Creates a BM25 keyword model for the sparse side of hybrid search.
 *
 * Document vectors hold term-frequency weights and query vectors hold `1` per term. The vector store
 * supplies the inverse document frequency (IDF), so rare terms outrank common ones. Pass the model
 * to the store as well, such as `sparse` in `@anvia/qdrant`, so it can set this up.
 */
export function createBm25Model(options: Bm25ModelOptions = {}): SparseEmbeddingModel {
  const { k1 = 1.2, b = 0.75, averageDocumentLength = 256, tokenize = tokenizeText } = options;

  if (!Number.isFinite(k1) || k1 < 0)
    throw new RangeError("BM25 k1 must be a non-negative number.");

  if (!Number.isFinite(b) || b < 0 || b > 1)
    throw new RangeError("BM25 b must be between 0 and 1.");

  if (!Number.isFinite(averageDocumentLength) || averageDocumentLength <= 0)
    throw new RangeError("BM25 averageDocumentLength must be a positive number.");

  if (options.tokenizerVersion !== undefined && !options.tokenizerVersion.trim())
    throw new TypeError("tokenizerVersion must be non-empty");

  const tokenizerKey = options.tokenize
    ? ["custom", options.tokenizerVersion ?? randomUUID()]
    : ["default", 1];
  const stopwords = new Set(options.stopwords ?? defaultStopwords.split(" "));

  function termIndices(text: string): number[] {
    return tokenize(text).flatMap((term) => (stopwords.has(term) ? [] : [termIndex(term)]));
  }

  function embedPassage(document: string): SparseEmbedding {
    const indices = termIndices(document);
    const counts = new Map<number, number>();

    for (const index of indices) counts.set(index, (counts.get(index) ?? 0) + 1);

    const saturation = k1 * (1 - b + (b * indices.length) / averageDocumentLength);
    return {
      document,
      vector: {
        indices: [...counts.keys()],
        values: [...counts.values()].map((count) => (count * (k1 + 1)) / (count + saturation)),
      },
    };
  }

  return {
    provider: "anvia",
    modelId: "bm25",
    cacheKey: JSON.stringify([k1, b, averageDocumentLength, [...stopwords].sort(), tokenizerKey]),
    requiresIdf: true,
    async embedTexts(texts) {
      return texts.map(embedPassage);
    },
    async embedQuery(query) {
      const indices = [...new Set(termIndices(query))];
      return { document: query, vector: { indices, values: indices.map(() => 1) } };
    },
  };
}

/** Emits joined terms whole and in parts, so `PAY-4012` matches `pay-4012`, `pay`, and `4012`. */
function tokenizeText(text: string): string[] {
  const compounds = text.normalize("NFKC").toLowerCase().match(compoundPattern) ?? [];
  return compounds.flatMap((compound) => {
    const parts = compound.split(separatorPattern);
    return parts.length === 1 ? parts : [compound, ...parts];
  });
}

/** FNV-1a hash: maps a term to a stable unsigned 32-bit sparse index without a stored vocabulary. */
function termIndex(term: string): number {
  let hash = 0x811c9dc5;

  for (const byte of new TextEncoder().encode(term)) hash = Math.imul(hash ^ byte, 0x01000193);

  return hash >>> 0;
}
