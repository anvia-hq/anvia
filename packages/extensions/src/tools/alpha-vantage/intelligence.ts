import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import type { AlphaVantageClient } from "./client";
import {
  dateParam,
  defineAlphaVantageTool,
  entitlementParam,
  joinList,
  limitLists,
  listParam,
  maxItemsParam,
  symbolParam,
} from "./shared";

const NEWS_TOPICS = [
  "blockchain",
  "earnings",
  "ipo",
  "mergers_and_acquisitions",
  "financial_markets",
  "economy_fiscal",
  "economy_monetary",
  "economy_macro",
  "energy_transportation",
  "finance",
  "life_sciences",
  "manufacturing",
  "real_estate",
  "retail_wholesale",
  "technology",
] as const;

const timestamp = (description: string) =>
  z
    .string()
    .regex(/^\d{8}T\d{4}$/, "Use YYYYMMDDTHHMM.")
    .optional()
    .describe(description);

const analyticsRange = z
  .union([z.string().min(1), z.array(z.string().min(1)).min(1).max(2)])
  .describe(
    'The date range of the series. One of "full", "{N}day", "{N}week", "{N}month", "{N}year" (intraday also accepts "{N}minute" and "{N}hour"), or a YYYY-MM month, or a YYYY-MM-DD day. To give a start and an end date, pass an array of two values, for example ["2023-07-01", "2023-08-31"] (sent as RANGE=2023-07-01&RANGE=2023-08-31).',
  );

const analyticsFields = {
  SYMBOLS: listParam(
    "A comma-separated list of symbols (or an array) for the calculation. Free keys can specify up to 5 symbols per request; premium keys up to 50.",
  ),
  RANGE: analyticsRange,
  OHLC: z
    .enum(["open", "high", "low", "close"])
    .optional()
    .describe("Which price field the calculation runs on. By default, OHLC=close."),
  INTERVAL: z
    .enum(["1min", "5min", "15min", "30min", "60min", "DAILY", "WEEKLY", "MONTHLY"])
    .describe("Time interval between two consecutive data points in the time series."),
};

