import type { VectorFilter } from "@anvia/core/vector-store";

const dangerousFilterKeys = new Set(["__proto__", "constructor", "prototype"]);

function sanitizeFilterKey(key: string): string {
  if (dangerousFilterKeys.has(key)) {
    throw new Error(`Invalid metadata filter key: "${key}". Filter key "${key}" is reserved.`);
  }
  return key;
}

export function filterToQdrantFilter(filter: VectorFilter | undefined): unknown {
  if (filter === undefined) {
    return undefined;
  }

  switch (filter.type) {
    case "eq":
      return { must: [{ key: sanitizeFilterKey(filter.key), match: { value: filter.value } }] };
    case "ne":
      return { must_not: [{ key: sanitizeFilterKey(filter.key), match: { value: filter.value } }] };
    case "gt":
      return { must: [{ key: sanitizeFilterKey(filter.key), range: { gt: filter.value } }] };
    case "gte":
      return { must: [{ key: sanitizeFilterKey(filter.key), range: { gte: filter.value } }] };
    case "lt":
      return { must: [{ key: sanitizeFilterKey(filter.key), range: { lt: filter.value } }] };
    case "lte":
      return { must: [{ key: sanitizeFilterKey(filter.key), range: { lte: filter.value } }] };
    case "in":
      if (filter.values.length === 0) {
        throw new Error(`Qdrant "in" filter for ${filter.key} requires at least one value`);
      }

      if (
        !filter.values.every((value) => typeof value === "string") &&
        !filter.values.every((value) => typeof value === "number" && Number.isInteger(value))
      ) {
        throw new Error(
          `Qdrant "in" filters only support all-string or all-integer values (field ${filter.key})`,
        );
      }

      return { must: [{ key: sanitizeFilterKey(filter.key), match: { any: filter.values } }] };
    case "and":
      return { must: filter.filters.map(filterToQdrantFilter) };
    case "or":
      return { should: filter.filters.map(filterToQdrantFilter) };
  }
}
