import { errorEvent } from "./errors";
import type { JsonlStreamOptions } from "./types";

export function createJsonlStream<TEvent>(
  options: JsonlStreamOptions<TEvent> & { events: AsyncIterable<TEvent> },
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const iterator = options.events[Symbol.asyncIterator]();
  const serialize = options.serialize ?? serializeJson;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();

        if (next.done === true) {
          controller.close();
          return;
        }

        const line = serialize(next.value);
        validateMaxLineLength(line, options.maxLineLength);

        controller.enqueue(encoder.encode(`${line}\n`));
      } catch (error) {
        controller.enqueue(encoder.encode(`${serialize(errorEvent(error))}\n`));
        controller.close();
      }
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}

function serializeJson(value: unknown): string {
  return JSON.stringify(value);
}

function validateMaxLineLength(line: string, maxLineLength: number | undefined): void {
  if (maxLineLength !== undefined) {
    const byteLength = new TextEncoder().encode(line).byteLength;
    if (byteLength > maxLineLength) {
      throw new Error(
        `JSONL event line exceeds maxLineLength (${byteLength} > ${maxLineLength})`,
      );
    }
  }
}
