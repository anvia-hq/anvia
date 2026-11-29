import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import type { AlphaVantageClient } from "./client";
import { alphaVantageTool } from "./tool-builder";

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
    alphaVantageTool(client, {
      function: "CURRENCY_EXCHANGE_RATE",
      description:
        "Alpha Vantage CURRENCY_EXCHANGE_RATE: realtime exchange rate for any pair of physical currencies (e.g. USD, EUR) or cryptocurrencies (e.g. BTC).",
      shape: {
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
      },
      series: false,
    }),
    alphaVantageTool(client, {
      function: "FX_INTRADAY",
      description:
        "Alpha Vantage FX_INTRADAY (premium): intraday time series (timestamp, open, high, low, close) of an FX currency pair, updated realtime.",
      shape: { ...FX_PAIR, interval: INTRADAY_INTERVAL, outputsize: OUTPUT_SIZE },
      series: true,
    }),
    alphaVantageTool(client, {
      function: "FX_DAILY",
      description:
        "Alpha Vantage FX_DAILY: daily time series (date, open, high, low, close) of an FX currency pair, updated realtime.",
      shape: { ...FX_PAIR, outputsize: OUTPUT_SIZE },
      series: true,
    }),
    alphaVantageTool(client, {
      function: "FX_WEEKLY",
      description:
        "Alpha Vantage FX_WEEKLY: weekly time series (date, open, high, low, close) of an FX currency pair. The latest point covers the current, possibly partial, week.",
      shape: FX_PAIR,
      series: true,
    }),
    alphaVantageTool(client, {
      function: "FX_MONTHLY",
      description:
        "Alpha Vantage FX_MONTHLY: monthly time series (date, open, high, low, close) of an FX currency pair. The latest point covers the current, possibly partial, month.",
      shape: FX_PAIR,
      series: true,
    }),
    alphaVantageTool(client, {
      function: "CRYPTO_INTRADAY",
      description:
        "Alpha Vantage CRYPTO_INTRADAY (premium): intraday time series (timestamp, open, high, low, close, volume) of a cryptocurrency on a market, updated realtime.",
      shape: { ...CRYPTO_MARKET, interval: INTRADAY_INTERVAL, outputsize: OUTPUT_SIZE },
      series: true,
    }),
    alphaVantageTool(client, {
      function: "DIGITAL_CURRENCY_DAILY",
      description: DIGITAL_DESCRIPTION("daily"),
      shape: CRYPTO_MARKET,
      series: true,
    }),
    alphaVantageTool(client, {
      function: "DIGITAL_CURRENCY_WEEKLY",
      description: DIGITAL_DESCRIPTION("weekly"),
      shape: CRYPTO_MARKET,
      series: true,
    }),
    alphaVantageTool(client, {
      function: "DIGITAL_CURRENCY_MONTHLY",
      description: DIGITAL_DESCRIPTION("monthly"),
      shape: CRYPTO_MARKET,
      series: true,
    }),
  ];
}
