import type { VectorFilter } from "@anvia/core/vector-store";

const reservedFilterKeys = new Set(["__proto__", "constructor", "prototype"]);

export function filterToQdrantFilter(filter: VectorFilter | undefined): unknown {
  if (filter === undefined) {
    return undefined;
  }

  if ("key" in filter && reservedFilterKeys.has(filter.key)) {
    throw new Error(`Metadata filter key ${filter.key} is reserved`);
  }

  switch (filter.type) {
    case "eq":
      return { must: [{ key: filter.key, match: { value: filter.value } }] };
    case "ne":
      return { must_not: [{ key: filter.key, match: { value: filter.value } }] };
    case "gt":
      return { must: [{ key: filter.key, range: { gt: filter.value } }] };
    case "gte":
      return { must: [{ key: filter.key, range: { gte: filter.value } }] };
    case "lt":
      return { must: [{ key: filter.key, range: { lt: filter.value } }] };
    case "lte":
      return { must: [{ key: filter.key, range: { lte: filter.value } }] };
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

      return { must: [{ key: filter.key, match: { any: filter.values } }] };
    case "and":
      return { must: filter.filters.map(filterToQdrantFilter) };
    case "or":
      return { should: filter.filters.map(filterToQdrantFilter) };
  }
}
