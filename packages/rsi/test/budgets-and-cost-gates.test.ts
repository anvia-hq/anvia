import type {
  CompletionModel,
  CompletionRequest,
  CompletionResponse,
  Usage,
} from "@anvia/core/completion";
import { EvalOutcome, agentEvalTarget, defineEvalCases, defineMetric } from "@anvia/core/evals";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_CACHED_INPUT_TOKEN_WEIGHT,
  RsiBoundsError,
  computeEffectiveCoachTokens,
  createInMemoryRsiStore,
  createRsi,
  defineEvolvableAgent,
  type CoachProposeContext,
  type RsiPromotionPolicy,
} from "../src/index.js";

function makeUsage(inputTokens: number, outputTokens: number, cachedInputTokens = 0): Usage {
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    cachedInputTokens,
    cacheCreationInputTokens: 0,
  };
}

function createTokenControlledModel(options: {
  readonly baselineInput: number;
  readonly candidateInput: number;
}): CompletionModel {
  return {
    provider: "test",
    modelId: "budget-model",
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
      const evolved = (request.instructions ?? "").includes("RULE");
      const inputTokens = evolved ? options.candidateInput : options.baselineInput;
      return {
        choice: [{ type: "text", text: evolved ? "GOOD" : "BAD" }],
        usage: makeUsage(inputTokens, 100),
        rawResponse: {},
      };
    },
  };
}

function createHarness(model: CompletionModel) {
  return defineEvolvableAgent({
    id: "budget-agent",
    models: { primary: model },
    evolvable: {
      instructions: { initial: "Baseline instructions.", maxLength: 1_000 },
    },
  });
}

function createEvalSuite() {
  const cases = defineEvalCases([{ id: "c1", input: "hello", expected: "GOOD" }]);
  const metric = defineMetric<string, string, boolean, string, "matches">({
    name: "matches",
    dataType: "BOOLEAN",
    evaluate({ output, case: testCase }) {
      return output === testCase.expected ? EvalOutcome.pass(true) : EvalOutcome.fail(false);
    },
  });
  return { name: "budget-suite", cases, metrics: [metric] as const };
}

