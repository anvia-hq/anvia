import { z } from "zod";
import type { ResponseLimits } from "./bound";
import type { TwelveDataClient } from "./client";
import { type EndpointSpec, endpointTools } from "./endpoint";
import {
  date,
  dp,
  instrument,
  instrumentType,
  interval,
  listing,
  outputsize,
  timezone,
} from "./schemas";

const text = (description: string) => z.string().min(1).optional().describe(description);
const prepost = z
  .boolean()
  .optional()
  .describe(
    "Include pre-market and post-market data (US equities, intraday intervals, paid plans).",
  );
const pair = (description: string) => z.string().min(1).describe(description);

export const coreDataSpecs: readonly EndpointSpec[] = [
  {
    name: "time_series",
    path: "/time_series",
    description:
      "Historical OHLCV candles for a stock, forex pair, crypto, ETF, or index, newest first. Use outputsize or start_date/end_date to choose the window.",
    shape: {
      ...instrument,
      interval,
      outputsize: outputsize(
        5000,
        "Number of candles (default 30 when no dates are set, otherwise the maximum).",
      ),
      type: instrumentType,
      timezone,
      start_date: date("First candle, `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM:SS`."),
      end_date: date("Last candle, same format as start_date."),
      date: date("One exact date (`2021-10-27`, `today`, or `yesterday`)."),
      order: z.enum(["asc", "desc"]).optional().describe("Sort order. Default `desc`."),
      prepost,
      dp: dp("Decimal places for prices (0-11). Default: as stored."),
      previous_close: z
        .boolean()
        .optional()
        .describe("Add the previous bar's close to each candle."),
      adjust: z
        .enum(["all", "splits", "dividends", "none"])
        .optional()
        .describe("Price adjustment. Default `splits`."),
    },
  },
  {
    name: "time_series_cross",
    path: "/time_series/cross",
    description:
      "Historical cross-rate candles computed on the fly for exotic forex pairs, crypto pairs, or stocks priced in another currency (e.g. AAPL in INR).",
    shape: {
      base: pair("Base symbol, e.g. `AAPL` or `BTC`."),
      base_type: text("Base instrument type, per instrument_type."),
      base_exchange: text("Base exchange."),
      base_mic_code: text("Base MIC code."),
      quote: pair("Quote symbol, e.g. `INR` or `USD`."),
      quote_type: text("Quote instrument type, per instrument_type."),
      quote_exchange: text("Quote exchange."),
      quote_mic_code: text("Quote MIC code."),
      interval,
      outputsize: outputsize(5000, "Number of candles (default 30 when no dates are set)."),
      prepost,
      start_date: date("First candle, `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM:SS`."),
      end_date: date("Last candle, same format as start_date."),
      adjust: z.boolean().optional().describe("Adjust prices for splits. Default true."),
      dp: dp("Decimal places for prices (0-11)."),
      timezone,
    },
  },
  {
    name: "exchange_rate",
    path: "/exchange_rate",
    description: "Real-time exchange rate for a forex or crypto pair.",
    shape: {
      symbol: pair("Currency pair with a slash, e.g. `EUR/USD` or `BTC/USD`."),
      date: date("Rate at a past date or time: `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM:SS`."),
      dp: dp(),
      timezone,
    },
    single: true,
  },
  {
    name: "currency_conversion",
    path: "/currency_conversion",
    description:
      "Convert an amount between two currencies (forex or crypto) at the real-time or a past rate.",
    shape: {
      symbol: pair("Currency pair with a slash, e.g. `EUR/USD`: converts from EUR to USD."),
      amount: z.number().min(0).describe("Amount of the base currency to convert."),
      date: date("Rate at a past date or time: `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM:SS`."),
      dp: dp(),
      timezone,
    },
    single: true,
  },
  {
    name: "quote",
    path: "/quote",
    description:
      "Latest quote for an instrument: price, OHLC, volume, change, 52-week range, and market-open flag.",
    shape: {
      ...instrument,
      interval: interval.optional(),
      volume_time_period: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe("Number of periods for average volume. Default 9."),
      type: instrumentType,
      prepost,
      eod: z.boolean().optional().describe("Return the data of the closed day."),
      rolling_period: z
        .number()
        .int()
        .min(1)
        .max(168)
        .optional()
        .describe("Hours for the rolling change (1-168). Default 24."),
      dp: dp(),
      timezone,
    },
    single: true,
  },
  {
    name: "price",
    path: "/price",
    description: "Real-time (latest) price of an instrument as a single value.",
    shape: {
      ...instrument,
      type: instrumentType,
      prepost,
      dp: dp(),
    },
    single: true,
  },
  {
    name: "eod",
    path: "/eod",
    description:
      "End-of-day close and metadata of an instrument for the last session or a given date.",
    shape: {
      ...instrument,
      type: instrumentType,
      date: date("Exact date, `YYYY-MM-DD`. Omit for the latest session."),
      prepost,
      dp: dp(),
    },
    single: true,
  },
  {
    name: "market_movers",
    path: "/market_movers/{market}",
    description: "Top gainers or losers of the day for a market, ranked by percentage change.",
    shape: {
      market: z
        .enum(["stocks", "etf", "mutual_funds", "forex", "crypto"])
        .describe("Market to rank."),
      direction: z.enum(["gainers", "losers"]).optional().describe("Default `gainers`."),
      outputsize: outputsize(50, "Number of movers (default 30)."),
      country: listing.country.describe(
        "Country of the snapshot (default USA). Not used for forex and crypto.",
      ),
      price_greater_than: z
        .number()
        .optional()
        .describe("Only instruments priced above this value."),
      dp: dp(),
    },
  },
];

export function coreDataTools(client: TwelveDataClient, limits: ResponseLimits) {
  return endpointTools(client, limits, coreDataSpecs);
}
