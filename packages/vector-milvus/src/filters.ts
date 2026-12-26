import type { VectorFilter } from "@anvia/core/vector-store";

const milvusIdentifierPattern = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

const milvusExpressionKeywords = new Set([
  "and",
  "or",
  "not",
  "exists",
  "in",
  "like",
  "is",
  "null",
  "true",
  "false",
  "json_contains",
  "json_contains_all",
  "json_contains_any",
  "array_contains",
  "array_contains_all",
  "array_contains_any",
  "array_length",
  "text_match",
  "phrase_match",
  "random_sample",
]);

const milvusComparisonOperators = {
  eq: "==",
  ne: "!=",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
} as const;

export function filterToMilvusExpr(filter: VectorFilter | undefined): string | undefined {
  if (filter === undefined) {
    return undefined;
  }

  switch (filter.type) {
    case "eq":
    case "ne":
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const key = sanitizeFilterKey(filter.key);
      const val = milvusLiteral(filter.value);
      return `${key} ${milvusComparisonOperators[filter.type]} ${val}`;
    }
    case "in": {
      const key = sanitizeFilterKey(filter.key);

      if (filter.values.length === 0) {
        throw new Error(`Milvus "in" filter for ${key} requires at least one value`);
      }

      if (filter.values.includes(null)) {
        throw new Error(`Milvus does not support null values in "in" filters (field ${key})`);
      }

      return `${key} in [${filter.values.map(milvusLiteral).join(", ")}]`;
    }
    case "and": {
      const parts = filter.filters
        .map(filterToMilvusExpr)
        .filter((part): part is string => part !== undefined);

      if (parts.length === 0) {
        throw new Error('Milvus "and" filter requires at least one child');
      }

      return parts.map((p) => `(${p})`).join(" && ");
    }
    case "or": {
      const parts = filter.filters
        .map(filterToMilvusExpr)
        .filter((part): part is string => part !== undefined);

      if (parts.length === 0) {
        throw new Error('Milvus "or" filter requires at least one child');
      }

      return parts.map((p) => `(${p})`).join(" || ");
    }
  }
}

function sanitizeFilterKey(key: string): string {
  if (!milvusIdentifierPattern.test(key)) {
    throw new Error(
      `Invalid metadata filter key: "${key}". Filter keys must start with a letter or underscore,` +
        ` and contain only alphanumeric characters, underscores, and dots for nested fields.`,
    );
  }

  for (const segment of key.split(".")) {
    if (milvusExpressionKeywords.has(segment.toLowerCase())) {
      throw new Error(
        `Invalid metadata filter key: "${key}". The segment "${segment}" is a reserved Milvus ` +
          `expression keyword.`,
      );
    }
  }
  return key;
}

function milvusLiteral(value: string | number | boolean | null): string {
  if (value === null) {
    return "null";
  }

  if (typeof value === "string") {
    return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }

  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new Error(
      `Invalid metadata filter value: ${value}. Numeric filter values must be finite.`,
    );
  }

  return String(value);
}
