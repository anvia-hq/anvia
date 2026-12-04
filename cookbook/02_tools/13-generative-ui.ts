import assert from "node:assert/strict";
import { messagesToUIMessages, type UIToolMessagePart } from "@anvia/client";
import { Agent } from "@anvia/core/agent";
import {
  type CompletionModel,
  type CompletionRequest,
  type CompletionResponse,
  Usage,
} from "@anvia/core/completion";
import { createUITool, defineUITool, showChart } from "@anvia/core/ui";
import { createToolUIRenderer, UIChart } from "@anvia/react/ui";
import { createElement } from "react";
import { z } from "zod";

const getRevenue = defineUITool({
  name: "get_revenue",
  description: "Fetch quarterly revenue for a year.",
  inputSchema: z.object({ year: z.number().int() }),
  outputSchema: z.object({ year: z.number().int(), totalUsd: z.number() }),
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
});

const agent = new Agent({
  id: "generative-ui",
  model: new GenerativeUIModel(),
  tools: [chartTool, revenueTool],
});

const outcome = await agent.generate({ prompt: "Show quarterly signups and 2026 revenue." });
assert.equal(outcome.text, "Signups grew steadily across Q1–Q3.");

const renderToolUI = createToolUIRenderer([showChart, getRevenue], {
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
});

const uiMessages = messagesToUIMessages(outcome.messages);
const toolParts = uiMessages.flatMap((message) =>
  message.parts.filter((part): part is UIToolMessagePart => part.type === "tool"),
);

assert.equal(toolParts.length, 2);
const rendered = toolParts.map((part) => renderToolUI(part));
assert.ok(rendered[0] !== null);
assert.equal(rendered[1], "2026: $1,250,000");

console.log("Generative UI cookbook verified:", rendered[1]);
