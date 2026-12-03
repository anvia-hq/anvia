import { describe, expect, it } from "vitest";
import { Message } from "../../core/test/helpers/imports";
import {
  controlsForSelectedModel,
  enrichTranscriptWithTraceIds,
  userMessageWithAttachments,
} from "../src/ui/app/app-helpers";
import { tokenizeJson } from "../src/ui/app/modules/shared/renderers";

describe("Studio UI helpers", () => {
  it("creates UI messages for multimodal prompts that round-trip to core messages", () => {
    const message = userMessageWithAttachments("Describe", [
      {
        id: "attachment_1",
        name: "image.png",
        mediaType: "image/png",
        kind: "image",
        data: "iVBORw0KGgo=",
        size: 12,
      },
    ]);

    expect(message).toEqual(
      Message.user([
        { type: "text", text: "Describe" },
        {
          type: "image",
          image: { type: "data", data: "iVBORw0KGgo=" },
          mediaType: "image/png",
        },
      ]),
    );
  });

  it("clears controls without a model while preserving them during model loading", () => {
    const controls = { reasoningEffort: "high" };

    expect(controlsForSelectedModel("", undefined, controls)).toEqual({});
    expect(controlsForSelectedModel("test:reasoning", undefined, controls)).toBe(controls);
    expect(
      controlsForSelectedModel(
        "test:reasoning",
        {
          id: "reasoning",
          ref: "test:reasoning",
          providerId: "test",
          controls: {
            reasoningEffort: {
              type: "select",
              label: "Reasoning effort",
              options: ["low"],
            },
          },
        },
        controls,
      ),
    ).toEqual({});
    expect(
      controlsForSelectedModel(
        "test:reasoning",
        { id: "reasoning", ref: "test:reasoning", providerId: "test" },
        JSON.parse('{"toString":"high"}') as Record<string, string>,
      ),
    ).toEqual({});
  });

  it("keeps trace IDs aligned after an assistant-less turn", () => {
    const enriched = enrichTranscriptWithTraceIds(
      [
        { entryId: 0, kind: "message", role: "user", text: "turn 1" },
        { entryId: 1, kind: "tool", toolName: "lookup" },
        { entryId: 2, kind: "message", role: "user", text: "turn 2" },
        { entryId: 3, kind: "message", role: "assistant", text: "answer 2" },
      ],
      [
        {
          id: "trace_1",
          sessionId: "s1",
          status: "success",
          startedAt: "2026-01-01T00:00:01.000Z",
          observationCount: 1,
        },
        {
          id: "trace_2",
          sessionId: "s1",
          status: "success",
          startedAt: "2026-01-01T00:00:02.000Z",
          observationCount: 1,
        },
      ],
    );
    expect(enriched[3]).toMatchObject({ kind: "message", role: "assistant", traceId: "trace_2" });
  });

  it("tokenizes JSON keys and values in linear time", () => {
    const tokens = tokenizeJson('{"key": "val", "n": 42, "ok": true, "empty": null}');
    expect(tokens.filter((token) => token.kind === "key").map((token) => token.text)).toEqual([
      '"key"',
      '"n"',
      '"ok"',
      '"empty"',
    ]);
    expect(tokens.filter((token) => token.kind === "string").map((token) => token.text)).toEqual([
      '"val"',
    ]);
  });
});
