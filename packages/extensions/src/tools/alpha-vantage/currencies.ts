import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import type { AlphaVantageClient } from "./client";
import { defineAlphaVantageTool, limitSeries, maxPointsParam } from "./shared";

const INTRADAY_INTERVAL = z
  .enum(["1min", "5min", "15min", "30min", "60min"])
  .describe("Time interval between two consecutive data points.");

const OUTPUT_SIZE = z
  .enum(["compact", "full"])
  .optional()
  .describe(
    "compact (default) returns the latest 100 data points; full returns the full-length series. Prefer compact.",
  );

const FX_PAIR = {
  from_symbol: z.string().min(1).describe("Three-letter symbol of the base currency, e.g. EUR."),
  to_symbol: z.string().min(1).describe("Three-letter symbol of the quote currency, e.g. USD."),
};

const CRYPTO_MARKET = {
  symbol: z
    .string()
    .min(1)
    .describe('The cryptocurrency from the docs\' list, e.g. "BTC" or "ETH".'),
  market: z.string().min(1).describe('The exchange market (a "to" currency), e.g. "USD" or "EUR".'),
};

const DIGITAL_DESCRIPTION = (period: string) =>
  `Alpha Vantage DIGITAL_CURRENCY_${period.toUpperCase()}: ${period} historical time series for a cryptocurrency traded on a specific market, refreshed daily at midnight (UTC). Prices and volumes are quoted in both the market currency and USD.`;

/** Foreign exchange and cryptocurrency tools, one per Alpha Vantage `function`. */
export function currencyTools(client: AlphaVantageClient): AnyTool[] {
  return [
    defineAlphaVantageTool(client, {
      name: "currency_exchange_rate",
      function: "CURRENCY_EXCHANGE_RATE",
      description:
        "Alpha Vantage CURRENCY_EXCHANGE_RATE: realtime exchange rate for any pair of physical currencies (e.g. USD, EUR) or cryptocurrencies (e.g. BTC).",
      inputSchema: z.object({
        from_currency: z
          .string()
          .min(1)
          .describe(
            "The currency to get the exchange rate for, physical or crypto, e.g. USD or BTC.",
          ),
        to_currency: z
          .string()
          .min(1)
          .describe("The destination currency, physical or crypto, e.g. JPY or EUR."),
      }),
      params: (a) => ({ from_currency: a.from_currency, to_currency: a.to_currency }),
    }),
    defineAlphaVantageTool(client, {
      name: "fx_intraday",
      function: "FX_INTRADAY",
      description:
        "Alpha Vantage FX_INTRADAY (premium): intraday time series (timestamp, open, high, low, close) of an FX currency pair, updated realtime.",
      inputSchema: z.object({
        ...FX_PAIR,
        interval: INTRADAY_INTERVAL,
        outputsize: OUTPUT_SIZE,
        maxPoints: maxPointsParam,
      }),
      params: (a) => ({
        from_symbol: a.from_symbol,
        to_symbol: a.to_symbol,
        interval: a.interval,
        outputsize: a.outputsize,
      }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "fx_daily",
      function: "FX_DAILY",
      description:
        "Alpha Vantage FX_DAILY: daily time series (date, open, high, low, close) of an FX currency pair, updated realtime.",
      inputSchema: z.object({ ...FX_PAIR, outputsize: OUTPUT_SIZE, maxPoints: maxPointsParam }),
      params: (a) => ({
        from_symbol: a.from_symbol,
        to_symbol: a.to_symbol,
        outputsize: a.outputsize,
      }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "fx_weekly",
      function: "FX_WEEKLY",
      description:
        "Alpha Vantage FX_WEEKLY: weekly time series (date, open, high, low, close) of an FX currency pair. The latest point covers the current, possibly partial, week.",
      inputSchema: z.object({ ...FX_PAIR, maxPoints: maxPointsParam }),
      params: (a) => ({ from_symbol: a.from_symbol, to_symbol: a.to_symbol }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "fx_monthly",
      function: "FX_MONTHLY",
      description:
        "Alpha Vantage FX_MONTHLY: monthly time series (date, open, high, low, close) of an FX currency pair. The latest point covers the current, possibly partial, month.",
      inputSchema: z.object({ ...FX_PAIR, maxPoints: maxPointsParam }),
      params: (a) => ({ from_symbol: a.from_symbol, to_symbol: a.to_symbol }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "crypto_intraday",
      function: "CRYPTO_INTRADAY",
      description:
        "Alpha Vantage CRYPTO_INTRADAY (premium): intraday time series (timestamp, open, high, low, close, volume) of a cryptocurrency on a market, updated realtime.",
      inputSchema: z.object({
        ...CRYPTO_MARKET,
        interval: INTRADAY_INTERVAL,
        outputsize: OUTPUT_SIZE,
        maxPoints: maxPointsParam,
      }),
      params: (a) => ({
        symbol: a.symbol,
        market: a.market,
        interval: a.interval,
        outputsize: a.outputsize,
      }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "digital_currency_daily",
      function: "DIGITAL_CURRENCY_DAILY",
      description: DIGITAL_DESCRIPTION("daily"),
      inputSchema: z.object({ ...CRYPTO_MARKET, maxPoints: maxPointsParam }),
      params: (a) => ({ symbol: a.symbol, market: a.market }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "digital_currency_weekly",
      function: "DIGITAL_CURRENCY_WEEKLY",
      description: DIGITAL_DESCRIPTION("weekly"),
      inputSchema: z.object({ ...CRYPTO_MARKET, maxPoints: maxPointsParam }),
      params: (a) => ({ symbol: a.symbol, market: a.market }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
    defineAlphaVantageTool(client, {
      name: "digital_currency_monthly",
      function: "DIGITAL_CURRENCY_MONTHLY",
      description: DIGITAL_DESCRIPTION("monthly"),
      inputSchema: z.object({ ...CRYPTO_MARKET, maxPoints: maxPointsParam }),
      params: (a) => ({ symbol: a.symbol, market: a.market }),
      shape: (body, a) => limitSeries(body, a.maxPoints),
    }),
  ];
}
