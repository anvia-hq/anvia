import { createTool, createToolkit, type Toolkit, type ToolkitOptions } from "@anvia/core/tool";
import {
  createVectorSearchTool,
  type DenseVectorSearchToolOptions,
  type HybridVectorSearchToolOptions,
} from "@anvia/core/vector-store";
import { z } from "zod";

export type ReasoningStep = {
  index: number;
  kind: "think" | "analyze";
  title: string;
  content: string;
  action?: string | undefined;
  result?: string | undefined;
  nextAction?: ReasoningNextAction | undefined;
  confidence?: number | undefined;
  createdAt: string;
};

export type ReasoningNextAction = "continue" | "validate" | "final_answer";

export type ReasoningToolName = "think" | "analyze" | "search_knowledge";

/** Vector-store search config for the optional `search_knowledge` tool. */
export type ReasoningKnowledgeOptions =
  | Omit<DenseVectorSearchToolOptions<unknown>, "name">
  | Omit<HybridVectorSearchToolOptions<unknown>, "name">;

export type ReasoningOptions = ToolkitOptions<ReasoningToolName> & {
  /** Adds `search_knowledge`, backed by a core vector store. Omitted by default. */
  knowledge?: ReasoningKnowledgeOptions | undefined;
  /** Maximum reasoning steps retained per toolkit instance (oldest dropped). Default 100. */
  maxSteps?: number | undefined;
  /** Receives every recorded step, e.g. for logging or UI. */
  onStep?: ((step: ReasoningStep) => void | Promise<void>) | undefined;
  now?: (() => string) | undefined;
};

const DEFAULT_INSTRUCTIONS = [
  "Use the reasoning tools to plan before acting (break the problem down, decide the next step and note your confidence) and to evaluate a tool result or intermediate step, then choose next_action: continue, validate or final_answer.",
  "They do not fetch information or change anything; they only record your reasoning.",
].join(" ");

const KNOWLEDGE_INSTRUCTIONS =
  " Use the knowledge search tool to look up relevant documents before reasoning about facts you are unsure of.";

const confidenceSchema = z
  .number()
  .min(0)
  .max(1)
  .optional()
  .describe("Confidence in this step from 0 to 1.");

export function reasoning(options: ReasoningOptions = {}): Toolkit {
  const maxSteps = options.maxSteps ?? 100;

  if (!Number.isSafeInteger(maxSteps) || maxSteps <= 0) {
    throw new RangeError("reasoning maxSteps must be a positive safe integer.");
  }

  const now = options.now ?? (() => new Date().toISOString());
  const steps: ReasoningStep[] = [];
  let counter = 0;

  async function record(step: Omit<ReasoningStep, "index" | "createdAt">) {
    const entry: ReasoningStep = { ...step, index: ++counter, createdAt: now() };
    steps.push(entry);

    if (steps.length > maxSteps) steps.shift();

    await options.onStep?.({ ...entry });
    return {
      recorded: true,
      step: entry.index,
      history: steps.map((s) => ({ step: s.index, kind: s.kind, title: s.title })),
    };
  }

  const thinkTool = createTool({
    name: "think",
    description:
      "Use this as a scratchpad to reason about the problem and plan the next step. It records your thought; it does not retrieve information or take action.",
    inputSchema: z.object({
      title: z.string().min(1).describe("Short title for this reasoning step."),
      thought: z.string().min(1).describe("Your reasoning about the problem so far."),
      action: z
        .string()
        .optional()
        .describe("What you plan to do next, in first person (e.g. 'I will search for ...')."),
      confidence: confidenceSchema,
    }),
    handler: (args) =>
      record({
        kind: "think",
        title: args.title,
        content: args.thought,
        action: args.action,
        confidence: args.confidence,
      }),
  });

  const analyzeTool = createTool({
    name: "analyze",
    description:
      "Analyze the result of a previous step or tool call and decide what to do next. It records your analysis; it does not take action.",
    inputSchema: z.object({
      title: z.string().min(1).describe("Short title for this analysis."),
      result: z.string().min(1).describe("The result you are analyzing."),
      analysis: z.string().min(1).describe("Your evaluation of the result."),
      next_action: z
        .enum(["continue", "validate", "final_answer"])
        .default("continue")
        .describe("continue reasoning, validate the result, or give the final answer."),
      confidence: confidenceSchema,
    }),
    handler: (args) =>
      record({
        kind: "analyze",
        title: args.title,
        content: args.analysis,
        result: args.result,
        nextAction: args.next_action,
        confidence: args.confidence,
      }),
  });

  const tools: Parameters<typeof createToolkit>[0]["tools"][number][] = [thinkTool, analyzeTool];

  if (options.knowledge !== undefined) {
    tools.push(
      createVectorSearchTool({
        description: "Search the knowledge base for documents relevant to a query.",
        ...options.knowledge,
        name: "search_knowledge",
      } as DenseVectorSearchToolOptions<unknown>),
    );
  }

  const knowledgeEnabled =
    options.knowledge !== undefined &&
    (options.include === undefined || options.include.includes("search_knowledge")) &&
    !(options.exclude?.includes("search_knowledge") ?? false);

  const defaultInstructions = knowledgeEnabled
    ? DEFAULT_INSTRUCTIONS + KNOWLEDGE_INSTRUCTIONS
    : DEFAULT_INSTRUCTIONS;
  const toolkitOptions: ToolkitOptions<ReasoningToolName> = {
    instructions: options.instructions ?? defaultInstructions,
  };

  if (options.include !== undefined) toolkitOptions.include = options.include;

  if (options.exclude !== undefined) toolkitOptions.exclude = options.exclude;

  if (options.prefix !== undefined) toolkitOptions.prefix = options.prefix;

  if (options.requiresApproval !== undefined) {
    toolkitOptions.requiresApproval = options.requiresApproval;
  }

  if (options.timeoutMs !== undefined) toolkitOptions.timeoutMs = options.timeoutMs;

  return createToolkit({ name: "reasoning", tools }, toolkitOptions);
}
