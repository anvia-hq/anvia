import type { VectorFilter } from "@anvia/core/vector-store";

const dangerousFilterKeys = new Set(["__proto__", "constructor", "prototype"]);

function sanitizeFilterKey(key: string): string {
  if (dangerousFilterKeys.has(key)) {
    throw new Error(`Invalid metadata filter key: "${key}". Filter key "${key}" is reserved.`);
  }
  return key;
}

export function filterToPineconeFilter(filter: VectorFilter | undefined): unknown {
  if (filter === undefined) {
    return undefined;
  }

  switch (filter.type) {
    case "eq":
      return { [sanitizeFilterKey(filter.key)]: { $eq: filter.value } };
    case "ne":
      return { [sanitizeFilterKey(filter.key)]: { $ne: filter.value } };
    case "gt":
      return { [sanitizeFilterKey(filter.key)]: { $gt: filter.value } };
    case "gte":
      return { [sanitizeFilterKey(filter.key)]: { $gte: filter.value } };
    case "lt":
      return { [sanitizeFilterKey(filter.key)]: { $lt: filter.value } };
    case "lte":
      return { [sanitizeFilterKey(filter.key)]: { $lte: filter.value } };
    case "in":
      if (filter.values.length === 0) {
        throw new Error(`Pinecone "in" filter for ${filter.key} requires at least one value`);
      }

      return { [sanitizeFilterKey(filter.key)]: { $in: filter.values } };
    case "and":
      return { $and: filter.filters.map(filterToPineconeFilter) };
    case "or":
      return { $or: filter.filters.map(filterToPineconeFilter) };
  }
}

