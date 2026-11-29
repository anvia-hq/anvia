import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import type { AlphaVantageClient } from "./client";
import {
  defineAlphaVantageTool,
  limitLists,
  limitSeries,
  maxItemsParam,
  maxPointsParam,
} from "./shared";

export function indexTools(client: AlphaVantageClient): AnyTool[] {
  return [
    defineAlphaVantageTool(client, {
      name: "index_data",
      function: "INDEX_DATA",
      description:
        "INDEX_DATA: decades of daily, weekly, or monthly open, high, low, close (OHLC) data for 200+ major indices (for example DJI, SPX, COMP, NDX, VIX, RUT, DJS). Use index_catalog to list supported symbols. Premium endpoint.",
      inputSchema: z.object({
        symbol: z
          .string()
          .min(1)
          .describe(
            "The index symbol of your choice. For example: symbol=DJI (Dow Jones Industrial Average), SPX, COMP, NDX, VIX, RUT, DJS.",
          ),
        interval: z
          .enum(["daily", "weekly", "monthly"])
          .describe("Time interval between two consecutive data points in the time series."),
        maxPoints: maxPointsParam,
      }),
      params: (a) => ({ symbol: a.symbol, interval: a.interval }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "index_catalog",
      function: "INDEX_CATALOG",
      description:
        "INDEX_CATALOG: the catalog of all supported index symbols and their names, for use with index_data.",
      inputSchema: z.object({
        maxItems: maxItemsParam,
      }),
      params: () => ({}),
      shape: (body, a) => limitCatalog(body, a.maxItems),
    }),
  ];
}

/** The catalog is a `{ SYMBOL: name }` map (or a list), so trim its entries instead of a nested list. */
function limitCatalog(body: unknown, max: number | undefined): unknown {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return limitLists(body, max);
  }

  const entries = Object.entries(body);
  const limit = max ?? entries.length;

  if (entries.length <= limit) return body;

  return {
    catalog: Object.fromEntries(entries.slice(0, limit)),
    trimmed: { catalog: { returned: limit, available: entries.length } },
  };
}
