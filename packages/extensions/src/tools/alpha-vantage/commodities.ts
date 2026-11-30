import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import type { AlphaVantageClient } from "./client";
import { alphaVantageTool } from "./tool-builder";

const METAL_SYMBOL = z.string().min(1).describe("GOLD or XAU for gold; SILVER or XAG for silver.");

const DAILY_INTERVAL = z
  .enum(["daily", "weekly", "monthly"])
  .optional()
  .describe("Horizon of the series (default monthly).");

const MONTHLY_INTERVAL = z
  .enum(["monthly", "quarterly", "annual"])
  .optional()
  .describe("Horizon of the series (default monthly).");

type CommodityRow = {
  function: string;
  title: string;
  horizons: "daily" | "monthly";
};

const COMMODITIES: readonly CommodityRow[] = [
  {
    function: "WTI",
    title: "West Texas Intermediate (WTI) crude oil prices",
    horizons: "daily",
  },
  { function: "BRENT", title: "Brent (Europe) crude oil prices", horizons: "daily" },
  { function: "NATURAL_GAS", title: "Henry Hub natural gas spot prices", horizons: "daily" },
  { function: "COPPER", title: "global price of copper", horizons: "monthly" },
  { function: "ALUMINUM", title: "global price of aluminum", horizons: "monthly" },
  { function: "WHEAT", title: "global price of wheat", horizons: "monthly" },
  { function: "CORN", title: "global price of corn", horizons: "monthly" },
  { function: "COTTON", title: "global price of cotton", horizons: "monthly" },
  { function: "SUGAR", title: "global price of sugar", horizons: "monthly" },
  { function: "COFFEE", title: "global price of coffee", horizons: "monthly" },
  {
    function: "ALL_COMMODITIES",
    title: "global price index of all commodities",
    horizons: "monthly",
  },
];

/** Commodity and precious-metal tools, one per Alpha Vantage `function`. */
export function commodityTools(client: AlphaVantageClient): AnyTool[] {
  return [
    alphaVantageTool(client, {
      function: "GOLD_SILVER_SPOT",
      description: "Alpha Vantage GOLD_SILVER_SPOT: live spot price of gold or silver.",
      shape: { symbol: METAL_SYMBOL },
      series: false,
    }),
    alphaVantageTool(client, {
      function: "GOLD_SILVER_HISTORY",
      description:
        "Alpha Vantage GOLD_SILVER_HISTORY: historical gold or silver prices in daily, weekly, or monthly horizons.",
      shape: {
        symbol: METAL_SYMBOL,
        interval: z.enum(["daily", "weekly", "monthly"]).describe("Horizon of the series."),
      },
      series: true,
    }),
    ...COMMODITIES.map((row) =>
      alphaVantageTool(client, {
        function: row.function,
        description: `Alpha Vantage ${row.function}: ${row.title} in ${
          row.horizons === "daily" ? "daily, weekly, and monthly" : "monthly, quarterly, and annual"
        } horizons.`,
        shape: { interval: row.horizons === "daily" ? DAILY_INTERVAL : MONTHLY_INTERVAL },
        series: true,
      }),
    ),
  ];
}
