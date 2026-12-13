import type { JsonObject, JsonValue } from "../completion/types";

export type DataPathBinding = Readonly<{
  $path: string;
}>;

export type ToolOutputRefBinding = Readonly<{
  $refToolCallId: string;
  path?: string | undefined;
}>;

export type DynamicBinding = DataPathBinding | ToolOutputRefBinding;

export type ComposedDynamicValue<T> = T | DynamicBinding;

export type ComposedUIFieldCheck =
  | { rule: "required"; message?: string | undefined }
  | { rule: "minLength"; value: number; message?: string | undefined }
  | { rule: "maxLength"; value: number; message?: string | undefined }
  | { rule: "min"; value: number; message?: string | undefined }
  | { rule: "max"; value: number; message?: string | undefined }
  | { rule: "pattern"; value: string; message?: string | undefined }
  | { rule: "email"; message?: string | undefined };

export type DataBindingContext = {
  data?: JsonObject | undefined;
  item?: unknown;
  index?: number | undefined;
  toolOutputs?: ReadonlyMap<string, JsonValue> | undefined;
};

export const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const ARRAY_INDEX_RE = /^(?:0|[1-9]\d*)$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const MAX_EMAIL_LENGTH = 320;
const MAX_PATTERN_LENGTH = 256;
const MAX_PATTERN_INPUT_LENGTH = 4_096;
const NESTED_QUANTIFIER_RE = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/;
const BACKREFERENCE_RE = /\\[1-9]/;

export function hasForbiddenPointerSegment(pointer: string): boolean {
  return parseJsonPointer(pointer).some((segment) => FORBIDDEN_PATH_SEGMENTS.has(segment));
}

export function isSafeRegexPattern(pattern: string): boolean {
  if (pattern.length === 0 || pattern.length > MAX_PATTERN_LENGTH) return false;

  if (BACKREFERENCE_RE.test(pattern)) return false;

  if (NESTED_QUANTIFIER_RE.test(pattern)) return false;

  return true;
}

export function isDataPathBinding(value: unknown): value is DataPathBinding {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { $path?: unknown }).$path === "string" &&
    Object.keys(value).length === 1
  );
}

export function isToolOutputRefBinding(value: unknown): value is ToolOutputRefBinding {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const candidate = value as { $refToolCallId?: unknown; path?: unknown };

  if (typeof candidate.$refToolCallId !== "string" || candidate.$refToolCallId.length === 0) {
    return false;
  }

  const keys = Object.keys(value);

  if (keys.length === 1) return true;

  return (
    keys.length === 2 &&
    Object.hasOwn(value, "path") &&
    (candidate.path === undefined || typeof candidate.path === "string")
  );
}

export function isDynamicBinding(value: unknown): value is DynamicBinding {
  return isDataPathBinding(value) || isToolOutputRefBinding(value);
}

export function parseJsonPointer(pointer: string): string[] {
  if (pointer === "" || pointer === "/") return [];

  const normalized = pointer.startsWith("/") ? pointer.slice(1) : pointer;
  return normalized
    .split("/")
    .map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"));
}

function parseStrictArrayIndex(segment: string): number | undefined {
  if (!ARRAY_INDEX_RE.test(segment)) return undefined;

  const index = Number(segment);
  return Number.isSafeInteger(index) ? index : undefined;
}

export function resolveJsonPointer(root: unknown, pointer: string): unknown {
  if (pointer === "" || pointer === "/") return root;

  const segments = parseJsonPointer(pointer);
  let current: unknown = root;

  for (const segment of segments) {
    if (FORBIDDEN_PATH_SEGMENTS.has(segment)) return undefined;

    if (Array.isArray(current)) {
      const index = parseStrictArrayIndex(segment);

      if (index === undefined || index >= current.length) {
        return undefined;
      }

      current = current[index];
      continue;
    }

    if (typeof current === "object" && current !== null && Object.hasOwn(current, segment)) {
      current = (current as Record<string, unknown>)[segment];
      continue;
    }

    return undefined;
  }

  return current;
}

