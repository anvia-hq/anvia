import type { UIError, UIToolMessagePart } from "@anvia/client";
import type { JsonValue } from "@anvia/core/completion";
import { createElement, type ReactNode } from "react";
import { ToolUIErrorBoundary } from "./error-boundary";

/** Structural schema contract so `@anvia/react` validates without depending on `zod`. */
export type UIToolSchema<Output = unknown> = {
  safeParse(value: unknown): { success: true; data: Output } | { success: false; error?: unknown };
};

export type UIToolSchemaOutput<Schema> =
  Schema extends UIToolSchema<infer Output> ? Output : unknown;

/** Structural UI tool declaration compatible with `defineUITool` from `@anvia/core/ui`. */
export type UIToolDeclaration<
  Name extends string = string,
  InputSchema extends UIToolSchema = UIToolSchema,
  OutputSchema extends UIToolSchema | undefined = UIToolSchema | undefined,
> = Readonly<{
  name: Name;
  inputSchema: InputSchema;
  outputSchema?: OutputSchema;
}>;

/** Validated, discriminated state passed to a UI tool renderer. */
export type ToolUIState<Input = unknown, Output = JsonValue> =
  | {
      status: "streaming";
      input: string;
      part: Extract<UIToolMessagePart, { state: "input-streaming" }>;
    }
  | {
      status: "ready";
      input: Input;
      part: Extract<UIToolMessagePart, { state: "input-available" }>;
    }
  | {
      status: "complete";
      input: Input;
      output: Output;
      part: Extract<UIToolMessagePart, { state: "output-available" }>;
    }
  | {
      status: "error";
      input: Input | undefined;
      rawInput: JsonValue;
      error: UIError;
      part: Extract<UIToolMessagePart, { state: "error" }>;
    }
  | {
      status: "invalid";
      phase: "input";
      rawInput: JsonValue;
      error: UIError;
      part: Extract<UIToolMessagePart, { state: "input-available" | "output-available" }>;
    }
  | {
      status: "invalid";
      phase: "output";
      input: Input;
      rawOutput: JsonValue;
      error: UIError;
      part: Extract<UIToolMessagePart, { state: "output-available" }>;
    };

export type ToolUIRenderFn = (part: UIToolMessagePart) => ReactNode;

export type CreateToolUIRendererOptions = {
  /** Wraps non-null widget output in a `ToolUIErrorBoundary` so crashes degrade cleanly. */
  errorBoundary?: boolean | undefined;
  /** Custom error boundary fallback; implicitly enables `errorBoundary`. */
  errorFallback?: ((error: Error, reset: () => void) => ReactNode) | undefined;
  /** Optional hook invoked when the error boundary catches a widget crash. */
  onWidgetError?: ((error: Error) => void) | undefined;
};

export type ToolUIRendererMap<Declarations extends readonly UIToolDeclaration[]> = {
  [Name in Declarations[number]["name"]]: (
    state: ToolUIState<
      UIToolSchemaOutput<Extract<Declarations[number], { name: Name }>["inputSchema"]>,
      Extract<Declarations[number], { name: Name }>["outputSchema"] extends UIToolSchema
        ? UIToolSchemaOutput<Extract<Declarations[number], { name: Name }>["outputSchema"]>
        : JsonValue
    >,
  ) => ReactNode;
};

type ToolRegistryEntry = {
  declaration: UIToolDeclaration;
  render: (state: ToolUIState<unknown, unknown>) => ReactNode;
};

export function formatValidationError(
  error: unknown,
  phase: "input" | "output",
  toolName: string,
): UIError {
  if (error instanceof Error && error.message.trim().length > 0) {
    return { name: "UIToolValidationError", message: error.message };
  }

  if (typeof error === "object" && error !== null && "issues" in error) {
    const issues = (error as { issues?: unknown }).issues;

    if (Array.isArray(issues) && issues.length > 0) {
      const first = issues[0];

      if (typeof first === "object" && first !== null && "message" in first) {
        const message = (first as { message?: unknown }).message;

        if (typeof message === "string" && message.trim().length > 0) {
          return { name: "UIToolValidationError", message };
        }
      }
    }
  }

  return {
    name: "UIToolValidationError",
    message: `Invalid tool ${phase} for "${toolName}".`,
  };
}

function IsolatedToolRender({ invoke }: { invoke: () => ReactNode }): ReactNode {
  return invoke();
}

/**
 * Builds a `MessagePrimitive.Tool` render function from typed UI tool declarations.
 *
 * Validates `part.input` and `part.output` at runtime before calling the component renderer,
 * and returns `null` for any tool name not in `declarations`.
 */
