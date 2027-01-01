import { TRUNCATED_MIDDLE } from "./truncate";

export type OutputStream = "stdout" | "stderr";

type OutputChunk = { stream: OutputStream; data: Buffer };

export type OutputCollector = {
  append(stream: OutputStream, data: Buffer): void;
  text(stream: OutputStream): string;
  readonly truncated: boolean;
};

/**
 * Collects child process output up to `maxBytes` across both streams. With `keepTail`, half of the
 * budget holds the most recent output, because commands usually report failures last.
 */
export function createOutputCollector(maxBytes: number, keepTail: boolean): OutputCollector {
  const headBudget = keepTail ? Math.ceil(maxBytes / 2) : maxBytes;
  const tailBudget = maxBytes - headBudget;
  const head: OutputChunk[] = [];
  const tail: OutputChunk[] = [];
  const dropped = new Set<OutputStream>();
  let headBytes = 0;
  let tailBytes = 0;

  const join = (chunks: readonly OutputChunk[], stream: OutputStream): string =>
    Buffer.concat(
      chunks.filter((chunk) => chunk.stream === stream).map(({ data }) => data),
    ).toString("utf8");

  return {
    append(stream, data) {
      const headPart = data.subarray(0, headBudget - headBytes);

      if (headPart.byteLength > 0) {
        head.push({ stream, data: headPart });
        headBytes += headPart.byteLength;
      }

      const rest = data.subarray(headPart.byteLength);

      if (rest.byteLength === 0) return;

      tail.push({ stream, data: rest });
      tailBytes += rest.byteLength;

      while (tailBytes > tailBudget) {
        const oldest = tail[0]!;
        const excess = Math.min(tailBytes - tailBudget, oldest.data.byteLength);
        dropped.add(oldest.stream);
        tailBytes -= excess;

        if (excess === oldest.data.byteLength) tail.shift();
        else tail[0] = { stream: oldest.stream, data: oldest.data.subarray(excess) };
      }
    },
    text(stream) {
      const marker = keepTail && dropped.has(stream) ? TRUNCATED_MIDDLE : "";
      return `${join(head, stream)}${marker}${join(tail, stream)}`;
    },
    get truncated() {
      return dropped.size > 0;
    },
  };
}
