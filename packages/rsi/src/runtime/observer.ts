import { MaxTurnsError } from "@anvia/core/agent";
import type { Message, Usage } from "@anvia/core/completion";
import type {
  AgentObserver,
  AgentRunEndArgs,
  AgentRunErrorArgs,
  AgentRunObserver,
  AgentRunStartArgs,
  AgentToolEndArgs,
  AgentToolErrorArgs,
  AgentToolObserver,
  AgentToolStartArgs,
} from "@anvia/core/observability";
import type { Redactor } from "@anvia/core/redaction";
import { RsiBoundsError } from "../errors.js";
import type {
  RsiRunRecord,
  RsiRunRole,
  RsiSignalRecord,
  RsiStore,
  RsiToolTraceStep,
} from "../types.js";

/** Default maximum length for captured prompt, output, and error text snippets. */
export const DEFAULT_MAX_SNIPPET_LENGTH = 2_000;
/** Default maximum length for each captured tool call argument, result, or error string. */
export const DEFAULT_MAX_TOOL_TRACE_LENGTH = 8_000;
/** Default maximum number of tool execution steps captured per run record. */
export const DEFAULT_MAX_TOOL_STEPS = 50;

function resolveNonNegativeIntBound(
  value: number | undefined,
  fallback: number,
  name: string,
): number {
  if (value === undefined) return fallback;

  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RsiBoundsError(`Invalid observer trace bound "${name}".`, [
      `${name} must be a non-negative integer (got ${String(value)}).`,
    ]);
  }

  return value;
}

function extractPromptText(prompt: { readonly content: Message["content"] }): string {
  if (typeof prompt.content === "string") {
    return prompt.content;
  }

  const parts: string[] = [];

  for (const part of prompt.content) {
    if (part.type === "text") {
      parts.push(part.text);
    }
  }

  return parts.join("\n");
}

