import type { JsonObject } from "@anvia/core/completion";
import type { McpServer } from "@anvia/core/mcp";
import type { AnyTool, Toolkit, ToolkitOptions } from "@anvia/core/tool";

export type CodeModeToolName = "search_tools" | "execute_code";

export type CodeModeDiscoveryMode = "auto" | "inline" | "search";

export type CodeModeApprovalPolicy = "reject" | "exclude" | "require_execution_approval";

export type CodeModeLogLevel = "log" | "info" | "warn" | "error";

export type CodeModeLogEntry = Readonly<{
  level: CodeModeLogLevel;
  message: string;
}>;

export type CodeModeBinding = Readonly<{
  id: string;
  root: "mcp" | "tools";
  namespace?: string | undefined;
  methodName: string;
  toolName: string;
  serverName?: string | undefined;
  description: string;
  parameters: JsonObject;
  signature: string;
}>;

export type CodeModeExecutionRequest = Readonly<{
  code: string;
  bindings: readonly CodeModeBinding[];
  invokeTool(bindingId: string, args: unknown): Promise<unknown>;
  timeoutMs: number;
  maxLogs: number;
  maxLogChars: number;
  abortSignal?: AbortSignal | undefined;
}>;

export type CodeModeExecutionResult =
  | Readonly<{
      ok: true;
      value: unknown;
      logs: readonly CodeModeLogEntry[];
      durationMs: number;
    }>
  | Readonly<{
      ok: false;
      error: string;
      timedOut?: boolean | undefined;
      logs: readonly CodeModeLogEntry[];
      durationMs: number;
    }>;

export interface CodeModeExecutor {
  execute(request: CodeModeExecutionRequest): Promise<CodeModeExecutionResult>;
}

export type CodeModeToolCallEvent = Readonly<{
  bindingId: string;
  toolName: string;
  serverName?: string | undefined;
  durationMs: number;
  ok: boolean;
  error?: string | undefined;
}>;

export type CodeModeOptions = ToolkitOptions<CodeModeToolName> & {
  executor: CodeModeExecutor;
  servers?: readonly McpServer[] | undefined;
  tools?: readonly (AnyTool | Toolkit)[] | undefined;
  discovery?: CodeModeDiscoveryMode | undefined;
  inlineThreshold?: number | undefined;
  searchTopK?: number | undefined;
  approvalPolicy?: CodeModeApprovalPolicy | undefined;
  maxCodeChars?: number | undefined;
  maxToolCalls?: number | undefined;
  timeoutMs?: number | undefined;
  maxOutputChars?: number | undefined;
  maxLogs?: number | undefined;
  maxLogChars?: number | undefined;
  onToolCall?: ((event: CodeModeToolCallEvent) => void | Promise<void>) | undefined;
};
