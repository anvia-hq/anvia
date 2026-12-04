// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StudioBrowserView } from "../src/ui/app/modules/sandboxes/browser-view";

const noVnc = vi.hoisted(() => ({
  constructions: vi.fn(),
  disconnects: vi.fn(),
}));

vi.mock("@novnc/novnc", () => ({
  default: class FakeRfb extends EventTarget {
    scaleViewport = false;
    resizeSession = false;
    viewOnly = false;
    background = "";

    constructor(target: HTMLElement, url: string, options: unknown) {
      super();
      noVnc.constructions(target, url, options, this);
      queueMicrotask(() => this.dispatchEvent(new Event("connect")));
    }

    disconnect() {
      noVnc.disconnects();
    }

    sendCredentials() {}
  },
}));

describe("StudioBrowserView", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);

        if (url.endsWith("/control")) return jsonResponse({ mode: "agent" });

        if (url.endsWith("/connection")) {
          return jsonResponse({
            sandboxRef: "sandbox_ref",
            viewId: "desktop",
            protocol: "novnc",
            websocketPath: "/sandboxes/sandbox_ref/views/desktop/ws",
            authentication: { type: "password", password: "private-password" },
          });
        }

        return new Response(null, { status: 404 });
      }),
    );
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    noVnc.constructions.mockClear();
    noVnc.disconnects.mockClear();
    vi.unstubAllGlobals();
  });

  it("connects noVNC directly with Studio-owned credentials and renders no stock shell", async () => {
    act(() =>
      root.render(
        <StudioBrowserView
          sandboxRef="sandbox_ref"
          view={{ id: "desktop", label: "Browser", protocol: "novnc" }}
          onError={vi.fn()}
        />,
      ),
    );

    await act(async () => {
      await vi.waitFor(() => expect(noVnc.constructions).toHaveBeenCalledOnce());
    });
    expect(noVnc.constructions.mock.calls[0]?.[1]).toBe(
      "ws://localhost:3000/sandboxes/sandbox_ref/views/desktop/ws",
    );
    expect(noVnc.constructions.mock.calls[0]?.[2]).toEqual({
      credentials: { username: "", password: "private-password", target: "" },
    });
    expect(noVnc.constructions.mock.calls[0]?.[3].background).toBe("var(--background)");
    expect(container.textContent).not.toContain("private-password");
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("#noVNC_control_bar_anchor")).toBeNull();

    act(() =>
      root.render(
        <StudioBrowserView
          sandboxRef="sandbox_ref"
          view={{ id: "desktop", label: "Browser", protocol: "novnc" }}
          onError={vi.fn()}
        />,
      ),
    );
    expect(noVnc.constructions).toHaveBeenCalledOnce();
    expect(noVnc.disconnects).not.toHaveBeenCalled();
  });

  it("explains that the sandbox is not connected and names the view by its own label", async () => {
    const onError = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);

        if (url.endsWith("/control")) {
          return new Response(
            JSON.stringify({
              error: { code: "service_unavailable", message: "The sandbox is not connected." },
            }),
            { status: 503, headers: { "content-type": "application/json" } },
          );
        }

        return new Response(null, { status: 404 });
      }),
    );
    act(() =>
      root.render(
        <StudioBrowserView
          sandboxRef="sandbox_ref"
          view={{ id: "desktop", label: "Desktop", protocol: "novnc" }}
          onError={onError}
        />,
      ),
    );

    await vi.waitFor(() => expect(container.textContent).toContain("Sandbox not connected"));
    expect(container.textContent).toContain("Desktop will appear once it does");
    expect(container.textContent).not.toContain("Connecting to");
    expect(container.querySelector('[aria-label="Live Desktop view"]')).not.toBeNull();
    expect(onError.mock.calls.map(([error]) => String(error))).not.toContainEqual(
      expect.stringContaining("HTTP 503"),
    );
  });

  it("reconnects the viewer by itself once the sandbox becomes available", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let available = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);

        if (url.endsWith("/control")) {
          return available
            ? jsonResponse({ mode: "agent" })
            : new Response(
                JSON.stringify({
                  error: { code: "service_unavailable", message: "not connected" },
                }),
                { status: 503, headers: { "content-type": "application/json" } },
              );
        }

        if (url.endsWith("/connection")) {
          return jsonResponse({
            sandboxRef: "sandbox_ref",
            viewId: "desktop",
            protocol: "novnc",
            websocketPath: "/sandboxes/sandbox_ref/views/desktop/ws",
            authentication: { type: "none" },
          });
        }

        return new Response(null, { status: 404 });
      }),
    );

    try {
      act(() =>
        root.render(
          <StudioBrowserView
            sandboxRef="sandbox_ref"
            view={{ id: "desktop", label: "Desktop", protocol: "novnc" }}
            onError={vi.fn()}
          />,
        ),
      );
      await vi.waitFor(() => expect(noVnc.constructions).toHaveBeenCalledOnce());
      const firstViewer = noVnc.constructions.mock.calls[0]?.[3] as EventTarget;

      await act(async () => {
        firstViewer.dispatchEvent(
          Object.assign(new Event("disconnect"), { detail: { clean: false } }),
        );
      });
      await vi.waitFor(() => expect(container.textContent).toContain("Sandbox not connected"));

      available = true;
      await act(async () => {
        vi.advanceTimersByTime(5_000);
      });
      await vi.waitFor(() => expect(noVnc.constructions).toHaveBeenCalledTimes(2));
      expect(container.textContent).not.toContain("Sandbox not connected");
    } finally {
      vi.useRealTimers();
    }
  });

  it("applies the initial GET /control response on mount instead of dropping it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);

        if (url.endsWith("/control")) {
          return jsonResponse({ mode: "human", ownerId: "other-viewer" });
        }

        if (url.endsWith("/connection")) {
          return jsonResponse({
            sandboxRef: "sandbox_ref",
            viewId: "desktop",
            protocol: "novnc",
            websocketPath: "/sandboxes/sandbox_ref/views/desktop/ws",
          });
        }

        return new Response(null, { status: 404 });
      }),
    );

    act(() =>
      root.render(
        <StudioBrowserView
          sandboxRef="sandbox_ref"
          view={{ id: "desktop", label: "Browser", protocol: "novnc" }}
          onError={vi.fn()}
        />,
      ),
    );

    await vi.waitFor(async () => {
      await act(async () => {
        await Promise.resolve();
      });
      expect(container.textContent).toContain("In human control");
    });
  });
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });
}
