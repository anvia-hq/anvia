import type { z } from "zod";
import type { ZodSchema } from "../schema/zod-schema";
import type { ToolExample } from "../tool/create-tool";
import type { ToolRequiresApproval } from "../tool/tool";

/** Options for declaring a typed, browser-safe UI tool. */
export type DefineUIToolOptions<
  Name extends string,
  InputSchema extends ZodSchema,
  OutputSchema extends ZodSchema | undefined = undefined,
> = {
  name: Name;
  description: string;
  inputSchema: InputSchema;
  outputSchema?: OutputSchema;
  requiresApproval?: ToolRequiresApproval<z.output<InputSchema>> | undefined;
  examples?: readonly ToolExample<InputSchema>[] | undefined;
};

/** Immutable declaration of a UI tool shared between server and client. */
export type UIToolDefinition<
  Name extends string = string,
  InputSchema extends ZodSchema = ZodSchema,
  OutputSchema extends ZodSchema | undefined = ZodSchema | undefined,
> = Readonly<{
  name: Name;
  description: string;
  inputSchema: InputSchema;
  outputSchema: OutputSchema;
  requiresApproval?: ToolRequiresApproval<z.output<InputSchema>> | undefined;
  examples?: readonly ToolExample<InputSchema>[] | undefined;
}>;

/**
 * Declares a UI tool without attaching a server handler or React renderer,
 * so the declaration can be imported safely by both server and client bundles.
 */
export function defineUITool<
  const Name extends string,
  InputSchema extends ZodSchema,
  OutputSchema extends ZodSchema | undefined = undefined,
>(
  options: DefineUIToolOptions<Name, InputSchema, OutputSchema>,
): UIToolDefinition<Name, InputSchema, OutputSchema> {
  if (typeof options.name !== "string" || options.name.trim().length === 0) {
    throw new TypeError("UI tool name must be a non-empty string.");
  }

  if (typeof options.description !== "string" || options.description.trim().length === 0) {
    throw new TypeError(`UI tool "${options.name}" description must be a non-empty string.`);
  }

  return Object.freeze({
    name: options.name,
    description: options.description,
    inputSchema: options.inputSchema,
    outputSchema: options.outputSchema as OutputSchema,
    requiresApproval: options.requiresApproval,
    examples: options.examples,
  });
}
