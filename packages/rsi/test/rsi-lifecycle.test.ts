import { describe, expect, it } from "vitest";
import { z } from "zod";
import type {
  CompletionModel,
  CompletionRequest,
  CompletionResponse,
  StreamingCompletionModel,
  Usage,
} from "@anvia/core/completion";
import { EvalOutcome, agentEvalTarget, defineEvalCases, defineMetric } from "@anvia/core/evals";
import { createTool } from "@anvia/core/tool";
import {
  RsiBoundsError,
  RsiStateError,
  createInMemoryRsiStore,
  createRsi,
  defineEvolvableAgent,
  type CoachProposeContext,
} from "../src/index.js";

function makeUsage(inputTokens: number, outputTokens: number): Usage {
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    cachedInputTokens: 0,
    cacheCreationInputTokens: 0,
  };
}

function createOrderAwareModel(options?: {
  readonly tokenMultiplierWhen?: (request: CompletionRequest) => number;
}): CompletionModel {
  return {
    provider: "test",
    modelId: "order-model",
    capabilities: {
      streaming: false,
      tools: true,
      toolChoice: true,
      imageInput: false,
      documentInput: false,
      outputSchema: true,
      reasoning: false,
    },
    async completion(request: CompletionRequest): Promise<CompletionResponse> {
      const systemText = request.instructions ?? "";
      const toolDef = request.tools.find((tool) => tool.name === "searchOrders");
      const knowsIsoRule =
        systemText.includes("YYYY-MM-DD") || (toolDef?.description.includes("YYYY-MM-DD") ?? false);

      const hasToolResult = request.chatHistory.some((msg) => msg.role === "tool");
      const lastMsg = request.chatHistory.at(-1);
      const multiplier = options?.tokenMultiplierWhen?.(request) ?? 1;
      const usage = makeUsage(100 * multiplier, 50 * multiplier);

      if (!hasToolResult && toolDef !== undefined) {
        const dateArg = knowsIsoRule ? "2026-11-24" : "last Tuesday";
        return {
          choice: [
            {
              type: "tool-call",
              toolCallId: "tc-1",
              toolName: "searchOrders",
              input: { date: dateArg },
            },
          ],
          usage,
          rawResponse: {},
        };
      }

      if (lastMsg?.role === "tool") {
        const resultText = lastMsg.content
          .map((part) => (part.type === "tool-result" ? JSON.stringify(part.output) : ""))
          .join("");

        if (resultText.includes("Invalid date")) {
          return {
            choice: [
              {
                type: "tool-call",
                toolCallId: "tc-2",
                toolName: "searchOrders",
                input: { date: "last Tuesday" },
              },
            ],
            usage,
            rawResponse: {},
          };
        }

        return {
          choice: [{ type: "text", text: `Order lookup succeeded: ${resultText}` }],
          usage,
          rawResponse: {},
        };
      }

      return {
        choice: [{ type: "text", text: knowsIsoRule ? "ISO_OK" : "FUZZY_FAIL" }],
        usage,
        rawResponse: {},
      };
    },
  };
}

function createOrderHarness(model: CompletionModel) {
  const searchOrders = createTool({
    name: "searchOrders",
    description: "Look up customer orders by date.",
    inputSchema: z.object({ date: z.string() }),
    execute: ({ date }) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new Error("Invalid date format; expected YYYY-MM-DD.");
      }

      return `ORDER-99 (${date})`;
    },
  });

  return defineEvolvableAgent({
    id: "order-support",
    models: { primary: model },
    tools: [searchOrders],
    evolvable: {
      instructions: {
        initial: "Help customers find their orders.",
        maxLength: 2_000,
      },
      toolDescriptions: {
        allow: ["searchOrders"],
        maxLength: 500,
      },
      maxTurns: { initial: 2, min: 2, max: 6 },
    },
  });
}

function createEvalSuite() {
  const cases = defineEvalCases([
    { id: "refund-date", input: "Find my order from last Tuesday", expected: "ORDER-99" },
    { id: "status-check", input: "Check order status for last Tuesday", expected: "ORDER-99" },
  ]);
  const containsOrder = defineMetric<string, string, boolean, string, "order_found">({
    name: "order_found",
    dataType: "BOOLEAN",
    evaluate({ output, case: testCase }) {
      const ok = output.includes(testCase.expected ?? "");
      return ok ? EvalOutcome.pass(true) : EvalOutcome.fail(false);
    },
  });

  return {
    name: "order-support-regression",
    cases,
    metrics: [containsOrder] as const,
  };
}

