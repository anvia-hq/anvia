import type { JsonObject } from "@anvia/core/completion";
import type { CodeModeBinding } from "./types";

const JS_RESERVED_WORDS = new Set([
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

const VALID_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const MAX_SCHEMA_DEPTH = 6;
const MAX_JSDOC_CHARS = 180;

export function toJsIdentifier(raw: string): string {
  const sanitized = raw
    .trim()
    .replace(/[^A-Za-z0-9_$]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const base = sanitized.length === 0 ? "tool" : sanitized;
  const prefixed = /^[0-9]/.test(base) ? `_${base}` : base;

  if (JS_RESERVED_WORDS.has(prefixed)) {
    return `${prefixed}_`;
  }

  return prefixed;
}

export function jsonSchemaToTsType(schema: unknown, depth = 0): string {
  if (depth >= MAX_SCHEMA_DEPTH || !isRecord(schema)) {
    return "unknown";
  }

  if (Object.hasOwn(schema, "const")) {
    return formatLiteral(schema.const);
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map(formatLiteral).join(" | ");
  }

  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    return joinUnion(schema.anyOf.map((branch) => jsonSchemaToTsType(branch, depth + 1)));
  }

  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    return joinUnion(schema.oneOf.map((branch) => jsonSchemaToTsType(branch, depth + 1)));
  }

  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    return schema.allOf
      .map((branch) => parenthesizeIfUnion(jsonSchemaToTsType(branch, depth + 1)))
      .join(" & ");
  }

  if (Array.isArray(schema.type)) {
    const types = schema.type.map((entry) =>
      typeof entry === "string" ? renderSingleSchemaType(schema, entry, depth) : "unknown",
    );
    return joinUnion(types);
  }

  if (typeof schema.type === "string") {
    return renderSingleSchemaType(schema, schema.type, depth);
  }

  if (isRecord(schema.properties)) {
    return renderObjectSchema(schema, depth);
  }

  if (schema.items !== undefined) {
    return renderArraySchema(schema, depth);
  }

  return "unknown";
}

export function formatToolSignature(
  methodName: string,
  parameters: JsonObject,
  description: string,
): string {
  const paramType = renderParameterType(parameters);
  const argSig = paramType === "{}" ? "args?: Record<string, never>" : `args: ${paramType}`;
  const doc = formatJsDocComment(description);
  const fnLine = `function ${methodName}(${argSig}): Promise<unknown>;`;

  if (doc === undefined) {
    return fnLine;
  }

  return `${doc}\n${fnLine}`;
}

export function renderDeclarations(bindings: readonly CodeModeBinding[]): string {
  const mcpGroups = new Map<string, CodeModeBinding[]>();
  const toolBindings: CodeModeBinding[] = [];

  for (const binding of bindings) {
    if (binding.root === "mcp" && binding.namespace !== undefined) {
      const existing = mcpGroups.get(binding.namespace);

      if (existing === undefined) {
        mcpGroups.set(binding.namespace, [binding]);
      } else {
        existing.push(binding);
      }

      continue;
    }

    toolBindings.push(binding);
  }

  const blocks: string[] = [];

  if (mcpGroups.size > 0) {
    const serverBlocks: string[] = [];

    for (const [namespace, serverBindings] of mcpGroups) {
      const members = serverBindings.map((b) => indent(b.signature, 4)).join("\n");
      serverBlocks.push(`  namespace ${namespace} {\n${members}\n  }`);
    }

    blocks.push(`declare namespace mcp {\n${serverBlocks.join("\n")}\n}`);
  }

  if (toolBindings.length > 0) {
    const members = toolBindings.map((b) => indent(b.signature, 2)).join("\n");
    blocks.push(`declare namespace tools {\n${members}\n}`);
  }

  return blocks.join("\n\n");
}

