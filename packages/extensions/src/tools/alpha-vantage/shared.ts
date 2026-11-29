import { type AnyTool, createTool } from "@anvia/core/tool";
import { z } from "zod";
import type { AlphaVantageClient, AlphaVantageParams } from "./client";

export const DEFAULT_MAX_POINTS = 100;
export const DEFAULT_MAX_ITEMS = 100;

type ToolSpec<Schema extends z.ZodObject> = {
  /** Lowercase Alpha Vantage `function` name, used as the tool name. */
  name: string;
  /** Alpha Vantage `function` query value, for example `TIME_SERIES_DAILY`. */
  function: string;
  description: string;
  inputSchema: Schema;
  /** Maps validated tool arguments to query parameters (exact names from the Alpha Vantage docs). */
  params(args: z.output<Schema>): AlphaVantageParams;
  /** Trims the parsed response before the client's final size bound. */
  shape?: ((body: unknown, args: z.output<Schema>) => unknown) | undefined;
};

/** Builds one read-only tool that calls a single Alpha Vantage `function`. */
export function defineAlphaVantageTool<Schema extends z.ZodObject>(
  client: AlphaVantageClient,
  spec: ToolSpec<Schema>,
): AnyTool {
  return createTool({
    name: spec.name,
    description: spec.description,
    inputSchema: spec.inputSchema,
    handler: (args, context) => {
      const { shape } = spec;
      const params: AlphaVantageParams = {
        function: spec.function,
        ...spec.params(args),
      };

      return client.request(params, {
        abortSignal: context.abortSignal,
        transform: shape === undefined ? undefined : (body) => shape(body, args),
      });
    },
  });
}

/** A comma-separated list, accepted as either the docs' string or an array of strings. */
export const listParam = (description: string) =>
  z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]).describe(description);

export function joinList(value: string | readonly string[]): string {
  return typeof value === "string" ? value : value.join(",");
}

export const symbolParam = (
  description = "The symbol of the ticker of your choice. For example: symbol=IBM.",
) => z.string().min(1).describe(description);

export const outputsizeParam = (description: string) =>
  z.enum(["compact", "full"]).optional().describe(description);

export const entitlementParam = (description: string) =>
  z.enum(["realtime", "delayed"]).optional().describe(description);

export const dateParam = (description: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.")
    .describe(description);

export const maxPointsParam = z
  .number()
  .int()
  .min(1)
  .max(5000)
  .optional()
  .describe(
    `Maximum number of newest data points to return (default ${DEFAULT_MAX_POINTS}, even with outputsize=full: raise it to read more history). Not an Alpha Vantage parameter: the response is trimmed locally and a "trimmed" field reports what was dropped.`,
  );

export const maxItemsParam = z
  .number()
  .int()
  .min(1)
  .max(5000)
  .optional()
  .describe(
    `Maximum number of entries kept in each list of the response (default ${DEFAULT_MAX_ITEMS}). Not an Alpha Vantage parameter: the response is trimmed locally.`,
  );

export const maxRowsParam = z
  .number()
  .int()
  .min(1)
  .max(5000)
  .optional()
  .describe(
    `Maximum number of CSV rows to return (default ${DEFAULT_MAX_ITEMS}). Not an Alpha Vantage parameter: the response is trimmed locally.`,
  );

type Trimmed = Record<string, { returned: number; available: number }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Keeps the first `max` entries of every top-level list (Alpha Vantage lists newest first) and
 * reports what was cut in `trimmed`. CSV tables (`{ columns, rows }`) keep every column and trim only the rows.
 */
export function limitLists(body: unknown, max: number | undefined): unknown {
  const limit = max ?? DEFAULT_MAX_ITEMS;

  if (Array.isArray(body)) {
    return body.length > limit
      ? {
          data: body.slice(0, limit),
          trimmed: { data: { returned: limit, available: body.length } },
        }
      : body;
  }

  if (!isRecord(body)) return body;

  const out: Record<string, unknown> = { ...body };
  const trimmed: Trimmed = {};

  for (const [key, value] of Object.entries(body)) {
    if (key === "columns" && Array.isArray(body.rows)) continue;

    if (Array.isArray(value) && value.length > limit) {
      out[key] = value.slice(0, limit);
      trimmed[key] = { returned: limit, available: value.length };
    }
  }

  if (Object.keys(trimmed).length > 0) out.trimmed = trimmed;

  return out;
}

/**
 * Keeps the newest `max` points of the date-keyed `Time Series (...)` object. Responses that
 * carry their points in a `data` array (index data) are trimmed the same way.
 */
export function limitSeries(body: unknown, max: number | undefined): unknown {
  const limit = max ?? DEFAULT_MAX_POINTS;

  if (!isRecord(body)) return body;

  const seriesKey = Object.keys(body).find(
    (key) => /time series/i.test(key) && isRecord(body[key]),
  );

  if (seriesKey === undefined) return limitLists(body, limit);

  const series = body[seriesKey] as Record<string, unknown>;
  const keys = Object.keys(series);

  if (keys.length <= limit) return body;

  return {
    ...body,
    [seriesKey]: Object.fromEntries(keys.slice(0, limit).map((key) => [key, series[key]])),
    trimmed: { [seriesKey]: { returned: limit, available: keys.length } },
  };
}
