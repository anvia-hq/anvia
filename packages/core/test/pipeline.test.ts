import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";
import {
  type ChoiceAnswer,
  check,
  choice,
  type DecisionAnswers,
  type DecisionModel,
  DecisionProviderOutputError,
  type DecisionQuestions,
  type DecisionRequest,
  type DecisionResult,
  score,
} from "../src/decision";
import type { AgentRunStartArgs } from "../src/observability";
import type { PipelineObserver, PipelineObserverMap } from "../src/pipeline";
import {
  Agent,
  AgentRunBlockedError,
  AssistantContent,
  type CompletionModel,
  type CompletionRequest,
  type CompletionResponse,
  createObserver,
  createTool,
  defineGuardrailPolicy,
  defineInputGuardrail,
  Pipeline,
  PipelineAgentSuspensionError,
  Usage,
} from "./helpers/imports";

class QueueModel implements CompletionModel {
  readonly provider = "test";
  readonly modelId = "test";
  readonly capabilities = {
    streaming: false,
    tools: true,
    toolChoice: true,
    imageInput: true,
    documentInput: true,
    outputSchema: true,
    reasoning: true,
  };
  readonly requests: CompletionRequest[] = [];

  constructor(private readonly responses: CompletionResponse[]) {}

  async completion(request: CompletionRequest): Promise<CompletionResponse> {
    this.requests.push(request);
    const response = this.responses.shift();

    if (response === undefined) throw new Error("No queued response");

    return response;
  }
}

