import { describe, expect, it } from "vitest";
import {
  pipelineRunDisplayStatus,
  pipelineRunHeading,
} from "../src/ui/app/modules/pipelines/pipeline-run-status";

describe("pipelineRunDisplayStatus", () => {
  it("keeps a persisted running record as running after the UI stops streaming", () => {
    const status = pipelineRunDisplayStatus({
      running: false,
      record: { status: "running" },
      runError: "",
    });

    expect(status).toBe("running");
    expect(pipelineRunHeading(status)).toBe("Running");
  });

  it("prefers the persisted record over a stale stream error", () => {
    expect(
      pipelineRunDisplayStatus({ running: false, record: { status: "success" }, runError: "x" }),
    ).toBe("success");
  });

  it("falls back to the stream error when there is no record", () => {
    expect(pipelineRunDisplayStatus({ running: false, record: undefined, runError: "boom" })).toBe(
      "error",
    );
  });

  it("reports running while the UI stream is active", () => {
    expect(
      pipelineRunDisplayStatus({ running: true, record: { status: "error" }, runError: "" }),
    ).toBe("running");
  });
});
