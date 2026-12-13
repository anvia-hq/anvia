import { createUITool, DEFAULT_UI_TOOL_ACKNOWLEDGEMENT, defineUITool } from "@anvia/core/ui";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { withToolCache } from "../src/tools/cache";
import { withToolSummary } from "../src/tools/summary";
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

    const composeOnly = ui({ include: ["compose_ui"] });
    expect(composeOnly.tools.map((tool) => tool.name)).toEqual(["compose_ui"]);
  });

  it("preserves formatModelOutput across withToolCache and withToolSummary wrappers", async () => {
    const queryDef = defineUITool({
      name: "run_query",
      description: "Run query.",
      inputSchema: z.object({ sql: z.string() }),
      outputSchema: z.object({ rows: z.array(z.string()) }),
    });
    const baseTool = createUITool(queryDef, {
      handler: () => ({ rows: ["a", "b"] }),
      formatModelOutput: (output, args) => `${args.sql}: ${output.rows.length} rows`,
    });

    const cached = withToolCache(baseTool, { ttlMs: 1_000 });
    expect(cached.formatModelOutput?.({ rows: ["a", "b"] }, { sql: "SELECT 1" })).toBe(
      "SELECT 1: 2 rows",
    );

    const receivedKeys: string[] = [];
    const spyingTool = createUITool(queryDef, {
      handler: () => ({ rows: ["a", "b"] }),
      formatModelOutput: (output, args) => {
        receivedKeys.push(...Object.keys(args));
        return `${args.sql}: ${output.rows.length} rows`;
      },
    });
    const summarizedSpy = withToolSummary(spyingTool);
    await summarizedSpy.definition("");
    const parsedArgs = summarizedSpy.parseInput?.({ sql: "SELECT 1", summary: "Count rows" });
    expect(
      summarizedSpy.formatModelOutput?.(
        { rows: ["a", "b"] },
        parsedArgs as unknown as { sql: string },
      ),
    ).toBe("SELECT 1: 2 rows");
    expect(receivedKeys).toEqual(["sql"]);
  });
});
