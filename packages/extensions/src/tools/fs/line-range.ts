import { createReadStream } from "node:fs";

export type LineRange = { lines: string[]; truncated: boolean };

/**
 * Reads lines from a file too large to load whole. Stops at the last requested line, and throws
 * when the requested lines alone exceed `maxBytes`.
 */
export async function readLineRange(options: {
  filePath: string;
  startLine: number;
  limit: number | undefined;
  maxBytes: number;
  abortSignal?: AbortSignal | undefined;
}): Promise<LineRange> {
  const { startLine, maxBytes } = options;
  const lastLine = options.limit === undefined ? Infinity : startLine + options.limit - 1;
  const stream = createReadStream(options.filePath, { signal: options.abortSignal });
  const kept: Buffer[] = [];
  let keptBytes = 0;
  let line = 1;

  for await (const chunk of stream as AsyncIterable<Buffer>) {
    let position = 0;

    while (position < chunk.length) {
      const newline = chunk.indexOf(0x0a, position);
      const end = newline === -1 ? chunk.length : newline + 1;

      if (line >= startLine) {
        keptBytes += end - position;

        if (keptBytes > maxBytes) {
          throw new Error(
            `The requested lines exceed maxFileBytes (${maxBytes}). Request fewer lines with limit.`,
          );
        }

        kept.push(chunk.subarray(position, end));
      }

      position = end;

      if (newline === -1) continue;

      if (line === lastLine) {
        const text = Buffer.concat(kept).toString("utf8");
        return { lines: text.replace(/\r?\n$/, "").split(/\r?\n/), truncated: true };
      }

      line += 1;
    }
  }

  if (line < startLine) return { lines: [], truncated: false };

  return { lines: Buffer.concat(kept).toString("utf8").split(/\r?\n/), truncated: false };
}
