// @vitest-environment happy-dom

import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioConfig } from "../src/types";
import { usePipelines } from "../src/ui/app/modules/pipelines/use-pipelines";

const pipelines = [
  { id: "alpha", name: "Alpha" },
  { id: "beta", name: "Beta" },
] as unknown as StudioConfig["pipelines"];

function detailResponse(id: string, topic: string): Response {
  return new Response(
    JSON.stringify({ id, name: id, nodes: [], metadata: { sampleInput: { topic } } }),
    { status: 200 },
  );
}

describe("usePipelines", () => {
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

  it("switches the run input as soon as another pipeline is selected", async () => {
    let releaseBeta: (() => void) | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);

        if (url === "/pipelines/alpha") {
          return detailResponse("alpha", "alpha");
        }

        if (url === "/pipelines/beta") {
          await new Promise<void>((resolve) => {
            releaseBeta = resolve;
          });
          return detailResponse("beta", "beta");
        }

        return new Response(JSON.stringify({ logs: [], runs: [] }), { status: 200 });
      }),
    );
    const state: { controller?: ReturnType<typeof usePipelines> } = {};
    const noop = vi.fn();

    function Harness() {
      const controller = usePipelines({
        active: true,
        enabled: true,
        pipelines,
        onError: noop,
        onStatus: noop,
      });
      useEffect(() => {
        state.controller = controller;
      }, [controller]);
      return null;
    }

    await act(async () => root.render(<Harness />));
    expect(state.controller?.pipelineRunInput).toContain('"alpha"');

    act(() => state.controller?.setPipelineRunInput('{"topic":"alpha edited"}'));
    await act(async () => state.controller?.selectPipeline("beta"));

    expect(state.controller?.selectedPipelineId).toBe("beta");
    expect(state.controller?.pipelineRunInput).not.toContain("alpha");

    act(() => state.controller?.setPipelineRunInput('{"topic":"beta draft"}'));
    await act(async () => releaseBeta?.());

    expect(state.controller?.pipelineRunInput).toBe('{"topic":"beta draft"}');

    await act(async () => state.controller?.selectPipeline("alpha"));
    expect(state.controller?.pipelineRunInput).toBe('{"topic":"alpha edited"}');
  });
});
