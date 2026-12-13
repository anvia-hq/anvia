// @vitest-environment happy-dom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ResponseMetricsTooltip,
  TranscriptItem,
} from "../src/ui/app/modules/playground/transcript-item";
import { describeRunError } from "../src/ui/app/app-errors";

describe("TranscriptItem response actions", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render(element: ReactNode): string {
    act(() => root.render(element));
    return container.innerHTML;
  }

  it("renders assistant copy, metrics, and trace icon actions", () => {
    const html = render(
      <TranscriptItem
        isFinalResponse
        entry={{
          entryId: 1,
          kind: "message",
          role: "assistant",
          text: "Answer",
          traceId: "trace_1",
        }}
        metrics={{
          durationMs: 1_200,
          usage: {
            inputTokens: 10,
            outputTokens: 20,
            totalTokens: 30,
            cachedInputTokens: 0,
            cacheCreationInputTokens: 0,
          },
          context: {
            segments: [
              { id: "instructions", label: "System prompt", tokens: 900, items: 1 },
              { id: "mcpTools", label: "MCP tools", tokens: 300, items: 4 },
            ],
            totalTokens: 1_200,
            reportedInputTokens: 1_200,
          },
        }}
        decidingApprovals={new Set()}
        answeringQuestions={new Set()}
        onApprovalDecision={vi.fn()}
        onQuestionAnswer={vi.fn()}
        onOpenTrace={vi.fn()}
      />,
    );

    expect(html).toContain('aria-label="Copy response"');
    expect(html).toContain('aria-label="Response metrics"');
    expect(html).toContain('aria-label="Open trace trace_1"');
    expect(html).toContain("Finished - 1s");
    expect(html.indexOf("Answer")).toBeLessThan(html.indexOf("Copy response"));
    expect(html.indexOf("Copy response")).toBeLessThan(html.indexOf("Response metrics"));
    expect(html.indexOf("Response metrics")).toBeLessThan(html.indexOf("Open trace trace_1"));
    expect(html.indexOf("Open trace trace_1")).toBeLessThan(html.indexOf("Finished - 1s"));
  });

  it("renders usage, cache and context details in the metrics popover content", () => {
    const html = render(
      <ResponseMetricsTooltip
        metrics={{
          durationMs: 2_000,
          usage: {
            inputTokens: 100,
            outputTokens: 20,
            totalTokens: 120,
            cachedInputTokens: 60,
            cacheCreationInputTokens: 10,
          },
          context: {
            segments: [
              { id: "instructions", label: "System prompt", tokens: 900, items: 1 },
              { id: "mcpTools", label: "MCP tools", tokens: 300, items: 4 },
            ],
            totalTokens: 1_200,
            reportedInputTokens: 1_200,
          },
        }}
      />,
    );

    expect(html).toContain("120 tokens");
    expect(html).toContain("Unavailable");
    expect(html).toContain("Uncached input");
    expect(html).toContain("Cache hit rate");
    expect(html).toContain("60.0%");
    expect(html).toContain("10 tok/s");
    expect(html).toContain("1,200 tokens");
    expect(html).toContain("MCP tools");
  });

  it.each([
    { isFinalResponse: false, live: false },
    { isFinalResponse: true, live: true },
  ])("hides actions for intermediate or streaming responses: %j", (state) => {
    const html = render(
      <TranscriptItem
        {...state}
        entry={{
          entryId: 1,
          kind: "message",
          role: "assistant",
          text: "Checking now",
          traceId: "trace_1",
        }}
        metrics={{ durationMs: 100, usage: { totalTokens: 10 } }}
        decidingApprovals={new Set()}
        answeringQuestions={new Set()}
        onApprovalDecision={vi.fn()}
        onQuestionAnswer={vi.fn()}
        onOpenTrace={vi.fn()}
      />,
    );
    expect(container.textContent).toContain("Checking now");
    expect(html).not.toContain('aria-label="Copy response"');
    expect(html).not.toContain('aria-label="Response metrics"');
    expect(html).not.toContain('aria-label="Open trace trace_1"');
    expect(html).not.toContain("Finished");
  });

  it("renders a persisted timer without response text or actions", () => {
    const html = render(
      <TranscriptItem
        isFinalResponse
        entry={{
          entryId: 1,
          kind: "message",
          role: "assistant",
          text: "",
          durationMs: 65_000,
        }}
        decidingApprovals={new Set()}
        answeringQuestions={new Set()}
        onApprovalDecision={vi.fn()}
        onQuestionAnswer={vi.fn()}
        onOpenTrace={vi.fn()}
      />,
    );

    expect(html).toContain("Finished - 1m 5s");
    expect(html).not.toContain('aria-label="Copy response"');
    expect(html).not.toContain('aria-label="Response metrics"');
  });

  it("renders a serialized run error as a readable heading and message", () => {
    const html = render(
      <TranscriptItem
        isFinalResponse
        entry={{
          entryId: 1,
          kind: "message",
          role: "assistant",
          tone: "error",
          text: '{"name":"MaxTurnsError","message":"Reached max turn limit: 12"}',
        }}
        decidingApprovals={new Set()}
        answeringQuestions={new Set()}
        onApprovalDecision={vi.fn()}
        onQuestionAnswer={vi.fn()}
        onOpenTrace={vi.fn()}
      />,
    );

    expect(html).toContain("Max turns error");
    expect(html).toContain("Reached max turn limit: 12");
    expect(html).not.toContain("MaxTurnsError");
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("renders a single pending thinking status", () => {
    const html = render(
      <TranscriptItem
        isFinalResponse
        entry={{
          entryId: 1,
          kind: "message",
          role: "assistant",
          text: "",
          tone: "pending",
        }}
        decidingApprovals={new Set()}
        answeringQuestions={new Set()}
        onApprovalDecision={vi.fn()}
        onQuestionAnswer={vi.fn()}
        onOpenTrace={vi.fn()}
      />,
    );

    expect(html).toContain('aria-label="Assistant is thinking"');
  });

  it("renders a compact tool disclosure and toggles its payload", () => {
    const html = render(
      <TranscriptItem
        isFinalResponse
        entry={{
          entryId: 4,
          kind: "tool",
          toolName: "search_docs",
          args: '{"query":"typography"}',
          result: "Found 3 results",
        }}
        decidingApprovals={new Set()}
        answeringQuestions={new Set()}
        onApprovalDecision={vi.fn()}
        onQuestionAnswer={vi.fn()}
        onOpenTrace={vi.fn()}
      />,
    );

    expect(html).toContain('aria-label="Expand search_docs tool call"');
    expect(html).toContain("search_docs");
    expect(html).toContain('data-entry-kind="tool"');
    expect(html).toContain("query");
    expect(html).toContain("typography");
    expect(html).not.toContain("&quot;typography");
    expect(html).not.toContain("\\");

    const toggle = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Expand search_docs tool call"]',
    );
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    act(() => toggle?.click());
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("Input");
    expect(container.textContent).toContain("Output");
  });

  it("renders pending approval tool calls expanded", () => {
    const html = render(
      <TranscriptItem
        isFinalResponse
        entry={{
          entryId: 5,
          kind: "tool",
          toolName: "write_file",
          args: '{"path":"notes.md"}',
          approval: {
            id: "approval-1",
            status: "pending",
            requestedAt: "2026-08-12T00:00:00.000Z",
          },
        }}
        decidingApprovals={new Set()}
        answeringQuestions={new Set()}
        onApprovalDecision={vi.fn()}
        onQuestionAnswer={vi.fn()}
        onOpenTrace={vi.fn()}
      />,
    );

    expect(html).toContain('aria-label="Collapse write_file tool call"');
    expect(html).toContain("Input");
  });

  it.each([
    ["rejected", "Rejected"],
    ["timed_out", "Timed out"],
  ] as const)("renders terminal %s approvals without a running status", (status, label) => {
    const html = render(
      <TranscriptItem
        isFinalResponse
        entry={{
          entryId: 6,
          kind: "tool",
          toolName: "write_file",
          approval: {
            id: "approval-1",
            status,
            requestedAt: "2026-08-12T00:00:00.000Z",
          },
        }}
        decidingApprovals={new Set()}
        answeringQuestions={new Set()}
        onApprovalDecision={vi.fn()}
        onQuestionAnswer={vi.fn()}
        onOpenTrace={vi.fn()}
      />,
    );

    expect(html).toContain(label);
    expect(html).not.toContain("Running");
  });

  it("does not advertise disclosure for a payload-less tool call", () => {
    const html = render(
      <TranscriptItem
        isFinalResponse
        entry={{ entryId: 7, kind: "tool", toolName: "lookup" }}
        decidingApprovals={new Set()}
        answeringQuestions={new Set()}
        onApprovalDecision={vi.fn()}
        onQuestionAnswer={vi.fn()}
        onOpenTrace={vi.fn()}
      />,
    );

    expect(html).not.toContain("Running");
    const toggle = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Expand lookup tool call"]',
    );
    expect(toggle).not.toBeNull();
    expect(toggle?.hasAttribute("aria-expanded")).toBe(false);
  });

  it("shows running only for the live tool call", () => {
    const html = render(
      <TranscriptItem
        isFinalResponse
        entry={{ entryId: 8, kind: "tool", toolName: "browser_navigate" }}
        live
        decidingApprovals={new Set()}
        answeringQuestions={new Set()}
        onApprovalDecision={vi.fn()}
        onQuestionAnswer={vi.fn()}
        onOpenTrace={vi.fn()}
      />,
    );

    expect(html).toContain("Running");
  });

  it("renders generative UI tools expanded by default with a Rendered/Raw toggle", () => {
    render(
      <TranscriptItem
        isFinalResponse
        entry={{
          entryId: 9,
          kind: "tool",
          toolName: "show_chart",
          args: JSON.stringify({
            kind: "bar",
            title: "Signups",
            labels: ["Jan", "Feb"],
            series: [{ label: "Users", values: [10, 20] }],
          }),
          result: "Rendered to the user.",
        }}
        decidingApprovals={new Set()}
        answeringQuestions={new Set()}
        onApprovalDecision={vi.fn()}
        onQuestionAnswer={vi.fn()}
        onOpenTrace={vi.fn()}
      />,
    );

    expect(container.querySelector('[data-ui-component="chart"]')).not.toBeNull();
    expect(container.textContent).toContain("Signups");

    const buttons = Array.from(container.querySelectorAll("button"));
    const rawButton = buttons.find((button) => button.textContent?.trim() === "Raw");
    expect(rawButton).toBeDefined();

    act(() => {
      rawButton?.click();
    });

    expect(container.querySelector('[data-ui-component="chart"]')).toBeNull();
    expect(container.textContent).toContain("Input");
    expect(container.textContent).toContain("Output");
  });

  it("renders compose_ui tool calls with Studio layout overrides", () => {
    render(
      <TranscriptItem
        isFinalResponse
        entry={{
          entryId: 17,
          kind: "tool",
          toolName: "compose_ui",
          args: JSON.stringify({
            rootId: "root",
            data: { arr: "$1.2M" },
            nodes: [
              { id: "root", kind: "card", title: "Revenue", childIds: ["m1", "b1"] },
              { id: "m1", kind: "metric", label: "ARR", value: { $path: "/arr" } },
              { id: "b1", kind: "badge", text: "On track", tone: "success" },
            ],
          }),
          result: "Rendered to the user.",
        }}
        decidingApprovals={new Set()}
        answeringQuestions={new Set()}
        onApprovalDecision={vi.fn()}
        onQuestionAnswer={vi.fn()}
        onOpenTrace={vi.fn()}
      />,
    );

    expect(container.textContent).toContain("Revenue");
    expect(container.textContent).toContain("ARR");
    expect(container.textContent).toContain("$1.2M");
    expect(container.textContent).toContain("On track");
  });
});

describe("describeRunError", () => {
  it("falls back to the raw text for plain messages", () => {
    expect(describeRunError("Authentication required")).toEqual({
      title: "Run failed",
      message: "Authentication required",
    });
    expect(describeRunError('{"message":"boom"}')).toEqual({
      title: "Run failed",
      message: "boom",
    });
  });
});
