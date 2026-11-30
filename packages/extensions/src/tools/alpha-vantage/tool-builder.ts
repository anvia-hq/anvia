import { type AnyTool, createTool } from "@anvia/core/tool";
import { z } from "zod";
import type { AlphaVantageClient, AlphaVantageParams } from "./client";

/** Default number of data points kept from a time series. */
export const DEFAULT_MAX_POINTS = 100;
/** Largest `maxPoints` a model may ask for. */
export const MAX_POINTS_LIMIT = 1000;

const MAX_POINTS_SCHEMA = z
  .number()
  .int()
  .min(1)
  .max(MAX_POINTS_LIMIT)
  .optional()
  .describe(
    `Most recent data points to return (default ${DEFAULT_MAX_POINTS}, max ${MAX_POINTS_LIMIT}). Older points are dropped to keep the response small.`,
  );

const DATE_KEY = /^\d{4}-\d{2}-\d{2}/;

type Json = Record<string, unknown>;

export type AlphaVantageToolSpec<Shape extends z.ZodRawShape> = {
  /** The Alpha Vantage `function` query value, e.g. `FX_DAILY`. The tool name is its lowercase form. */
  function: string;
  description: string;
  /** Parameters from the Alpha Vantage docs, minus `function`, `apikey` and `datatype`. */
  shape: Shape;
  /** Adds a `maxPoints` parameter and trims the time series in the response. */
  series: boolean;
};

/**
 * Builds the read-only tool for one Alpha Vantage `function`. The tool always requests JSON, so the
 * docs' `datatype=csv` option is not exposed; the client owns the key, timeouts and size caps.
 */
export function alphaVantageTool<Shape extends z.ZodRawShape>(
  client: AlphaVantageClient,
  spec: AlphaVantageToolSpec<Shape>,
): AnyTool {
  const inputSchema = z.object(
    spec.series ? { ...spec.shape, maxPoints: MAX_POINTS_SCHEMA } : spec.shape,
  );

  return createTool({
    name: spec.function.toLowerCase(),
    description: spec.description,
    inputSchema,
    handler: async (args, context) => {
      const { maxPoints, ...rest } = args as Json & { maxPoints?: number | undefined };
      const params: AlphaVantageParams = { function: spec.function };

      for (const [key, value] of Object.entries(rest)) {
        if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
          params[key] = value;
        }
      }

      const data = await client.request(params, { abortSignal: context.abortSignal });
      return spec.series ? trimSeries(data, maxPoints ?? DEFAULT_MAX_POINTS) : data;
    },
  });
}

/**
 * Keeps the newest `maxPoints` entries of every time series in an Alpha Vantage payload: either a
 * date-keyed object (`"Time Series FX (Daily)"`, `"Technical Analysis: SMA"`) or a `data` array of
 * `{ date, value }` rows. When anything is dropped, a `truncation` field reports the counts.
 */
export function trimSeries(payload: unknown, maxPoints: number): unknown {
  if (!isRecord(payload)) return payload;

  const out: Json = {};
  let total = 0;
  let returned = 0;

  for (const [key, value] of Object.entries(payload)) {
    const series = trimEntry(key, value, maxPoints);

    if (series === undefined) {
      out[key] = value;
      continue;
    }

    out[key] = series.value;
    total += series.total;
    returned += series.returned;
  }

  if (returned < total)
    out.truncation = { totalPoints: total, returnedPoints: returned, maxPoints };

  return out;
}

type TrimmedEntry = { value: unknown; total: number; returned: number };

function trimEntry(key: string, value: unknown, maxPoints: number): TrimmedEntry | undefined {
  if (key === "data" && Array.isArray(value)) {
    const dated = value.every((row) => isRecord(row) && typeof row.date === "string");
    const rows = dated
      ? [...value].sort((a, b) => compareDesc(String(a.date), String(b.date)))
      : value;
    const kept = rows.slice(0, maxPoints);
    return { value: kept, total: value.length, returned: kept.length };
  }

  if (isRecord(value)) {
    const dates = Object.keys(value);

    if (dates.length > 0 && dates.every((date) => DATE_KEY.test(date))) {
      const kept = dates.sort(compareDesc).slice(0, maxPoints);
      return {
        value: Object.fromEntries(kept.map((date) => [date, value[date]])),
        total: dates.length,
        returned: kept.length,
      };
    }
  }

  return undefined;
}

function compareDesc(a: string, b: string): number {
  if (a === b) return 0;

  return a < b ? 1 : -1;
}

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
