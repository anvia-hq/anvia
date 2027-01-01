import { chunkText } from "./chunk-text";
import type { TextDocument } from "./text-document";
import type { VectorMetadata } from "../embeddings";

export type ChunkInput = Readonly<{
  id?: string;
  text: string;
  metadata?: VectorMetadata;
  start?: number;
  end?: number;
}>;
export type Chunker = (
  document: TextDocument<VectorMetadata>,
) => readonly ChunkInput[] | Promise<readonly ChunkInput[]>;
type Size = { maxSize?: number | undefined; overlap?: number | undefined };

function split(strategy: "fixed" | "recursive", options: Size): Chunker {
  return ({ text }) => chunkText({ text, strategy, ...options });
}

function markdown({
  split: subdivide,
  maxSize,
  overlap,
}: Size & { split?: Chunker } = {}): Chunker {
  const inner = subdivide ?? split("recursive", { maxSize, overlap });
  return async (document) => {
    const { text } = document;
    const starts = [0];
    let fence = "";
    for (const line of text.matchAll(/^ {0,3}(#{1,6}(?=[ \t])|`{3,}|~{3,}).*$/gm)) {
      const marker = line[1]!;

      if (fence) {
        if (marker.startsWith(fence) && line[0].trim() === marker) fence = "";
      } else if (marker.startsWith("#")) {
        if (line.index) starts.push(line.index);
      } else fence = marker;
    }
    const result: ChunkInput[] = [];
    for (const [i, start] of starts.entries()) {
      const section = text.slice(start, starts[i + 1]);
      const heading = /^ {0,3}#{1,6}[ \t]+(.+)/.exec(section)?.[1]?.trim();
      for (const part of await inner({ ...document, text: section })) {
        const piece = { ...part };

        if (part.start !== undefined) piece.start = start + part.start;

        if (part.end !== undefined) piece.end = start + part.end;

        if (heading) piece.metadata = { heading, ...part.metadata };

        result.push(piece);
      }
    }
    return result;
  };
}

function tokens({
  maxTokens,
  overlap = 0,
  tokenizer,
}: {
  maxTokens: number;
  overlap?: number;
  tokenizer: (text: string) => readonly string[];
}): Chunker {
  if (
    !Number.isSafeInteger(maxTokens) ||
    !Number.isSafeInteger(overlap) ||
    overlap < 0 ||
    overlap >= maxTokens
  )
    throw new RangeError("Expected 0 <= overlap < maxTokens");

  return ({ text }) => {
    const parts = tokenizer(text);

    if (parts.join("") !== text || parts.some((part) => !part))
      throw new TypeError("Tokenizer must return non-empty, lossless text segments");

    const result: ChunkInput[] = [];
    let start = 0;
    for (let i = 0; i < parts.length; i += maxTokens - overlap) {
      const value = parts.slice(i, i + maxTokens).join("");
      result.push({ text: value, start, end: start + value.length });

      if (i + maxTokens >= parts.length) break;

      start += parts.slice(i, i + maxTokens - overlap).join("").length;
    }
    return result;
  };
}

function contentDefined({ minSize = 500, targetSize = 1200, maxSize = 2000 } = {}): Chunker {
  if (
    ![minSize, targetSize, maxSize].every(Number.isSafeInteger) ||
    minSize < 1 ||
    minSize > targetSize ||
    targetSize > maxSize
  )
    throw new RangeError("Expected 0 < minSize <= targetSize <= maxSize");

  const mask = 2 ** Math.round(Math.log2(targetSize)) - 1;
  return ({ text }) => {
    let start = 0,
      hash = 0;
    const result: ChunkInput[] = [];

    for (let end = 1; end <= text.length; end++) {
      let code = Math.imul(text.charCodeAt(end - 1) + 1, 0x9e3779b1);
      code ^= code >>> 16;
      hash = ((hash << 1) + code) >>> 0;

      if (
        end === text.length ||
        end - start >= maxSize ||
        (end - start >= minSize && (hash & mask) === 0)
      ) {
        result.push({ text: text.slice(start, end), start, end });
        start = end;
      }
    }
    return result;
  };
}

export const chunk = {
  fixed: (options: Size = {}) => split("fixed", options),
  recursive: (options: Size & { separators?: readonly string[] | undefined } = {}) =>
    split("recursive", options),
  none:
    (): Chunker =>
    ({ text }) => [{ text, start: 0, end: text.length }],
  sentences:
    ({ locale }: { locale?: string } = {}): Chunker =>
    ({ text }) =>
      Array.from(
        new Intl.Segmenter(locale, { granularity: "sentence" }).segment(text),
        ({ segment, index }) => ({ text: segment, start: index, end: index + segment.length }),
      ),
  markdown,
  tokens,
  contentDefined,
};
