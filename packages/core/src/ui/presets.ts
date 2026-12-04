import { z } from "zod";
import { defineUITool } from "./define-ui-tool";

export const showChart = /* @__PURE__ */ defineUITool({
  name: "show_chart",
  description: "Show a line or bar chart to the user.",
  inputSchema: z.object({
    kind: z.enum(["line", "bar"]),
    title: z.string().min(1),
    labels: z.array(z.string()).optional(),
    series: z
      .array(
        z.object({
          label: z.string().min(1),
          values: z.array(z.number()),
        }),
      )
      .min(1),
  }),
  examples: [
    {
      input: {
        kind: "bar",
        title: "Monthly Signups",
        labels: ["Jan", "Feb", "Mar"],
        series: [{ label: "Signups", values: [120, 185, 240] }],
      },
    },
  ],
});

export type ShowChartInput = z.output<typeof showChart.inputSchema>;

export const showTable = /* @__PURE__ */ defineUITool({
  name: "show_table",
  description: "Show a structured data table to the user.",
  inputSchema: z.object({
    title: z.string().min(1).optional(),
    columns: z
      .array(
        z.object({
          key: z.string().min(1),
          label: z.string().min(1),
        }),
      )
      .min(1),
    rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))),
  }),
  examples: [
    {
      input: {
        title: "Top Regions",
        columns: [
          { key: "region", label: "Region" },
          { key: "revenue", label: "Revenue" },
        ],
        rows: [{ region: "APAC", revenue: 42000 }],
      },
    },
  ],
});

export type ShowTableInput = z.output<typeof showTable.inputSchema>;