function truncateText(value: string, maxLength = DEFAULT_MAX_SNIPPET_LENGTH): string {
  if (value.length <= maxLength) return value;

  if (maxLength <= 3) {
    return value.slice(0, Math.max(0, maxLength));
  }

  return `${value.slice(0, maxLength - 3)}...`;
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function redactAndTruncate(
  value: string,
  redactor: Redactor | undefined,
  maxLength: number,
): { readonly text: string; readonly truncated: boolean } {
  const redacted = redactor === undefined ? value : redactor.redactString(value);

  if (redacted.length <= maxLength) {
    return { text: redacted, truncated: false };
  }

  return { text: truncateText(redacted, maxLength), truncated: true };
}

function redactText(value: string, redactor: Redactor | undefined, maxLength: number): string {
  return redactAndTruncate(value, redactor, maxLength).text;
}

/** Options for creating an `AgentObserver` that captures production runs and implicit signals. */
export type CreateRsiObserverOptions = {
  readonly agentId: string;
  readonly revisionId: string;
  readonly modelKey: string;
  readonly role: RsiRunRole;
  readonly runIdOverride?: string | undefined;
  readonly sessionId?: string | undefined;
  readonly scopeKey?: string | undefined;
  readonly store: RsiStore;
  readonly redactor?: Redactor | undefined;
  readonly maxToolTraceLength?: number | undefined;
  readonly maxToolSteps?: number | undefined;
  readonly maxSnippetLength?: number | undefined;
  readonly estimateCost?: ((usage: Usage, modelKey: string) => number | undefined) | undefined;
  readonly now: () => Date;
  readonly idGenerator: () => string;
  readonly onRunId?: ((runId: string) => void) | undefined;
};

/**
 * Builds an `@anvia/core` `AgentObserver` that records redacted run trajectories and
 * extracts automatic implicit failure signals without touching the hot-path LLM loop.
 */
export function createRsiObserver(options: CreateRsiObserverOptions): AgentObserver {
  const maxSnippetLength = resolveNonNegativeIntBound(
    options.maxSnippetLength,
    DEFAULT_MAX_SNIPPET_LENGTH,
    "maxSnippetLength",
  );
  const maxToolTraceLength = resolveNonNegativeIntBound(
    options.maxToolTraceLength,
    DEFAULT_MAX_TOOL_TRACE_LENGTH,
    "maxToolTraceLength",
  );
  const maxToolSteps = resolveNonNegativeIntBound(
    options.maxToolSteps,
    DEFAULT_MAX_TOOL_STEPS,
    "maxToolSteps",
  );

  return {
    startRun(startArgs: AgentRunStartArgs): AgentRunObserver {
      const startedAt = options.now().getTime();
      const persistedRunId = options.runIdOverride ?? startArgs.runId;
      const memoryRunId = startArgs.runId;
      const promptResult = redactAndTruncate(
        extractPromptText(startArgs.prompt),
        options.redactor,
        maxSnippetLength,
      );
      const promptText = promptResult.text;
      const toolSteps: RsiToolTraceStep[] = [];
      let traceTruncated = promptResult.truncated;
      let turns = 0;

      if (options.onRunId !== undefined) {
        options.onRunId(persistedRunId);
      }

      const persistRunAndSignals = async (input: {
        readonly status: RsiRunRecord["status"];
        readonly blockedStage?: "input" | "output" | undefined;
        readonly outputText: string;
        readonly errorMessage?: string | undefined;
        readonly exhaustedMaxTurns?: boolean | undefined;
        readonly usage: Usage;
      }): Promise<void> => {
        const finishedAt = options.now();
        const durationMs = Math.max(0, finishedAt.getTime() - startedAt);
        const createdAt = finishedAt.toISOString();
        const estimatedCost =
          options.estimateCost === undefined
            ? undefined
            : options.estimateCost(input.usage, options.modelKey);

        const runRecord: RsiRunRecord = {
          runId: persistedRunId,
          memoryRunId,
          agentId: options.agentId,
          revisionId: options.revisionId,
          role: options.role,
          sessionId: options.sessionId,
          scopeKey: options.scopeKey,
          status: input.status,
          blockedStage: input.blockedStage,
          prompt: promptText,
          outputText: redactText(input.outputText, options.redactor, maxSnippetLength),
          errorMessage:
            input.errorMessage === undefined
              ? undefined
              : redactText(input.errorMessage, options.redactor, maxSnippetLength),
          turns,
          maxTurns: startArgs.maxTurns,
          exhaustedMaxTurns: input.exhaustedMaxTurns,
          durationMs,
          usage: {
            inputTokens: input.usage.inputTokens,
            outputTokens: input.usage.outputTokens,
            totalTokens: input.usage.totalTokens,
            cachedInputTokens: input.usage.cachedInputTokens,
            cacheCreationInputTokens: input.usage.cacheCreationInputTokens,
          },
          estimatedCost,
          toolSteps,
          traceTruncated: traceTruncated ? true : undefined,
          createdAt,
        };

        await options.store.putRun(runRecord);

        const signals = detectImplicitSignals(runRecord, options.idGenerator, createdAt);

        for (const signal of signals) {
          await options.store.putSignal(signal);
        }
      };

      return {
        startGeneration(genArgs) {
          if (genArgs.turn > turns) {
            turns = genArgs.turn;
          }

          return {
            end() {},
          };
        },
        startTool(toolArgs: AgentToolStartArgs): AgentToolObserver {
          const redactedArgs = redactAndTruncate(
            toolArgs.args,
            options.redactor,
            maxToolTraceLength,
          );
          return {
            end(endArgs: AgentToolEndArgs) {
              if (toolSteps.length >= maxToolSteps) {
                traceTruncated = true;
                return;
              }

              const redactedResult = redactAndTruncate(
                endArgs.result,
                options.redactor,
                maxToolTraceLength,
              );
              const truncated = redactedArgs.truncated || redactedResult.truncated;

              if (truncated) {
                traceTruncated = true;
              }

              toolSteps.push({
                turn: endArgs.turn,
                toolName: endArgs.toolName,
                args: redactedArgs.text,
                result: redactedResult.text,
                skipped: endArgs.skipped,
                truncated: truncated ? true : undefined,
              });
            },
            error(errArgs: AgentToolErrorArgs) {
              if (toolSteps.length >= maxToolSteps) {
                traceTruncated = true;
                return;
              }

              const redactedError = redactAndTruncate(
                formatError(errArgs.error),
                options.redactor,
                maxToolTraceLength,
              );
              const truncated = redactedArgs.truncated || redactedError.truncated;

              if (truncated) {
                traceTruncated = true;
              }

              toolSteps.push({
                turn: errArgs.turn,
                toolName: errArgs.toolName,
                args: redactedArgs.text,
                error: redactedError.text,
                truncated: truncated ? true : undefined,
              });
            },
          };
        },
        async end(endArgs: AgentRunEndArgs): Promise<void> {
          await persistRunAndSignals({
            status: endArgs.status,
            blockedStage: endArgs.status === "blocked" ? endArgs.stage : undefined,
            outputText: endArgs.text,
            usage: endArgs.usage,
          });
        },
        async error(errArgs: AgentRunErrorArgs): Promise<void> {
          await persistRunAndSignals({
            status: errArgs.status,
            outputText: "",
            errorMessage: formatError(errArgs.error),
            exhaustedMaxTurns: errArgs.error instanceof MaxTurnsError,
            usage: errArgs.usage,
          });
        },
      };
    },
  };
}

/** Extracts deterministic implicit failure signals from a completed or failed run record. */
export function detectImplicitSignals(
  run: RsiRunRecord,
  idGenerator: () => string,
  createdAt: string,
): readonly RsiSignalRecord[] {
  const signals: RsiSignalRecord[] = [];
  const pushSignal = (
    kind: RsiSignalRecord["kind"],
    label: string,
    comment?: string,
    metadata?: RsiSignalRecord["metadata"],
  ) => {
    signals.push({
      id: idGenerator(),
      runId: run.runId,
      agentId: run.agentId,
      revisionId: run.revisionId,
      kind,
      source: "implicit",
      score: 0,
      label,
      comment,
      metadata,
      createdAt,
    });
  };

  if (run.status === "failed") {
    pushSignal("run_failed", "run_failed", run.errorMessage);
  }

  if (run.status === "blocked") {
    pushSignal(
      "guardrail_blocked",
      `guardrail_blocked:${run.blockedStage ?? "unknown"}`,
      `Run blocked at ${run.blockedStage ?? "unknown"} guardrail stage.`,
    );
  }

  if (run.exhaustedMaxTurns === true) {
    pushSignal(
      "max_turns_exhausted",
      "max_turns_exhausted",
      `Reached maxTurns (${run.maxTurns}).`,
      { turns: run.turns, maxTurns: run.maxTurns },
    );
  }

  const toolErrorCounts = new Map<string, number>();

  for (const step of run.toolSteps) {
    if (step.error === undefined) continue;

    toolErrorCounts.set(step.toolName, (toolErrorCounts.get(step.toolName) ?? 0) + 1);
  }

  for (const [toolName, count] of toolErrorCounts) {
    pushSignal(
      "tool_error",
      `tool_error:${toolName}`,
      `Tool "${toolName}" errored ${count} time(s).`,
      { toolName, count },
    );

    if (count >= 2) {
      pushSignal(
        "tool_retry_loop",
        `tool_retry_loop:${toolName}`,
        `Tool "${toolName}" failed ${count} times in a single run.`,
        { toolName, count },
      );
    }
  }

  return signals;
}
