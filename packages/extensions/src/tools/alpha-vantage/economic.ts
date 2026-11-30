import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import type { AlphaVantageClient, AlphaVantageParams } from "./client";
import {
  defineAlphaVantageTool,
  limitSeries,
  maxPointsParam,
} from "./shared";

type EconomicRow = {
  function: string;
  description: string;
  shape?: z.ZodRawShape;
};

const ECONOMIC_INDICATORS: readonly EconomicRow[] = [
  {
    function: "REAL_GDP",
    description: "annual and quarterly Real GDP of the United States",
    shape: {
      interval: z
        .enum(["annual", "quarterly"])
        .optional()
        .describe("Horizon of the series (default annual)."),
    },
  },
  {
    function: "REAL_GDP_PER_CAPITA",
    description: "quarterly Real GDP per Capita of the United States",
  },
  {
    function: "TREASURY_YIELD",
    description: "daily, weekly, and monthly US treasury yield of a given maturity",
    shape: {
      interval: z
        .enum(["daily", "weekly", "monthly"])
        .optional()
        .describe("Horizon of the series (default monthly)."),
      maturity: z
        .enum(["3month", "2year", "5year", "7year", "10year", "30year"])
        .optional()
        .describe("Maturity timeline (default 10year)."),
    },
  },
  {
    function: "FEDERAL_FUNDS_RATE",
    description:
      "daily, weekly, and monthly federal funds rate (interest rate) of the United States",
    shape: {
      interval: z
        .enum(["daily", "weekly", "monthly"])
        .optional()
        .describe("Horizon of the series (default monthly)."),
    },
  },
  {
    function: "CPI",
    description:
      "monthly and semiannual consumer price index (CPI) of the United States, a barometer of inflation",
    shape: {
      interval: z
        .enum(["monthly", "semiannual"])
        .optional()
        .describe("Horizon of the series (default monthly)."),
    },
  },
  {
    function: "INFLATION",
    description: "annual inflation rates (consumer prices) of the United States",
  },
  {
    function: "RETAIL_SALES",
    description: "monthly Advance Retail Sales: Retail Trade data of the United States",
  },
  {
    function: "DURABLES",
    description: "monthly manufacturers' new orders of durable goods in the United States",
  },
  {
    function: "UNEMPLOYMENT",
    description: "monthly unemployment rate of the United States (percent of the labor force)",
  },
  {
    function: "NONFARM_PAYROLL",
    description: "monthly US All Employees: Total Nonfarm (nonfarm payroll) data",
  },
];

/** US economic indicator tools, one per Alpha Vantage `function`. */
export function economicTools(client: AlphaVantageClient): AnyTool[] {
  return ECONOMIC_INDICATORS.map((row) =>
    defineAlphaVantageTool(client, {
      name: row.function.toLowerCase(),
      function: row.function,
      description: `Alpha Vantage ${row.function}: ${row.description}.`,
      inputSchema: z.object({ ...(row.shape ?? {}), maxPoints: maxPointsParam }),
      params: (a) => {
        const { maxPoints: _dropped, ...params } = a as Record<string, unknown>;
        return params as AlphaVantageParams;
      },
      shape: (body, a) => limitSeries(body, a.maxPoints as number | undefined),
    }),
  );
}
