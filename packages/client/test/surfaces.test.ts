import { describe, expect, it } from "vitest";
import {
  A2UI_DATA_EVENT,
  agentToClientStream,
  ANVIA_UI_SURFACE_EVENT,
  applyClientStreamEventToSurfaces,
  createUICatalogMetadata,
  extractLiveUISurfaces,
  extractToolOutputsFromMessages,
  extractUISurfacesFromMessages,
  readUICatalogFromMetadata,
  type UIMessage,
} from "../src/index";

describe("UI surfaces and tool output bindings (@anvia/client)", () => {
  it("extracts completed tool outputs keyed by toolCallId", () => {
    const messages: UIMessage[] = [
      {
        id: "m1",
        role: "assistant",
        parts: [
          {
            id: "p1",
            type: "tool",
            toolName: "run_sql",
            toolCallId: "call_sql_1",
            state: "output-available",
            input: { query: "SELECT 1" },
            output: { rows: [{ region: "APAC", revenue: 42_000 }] },
          },
          {
            id: "p2",
            type: "tool",
            toolName: "pending_tool",
            toolCallId: "call_pending",
            state: "input-available",
            input: {},
          },
        ],
      },
    ];

    const outputs = extractToolOutputsFromMessages(messages);
    expect(outputs.size).toBe(1);
    expect(outputs.get("call_sql_1")).toEqual({ rows: [{ region: "APAC", revenue: 42_000 }] });
  });

  it("extracts and reduces mutable Anvia surfaces and A2UI surfaces from message data parts", () => {
    const messages: UIMessage[] = [
      {
        id: "m1",
        role: "assistant",
        parts: [
          {
            id: "d1",
            type: "data",
            name: ANVIA_UI_SURFACE_EVENT,
            data: {
              op: "create",
              surfaceId: "live-kpi",
              rootId: "root",
              nodes: [{ id: "root", kind: "metric", label: "Users", value: { $path: "/users" } }],
              data: { users: 10 },
            },
          },
          {
            id: "d2",
            type: "data",
            name: ANVIA_UI_SURFACE_EVENT,
            data: {
              op: "update_data",
              surfaceId: "live-kpi",
              path: "/users",
              value: 25,
            },
          },
          {
            id: "d3",
            type: "data",
            name: A2UI_DATA_EVENT,
            data: {
              createSurface: {
                surfaceId: "a2ui-card",
                rootId: "t1",
                components: [{ id: "t1", component: "Text", text: "From A2UI" }],
              },
            },
          },
        ],
      },
    ];

    const surfaces = extractUISurfacesFromMessages(messages);
    expect(surfaces.get("live-kpi")?.data).toEqual({ users: 25 });
    expect(surfaces.get("a2ui-card")?.nodes[0]).toMatchObject({
      id: "t1",
      kind: "text",
      text: "From A2UI",
    });
  });

  it("applies transient client stream data events to surfaces", () => {
    let surfaces = applyClientStreamEventToSurfaces(new Map(), {
      type: "data",
      runId: "run-1",
      name: ANVIA_UI_SURFACE_EVENT,
      transient: true,
      data: {
        op: "create",
        surfaceId: "progress",
        rootId: "t1",
        nodes: [{ id: "t1", kind: "text", text: { $path: "/step" } }],
        data: { step: "1/3" },
      },
    });

    surfaces = applyClientStreamEventToSurfaces(surfaces, {
      type: "data",
      runId: "run-1",
      name: ANVIA_UI_SURFACE_EVENT,
      transient: true,
      data: {
        op: "update_data",
        surfaceId: "progress",
        path: "/step",
        value: "3/3",
      },
    });

    expect(surfaces.get("progress")?.data).toEqual({ step: "3/3" });

    const unchanged = applyClientStreamEventToSurfaces(surfaces, {
      type: "text_delta",
      runId: "run-1",
      messageId: "m1",
      partId: "p1",
      delta: "hi",
    });
    expect(unchanged).toBe(surfaces);
  });

  it("ignores malformed or forbidden-pointer persisted surface payloads without crashing", () => {
    const messages: UIMessage[] = [
      {
        id: "m1",
        role: "assistant",
        parts: [
          {
            id: "d1",
            type: "data",
            name: ANVIA_UI_SURFACE_EVENT,
            data: { op: "update_data", surfaceId: "s1", path: "/__proto__/x", value: true },
          },
          {
            id: "d2",
            type: "data",
            name: A2UI_DATA_EVENT,
            data: { updateComponents: {} },
          },
        ],
      },
    ];

    expect(extractUISurfacesFromMessages(messages).size).toBe(0);
  });

  it("re-exports UI catalog metadata helpers", () => {
    const meta = createUICatalogMetadata({ tools: ["compose_ui"], surfaces: true });
    expect(readUICatalogFromMetadata(meta)).toEqual({ tools: ["compose_ui"], surfaces: true });
  });

  it("auto-forwards agent data events through agentToClientStream and merges live transient surfaces", async () => {
    const agentEvents = (async function* () {
      yield {
        type: "data" as const,
        turn: 1,
        name: ANVIA_UI_SURFACE_EVENT,
        transient: true,
        data: {
          op: "create",
          surfaceId: "live-sync",
          rootId: "t1",
          nodes: [{ id: "t1", kind: "text", text: { $path: "/status" } }],
          data: { status: "50%" },
        },
      };
    })();

    const clientEvents = [];
    for await (const ev of agentToClientStream({ events: agentEvents })) {
      clientEvents.push(ev);
    }

    const dataEvents = clientEvents.filter((ev) => ev.type === "data");
    expect(dataEvents).toHaveLength(1);
    expect(dataEvents[0]).toMatchObject({
      type: "data",
      name: ANVIA_UI_SURFACE_EVENT,
      transient: true,
    });

    const liveSurfaces = extractLiveUISurfaces([], clientEvents);
    expect(liveSurfaces.get("live-sync")?.data).toEqual({ status: "50%" });
  });

  it("preserves exact chronological order for mixed transient/persisted events and ignores child-scoped events", () => {
    const persistedUpdatePayload = {
      op: "update_data" as const,
      surfaceId: "job-1",
      path: "/status",
      value: "100%",
    };
    const persistedDeletePayload = {
      op: "delete" as const,
      surfaceId: "temp-1",
    };

    const messages: UIMessage[] = [
      {
        id: "m1",
        role: "assistant",
        parts: [
          {
            id: "d1",
            type: "data",
            name: ANVIA_UI_SURFACE_EVENT,
            data: persistedUpdatePayload,
          },
          {
            id: "d2",
            type: "data",
            name: ANVIA_UI_SURFACE_EVENT,
            data: persistedDeletePayload,
          },
        ],
      },
    ];

    const events = [
      {
        type: "data" as const,
        runId: "run-1",
        name: ANVIA_UI_SURFACE_EVENT,
        transient: true,
        data: {
          op: "create",
          surfaceId: "job-1",
          rootId: "t1",
          nodes: [{ id: "t1", kind: "text", text: { $path: "/status" } }],
          data: { status: "50%" },
        },
      },
      {
        type: "data" as const,
        runId: "run-1",
        name: ANVIA_UI_SURFACE_EVENT,
        data: persistedUpdatePayload,
      },
      {
        type: "data" as const,
        runId: "run-1",
        name: ANVIA_UI_SURFACE_EVENT,
        transient: true,
        data: {
          op: "create",
          surfaceId: "temp-1",
          rootId: "t1",
          nodes: [{ id: "t1", kind: "text", text: "Temp" }],
        },
      },
      {
        type: "data" as const,
        runId: "run-1",
        name: ANVIA_UI_SURFACE_EVENT,
        data: persistedDeletePayload,
      },
      {
        type: "data" as const,
        runId: "run-1",
        scope: { agentId: "child", parentRunId: "run-1", parentToolCallId: "call-child" },
        name: ANVIA_UI_SURFACE_EVENT,
        transient: true,
        data: {
          op: "create",
          surfaceId: "child-surface",
          rootId: "t1",
          nodes: [{ id: "t1", kind: "text", text: "Child" }],
        },
      },
    ];

    const surfaces = extractLiveUISurfaces(messages, events);
    expect(surfaces.get("job-1")?.data).toEqual({ status: "100%" });
    expect(surfaces.has("temp-1")).toBe(false);
    expect(surfaces.has("child-surface")).toBe(false);
  });
});
