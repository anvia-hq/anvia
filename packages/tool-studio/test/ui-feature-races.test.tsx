// @vitest-environment happy-dom

import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioAgentToolsSummary, StudioTrace } from "../src/types";
import { ToolsContainer } from "../src/ui/app/modules/inspectors/inspectors-containers";
import { SchemaArgumentEditor } from "../src/ui/app/modules/tools/schema-argument-editor";
import { ToolsPage } from "../src/ui/app/modules/tools/tools-page";
import { useTraces } from "../src/ui/app/modules/tracing/use-traces";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeTrace(id: string, sessionId: string, startedAt: string): StudioTrace {
  return {
    id,
    sessionId,
    name: `trace-${id}`,
    status: "success",
    startedAt,
    observationCount: 0,
    observations: [],
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Studio UI feature race & editor fixes", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("preserves -0.x numeric drafts and does not splice array items when cleared", () => {
    const schema = {
      type: "object",
      properties: {
        delta: { type: "number" },
        scores: { type: "array", items: { type: "number" } },
      },
    };
    const latest = { value: JSON.stringify({ delta: 0, scores: [10, 20] }, null, 2) };

    function Harness() {
      const [value, setValue] = useState(latest.value);
      return (
        <SchemaArgumentEditor
          schema={schema}
          value={value}
          onChange={(next) => {
            latest.value = next;
            setValue(next);
          }}
        />
      );
    }

    act(() => root.render(<Harness />));

    const numberInputs = Array.from(
      container.querySelectorAll<HTMLInputElement>("input[type='text']"),
    );
    expect(numberInputs.length).toBeGreaterThanOrEqual(3);

    const deltaInput = numberInputs[0]!;
    act(() => setInputValue(deltaInput, "-0."));
    expect(deltaInput.value).toBe("-0.");
    act(() => setInputValue(deltaInput, "-0.0"));
    expect(deltaInput.value).toBe("-0.0");
    act(() => setInputValue(deltaInput, "-0.05"));
    expect(deltaInput.value).toBe("-0.05");
    expect(JSON.parse(latest.value).delta).toBe(-0.05);

    const firstScoreInput = numberInputs[1]!;
    act(() => setInputValue(firstScoreInput, ""));
    expect(JSON.parse(latest.value).scores).toEqual([10, 20]);
  });

  it("does not refetch trace list when selecting a loaded trace and drops stale loadTraces responses", async () => {
    const firstList = deferred<Response>();
    const sessionList = deferred<Response>();
    const fetchMock = vi.fn((input: string | URL | Request) => {
      const url = String(input);

      if (url.includes("sessionId=sess_2")) {
        return sessionList.promise;
      }

      return firstList.promise;
    });
    vi.stubGlobal("fetch", fetchMock);

    const state: { controller?: ReturnType<typeof useTraces> } = {};
    const onError = vi.fn();
    const onNavigateTracing = vi.fn();
    const onOpenTrace = vi.fn();
    const onOpenTraceIndex = vi.fn();
    const onOpenTraceSession = vi.fn();

    function Harness() {
      const traces = useTraces({
        activePage: "tracing",
        enabled: true,
        initialTraceId: "",
        initialTraceSessionId: undefined,
        onError,
        onNavigateTracing,
        onOpenTrace,
        onOpenTraceIndex,
        onOpenTraceSession,
      });
      useEffect(() => {
        state.controller = traces;
      }, [traces]);
      return null;
    }

    act(() => root.render(<Harness />));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    let sessionPromise!: Promise<void>;
    act(() => {
      sessionPromise = state.controller!.showSessionTraces("sess_2");
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      sessionList.resolve(
        jsonResponse({ traces: [makeTrace("trace_sess", "sess_2", "2026-06-20T12:00:00.000Z")] }),
      );
      await sessionPromise;
    });

    expect(state.controller!.traces.map((trace) => trace.id)).toEqual(["trace_sess"]);
    expect(state.controller!.traceSessionDetailId).toBe("sess_2");

    await act(async () => {
      firstList.resolve(
        jsonResponse({
          traces: [
            makeTrace("trace_old_1", "sess_1", "2026-06-20T11:00:00.000Z"),
            makeTrace("trace_old_2", "sess_1", "2026-06-20T11:05:00.000Z"),
          ],
        }),
      );
      await Promise.resolve();
    });

    expect(state.controller!.traces.map((trace) => trace.id)).toEqual(["trace_sess"]);
    expect(state.controller!.traceSessionDetailId).toBe("sess_2");

    const loadedList = [
      makeTrace("trace_a", "sess_a", "2026-06-20T12:00:00.000Z"),
      makeTrace("trace_b", "sess_a", "2026-06-20T12:05:00.000Z"),
    ];
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({ traces: loadedList })));

    await act(async () => {
      await state.controller!.loadTraces();
    });
    act(() => {
      state.controller!.setTraceLocation("trace_a", undefined);
    });
    const callsBeforeSelect = fetchMock.mock.calls.length;

    await act(async () => {
      state.controller!.selectTrace("trace_b");
      await Promise.resolve();
    });

    expect(fetchMock.mock.calls.length).toBe(callsBeforeSelect);

    const lateSession = deferred<Response>();
    fetchMock.mockImplementation(() => lateSession.promise);
    onNavigateTracing.mockClear();
    onOpenTraceSession.mockClear();

    let cancelledSessionPromise!: Promise<void>;
    act(() => {
      cancelledSessionPromise = state.controller!.showSessionTraces("sess_late");
      state.controller!.clearTraceSelection({ cancelPending: true });
    });

    await act(async () => {
      lateSession.resolve(
        jsonResponse({
          traces: [makeTrace("trace_late", "sess_late", "2026-06-20T12:10:00.000Z")],
        }),
      );
      await cancelledSessionPromise;
    });

    expect(onNavigateTracing).not.toHaveBeenCalled();
    expect(onOpenTraceSession).not.toHaveBeenCalled();
  });

  it("resets tool arguments when switching tools and avoids duplicate fetches in ToolsContainer", async () => {
    const summary: StudioAgentToolsSummary = {
      agentId: "agent_a",
      tools: [
        {
          agentId: "agent_a",
          name: "alpha",
          description: "Alpha tool",
          source: "static",
          approval: { required: false },
          parameters: {
            type: "object",
            properties: { query: { type: "string" } },
          },
        },
        {
          agentId: "agent_a",
          name: "beta",
          description: "Beta tool",
          source: "static",
          approval: { required: false },
          parameters: {
            type: "object",
            properties: { limit: { type: "number" } },
          },
        },
      ],
    };

    act(() =>
      root.render(
        <ToolsPage
          agents={[{ id: "agent_a", name: "Agent A", quickPrompts: [] }]}
          selectedAgentId="agent_a"
          summary={summary}
          enabled={true}
          loading={false}
          onSelectAgent={vi.fn()}
        />,
      ),
    );

    const queryInput = container.querySelector<HTMLInputElement>("input[type='text']");
    expect(queryInput).not.toBeNull();
    act(() => setInputValue(queryInput!, "hello"));
    expect(queryInput!.value).toBe("hello");

    const betaRow = Array.from(container.querySelectorAll("aside li")).find((row) =>
      row.textContent?.includes("beta"),
    );
    const betaButton = betaRow?.querySelector("button");
    expect(betaButton).toBeTruthy();
    act(() => betaButton!.click());

    const jsonButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "JSON",
    );
    expect(jsonButton).toBeDefined();
    act(() => jsonButton!.click());

    const textarea = container.querySelector<HTMLTextAreaElement>("textarea");
    expect(textarea?.value).toBe("{}");

    const fetchMock = vi.fn((_input: string | URL | Request) =>
      Promise.resolve(jsonResponse(summary)),
    );
    vi.stubGlobal("fetch", fetchMock);

    act(() =>
      root.render(
        <ToolsContainer
          active={true}
          agents={[
            { id: "agent_a", name: "Agent A", quickPrompts: [] },
            { id: "agent_b", name: "Agent B", quickPrompts: [] },
          ]}
          enabled={true}
          selectedAgentId="agent_a"
          onError={vi.fn()}
        />,
      ),
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/agents/agent_a/tools");
  });
  it("resets the tool origin filter when the agent changes", () => {
    const tool = (agentId: string, name: string, source: "static" | "dynamic") => ({
      agentId,
      name,
      description: `${name} tool`,
      source,
      approval: { required: false },
      parameters: { type: "object", properties: {} },
    });
    const agents = [
      { id: "agent_a", name: "Agent A", quickPrompts: [] },
      { id: "agent_b", name: "Agent B", quickPrompts: [] },
    ];
    const render = (selectedAgentId: string, summary: StudioAgentToolsSummary) =>
      act(() =>
        root.render(
          <ToolsPage
            agents={agents}
            selectedAgentId={selectedAgentId}
            summary={summary}
            enabled={true}
            loading={false}
            onSelectAgent={() => {}}
          />,
        ),
      );

    render("agent_a", {
      agentId: "agent_a",
      tools: [tool("agent_a", "alpha", "dynamic"), tool("agent_a", "beta", "static")],
    } as StudioAgentToolsSummary);
    const dynamicFilter = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.startsWith("Dynamic"),
    );
    act(() => dynamicFilter?.click());
    expect(container.querySelector("aside li")?.textContent).toContain("alpha");

    render("agent_b", {
      agentId: "agent_b",
      tools: [tool("agent_b", "gamma", "static")],
    } as StudioAgentToolsSummary);
    expect(container.querySelector("aside li")?.textContent).toContain("gamma");
  });
});
