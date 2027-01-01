import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  Agent,
  createTool,
  type CompletionModel,
  InMemoryMemoryStore,
  type ToolCallContext,
  Usage,
} from "../src/index";

/** Calls `record` once in each of the first `calls` model turns, then finishes. */
function scriptedModel(calls: number): CompletionModel {
  let turn = 0;
  return {
    provider: "test",
    modelId: "test",
    capabilities: {
      streaming: false,
      tools: true,
      toolChoice: true,
      imageInput: false,
      documentInput: false,
      outputSchema: false,
      reasoning: false,
    },
    completion: async () => {
      turn += 1;
      return {
        choice: [
          turn <= calls
            ? { type: "tool-call", toolCallId: `call_${turn}`, toolName: "record", input: {} }
            : { type: "text", text: "done" },
        ],
        usage: Usage.empty(),
        rawResponse: {},
      };
    },
  };
}

function recordingTool(requiresApproval: boolean) {
  const contexts: ToolCallContext[] = [];
  const tool = createTool({
    name: "record",
    description: "Records its context",
    inputSchema: z.object({}),
    requiresApproval,
    handler: (_args, context) => {
      contexts.push(context);
      return "ok";
    },
  });
  return { contexts, tool };
}

describe("tool call context", () => {
  it("gives tools a copy of the run's session", async () => {
    const { contexts, tool } = recordingTool(false);
    const agent = new Agent({
      id: "sessions",
      model: scriptedModel(2),
      tools: [tool],
      memory: { store: new InMemoryMemoryStore() },
    });
    const session = { sessionId: "s1", userId: "u1", metadata: { tenant: "a" } };

    const result = await agent.generate({ prompt: "Hi", session });

    expect(contexts.map((context) => context.session)).toEqual([session, session]);
    expect(contexts[0]!.session).not.toBe(contexts[1]!.session);
    expect(contexts[0]!.originRunId).toBe(result.runId);
  });

  it("keeps originRunId across repeated approvals, without a session", async () => {
    const { contexts, tool } = recordingTool(true);
    const agent = new Agent({ id: "approvals", model: scriptedModel(3), tools: [tool] });
    const first = await agent.generate({ prompt: "Hi" });
    const runIds = [first.runId];
    let result = first;

    while (result.type === "interaction") {
      result = await agent.generate({
        continuation: JSON.parse(JSON.stringify(result.continuation)),
        response: { type: "tool-approval", approved: true },
      });
      runIds.push(result.runId);
    }

    expect(result.type).toBe("response");
    expect(new Set(runIds).size).toBe(4);
    expect(contexts.map((context) => context.originRunId)).toEqual([
      first.runId,
      first.runId,
      first.runId,
    ]);
    expect(contexts[0]!.session).toBeUndefined();
  });
});
