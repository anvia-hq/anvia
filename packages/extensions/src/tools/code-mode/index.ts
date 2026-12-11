import type { JsonObject, JsonValue, ToolDefinition } from "@anvia/core/completion";
import { createToolkit, type AnyTool, type ToolCallContext, type Toolkit } from "@anvia/core/tool";
import { z } from "zod";
import { createCatalogBuilder, searchCatalog } from "./catalog";
import { formatExecutionToolResult, normalizeCodeInput, unpackToolOutput } from "./normalize";
import { renderDeclarations } from "./schema-to-ts";
import type {
  CodeModeApprovalPolicy,
  CodeModeDiscoveryMode,
  CodeModeOptions,
  CodeModeToolName,
} from "./types";

const DEFAULT_INLINE_THRESHOLD = 15;
const DEFAULT_SEARCH_TOP_K = 8;
const DEFAULT_MAX_CODE_CHARS = 50_000;
const DEFAULT_MAX_TOOL_CALLS = 25;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_OUTPUT_CHARS = 16_000;
const DEFAULT_MAX_LOGS = 50;
const DEFAULT_MAX_LOG_CHARS = 1_000;

const executeCodeInputSchema = z.object({
  code: z
    .string()
    .min(1)
    .describe(
      "Async JavaScript function body. Use `await` to call bound tools and `return` the final value.",
    ),
});

const searchToolsInputSchema = z.object({
  query: z
    .string()
    .describe("Keywords, server name, or capability to search for. Pass empty string to list."),
  limit: z
    .number()
    .int()
    .positive()
    .max(50)
    .optional()
    .describe("Maximum number of matching tools to return."),
});

const EXECUTE_CODE_PARAMETERS: JsonObject = {
  type: "object",
  properties: {
    code: {
      type: "string",
      minLength: 1,
      description:
        "Async JavaScript function body. Use `await` to call bound tools and `return` the final value.",
    },
  },
  required: ["code"],
  additionalProperties: false,
};

const SEARCH_TOOLS_PARAMETERS: JsonObject = {
  type: "object",
  properties: {
    query: {
      type: "string",
      description: "Keywords, server name, or capability to search for. Pass empty string to list.",
    },
    limit: {
      type: "integer",
      minimum: 1,
      maximum: 50,
      description: "Maximum number of matching tools to return.",
    },
  },
  required: ["query"],
  additionalProperties: false,
};

