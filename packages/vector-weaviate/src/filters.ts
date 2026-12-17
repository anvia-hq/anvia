import type { VectorFilter } from "@anvia/core/vector-store";

const dangerousFilterKeys = new Set(["__proto__", "constructor", "prototype"]);

function sanitizeFilterKey(key: string): string {
  if (dangerousFilterKeys.has(key)) {
    throw new Error(`Invalid metadata filter key: "${key}". Filter key "${key}" is reserved.`);
  }
  return key;
}

export function filterToWeaviateWhere(filter: VectorFilter | undefined): unknown {
  if (filter === undefined) {
    return undefined;
  }

  switch (filter.type) {
    case "eq":
    case "ne":
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      return {
        operator: comparisonOperators[filter.type],
        target: { property: sanitizeFilterKey(filter.key) },
        value: filter.value,
      };
    case "in":
      if (filter.values.length === 0) {
        throw new Error(`Weaviate "in" filter for ${filter.key} requires at least one value`);
      }

      if (filter.values.includes(null)) {
        throw new Error(
          `Weaviate does not support null values in "in" filters (property ${filter.key})`,
        );
      }

      return {
        operator: comparisonOperators[filter.type],
        target: { path: [sanitizeFilterKey(filter.key)] },
        value: { any: filter.values },
      };
    case "and":
      return { operator: "And", operands: filter.filters.map(filterToWeaviateWhere) };
    case "or":
      return { operator: "Or", operands: filter.filters.map(filterToWeaviateWhere) };
  }
}
  switch (filter.type) {
    case "eq":
    case "ne":
    case "gt":
    case "gte":
    case "lt":
    case "lte":
