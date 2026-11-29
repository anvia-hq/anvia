const MAX_STRING_CHARS = 2_000;
const MAX_ITERATIONS = 200;

type Container = unknown[] | Record<string, unknown>;

function isContainer(value: unknown): value is Container {
  return typeof value === "object" && value !== null;
}

function childCount(container: Container): number {
  return Array.isArray(container) ? container.length : Object.keys(container).length;
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}/;

/**
 * Only lists and collections of records may lose entries: arrays, objects whose values are all
 * containers, and date-keyed series. A flat record (one report, one quote) keeps all its fields.
 */
function isHalvable(container: Container): boolean {
  if (Array.isArray(container)) return true;

  const keys = Object.keys(container);

  return keys.every((key) => DATE_KEY.test(key)) || Object.values(container).every(isContainer);
}

function findLargest(value: unknown): Container | undefined {
  if (!isContainer(value)) return undefined;

  let largest: Container | undefined = isHalvable(value) ? value : undefined;
  const children: unknown[] = Array.isArray(value) ? value : Object.values(value);

  for (const child of children) {
    const candidate = findLargest(child);

    if (
      candidate !== undefined &&
      (largest === undefined || childCount(candidate) > childCount(largest))
    ) {
      largest = candidate;
    }
  }

  return largest;
}

function halve(container: Container): void {
  if (Array.isArray(container)) {
    container.length = Math.max(1, Math.floor(container.length / 2));
    return;
  }

  const keys = Object.keys(container);
  for (const key of keys.slice(Math.max(1, Math.floor(keys.length / 2)))) {
    delete container[key];
  }
}

function shortenStrings(value: unknown): unknown {
  if (typeof value === "string") {
    return value.length > MAX_STRING_CHARS
      ? `${value.slice(0, MAX_STRING_CHARS)}…[truncated]`
      : value;
  }

  if (Array.isArray(value)) return value.map(shortenStrings);

  if (isContainer(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, shortenStrings(item)]),
    );
  }

  return value;
}

/**
 * Shrinks a parsed JSON value until its serialized form fits `maxChars`: long strings are cut,
 * then the largest list or object is halved (keeping its leading entries, which Alpha Vantage
 * orders newest-first) until it fits. The result carries `truncated: true` when anything was cut.
 */
export function boundJson(value: unknown, maxChars: number): unknown {
  if (JSON.stringify(value).length <= maxChars) return value;

  let working = shortenStrings(value);
  let size = JSON.stringify(working).length;

  for (let i = 0; i < MAX_ITERATIONS && size + 20 > maxChars; i++) {
    const target = findLargest(working);

    if (target === undefined || childCount(target) <= 1) break;

    halve(target);
    size = JSON.stringify(working).length;
  }

  if (size + 20 > maxChars) {
    return { truncated: true, preview: JSON.stringify(working).slice(0, maxChars) };
  }

  if (Array.isArray(working)) return { truncated: true, data: working };

  if (isContainer(working)) (working as Record<string, unknown>).truncated = true;

  return working;
}
