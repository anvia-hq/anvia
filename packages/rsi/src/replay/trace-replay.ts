import { MaxTurnsError } from "@anvia/core/agent";
import type { CompletionModel, Usage } from "@anvia/core/completion";
import { EvalOutcome, type EvalCase, type EvalMetric, type EvalTarget } from "@anvia/core/evals";
import type { AgentObserver } from "@anvia/core/observability";
import type {
  EvolvableAgentHarness,
  HarnessConfig,
  RsiReplayExpected,
  RsiReplayTargetOutput,
  RsiRunRecord,
  RsiToolStubOptions,
} from "../types.js";
import { createRecordedToolStubController } from "./stub-tools.js";

const EMPTY_USAGE: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  cachedInputTokens: 0,
  cacheCreationInputTokens: 0,
};

function formatReplayText(output: unknown): string {
  if (typeof output === "string") {
    return output;
  }

  if (output === undefined) {
    return "";
  }

  try {
    return JSON.stringify(output);
  } catch {
    return String(output);
  }
}

/** Returns whether a recorded run has sufficient untruncated trace data for deterministic replay. */
export function isReplayableRun(
  run: RsiRunRecord,
  options?: { readonly includeTruncatedTraces?: boolean | undefined },
): boolean {
  if (run.prompt.trim().length === 0) {
    return false;
  }

  if (options?.includeTruncatedTraces === true) {
    return true;
  }

  if (run.traceTruncated === true) {
    return false;
  }

  return !run.toolSteps.some((step) => step.truncated === true);
}

/** Converts recorded production runs into `@anvia/core/evals` replay cases. */
export function buildReplayEvalCases(
  runs: readonly RsiRunRecord[],
  options?: {
    readonly maxCases?: number | undefined;
    readonly includeTruncatedTraces?: boolean | undefined;
  },
): readonly EvalCase<string, RsiReplayExpected>[] {
  const maxCases = options?.maxCases ?? 10;

  if (maxCases <= 0) {
    return [];
  }

  const cases: EvalCase<string, RsiReplayExpected>[] = [];
  const seenRunIds = new Set<string>();

  for (const run of runs) {
    if (seenRunIds.has(run.runId)) continue;

    if (!isReplayableRun(run, options)) continue;

    seenRunIds.add(run.runId);
    cases.push({
      id: `replay:${run.runId}`,
      input: run.prompt,
      expected: {
        originalRunId: run.runId,
        originalStatus: run.status,
        originalOutput: run.outputText,
        originalError: run.errorMessage,
        recordedToolStepCount: run.toolSteps.length,
      },
      tags: ["rsi-replay", `status:${run.status}`],
      metadata: {
        rsiReplayRunId: run.runId,
        originalStatus: run.status,
        recordedToolStepCount: run.toolSteps.length,
      },
    });

    if (cases.length >= maxCases) {
      break;
    }
  }

  return cases;
}

/**
 * Replays a single recorded production run against `config` using fail-closed recorded tool stubs.
 * Disables MCP servers and live memory persistence so replay never mutates external state.
 */
export async function replayRecordedRun<
  Output,
  Models extends Readonly<Record<string, CompletionModel>>,
  ContextDocument,
  RetrievalKey extends string,
