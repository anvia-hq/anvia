import type { JsonValue, ToolResultContentPart } from "@anvia/core/completion";
import { normalizeToolResultOutput } from "@anvia/core/tool";
import { truncateText } from "../../internal/truncate";
import type { CodeModeExecutionResult } from "./types";

const CODE_FENCE_RE = /^```[A-Za-z0-9_-]*\r?\n([\s\S]*?)\r?\n```\s*$/;

export function normalizeCodeInput(rawCode: string, maxCodeChars: number): string {
  const trimmed = rawCode.trim();
  const match = CODE_FENCE_RE.exec(trimmed);
  const unwrapped = (match?.[1] ?? trimmed).trim();

  if (unwrapped.length === 0) {
    throw new TypeError("Code must not be empty.");
  }

  if (unwrapped.length > maxCodeChars) {
    throw new RangeError(`Code exceeds maximum length of ${maxCodeChars} characters.`);
  }

  return unwrapped;
}

export function unpackToolOutput(output: unknown): JsonValue {
  if (output === undefined) {
    return null;
  }

  try {
    const normalized = normalizeToolResultOutput(output);

    if (normalized.type === "json") {
      return normalized.value;
    }

    if (normalized.type === "text") {
      return normalized.value;
    }

    if (normalized.type === "content") {
      return unpackContentParts(normalized.value);
    }

    return toJsonSafe(normalized);
  } catch {
    return toJsonSafe(output);
  }
}

export function toJsonSafe(value: unknown, seen = new WeakSet<object>()): JsonValue {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value === "boolean" || typeof value === "string") {
    return value;
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value);
  }

  if (typeof value === "bigint") {
    return value.toString();
  }

  if (typeof value === "function" || typeof value === "symbol") {
    return String(value);
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
    };
  }

  if (value instanceof Uint8Array) {
    return `[Uint8Array(${value.byteLength})]`;
  }

  if (typeof value !== "object") {
    return String(value);
  }

  if (seen.has(value)) {
    return "[Circular]";
  }

  seen.add(value);

  try {
    if (Array.isArray(value)) {
      return value.map((item) => toJsonSafe(item, seen));
    }

    const out: Record<string, JsonValue> = {};

    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue;

      Object.defineProperty(out, key, {
        value: toJsonSafe(entry, seen),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }

    return out;
  } finally {
    seen.delete(value);
  }
}

export function formatExecutionToolResult(
  result: CodeModeExecutionResult,
  options: {
    maxOutputChars: number;
    maxLogs: number;
    maxLogChars: number;
    toolCalls: number;
  },
): JsonValue {
  const logs = result.logs.slice(0, options.maxLogs).map((entry) => ({
    level: entry.level,
    message: truncateText(entry.message, options.maxLogChars).text,
  }));

  if (!result.ok) {
    const truncatedError = truncateText(result.error, options.maxOutputChars);
    const out: Record<string, JsonValue> = {
      ok: false,
      error: truncatedError.text,
      timedOut: result.timedOut === true,
      logs,
      toolCalls: options.toolCalls,
      durationMs: result.durationMs,
    };

    if (truncatedError.truncated) {
      out.truncated = true;
    }

    return out;
  }

  const safeValue = toJsonSafe(result.value);
  const serialized = JSON.stringify(safeValue);

  if (serialized.length <= options.maxOutputChars) {
    return {
      ok: true,
      value: safeValue,
      logs,
      toolCalls: options.toolCalls,
      durationMs: result.durationMs,
    };
  }

  const preview = truncateText(serialized, options.maxOutputChars);
  return {
    ok: true,
    valuePreview: preview.text,
    truncated: true,
    originalLength: preview.originalLength,
    logs,
    toolCalls: options.toolCalls,
    durationMs: result.durationMs,
  };
}

function unpackContentParts(parts: readonly ToolResultContentPart[]): JsonValue {
  if (parts.length === 0) {
    return null;
  }

  if (parts.length === 1 && parts[0]?.type === "text") {
    return unpackTextPart(parts[0].text);
  }

  const allText = parts.every((part) => part.type === "text");

  if (allText) {
    return parts.map((part) => unpackTextPart(part.type === "text" ? part.text : ""));
  }

  return parts.map((part) => {
    if (part.type === "text") {
      return { type: "text", text: part.text };
    }

    const out: Record<string, JsonValue> = {
      type: part.type,
      mediaType: part.mediaType,
    };

    if (part.filename !== undefined) {
      out.filename = part.filename;
    }

    return out;
  });
}

function unpackTextPart(text: string): JsonValue {
  const trimmed = text.trim();

  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return toJsonSafe(parsed);
    } catch {
      return text;
    }
  }

  return text;
}
