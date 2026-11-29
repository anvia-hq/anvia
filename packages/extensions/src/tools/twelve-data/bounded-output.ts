import { truncateText } from "../../internal/truncate";

export const DEFAULT_MAX_POINTS = 100;
export const MAX_POINTS_LIMIT = 1_000;
export const MAX_OUTPUT_CHARS = 40_000;
const MAX_REPORTED_ARRAYS = 20;

export type BoundedOutputOptions = {
  /** Longest array kept anywhere in the payload (for example the `values` of a time series). */
  maxPoints: number;
  /** Longest serialized payload, in characters. */
  maxChars: number;
};

type Trimmed = { path: string; kept: number; total: number };

export function boundOutput(payload: unknown, options: BoundedOutputOptions): unknown {
  const trimmed: Trimmed[] = [];
  const limited = limitArrays(payload, options.maxPoints, "", trimmed);
  const text = JSON.stringify(limited) ?? "null";

  if (text.length > options.maxChars) {
    const preview = truncateText(text, options.maxChars);
    return {
      truncated: true,
      note: `The response was ${text.length} characters; only the first ${options.maxChars} are shown. Request fewer symbols or points (outputsize, maxPoints, start_date/end_date).`,
      preview: preview.text,
    };
  }

  if (trimmed.length === 0) return limited;

  const truncation = {
    note: "Arrays were shortened to maxPoints; the newest rows come first unless order=asc. Raise maxPoints or narrow start_date/end_date for more.",
    arrays: trimmed,
  };

  return isRecord(limited) ? { ...limited, truncation } : { data: limited, truncation };
}

export function limitArrays(
  value: unknown,
  maxPoints: number,
  path: string,
  out: Trimmed[],
): unknown {
  if (Array.isArray(value)) {
    const kept = value.length > maxPoints ? value.slice(0, maxPoints) : value;

    if (kept.length < value.length && out.length < MAX_REPORTED_ARRAYS) {
      out.push({ path: path === "" ? "$" : path, kept: kept.length, total: value.length });
    }

    return kept.map((item, index) => limitArrays(item, maxPoints, `${path}[${index}]`, out));
  }

  if (isRecord(value)) {
    const result: Record<string, unknown> = {};

    for (const [key, entry] of Object.entries(value)) {
      result[key] = limitArrays(entry, maxPoints, path === "" ? key : `${path}.${key}`, out);
    }

    return result;
  }

  return value;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
