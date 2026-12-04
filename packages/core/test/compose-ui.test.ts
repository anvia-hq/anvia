import { describe, expect, it } from "vitest";
import {
  createComposeUITool,
  DEFAULT_UI_TOOL_ACKNOWLEDGEMENT,
  defineComposeUITool,
  defineUITool,
  showChart,
  showTable,
  validateComposedUITree,
} from "../src/ui/index";
import { z } from "zod";

describe("Level 2 compose_ui (@anvia/core/ui)", () => {
  const composeUI = defineComposeUITool({
    components: [showChart, showTable],
    maxDepth: 4,
    maxNodes: 10,
  });

  it("validates a valid flat ID-referenced tree with layout and component nodes", async () => {
    const valid = {
      rootId: "root",
      nodes: [
        {
          id: "root",
          kind: "stack" as const,
          direction: "vertical" as const,
          childIds: ["hdr", "grid"],
        },
        { id: "hdr", kind: "text" as const, text: "Q1 Summary", variant: "heading" as const },
        { id: "grid", kind: "grid" as const, columns: 2 as const, childIds: ["c1", "c2"] },
        {
          id: "c1",
          kind: "card" as const,
          title: "Signups",
          childIds: ["chart1"],
        },
        {
          id: "chart1",
          kind: "show_chart" as const,
          props: {
            kind: "bar" as const,
            title: "Signups",
            series: [{ label: "Users", values: [10, 20] }],
          },
        },
        {
          id: "c2",
          kind: "show_table" as const,
          props: {
            columns: [{ key: "region", label: "Region" }],
            rows: [{ region: "APAC" }],
          },
        },
      ],
    };

    const parsed = composeUI.inputSchema.safeParse(valid);
    expect(parsed.success).toBe(true);

    const tool = createComposeUITool(composeUI);
    expect(await tool.call(valid)).toBe(DEFAULT_UI_TOOL_ACKNOWLEDGEMENT);
  });

  it("rejects duplicate IDs, missing rootId, missing childIds, cycles, and depth/node caps", () => {
    expect(
      validateComposedUITree({
        rootId: "missing",
        nodes: [{ id: "n1" }],
      }),
    ).toContain("does not match any node");

    expect(
      validateComposedUITree({
        rootId: "n1",
        nodes: [{ id: "n1" }, { id: "n1" }],
      }),
    ).toContain("Duplicate composed UI node id");

    expect(
      validateComposedUITree({
        rootId: "n1",
        nodes: [{ id: "n1", childIds: ["missing-child"] }],
      }),
    ).toContain("does not exist");

    expect(
      validateComposedUITree({
        rootId: "n1",
        nodes: [
          { id: "n1", childIds: ["n2"] },
          { id: "n2", childIds: ["n1"] },
        ],
      }),
    ).toContain("cycle");

    expect(
      validateComposedUITree(
        {
          rootId: "n1",
          nodes: [
            { id: "n1", childIds: ["n2"] },
            { id: "n2", childIds: ["n3"] },
            { id: "n3", childIds: [] },
          ],
        },
        { maxDepth: 2 },
      ),
    ).toContain("exceeds maximum depth");

    expect(
      validateComposedUITree(
        {
          rootId: "n1",
          nodes: [{ id: "n1" }, { id: "n2" }, { id: "n3" }],
        },
        { maxNodes: 2 },
      ),
    ).toContain("exceeds maximum node count");
  });

  it("rejects empty nodes, duplicate/shared childIds, and invalid component props", () => {
    expect(
      validateComposedUITree({
        rootId: "n1",
        nodes: [],
      }),
    ).toContain("at least one node");

    expect(
      validateComposedUITree({
        rootId: "root",
        nodes: [
          { id: "root", childIds: ["shared", "shared"] },
          { id: "shared", childIds: [] },
        ],
      }),
    ).toContain("referenced multiple times");

    const badProps = composeUI.inputSchema.safeParse({
      rootId: "c1",
      nodes: [
        {
          id: "c1",
          kind: "show_chart",
          props: { kind: "pie", title: "Bad", series: [] },
        },
      ],
    });
    expect(badProps.success).toBe(false);
  });

  it("rejects reserved layout names or duplicate components in defineComposeUITool", () => {
    const stackClash = defineUITool({
      name: "stack",
      description: "Conflicts with layout.",
      inputSchema: z.object({ a: z.string() }),
    });

    expect(() => defineComposeUITool({ components: [stackClash] })).toThrow(
      "conflicts with a layout primitive",
    );

    expect(() => defineComposeUITool({ components: [showChart, showChart] })).toThrow(
      'Duplicate composed UI component "show_chart"',
    );
  });
});