function renderParameterType(parameters: JsonObject): string {
  if (!isRecord(parameters)) {
    return "Record<string, unknown>";
  }

  if (
    parameters.type === "object" &&
    (!isRecord(parameters.properties) || Object.keys(parameters.properties).length === 0)
  ) {
    if (parameters.additionalProperties === false) {
      return "{}";
    }

    if (isRecord(parameters.additionalProperties)) {
      return `Record<string, ${jsonSchemaToTsType(parameters.additionalProperties, 1)}>`;
    }

    return "Record<string, unknown>";
  }

  return jsonSchemaToTsType(parameters, 0);
}

function renderSingleSchemaType(
  schema: Record<string, unknown>,
  typeName: string,
  depth: number,
): string {
  switch (typeName) {
    case "string":
      return "string";
    case "number":
    case "integer":
      return "number";
    case "boolean":
      return "boolean";
    case "null":
      return "null";
    case "array":
      return renderArraySchema(schema, depth);
    case "object":
      return renderObjectSchema(schema, depth);
    default:
      return "unknown";
  }
}

function renderArraySchema(schema: Record<string, unknown>, depth: number): string {
  if (Array.isArray(schema.prefixItems)) {
    const tuple = schema.prefixItems.map((item) => jsonSchemaToTsType(item, depth + 1));
    return `[${tuple.join(", ")}]`;
  }

  if (Array.isArray(schema.items)) {
    const tuple = schema.items.map((item) => jsonSchemaToTsType(item, depth + 1));
    return `[${tuple.join(", ")}]`;
  }

  if (schema.items !== undefined) {
    const elementType = jsonSchemaToTsType(schema.items, depth + 1);
    return `${parenthesizeIfUnion(elementType)}[]`;
  }

  return "unknown[]";
}

function renderObjectSchema(schema: Record<string, unknown>, depth: number): string {
  const properties = isRecord(schema.properties) ? schema.properties : undefined;
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((item): item is string => typeof item === "string")
      : [],
  );

  if (properties === undefined || Object.keys(properties).length === 0) {
    if (schema.additionalProperties === false) {
      return "{}";
    }

    if (isRecord(schema.additionalProperties)) {
      return `Record<string, ${jsonSchemaToTsType(schema.additionalProperties, depth + 1)}>`;
    }

    return "Record<string, unknown>";
  }

  const fields: string[] = [];

  for (const [key, propSchema] of Object.entries(properties)) {
    const propName = VALID_IDENTIFIER.test(key) ? key : JSON.stringify(key);
    const optional = required.has(key) ? "" : "?";
    const propType = jsonSchemaToTsType(propSchema, depth + 1);
    fields.push(`${propName}${optional}: ${propType}`);
  }

  if (isRecord(schema.additionalProperties)) {
    fields.push(`[key: string]: ${jsonSchemaToTsType(schema.additionalProperties, depth + 1)}`);
  }

  return `{ ${fields.join("; ")} }`;
}

function formatLiteral(value: unknown): string {
  if (typeof value === "number") {
    return Number.isFinite(value) ? JSON.stringify(value) : "unknown";
  }

  if (typeof value === "string" || typeof value === "boolean" || value === null) {
    return JSON.stringify(value);
  }

  return "unknown";
}

function joinUnion(parts: readonly string[]): string {
  const unique: string[] = [];

  for (const part of parts) {
    if (!unique.includes(part)) {
      unique.push(part);
    }
  }

  return unique.length === 0 ? "unknown" : unique.join(" | ");
}

function parenthesizeIfUnion(typeText: string): string {
  if (typeText.includes(" | ") || typeText.includes(" & ")) {
    return `(${typeText})`;
  }

  return typeText;
}

function formatJsDocComment(description: string): string | undefined {
  const singleLine = description.replace(/\s+/g, " ").replaceAll("*/", "* /").trim();

  if (singleLine.length === 0) {
    return undefined;
  }

  const clipped =
    singleLine.length > MAX_JSDOC_CHARS
      ? `${singleLine.slice(0, MAX_JSDOC_CHARS - 1)}…`
      : singleLine;
  return `/** ${clipped} */`;
}

function indent(text: string, spaces: number): string {
  const prefix = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