export function setJsonPointer(root: JsonObject, pointer: string, value: JsonValue): JsonObject {
  const segments = parseJsonPointer(pointer);

  if (segments.length === 0) {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? { ...(value as JsonObject) }
      : root;
  }

  for (const segment of segments) {
    if (FORBIDDEN_PATH_SEGMENTS.has(segment)) {
      throw new TypeError(`Forbidden JSON pointer segment "${segment}".`);
    }
  }

  const assignAt = (current: unknown, depth: number): JsonValue => {
    const segment = segments[depth];

    if (segment === undefined) return value;

    const isLast = depth === segments.length - 1;

    if (Array.isArray(current)) {
      if (segment === "-") {
        const nextValue = isLast ? value : assignAt(undefined, depth + 1);
        return [...(current as JsonValue[]), nextValue];
      }

      const index = parseStrictArrayIndex(segment);

      if (index === undefined || index > current.length) {
        throw new RangeError(
          `Invalid array index "${segment}" for array of length ${current.length}.`,
        );
      }

      const nextValue = isLast ? value : assignAt(current[index], depth + 1);
      const copy = [...(current as JsonValue[])];
      copy[index] = nextValue;
      return copy;
    }

    const nextValue = isLast ? value : assignAt(readObjectChild(current, segment), depth + 1);
    const base: Record<string, JsonValue> =
      typeof current === "object" && current !== null && !Array.isArray(current)
        ? { ...(current as Record<string, JsonValue>) }
        : {};
    base[segment] = nextValue;
    return base;
  };

  return assignAt(root, 0) as JsonObject;
}

function readObjectChild(current: unknown, segment: string): unknown {
  if (typeof current === "object" && current !== null && Object.hasOwn(current, segment)) {
    return (current as Record<string, unknown>)[segment];
  }

  return undefined;
}

export function resolveBoundValue(value: unknown, context: DataBindingContext): unknown {
  if (isDataPathBinding(value)) {
    const pointer = value.$path;

    if (pointer === "@index") {
      return context.index;
    }

    if (pointer.startsWith("/")) {
      return resolveJsonPointer(context.data, pointer);
    }

    if (context.item !== undefined) {
      if (pointer === "." || pointer === "") return context.item;

      return resolveJsonPointer(context.item, pointer);
    }

    return resolveJsonPointer(context.data, pointer);
  }

  if (isToolOutputRefBinding(value)) {
    const toolOutput = context.toolOutputs?.get(value.$refToolCallId);

    if (toolOutput === undefined) return undefined;

    if (value.path === undefined || value.path === "" || value.path === "/") {
      return toolOutput;
    }

    return resolveJsonPointer(toolOutput, value.path);
  }

  return value;
}

export function resolveBoundProps(value: unknown, context: DataBindingContext): unknown {
  if (isDynamicBinding(value)) {
    return resolveBoundValue(value, context);
  }

  if (Array.isArray(value)) {
    return value.map((entry) => resolveBoundProps(entry, context));
  }

  if (typeof value === "object" && value !== null) {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (FORBIDDEN_PATH_SEGMENTS.has(key)) continue;

      result[key] = resolveBoundProps(entry, context);
    }
    return result;
  }

  return value;
}

function isEmptyFieldValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim().length === 0)
  );
}

function parseNumericFieldValue(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }

  if (typeof value === "string") {
    const numeric = Number(value.trim());
    return Number.isFinite(numeric) ? numeric : undefined;
  }

  return undefined;
}

export function evaluateFieldChecks(
  value: unknown,
  checks: readonly ComposedUIFieldCheck[] | undefined,
): string | undefined {
  if (checks === undefined || checks.length === 0) return undefined;

  for (const check of checks) {
    switch (check.rule) {
      case "required": {
        if (isEmptyFieldValue(value) || value === false) {
          return check.message ?? "This field is required.";
        }

        break;
      }
      case "minLength": {
        if (typeof value === "string" && value.length < check.value) {
          return check.message ?? `Must be at least ${check.value} characters.`;
        }

        break;
      }
      case "maxLength": {
        if (typeof value === "string" && value.length > check.value) {
          return check.message ?? `Must be at most ${check.value} characters.`;
        }

        break;
      }
      case "min": {
        if (isEmptyFieldValue(value)) break;

        const numeric = parseNumericFieldValue(value);

        if (numeric === undefined || numeric < check.value) {
          return check.message ?? `Must be at least ${check.value}.`;
        }

        break;
      }
      case "max": {
        if (isEmptyFieldValue(value)) break;

        const numeric = parseNumericFieldValue(value);

        if (numeric === undefined || numeric > check.value) {
          return check.message ?? `Must be at most ${check.value}.`;
        }

        break;
      }
      case "pattern": {
        if (typeof value === "string" && value.length > 0) {
          if (value.length > MAX_PATTERN_INPUT_LENGTH || !isSafeRegexPattern(check.value)) {
            return check.message ?? "Invalid validation pattern.";
          }

          try {
            const regex = new RegExp(check.value);

            if (!regex.test(value)) {
              return check.message ?? "Value does not match the required format.";
            }
          } catch {
            return check.message ?? "Invalid validation pattern.";
          }
        }

        break;
      }
      case "email": {
        if (
          typeof value === "string" &&
          value.length > 0 &&
          (value.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(value))
        ) {
          return check.message ?? "Enter a valid email address.";
        }

        break;
      }
    }
  }

  return undefined;
}
