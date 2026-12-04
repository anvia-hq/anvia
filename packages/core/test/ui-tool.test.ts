import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "tsdown";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import { createUITool, DEFAULT_UI_TOOL_ACKNOWLEDGEMENT, defineUITool } from "../src/ui/index";
import config, { sourceEntries } from "../tsdown.config";

const packageDir = fileURLToPath(new URL("../", import.meta.url));
const [sourceConfig] = config;

describe("ui tools (@anvia/core/ui)", () => {
  it("declares an immutable UI tool with literal name inference", () => {
    const showChart = defineUITool({
      name: "show_chart",
      description: "Show a chart to the user.",
      inputSchema: z.object({
        kind: z.enum(["line", "bar"]),
        title: z.string(),
      }),
      examples: [{ input: { kind: "bar", title: "Signups" } }],
    });

    expectTypeOf(showChart.name).toEqualTypeOf<"show_chart">();
    expect(Object.isFrozen(showChart)).toBe(true);
    expect(showChart.name).toBe("show_chart");
    expect(showChart.outputSchema).toBeUndefined();
  });

  it("rejects blank names or descriptions in defineUITool", () => {
    const schema = z.object({ title: z.string() });

    expect(() =>
      defineUITool({ name: "  ", description: "Valid description", inputSchema: schema }),
    ).toThrow("UI tool name must be a non-empty string.");

    expect(() =>
      defineUITool({ name: "show_card", description: " ", inputSchema: schema }),
    ).toThrow('UI tool "show_card" description must be a non-empty string.');
  });

  it("builds a display-only tool with a default steering acknowledgement handler", async () => {
    const showChart = defineUITool({
      name: "show_chart",
      description: "Show a chart.",
      inputSchema: z.object({ title: z.string() }),
      examples: [{ input: { title: "Revenue" } }],
    });

    const tool = createUITool(showChart);
    expect(tool.name).toBe("show_chart");
    expect(tool.definition("")).toEqual({
      name: "show_chart",
      description: 'Show a chart.\n\nExamples:\n- show_chart({"title":"Revenue"})',
      parameters: {
        type: "object",
        properties: { title: { type: "string" } },
        required: ["title"],
        additionalProperties: false,
      },
    });

    const output = await tool.call({ title: "Revenue" });
    expect(output).toBe(DEFAULT_UI_TOOL_ACKNOWLEDGEMENT);
  });

  it("allows overriding handler and requiresApproval on display-only UI tools", async () => {
    const showChart = defineUITool({
      name: "show_chart",
      description: "Show a chart.",
      inputSchema: z.object({ title: z.string() }),
      requiresApproval: true,
    });

    const inheritedTool = createUITool(showChart);
    expect(inheritedTool.requiresApproval).toBe(true);

    const tool = createUITool(showChart, {
      handler: ({ title }) => `Saved ${title}`,
      requiresApproval: false,
    });

    expect(tool.requiresApproval).toBe(false);
    expect(await tool.call({ title: "Q1" })).toBe("Saved Q1");
  });

  it("requires a handler for data-backed UI tools with outputSchema", async () => {
    const getWeather = defineUITool({
      name: "get_weather",
      description: "Fetch weather for a city.",
      inputSchema: z.object({ city: z.string() }),
      outputSchema: z.object({ city: z.string(), tempC: z.number() }),
    });

    if (Date.now() === Number.NEGATIVE_INFINITY) {
      // @ts-expect-error Data-backed UI tools require options with a handler.
      createUITool(getWeather);
    }

    expect(() =>
      // @ts-expect-error Testing runtime guard when types are bypassed.
      createUITool(getWeather),
    ).toThrow(
      'UI tool "get_weather" defines an outputSchema and requires a "handler" function unless requiresResponse is true.',
    );

    const tool = createUITool(getWeather, {
      handler: async ({ city }) => ({ city, tempC: 24 }),
    });

    expect(await tool.call({ city: "Jakarta" })).toEqual({ city: "Jakarta", tempC: 24 });
  });

  it("tree-shakes createUITool and server tool machinery from browser defineUITool imports", async () => {
    if (sourceConfig === undefined) throw new Error("Expected a source tsdown config.");

    const temporaryDir = await mkdtemp(join(packageDir, ".ui-tree-shaking-"));
    try {
      const outDir = join(temporaryDir, "dist");
      await build({
        ...sourceConfig,
        entry: sourceEntries.map((entry) => join(packageDir, entry).replaceAll("\\", "/")),
        outDir,
        dts: false,
        clean: false,
        config: false,
        logLevel: "silent",
      });

      const consumer = join(temporaryDir, "client.ts");
      await writeFile(
        consumer,
        `export { defineUITool } from ${JSON.stringify(join(outDir, "ui/index.js"))};`,
      );
      const consumerDir = join(temporaryDir, "client");
      await build({
        entry: [consumer.replaceAll("\\", "/")],
        outDir: consumerDir,
        format: ["esm"],
        platform: "browser",
        minify: true,
        noExternal: [/.*/],
        fixedExtension: false,
        dts: false,
        clean: false,
        config: false,
        logLevel: "silent",
      });

      const bundle = await readFile(join(consumerDir, "client.js"), "utf8");
      expect(bundle.length).toBeLessThan(2_000);
      expect(bundle).not.toContain("Rendered to the user.");
      expect(bundle).not.toContain("createTool");
    } finally {
      await rm(temporaryDir, { recursive: true, force: true });
    }
  }, 30_000);
});
