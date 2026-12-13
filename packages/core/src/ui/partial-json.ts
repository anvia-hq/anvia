import type { JsonObject } from "../completion/types";

export type PartialComposedUITree = {
  rootId?: string | undefined;
  data?: JsonObject | undefined;
  nodes: readonly Record<string, unknown>[];
  complete: boolean;
};

/**
 * Extracts already-completed fields (`rootId`, `data`) and completed node objects from a
 * streaming JSON string for progressive `compose_ui` rendering.
 */
export function parsePartialComposedUITree(raw: string): PartialComposedUITree | undefined {
  const trimmed = raw.trim();

  if (trimmed.length === 0 || !trimmed.startsWith("{")) {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);

    if (isPlainRecord(parsed) && Array.isArray(parsed.nodes)) {
      const nodes = parsed.nodes.filter(isPlainRecord);
      const rootId = typeof parsed.rootId === "string" ? parsed.rootId : undefined;
      const data = isPlainRecord(parsed.data) ? (parsed.data as JsonObject) : undefined;
      return { rootId, data, nodes, complete: true };
    }
  } catch {
    return scanPartialComposedJson(trimmed);
  }

  return undefined;
}

function scanPartialComposedJson(source: string): PartialComposedUITree | undefined {
  let rootId: string | undefined;
  let data: JsonObject | undefined;
  const nodes: Record<string, unknown>[] = [];

  let i = skipWhitespace(source, 1);

  while (i < source.length) {
    if (source[i] === "}") break;

    if (source[i] === ",") {
      i = skipWhitespace(source, i + 1);
      continue;
    }

    if (source[i] !== '"') break;

    const keySpan = scanJsonString(source, i);

    if (keySpan === undefined) break;

    let key: string;
    try {
      key = JSON.parse(source.slice(i, keySpan.end)) as string;
    } catch {
      break;
    }

    i = skipWhitespace(source, keySpan.end);

    if (source[i] !== ":") break;

    i = skipWhitespace(source, i + 1);

    if (i >= source.length) break;

    if (key === "rootId" && source[i] === '"') {
      const valueSpan = scanJsonString(source, i);

      if (valueSpan === undefined) break;

      try {
        rootId = JSON.parse(source.slice(i, valueSpan.end)) as string;
      } catch {
        break;
      }

      i = skipWhitespace(source, valueSpan.end);
      continue;
    }

    if (key === "data" && source[i] === "{") {
      const end = scanBalancedBlock(source, i, "{", "}");

      if (end === undefined) break;

      try {
        const parsedData: unknown = JSON.parse(source.slice(i, end));

        if (isPlainRecord(parsedData)) {
          data = parsedData as JsonObject;
        }
      } catch {
        break;
      }

      i = skipWhitespace(source, end);
      continue;
    }

    if (key === "nodes" && source[i] === "[") {
      const extracted = scanPartialObjectArray(source, i);
      nodes.push(...extracted.items);

      if (extracted.end === undefined) break;

      i = skipWhitespace(source, extracted.end);
      continue;
    }

    const next = skipJsonValue(source, i);

    if (next === undefined) break;

    i = skipWhitespace(source, next);
  }

  if (rootId === undefined && nodes.length === 0) {
    return undefined;
  }

  return { rootId, data, nodes, complete: false };
}

function scanPartialObjectArray(
  source: string,
  start: number,
): { items: Record<string, unknown>[]; end: number | undefined } {
  const items: Record<string, unknown>[] = [];
  let i = skipWhitespace(source, start + 1);

  while (i < source.length) {
    const ch = source[i];

    if (ch === "]") {
      return { items, end: i + 1 };
    }

    if (ch === ",") {
      i = skipWhitespace(source, i + 1);
      continue;
    }

    if (ch !== "{") {
      return { items, end: undefined };
    }

    const end = scanBalancedBlock(source, i, "{", "}");

    if (end === undefined) {
      return { items, end: undefined };
    }

    try {
      const parsed: unknown = JSON.parse(source.slice(i, end));

      if (isPlainRecord(parsed)) {
        items.push(parsed);
      }
    } catch {
      return { items, end: undefined };
    }

    i = skipWhitespace(source, end);
  }

  return { items, end: undefined };
}

function scanJsonString(source: string, start: number): { end: number } | undefined {
  let i = start + 1;

  while (i < source.length) {
    const ch = source[i];

    if (ch === "\\") {
      i += 2;
      continue;
    }

    if (ch === '"') {
      return { end: i + 1 };
    }

    i += 1;
  }

  return undefined;
}

function scanBalancedBlock(
  source: string,
  start: number,
  openChar: "{" | "[",
  closeChar: "}" | "]",
): number | undefined {
  let depth = 0;
  let i = start;

  while (i < source.length) {
    const ch = source[i];

    if (ch === '"') {
      const str = scanJsonString(source, i);

      if (str === undefined) return undefined;

      i = str.end;
      continue;
    }

    if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;

      if (depth === 0) return i + 1;
    }

    i += 1;
  }

  return undefined;
}

function skipJsonValue(source: string, start: number): number | undefined {
  const ch = source[start];

  if (ch === '"') return scanJsonString(source, start)?.end;

  if (ch === "{") return scanBalancedBlock(source, start, "{", "}");

  if (ch === "[") return scanBalancedBlock(source, start, "[", "]");

  let i = start;

  while (i < source.length) {
    const c = source[i];

    if (
      c === "," ||
      c === "}" ||
      c === "]" ||
      c === " " ||
      c === "\n" ||
      c === "\r" ||
      c === "\t"
    ) {
      return i > start ? i : undefined;
    }

    i += 1;
  }

  return undefined;
}

function skipWhitespace(source: string, start: number): number {
  let i = start;

  while (i < source.length) {
    const ch = source[i];

    if (ch !== " " && ch !== "\n" && ch !== "\r" && ch !== "\t") {
      return i;
    }

    i += 1;
  }

  return i;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
