import { isRecord } from "../shared/object";

const FALLBACK_INPUT = '"Hello from Studio"';

/** Serialized sample input declared in pipeline metadata (`metadata.sampleInput`), if any. */
export function samplePipelineInput(metadata?: Record<string, unknown>): string | undefined {
  if (!isRecord(metadata) || metadata.sampleInput === undefined) {
    return undefined;
  }

  return JSON.stringify(metadata.sampleInput, null, 2);
}

/** The input shown before the user edits anything, derived from metadata sample or JSON Schema. */
export function defaultPipelineInput(schema: unknown, metadata?: Record<string, unknown>): string {
  const sample = samplePipelineInput(metadata);

  if (sample !== undefined) {
    return sample;
  }

  if (!isRecord(schema)) {
    return FALLBACK_INPUT;
  }

  if (schema.type === "string" && schema.enum === undefined) {
    return FALLBACK_INPUT;
  }

  return JSON.stringify(defaultValue(schema, 0), null, 2);
}

function defaultValue(schema: unknown, depth: number): unknown {
  if (!isRecord(schema) || depth > 4) {
    return null;
  }

  if (schema.default !== undefined) {
    return schema.default;
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum[0];
  }

  switch (primaryType(schema)) {
    case "string":
      return "";
    case "number":
    case "integer":
      return 0;
    case "boolean":
      return false;
    case "array":
      return [];
    case "object": {
      const properties = isRecord(schema.properties) ? schema.properties : {};
      const required = Array.isArray(schema.required) ? schema.required : [];
      const value: Record<string, unknown> = {};

      for (const [key, propertySchema] of Object.entries(properties)) {
        if (required.includes(key)) {
          value[key] = defaultValue(propertySchema, depth + 1);
        }
      }

      return value;
    }
    default:
      return null;
  }
}

function primaryType(schema: Record<string, unknown>): string | undefined {
  const type = schema.type;

  if (typeof type === "string") {
    return type;
  }

  if (Array.isArray(type)) {
    return type.find((item): item is string => typeof item === "string" && item !== "null");
  }

  return undefined;
}

export function isObjectSchema(schema: unknown): schema is Record<string, unknown> {
  return isRecord(schema) && isRecord(schema.properties) && primaryType(schema) === "object";
}

export function isPlainStringSchema(schema: unknown): schema is Record<string, unknown> {
  return isRecord(schema) && primaryType(schema) === "string" && !Array.isArray(schema.enum);
}

export function decodeStringInput(value: string): string {
  try {
    const parsed = JSON.parse(value) as unknown;
    return typeof parsed === "string" ? parsed : value;
  } catch {
    return value;
  }
}

export function encodeStringInput(text: string): string {
  return JSON.stringify(text);
}

export function inputPreviewText(input: unknown): string {
  if (typeof input === "string") {
    return input.trim().length > 0 ? input.trim() : "(empty string)";
  }

  if (input === null || input === undefined) {
    return String(input);
  }

  try {
    return JSON.stringify(input);
  } catch {
    return String(input);
  }
}

const WRAPPED_KEY = "input";

/** Wraps a non-object schema as a one-field object so the shared form can edit it. */
export function wrapSchema(schema: Record<string, unknown>): Record<string, unknown> {
  return {
    type: "object",
    properties: { [WRAPPED_KEY]: { title: "Input", ...schema } },
  };
}

export function wrapValue(value: string): string {
  try {
    return JSON.stringify({ [WRAPPED_KEY]: JSON.parse(value) as unknown });
  } catch {
    return "{}";
  }
}

export function unwrapValue(wrapped: string): string {
  try {
    const parsed = JSON.parse(wrapped) as unknown;
    const inner = isRecord(parsed) ? parsed[WRAPPED_KEY] : undefined;
    return inner === undefined ? "null" : JSON.stringify(inner, null, 2);
  } catch {
    return wrapped;
  }
}
