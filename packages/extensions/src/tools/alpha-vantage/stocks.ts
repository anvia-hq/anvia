import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import type { AlphaVantageClient } from "./client";
import {
  defineAlphaVantageTool,
  entitlementParam,
  joinList,
  limitLists,
  limitSeries,
  listParam,
  maxItemsParam,
  maxPointsParam,
  outputsizeParam,
  symbolParam,
} from "./shared";

const equitySymbol = symbolParam("The name of the equity of your choice. For example: symbol=IBM");

const DAILY_OUTPUTSIZE =
  'By default, outputsize=compact. "compact" returns only the latest 100 data points; "full" returns the full-length time series of 25+ years of historical data (premium keys). "compact" is recommended to reduce the data size of each call. With full, also raise maxPoints, which defaults to 100.';

const dailyInput = z.object({
  symbol: equitySymbol,
  outputsize: outputsizeParam(DAILY_OUTPUTSIZE),
  maxPoints: maxPointsParam,
});

const dailyAdjustedInput = dailyInput.extend({
  entitlement: entitlementParam(
    "Freshness of the data. Unset returns historical data; realtime returns realtime data during the US trading day; delayed returns 15-minute delayed data.",
  ),
});

const periodInput = z.object({ symbol: equitySymbol, maxPoints: maxPointsParam });

const bulkSymbols = listParam(
  "Up to 100 symbols separated by comma (or an array). For example: symbol=MSFT,AAPL,IBM. Only the first 100 are honored.",
);

export function stockTools(client: AlphaVantageClient): AnyTool[] {
  return [
    defineAlphaVantageTool(client, {
      name: "time_series_intraday",
      function: "TIME_SERIES_INTRADAY",
      description:
        "TIME_SERIES_INTRADAY: current and 25+ years of historical intraday OHLCV bars for an equity, including pre-market and post-market hours where applicable. Premium endpoint.",
      inputSchema: z.object({
        symbol: equitySymbol,
        interval: z
          .enum(["1min", "5min", "15min", "30min", "60min"])
          .describe("Time interval between two consecutive data points."),
        adjusted: z
          .boolean()
          .optional()
          .describe(
            "By default adjusted=true (split/dividend adjusted). Set false for raw as-traded values.",
          ),
        extended_hours: z
          .boolean()
          .optional()
          .describe(
            "By default extended_hours=true (includes pre-market and post-market). Set false for regular trading hours only (9:30am to 4:00pm US Eastern).",
          ),
        month: z
          .string()
          .regex(/^\d{4}-\d{2}$/, "Use YYYY-MM.")
          .optional()
          .describe(
            "Query a specific month in history, in YYYY-MM format. For example: month=2009-01. Any month since 2000-01 is supported.",
          ),
        outputsize: outputsizeParam(
          'By default, outputsize=compact. "compact" returns only the latest 100 data points; "full" returns the trailing 30 days of intraday data, or the full intraday data for the month given by the month parameter. With full, also raise maxPoints, which defaults to 100.',
        ),
        entitlement: entitlementParam(
          "Freshness of the data. Unset returns historical data; realtime returns realtime intraday data; delayed returns 15-minute delayed data.",
        ),
        maxPoints: maxPointsParam,
      }),
      params: (a) => ({
        symbol: a.symbol,
        interval: a.interval,
        adjusted: a.adjusted,
        extended_hours: a.extended_hours,
        month: a.month,
        outputsize: a.outputsize,
        entitlement: a.entitlement,
      }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "time_series_daily",
      function: "TIME_SERIES_DAILY",
      description:
        "TIME_SERIES_DAILY: raw (as-traded) daily open, high, low, close, and volume for an equity, 20+ years of history.",
      inputSchema: dailyInput,
      params: (a) => ({ symbol: a.symbol, outputsize: a.outputsize }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "time_series_daily_adjusted",
      function: "TIME_SERIES_DAILY_ADJUSTED",
      description:
        "TIME_SERIES_DAILY_ADJUSTED: daily OHLCV plus adjusted close and split/dividend events for an equity. Premium endpoint.",
      inputSchema: dailyAdjustedInput,
      params: (a) => ({ symbol: a.symbol, outputsize: a.outputsize, entitlement: a.entitlement }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "time_series_weekly",
      function: "TIME_SERIES_WEEKLY",
      description:
        "TIME_SERIES_WEEKLY: weekly (last trading day of each week) OHLCV for an equity, 20+ years of history.",
      inputSchema: periodInput,
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "time_series_weekly_adjusted",
      function: "TIME_SERIES_WEEKLY_ADJUSTED",
      description:
        "TIME_SERIES_WEEKLY_ADJUSTED: weekly OHLCV, adjusted close, and dividend data for an equity, 20+ years of history.",
      inputSchema: periodInput,
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "time_series_monthly",
      function: "TIME_SERIES_MONTHLY",
      description:
        "TIME_SERIES_MONTHLY: monthly (last trading day of each month) OHLCV for an equity, 20+ years of history.",
      inputSchema: periodInput,
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "time_series_monthly_adjusted",
      function: "TIME_SERIES_MONTHLY_ADJUSTED",
      description:
        "TIME_SERIES_MONTHLY_ADJUSTED: monthly OHLCV, adjusted close, and dividend data for an equity, 20+ years of history.",
      inputSchema: periodInput,
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "global_quote",
      function: "GLOBAL_QUOTE",
      description:
        "GLOBAL_QUOTE: a lightweight latest-price and volume quote for a single ticker (the Quote Endpoint).",
      inputSchema: z.object({
        symbol: symbolParam(
          "The symbol of the global ticker of your choice. For example: symbol=IBM.",
        ),
        entitlement: entitlementParam(
          "Freshness of the data. Unset returns end-of-day data; realtime returns realtime US market data; delayed returns 15-minute delayed US market data.",
        ),
      }),
      params: (a) => ({ symbol: a.symbol, entitlement: a.entitlement }),
    }),
    defineAlphaVantageTool(client, {
      name: "realtime_bulk_quotes",
      function: "REALTIME_BULK_QUOTES",
      description:
        "REALTIME_BULK_QUOTES: realtime quotes for up to 100 US symbols in one call. Premium endpoint.",
      inputSchema: z.object({ symbol: bulkSymbols, maxItems: maxItemsParam }),
      params: (a) => ({ symbol: joinList(a.symbol) }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "realtime_bulk_bid_ask_prices",
      function: "REALTIME_BULK_BID_ASK_PRICES",
      description:
        "REALTIME_BULK_BID_ASK_PRICES: realtime bid and ask prices for up to 100 US symbols in one call. Premium endpoint.",
      inputSchema: z.object({ symbol: bulkSymbols, maxItems: maxItemsParam }),
      params: (a) => ({ symbol: joinList(a.symbol) }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "symbol_search",
      function: "SYMBOL_SEARCH",
      description:
        "SYMBOL_SEARCH: look up stock, ETF, and mutual fund symbols by company name or keyword, with match scores.",
      inputSchema: z.object({
        keywords: z
          .string()
          .min(1)
          .describe("A text string of your choice. For example: keywords=microsoft."),
      }),
      params: (a) => ({ keywords: a.keywords }),
    }),
    defineAlphaVantageTool(client, {
      name: "market_status",
      function: "MARKET_STATUS",
      description:
        "MARKET_STATUS: current open or closed status of major trading venues for equities, forex, and cryptocurrencies around the world.",
      inputSchema: z.object({}),
      params: () => ({}),
    }),
  ];
}
