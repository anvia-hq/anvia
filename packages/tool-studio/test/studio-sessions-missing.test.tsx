// @vitest-environment happy-dom

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStudioSessions } from "../src/ui/app/modules/sessions/use-studio-sessions";

describe("useStudioSessions", () => {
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

  it("clears the previous session when the requested one no longer exists", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).startsWith("/sessions?")
          ? new Response(JSON.stringify({ sessions: [] }), { status: 200 })
          : new Response("{}", { status: 404 }),
      ),
    );
    const state: { controller?: ReturnType<typeof useStudioSessions> } = {};
    const onSessionMissing = vi.fn();
    const noop = vi.fn();
    const selectedControls = {};
    const loadSessionTraceSummaries = async () => [];

    function Harness() {
      const sessions = useStudioSessions({
        activePage: "playground",
        currentAgentId: "support",
        enabled: true,
        loadSessionTraceSummaries,
        runState: "idle",
        selectedModelRef: "",
        selectedControls,
        onError: noop,
        onSessionCreated: noop,
        onSessionDeleted: noop,
        onSessionMissing,
        onSessionLoaded: noop,
        onStatus: noop,
      });
      useEffect(() => {
        state.controller = sessions;
      }, [sessions]);
      return null;
    }

    await act(async () => root.render(<Harness />));
    act(() => state.controller?.setSelectedSessionId("session_previous"));

    await act(async () => {
      await state.controller?.loadSession("session_deleted");
    });

    expect(onSessionMissing).toHaveBeenCalledWith("session_deleted");
    expect(state.controller?.selectedSessionId).toBe("");
    expect(state.controller?.missingSessionId).toBe("session_deleted");
  });
});