describe("createRsi production lifecycle", () => {
  it("captures redacted runs, implicit tool-loop signals, evolves via eval gate, and promotes on approval", async () => {
    const store = createInMemoryRsiStore();
    const model = createOrderAwareModel();
    const harness = createOrderHarness(model);
    let clockMs = Date.parse("2026-12-01T12:00:00.000Z");
    let seq = 0;

    const rsi = createRsi({
      harness,
      store,
      now: () => new Date(clockMs),
      idGenerator: () => `id-${++seq}`,
      coach: {
        minFailedRunsToTrigger: 2,
        async propose(context: CoachProposeContext) {
          expect(context.failingRuns.length).toBeGreaterThanOrEqual(2);
          return {
            proposal: {
              diagnosis: "searchOrders rejects fuzzy dates like 'last Tuesday'.",
              rationale: "Specify YYYY-MM-DD format in tool description and instructions.",
              patch: {
                instructions: "Help customers find their orders. Always pass dates as YYYY-MM-DD.",
                toolDescriptions: {
                  searchOrders: "Look up customer orders by date (must be YYYY-MM-DD).",
                },
              },
            },
          };
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: {
          primaryMetric: "order_found",
          minQualityDelta: 0.5,
          maxRegressions: 0,
        },
      },
      rollout: { mode: "manual" },
    });

    await expect(
      rsi.generate({
        prompt: "Check order for alice@example.com using token sk-secret1234567890",
        sessionId: "sess-1",
      }),
    ).rejects.toThrow();

    await expect(
      rsi.generate({
        prompt: "Where is my order from last Tuesday?",
        sessionId: "sess-2",
      }),
    ).rejects.toThrow();

    const storedRuns = await store.listRuns({ agentId: "order-support" });
    expect(storedRuns).toHaveLength(2);
    const piiRun = storedRuns.find((run) => run.sessionId === "sess-1");
    expect(piiRun?.prompt).not.toContain("alice@example.com");
    expect(piiRun?.prompt).not.toContain("sk-secret1234567890");

    const signals = await store.listSignals({ agentId: "order-support" });
    expect(signals.some((s) => s.kind === "tool_error")).toBe(true);
    expect(signals.some((s) => s.kind === "tool_retry_loop")).toBe(true);
    expect(signals.some((s) => s.kind === "max_turns_exhausted")).toBe(true);

    const cycle = await rsi.evolve();
    expect(cycle.status).toBe("pending_approval");
    expect(cycle.candidateRevisionId).toBeDefined();

    const candidateId = cycle.candidateRevisionId!;
    const receipt = await store.getLatestEvalReceipt(candidateId);
    expect(receipt?.verdict).toBe("passed");
    expect(receipt?.qualityDelta).toBe(1);

    const rolloutBefore = await rsi.getRollout();
    expect(rolloutBefore.championId).not.toBe(candidateId);

    const rolloutAfter = await rsi.approve(candidateId);
    expect(rolloutAfter.championId).toBe(candidateId);

    clockMs += 1_000;
    const improvedOutcome = await rsi.generate({
      prompt: "Find my order from last Tuesday",
      sessionId: "sess-3",
    });
    expect(improvedOutcome.type).toBe("response");

    if (improvedOutcome.type === "response") {
      expect(improvedOutcome.text).toContain("ORDER-99 (2026-11-24)");
    }

    expect(improvedOutcome.rsi.revisionId).toBe(candidateId);
    expect(improvedOutcome.rsi.role).toBe("champion");

    const feedback = await rsi.recordFeedback(improvedOutcome.rsi.runId, {
      score: 1,
      label: "resolved",
      comment: "Worked for user@example.com",
    });
    expect(feedback.comment).not.toContain("user@example.com");

    const rollbackState = await rsi.rollback({ reason: "Operator test rollback" });
    expect(rollbackState.championId).toBe(rolloutBefore.championId);
  });

  it("rejects out-of-bounds and cost-regressing proposals and feeds rejection memory into later cycles", async () => {
    const store = createInMemoryRsiStore();
    const model = createOrderAwareModel({
      tokenMultiplierWhen: (request) =>
        (request.instructions ?? "").includes("EXPENSIVE") ? 5 : 1,
    });
    const harness = createOrderHarness(model);
    const seenRejections: string[][] = [];
    let attempt = 0;

    const rsi = createRsi({
      harness,
      store,
      coach: {
        minFailedRunsToTrigger: 1,
        async propose(context) {
          seenRejections.push(context.rejectedHistory.map((rev) => rev.id));
          attempt += 1;

          if (attempt === 1) {
            return {
              proposal: {
                diagnosis: "Need way more turns.",
                rationale: "Set maxTurns above bound.",
                patch: { maxTurns: 99 },
              },
            };
          }

          return {
            proposal: {
              diagnosis: "Add ISO rule with huge overhead.",
              rationale: "Includes EXPENSIVE prompt.",
              patch: {
                instructions: "EXPENSIVE YYYY-MM-DD instructions",
              },
            },
          };
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: {
          primaryMetric: "order_found",
          minQualityDelta: 0,
          maxCostRatio: 1.5,
        },
      },
      rollout: { mode: "auto" },
    });

    await expect(rsi.generate({ prompt: "Find order", sessionId: "s1" })).rejects.toThrow();

    const first = await rsi.evolve();
    expect(first.status).toBe("proposed_invalid");

    const second = await rsi.evolve();
    expect(second.status).toBe("gate_failed");
    expect(seenRejections[1]).toContain(first.candidateRevisionId);

    const rejectedCandidate = await rsi.getRevision(second.candidateRevisionId!);
    expect(rejectedCandidate?.status).toBe("rejected");
    expect(rejectedCandidate?.rejectionReason).toContain("Cost ratio");
  });

  it("manages sticky canary traffic splits, stage promotion, and circuit-breaker auto-rollback", async () => {
    const store = createInMemoryRsiStore();
    let shouldFailCanary = false;
    const model: CompletionModel = {
      provider: "test",
      modelId: "canary-model",
      capabilities: {
        streaming: false,
        tools: false,
        toolChoice: false,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(request): Promise<CompletionResponse> {
        const isCanary = (request.instructions ?? "").includes("CANARY_V2");

        if (isCanary && shouldFailCanary) {
          throw new Error("Canary runtime crash");
        }

        return {
          choice: [{ type: "text", text: isCanary ? "PASS_V2" : "FAIL_V1" }],
          usage: makeUsage(50, 20),
          rawResponse: {},
        };
      },
    };

    const harness = defineEvolvableAgent({
      id: "canary-agent",
      models: { primary: model },
      evolvable: {
        instructions: { initial: "BASE_V1", maxLength: 500 },
      },
    });

    const cases = defineEvalCases([{ id: "c1", input: "hello", expected: "PASS_V2" }]);
    const passMetric = defineMetric<string, string, boolean, string, "exact">({
      name: "exact",
      dataType: "BOOLEAN",
      evaluate({ output, case: testCase }) {
        const ok = output === testCase.expected;
        return ok ? EvalOutcome.pass(true) : EvalOutcome.fail(false);
      },
    });

    let clockMs = Date.parse("2026-12-01T12:00:00.000Z");

    const rsi = createRsi({
      harness,
      store,
      now: () => new Date(clockMs),
      coach: {
        minFailedRunsToTrigger: 1,
        async propose() {
          return {
            proposal: {
              diagnosis: "V1 fails quality.",
              rationale: "Switch to CANARY_V2.",
              patch: { instructions: "CANARY_V2" },
            },
          };
        },
      },
      evals: {
        suite: { name: "canary-suite", cases, metrics: [passMetric] as const },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "exact", minQualityDelta: 0.5 },
      },
      rollout: {
        mode: "canary",
        canary: {
          stages: [0.5, 1.0],
          minRunsPerStage: 2,
          minStageDurationMs: 1_000,
        },
        rollbackOn: {
          minRunsBeforeRollback: 2,
          maxErrorRate: 0.25,
        },
      },
      budgets: {
        cooldownAfterRollbackMs: 60_000,
      },
    });

    const baselineRun = await rsi.generate({ prompt: "hello", sessionId: "seed" });
    await rsi.recordFeedback(baselineRun.rsi.runId, { score: 0, label: "bad" });

    const evolveResult = await rsi.evolve();
    expect(evolveResult.status).toBe("canary_started");

    const stickyFirst = await rsi.resolveRevision({ sessionId: "sticky-user-42" });
    const stickySecond = await rsi.resolveRevision({ sessionId: "sticky-user-42" });
    expect(stickyFirst.revision.id).toBe(stickySecond.revision.id);
    expect(stickyFirst.role).toBe(stickySecond.role);

    const canaryId = evolveResult.candidateRevisionId!;
    shouldFailCanary = true;

    await expect(
      rsi.generate({ prompt: "hello", revisionId: canaryId, sessionId: "bad-1" }),
    ).rejects.toThrow();
    await expect(
      rsi.generate({ prompt: "hello", revisionId: canaryId, sessionId: "bad-2" }),
    ).rejects.toThrow();

    const rollbackCheck = await rsi.checkRollouts();
    expect(rollbackCheck.action).toBe("rolled_back");

    const duringCooldown = await rsi.evolve();
    expect(duringCooldown.status).toBe("skipped");

    clockMs += 120_000;
    shouldFailCanary = false;
    const secondEvolve = await rsi.evolve();
    expect(secondEvolve.status).toBe("canary_started");

    const healthyCanaryId = secondEvolve.candidateRevisionId!;
    await rsi.generate({ prompt: "hello", revisionId: healthyCanaryId, sessionId: "ok-1" });
    await rsi.generate({ prompt: "hello", revisionId: healthyCanaryId, sessionId: "ok-2" });

    const tooEarly = await rsi.checkRollouts();
    expect(tooEarly.action).toBe("noop");

    clockMs += 2_000;
    const promoted = await rsi.checkRollouts();
    expect(promoted).toEqual({ action: "promoted", revisionId: healthyCanaryId });

    const finalRollout = await rsi.getRollout();
    expect(finalRollout.championId).toBe(healthyCanaryId);
    expect(finalRollout.canaryId).toBeUndefined();
  });

  it("enforces pause, daily budgets, feedback bounds, and state transition guards", async () => {
    const store = createInMemoryRsiStore();
    const model = createOrderAwareModel();
    const harness = createOrderHarness(model);

    const rsi = createRsi({
      harness,
      store,
      coach: {
        minFailedRunsToTrigger: 1,
        async propose() {
          return {
            proposal: {
              diagnosis: "Fix dates.",
              rationale: "Add YYYY-MM-DD.",
              patch: { instructions: "Use YYYY-MM-DD." },
            },
          };
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
      },
      rollout: { mode: "manual" },
      budgets: { maxCyclesPerDay: 1 },
    });

    await rsi.pause();
    const skippedWhilePaused = await rsi.evolve();
    expect(skippedWhilePaused.status).toBe("skipped");
    await rsi.resume();

    await expect(rsi.generate({ prompt: "Find order" })).rejects.toThrow();
    const runs = await store.listRuns({ agentId: "order-support" });
    await expect(rsi.recordFeedback(runs[0]!.runId, { score: 1.5 })).rejects.toThrow(
      RsiBoundsError,
    );

    const cycle1 = await rsi.evolve();
    expect(cycle1.status).toBe("pending_approval");

    const rejected = await rsi.reject(cycle1.candidateRevisionId!, "Not now");
    expect(rejected.status).toBe("rejected");
    await expect(rsi.approve(cycle1.candidateRevisionId!)).rejects.toThrow(RsiStateError);

    const cycle2 = await rsi.evolve();
    expect(cycle2.status).toBe("skipped");
  });

  it("supports built-in LLM Coach model with structured output and falls back cleanly on incompatible skeleton deploys", async () => {
    const store = createInMemoryRsiStore();
    const orderModel = createOrderAwareModel();
    const coachModel: CompletionModel = {
      provider: "test",
      modelId: "coach-llm",
      capabilities: {
        streaming: false,
        tools: false,
        toolChoice: false,
        imageInput: false,
        documentInput: false,
        outputSchema: true,
        reasoning: false,
      },
      async completion(): Promise<CompletionResponse> {
        const proposalJson = JSON.stringify({
          diagnosis: "Tool searchOrders rejects non-ISO dates.",
          rationale: "Clarify YYYY-MM-DD in instructions and raise maxTurns to 5.",
          patch: {
            instructions: "Help customers find orders using YYYY-MM-DD dates.",
            maxTurns: 5,
          },
        });
        return {
          choice: [{ type: "text", text: proposalJson }],
          usage: makeUsage(80, 40),
          rawResponse: {},
        };
      },
    };

    const initialHarness = createOrderHarness(orderModel);
    const rsi = createRsi({
      harness: initialHarness,
      store,
      coach: {
        model: coachModel,
        minFailedRunsToTrigger: 1,
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "order_found", minQualityDelta: 0.5 },
      },
      rollout: { mode: "auto" },
    });

    await expect(rsi.generate({ prompt: "Find my order" })).rejects.toThrow();

    const cycle = await rsi.evolve();
    expect(cycle.status).toBe("promoted");
    expect(cycle.coachUsage?.totalTokens).toBe(120);

    const tighterHarness = defineEvolvableAgent({
      id: "order-support",
      models: { primary: orderModel },
      tools: [
        createTool({
          name: "searchOrders",
          description: "Look up customer orders by date.",
          inputSchema: z.object({ date: z.string() }),
          execute: ({ date }) => `ORDER-99 (${date})`,
        }),
      ],
      evolvable: {
        instructions: { initial: "Tighter baseline.", maxLength: 2_000 },
        maxTurns: { initial: 2, min: 2, max: 3 },
      },
    });
    const redeployedRsi = createRsi({
      harness: tighterHarness,
      store,
      coach: { model: coachModel },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
      },
    });

    const resolved = await redeployedRsi.resolveAgent({ sessionId: "after-deploy" });
    expect(resolved.agent.defaultMaxTurns).toBe(2);
    expect(resolved.agent.instructions).toBe("Tighter baseline.");
  });

  it("supports rsi.stream() with matching runId for recordFeedback and redacts boundary-straddling secrets", async () => {
    const store = createInMemoryRsiStore();
    const streamingModel: StreamingCompletionModel = {
      provider: "test",
      modelId: "stream-model",
      capabilities: {
        streaming: true,
        tools: false,
        toolChoice: false,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(): Promise<CompletionResponse> {
        return {
          choice: [{ type: "text", text: "streamed reply" }],
          usage: makeUsage(10, 5),
          rawResponse: {},
        };
      },
      streamCompletion() {
        async function* chunks() {
          yield { type: "text_delta" as const, delta: "streamed " };
          yield { type: "text_delta" as const, delta: "reply" };
          yield {
            type: "final" as const,
            response: {
              choice: [{ type: "text" as const, text: "streamed reply" }],
              usage: makeUsage(10, 5),
              rawResponse: {},
            },
          };
        }

        return chunks();
      },
    };

    const harness = defineEvolvableAgent({
      id: "stream-agent",
      models: { primary: streamingModel },
      evolvable: { instructions: { initial: "base" } },
    });
    const rsi = createRsi({
      harness,
      store,
      coach: {
        async propose() {
          throw new Error("not used");
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
      },
    });

    const prefixPadding = "x".repeat(1_990);
    const boundarySecret = "sk-boundarySecretToken987654321";
    const { stream, rsi: meta } = await rsi.stream({
      prompt: `${prefixPadding} ${boundarySecret} trailing`,
      sessionId: "stream-sess",
    });
    const text = await stream.text;
    expect(text).toBe("streamed reply");

    const storedRun = await store.getRun(meta.runId);
    expect(storedRun).toBeDefined();
    expect(storedRun?.prompt).not.toContain("sk-boundary");

    const fb = await rsi.recordFeedback(meta.runId, {
      score: 1,
      label: "contact:alice@example.com",
    });
    expect(fb.runId).toBe(meta.runId);
    expect(fb.label).not.toContain("alice@example.com");
  });

  it("supports Anthropic-shaped Coach model via submit-tool extraction and ignores optional metric regressions by default", async () => {
    const store = createInMemoryRsiStore();
    const orderModel = createOrderAwareModel();
    const anthropicStyleCoach: CompletionModel = {
      provider: "anthropic",
      modelId: "claude-sonnet-test",
      capabilities: {
        streaming: false,
        tools: true,
        toolChoice: true,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(request): Promise<CompletionResponse> {
        expect(request.outputSchema).toBeUndefined();
        expect(request.tools.some((tool) => tool.name === "submit")).toBe(true);
        return {
          choice: [
            {
              type: "tool-call",
              toolCallId: "submit-1",
              toolName: "submit",
              input: {
                diagnosis: "Non-ISO dates fail searchOrders.",
                rationale: "Add YYYY-MM-DD instruction.",
                patch: {
                  instructions: "Use YYYY-MM-DD dates when calling searchOrders.",
                },
              },
            },
          ],
          usage: makeUsage(60, 30),
          rawResponse: {},
        };
      },
    };

    const cases = defineEvalCases([{ id: "c1", input: "Find order", expected: "ORDER-99" }]);
    const requiredMetric = defineMetric<string, string, boolean, string, "order_found">({
      name: "order_found",
      required: true,
      dataType: "BOOLEAN",
      evaluate({ output, case: testCase }) {
        const ok = output.includes(testCase.expected ?? "");
        return ok ? EvalOutcome.pass(true) : EvalOutcome.fail(false);
      },
    });
    const optionalMetric = defineMetric<string, string, boolean, string, "optional_style">({
      name: "optional_style",
      required: false,
      dataType: "BOOLEAN",
      evaluate({ output }) {
        const ok = !output.includes("ORDER-99");
        return ok ? EvalOutcome.pass(true) : EvalOutcome.fail(false);
      },
    });

    const rsi = createRsi({
      harness: createOrderHarness(orderModel),
      store,
      coach: {
        model: anthropicStyleCoach,
        minFailedRunsToTrigger: 1,
      },
      evals: {
        suite: {
          name: "optional-metric-suite",
          cases,
          metrics: [requiredMetric, optionalMetric] as const,
        },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: {
          primaryMetric: "order_found",
          minQualityDelta: 0.5,
          maxRegressions: 0,
          includeOptionalMetrics: false,
        },
      },
      rollout: { mode: "auto" },
    });

    await expect(rsi.generate({ prompt: "Find order" })).rejects.toThrow();

    const cycle = await rsi.evolve();
    expect(cycle.status).toBe("promoted");
  });

  it("serializes concurrent evolve() calls, respects concurrent pause(), prevents duplicate pending spam, and isolates agents", async () => {
    const store = createInMemoryRsiStore();
    const orderModel = createOrderAwareModel();
    let releaseCoach!: () => void;
    const coachEntered = new Promise<void>((resolve) => {
      releaseCoach = resolve;
    });
    let allowCoachFinish!: () => void;
    const waitForCoach = new Promise<void>((resolve) => {
      allowCoachFinish = resolve;
    });

    const rsiA = createRsi({
      harness: createOrderHarness(orderModel),
      store,
      coach: {
        minFailedRunsToTrigger: 1,
        async propose() {
          releaseCoach();
          await waitForCoach;
          return {
            proposal: {
              diagnosis: "Missing ISO date rule.",
              rationale: "Specify YYYY-MM-DD.",
              patch: { instructions: "Always use YYYY-MM-DD." },
            },
          };
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "order_found", minQualityDelta: 0.5 },
      },
      rollout: { mode: "auto" },
      budgets: { maxCyclesPerDay: 1 },
    });

    await expect(rsiA.generate({ prompt: "Find order" })).rejects.toThrow();

    const evolvePromise = rsiA.evolve();
    await coachEntered;

    const concurrentSkip = await rsiA.evolve();
    expect(concurrentSkip.status).toBe("skipped");

    await rsiA.pause();
    allowCoachFinish();

    const evolveOutcome = await evolvePromise;
    expect(evolveOutcome.status).toBe("pending_approval");
    const rolloutA = await rsiA.getRollout();
    expect(rolloutA.paused).toBe(true);
    expect(rolloutA.championId).not.toBe(evolveOutcome.candidateRevisionId);

    await rsiA.resume();
    const duplicatePendingSkip = await rsiA.evolve();
    expect(duplicatePendingSkip.status).toBe("skipped");

    for (let tick = 0; tick < 110; tick += 1) {
      await rsiA.evolve();
    }

    await rsiA.reject(evolveOutcome.candidateRevisionId!, "Test budget after skips");
    const budgetBlocked = await rsiA.evolve();
    expect(budgetBlocked.status).toBe("skipped");
    expect(budgetBlocked.reason).toContain("Daily evolution budget reached");

    const rsiB = createRsi({
      harness: defineEvolvableAgent({
        id: "other-agent",
        models: { primary: orderModel },
        evolvable: { instructions: { initial: "Other agent" } },
      }),
      store,
      coach: {
        async propose() {
          throw new Error("not used");
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
      },
    });
    await rsiB.bootstrap();

    expect(await rsiB.getRevision(rolloutA.championId)).toBeUndefined();
    await expect(rsiB.resolveRevision({ revisionId: rolloutA.championId })).rejects.toThrow();
    await expect(
      rsiA.rollback({ targetRevisionId: evolveOutcome.candidateRevisionId! }),
    ).rejects.toThrow(RsiStateError);
  });

  it("handles cold-start bootstrap contention without failing hot-path generate() and blocks stale or canary-conflicting approve()", async () => {
    const store = createInMemoryRsiStore();
    const model: CompletionModel = {
      provider: "test",
      modelId: "approve-guard-model",
      capabilities: {
        streaming: false,
        tools: false,
        toolChoice: false,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(request): Promise<CompletionResponse> {
        const improved = (request.instructions ?? "").includes("GOOD");
        return {
          choice: [{ type: "text", text: improved ? "OK" : "NO" }],
          usage: makeUsage(20, 10),
          rawResponse: {},
        };
      },
    };
    const harness = defineEvolvableAgent({
      id: "bootstrap-guard-agent",
      models: { primary: model },
      evolvable: { instructions: { initial: "BASE", maxLength: 200 } },
    });
    const cases = defineEvalCases([{ id: "c1", input: "hi", expected: "OK" }]);
    const exact = defineMetric<string, string, boolean, string, "exact">({
      name: "exact",
      dataType: "BOOLEAN",
      evaluate({ output, case: testCase }) {
        const ok = output === testCase.expected;
        return ok ? EvalOutcome.pass(true) : EvalOutcome.fail(false);
      },
    });
    const makeRuntime = () =>
      createRsi({
        harness,
        store,
        coach: {
          minFailedRunsToTrigger: 1,
          async propose() {
            return {
              proposal: {
                diagnosis: "Base returns NO.",
                rationale: "Switch to GOOD.",
                patch: { instructions: "GOOD" },
              },
            };
          },
        },
        evals: {
          suite: { name: "guard-suite", cases, metrics: [exact] as const },
          createTarget: (agent) =>
            agentEvalTarget({
              agent,
              output: ({ response }) => response.text,
            }),
          gate: { primaryMetric: "exact", minQualityDelta: 0.5 },
        },
        rollout: {
          mode: "manual",
          canary: { stages: [0.2, 1.0], minRunsPerStage: 2 },
        },
      });

    const peerLock = await store.acquireLock(
      "rollout:bootstrap-guard-agent",
      "other-process",
      30_000,
      new Date(),
    );
    expect(peerLock).toBeDefined();

    let sawContention = false;
    const originalAcquire = store.acquireLock.bind(store);
    store.acquireLock = async (key, owner, ttlMs, at) => {
      const lease = await originalAcquire(key, owner, ttlMs, at);

      if (lease === undefined && key === "rollout:bootstrap-guard-agent" && !sawContention) {
        sawContention = true;
        await store.releaseLock("rollout:bootstrap-guard-agent", "other-process");
      }

      return lease;
    };

    const rsi1 = makeRuntime();
    const firstRun = await rsi1.generate({ prompt: "hi", sessionId: "cold-1" });
    expect(sawContention).toBe(true);
    expect(firstRun.type).toBe("response");
    store.acquireLock = originalAcquire;

    await rsi1.recordFeedback(firstRun.rsi.runId, { score: 0, label: "bad" });
    const cycle = await rsi1.evolve();
    expect(cycle.status).toBe("pending_approval");
    const pendingId = cycle.candidateRevisionId!;

    const rollout = await rsi1.getRollout();
    const altRevisionId = "rev_alt_champion";
    await store.putRevision({
      id: altRevisionId,
      agentId: harness.id,
      parentId: rollout.championId,
      skeletonHash: harness.skeletonHash,
      config: { instructions: "GOOD_ALT" },
      rationale: "Alternative champion",
      evidenceRunIds: [],
      status: "pending_approval",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await rsi1.approve(altRevisionId);
    await expect(rsi1.approve(pendingId)).rejects.toThrow(/canary.*active/i);

    await rsi1.promote(altRevisionId);
    await expect(rsi1.approve(pendingId)).rejects.toThrow(/no longer the active champion/i);
  });

  it("renews evolve lease during long runs and drains in-flight renewals before releasing the lock", async () => {
    const store = createInMemoryRsiStore();
    const orderModel = createOrderAwareModel();
    const harness = createOrderHarness(orderModel);

    let renewalCount = 0;
    let releaseRenewal!: () => void;
    let renewalStarted!: () => void;
    const renewalInFlight = new Promise<void>((resolve) => {
      renewalStarted = resolve;
    });
    const allowRenewalToComplete = new Promise<void>((resolve) => {
      releaseRenewal = resolve;
    });

    const originalAcquire = store.acquireLock.bind(store);
    let initialEvolveOwner: string | undefined;

    store.acquireLock = async (key, owner, ttlMs, at) => {
      if (key === "evolve:order-support") {
        if (initialEvolveOwner === undefined) {
          initialEvolveOwner = owner;
        } else if (owner === initialEvolveOwner) {
          renewalCount += 1;

          if (renewalCount === 2) {
            renewalStarted();
            await allowRenewalToComplete;
          }
        }
      }

      return originalAcquire(key, owner, ttlMs, at);
    };

    let finishCoach!: () => void;
    const coachDone = new Promise<void>((resolve) => {
      finishCoach = resolve;
    });

    const rsi = createRsi({
      harness,
      store,
      coach: {
        minFailedRunsToTrigger: 1,
        async propose() {
          await coachDone;
          return {
            proposal: {
              diagnosis: "Missing ISO date rule.",
              rationale: "Specify YYYY-MM-DD.",
              patch: { instructions: "Use YYYY-MM-DD dates." },
            },
          };
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "order_found", minQualityDelta: 0.5 },
      },
      rollout: { mode: "manual" },
      budgets: { lockTtlMs: 90 },
    });

    await expect(rsi.generate({ prompt: "Find order" })).rejects.toThrow();

    const evolvePromise = rsi.evolve();
    await renewalInFlight;

    const concurrentWhileRenewed = await rsi.evolve();
    expect(concurrentWhileRenewed.status).toBe("skipped");

    finishCoach();
    setTimeout(() => {
      releaseRenewal();
    }, 15);

    const cycle = await evolvePromise;
    expect(cycle.status).toBe("pending_approval");
    expect(renewalCount).toBeGreaterThanOrEqual(2);

    const postReleaseLease = await originalAcquire(
      "evolve:order-support",
      "fresh-worker",
      5_000,
      new Date(),
    );
    expect(postReleaseLease?.owner).toBe("fresh-worker");
  });

  it("parks passing candidate at pending_approval instead of leaving evaluating if post-gate rollout lock is contended", async () => {
    const store = createInMemoryRsiStore();
    const orderModel = createOrderAwareModel();
    const harness = createOrderHarness(orderModel);

    const rsi = createRsi({
      harness,
      store,
      coach: {
        minFailedRunsToTrigger: 1,
        async propose() {
          await store.acquireLock("rollout:order-support", "other-operator", 30_000, new Date());
          return {
            proposal: {
              diagnosis: "Missing ISO date rule.",
              rationale: "Specify YYYY-MM-DD.",
              patch: { instructions: "Use YYYY-MM-DD dates." },
            },
          };
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "order_found", minQualityDelta: 0.5 },
      },
      rollout: { mode: "auto" },
    });

    await expect(rsi.generate({ prompt: "Find order" })).rejects.toThrow();

    const cycle = await rsi.evolve();
    expect(cycle.status).toBe("pending_approval");
    const candidate = await rsi.getRevision(cycle.candidateRevisionId!);
    expect(candidate?.status).toBe("pending_approval");
  });

  it("parks candidate at pending_approval when evolve lease expires before rollout and preserves active status if post-commit releaseLock fails", async () => {
    const store = createInMemoryRsiStore();
    const orderModel = createOrderAwareModel();
    const harness = createOrderHarness(orderModel);
    let clockMs = Date.parse("2026-12-01T12:00:00.000Z");

    const rsiExpiredLease = createRsi({
      harness,
      store,
      now: () => new Date(clockMs),
      coach: {
        minFailedRunsToTrigger: 1,
        async propose() {
          clockMs += 10 * 60_000;
          return {
            proposal: {
              diagnosis: "Missing ISO date rule.",
              rationale: "Specify YYYY-MM-DD.",
              patch: { instructions: "Use YYYY-MM-DD dates." },
            },
          };
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "order_found", minQualityDelta: 0.5 },
      },
      rollout: { mode: "auto" },
      budgets: { lockTtlMs: 60_000 },
    });

    await expect(rsiExpiredLease.generate({ prompt: "Find order" })).rejects.toThrow();

    const expiredCycle = await rsiExpiredLease.evolve();
    expect(expiredCycle.status).toBe("pending_approval");
    expect(expiredCycle.reason).toContain("evolve lease was lost");
    const parkedCandidate = await rsiExpiredLease.getRevision(expiredCycle.candidateRevisionId!);
    expect(parkedCandidate?.status).toBe("pending_approval");

    const store2 = createInMemoryRsiStore();
    const originalRelease = store2.releaseLock.bind(store2);
    let failRolloutRelease = false;
    store2.releaseLock = async (key, owner) => {
      if (failRolloutRelease && key === "rollout:order-support") {
        failRolloutRelease = false;
        throw new Error("Simulated post-commit releaseLock error");
      }

      return originalRelease(key, owner);
    };

    const rsiPostCommit = createRsi({
      harness,
      store: store2,
      coach: {
        minFailedRunsToTrigger: 1,
        async propose() {
          failRolloutRelease = true;
          return {
            proposal: {
              diagnosis: "Missing ISO date rule.",
              rationale: "Specify YYYY-MM-DD.",
              patch: { instructions: "Use YYYY-MM-DD dates." },
            },
          };
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "order_found", minQualityDelta: 0.5 },
      },
      rollout: { mode: "auto" },
    });

    await expect(rsiPostCommit.generate({ prompt: "Find order" })).rejects.toThrow();

    const promotedCycle = await rsiPostCommit.evolve();
    expect(promotedCycle.status).toBe("promoted");
    const promotedRev = await rsiPostCommit.getRevision(promotedCycle.candidateRevisionId!);
    expect(promotedRev?.status).toBe("active");
    const rolloutAfter = await rsiPostCommit.getRollout();
    expect(rolloutAfter.championId).toBe(promotedCycle.candidateRevisionId);
  });

  it("upserts explicit feedback per runId so changing negative feedback to positive clears triage", async () => {
    const store = createInMemoryRsiStore();
    const model: CompletionModel = {
      provider: "test",
      modelId: "simple-model",
      capabilities: {
        streaming: false,
        tools: false,
        toolChoice: false,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(): Promise<CompletionResponse> {
        return {
          choice: [{ type: "text", text: "answer" }],
          usage: makeUsage(10, 5),
          rawResponse: undefined,
        };
      },
    };
    const harness = defineEvolvableAgent({
      id: "feedback-upsert-agent",
      models: { default: model },
      defaultModel: "default",
      evolvable: { instructions: { initial: "Be helpful.", maxLength: 500 } },
    });
    const rsi = createRsi({
      harness,
      store,
      coach: {
        minFailedRunsToTrigger: 1,
        async propose() {
          throw new Error("Coach should not be called after feedback is changed to positive.");
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "order_found", minQualityDelta: 0.5 },
      },
      rollout: { mode: "manual" },
    });

    const run = await rsi.generate({ prompt: "hello" });
    const otherRun = await rsi.generate({ prompt: "second" });
    const first = await rsi.recordFeedback(run.rsi.runId, { score: 0, label: "thumbs_down" });
    await rsi.recordFeedback(otherRun.rsi.runId, { score: 1, label: "other_up" });
    const second = await rsi.recordFeedback(run.rsi.runId, { score: 1, label: "thumbs_up" });

    expect(first.id).toBe(`feedback:${run.rsi.runId}`);
    expect(second.id).toBe(`feedback:${run.rsi.runId}`);

    const storedSignals = await store.listSignals({
      agentId: harness.id,
      runIds: [run.rsi.runId],
    });
    expect(storedSignals).toHaveLength(1);
    expect(storedSignals[0]?.score).toBe(1);

    const allSignals = await store.listSignals({ agentId: harness.id });
    expect(allSignals.map((signal) => signal.id)).toEqual([
      `feedback:${otherRun.rsi.runId}`,
      `feedback:${run.rsi.runId}`,
    ]);

    const cycle = await rsi.evolve();
    expect(cycle.status).toBe("skipped");
    expect(cycle.reason).toContain("0/1 failing runs");
  });

  it("reaps interrupted evaluating revisions and selects unused lineage evidence without reusing consumed runs", async () => {
    const store = createInMemoryRsiStore();
    const model: CompletionModel = {
      provider: "test",
      modelId: "lineage-model",
      capabilities: {
        streaming: false,
        tools: false,
        toolChoice: false,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(request: CompletionRequest): Promise<CompletionResponse> {
        const text = (request.instructions ?? "").includes("YYYY-MM-DD")
          ? "Order ORD-42 found."
          : "Order not found.";
        return {
          choice: [{ type: "text", text }],
          usage: makeUsage(10, 5),
          rawResponse: undefined,
        };
      },
    };
    const harness = defineEvolvableAgent({
      id: "lineage-agent",
      models: { default: model },
      defaultModel: "default",
      evolvable: { instructions: { initial: "Find orders.", maxLength: 500 } },
    });
    const inspectedByCycle: string[][] = [];
    const rejectedHistoryByCycle: string[][] = [];

    const rsi = createRsi({
      harness,
      store,
      coach: {
        minFailedRunsToTrigger: 1,
        async propose(context) {
          inspectedByCycle.push(context.failingRuns.map((run) => run.runId));
          rejectedHistoryByCycle.push(context.rejectedHistory.map((rev) => rev.id));
          return {
            proposal: {
              diagnosis: "Missing ISO date rule.",
              rationale: "Specify YYYY-MM-DD.",
              patch: {
                instructions: `Use YYYY-MM-DD dates (cycle ${inspectedByCycle.length}).`,
              },
            },
          };
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "order_found", minQualityDelta: 0 },
      },
      rollout: { mode: "auto" },
    });

    const initialRollout = await rsi.bootstrap();
    const baselineRev = (await rsi.getRevision(initialRollout.championId))!;
    await store.putRevision({
      ...baselineRev,
      id: "rev_interrupted_eval",
      parentId: baselineRev.id,
      evidenceRunIds: ["run_interrupted"],
      status: "evaluating",
    });
    await store.putRevision({
      ...baselineRev,
      id: "rev_manual_eval",
      parentId: baselineRev.id,
      evidenceRunIds: [],
      status: "evaluating",
    });

    const run1 = await rsi.generate({ prompt: "Find order" });
    const run2 = await rsi.generate({ prompt: "Find order again" });

    await rsi.recordFeedback(run1.rsi.runId, { score: 0 });
    const firstCycle = await rsi.evolve();
    expect(firstCycle.status).toBe("promoted");
    expect(inspectedByCycle[0]).toEqual([run1.rsi.runId]);
    expect(rejectedHistoryByCycle[0]).toContain("rev_interrupted_eval");

    const reaped = await rsi.getRevision("rev_interrupted_eval");
    expect(reaped?.status).toBe("rejected");
    expect(reaped?.rejectionReason).toBe("Interrupted before evaluation completed.");
    expect((await rsi.getRevision("rev_manual_eval"))?.status).toBe("evaluating");

    const secondCycle = await rsi.evolve();
    expect(secondCycle.status).toBe("skipped");
    expect(secondCycle.reason).toContain("0/1 failing runs");

    await rsi.recordFeedback(run2.rsi.runId, { score: 0 });
    const thirdCycle = await rsi.evolve();
    expect(thirdCycle.status).toBe("promoted");
    expect(inspectedByCycle).toHaveLength(2);
    expect(inspectedByCycle[1]).toEqual([run2.rsi.runId]);
  });

  it("reports read-only evolution readiness across global and scoped runs", async () => {
    const store = createInMemoryRsiStore();
    const model: CompletionModel = {
      provider: "test",
      modelId: "readiness-model",
      capabilities: {
        streaming: false,
        tools: false,
        toolChoice: false,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(): Promise<CompletionResponse> {
        return {
          choice: [{ type: "text", text: "ok" }],
          usage: makeUsage(10, 5),
          rawResponse: undefined,
        };
      },
    };
    const harness = defineEvolvableAgent({
      id: "readiness-agent",
      models: { default: model },
      defaultModel: "default",
      evolvable: { instructions: { initial: "Be helpful.", maxLength: 500 } },
    });
    const rsi = createRsi({
      harness,
      store,
      coach: {
        minFailedRunsToTrigger: 2,
        async propose() {
          throw new Error("getEvolveReadiness must not invoke the coach.");
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "order_found", minQualityDelta: 0 },
      },
      rollout: { mode: "manual" },
    });

    await expect(rsi.getEvolveReadiness()).resolves.toEqual({
      failingRunCount: 0,
      minFailedRuns: 2,
      ready: false,
    });
    expect(await store.getRollout(harness.id)).toBeUndefined();
    expect(await store.listRevisions(harness.id)).toEqual([]);

    const tenantRun1 = await rsi.generate({ prompt: "one", scopeKey: "tenant-a" });
    await rsi.recordFeedback(tenantRun1.rsi.runId, { score: 0 });
    await expect(rsi.getEvolveReadiness({ scopeKey: "tenant-a" })).resolves.toEqual({
      failingRunCount: 1,
      minFailedRuns: 2,
      ready: false,
    });
    await expect(rsi.getEvolveReadiness({ scopeKey: "tenant-b" })).resolves.toEqual({
      failingRunCount: 0,
      minFailedRuns: 2,
      ready: false,
    });

    const tenantRun2 = await rsi.generate({ prompt: "two", scopeKey: "tenant-a" });
    await rsi.recordFeedback(tenantRun2.rsi.runId, { score: 0 });
    await expect(rsi.getEvolveReadiness({ scopeKey: "tenant-a" })).resolves.toEqual({
      failingRunCount: 2,
      minFailedRuns: 2,
      ready: true,
    });
  });

  it("does not starve lineage evidence when unrelated revisions fill the recent run window", async () => {
    const store = createInMemoryRsiStore();
    const model: CompletionModel = {
      provider: "test",
      modelId: "starvation-model",
      capabilities: {
        streaming: false,
        tools: false,
        toolChoice: false,
        imageInput: false,
        documentInput: false,
        outputSchema: false,
        reasoning: false,
      },
      async completion(request: CompletionRequest): Promise<CompletionResponse> {
        const text = (request.instructions ?? "").includes("YYYY-MM-DD")
          ? "Order ORD-42 found."
          : "Order not found.";
        return {
          choice: [{ type: "text", text }],
          usage: makeUsage(10, 5),
          rawResponse: undefined,
        };
      },
    };
    const harness = defineEvolvableAgent({
      id: "starvation-agent",
      models: { default: model },
      defaultModel: "default",
      evolvable: { instructions: { initial: "Find orders.", maxLength: 500 } },
    });
    const inspectedRunIds: string[] = [];
    const rsi = createRsi({
      harness,
      store,
      coach: {
        minFailedRunsToTrigger: 1,
        maxRunsPerCycle: 1,
        async propose(context) {
          inspectedRunIds.push(...context.failingRuns.map((run) => run.runId));
          return {
            proposal: {
              diagnosis: "Missing ISO date rule.",
              rationale: "Specify YYYY-MM-DD.",
              patch: { instructions: "Use YYYY-MM-DD dates." },
            },
          };
        },
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: { primaryMetric: "order_found", minQualityDelta: 0 },
      },
      rollout: { mode: "auto" },
    });

    const failingGlobalRun = await rsi.generate({ prompt: "Find order" });
    await rsi.recordFeedback(failingGlobalRun.rsi.runId, { score: 0 });

    await rsi.setScopeOverride(
      "noisy-tenant",
      { instructions: "Tenant override instructions." },
      { evaluate: false, directPromote: true },
    );

    for (let index = 0; index < 20; index += 1) {
      await rsi.generate({ prompt: `noise-${index}`, scopeKey: "noisy-tenant" });
    }

    await expect(rsi.getEvolveReadiness()).resolves.toEqual({
      failingRunCount: 1,
      minFailedRuns: 1,
      ready: true,
    });

    const cycle = await rsi.evolve();
    expect(cycle.status).toBe("promoted");
    expect(inspectedRunIds).toEqual([failingGlobalRun.rsi.runId]);
  });
});
