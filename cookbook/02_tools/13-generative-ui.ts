import assert from "node:assert/strict";
import {
  applyA2UIMessages,
  createUICatalogMetadata,
  extractToolOutputsFromMessages,
  messagesToUIMessages,
  readUICatalogFromMetadata,
  type UIToolMessagePart,
} from "@anvia/client";
import { Agent } from "@anvia/core/agent";
import {
  type CompletionModel,
  type CompletionRequest,
  type CompletionResponse,
  Usage,
} from "@anvia/core/completion";
import {
  anviaSurfaceToA2UIMessages,
  createComposeUITool,
  createUITool,
  defineComposeUITool,
  defineUITool,
  filterToolsForUICatalog,
  showChart,
  showTable,
} from "@anvia/core/ui";
import {
  composeToolUIRenderers,
  createComposedUIRenderer,
  createToolUIRenderer,
  UIChart,
  UITable,
} from "@anvia/react/ui";
import { createElement } from "react";
import { z } from "zod";

const getRevenue = defineUITool({
  name: "get_revenue",
  description: "Fetch quarterly revenue for a year.",
  inputSchema: z.object({ year: z.number().int() }),
  outputSchema: z.object({ year: z.number().int(), totalUsd: z.number() }),
});

const composeDashboard = defineComposeUITool({
  components: [showChart, showTable],
});

class GenerativeUIModel implements CompletionModel {
  readonly provider = "cookbook";
  readonly modelId = "generative-ui";
  readonly capabilities = {
    streaming: false,
    tools: true,
    toolChoice: true,
    imageInput: false,
    documentInput: false,
    outputSchema: false,
    reasoning: false,
  };
  private calls = 0;

  async completion(_request: CompletionRequest): Promise<CompletionResponse> {
    this.calls += 1;

    if (this.calls === 1) {
      return {
        choice: [
          {
            type: "tool-call",
            toolCallId: "call_chart",
            toolName: "show_chart",
            input: {
              kind: "bar",
              title: "Quarterly Signups",
              labels: ["Q1", "Q2", "Q3"],
              series: [{ label: "Signups", values: [120, 185, 240] }],
            },
          },
          {
            type: "tool-call",
            toolCallId: "call_revenue",
            toolName: "get_revenue",
            input: { year: 2026 },
          },
          {
            type: "tool-call",
            toolCallId: "call_compose",
            toolName: "compose_ui",
            input: {
              rootId: "root",
              data: { status: "Live" },
              nodes: [
                { id: "root", kind: "stack", childIds: ["kpi", "badge"] },
                {
                  id: "kpi",
                  kind: "metric",
                  label: "2026 Revenue",
                  value: { $refToolCallId: "call_revenue", path: "/totalUsd" },
                },
                { id: "badge", kind: "badge", text: { $path: "/status" }, tone: "success" },
              ],
            },
          },
        ],
        usage: Usage.empty(),
        rawResponse: {},
      };
    }

    return {
      choice: [{ type: "text", text: "Signups grew steadily across Q1–Q3." }],
      usage: Usage.empty(),
      rawResponse: {},
    };
  }
}

const chartTool = createUITool(showChart);
const revenueTool = createUITool(getRevenue, {
  handler: ({ year }) => ({ year, totalUsd: 1_250_000 }),
  formatModelOutput: (output) => `Fetched ${output.year} revenue ($${output.totalUsd}).`,
});
const composeTool = createComposeUITool(composeDashboard);

const catalogMeta = createUICatalogMetadata({
  tools: ["show_chart", "get_revenue", "compose_ui"],
  surfaces: true,
  a2ui: true,
});
const allowedTools = filterToolsForUICatalog(
  [chartTool, revenueTool, composeTool],
  new Set(["show_chart", "get_revenue", "compose_ui"]),
  readUICatalogFromMetadata(catalogMeta),
);

const agent = new Agent({
  id: "generative-ui",
  model: new GenerativeUIModel(),
  tools: allowedTools,
});

const outcome = await agent.generate({ prompt: "Show quarterly signups and 2026 revenue." });
assert.equal(outcome.text, "Signups grew steadily across Q1–Q3.");

const uiMessages = messagesToUIMessages(outcome.messages);
const toolOutputs = extractToolOutputsFromMessages(uiMessages);

const renderToolUI = composeToolUIRenderers(
  createToolUIRenderer([showChart, getRevenue], {
    show_chart: (state) => {
      if (state.status === "ready" || state.status === "complete") {
        return createElement(UIChart, {
          kind: state.input.kind,
          title: state.input.title,
          labels: state.input.labels,
          series: state.input.series,
        });
      }

      return null;
    },
    get_revenue: (state) => {
      if (state.status === "complete") {
        return `${state.output.year}: $${state.output.totalUsd.toLocaleString()}`;
      }

      return null;
    },
  }),
  createComposedUIRenderer(
    composeDashboard,
    [showChart, showTable],
    {
      show_chart: (props) => createElement(UIChart, props),
      show_table: (props) => createElement(UITable, props),
    },
    { toolOutputs },
  ),
);

const toolParts = uiMessages.flatMap((message) =>
  message.parts.filter((part): part is UIToolMessagePart => part.type === "tool"),
);

assert.equal(toolParts.length, 3);
const rendered = toolParts.map((part) => renderToolUI(part));
assert.ok(rendered[0] !== null);
assert.ok(rendered[2] !== null);

const a2uiSurfaces = applyA2UIMessages(new Map(), [
  {
    createSurface: {
      surfaceId: "demo",
      rootId: "t1",
      components: [{ id: "t1", component: "Text", text: "A2UI Ready" }],
    },
  },
]);
const roundTrip = anviaSurfaceToA2UIMessages(a2uiSurfaces.get("demo")!);
assert.equal(roundTrip.length, 1);

console.log("Generative UI cookbook verified:", toolParts.length, "tool parts + A2UI interop");
