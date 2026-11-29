import { truncateText } from "../../internal/truncate";

export type ResponseLimits = {
  /** Default number of array items kept per list in a response. */
  maxPoints: number;
  /** Hard cap for the `maxPoints` a single call may request. */
  maxPointsLimit: number;
  /** Maximum serialized characters returned for one response. */
  maxChars: number;
};

export type TruncatedList = {
  /** Where the list sits in the response (`values`, `data.holders`, ...). */
  path: string;
  /** Items the API returned. */
  total: number;
  /** Items kept. */
  returned: number;
};

const MAX_DEPTH = 5;
const MAX_SHRINK_ROUNDS = 64;

/**
 * Bounds a parsed Twelve Data response: lists longer than `maxPoints` are cut after the first
 * `maxPoints` items in the API's own order (newest first unless `order=asc`), then the largest
 * lists are halved until the result, including the `truncated` report, fits `maxChars`. Whatever
 * was cut is reported under `truncated`. A response that is still too long without any list to
 * shrink is returned as truncated text.
 */
export function boundResponse(
  value: unknown,
  options: { maxPoints: number; maxChars: number },
): unknown {
  const lists: { path: string; items: unknown[] }[] = [];
  const totals = new Map<unknown[], number>();

  const visit = (node: unknown, path: string, depth: number): void => {
    if (depth > MAX_DEPTH || typeof node !== "object" || node === null) return;

    if (Array.isArray(node)) {
      totals.set(node, node.length);

      if (node.length > options.maxPoints) node.length = options.maxPoints;

      lists.push({ path, items: node });

      for (const item of node) visit(item, `${path}[]`, depth + 1);

      return;
    }

    for (const [key, child] of Object.entries(node)) {
      visit(child, path === "" ? key : `${path}.${key}`, depth + 1);
    }
  };

  visit(value, "", 0);

  const build = (): unknown => {
    const byPath = new Map<string, TruncatedList>();

    for (const list of lists) {
      const total = totals.get(list.items) ?? list.items.length;
      const path = list.path === "" ? "(root)" : list.path;
      const entry = byPath.get(path) ?? { path, total: 0, returned: 0 };
      entry.total += total;
      entry.returned += list.items.length;
      byPath.set(path, entry);
    }

    const truncated = [...byPath.values()].filter((entry) => entry.returned < entry.total);

    if (truncated.length === 0) return value;

    return Array.isArray(value) ? { items: value, truncated } : { ...(value as object), truncated };
  };
  let result = build();

  for (
    let round = 0;
    round < MAX_SHRINK_ROUNDS && (JSON.stringify(result)?.length ?? 0) > options.maxChars;
    round++
  ) {
    const largest = lists.reduce<{ path: string; items: unknown[] } | undefined>(
      (best, list) => (best === undefined || list.items.length > best.items.length ? list : best),
      undefined,
    );

    if (largest === undefined || largest.items.length <= 1) break;

    largest.items.length = Math.ceil(largest.items.length / 2);
    result = build();
  }

  const text = JSON.stringify(result) ?? "";

  if (text.length <= options.maxChars) return result;

  return { truncated: true, text: truncateText(text, options.maxChars).text };
}