export function codeMode(options: CodeModeOptions): Toolkit {
  const {
    executor,
    servers,
    tools,
    discovery = "auto",
    inlineThreshold = DEFAULT_INLINE_THRESHOLD,
    searchTopK = DEFAULT_SEARCH_TOP_K,
    approvalPolicy = "reject",
    maxCodeChars = DEFAULT_MAX_CODE_CHARS,
    maxToolCalls = DEFAULT_MAX_TOOL_CALLS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxOutputChars = DEFAULT_MAX_OUTPUT_CHARS,
    maxLogs = DEFAULT_MAX_LOGS,
    maxLogChars = DEFAULT_MAX_LOG_CHARS,
    onToolCall,
    ...toolkitOptions
  } = options;

  validateOptions({
    executor,
    discovery,
    inlineThreshold,
    searchTopK,
    approvalPolicy,
    maxCodeChars,
    maxToolCalls,
    timeoutMs,
    maxOutputChars,
    maxLogs,
    maxLogChars,
  });

  const catalogBuilder = createCatalogBuilder({ servers, tools, approvalPolicy });
  const useSearch =
    discovery === "search" || (discovery === "auto" && catalogBuilder.toolCount > inlineThreshold);

  const searchToolsTool: AnyTool = {
    name: "search_tools",
    definition: async (): Promise<ToolDefinition> => {
      const catalog = await catalogBuilder.resolve();
      const serverNames = [
        ...new Set(
          catalog.entries
            .map((entry) => entry.binding.serverName)
            .filter((name): name is string => name !== undefined),
        ),
      ];
      const serverHint = serverNames.length > 0 ? ` MCP servers: ${serverNames.join(", ")}.` : "";
      return {
        name: "search_tools",
        description: `Search the ${catalog.entries.length} tools available inside execute_code and inspect their TypeScript signatures.${serverHint}`,
        parameters: structuredClone(SEARCH_TOOLS_PARAMETERS),
      };
    },
    parseInput(args: JsonValue) {
      return searchToolsInputSchema.parse(args);
    },
    async call(args: unknown) {
      const parsed = searchToolsInputSchema.parse(args);
      const catalog = await catalogBuilder.resolve();
      const limit = parsed.limit ?? searchTopK;
      const matches = searchCatalog(catalog, parsed.query, limit);
      const declarations = renderDeclarations(matches.map((entry) => entry.binding));
      return {
        totalTools: catalog.entries.length,
        matchCount: matches.length,
        tools: matches.map((entry) => {
          const item: {
            id: string;
            toolName: string;
            serverName?: string;
            description: string;
          } = {
            id: entry.binding.id,
            toolName: entry.binding.toolName,
            description: entry.binding.description,
          };

          if (entry.binding.serverName !== undefined) {
            item.serverName = entry.binding.serverName;
          }

          return item;
        }),
        declarations,
      };
    },
  };

  const requiresCodeApproval =
    approvalPolicy === "require_execution_approval" && catalogBuilder.hasApprovalGatedTools;

  const executeCodeTool: AnyTool = {
    name: "execute_code",
    requiresApproval: requiresCodeApproval ? true : undefined,
    definition: async (): Promise<ToolDefinition> => {
      const catalog = await catalogBuilder.resolve();
      const description = useSearch
        ? [
            "Execute an async JavaScript function body inside an isolated sandbox with access to bound tools.",
            `Call search_tools first to discover tool signatures among the ${catalog.entries.length} available tools.`,
            "Use `await` to call bound functions (`mcp.<server>.<tool>(args)` or `tools.<name>(args)`) and `return` the compact final result.",
          ].join(" ")
        : [
            "Execute an async JavaScript function body inside an isolated sandbox with access to the following bound tools.",
            "Write plain JavaScript (not TypeScript syntax), use `await` to invoke tools, and `return` the compact final result.",
            "",
            "```ts",
            catalog.declarations,
            "```",
          ].join("\n");

      return {
        name: "execute_code",
        description,
        parameters: structuredClone(EXECUTE_CODE_PARAMETERS),
      };
    },
    parseInput(args: JsonValue) {
      return executeCodeInputSchema.parse(args);
    },
    async call(args: unknown, context?: ToolCallContext) {
      const parsed = executeCodeInputSchema.parse(args);
      const code = normalizeCodeInput(parsed.code, maxCodeChars);
      const catalog = await catalogBuilder.resolve();
      const bindings = catalog.entries.map((entry) => entry.binding);
      let toolCallCount = 0;
      const runAbortController = new AbortController();
      const toolAbortSignal =
        context?.abortSignal === undefined
          ? runAbortController.signal
          : AbortSignal.any([context.abortSignal, runAbortController.signal]);
      const toolContext: ToolCallContext = {
        ...context,
        abortSignal: toolAbortSignal,
      };

      const invokeTool = async (bindingId: string, rawArgs: unknown): Promise<unknown> => {
        if (toolAbortSignal.aborted) {
          throw new Error("Execution aborted.");
        }

        const entry = catalog.byId.get(bindingId);

        if (entry === undefined) {
          throw new Error(`Unknown codeMode tool binding "${bindingId}".`);
        }

        if (toolCallCount >= maxToolCalls) {
          throw new Error(
            `Exceeded maximum of ${maxToolCalls} tool calls in a single execute_code run.`,
          );
        }

        toolCallCount += 1;
        const startedAt = Date.now();

        try {
          const normalizedArgs = rawArgs === undefined ? {} : rawArgs;
          const validatedArgs =
            entry.tool.parseInput !== undefined
              ? entry.tool.parseInput(normalizedArgs as JsonValue)
              : normalizedArgs;
          const output = await entry.tool.call(validatedArgs, toolContext);
          const unpacked = unpackToolOutput(output);

          if (!runAbortController.signal.aborted) {
            const successEvent: {
              bindingId: string;
              toolName: string;
              serverName?: string;
              durationMs: number;
              ok: boolean;
            } = {
              bindingId,
              toolName: entry.binding.toolName,
              durationMs: Date.now() - startedAt,
              ok: true,
            };

            if (entry.binding.serverName !== undefined) {
              successEvent.serverName = entry.binding.serverName;
            }

            await safeNotifyToolCall(onToolCall, successEvent);
          }

          return unpacked;
        } catch (error) {
          if (!runAbortController.signal.aborted) {
            const message = error instanceof Error ? error.message : String(error);
            const failureEvent: {
              bindingId: string;
              toolName: string;
              serverName?: string;
              durationMs: number;
              ok: boolean;
              error: string;
            } = {
              bindingId,
              toolName: entry.binding.toolName,
              durationMs: Date.now() - startedAt,
              ok: false,
              error: message,
            };

            if (entry.binding.serverName !== undefined) {
              failureEvent.serverName = entry.binding.serverName;
            }

            await safeNotifyToolCall(onToolCall, failureEvent);
          }

          throw error;
        }
      };

      let executionResult;

      try {
        executionResult = await executor.execute({
          code,
          bindings,
          invokeTool,
          timeoutMs,
          maxLogs,
          maxLogChars,
          abortSignal: context?.abortSignal,
        });
      } finally {
        runAbortController.abort();
      }

      return formatExecutionToolResult(executionResult, {
        maxOutputChars,
        maxLogs,
        maxLogChars,
        toolCalls: toolCallCount,
      });
    },
  };

  const toolkitTools: AnyTool[] = useSearch
    ? [searchToolsTool, executeCodeTool]
    : [executeCodeTool];
  const defaultInstructions = useSearch
    ? "Use search_tools to find relevant tool signatures, then run a single execute_code script to orchestrate loops, parallel calls, and filtering inside the sandbox and return only the compact result."
    : "Use execute_code to orchestrate bound tools programmatically (loops, Promise.all, filtering) inside the sandbox and return only the compact result.";

  return createToolkit<CodeModeToolName>(
    {
      name: "code-mode",
      tools: toolkitTools,
      instructions: defaultInstructions,
    },
    toolkitOptions,
  );
}

