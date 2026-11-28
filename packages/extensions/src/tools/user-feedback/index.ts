import {
  createQuestionTool,
  createToolkit,
  type Toolkit,
  type ToolkitOptions,
} from "@anvia/core/tool";

export type UserFeedbackToolName = "ask_user";

export type UserFeedbackOptions = ToolkitOptions<UserFeedbackToolName> & {
  /** Override the tool description shown to the model. */
  description?: string | undefined;
};

const DEFAULT_INSTRUCTIONS =
  "Use the question tool when you need the user to choose between options or supply missing information. Batch related questions into one call and offer 2-4 predefined choices when possible.";

/**
 * Lets the agent pause and ask the user structured questions with predefined options.
 *
 * Built on core's question interaction: the run suspends with a `tool-question`
 * interaction (persistable by `@anvia/durable`) and resumes with the user's answers.
 */
export function userFeedback(options: UserFeedbackOptions = {}): Toolkit {
  const tool = createQuestionTool(
    options.description === undefined ? {} : { description: options.description },
  );

  const toolkitOptions: ToolkitOptions<UserFeedbackToolName> = {
    instructions: options.instructions ?? DEFAULT_INSTRUCTIONS,
  };

  if (options.include !== undefined) toolkitOptions.include = options.include;

  if (options.exclude !== undefined) toolkitOptions.exclude = options.exclude;

  if (options.prefix !== undefined) toolkitOptions.prefix = options.prefix;

  if (options.requiresApproval !== undefined) {
    toolkitOptions.requiresApproval = options.requiresApproval;
  }

  if (options.timeoutMs !== undefined) toolkitOptions.timeoutMs = options.timeoutMs;

  return createToolkit({ name: "user-feedback", tools: [tool] }, toolkitOptions);
}