>(input: {
  readonly harness: EvolvableAgentHarness<Output, Models, ContextDocument, RetrievalKey>;
  readonly config: HarnessConfig;
  readonly run: RsiRunRecord;
  readonly stub?: RsiToolStubOptions | undefined;
  readonly observer?: AgentObserver | undefined;
  readonly abortSignal?: AbortSignal | undefined;
}): Promise<RsiReplayTargetOutput> {
  const controller = createRecordedToolStubController(input.run.toolSteps, input.stub);
  let turns = 0;
  let observedUsage: Usage = EMPTY_USAGE;
  let observedRunId = `replay_${input.run.runId}`;

  const replayObserver: AgentObserver = {
    startRun(startArgs) {
      observedRunId = startArgs.runId;
      return {
        startGeneration(genArgs) {
          if (genArgs.turn > turns) {
            turns = genArgs.turn;
          }

          return {
            end() {},
          };
        },
        end(endArgs) {
          observedUsage = endArgs.usage;
        },
        error(errArgs) {
          observedUsage = errArgs.usage;
        },
      };
    },
  };

  const observers: Record<string, AgentObserver> = {
    rsiReplay: replayObserver,
  };

  if (input.observer !== undefined) {
    observers.rsiReplayCaller = input.observer;
  }

  const agent = input.harness.buildAgent(input.config, {
    transformTools: controller.wrapTools,
    disableMcpServers: true,
    disableMemory: true,
    replaceObservability: true,
    observability: { observers },
  });

  try {
    const outcome = await agent.generate({
      prompt: input.run.prompt,
      abortSignal: input.abortSignal,
    });
    const toolInvocations = controller.getInvocations();
    const unmatchedToolCalls = controller.getUnmatchedCount();

    if (outcome.type === "response") {
      return {
        runId: outcome.runId,
        status: "completed",
        output: outcome.output,
        text: formatReplayText(outcome.output),
        turns,
        usage: outcome.usage,
        toolInvocations,
        unmatchedToolCalls,
      };
    }

    if (outcome.type === "blocked") {
      return {
        runId: outcome.runId,
        status: "blocked",
        output: undefined,
        text: "",
        error: `Blocked at ${outcome.stage} guardrail stage.`,
        turns,
        usage: outcome.usage,
        toolInvocations,
        unmatchedToolCalls,
      };
    }

    return {
      runId: outcome.runId,
      status: "suspended",
      output: undefined,
      text: "",
      error: "Agent suspended awaiting approval during replay.",
      turns,
      usage: outcome.usage,
      toolInvocations,
      unmatchedToolCalls,
    };
  } catch (error) {
    if (input.abortSignal?.aborted === true) {
      throw error;
    }

    const message = error instanceof Error ? error.message : String(error);
    return {
      runId: observedRunId,
      status: "failed",
      output: undefined,
      text: "",
      error: message,
      exhaustedMaxTurns: error instanceof MaxTurnsError ? true : undefined,
      turns,
      usage: observedUsage,
      toolInvocations: controller.getInvocations(),
      unmatchedToolCalls: controller.getUnmatchedCount(),
    };
  }
}

/** Creates an `@anvia/core/evals` `EvalTarget` that replays recorded production runs with tool stubs. */
export function createTraceReplayTarget<
  Output,
  Models extends Readonly<Record<string, CompletionModel>>,
  ContextDocument,
  RetrievalKey extends string,
>(input: {
  readonly harness: EvolvableAgentHarness<Output, Models, ContextDocument, RetrievalKey>;
  readonly config: HarnessConfig;
  readonly runsById: ReadonlyMap<string, RsiRunRecord>;
  readonly stub?: RsiToolStubOptions | undefined;
  readonly observer?: AgentObserver | undefined;
}): EvalTarget<string, RsiReplayTargetOutput, RsiReplayExpected> {
  return async (_prompt, testCase, context) => {
    const runId =
      typeof testCase.metadata?.rsiReplayRunId === "string"
        ? testCase.metadata.rsiReplayRunId
        : testCase.expected?.originalRunId;

    if (runId === undefined) {
      throw new Error(`Replay eval case "${testCase.id}" is missing rsiReplayRunId metadata.`);
    }

    const run = input.runsById.get(runId);

    if (run === undefined) {
      throw new Error(`Recorded run "${runId}" was not found for replay case "${testCase.id}".`);
    }

    return replayRecordedRun({
      harness: input.harness,
      config: input.config,
      run,
      stub: input.stub,
      observer: input.observer,
      abortSignal: context?.signal,
    });
  };
}

/** Built-in deterministic replay metric verifying the replayed run completed cleanly. */
export function createReplayHealthMetric(): EvalMetric<
  string,
  RsiReplayTargetOutput,
  number,
  RsiReplayExpected,
  "replay_completed"
> {
  return {
    name: "replay_completed",
    required: true,
    direction: "higher_is_better",
    threshold: 1,
    evaluate({ output }) {
      if (output.status === "completed" && output.exhaustedMaxTurns !== true) {
        return EvalOutcome.pass(1);
      }

      const detail = output.error ?? `Replay ended with status "${output.status}".`;
      return EvalOutcome.fail(0, { comment: detail });
    },
  };
}

/** Built-in deterministic replay metric verifying zero unmatched or errored tool calls during replay. */
export function createReplayToolHygieneMetric(): EvalMetric<
  string,
  RsiReplayTargetOutput,
  number,
  RsiReplayExpected,
  "replay_tool_hygiene"
> {
  return {
    name: "replay_tool_hygiene",
    required: true,
    direction: "higher_is_better",
    threshold: 1,
    evaluate({ output }) {
      const erroredCalls = output.toolInvocations.filter((item) => item.error !== undefined);

      if (output.unmatchedToolCalls === 0 && erroredCalls.length === 0) {
        return EvalOutcome.pass(1);
      }

      return EvalOutcome.fail(0, {
        comment: `Replay saw ${output.unmatchedToolCalls} unmatched tool call(s) and ${erroredCalls.length} errored tool call(s).`,
      });
    },
  };
}
