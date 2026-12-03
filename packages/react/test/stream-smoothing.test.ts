import { describe, expect, it } from "vitest";

import {
  advanceStreamSmoothing,
  createStreamSmoothingState,
  flushStreamSmoothing,
  getStreamSmoothingSnapshot,
  type SmoothStreamItemAdapter,
  streamSmoothingConfig,
  updateStreamSmoothingTarget,
} from "../src/stream-smoothing";

type Item =
  | { id: string; kind: "text"; text: string }
  | { id: string; kind: "tool"; status: string };

const adapter: SmoothStreamItemAdapter<Item> = {
  getKey: (item) => item.id,
  getText: (item) => (item.kind === "text" ? item.text : undefined),
  withText: (item, text) => (item.kind === "text" ? { ...item, text } : item),
};

describe("stream smoothing state", () => {
  it("interpolates the delayed source timeline", () => {
    const initial: Item[] = [{ id: "text", kind: "text", text: "" }];
    const updatedTarget: Item[] = [{ id: "text", kind: "text", text: "a".repeat(20) }];
    let state = createStreamSmoothingState(initial, { isStreaming: true, nowMs: 0 }, adapter);
    state = updateStreamSmoothingTarget(
      state,
      updatedTarget,
      { isStreaming: true, nowMs: 100 },
      adapter,
    );

    state = advanceStreamSmoothing(state, streamSmoothingConfig.targetBufferMs, adapter);
    expect(state.displayedItems[0]?.kind === "text" ? state.displayedItems[0].text : "").toBe("");

    state = advanceStreamSmoothing(state, streamSmoothingConfig.targetBufferMs + 50, adapter);
    const midLength =
      state.displayedItems[0]?.kind === "text" ? state.displayedItems[0].text.length : 0;
    expect(midLength).toBeGreaterThan(0);
    expect(midLength).toBeLessThanOrEqual(10);

    for (let now = streamSmoothingConfig.targetBufferMs + 70; now <= 450; now += 20) {
      state = advanceStreamSmoothing(state, now, adapter);
    }

    expect(state.displayedItems[0]?.kind === "text" ? state.displayedItems[0].text : "").toBe(
      "a".repeat(20),
    );
  });

  it("bounds the animated backlog without losing target content", () => {
    const target: Item[] = [{ id: "text", kind: "text", text: "x".repeat(2_500) }];
    const initial = createStreamSmoothingState<Item>([], { isStreaming: true, nowMs: 0 }, adapter);
    const updated = updateStreamSmoothingTarget(
      initial,
      target,
      { isStreaming: true, nowMs: 10 },
      adapter,
    );
    const displayedText =
      updated.displayedItems[0]?.kind === "text" ? updated.displayedItems[0].text : "";

    expect(
      target[0]?.kind === "text" ? target[0].text.length - displayedText.length : 0,
    ).toBeLessThanOrEqual(streamSmoothingConfig.maxPendingChars);
    expect(flushStreamSmoothing(updated, 20, adapter).displayedItems).toBe(updated.targetItems);
  });

  it("reconciles replacements at a grapheme-safe common prefix", () => {
    const initialTarget: Item[] = [{ id: "text", kind: "text", text: "Hello 👨‍👩‍👧‍👦 world" }];
    let state = createStreamSmoothingState(initialTarget, { isStreaming: true, nowMs: 0 }, adapter);
    const replacement: Item[] = [{ id: "text", kind: "text", text: "Hello 👨‍👩‍👧‍👦 there" }];
    state = updateStreamSmoothingTarget(
      state,
      replacement,
      { isStreaming: true, nowMs: 100 },
      adapter,
    );
    const displayed = state.displayedItems[0];

    expect(displayed?.kind === "text" ? displayed.text : "").toBe("Hello 👨‍👩‍👧‍👦 ");
  });

  it("produces comparable elapsed-time playback across frame rates", () => {
    const target: Item[] = [{ id: "text", kind: "text", text: "x".repeat(300) }];
    const at60 = advanceForFrameRate(target, 60);
    const at120 = advanceForFrameRate(target, 120);

    expect(Math.abs(at60 - at120)).toBeLessThanOrEqual(6);
  });

  it("reports draining until target and display are identical", () => {
    const target: Item[] = [{ id: "text", kind: "text", text: "Completion tail" }];
    let state = createStreamSmoothingState<Item>([], { isStreaming: true, nowMs: 0 }, adapter);
    state = updateStreamSmoothingTarget(state, target, { isStreaming: true, nowMs: 0 }, adapter);
    state = updateStreamSmoothingTarget(state, target, { isStreaming: false, nowMs: 100 }, adapter);
    expect(getStreamSmoothingSnapshot(state, adapter).isDraining).toBe(true);

    for (let now = 117; now <= 900; now += 17) {
      state = advanceStreamSmoothing(state, now, adapter);
    }
    const snapshot = getStreamSmoothingSnapshot(state, adapter);
    expect(snapshot.items).toBe(state.targetItems);
    expect(snapshot.isDraining).toBe(false);
  });

  it("preserves an active drain across repeated non-streaming target updates", () => {
    const target: Item[] = [{ id: "text", kind: "text", text: "Completion tail" }];
    let state = createStreamSmoothingState<Item>([], { isStreaming: true, nowMs: 0 }, adapter);
    state = updateStreamSmoothingTarget(state, target, { isStreaming: true, nowMs: 0 }, adapter);
    state = updateStreamSmoothingTarget(state, target, { isStreaming: false, nowMs: 100 }, adapter);
    const displayedBeforeRerender = state.displayedItems;

    state = updateStreamSmoothingTarget(
      state,
      [...target],
      { isStreaming: false, nowMs: 120 },
      adapter,
    );

    expect(state.displayedItems).toEqual(displayedBeforeRerender);
    expect(state.displayedItems).not.toBe(state.targetItems);
    expect(getStreamSmoothingSnapshot(state, adapter).isDraining).toBe(true);
  });

  it("preserves already-displayed items when an earlier item is inserted by key", () => {
    const initial: Item[] = [
      { id: "intro", kind: "text", text: "Hello" },
      { id: "body", kind: "text", text: "Already shown" },
    ];
    let state = createStreamSmoothingState(initial, { isStreaming: true, nowMs: 0 }, adapter);
    const inserted: Item[] = [
      { id: "intro", kind: "text", text: "Hello" },
      { id: "tool_1", kind: "tool", status: "done" },
      { id: "body", kind: "text", text: "Already shown and growing" },
    ];

    state = updateStreamSmoothingTarget(state, inserted, { isStreaming: true, nowMs: 50 }, adapter);

    expect(state.displayedItems).toEqual([
      { id: "intro", kind: "text", text: "Hello" },
      { id: "tool_1", kind: "tool", status: "done" },
      { id: "body", kind: "text", text: "Already shown" },
    ]);
  });

  it("stops reconciliation at a partially revealed text item when it grows", () => {
    const initial: Item[] = [
      { id: "first", kind: "text", text: "Hello" },
      { id: "second", kind: "text", text: "World" },
    ];
    let state = createStreamSmoothingState(initial, { isStreaming: true, nowMs: 0 }, adapter);
    const updated: Item[] = [
      { id: "first", kind: "text", text: "Hello there" },
      { id: "second", kind: "text", text: "World" },
    ];

    state = updateStreamSmoothingTarget(state, updated, { isStreaming: true, nowMs: 50 }, adapter);

    expect(state.displayedItems).toEqual([{ id: "first", kind: "text", text: "Hello" }]);
  });
});

function advanceForFrameRate(target: Item[], framesPerSecond: number): number {
  let state = createStreamSmoothingState<Item>([], { isStreaming: true, nowMs: 0 }, adapter);
  state = updateStreamSmoothingTarget(state, target, { isStreaming: true, nowMs: 0 }, adapter);
  const frameDuration = 1_000 / framesPerSecond;
  for (let now = frameDuration; now <= 500; now += frameDuration) {
    if (now - state.lastAdvanceAtMs + 0.5 < 1_000 / streamSmoothingConfig.maxCommitFps) {
      continue;
    }

    state = advanceStreamSmoothing(state, now, adapter);
  }
  const first = state.displayedItems[0];
  return first?.kind === "text" ? first.text.length : 0;
}