function validateOptions(input: {
  executor: CodeModeOptions["executor"];
  discovery: CodeModeDiscoveryMode;
  inlineThreshold: number;
  searchTopK: number;
  approvalPolicy: CodeModeApprovalPolicy;
  maxCodeChars: number;
  maxToolCalls: number;
  timeoutMs: number;
  maxOutputChars: number;
  maxLogs: number;
  maxLogChars: number;
}): void {
  if (typeof input.executor?.execute !== "function") {
    throw new TypeError("codeMode requires an executor implementing execute(request).");
  }

  if (input.discovery !== "auto" && input.discovery !== "inline" && input.discovery !== "search") {
    throw new TypeError(`Invalid codeMode discovery mode "${String(input.discovery)}".`);
  }

  if (
    input.approvalPolicy !== "reject" &&
    input.approvalPolicy !== "exclude" &&
    input.approvalPolicy !== "require_execution_approval"
  ) {
    throw new TypeError(`Invalid codeMode approvalPolicy "${String(input.approvalPolicy)}".`);
  }

  assertPositiveInt("inlineThreshold", input.inlineThreshold);
  assertPositiveInt("searchTopK", input.searchTopK);
  assertPositiveInt("maxCodeChars", input.maxCodeChars);
  assertPositiveInt("maxToolCalls", input.maxToolCalls);
  assertPositiveInt("maxOutputChars", input.maxOutputChars);
  assertPositiveInt("maxLogs", input.maxLogs);
  assertPositiveInt("maxLogChars", input.maxLogChars);

  if (!Number.isFinite(input.timeoutMs) || input.timeoutMs <= 0) {
    throw new RangeError("codeMode timeoutMs must be a positive finite number.");
  }
}

function assertPositiveInt(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`codeMode ${name} must be a positive safe integer.`);
  }
}

async function safeNotifyToolCall(
  callback: CodeModeOptions["onToolCall"],
  event: Parameters<NonNullable<CodeModeOptions["onToolCall"]>>[0],
): Promise<void> {
  if (callback === undefined) return;

  try {
    await callback(event);
  } catch {}
}

export {
  formatToolSignature,
  jsonSchemaToTsType,
  renderDeclarations,
  toJsIdentifier,
} from "./schema-to-ts";
export type {
  CodeModeApprovalPolicy,
  CodeModeBinding,
  CodeModeDiscoveryMode,
  CodeModeExecutionRequest,
  CodeModeExecutionResult,
  CodeModeExecutor,
  CodeModeLogEntry,
  CodeModeLogLevel,
  CodeModeOptions,
  CodeModeToolCallEvent,
  CodeModeToolName,
} from "./types";
