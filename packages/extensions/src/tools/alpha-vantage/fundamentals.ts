import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import type { AlphaVantageClient } from "./client";
import {
  dateParam,
  defineAlphaVantageTool,
  limitLists,
  maxItemsParam,
  maxRowsParam,
  symbolParam,
} from "./shared";

const DEFAULT_REPORTS = 5;

const reportsParam = z
  .number()
  .int()
  .min(1)
  .max(100)
  .optional()
  .describe(
    `Maximum number of annual and of quarterly reports to return, newest first (default ${DEFAULT_REPORTS}). Not an Alpha Vantage parameter: the response is trimmed locally.`,
  );

const symbolOnly = z.object({ symbol: symbolParam() });
const symbolWithItems = z.object({ symbol: symbolParam(), maxItems: maxItemsParam });
const statementInput = z.object({ symbol: symbolParam(), maxReports: reportsParam });

export function fundamentalTools(client: AlphaVantageClient): AnyTool[] {
  return [
    defineAlphaVantageTool(client, {
      name: "overview",
      function: "OVERVIEW",
      description:
        "OVERVIEW: company information, financial ratios, and key metrics for an equity (description, sector, market cap, P/E, margins, 52-week range, and more).",
      inputSchema: symbolOnly,
      params: (a) => ({ symbol: a.symbol }),
    }),
    defineAlphaVantageTool(client, {
      name: "company_logo",
      function: "COMPANY_LOGO",
      description: "COMPANY_LOGO: URLs of a publicly traded company's logo in PNG and SVG formats.",
      inputSchema: z.object({
        symbol: symbolParam("The symbol of the company of your choice. For example: symbol=IBM."),
      }),
      params: (a) => ({ symbol: a.symbol }),
    }),
    defineAlphaVantageTool(client, {
      name: "etf_profile",
      function: "ETF_PROFILE",
      description:
        "ETF_PROFILE: key ETF metrics (net assets, expense ratio, turnover, yield), asset allocation, sector weights, and top holdings.",
      inputSchema: z.object({
        symbol: symbolParam("The symbol of the ticker of your choice. For example: symbol=QQQ."),
        maxItems: maxItemsParam,
      }),
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "dividends",
      function: "DIVIDENDS",
      description:
        "DIVIDENDS: historical and future (declared) dividend distributions with ex-dividend, declaration, record, and payment dates.",
      inputSchema: symbolWithItems,
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "splits",
      function: "SPLITS",
      description: "SPLITS: historical stock split events with effective dates and split factors.",
      inputSchema: symbolWithItems,
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "income_statement",
      function: "INCOME_STATEMENT",
      description:
        "INCOME_STATEMENT: annual and quarterly income statements for a company, normalized to GAAP and IFRS taxonomies.",
      inputSchema: statementInput,
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitLists(body, a.maxReports ?? DEFAULT_REPORTS),
    }),
    defineAlphaVantageTool(client, {
      name: "balance_sheet",
      function: "BALANCE_SHEET",
      description:
        "BALANCE_SHEET: annual and quarterly balance sheets for a company, normalized to GAAP and IFRS taxonomies.",
      inputSchema: statementInput,
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitLists(body, a.maxReports ?? DEFAULT_REPORTS),
    }),
    defineAlphaVantageTool(client, {
      name: "cash_flow",
      function: "CASH_FLOW",
      description:
        "CASH_FLOW: annual and quarterly cash flow statements for a company, normalized to GAAP and IFRS taxonomies.",
      inputSchema: statementInput,
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitLists(body, a.maxReports ?? DEFAULT_REPORTS),
    }),
    defineAlphaVantageTool(client, {
      name: "shares_outstanding",
      function: "SHARES_OUTSTANDING",
      description:
        "SHARES_OUTSTANDING: quarterly diluted and basic shares outstanding for a company.",
      inputSchema: z.object({
        symbol: symbolParam("The symbol of the ticker of your choice. For example: symbol=MSFT."),
        maxItems: maxItemsParam,
      }),
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "earnings",
      function: "EARNINGS",
      description:
        "EARNINGS: annual and quarterly earnings (EPS) for a company, with analyst estimates and surprise metrics for quarterly data.",
      inputSchema: statementInput,
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitLists(body, a.maxReports ?? DEFAULT_REPORTS),
    }),
    defineAlphaVantageTool(client, {
      name: "earnings_estimates",
      function: "EARNINGS_ESTIMATES",
      description:
        "EARNINGS_ESTIMATES: analyst EPS and revenue estimates for a company (averages, highs, lows, analyst counts, and revisions) by fiscal period.",
      inputSchema: symbolWithItems,
      params: (a) => ({ symbol: a.symbol }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "listing_status",
      function: "LISTING_STATUS",
      description:
        "LISTING_STATUS: the list of active or delisted US stocks and ETFs, as of the latest trading day or a past date. Returned as { columns, rows } (the API serves CSV).",
      inputSchema: z.object({
        date: dateParam(
          "If unset, symbols as of the latest trading day are returned. If set, the list as of that date (YYYY-MM-DD, later than 2010-01-01). For example: date=2013-08-03.",
        ).optional(),
        state: z
          .enum(["active", "delisted"])
          .optional()
          .describe(
            "By default, state=active (actively traded stocks and ETFs). Set state=delisted to query delisted assets.",
          ),
        maxRows: maxRowsParam,
      }),
      params: (a) => ({ date: a.date, state: a.state }),
      shape: (body, a) => limitLists(body, a.maxRows),
    }),
    defineAlphaVantageTool(client, {
      name: "earnings_calendar",
      function: "EARNINGS_CALENDAR",
      description:
        "EARNINGS_CALENDAR: expected company earnings reports over the next 3, 6, or 12 months, for all companies or one symbol. Returned as { columns, rows } (the API serves CSV).",
      inputSchema: z.object({
        symbol: z
          .string()
          .min(1)
          .optional()
          .describe(
            "By default no symbol is set and the full list of scheduled earnings is returned. If set, expected earnings for that symbol. For example: symbol=IBM.",
          ),
        horizon: z
          .enum(["3month", "6month", "12month"])
          .optional()
          .describe("By default, horizon=3month. Set 6month or 12month for a longer window."),
        maxRows: maxRowsParam,
      }),
      params: (a) => ({ symbol: a.symbol, horizon: a.horizon }),
      shape: (body, a) => limitLists(body, a.maxRows),
    }),
    defineAlphaVantageTool(client, {
      name: "ipo_calendar",
      function: "IPO_CALENDAR",
      description:
        "IPO_CALENDAR: IPOs expected in the next 3 months. Returned as { columns, rows } (the API serves CSV).",
      inputSchema: z.object({ maxRows: maxRowsParam }),
      params: () => ({}),
      shape: (body, a) => limitLists(body, a.maxRows),
    }),
  ];
}
