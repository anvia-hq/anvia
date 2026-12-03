import { describe, expect, it } from "vitest";
import { groupTranscriptBlocks } from "../src/ui/app/modules/playground/transcript-turns";

type Item = { id: number; kind: "user" | "tool" | "assistant" | "reasoning" };

const isUser = (item: Item) => item.kind === "user";

describe("groupTranscriptBlocks", () => {
  it("keeps tool calls and the answer in one assistant turn", () => {
    const blocks = groupTranscriptBlocks<Item>(
      [
        { id: 1, kind: "user" },
        { id: 2, kind: "assistant" },
        { id: 3, kind: "user" },
        { id: 4, kind: "tool" },
        { id: 5, kind: "reasoning" },
        { id: 6, kind: "assistant" },
      ],
      isUser,
    );

    expect(blocks.map((block) => block.kind)).toEqual(["user", "turn", "user", "turn"]);
    expect(blocks[3]).toEqual({
      kind: "turn",
      items: [
        { id: 4, kind: "tool" },
        { id: 5, kind: "reasoning" },
        { id: 6, kind: "assistant" },
      ],
    });
  });

  it("starts a turn for assistant entries that precede any user message", () => {
    const blocks = groupTranscriptBlocks<Item>([{ id: 1, kind: "tool" }], isUser);

    expect(blocks).toEqual([{ kind: "turn", items: [{ id: 1, kind: "tool" }] }]);
  });

  it("returns no blocks for an empty transcript", () => {
    expect(groupTranscriptBlocks<Item>([], isUser)).toEqual([]);
  });
});
