import {
  type AnyTool,
  createToolkit,
  isToolkit,
  type ToolCallContext,
  type Toolkit,
} from "@anvia/core/tool";
import { copyNonRepeatable } from "./non-repeatable";

export type ToolCallWrapper = (
  tool: AnyTool,
  args: unknown,
  context?: ToolCallContext,
) => Promise<unknown>;

export function wrapToolOrToolkit<T extends AnyTool | Toolkit>(
  target: T,
  options: {
    wrapperName: string;
    tools?: readonly string[] | undefined;
    wrapCall: ToolCallWrapper;
  },
): T {
  const wrapSingleTool = (tool: AnyTool): AnyTool => {
    const wrapped: {
      name: string;
      requiresApproval?: unknown;
      requiresResponse?: boolean | undefined;
      definition: AnyTool["definition"];
      parseInput?: NonNullable<AnyTool["parseInput"]>;
      parseOutput?: NonNullable<AnyTool["parseOutput"]>;
      formatModelOutput?: NonNullable<AnyTool["formatModelOutput"]>;
      call(args: unknown, context?: ToolCallContext): Promise<unknown>;
    } = {
      name: tool.name,
      definition: (prompt) => tool.definition(prompt),
      call(args: unknown, context?: ToolCallContext): Promise<unknown> {
        return options.wrapCall(tool, args, context);
      },
    };

    if (tool.requiresApproval !== undefined) {
      wrapped.requiresApproval = tool.requiresApproval;
    }

    if (tool.requiresResponse !== undefined) {
      wrapped.requiresResponse = tool.requiresResponse;
    }

    if (tool.parseInput !== undefined) {
      const parseInput = tool.parseInput.bind(tool);
      wrapped.parseInput = (args) => parseInput(args);
    }

    if (tool.parseOutput !== undefined) {
      const parseOutput = tool.parseOutput.bind(tool);
      wrapped.parseOutput = (output) => parseOutput(output);
    }

    if (tool.formatModelOutput !== undefined) {
      const formatModelOutput = tool.formatModelOutput.bind(tool);
      wrapped.formatModelOutput = (output, args) => formatModelOutput(output, args);
    }

    copyToolMarkers(tool, wrapped);

    return wrapped;
  };

  if (isToolkit(target)) {
    const knownNames = new Set(target.tools.map((tool) => tool.name));
    let filter: Set<string> | undefined;

    if (options.tools !== undefined) {
      for (const name of options.tools) {
        if (!knownNames.has(name)) {
          throw new TypeError(
            `Unknown tool "${name}" in ${options.wrapperName} tools option for toolkit "${target.name}".`,
          );
        }
      }

      filter = new Set(options.tools);
    }

    const wrappedTools = target.tools.map((tool) =>
      filter === undefined || filter.has(tool.name) ? wrapSingleTool(tool) : tool,
    );
    return createToolkit({
      name: target.name,
      tools: wrappedTools,
      instructions: target.instructions,
    }) as T;
  }

  return wrapSingleTool(target) as T;
}

export function copyToolMarkers(source: object, target: object): void {
  copyNonRepeatable(source, target);

  for (const symbol of Object.getOwnPropertySymbols(source)) {
    const descriptor = Object.getOwnPropertyDescriptor(source, symbol);

    if (descriptor !== undefined) {
      Object.defineProperty(target, symbol, descriptor);
    }
  }
}