describe("Pipeline", () => {
  it("validates constructor options", () => {
    const pipeline = new Pipeline({ id: " ticket-triage ", inputSchema: z.string() });
    expect(pipeline.id).toBe("ticket-triage");
    expect(() => new Pipeline({ id: "   ", inputSchema: z.string() })).toThrow(
      "Pipeline id must be a non-empty string",
    );
    expect(() => new Pipeline({ id: 42 as unknown as string, inputSchema: z.string() })).toThrow(
      "Pipeline id must be a string",
    );
    expect(
      () => new Pipeline({ id: "invalid-schema", inputSchema: {} as z.ZodType<string> }),
    ).toThrow("Pipeline inputSchema must be a Zod schema");
    expect(
      () =>
        new Pipeline({
          id: "missing-primary",
          inputSchema: z.string(),
          observability: { observers: {}, primaryTrace: "lens" },
        }),
    ).toThrow('Pipeline primaryTrace "lens" must name a configured observer');
  });

  it("exposes the input schema and keeps it on every derived Pipeline", () => {
    const inputSchema = z.object({ ticket: z.string() });
    const base = new Pipeline({ id: "with-schema", inputSchema });
    const derived = base
      .step({ id: "read", run: ({ input }) => input.ticket })
      .step({ id: "shout", run: ({ input }) => input.toUpperCase() });

    expect(base.inputSchema).toBe(inputSchema);
    expect(derived.inputSchema).toBe(inputSchema);
  });

  it("observes runs and stages and propagates the primary stage trace to Agents", async () => {
    const events: string[] = [];
    let agentStart: AgentRunStartArgs | undefined;
    const pipelineObserver: PipelineObserver = {
      startRun(args) {
        events.push(`run:start:${args.pipelineId}:${String(args.input)}`);
        return {
          trace: { traceId: "pipeline-trace", observationId: "pipeline-root" },
          startStage(stage) {
            events.push(`stage:start:${stage.path.join("/")}:${String(stage.input)}`);
            return {
              trace: {
                traceId: "pipeline-trace",
                observationId: `stage-${stage.node.id}`,
              },
              end(end) {
                events.push(`stage:end:${end.node.id}:${String(end.output)}`);
              },
              error(error) {
                events.push(`stage:error:${error.node.id}`);
              },
            };
          },
          end(end) {
            events.push(`run:end:${String(end.output)}`);
          },
          error(error) {
            events.push(`run:error:${error.status}`);
          },
        };
      },
    };
    const agent = new Agent({
      id: "observed-agent",
      model: new QueueModel([response([AssistantContent.text("answer")])]),
      observability: {
        observers: {
          lens: {
            startRun(args) {
              agentStart = args;
              return { end() {} };
            },
          },
        },
        primaryTrace: "lens",
      },
    });
    const pipeline = new Pipeline({
      id: "observed-pipeline",
      inputSchema: z.string(),
      observability: {
        observers: { lens: pipelineObserver },
        primaryTrace: "lens",
        errorPolicy: "throw",
      },
    })
      .step({ id: "normalize", run: ({ input }) => input.toUpperCase() })
      .agent({
        id: "answer",
        agent,
        suspension: "reject",
        request: ({ input }) => ({ prompt: input }),
      });

    const result = await pipeline.run({ input: "hello", runId: "pipeline-run" });

    expect(result).toEqual({
      runId: "pipeline-run",
      output: "answer",
      trace: {
        observer: "lens",
        traceId: "pipeline-trace",
        observationId: "pipeline-root",
      },
    });
    expect(agentStart?.trace).toMatchObject({
      traceId: "pipeline-trace",
      parentObservationId: "stage-answer",
    });
    expect(events).toEqual([
      "run:start:observed-pipeline:hello",
      "stage:start:normalize:hello",
      "stage:end:normalize:HELLO",
      "stage:start:answer:HELLO",
      "stage:end:answer:answer",
      "run:end:answer",
    ]);
  });

  it("reports input validation failures to run observability", async () => {
    const errors: unknown[] = [];
    const pipeline = new Pipeline({
      id: "observed-validation",
      inputSchema: z.string(),
      observability: {
        observers: {
          test: {
            startRun() {
              return {
                end() {},
                error(args) {
                  errors.push(args);
                },
              };
            },
          },
        },
      },
    });

    await expect(pipeline.run({ input: 42 as never, runId: "invalid-run" })).rejects.toThrow();
    expect(errors).toEqual([
      expect.objectContaining({
        runId: "invalid-run",
        pipelineId: "observed-validation",
        status: "failed",
      }),
    ]);
  });

  it("isolates Pipeline observability failures unless strict delivery is requested", async () => {
    const failingObserver: PipelineObserver = {
      startRun() {
        throw new Error("telemetry unavailable");
      },
    };
    const relaxed = new Pipeline({
      id: "relaxed-observability",
      inputSchema: z.string(),
      observability: { observers: { failing: failingObserver } },
    });
    const strict = new Pipeline({
      id: "strict-observability",
      inputSchema: z.string(),
      observability: {
        observers: { failing: failingObserver },
        errorPolicy: "throw",
      },
    });

    await expect(relaxed.run({ input: "hello" })).resolves.toMatchObject({ output: "hello" });
    await expect(strict.run({ input: "hello" })).rejects.toMatchObject({
      name: "PipelineObserverDispatchError",
      phase: "startRun",
    });
  });

  it("does not propagate a Pipeline trace into an Agent with a different primary observer", async () => {
    let agentStart: AgentRunStartArgs | undefined;
    const agent = new Agent({
      id: "other-observer-agent",
      model: new QueueModel([response([AssistantContent.text("answer")])]),
      observability: {
        observers: {
          agentTelemetry: {
            startRun(args) {
              agentStart = args;
              return { end() {} };
            },
          },
        },
        primaryTrace: "agentTelemetry",
      },
    });
    const pipeline = new Pipeline({
      id: "other-observer-pipeline",
      inputSchema: z.string(),
      observability: {
        observers: {
          pipelineTelemetry: {
            startRun() {
              return {
                trace: { traceId: "pipeline-trace", observationId: "pipeline-root" },
                startStage: () => ({
                  trace: { traceId: "pipeline-trace", observationId: "pipeline-stage" },
                  end() {},
                }),
                end() {},
              };
            },
          },
        },
        primaryTrace: "pipelineTelemetry",
      },
    }).agent({
      id: "answer",
      agent,
      suspension: "reject",
      request: ({ input }) => ({ prompt: input }),
    });

    await pipeline.run({ input: "hello" });

    expect(agentStart?.trace).toBeUndefined();
  });

  describe("Agent trace linking", () => {
    function observedAgent(primaryTrace: string | undefined) {
      const starts: AgentRunStartArgs[] = [];
      const agent = new Agent({
        id: "linked-agent",
        model: new QueueModel([response([AssistantContent.text("answer")])]),
        observability: {
          observers: {
            lens: {
              startRun(args) {
                starts.push(args);
                return { end() {} };
              },
            },
          },
          primaryTrace,
        },
      });
      return { agent, starts };
    }

    function observedPipeline(primaryTrace: string | undefined, extra: PipelineObserverMap = {}) {
      return new Pipeline({
        id: "linked-pipeline",
        inputSchema: z.string(),
        observability: {
          observers: {
            lens: {
              startRun: () => ({
                trace: { traceId: "pipeline-trace", observationId: "pipeline-root" },
                startStage: (stage) => ({
                  trace: {
                    traceId: "pipeline-trace",
                    observationId: `stage-${stage.node.id}`,
                  },
                  end() {},
                }),
                end() {},
              }),
            },
            ...extra,
          },
          primaryTrace,
        },
      });
    }

    it.each([
      { pipelineTrace: undefined, agentTrace: "lens" },
      { pipelineTrace: "lens", agentTrace: undefined },
      { pipelineTrace: undefined, agentTrace: undefined },
    ])(
      "links through the only observer when primaryTrace is omitted (pipeline: $pipelineTrace, agent: $agentTrace)",
      async ({ pipelineTrace, agentTrace }) => {
        const { agent, starts } = observedAgent(agentTrace);
        const result = await observedPipeline(pipelineTrace)
          .agent({
            id: "answer",
            agent,
            suspension: "reject",
            request: ({ input }) => ({ prompt: input }),
          })
          .run({ input: "hello" });

        expect(starts[0]?.trace).toMatchObject({
          traceId: "pipeline-trace",
          parentObservationId: "stage-answer",
        });
        expect(result.trace?.observer).toBe(pipelineTrace);
      },
    );

    it("does not guess between several observers", async () => {
      const { agent, starts } = observedAgent("lens");
      await observedPipeline(undefined, { audit: { startRun: () => undefined } })
        .agent({
          id: "answer",
          agent,
          suspension: "reject",
          request: ({ input }) => ({ prompt: input }),
        })
        .run({ input: "hello" });

      expect(starts[0]?.trace).toBeUndefined();
    });

    it("gives steps a trace that links the Agent runs they start", async () => {
      const { agent, starts } = observedAgent("lens");
      await observedPipeline("lens")
        .step({
          id: "draft",
          run: async ({ input, trace }) => {
            const result = await agent.generate({ prompt: input, trace });
            return result.type;
          },
        })
        .run({ input: "hello" });

      expect(starts[0]?.trace).toMatchObject({
        traceId: "pipeline-trace",
        parentObservationId: "stage-draft",
      });
    });

    it("leaves the step trace undefined without observability", async () => {
      const result = await new Pipeline({ id: "untraced", inputSchema: z.string() })
        .step({ id: "check", run: ({ trace }) => trace === undefined })
        .run({ input: "hello" });

      expect(result.output).toBe(true);
    });
  });

  it("runs typed sync and async object stages", async () => {
    const pipeline = new Pipeline({ id: "steps", inputSchema: z.number() })
      .step({ id: "increment", run: ({ input }) => input + 1 })
      .step({ id: "label", run: async ({ input }) => `value:${input}` });

    const result = await pipeline.run({ input: 2, runId: "run_steps" });

    expectTypeOf(result.output).toEqualTypeOf<string>();
    expect(result).toEqual({ runId: "run_steps", output: "value:3" });
  });

  it("requires stable unique stage ids", () => {
    const base = new Pipeline({ id: "ids", inputSchema: z.string() }).step({
      id: "normalize",
      run: ({ input }) => input,
    });
    expect(() => base.step({ id: "normalize", run: ({ input }) => input })).toThrow(
      'Pipeline stage id "normalize" is already registered',
    );
    expect(() =>
      new Pipeline({ id: "reserved", inputSchema: z.string() }).step({
        id: "$input",
        run: ({ input }) => input,
      }),
    ).toThrow("is reserved");
  });

  it("provides one run context to every mapper", async () => {
    const controller = new AbortController();
    const seen: unknown[] = [];
    const pipeline = new Pipeline({ id: "context", inputSchema: z.string() }).step({
      id: "capture",
      run(context) {
        seen.push(context);
        return context.input.toUpperCase();
      },
    });

    await pipeline.run({
      input: "hello",
      runId: "run_context",
      metadata: { tenantId: "acme" },
      abortSignal: controller.signal,
    });

    expect(seen).toEqual([
      {
        input: "hello",
        runId: "run_context",
        pipelineId: "context",
        runMetadata: { tenantId: "acme" },
        abortSignal: controller.signal,
      },
    ]);
  });

  it("uses asynchronous Zod parsing and preserves transformed types", async () => {
    const pipeline = new Pipeline({
      id: "async-schema",
      inputSchema: z.string().transform(async (value) => value.trim().length),
    }).step({
      id: "double",
      run: ({ input }) => {
        expectTypeOf(input).toEqualTypeOf<number>();
        return input * 2;
      },
    });

    const result = await pipeline.run({ input: " hi " });
    expect(result.output).toBe(4);
  });

  it("rejects cancellation that occurs during asynchronous input validation", async () => {
    const controller = new AbortController();
    const pipeline = new Pipeline({
      id: "async-schema-abort",
      inputSchema: z.string().transform(async (value) => {
        await delay(5);
        controller.abort("stop");
        return value;
      }),
    });

    await expect(
      pipeline.run({ input: "value", abortSignal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("composes a child Pipeline with the same run context", async () => {
    const child = new Pipeline({ id: "suffix", inputSchema: z.string() }).step({
      id: "append",
      run: ({ input, runId, runMetadata }) => `${input}!:${runId}:${runMetadata?.tenant}`,
    });
    const pipeline = new Pipeline({ id: "composed", inputSchema: z.string() })
      .step({ id: "uppercase", run: ({ input }) => input.toUpperCase() })
      .compose({ id: "suffix-boundary", pipeline: child });

    const result = await pipeline.run({
      input: "ok",
      runId: "run_compose",
      metadata: { tenant: "acme" },
    });

    expect(result.output).toBe("OK!:run_compose:acme");
  });

  it("runs named parallel Pipelines and infers their output", async () => {
    const upper = new Pipeline({ id: "upper", inputSchema: z.string() }).step({
      id: "transform",
      run: ({ input }) => input.toUpperCase(),
    });
    const length = new Pipeline({ id: "length", inputSchema: z.string() }).step({
      id: "measure",
      run: async ({ input }) => input.length,
    });
    const pipeline = new Pipeline({ id: "parallel", inputSchema: z.string() }).parallel({
      id: "signals",
      branches: { upper, length },
    });

    const result = await pipeline.run({ input: "anvia" });

    expectTypeOf(result.output).toEqualTypeOf<{ upper: string; length: number }>();
    expect(result.output).toEqual({ upper: "ANVIA", length: 5 });
  });

  it("rejects ambiguous parallel branch ids", () => {
    const branch = new Pipeline({ id: "branch", inputSchema: z.string() });
    const pipeline = new Pipeline({ id: "parallel-ids", inputSchema: z.string() });

    expect(() =>
      pipeline.parallel({
        id: "signals",
        branches: { left: branch, " left ": branch },
      }),
    ).toThrow('Pipeline parallel branch id "left" is already registered');
    expect(() => pipeline.parallel({ id: "signals", branches: { " left ": branch } })).toThrow(
      "must not contain surrounding whitespace",
    );
  });

  it("aborts parallel siblings after the first branch failure", async () => {
    let siblingAborted = false;
    const failing = new Pipeline({ id: "failing", inputSchema: z.string() }).step({
      id: "fail",
      async run() {
        await delay(5);
        throw new Error("branch failed");
      },
    });
    const waiting = new Pipeline({ id: "waiting", inputSchema: z.string() }).step({
      id: "wait",
      run: ({ abortSignal }) =>
        new Promise<string>((resolve, reject) => {
          const timer = setTimeout(() => resolve("late"), 1_000);
          abortSignal?.addEventListener(
            "abort",
            () => {
              siblingAborted = true;
              clearTimeout(timer);
              const error = new Error("aborted");
              error.name = "AbortError";
              reject(error);
            },
            { once: true },
          );
        }),
    });
    const pipeline = new Pipeline({ id: "parallel-failure", inputSchema: z.string() }).parallel({
      id: "branches",
      branches: { failing, waiting },
    });

    await expect(pipeline.run({ input: "value" })).rejects.toThrow("branch failed");
    expect(siblingAborted).toBe(true);
  });

  it("maps Pipeline values explicitly into Agent requests", async () => {
    const model = new QueueModel([response([AssistantContent.text("answer")])]);
    const agent = new Agent({ id: "support", model });
    const pipeline = new Pipeline({
      id: "agent-stage",
      inputSchema: z.object({ q: z.string() }),
    }).agent({
      id: "answer",
      agent,
      suspension: "reject",
      request: ({ input }) => ({ prompt: `Question: ${input.q}` }),
    });

    const result = await pipeline.run({ input: { q: "ping" } });

    expect(result.output).toBe("answer");
    expect(model.requests[0]?.chatHistory.at(-1)).toMatchObject({
      role: "user",
      content: "Question: ping",
    });
  });

  it("preserves schema-backed Agent output", async () => {
    const agent = new Agent({
      id: "typed-agent",
      model: new QueueModel([response([AssistantContent.text('{"answer":"typed"}')])]),
      outputSchema: z.object({ answer: z.string() }),
    });
    const pipeline = new Pipeline({ id: "typed-agent-stage", inputSchema: z.string() }).agent({
      id: "answer",
      agent,
      suspension: "reject",
      request: ({ input }) => ({ prompt: input }),
    });

    const result = await pipeline.run({ input: "question" });
    expectTypeOf(result.output).toEqualTypeOf<{ answer: string }>();
    expect(result.output).toEqual({ answer: "typed" });
  });

  it("explicitly rejects and cancels approval-required Agent stages", async () => {
    let observedError: unknown;
    const guardedTool = createTool({
      name: "guarded",
      description: "Run a guarded operation",
      inputSchema: z.object({}),
      requiresApproval: true,
      execute: () => "approved",
    });
    const agent = new Agent({
      id: "approval-agent",
      model: new QueueModel([response([AssistantContent.toolCall("call_1", "guarded", {})])]),
      tools: [guardedTool],
      observability: {
        observers: {
          test: createObserver({
            startRun() {
              return {
                end() {},
                error({ error }) {
                  observedError = error;
                },
              };
            },
          }),
        },
      },
    });
    const pipeline = new Pipeline({ id: "approval-pipeline", inputSchema: z.string() }).agent({
      id: "guarded-agent",
      agent,
      suspension: "reject",
      request: ({ input }) => ({ prompt: input }),
    });

    const error = await pipeline.run({ input: "run guarded tool" }).catch((failure) => failure);

    expect(error).toBeInstanceOf(PipelineAgentSuspensionError);
    expect(error.result.type).toBe("interaction");
    expect(observedError).toBeUndefined();
  });

  it("preserves blocked Agent errors", async () => {
    const inputGuardrail = defineInputGuardrail({
      id: "block",
      check(_context, { block }) {
        return block({ reason: "blocked" });
      },
    });
    const agent = new Agent({
      id: "blocked-agent",
      model: new QueueModel([]),
      guardrails: defineGuardrailPolicy({ id: "blocked-policy", input: [inputGuardrail] }),
    });
    const pipeline = new Pipeline({ id: "blocked-pipeline", inputSchema: z.string() }).agent({
      id: "blocked",
      agent,
      suspension: "reject",
      request: ({ input }) => ({ prompt: input }),
    });
    await expect(pipeline.run({ input: "stop" })).rejects.toBeInstanceOf(AgentRunBlockedError);
  });

  it("maps Pipeline values explicitly into extraction text", async () => {
    const model = new QueueModel([
      response([AssistantContent.toolCall("submit_1", "submit", { priority: "high" })]),
    ]);
    const pipeline = new Pipeline({
      id: "extractor-stage",
      inputSchema: z.object({ note: z.string() }),
    }).extract({
      id: "priority",
      model,
      outputSchema: z.object({ priority: z.enum(["low", "high"]) }),
      text: ({ input }) => `Extract priority: ${input.note}`,
    });

    const result = await pipeline.run({ input: { note: "urgent" } });
    expect(result.output).toEqual({ priority: "high" });
    expect(model.requests[0]?.chatHistory.at(-1)).toMatchObject({
      content: "Extract priority: urgent",
    });
  });

  it("maps Pipeline values explicitly into decision state", async () => {
    const model = fakeDecisionModel({
      urgent: { type: "check", probability: 0.9 },
      severity: { type: "score", score: 2, rubric: ["low", "medium", "high"] },
    });
    const controller = new AbortController();
    const pipeline = new Pipeline({ id: "decision", inputSchema: z.string() }).decide({
      id: "assess",
      model,
      state: ({ input }) => ({ message: input }),
      questions: {
        urgent: check({ instructions: "Is this urgent?" }),
        severity: score({ instructions: "How severe?", rubric: ["low", "medium", "high"] }),
      },
      providerOptions: { tier: "fast" },
    });

    const result = await pipeline.run({
      input: "Checkout is down",
      abortSignal: controller.signal,
    });

    expectTypeOf(result.output.answers.urgent.probability).toEqualTypeOf<number>();
    expectTypeOf(result.output.answers.severity.rubric).toEqualTypeOf<
      readonly ["low", "medium", "high"]
    >();
    expect(result.output.answers.urgent.probability).toBe(0.9);
    expect(result.output.rawResponse).toEqual({ requestId: "decision" });
    expect(model.requests[0]?.request).toMatchObject({
      state: { message: "Checkout is down" },
      providerOptions: { tier: "fast" },
    });
    expect(model.requests[0]?.abortSignal).toBe(controller.signal);
    expect(pipeline.graph().nodes.find((node) => node.id === "assess")?.kind).toBe("decision");
  });

  it("routes to the single chosen branch and reports a discriminated output", async () => {
    const billingRun = vi.fn(({ input }: { input: string }) => `billing:${input}`);
    const technicalRun = vi.fn(({ input }: { input: string }) => input.length);
    const billing = new Pipeline({ id: "billing", inputSchema: z.string() }).step({
      id: "refund",
      run: billingRun,
    });
    const technical = new Pipeline({ id: "technical", inputSchema: z.string() }).step({
      id: "diagnose",
      run: technicalRun,
    });
    const usage: Usage = { ...Usage.empty(), inputTokens: 12, outputTokens: 3, totalTokens: 15 };
    const model = fakeDecisionModel(
      { route: { type: "choice", choice: "billing", confidence: 0.8 } },
      { usage, failures: [Object.assign(new Error("Unavailable"), { status: 503 })] },
    );
    const pipeline = new Pipeline({ id: "triage", inputSchema: z.string() }).route({
      id: "department",
      model,
      state: ({ input }) => input,
      question: choice({
        instructions: "Which department?",
        options: { billing: "Payments", technical: "Bugs" },
      }),
      branches: { billing, technical },
      retries: { maxAttempts: 2, initialDelayMs: 0, maxDelayMs: 0 },
      providerOptions: { tier: "fast" },
    });
    const controller = new AbortController();
    const paths: string[][] = [];

    const result = await pipeline.run({
      input: "refund please",
      abortSignal: controller.signal,
      observer: {
        onEvent(event) {
          if (event.type === "stage_started") paths.push([...event.path]);
        },
      },
    });

    type Answer = ChoiceAnswer<"billing" | "technical">;
    expectTypeOf(result.output).toEqualTypeOf<
      | { branch: "billing"; answer: Answer; usage?: Usage | undefined; output: string }
      | { branch: "technical"; answer: Answer; usage?: Usage | undefined; output: number }
    >();
    expect(result.output).toEqual({
      branch: "billing",
      answer: { type: "choice", choice: "billing", confidence: 0.8 },
      usage,
      output: "billing:refund please",
    });
    expect(technicalRun).not.toHaveBeenCalled();
    expect(paths).toEqual([
      ["department"],
      ["department", "billing"],
      ["department", "billing", "refund"],
    ]);
    expect(model.requests).toHaveLength(2);
    expect(model.requests[1]?.request).toMatchObject({
      state: "refund please",
      providerOptions: { tier: "fast" },
    });
    expect(model.requests[1]?.abortSignal).toBe(controller.signal);
  });

  it("omits route usage when the provider does not report it", async () => {
    const branch = new Pipeline({ id: "branch", inputSchema: z.string() });
    const pipeline = new Pipeline({ id: "route-usage", inputSchema: z.string() }).route({
      id: "pick",
      model: fakeDecisionModel({ route: { type: "choice", choice: "left" } }),
      state: ({ input }) => input,
      question: choice({ instructions: "Pick", options: { left: null, right: null } }),
      branches: { left: branch, right: branch },
    });

    const result = await pipeline.run({ input: "value" });

    expect(result.output).not.toHaveProperty("usage");
  });

  it("fails both the branch and the route when the chosen branch fails", async () => {
    const failing = new Pipeline({ id: "failing", inputSchema: z.string() }).step({
      id: "explode",
      run: () => {
        throw new Error("branch failed");
      },
    });
    const pipeline = new Pipeline({ id: "route-branch-failure", inputSchema: z.string() }).route({
      id: "pick",
      model: fakeDecisionModel({ route: { type: "choice", choice: "left" } }),
      state: ({ input }) => input,
      question: choice({ instructions: "Pick", options: { left: null, right: null } }),
      branches: { left: failing, right: failing },
    });
    const failed: string[] = [];

    await expect(
      pipeline.run({
        input: "value",
        observer: {
          onEvent(event) {
            if (event.type === "stage_failed") failed.push(event.path.join("/"));
          },
        },
      }),
    ).rejects.toThrow("branch failed");
    expect(failed).toEqual(["pick/left/explode", "pick/left", "pick"]);
  });

  it("produces a route graph with labelled branch edges and joined terminals", () => {
    const branch = new Pipeline({ id: "branch", inputSchema: z.string() }).step({
      id: "handle",
      run: ({ input }) => input,
    });
    const pipeline = new Pipeline({ id: "route-graph", inputSchema: z.string() })
      .route({
        id: "pick",
        model: fakeDecisionModel({}),
        state: ({ input }) => input,
        question: choice({ instructions: "Pick", options: { left: null, right: null } }),
        branches: { left: branch, right: branch },
      })
      .step({ id: "after", run: ({ input }) => input.branch });
    const graph = pipeline.graph();

    expect(
      graph.nodes.map((node) => [node.path.join("/"), node.kind, node.branchOf ?? null]),
    ).toEqual([
      ["$input", "input", null],
      ["pick", "route", null],
      ["pick/left", "branch", "route"],
      ["pick/left/handle", "step", null],
      ["pick/right", "branch", "route"],
      ["pick/right/handle", "step", null],
      ["after", "step", null],
      ["$output", "output", null],
    ]);
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: ["pick"], target: ["pick", "left"], label: "left" }),
        expect.objectContaining({ source: ["pick"], target: ["pick", "right"], label: "right" }),
        expect.objectContaining({ source: ["pick", "left", "handle"], target: ["after"] }),
        expect.objectContaining({ source: ["pick", "right", "handle"], target: ["after"] }),
      ]),
    );
  });

  it("requires route branches to match the choice options exactly", () => {
    const branch = new Pipeline({ id: "branch", inputSchema: z.string() });
    const pipeline = new Pipeline({ id: "route-validation", inputSchema: z.string() });
    const question = choice({ instructions: "Pick", options: { left: null, right: null } });
    const base = { id: "pick", model: fakeDecisionModel({}), state: () => "value" };

    expect(() =>
      // @ts-expect-error - every option requires a branch.
      pipeline.route({ ...base, question, branches: { left: branch } }),
    ).toThrow('Pipeline route "pick" is missing a branch for option "right"');
    expect(() =>
      pipeline.route({
        ...base,
        question,
        // @ts-expect-error - branches must be options of the question.
        branches: { left: branch, right: branch, extra: branch },
      }),
    ).toThrow('Pipeline route "pick" branch "extra" is not an option of its question');
    expect(() =>
      pipeline.route({
        ...base,
        // @ts-expect-error - route questions must be choices.
        question: check({ instructions: "Yes?" }),
        branches: {},
      }),
    ).toThrow("Pipeline route question must be a choice question");
    expect(() =>
      pipeline.route({
        ...base,
        question: { type: "choice", instructions: "Pick", options: {} },
        branches: {},
      }),
    ).toThrow(TypeError);
    expect(() =>
      pipeline.route({ ...base, question, branches: { left: branch, right: branch } }),
    ).not.toThrow();
  });

  it("fails the route stage when the decision is invalid", async () => {
    const branch = new Pipeline({ id: "branch", inputSchema: z.string() });
    const pipeline = new Pipeline({ id: "route-invalid", inputSchema: z.string() }).route({
      id: "pick",
      model: fakeDecisionModel({ route: { type: "choice", choice: "unknown" } }),
      state: ({ input }) => input,
      question: choice({ instructions: "Pick", options: { left: null, right: null } }),
      branches: { left: branch, right: branch },
    });
    const failed: string[] = [];

    await expect(
      pipeline.run({
        input: "value",
        observer: {
          onEvent(event) {
            if (event.type === "stage_failed") failed.push(event.path.join("/"));
          },
        },
      }),
    ).rejects.toBeInstanceOf(DecisionProviderOutputError);
    expect(failed).toEqual(["pick"]);
  });

  it("produces hierarchical graphs and events for composed and parallel children", async () => {
    const child = new Pipeline({ id: "child", inputSchema: z.string() }).step({
      id: "shared",
      run: ({ input }) => input.toUpperCase(),
    });
    const pipeline = new Pipeline({ id: "graph", inputSchema: z.string() })
      .compose({ id: "nested", pipeline: child })
      .parallel({ id: "fanout", branches: { left: child, right: child } });
    const paths: string[][] = [];

    await pipeline.run({
      input: "value",
      runId: "run_graph",
      observer: {
        onEvent(event) {
          if (event.type === "stage_started") paths.push([...event.path]);

          expect(event.runId).toBe("run_graph");
          expect(event.pipelineId).toBe("graph");
        },
      },
    });

    expect(paths).toEqual([
      ["nested"],
      ["nested", "shared"],
      ["fanout"],
      ["fanout", "left"],
      ["fanout", "right"],
      ["fanout", "left", "shared"],
      ["fanout", "right", "shared"],
    ]);
    expect(pipeline.graph().nodes.map((node) => node.path)).toEqual([
      ["$input"],
      ["nested"],
      ["nested", "shared"],
      ["fanout"],
      ["fanout", "left"],
      ["fanout", "left", "shared"],
      ["fanout", "right"],
      ["fanout", "right", "shared"],
      ["$output"],
    ]);
    expect(
      pipeline
        .graph()
        .nodes.filter((node) => node.kind === "branch")
        .map((node) => node.branchOf),
    ).toEqual(["parallel", "parallel"]);
    expect(pipeline.graph().edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: ["$input"], target: ["nested"] }),
        expect.objectContaining({ source: ["nested"], target: ["nested", "shared"] }),
        expect.objectContaining({ source: ["nested", "shared"], target: ["fanout"] }),
        expect.objectContaining({ source: ["fanout"], target: ["fanout", "left"] }),
      ]),
    );
  });

  it("isolates observer errors unless strict delivery is requested", async () => {
    const pipeline = new Pipeline({ id: "observer", inputSchema: z.number() }).step({
      id: "increment",
      run: ({ input }) => input + 1,
    });
    const observer = { onEvent: () => Promise.reject(new Error("observer failed")) };

    await expect(pipeline.run({ input: 1, observer })).resolves.toMatchObject({ output: 2 });
    await expect(pipeline.run({ input: 1, observer, failOnObserverError: true })).rejects.toThrow(
      "observer failed",
    );
  });

  it("returns ordered settled batch entries with bounded concurrency", async () => {
    let active = 0;
    let maxActive = 0;
    const pipeline = new Pipeline({ id: "batch", inputSchema: z.number() }).step({
      id: "double",
      async run({ input }) {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await delay(5);
        active -= 1;

        if (input === 2) throw new Error("boom");

        return input * 2;
      },
    });

    const results = await pipeline.runBatch({ inputs: [3, 2, 1], concurrency: 2 });

    expect(results.map((result) => result.status)).toEqual(["completed", "failed", "completed"]);
    expect(results[0]).toMatchObject({ status: "completed", output: 6 });
    expect(results[1]).toMatchObject({ status: "failed", error: expect.any(Error) });
    expect(results[2]).toMatchObject({ status: "completed", output: 2 });
    expect(maxActive).toBe(2);
  });

  it("settles input validation failures independently", async () => {
    const pipeline = new Pipeline({ id: "validated-batch", inputSchema: z.number().positive() });

    const results = await pipeline.runBatch({ inputs: [1, -1, 2], concurrency: 2 });

    expect(results.map((result) => result.status)).toEqual(["completed", "failed", "completed"]);
  });

  it("stops scheduling and rejects the whole batch on external cancellation", async () => {
    const controller = new AbortController();
    let started = 0;
    const pipeline = new Pipeline({ id: "cancelled-batch", inputSchema: z.number() }).step({
      id: "wait",
      run: ({ input, abortSignal }) =>
        new Promise<number>((resolve, reject) => {
          started += 1;
          const timer = setTimeout(() => resolve(input), 1_000);
          abortSignal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              const error = new Error("aborted");
              error.name = "AbortError";
              reject(error);
            },
            { once: true },
          );
        }),
    });

    const batch = pipeline.runBatch({
      inputs: [1, 2, 3, 4],
      concurrency: 2,
      abortSignal: controller.signal,
    });
    await delay(5);
    controller.abort("stop");

    await expect(batch).rejects.toMatchObject({ name: "AbortError" });
    expect(started).toBe(2);
  });

  it("keeps fluent branches immutable", async () => {
    const base = new Pipeline({ id: "immutable", inputSchema: z.number() }).step({
      id: "increment",
      run: ({ input }) => input + 1,
    });
    const doubled = base.step({ id: "double", run: ({ input }) => input * 2 });
    const labeled = base.step({ id: "label", run: ({ input }) => `value:${input}` });

    expect((await base.run({ input: 2 })).output).toBe(3);
    expect((await doubled.run({ input: 2 })).output).toBe(6);
    expect((await labeled.run({ input: 2 })).output).toBe("value:3");
    expect(base.graph().nodes.map((node) => node.id)).toEqual(["$input", "increment", "$output"]);
  });

  it("rejects positional pipeline signatures at compile time", () => {
    const pipeline = new Pipeline({ id: "types", inputSchema: z.number() });

    if (unreachable()) {
      // @ts-expect-error - step requires one options object.
      pipeline.step((input: number) => input + 1);
      // @ts-expect-error - run requires one options object.
      pipeline.run(1);
      // @ts-expect-error - parallel requires stage metadata and branches.
      pipeline.parallel({ branch: pipeline });
      // @ts-expect-error - Agent stages require a request mapper and approval behavior.
      pipeline.agent(new Agent({ id: "old", model: new QueueModel([]) }));
    }
  });
});

