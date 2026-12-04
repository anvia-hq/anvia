import { z } from "zod";
import type { ZodSchema } from "../schema/zod-schema";
import { createTool } from "../tool/create-tool";
import type { Tool, ToolCallContext, ToolRequiresApproval } from "../tool/tool";
import type { UIToolDefinition } from "./define-ui-tool";

export const DEFAULT_UI_TOOL_ACKNOWLEDGEMENT =
  "Rendered to the user. Do not repeat the full data in text; summarize only key takeaways if needed.";

/** Options for creating a display-only UI tool where `outputSchema` was omitted. */
export type CreateDisplayUIToolOptions<InputSchema extends ZodSchema> = {
  handler?: (args: z.output<InputSchema>, context: ToolCallContext) => string | Promise<string>;
  requiresApproval?: ToolRequiresApproval<z.output<InputSchema>> | undefined;
};

/** Options for creating a data-backed UI tool where `outputSchema` was declared. */
export type CreateDataUIToolOptions<
  InputSchema extends ZodSchema,
  OutputSchema extends ZodSchema,
> = {
  handler: (
    args: z.output<InputSchema>,
    context: ToolCallContext,
  ) => z.input<OutputSchema> | Promise<z.input<OutputSchema>>;
  requiresApproval?: ToolRequiresApproval<z.output<InputSchema>> | undefined;
};

const defaultDisplayHandler = (): string => DEFAULT_UI_TOOL_ACKNOWLEDGEMENT;

/**
 * Builds a runtime `Tool` from a `defineUITool` declaration.
 *
 * Display-only UI tools (no `outputSchema`) default to a steering acknowledgement handler.
 * Data-backed UI tools (explicit `outputSchema`) require a `handler`.
 */
export function createUITool<Name extends string, InputSchema extends ZodSchema>(
  definition: UIToolDefinition<Name, InputSchema, undefined>,
  options?: CreateDisplayUIToolOptions<InputSchema>,
): Tool<z.output<InputSchema>, string>;

export function createUITool<
  Name extends string,
  InputSchema extends ZodSchema,
  OutputSchema extends ZodSchema,
>(
  definition: UIToolDefinition<Name, InputSchema, OutputSchema>,
  options: CreateDataUIToolOptions<InputSchema, OutputSchema>,
): Tool<z.output<InputSchema>, z.output<OutputSchema>>;

export function createUITool<
  Name extends string,
  InputSchema extends ZodSchema,
  OutputSchema extends ZodSchema | undefined = undefined,
>(
  definition: UIToolDefinition<Name, InputSchema, OutputSchema>,
  options?:
    | CreateDisplayUIToolOptions<InputSchema>
    | CreateDataUIToolOptions<InputSchema, NonNullable<OutputSchema>>,
): Tool<z.output<InputSchema>, OutputSchema extends ZodSchema ? z.output<OutputSchema> : string> {
  if (definition.outputSchema !== undefined && typeof options?.handler !== "function") {
    throw new TypeError(
      `UI tool "${definition.name}" defines an outputSchema and requires a "handler" function.`,
    );
  }

  const outputSchema: ZodSchema = definition.outputSchema ?? z.string();
  const handler = options?.handler ?? defaultDisplayHandler;
  const requiresApproval = options?.requiresApproval ?? definition.requiresApproval;

  const toolOptions: Parameters<typeof createTool<InputSchema, ZodSchema>>[0] = {
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    outputSchema,
    examples: definition.examples,
    handler: handler as (
      args: z.output<InputSchema>,
      context: ToolCallContext,
    ) => unknown | Promise<unknown>,
  };

  if (requiresApproval !== undefined) {
    toolOptions.requiresApproval = requiresApproval;
  }

  return createTool<InputSchema, ZodSchema>(toolOptions) as Tool<
    z.output<InputSchema>,
    OutputSchema extends ZodSchema ? z.output<OutputSchema> : string
  >;
}
