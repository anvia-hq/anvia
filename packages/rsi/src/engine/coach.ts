import { Agent } from "@anvia/core/agent";
import type { JsonObject, JsonValue, ToolChoice, Usage } from "@anvia/core/completion";
import { extract } from "@anvia/core/extractor";
import { z } from "zod";
import { RsiError } from "../errors.js";
import { buildCustomPatchZodSchema } from "../harness/custom.js";
import type {
  CoachProposal,
  CoachProposeContext,
  EvolvableSurfaceSpec,
  HarnessPatch,
  RsiCoachOptions,
  RsiRunRecord,
  RsiSignalRecord,
} from "../types.js";

const controlValueSchema: z.ZodType<JsonValue> = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
]);

const virtualSkillSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  instructions: z.string().min(1),
});

const toolChoiceSchema: z.ZodType<ToolChoice> = z.union([
  z.literal("auto"),
  z.literal("none"),
  z.literal("required"),
  z.object({ type: z.literal("function"), name: z.string().min(1) }),
]);

const retryConfigSchema = z.object({
  maxAttempts: z.number().int(),
});

const retrievalEntryPatchSchema = z.object({
  topK: z.number().int().optional(),
  minScore: z.number().optional(),
  candidateTopK: z.number().int().optional(),
});

const compactionPatchSchema = z.object({
  afterTokens: z.number().int().optional(),
  recentTurns: z.number().int().optional(),
  recentTokens: z.number().int().optional(),
});

const baseHarnessPatchShape = {
  instructions: z.string().optional(),
  skills: z
    .object({
      upsert: z.array(virtualSkillSchema).optional(),
      remove: z.array(z.string().min(1)).optional(),
    })
    .optional(),
  toolDescriptions: z.record(z.string(), z.string()).optional(),
  model: z.string().optional(),
  temperature: z.number().optional(),
  maxTokens: z.number().int().optional(),
  maxTurns: z.number().int().optional(),
  controls: z.record(z.string(), controlValueSchema).optional(),
  retries: retryConfigSchema.optional(),
  toolChoice: toolChoiceSchema.optional(),
  retrieval: z.record(z.string(), retrievalEntryPatchSchema).optional(),
  compaction: compactionPatchSchema.optional(),
};

function buildCoachProposalSchema<ContextDocument = unknown>(
  evolvable?: EvolvableSurfaceSpec<string, string, ContextDocument> | undefined,
): z.ZodType<CoachProposal> {
  const customPatchSchema = buildCustomPatchZodSchema(evolvable?.custom);
  const patchSchema: z.ZodType<HarnessPatch> =
    customPatchSchema !== undefined
      ? (z.object({
          ...baseHarnessPatchShape,
          custom: customPatchSchema.optional(),
        }) as z.ZodType<HarnessPatch>)
      : (z.object(baseHarnessPatchShape) as z.ZodType<HarnessPatch>);

  return z.object({
    diagnosis: z.string().min(1),
    rationale: z.string().min(1),
    patch: patchSchema,
    suggestedEvalCases: z
      .array(
        z.object({
          id: z.string().min(1),
          input: z.string().min(1),
          notes: z.string().optional(),
        }),
      )
      .optional(),
  });
}

const COACH_SYSTEM_INSTRUCTIONS = `You are an expert production AI agent harness engineer ("The Coach").
Your job is to diagnose recurring production agent failures and propose a minimal, high-leverage HarnessPatch strictly within the declared evolvable bounds.

Rules:
1. Only touch fields listed in "allowedBounds". Never propose out-of-bounds values.
2. Prefer minimal, targeted changes (e.g., clarifying a tool description, adding a focused skill playbook, updating one custom collection entry, or tuning a bounded parameter) over rewriting everything.
3. For custom surfaces listed under "allowedBounds.custom": use { upsert, remove } patches for kind="collection" surfaces and full replacement values for kind="value" surfaces.
4. Study "rejectedHistory" carefully and do NOT repeat patches or ideas that were already rejected or rolled back.
5. Cite concrete failure patterns from the provided failing runs in "diagnosis" and explain why your patch fixes them without regressing existing behavior in "rationale".`;

/** Selects runs that exhibited implicit failures or negative explicit/judge feedback. */
export function triageFailingRuns(
  runs: readonly RsiRunRecord[],
  signals: readonly RsiSignalRecord[],
  options: {
    readonly negativeFeedbackThreshold: number;
    readonly maxRuns: number;
  },
): {
  readonly failingRuns: readonly RsiRunRecord[];
  readonly signalsByRunId: ReadonlyMap<string, readonly RsiSignalRecord[]>;
} {
  const signalsByRunId = new Map<string, RsiSignalRecord[]>();

  for (const signal of signals) {
    const list = signalsByRunId.get(signal.runId);

    if (list === undefined) {
      signalsByRunId.set(signal.runId, [signal]);
    } else {
      list.push(signal);
    }
  }

  const failingRuns: RsiRunRecord[] = [];

  for (const run of runs) {
    const runSignals = signalsByRunId.get(run.runId) ?? [];
    const hasImplicitFailure = runSignals.some(
      (signal) =>
        signal.source === "implicit" &&
        (signal.kind === "run_failed" ||
          signal.kind === "guardrail_blocked" ||
          signal.kind === "max_turns_exhausted" ||
          signal.kind === "tool_error" ||
          signal.kind === "tool_retry_loop"),
    );
    const hasNegativeScore = runSignals.some(
      (signal) =>
        (signal.kind === "feedback" || signal.kind === "judge") &&
        signal.score !== undefined &&
        signal.score < options.negativeFeedbackThreshold,
    );

    if (
      run.status === "failed" ||
      run.status === "blocked" ||
      hasImplicitFailure ||
      hasNegativeScore
    ) {
      failingRuns.push(run);

      if (failingRuns.length >= options.maxRuns) break;
    }
  }

  return { failingRuns, signalsByRunId };
}