describe("coach billable token accounting and cost-ratio gate floors", () => {
  it("computes billable vs total coach tokens accurately", () => {
    expect(DEFAULT_CACHED_INPUT_TOKEN_WEIGHT).toBe(0.1);
    const cachedHeavy = makeUsage(187_000, 4_726, 100_000);
    expect(cachedHeavy.totalTokens).toBe(191_726);
    expect(computeEffectiveCoachTokens(cachedHeavy)).toBe(101_726);
    expect(computeEffectiveCoachTokens(cachedHeavy, { cachedInputTokenWeight: 0 })).toBe(91_726);
    expect(computeEffectiveCoachTokens(cachedHeavy, { mode: "total" })).toBe(191_726);

    const inflatedCache = makeUsage(1_000, 200, 5_000);
    expect(computeEffectiveCoachTokens(inflatedCache, { cachedInputTokenWeight: 0 })).toBe(200);

    const missingTotal = {
      inputTokens: 800,
      outputTokens: 200,
      totalTokens: 0,
      cachedInputTokens: 0,
      cacheCreationInputTokens: 0,
    };
    expect(computeEffectiveCoachTokens(missingTotal, { mode: "total" })).toBe(1_000);

    const zeroInputWithOutput = {
      inputTokens: 0,
      outputTokens: 300,
      totalTokens: 500,
      cachedInputTokens: 400,
      cacheCreationInputTokens: 0,
    };
    expect(computeEffectiveCoachTokens(zeroInputWithOutput, { cachedInputTokenWeight: 0 })).toBe(
      300,
    );

    const nanCached = {
      inputTokens: 1_000,
      outputTokens: 200,
      totalTokens: 1_200,
      cachedInputTokens: Number.NaN,
      cacheCreationInputTokens: 0,
    };
    expect(computeEffectiveCoachTokens(nanCached)).toBe(1_200);

    expect(() => computeEffectiveCoachTokens(cachedHeavy, { cachedInputTokenWeight: 1.5 })).toThrow(
      RsiBoundsError,
    );
    expect(() =>
      computeEffectiveCoachTokens(cachedHeavy, {
        mode: "invalid" as "billable",
      }),
    ).toThrow(RsiBoundsError);
  });

  it("applies billable cached-token accounting and exposes budget + abortSignal to custom coaches", async () => {
    const cachedHeavyUsage = makeUsage(187_000, 4_726, 100_000);
    const controller = new AbortController();
    let capturedContext: CoachProposeContext | undefined;

    const runWithMode = async (mode: "billable" | "total") => {
      const store = createInMemoryRsiStore();
      const model = createTokenControlledModel({ baselineInput: 900, candidateInput: 900 });
      const rsi = createRsi({
        harness: createHarness(model),
        store,
        coach: {
          minFailedRunsToTrigger: 1,
          propose: async (context) => {
            capturedContext = context;
            return {
              proposal: {
                diagnosis: "Needs RULE.",
                rationale: "Add RULE to instructions.",
                patch: { instructions: "Follow RULE carefully." },
              },
              usage: cachedHeavyUsage,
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
          gate: { primaryMetric: "matches", minQualityDelta: 0.5 },
        },
        budgets: {
          maxCoachTokensPerCycle: 120_000,
          coachTokenBudgetMode: mode,
        },
      });

      const run = await rsi.generate({ prompt: "trigger" });
      await rsi.recordFeedback(run.rsi.runId, { score: 0 });
      return rsi.evolve({ abortSignal: controller.signal });
    };

    const billableCycle = await runWithMode("billable");
    expect(billableCycle.status).toBe("pending_approval");
    expect(capturedContext?.abortSignal).toBe(controller.signal);
    expect(capturedContext?.budget?.maxTokens).toBe(120_000);
    expect(capturedContext?.budget?.tokenBudgetMode).toBe("billable");
    expect(capturedContext?.budget?.cachedInputTokenWeight).toBe(0.1);
    expect(capturedContext?.budget?.computeEffectiveTokens(cachedHeavyUsage)).toBe(101_726);

    const totalCycle = await runWithMode("total");
    expect(totalCycle.status).toBe("error");
    expect(totalCycle.reason).toContain("191726");
  });

  it("supports minBaselineTokensForCostGate and maxTokenDeltaAllowance on cost-ratio gates", async () => {
    const runGateCase = async (input: {
      readonly baselineInput: number;
      readonly candidateInput: number;
      readonly gate: RsiPromotionPolicy;
    }) => {
      const store = createInMemoryRsiStore();
      const model = createTokenControlledModel({
        baselineInput: input.baselineInput,
        candidateInput: input.candidateInput,
      });
      const rsi = createRsi({
        harness: createHarness(model),
        store,
        coach: {
          minFailedRunsToTrigger: 1,
          propose: async () => ({
            proposal: {
              diagnosis: "Needs RULE.",
              rationale: "Add RULE.",
              patch: { instructions: "Follow RULE." },
            },
          }),
        },
        evals: {
          suite: createEvalSuite(),
          createTarget: (agent) =>
            agentEvalTarget({
              agent,
              output: ({ response }) => response.text,
            }),
          gate: {
            primaryMetric: "matches",
            minQualityDelta: 0.5,
            ...input.gate,
          },
        },
      });

      const run = await rsi.generate({ prompt: "hi" });
      await rsi.recordFeedback(run.rsi.runId, { score: 0 });
      const cycle = await rsi.evolve();
      const receipt =
        cycle.candidateRevisionId !== undefined
          ? await store.getLatestEvalReceipt(cycle.candidateRevisionId)
          : undefined;
      return { cycle, receipt };
    };

    const strict = await runGateCase({
      baselineInput: 900,
      candidateInput: 1_480,
      gate: { maxCostRatio: 1.25 },
    });
    expect(strict.cycle.status).toBe("gate_failed");
    expect(strict.receipt?.costRatio).toBeCloseTo(1.58, 2);

    const withFloor = await runGateCase({
      baselineInput: 900,
      candidateInput: 1_480,
      gate: { maxCostRatio: 1.25, minBaselineTokensForCostGate: 5_000 },
    });
    expect(withFloor.cycle.status).toBe("pending_approval");
    expect(withFloor.receipt?.costRatio).toBeCloseTo(1.58, 2);

    const aboveFloorStillFails = await runGateCase({
      baselineInput: 5_900,
      candidateInput: 9_900,
      gate: { maxCostRatio: 1.25, minBaselineTokensForCostGate: 5_000 },
    });
    expect(aboveFloorStillFails.cycle.status).toBe("gate_failed");

    const withinDeltaAllowance = await runGateCase({
      baselineInput: 900,
      candidateInput: 1_480,
      gate: { maxCostRatio: 1.25, maxTokenDeltaAllowance: 600 },
    });
    expect(withinDeltaAllowance.cycle.status).toBe("pending_approval");

    const exceedsDeltaAllowance = await runGateCase({
      baselineInput: 900,
      candidateInput: 1_700,
      gate: { maxCostRatio: 1.25, maxTokenDeltaAllowance: 600 },
    });
    expect(exceedsDeltaAllowance.cycle.status).toBe("gate_failed");
  });

  it("blocks dollar-cost tier regressions even when token counts stay within token floor/allowance", async () => {
    const store = createInMemoryRsiStore();
    const cheapModel = createTokenControlledModel({ baselineInput: 900, candidateInput: 900 });
    const expensiveModel = createTokenControlledModel({ baselineInput: 900, candidateInput: 900 });
    const harness = defineEvolvableAgent({
      id: "dollar-cost-agent",
      models: { cheap: cheapModel, expensive: expensiveModel },
      evolvable: {
        instructions: { initial: "Baseline instructions.", maxLength: 1_000 },
        model: { initial: "cheap", allowed: ["cheap", "expensive"] },
      },
    });
    const baseSuite = createEvalSuite();
    const rsi = createRsi({
      harness,
      store,
      coach: {
        minFailedRunsToTrigger: 1,
        propose: async () => ({
          proposal: {
            diagnosis: "Switch to expensive model and add RULE.",
            rationale: "Upgrade model tier.",
            patch: { instructions: "Follow RULE.", model: "expensive" },
          },
        }),
      },
      evals: {
        suite: {
          ...baseSuite,
          targetUsage: () => makeUsage(900, 100),
          cost: {
            currency: "USD",
            calculate: ({ output }) => (output === "GOOD" ? 1.0 : 0.1),
          },
        },
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => response.text,
          }),
        gate: {
          primaryMetric: "matches",
          minQualityDelta: 0.5,
          maxCostRatio: 1.25,
          minBaselineTokensForCostGate: 5_000,
          maxTokenDeltaAllowance: 600,
        },
      },
    });

    const run = await rsi.generate({ prompt: "hi" });
    await rsi.recordFeedback(run.rsi.runId, { score: 0 });
    const cycle = await rsi.evolve();
    expect(cycle.status).toBe("gate_failed");
    expect(cycle.reason).toContain("Cost ratio (10.000)");
  });

  it("rejects candidate revision cleanly if abortSignal aborts mid-evaluation", async () => {
    const store = createInMemoryRsiStore();
    const controller = new AbortController();
    const model = createTokenControlledModel({ baselineInput: 900, candidateInput: 900 });
    const rsi = createRsi({
      harness: createHarness(model),
      store,
      coach: {
        minFailedRunsToTrigger: 1,
        propose: async () => ({
          proposal: {
            diagnosis: "Needs RULE.",
            rationale: "Add RULE.",
            patch: { instructions: "Follow RULE." },
          },
        }),
      },
      evals: {
        suite: createEvalSuite(),
        createTarget: (agent) =>
          agentEvalTarget({
            agent,
            output: ({ response }) => {
              controller.abort(new Error("Worker shutdown"));
              return response.text;
            },
          }),
      },
    });

    const run = await rsi.generate({ prompt: "hi" });
    await rsi.recordFeedback(run.rsi.runId, { score: 0 });
    const cycle = await rsi.evolve({ abortSignal: controller.signal });
    expect(cycle.status).toBe("error");
    const candidate = await store.getRevision(cycle.candidateRevisionId!);
    expect(candidate?.status).toBe("rejected");
  });

  it("rejects negative budget weights or cost-gate floors at creation time", () => {
    const model = createTokenControlledModel({ baselineInput: 100, candidateInput: 100 });
    expect(() =>
      createRsi({
        harness: createHarness(model),
        coach: {
          propose: async () => ({
            proposal: { diagnosis: "noop", rationale: "noop", patch: {} },
          }),
        },
        evals: {
          suite: createEvalSuite(),
          createTarget: (agent) =>
            agentEvalTarget({
              agent,
              output: ({ response }) => response.text,
            }),
          gate: { minBaselineTokensForCostGate: -10 },
        },
      }),
    ).toThrow(RsiBoundsError);
  });
});
