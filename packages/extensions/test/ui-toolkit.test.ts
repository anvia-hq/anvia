import { DEFAULT_UI_TOOL_ACKNOWLEDGEMENT } from "@anvia/core/ui";
import { describe, expect, it } from "vitest";
import { ui } from "../src/tools/ui/index";

describe("ui toolkit (@anvia/extensions/tools/ui)", () => {
  it("creates the ui toolkit with show_chart and show_table", async () => {
    const toolkit = ui();
    expect(toolkit.name).toBe("ui");
    expect(toolkit.instructions).toContain("show_chart");
    expect(toolkit.tools.map((tool) => tool.name)).toEqual(["show_chart", "show_table"]);

    const chartTool = toolkit.tools.find((tool) => tool.name === "show_chart");
    expect(chartTool).toBeDefined();
    const chartResult = await chartTool?.call({
      kind: "bar",
      title: "Signups",
      series: [{ label: "Users", values: [10, 20] }],
    });
    expect(chartResult).toBe(DEFAULT_UI_TOOL_ACKNOWLEDGEMENT);

    const tableTool = toolkit.tools.find((tool) => tool.name === "show_table");
    expect(tableTool).toBeDefined();
    const tableResult = await tableTool?.call({
      columns: [{ key: "name", label: "Name" }],
      rows: [{ name: "Alice" }],
    });
    expect(tableResult).toBe(DEFAULT_UI_TOOL_ACKNOWLEDGEMENT);
  });

  it("supports include/exclude ToolkitOptions and forwards timeoutMs", async () => {
    const chartOnly = ui({ include: ["show_chart"], timeoutMs: 1_000 });
    expect(chartOnly.tools.map((tool) => tool.name)).toEqual(["show_chart"]);
    expect(
      await chartOnly.tools[0]?.call({
        kind: "bar",
        title: "Signups",
        series: [{ label: "Users", values: [1] }],
      }),
    ).toBe(DEFAULT_UI_TOOL_ACKNOWLEDGEMENT);

    const tableOnly = ui({ exclude: ["show_chart"] });
    expect(tableOnly.tools.map((tool) => tool.name)).toEqual(["show_table"]);
  });

  it("includes compose_ui when compose option is enabled", async () => {
    const toolkit = ui({ compose: true });
    expect(toolkit.tools.map((tool) => tool.name)).toEqual([
      "show_chart",
      "show_table",
      "compose_ui",
    ]);
    expect(toolkit.instructions).toContain("compose_ui");

    const composeTool = toolkit.tools.find((tool) => tool.name === "compose_ui");
    expect(composeTool).toBeDefined();
    const result = await composeTool?.call({
      rootId: "n1",
      nodes: [{ id: "n1", kind: "text", text: "Summary" }],
    });
    expect(result).toBe(DEFAULT_UI_TOOL_ACKNOWLEDGEMENT);
  });
});
