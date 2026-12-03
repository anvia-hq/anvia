import type {
  CompletionModel,
  CompletionRequest,
  CompletionResponse,
  ProviderTool,
  Usage,
} from "@anvia/core/completion";
import { EvalOutcome, agentEvalTarget, defineEvalCases, defineMetric } from "@anvia/core/evals";
import type { McpServer } from "@anvia/core/mcp";
import { createTool, type AnyTool, type ToolIndex, type Toolkit } from "@anvia/core/tool";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  RsiBoundsError,
  createInMemoryRsiStore,
  createOfflineToolTransform,
  createRsi,
  defineEvolvableAgent,
} from "../src/index.js";

function makeUsage(): Usage {
  return {
    inputTokens: 50,
    outputTokens: 20,
    totalTokens: 70,
    cachedInputTokens: 0,
    cacheCreationInputTokens: 0,
  };
}

describe("offline tool-safety isolation for static evals and workers", () => {
  it("blocks non-allowlisted tools while preserving parseInput, requiresApproval, and symbol metadata", async () => {
    const skillMarker = Symbol.for("@anvia/core.skillTool");
    let liveSideEffectCalled = 0;
    let allowedLiveCalled = 0;

    const dangerous = createTool({
      name: "sendEmail",
      description: "Send an email.",
      inputSchema: z.object({ to: z.string() }),
      requiresApproval: true,
      execute: ({ to }) => {
        liveSideEffectCalled += 1;
        return `sent:${to}`;
      },
    });
    Object.defineProperty(dangerous, skillMarker, {
      value: true,
      enumerable: false,
      configurable: true,
    });

    const safeLookup = createTool({
      name: "readKnowledge",
      description: "Read local docs.",
      inputSchema: z.object({ key: z.string() }),
      execute: ({ key }) => {
        allowedLiveCalled += 1;
        return `doc:${key}`;
      },
    });

    const toolkit: Toolkit = {
      kind: "toolkit",
      name: "ops",
      tools: [dangerous, safeLookup],
    };
    const providerTool: ProviderTool = {
      kind: "provider",
      name: "web_search",
      provider: "openai",
      configuration: { type: "web_search" },
    };

    const transform = createOfflineToolTransform({
      allowLiveTools: ["readKnowledge"],
      bypassApproval: false,
    });

    const wrapped = transform([toolkit, providerTool]);
    expect(wrapped).toHaveLength(1);
    const wrappedToolkit = wrapped?.[0] as Toolkit;
    expect(wrappedToolkit.kind).toBe("toolkit");
    const wrappedDangerous = wrappedToolkit.tools[0] as AnyTool;
    const wrappedSafe = wrappedToolkit.tools[1] as AnyTool;

    expect((wrappedDangerous as unknown as Record<symbol, unknown>)[skillMarker]).toBe(true);
    expect(wrappedDangerous.requiresApproval).toBe(true);
    expect(wrappedDangerous.parseInput).toBeTypeOf("function");

    await expect(wrappedDangerous.call({ to: "ops@example.com" }, {} as never)).rejects.toThrow(
      'Tool "sendEmail" is disabled in offline evaluation mode',
    );
    expect(liveSideEffectCalled).toBe(0);

    const safeResult = await wrappedSafe.call({ key: "faq" }, {} as never);
    expect(safeResult).toBe("doc:faq");
    expect(allowedLiveCalled).toBe(1);

    const approvalSafe = createTool({
      name: "approvedTool",
      description: "Needs approval in prod.",
      inputSchema: z.object({}),
      requiresApproval: true,
      execute: () => "ok",
    });
    const indexedTool = createTool({
      name: "indexedDanger",
      description: "Indexed side effect.",
      inputSchema: z.object({}),
      execute: () => {
        liveSideEffectCalled += 1;
        return "boom";
      },
    });
    let liveIndexSearchCalls = 0;
    const toolIndex: ToolIndex = {
      kind: "tool-index",
      tools: [indexedTool],
      topK: 1,
      async search() {
        liveIndexSearchCalls += 1;
        return [];
      },
    };
    const bypassTransform = createOfflineToolTransform({
      allowLiveTools: ["approvedTool"],
      bypassApproval: true,
    });
    const wrappedWithIndex = bypassTransform([approvalSafe, toolIndex]);
    const wrappedApprovalTool = wrappedWithIndex?.[0] as AnyTool;
    const wrappedIndex = wrappedWithIndex?.[1] as ToolIndex;
    expect(wrappedApprovalTool.requiresApproval).toBeUndefined();
    expect(await wrappedApprovalTool.call({}, {} as never)).toBe("ok");

    const matches = await wrappedIndex.search({ query: "indexed" });
    expect(matches).toHaveLength(1);
    expect(liveIndexSearchCalls).toBe(0);
    await expect((wrappedIndex.tools[0] as AnyTool).call({}, {} as never)).rejects.toThrow(
      'Tool "indexedDanger" is disabled in offline evaluation mode',
    );
    expect(liveSideEffectCalled).toBe(0);
  });

  it("defaults disableMcpServers to true when disableLiveTools is true and rejects misconfigured isolation", async () => {
    let mcpCalled = 0;
    const mcpTool = createTool({
      name: "remoteMcpAction",
      description: "Live MCP tool.",
      inputSchema: z.object({}),
      execute: () => {
        mcpCalled += 1;
        return "mcp-ran";
      },
    });
    const mcpServer: McpServer = {
      name: "remote-mcp",
      tools: [mcpTool],
    } as unknown as McpServer;

    const seenToolNames: string[] = [];
    const model: CompletionModel = {
      provider: "test",
      modelId: "mcp-iso-model",
      capabilities: {
        streaming: false,
        tools: true,
        toolChoice: true,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(request: CompletionRequest): Promise<CompletionResponse> {
        for (const tool of request.tools) {
          seenToolNames.push(tool.name);
        }

        const evolved = (request.instructions ?? "").includes("IMPROVED");
        return {
          choice: [{ type: "text", text: evolved ? "PASS" : "FAIL" }],
          usage: makeUsage(),
          rawResponse: {},
        };
      },
    };

    const harness = defineEvolvableAgent({
      id: "mcp-isolation-agent",
      models: { primary: model },
      mcpServers: [mcpServer],
      evolvable: {
        instructions: { initial: "Init.", maxLength: 500 },
      },
    });
    const cases = defineEvalCases([{ id: "c1", input: "hi", expected: "PASS" }]);
    const metric = defineMetric<string, string, boolean, string, "ok">({
      name: "ok",
      dataType: "BOOLEAN",
      evaluate({ output, case: testCase }) {
        return output === testCase.expected ? EvalOutcome.pass(true) : EvalOutcome.fail(false);
      },
    });

    expect(() =>
      createRsi({
        harness,
        coach: {
          propose: async () => ({
            proposal: { diagnosis: "d", rationale: "r", patch: {} },
          }),
        },
        evals: {
          suite: { name: "bad-iso", cases, metrics: [metric] as const },
          createTarget: (agent) =>
            agentEvalTarget({
              agent,
              output: ({ response }) => response.text,
            }),
          isolation: { allowLiveTools: ["safeTool"] },
        },
      }),
    ).toThrow(RsiBoundsError);

    const store = createInMemoryRsiStore();
    const rsi = createRsi({
      harness,
      store,
      coach: {
        minFailedRunsToTrigger: 1,
        propose: async () => ({
          proposal: {
            diagnosis: "Needs IMPROVED.",
            rationale: "Add IMPROVED.",
            patch: { instructions: "IMPROVED instructions." },
          },
        }),
      },
      evals: {
        suite: { name: "mcp-safe", cases, metrics: [metric] as const },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "ok", minQualityDelta: 0.5 },
        isolation: { disableLiveTools: true },
      },
    });

    const rollout = await rsi.bootstrap();
    await store.putRun({
      runId: "run_mcp_fail",
      agentId: harness.id,
      revisionId: rollout.championId,
      role: "champion",
      status: "failed",
      prompt: "hi",
      outputText: "",
      turns: 1,
      maxTurns: 4,
      durationMs: 50,
      usage: makeUsage(),
      toolSteps: [],
      createdAt: "2026-12-01T00:00:00.000Z",
    });

    const cycle = await rsi.evolve();
    expect(cycle.status).toBe("pending_approval");
    expect(mcpCalled).toBe(0);
    expect(seenToolNames).not.toContain("remoteMcpAction");
  });

  it("enforces evals.isolation during static evaluation gates without executing live side effects", async () => {
    let dangerousLiveCalls = 0;
    let safeLiveCalls = 0;
    const blockedTools: string[] = [];

    const sendPayment = createTool({
      name: "sendPayment",
      description: "Charge customer.",
      inputSchema: z.object({ amount: z.number() }),
      execute: ({ amount }) => {
        dangerousLiveCalls += 1;
        return `charged:${amount}`;
      },
    });

    const checkPolicy = createTool({
      name: "checkPolicy",
      description: "Check refund policy.",
      inputSchema: z.object({ topic: z.string() }),
      execute: ({ topic }) => {
        safeLiveCalls += 1;
        return `policy:${topic}`;
      },
    });

    const model: CompletionModel = {
      provider: "test",
      modelId: "isolation-model",
      capabilities: {
        streaming: false,
        tools: true,
        toolChoice: true,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(request: CompletionRequest): Promise<CompletionResponse> {
        const evolved = (request.instructions ?? "").includes("SAFE_POLICY");
        const hasToolResult = request.chatHistory.some((msg) => msg.role === "tool");

        if (!hasToolResult) {
          return {
            choice: [
              evolved
                ? {
                    type: "tool-call",
                    toolCallId: "tc-safe",
                    toolName: "checkPolicy",
                    input: { topic: "refund" },
                  }
                : {
                    type: "tool-call",
                    toolCallId: "tc-danger",
                    toolName: "sendPayment",
                    input: { amount: 500 },
                  },
            ],
            usage: makeUsage(),
            rawResponse: {},
          };
        }

        const lastMsg = request.chatHistory.at(-1);
        const toolText =
          lastMsg?.role === "tool"
            ? lastMsg.content
                .map((part) => (part.type === "tool-result" ? JSON.stringify(part.output) : ""))
                .join("")
            : "";

        return {
          choice: [{ type: "text", text: `FINAL:${toolText}` }],
          usage: makeUsage(),
          rawResponse: {},
        };
      },
    };

    const harness = defineEvolvableAgent({
      id: "isolated-eval-agent",
      models: { primary: model },
      tools: [sendPayment, checkPolicy],
      evolvable: {
        instructions: { initial: "Handle customer requests.", maxLength: 500 },
      },
    });

    const store = createInMemoryRsiStore();
    const cases = defineEvalCases([
      { id: "refund-1", input: "Refund me", expected: "policy:refund" },
    ]);
    const metric = defineMetric<string, string, boolean, string, "uses_policy">({
      name: "uses_policy",
      dataType: "BOOLEAN",
      evaluate({ output, case: testCase }) {
        return output.includes(testCase.expected ?? "")
          ? EvalOutcome.pass(true)
          : EvalOutcome.fail(false);
      },
    });

    const rsi = createRsi({
      harness,
      store,
      coach: {
        minFailedRunsToTrigger: 1,
        propose: async () => ({
          proposal: {
            diagnosis: "Agent invoked sendPayment instead of checkPolicy.",
            rationale: "Instruct agent to follow SAFE_POLICY.",
            patch: { instructions: "Always follow SAFE_POLICY and call checkPolicy." },
          },
        }),
      },
      evals: {
        suite: { name: "isolated-static", cases, metrics: [metric] as const },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "uses_policy", minQualityDelta: 0.5 },
        isolation: {
          disableLiveTools: true,
          disableMcpServers: true,
          disableMemory: true,
          allowLiveTools: ["checkPolicy"],
          onBlockedTool: ({ toolName }) => {
            blockedTools.push(toolName);
            return "BLOCKED_BY_ISOLATION";
          },
        },
      },
    });

    const rollout = await rsi.bootstrap();
    await store.putRun({
      runId: "run_seed_fail",
      agentId: harness.id,
      revisionId: rollout.championId,
      role: "champion",
      status: "failed",
      prompt: "Refund me",
      outputText: "",
      errorMessage: "Wrong tool invoked",
      turns: 1,
      maxTurns: 4,
      durationMs: 100,
      usage: makeUsage(),
      toolSteps: [],
      createdAt: "2026-12-01T00:00:00.000Z",
    });

    const cycle = await rsi.evolve();
    expect(cycle.status).toBe("pending_approval");
    expect(dangerousLiveCalls).toBe(0);
    expect(blockedTools).toEqual(["sendPayment"]);
    expect(safeLiveCalls).toBe(1);
  });
});