function response(choice: CompletionResponse["choice"]): CompletionResponse {
  return { choice, usage: Usage.empty(), rawResponse: {} };
}

function fakeDecisionModel(
  answers: Record<string, unknown>,
  options: { usage?: Usage; failures?: unknown[] } = {},
): DecisionModel & {
  requests: Array<{ request: DecisionRequest; abortSignal: AbortSignal | undefined }>;
} {
  const requests: Array<{ request: DecisionRequest; abortSignal: AbortSignal | undefined }> = [];
  const failures = [...(options.failures ?? [])];
  return {
    provider: "test",
    modelId: "decision-test",
    capabilities: {
      questionSupport: {
        choice: "native",
        "multi-label": "native",
        score: "native",
        check: "native",
      },
      mixedQuestions: true,
    },
    requests,
    async decision<Q extends DecisionQuestions>(
      request: DecisionRequest<Q>,
      callOptions?: { abortSignal?: AbortSignal | undefined },
    ) {
      requests.push({ request, abortSignal: callOptions?.abortSignal });

      if (failures.length > 0) throw failures.shift();

      const result: DecisionResult<Q> = {
        answers: answers as DecisionAnswers<Q>,
        rawResponse: { requestId: "decision" },
      };

      if (options.usage !== undefined) return { ...result, usage: options.usage };

      return result;
    },
  };
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function unreachable(): boolean {
  return false;
}
