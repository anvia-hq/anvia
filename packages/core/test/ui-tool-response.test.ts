import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Agent } from "../src/agent/agent";
import {
  type CompletionModel,
  type CompletionRequest,
  type CompletionResponse,
  Usage,
} from "../src/completion";
import { createToolkit } from "../src/tool";
import { createUITool, defineUITool } from "../src/ui/index";

const confirmSchedule = defineUITool({
  name: "confirm_schedule",
  description: "Ask the user to pick a meeting slot.",
  inputSchema: z.object({
    title: z.string(),
    slots: z.array(z.string()),
  }),
  outputSchema: z.object({
    selectedSlot: z.string(),
    note: z.string().optional(),
  }),
});

class MockResponseModel implements CompletionModel {
  readonly provider = "test";
  readonly modelId = "mock-response";
  readonly capabilities = {
    streaming: false,
    tools: true,
    toolChoice: true,
    imageInput: false,
    documentInput: false,
    outputSchema: false,
    reasoning: false,
  };
  readonly requests: CompletionRequest[] = [];
  private calls = 0;

  async completion(request: CompletionRequest): Promise<CompletionResponse> {
    this.requests.push(request);
    this.calls += 1;

    if (this.calls === 1) {
      return {
        choice: [
          {
            type: "tool-call",
            toolCallId: "call_schedule",
            toolName: "confirm_schedule",
            input: { title: "Design Review", slots: ["10:00", "14:00"] },
          },
        ],
        usage: Usage.empty(),
        rawResponse: {},
      };
    }

    return {
      choice: [{ type: "text", text: "Scheduled for 14:00." }],
      usage: Usage.empty(),
      rawResponse: {},
    };
  }
}

describe("Phase 2 interactive UI tools (tool-response)", () => {
  it("suspends on requiresResponse UI tools and resumes with validated output", async () => {
    const model = new MockResponseModel();
    const agent = new Agent({
      id: "schedule-agent",
      model,
      tools: [createUITool(confirmSchedule, { requiresResponse: true })],
    });

    const first = await agent.generate({ prompt: "Schedule a design review." });
    expect(first.type).toBe("interaction");

    if (first.type !== "interaction") return;

    expect(first.interaction.type).toBe("tool-response");

    if (first.interaction.type !== "tool-response") return;

    expect(first.interaction.toolName).toBe("confirm_schedule");
    expect(first.interaction.input).toEqual({
      title: "Design Review",
      slots: ["10:00", "14:00"],
    });

    const resumed = await agent.generate({
      continuation: first.continuation,
      response: {
        type: "tool-response",
        output: { selectedSlot: "14:00", note: "Afternoon works best" },
      },
    });

    expect(resumed.type).toBe("response");

    if (resumed.type !== "response") return;

    expect(resumed.text).toBe("Scheduled for 14:00.");

    const secondRequest = model.requests[1];
    const toolMessage = secondRequest?.chatHistory?.at(-1);
    expect(JSON.stringify(toolMessage)).toContain('"selectedSlot":"14:00"');
  });

  it("rejects resume when tool-response output fails outputSchema validation", async () => {
    const model = new MockResponseModel();
    const agent = new Agent({
      id: "schedule-agent",
      model,
      tools: [createUITool(confirmSchedule, { requiresResponse: true })],
    });

    const first = await agent.generate({ prompt: "Schedule a design review." });
    expect(first.type).toBe("interaction");

    if (first.type !== "interaction") return;

    await expect(
      agent.generate({
        continuation: first.continuation,
        response: {
          type: "tool-response",
          output: { selectedSlot: 123 },
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects resume when interaction response type mismatches", async () => {
    const model = new MockResponseModel();
    const agent = new Agent({
      id: "schedule-agent",
      model,
      tools: [createUITool(confirmSchedule, { requiresResponse: true })],
    });

    const first = await agent.generate({ prompt: "Schedule a design review." });
    expect(first.type).toBe("interaction");

    if (first.type !== "interaction") return;

    await expect(
      Promise.resolve().then(() =>
        agent.generate({
          continuation: first.continuation,
          response: {
            type: "tool-approval",
            approved: true,
          },
        }),
      ),
    ).rejects.toThrow("Interaction response type does not match the pending request.");
  });

  it("resumes cleanly when inputSchema applies defaults", async () => {
    const defaultedForm = defineUITool({
      name: "defaulted_form",
      description: "Form with defaulted fields.",
      inputSchema: z.object({
        title: z.string(),
        priority: z.enum(["low", "high"]).default("low"),
      }),
      outputSchema: z.object({ confirmed: z.boolean() }),
    });

    class DefaultedModel implements CompletionModel {
      readonly provider = "test";
      readonly modelId = "defaulted";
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

      async completion(): Promise<CompletionResponse> {
        this.calls += 1;

        if (this.calls === 1) {
          return {
            choice: [
              {
                type: "tool-call",
                toolCallId: "call_defaulted",
                toolName: "defaulted_form",
                input: { title: "Deploy" },
              },
            ],
            usage: Usage.empty(),
            rawResponse: {},
          };
        }

        return {
          choice: [{ type: "text", text: "Confirmed." }],
          usage: Usage.empty(),
          rawResponse: {},
        };
      }
    }

    const agent = new Agent({
      id: "defaulted-agent",
      model: new DefaultedModel(),
      tools: [createUITool(defaultedForm, { requiresResponse: true })],
    });

    const first = await agent.generate({ prompt: "Confirm deploy" });
    expect(first.type).toBe("interaction");

    if (first.type !== "interaction" || first.interaction.type !== "tool-response") return;

    expect(first.interaction.input).toEqual({ title: "Deploy", priority: "low" });

    const resumed = await agent.generate({
      continuation: first.continuation,
      response: { type: "tool-response", output: { confirmed: true } },
    });
    expect(resumed.type).toBe("response");

    if (resumed.type !== "response") return;

    expect(resumed.text).toBe("Confirmed.");
  });

  it("rejects combining requiresResponse with handler or requiresApproval", () => {
    const guarded = defineUITool({
      name: "guarded",
      description: "Guarded tool.",
      inputSchema: z.object({ title: z.string() }),
      requiresApproval: true,
    });

    expect(() =>
      // @ts-expect-error Testing runtime guard when types are bypassed.
      createUITool(confirmSchedule, {
        requiresResponse: true,
        handler: () => ({ selectedSlot: "10:00" }),
      }),
    ).toThrow('cannot combine requiresResponse with a "handler"');

    expect(() => createUITool(guarded, { requiresResponse: true })).toThrow(
      'cannot combine requiresResponse with "requiresApproval"',
    );
  });

  it("preserves requiresResponse and parseOutput across createToolkit wrappers", () => {
    const tool = createUITool(confirmSchedule, { requiresResponse: true });
    const toolkit = createToolkit({ name: "interactive", tools: [tool] }, { prefix: "ui_" });
    const wrapped = toolkit.tools[0];

    expect(wrapped?.name).toBe("ui_confirm_schedule");
    expect(wrapped?.requiresResponse).toBe(true);
    expect(wrapped?.parseOutput?.({ selectedSlot: "14:00" })).toEqual({ selectedSlot: "14:00" });
    expect(() => wrapped?.parseOutput?.({ selectedSlot: 42 })).toThrow();
  });
});