function buildCoachPrompt(context: CoachProposeContext): string {
  const clusterCounts = new Map<string, number>();

  for (const run of context.failingRuns) {
    const runSignals = context.signalsByRunId.get(run.runId) ?? [];

    if (runSignals.length === 0) {
      const key = `status:${run.status}`;
      clusterCounts.set(key, (clusterCounts.get(key) ?? 0) + 1);
      continue;
    }

    for (const signal of runSignals) {
      const key = signal.label ?? signal.kind;
      clusterCounts.set(key, (clusterCounts.get(key) ?? 0) + 1);
    }
  }

  const failureClusters = [...clusterCounts.entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([signature, count]) => ({ signature, count }));

  const sampleRuns = context.failingRuns.slice(0, 15).map((run) => ({
    runId: run.runId,
    status: run.status,
    turns: run.turns,
    maxTurns: run.maxTurns,
    prompt: run.prompt,
    outputText: run.outputText,
    errorMessage: run.errorMessage,
    toolSteps: run.toolSteps,
    signals: (context.signalsByRunId.get(run.runId) ?? []).map((signal) => ({
      kind: signal.kind,
      score: signal.score,
      label: signal.label,
      comment: signal.comment,
    })),
  }));

  const rejectedHistory = context.rejectedHistory.map((revision) => ({
    revisionId: revision.id,
    status: revision.status,
    rationale: revision.rationale,
    patch: revision.patch,
    rejectionReason: revision.rejectionReason,
  }));

  const payload: JsonObject = {
    agentId: context.agentId,
    championRevisionId: context.champion.id,
    currentConfig: context.champion.config as JsonValue,
    allowedBounds: context.bounds,
    failureClusters,
    sampleFailingRuns: sampleRuns as JsonValue,
    rejectedHistory: rejectedHistory as JsonValue,
  };

  if (context.scopeKey !== undefined) {
    payload.scopeKey = context.scopeKey;
  }

  if (context.globalChampion !== undefined) {
    payload.globalChampionRevisionId = context.globalChampion.id;
    payload.globalChampionConfig = context.globalChampion.config as JsonValue;
  }

  return `Analyze the following production failure evidence and propose a minimal, valid HarnessPatch.\n\n${JSON.stringify(payload, null, 2)}`;
}

/**
 * Runs the configured Coach (custom function or LLM model) to produce a candidate patch.
 * Prefers `@anvia/core/extractor` (`submit` tool) when the model supports tools + toolChoice
 * so Anthropic, OpenAI, and Gemini models all work without strict-JSON-schema rejections.
 */
export async function proposeHarnessPatch<ContextDocument = unknown>(
  coach: RsiCoachOptions,
  context: CoachProposeContext,
  options?: {
    readonly evolvable?: EvolvableSurfaceSpec<string, string, ContextDocument> | undefined;
  },
): Promise<{ readonly proposal: CoachProposal; readonly usage?: Usage | undefined }> {
  if (coach.propose !== undefined) {
    return coach.propose(context);
  }

  if (coach.model === undefined) {
    throw new RsiError(
      "RSI_COACH_UNCONFIGURED",
      "RsiCoachOptions requires either `coach.model` or `coach.propose`.",
    );
  }

  const prompt = buildCoachPrompt(context);
  const proposalSchema = buildCoachProposalSchema(options?.evolvable);

  if (coach.model.capabilities.tools && coach.model.capabilities.toolChoice) {
    const extraction = await extract({
      model: coach.model,
      text: prompt,
      instructions: COACH_SYSTEM_INSTRUCTIONS,
      outputSchema: proposalSchema,
      abortSignal: context.abortSignal,
    });
    return {
      proposal: extraction.output,
      usage: extraction.usage,
    };
  }

  if (coach.model.capabilities.outputSchema) {
    const coachAgent = new Agent({
      id: `rsi-coach:${context.agentId}`,
      model: coach.model,
      instructions: COACH_SYSTEM_INSTRUCTIONS,
      outputSchema: proposalSchema,
      maxTurns: 1,
    });
    const outcome = await coachAgent.generate({
      prompt,
      abortSignal: context.abortSignal,
    });

    if (outcome.type !== "response") {
      throw new RsiError(
        "RSI_COACH_FAILED",
        `Coach agent did not return a response (outcome type: ${outcome.type}).`,
      );
    }

    return {
      proposal: outcome.output,
      usage: outcome.usage,
    };
  }

  throw new RsiError(
    "RSI_COACH_UNSUPPORTED_MODEL",
    `Coach model "${coach.model.provider}/${coach.model.modelId}" must support either tools + toolChoice or outputSchema.`,
  );
}
