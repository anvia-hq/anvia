export type TranscriptBlock<T> = { kind: "user"; item: T } | { kind: "turn"; items: T[] };

/**
 * Group a flat transcript into user messages and assistant turns. Everything
 * between two user messages (reasoning, tool calls, assistant text) belongs to
 * a single assistant turn.
 */
export function groupTranscriptBlocks<T>(
  items: readonly T[],
  isUserMessage: (item: T) => boolean,
): TranscriptBlock<T>[] {
  const blocks: TranscriptBlock<T>[] = [];

  for (const item of items) {
    if (isUserMessage(item)) {
      blocks.push({ kind: "user", item });
      continue;
    }

    const last = blocks.at(-1);

    if (last?.kind === "turn") {
      last.items.push(item);
    } else {
      blocks.push({ kind: "turn", items: [item] });
    }
  }

  return blocks;
}