export function createToolUIRenderer<const Declarations extends readonly UIToolDeclaration[]>(
  declarations: Declarations,
  renderers: ToolUIRendererMap<Declarations>,
  options?: CreateToolUIRendererOptions,
): ToolUIRenderFn {
  const registry = new Map<string, ToolRegistryEntry>();
  const useBoundary =
    options?.errorBoundary !== false &&
    (options?.errorBoundary === true ||
      options?.errorFallback !== undefined ||
      options?.onWidgetError !== undefined);

  for (const declaration of declarations) {
    if (registry.has(declaration.name)) {
      throw new TypeError(`Duplicate UI tool declaration "${declaration.name}".`);
    }

    const render = Object.hasOwn(renderers, declaration.name)
      ? (renderers as Record<string, unknown>)[declaration.name]
      : undefined;

    if (typeof render !== "function") {
      throw new TypeError(`Missing UI tool renderer for "${declaration.name}".`);
    }

    registry.set(declaration.name, {
      declaration,
      render: render as (state: ToolUIState<unknown, unknown>) => ReactNode,
    });
  }

  const invokeAndWrap = (
    render: (state: ToolUIState<unknown, unknown>) => ReactNode,
    state: ToolUIState<unknown, unknown>,
    part: UIToolMessagePart,
  ): ReactNode => {
    if (!useBoundary) {
      return render(state);
    }

    const resetKey =
      part.state === "input-streaming"
        ? `${part.toolCallId}:${part.state}:${part.input.length}`
        : `${part.toolCallId}:${part.state}`;

    try {
      const node = render(state);

      if (node === null || node === undefined) {
        return node;
      }

      return createElement(
        ToolUIErrorBoundary,
        {
          fallback: options?.errorFallback,
          onError: options?.onWidgetError,
          resetKey,
        },
        node,
      );
    } catch {
      return createElement(
        ToolUIErrorBoundary,
        {
          fallback: options?.errorFallback,
          onError: options?.onWidgetError,
          resetKey,
        },
        createElement(IsolatedToolRender, { invoke: () => render(state) }),
      );
    }
  };

  return (part: UIToolMessagePart): ReactNode => {
    const entry = registry.get(part.toolName);

    if (entry === undefined) {
      return null;
    }

    const { declaration, render } = entry;

    if (part.state === "input-streaming") {
      return invokeAndWrap(
        render,
        {
          status: "streaming",
          input: part.input,
          part,
        },
        part,
      );
    }

    const parsedInput = declaration.inputSchema.safeParse(part.input);

    if (part.state === "error") {
      return invokeAndWrap(
        render,
        {
          status: "error",
          input: parsedInput.success ? parsedInput.data : undefined,
          rawInput: part.input,
          error: part.error,
          part,
        },
        part,
      );
    }

    if (!parsedInput.success) {
      return invokeAndWrap(
        render,
        {
          status: "invalid",
          phase: "input",
          rawInput: part.input,
          error: formatValidationError(parsedInput.error, "input", part.toolName),
          part,
        },
        part,
      );
    }

    if (part.state === "input-available") {
      return invokeAndWrap(
        render,
        {
          status: "ready",
          input: parsedInput.data,
          part,
        },
        part,
      );
    }

    if (declaration.outputSchema !== undefined) {
      const parsedOutput = declaration.outputSchema.safeParse(part.output);

      if (!parsedOutput.success) {
        return invokeAndWrap(
          render,
          {
            status: "invalid",
            phase: "output",
            input: parsedInput.data,
            rawOutput: part.output,
            error: formatValidationError(parsedOutput.error, "output", part.toolName),
            part,
          },
          part,
        );
      }

      return invokeAndWrap(
        render,
        {
          status: "complete",
          input: parsedInput.data,
          output: parsedOutput.data,
          part,
        },
        part,
      );
    }

    return invokeAndWrap(
      render,
      {
        status: "complete",
        input: parsedInput.data,
        output: part.output,
        part,
      },
      part,
    );
  };
}

/**
 * Composes multiple `createToolUIRenderer` functions into a single renderer,
 * returning the first non-null result or `null` if none match.
 */
export function composeToolUIRenderers(...renderers: readonly ToolUIRenderFn[]): ToolUIRenderFn {
  const list = [...renderers];
  return (part: UIToolMessagePart): ReactNode => {
    for (const render of list) {
      const rendered = render(part);

      if (rendered !== null && rendered !== undefined) {
        return rendered;
      }
    }
    return null;
  };
}
