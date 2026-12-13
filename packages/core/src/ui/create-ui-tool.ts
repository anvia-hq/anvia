import { z } from "zod";
import type { JsonValue } from "../completion/types";
import type { ZodSchema } from "../schema/zod-schema";
import { createTool } from "../tool/create-tool";
import type { RichToolOutput, Tool, ToolCallContext, ToolRequiresApproval } from "../tool/tool";
import type { UIToolDefinition } from "./define-ui-tool";

export const DEFAULT_UI_TOOL_ACKNOWLEDGEMENT =
  "Rendered to the user. Do not repeat the full data in text; summarize only key takeaways if needed.";

/** Options for creating a display-only UI tool where `outputSchema` was omitted. */
export type CreateDisplayUIToolOptions<InputSchema extends ZodSchema> =
  | {
      handler?: (args: z.output<InputSchema>, context: ToolCallContext) => string | Promise<string>;
      requiresApproval?: ToolRequiresApproval<z.output<InputSchema>> | undefined;
      requiresResponse?: false | undefined;
      formatModelOutput?:
        | ((output: string, args: z.output<InputSchema>) => string | JsonValue | RichToolOutput)
        | undefined;
    }
  | {
      requiresResponse: true;
      handler?: never;
      requiresApproval?: never;
      formatModelOutput?:
        | ((output: string, args: z.output<InputSchema>) => string | JsonValue | RichToolOutput)
        | undefined;
    };

/** Options for creating a data-backed or interactive UI tool where `outputSchema` was declared. */
export type CreateDataUIToolOptions<
  InputSchema extends ZodSchema,
  OutputSchema extends ZodSchema,
> =
  | {
      handler: (
        args: z.output<InputSchema>,
        context: ToolCallContext,
      ) => z.input<OutputSchema> | Promise<z.input<OutputSchema>>;
      requiresApproval?: ToolRequiresApproval<z.output<InputSchema>> | undefined;
      requiresResponse?: false | undefined;
      /**
       * Optional formatter producing a compact model-visible summary while preserving the full
       * validated output on the client stream for UI rendering.
       */
      formatModelOutput?:
        | ((
            output: z.output<OutputSchema>,
            args: z.output<InputSchema>,
          ) => string | JsonValue | RichToolOutput)
        | undefined;
    }
  | {
      requiresResponse: true;
      handler?: never;
      requiresApproval?: never;
      formatModelOutput?:
        | ((
            output: z.output<OutputSchema>,
            args: z.output<InputSchema>,
          ) => string | JsonValue | RichToolOutput)
        | undefined;
    };

const defaultDisplayHandler = (): string => DEFAULT_UI_TOOL_ACKNOWLEDGEMENT;

const defaultResponseHandler = (): never => {
  throw new Error(
    "Interactive UI response tools can only be resolved through an Agent interaction.",
  );
};

/**
 * Builds a runtime `Tool` from a `defineUITool` declaration.
 *
 * Display-only UI tools (no `outputSchema`) default to a steering acknowledgement handler.
 * Data-backed UI tools (explicit `outputSchema`) require a `handler` unless `requiresResponse: true`
 * is set, in which case the agent suspends and resumes with the user-submitted output.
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
  const requiresResponse = options?.requiresResponse === true;
  const requiresApproval = options?.requiresApproval ?? definition.requiresApproval;

  if (requiresResponse) {
    if (options?.handler !== undefined) {
      throw new TypeError(
        `UI tool "${definition.name}" cannot combine requiresResponse with a "handler" function.`,
      );
    }

    if (requiresApproval !== undefined) {
      throw new TypeError(
        `UI tool "${definition.name}" cannot combine requiresResponse with "requiresApproval".`,
      );
    }
  }

  if (
    definition.outputSchema !== undefined &&
    !requiresResponse &&
    typeof options?.handler !== "function"
  ) {
    throw new TypeError(
      `UI tool "${definition.name}" defines an outputSchema and requires a "handler" function unless requiresResponse is true.`,
    );
  }

  const outputSchema: ZodSchema = definition.outputSchema ?? z.string();
  const handler =
    options?.handler ?? (requiresResponse ? defaultResponseHandler : defaultDisplayHandler);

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

  const tool = createTool<InputSchema, ZodSchema>(toolOptions) as Tool<
    z.output<InputSchema>,
    OutputSchema extends ZodSchema ? z.output<OutputSchema> : string
  >;

  if (requiresResponse) {
    Object.defineProperty(tool, "requiresResponse", {
      configurable: false,
      enumerable: true,
      value: true,
      writable: false,
    });
  }

  if (options?.formatModelOutput !== undefined) {
    const formatter = options.formatModelOutput;
    tool.formatModelOutput = (output, args) =>
      (formatter as (o: unknown, a: unknown) => string | JsonValue | RichToolOutput)(output, args);
  }

  return tool;
}
