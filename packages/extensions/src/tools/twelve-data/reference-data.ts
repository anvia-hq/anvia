import { z } from "zod";
import type { ResponseLimits } from "./bound";
import type { TwelveDataClient } from "./client";
import { type EndpointSpec, endpointTools } from "./endpoint";
import {
  date,
  instrumentId,
  instrumentType,
  interval,
  listing,
  outputsize,
  page,
  showPlan,
  timezone,
} from "./schemas";

const text = (description: string) => z.string().min(1).optional().describe(description);
const cik = text("Look up by SEC CIK number.");
const includeDelisted = z.boolean().optional().describe("Include delisted instruments.");
const listSize = outputsize(5000, "Records per page (defaults to the call's maxPoints).");
const currencyBase = text("Filter by base currency, e.g. `EUR`.");
const currencyQuote = text("Filter by quote currency, e.g. `USD`.");

export const referenceDataSpecs: readonly EndpointSpec[] = [
  {
    name: "stocks",
    path: "/stocks",
    description:
      "List available stock symbols (daily updated catalog). Filter by exchange, country, or type, then pass a symbol to other tools.",
    shape: {
      symbol: text("Filter by ticker symbol."),
      ...pickIds(),
      cik,
      ...listing,
      type: instrumentType,
      show_plan: showPlan,
      include_delisted: includeDelisted,
      page,
      outputsize: listSize,
    },
    unboundedList: true,
  },
  {
    name: "forex_pairs",
    path: "/forex_pairs",
    description: "List available forex currency pairs (daily updated catalog).",
    shape: {
      symbol: text("Filter by pair, e.g. `EUR/USD`."),
      currency_base: currencyBase,
      currency_quote: currencyQuote,
      page,
      outputsize: listSize,
    },
    unboundedList: true,
  },
  {
    name: "cryptocurrencies",
    path: "/cryptocurrencies",
    description: "List available cryptocurrency pairs (daily updated catalog).",
    shape: {
      symbol: text("Filter by pair, e.g. `BTC/USD`."),
      exchange: text("Filter by crypto exchange, e.g. `Binance`, `Coinbase`."),
      currency_base: currencyBase,
      currency_quote: currencyQuote,
      page,
      outputsize: listSize,
    },
    unboundedList: true,
  },
  {
    name: "etfs",
    path: "/etfs",
    description: "List available exchange-traded funds (daily updated catalog).",
    shape: {
      symbol: text("Filter by ticker symbol."),
      ...pickIds(),
      cik,
      ...listing,
      show_plan: showPlan,
      include_delisted: includeDelisted,
      page,
      outputsize: listSize,
    },
    unboundedList: true,
  },
  {
    name: "funds",
    path: "/funds",
    description: "List available investment funds (daily updated catalog).",
    shape: {
      symbol: text("Filter by ticker symbol."),
      ...pickIds(),
      cik,
      ...listing,
      show_plan: showPlan,
      page,
      outputsize: listSize,
    },
    unboundedList: true,
  },
  {
    name: "bonds",
    path: "/bonds",
    description: "List available bonds (fixed income catalog, daily updated).",
    shape: {
      symbol: text("Filter by ticker symbol."),
      ...listing,
      show_plan: showPlan,
      page,
      outputsize: listSize,
    },
    unboundedList: true,
  },
  {
    name: "commodities",
    path: "/commodities",
    description:
      "List available commodities: precious metals, livestock, softs, grains, and more (daily updated).",
    shape: {
      symbol: text("Filter by symbol."),
      category: text("Filter by commodity category."),
      page,
      outputsize: listSize,
    },
    unboundedList: true,
  },
  {
    name: "exchanges",
    path: "/exchanges",
    description: "List available equity exchanges with their codes, countries, and timezones.",
    shape: {
      type: instrumentType,
      name: text("Filter by exchange name."),
      code: text("Filter by MIC code (ISO 10383)."),
      country: listing.country,
      show_plan: showPlan,
    },
  },
  {
    name: "exchange_schedule",
    path: "/exchange_schedule",
    description:
      "Trading hours and operating days of exchanges, for the default schedule or for a given date.",
    shape: {
      mic_name: text("Filter by exchange name."),
      mic_code: listing.mic_code,
      country: listing.country,
      date: date(
        "`YYYY-MM-DD`, `today`, `yesterday`, or a UTC datetime like `2025-04-11T20:00:00`. Omit for the default schedule.",
      ),
    },
  },
  {
    name: "cryptocurrency_exchanges",
    path: "/cryptocurrency_exchanges",
    description: "List available cryptocurrency exchanges.",
    shape: {},
  },
  {
    name: "market_state",
    path: "/market_state",
    description:
      "Whether each exchange is open or closed right now, with the time to the next change.",
    shape: {
      exchange: text("Exchange name, e.g. `NASDAQ`."),
      code: text("MIC code of the exchange, e.g. `XNAS`."),
      country: text("Country name or alpha code where the exchange is located."),
    },
  },
  {
    name: "instrument_type",
    path: "/instrument_type",
    description: "List the instrument types the API knows (stock, ETF, crypto, ...).",
    shape: {},
  },
  {
    name: "countries",
    path: "/countries",
    description: "List countries with their ISO codes, capitals, and currencies.",
    shape: {},
  },
  {
    name: "intervals",
    path: "/intervals",
    description: "List the time intervals supported for time series and indicator requests.",
    shape: {},
  },
  {
    name: "technical_indicators",
    path: "/technical_indicators",
    description:
      "List the available technical indicators with their parameters, defaults, and output values.",
    shape: {},
  },
  {
    name: "earliest_timestamp",
    path: "/earliest_timestamp",
    description:
      "The earliest date and time with data for an instrument at a given interval. Use it to size a historical request.",
    shape: {
      ...instrumentId,
      interval,
      exchange: listing.exchange,
      mic_code: listing.mic_code,
      timezone,
    },
    single: true,
  },
  {
    name: "symbol_search",
    path: "/symbol_search",
    description:
      "Find instruments by ticker, name, or ISIN. Returns matches ordered by relevance, best first.",
    shape: {
      symbol: z.string().min(1).describe("Text to search: a ticker, a company name, or an ISIN."),
      outputsize: outputsize(120, "Number of matches."),
      show_plan: showPlan,
    },
  },
  {
    name: "cross_listings",
    path: "/cross_listings",
    description: "List the other exchanges where the same security is cross-listed.",
    shape: {
      symbol: z.string().min(1).describe("Ticker symbol, e.g. `AAPL`."),
      ...listing,
    },
  },
];

function pickIds() {
  return { figi: instrumentId.figi, isin: instrumentId.isin, cusip: instrumentId.cusip };
}

export function referenceDataTools(client: TwelveDataClient, limits: ResponseLimits) {
  return endpointTools(client, limits, referenceDataSpecs);
}