export function intelligenceTools(client: AlphaVantageClient): AnyTool[] {
  return [
    defineAlphaVantageTool(client, {
      name: "news_sentiment",
      function: "NEWS_SENTIMENT",
      description:
        "NEWS_SENTIMENT: live and historical market news with per-article and per-ticker sentiment, covering stocks, crypto, forex, and topics such as earnings, IPOs, and monetary policy. Premium endpoint.",
      inputSchema: z.object({
        tickers: listParam(
          "Stock/crypto/forex symbols to filter on. For example: tickers=IBM; tickers=COIN,CRYPTO:BTC,FOREX:USD returns only articles that mention all of them.",
        ).optional(),
        topics: z
          .union([z.enum(NEWS_TOPICS), z.array(z.enum(NEWS_TOPICS)).min(1)])
          .optional()
          .describe(
            `News topics to filter on (an array or comma-separated list requires all of them). Supported: ${NEWS_TOPICS.join(", ")}.`,
          ),
        time_from: timestamp(
          "Start of the time range in YYYYMMDDTHHMM format. For example: time_from=20220410T0130. Without time_to, articles up to the current time are returned.",
        ),
        time_to: timestamp("End of the time range in YYYYMMDDTHHMM format."),
        sort: z
          .enum(["LATEST", "EARLIEST", "RELEVANCE"])
          .optional()
          .describe("By default, sort=LATEST (latest articles first)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .optional()
          .describe("By default, limit=50. Set up to limit=1000 to output up to 1000 results."),
        maxItems: maxItemsParam,
      }),
      params: (a) => ({
        tickers: a.tickers === undefined ? undefined : joinList(a.tickers),
        topics: a.topics === undefined ? undefined : joinList(a.topics),
        time_from: a.time_from,
        time_to: a.time_to,
        sort: a.sort,
        limit: a.limit,
      }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "earnings_call_transcript",
      function: "EARNINGS_CALL_TRANSCRIPT",
      description:
        "EARNINGS_CALL_TRANSCRIPT: the earnings call transcript for a company in a given quarter (15+ years of history), with turn-by-turn sentiment.",
      inputSchema: z.object({
        symbol: symbolParam(),
        quarter: z
          .string()
          .regex(/^\d{4}Q[1-4]$/, "Use YYYYQM, for example 2024Q1.")
          .describe(
            "Fiscal quarter in YYYYQM format. For example: quarter=2024Q1. Any quarter since 2010Q1 is supported.",
          ),
        maxItems: maxItemsParam,
      }),
      params: (a) => ({ symbol: a.symbol, quarter: a.quarter }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "top_gainers_losers",
      function: "TOP_GAINERS_LOSERS",
      description:
        "TOP_GAINERS_LOSERS: the top 20 gainers, losers, and most actively traded US tickers of the trading day.",
      inputSchema: z.object({
        entitlement: entitlementParam(
          "Freshness of the data. Unset returns end-of-day data; realtime returns realtime data during the US trading day; delayed returns 15-minute delayed data.",
        ),
      }),
      params: (a) => ({ entitlement: a.entitlement }),
    }),
    defineAlphaVantageTool(client, {
      name: "insider_transactions",
      function: "INSIDER_TRANSACTIONS",
      description:
        "INSIDER_TRANSACTIONS: latest and historical insider transactions by founders, executives, and board members of a company. Acquisition/disposal codes A, M, and F usually reflect equity compensation, not discretionary buying or selling; P and S are the most relevant.",
      inputSchema: z.object({
        symbol: symbolParam(),
        from: dateParam(
          "Only keep transactions made on or after this date (YYYY-MM-DD). For example: from=2026-03-01. By default all transactions are returned.",
        ).optional(),
        maxItems: maxItemsParam,
      }),
      params: (a) => ({ symbol: a.symbol, from: a.from }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "congress_trades",
      function: "CONGRESS_TRADES",
      description:
        "CONGRESS_TRADES: latest and historical stock trades disclosed by US congressional representatives. Provide symbol, bioguide_id, or both (see politician_metadata for bioguide ids).",
      inputSchema: z
        .object({
          symbol: z
            .string()
            .min(1)
            .optional()
            .describe("The stock symbol. For example: symbol=AAPL."),
          bioguide_id: z
            .string()
            .min(1)
            .optional()
            .describe("The politician's bioguide_id. For example: bioguide_id=S000510."),
          maxItems: maxItemsParam,
        })
        .refine((a) => a.symbol !== undefined || a.bioguide_id !== undefined, {
          message: "Specify at least symbol or bioguide_id.",
        }),
      params: (a) => ({ symbol: a.symbol, bioguide_id: a.bioguide_id }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "politician_metadata",
      function: "POLITICIAN_METADATA",
      description:
        "POLITICIAN_METADATA: key metadata for US congressional representatives (bioguide_id, chamber, state, district, aliases), the mapping used by congress_trades.",
      inputSchema: z.object({ maxItems: maxItemsParam }),
      params: () => ({}),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "institutional_holdings",
      function: "INSTITUTIONAL_HOLDINGS",
      description:
        "INSTITUTIONAL_HOLDINGS: institutional ownership summary and the list of institutional holders for an equity.",
      inputSchema: z.object({ symbol: symbolParam(), maxItems: maxItemsParam }),
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "analytics_fixed_window",
      function: "ANALYTICS_FIXED_WINDOW",
      description:
        "ANALYTICS_FIXED_WINDOW: advanced analytics (return statistics, variance, drawdown, histogram, autocorrelation, covariance/correlation matrices) for one or more symbols over a fixed date range.",
      inputSchema: z.object({
        ...analyticsFields,
        CALCULATIONS: listParam(
          "Comma-separated analytics metrics (or an array): MIN, MAX, MEAN, MEDIAN, CUMULATIVE_RETURN, VARIANCE, STDDEV, MAX_DRAWDOWN, HISTOGRAM, AUTOCORRELATION, COVARIANCE, CORRELATION. VARIANCE, STDDEV, and COVARIANCE accept (annualized=True); HISTOGRAM(bins=20); AUTOCORRELATION(lag=2); CORRELATION(method=KENDALL) or (method=SPEARMAN).",
        ),
      }),
      params: (a) => ({
        SYMBOLS: joinList(a.SYMBOLS),
        RANGE: a.RANGE,
        OHLC: a.OHLC,
        INTERVAL: a.INTERVAL,
        CALCULATIONS: joinList(a.CALCULATIONS),
      }),
    }),
    defineAlphaVantageTool(client, {
      name: "analytics_sliding_window",
      function: "ANALYTICS_SLIDING_WINDOW",
      description:
        "ANALYTICS_SLIDING_WINDOW: advanced analytics computed over a moving window (for example a moving variance with a window of 100 points) for one or more symbols.",
      inputSchema: z.object({
        ...analyticsFields,
        WINDOW_SIZE: z
          .number()
          .int()
          .min(10)
          .describe(
            "The size of the moving window. The hard lower boundary is 10; larger is recommended.",
          ),
        CALCULATIONS: listParam(
          "Comma-separated analytics metrics (or an array): MEAN, MEDIAN, CUMULATIVE_RETURN, VARIANCE, STDDEV, COVARIANCE, CORRELATION. VARIANCE, STDDEV, and COVARIANCE accept (annualized=True); CORRELATION(method=KENDALL) or (method=SPEARMAN). Free keys can request 1 metric per call.",
        ),
      }),
      params: (a) => ({
        SYMBOLS: joinList(a.SYMBOLS),
        RANGE: a.RANGE,
        OHLC: a.OHLC,
        INTERVAL: a.INTERVAL,
        WINDOW_SIZE: a.WINDOW_SIZE,
        CALCULATIONS: joinList(a.CALCULATIONS),
      }),
    }),
  ];
}
