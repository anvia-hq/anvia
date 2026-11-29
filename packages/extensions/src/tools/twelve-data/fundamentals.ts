import { z } from "zod";
import type { ResponseLimits } from "./bound";
import type { TwelveDataClient } from "./client";
import { type EndpointSpec, endpointTools } from "./endpoint";
import {
  datedRange,
  date,
  dp,
  instrument,
  instrumentId,
  instrumentType,
  listing,
  outputsize,
  page,
  period,
  timezone,
} from "./schemas";

const text = (description: string) => z.string().min(1).optional().describe(description);
const statementSize = outputsize(1000, "Number of statements (default 6).");

function statement(
  name: string,
  title: string,
  consolidated: boolean,
  summary: string,
): EndpointSpec {
  return {
    name: consolidated ? `${name}_consolidated` : name,
    path: consolidated ? `/${name}/consolidated` : `/${name}`,
    description: consolidated
      ? `${title}, consolidated: the company's raw ${summary}.`
      : `${title}: ${summary}.`,
    shape: {
      ...instrument,
      period,
      ...datedRange,
      outputsize: statementSize,
    },
  };
}

const LAST_CHANGE_DATASETS = [
  "price_target",
  "recommendations",
  "statistics",
  "insider_transactions",
  "profile",
  "mutual_funds_world_summary",
  "mutual_funds_world",
  "institutional_holders",
  "analyst_rating",
  "income_statement",
  "income_statement_quarterly",
  "cash_flow",
  "cash_flow_quarterly",
  "balance_sheet",
  "balance_sheet_quarterly",
  "mutual_funds_list",
  "mutual_funds_world_sustainability",
  "mutual_funds_world_risk",
  "mutual_funds_world_purchase_info",
  "mutual_funds_world_composition",
  "mutual_funds_world_performance",
  "etfs_list",
  "etfs_world",
  "etfs_world_summary",
  "etfs_world_performance",
  "etfs_world_risk",
  "etfs_world_composition",
  "dividends",
  "splits",
  "money_market_funds_world",
] as const;

const splitRange = z
  .enum(["last", "1m", "3m", "6m", "ytd", "1y", "2y", "5y", "full"])
  .optional()
  .describe("Time range. Default `last` (the most recent split).");

export const fundamentalsSpecs: readonly EndpointSpec[] = [
  {
    name: "profile",
    path: "/profile",
    description:
      "Company profile: name, sector, industry, CEO, employees, website, address, and description.",
    shape: { ...instrument },
    single: true,
  },
  {
    name: "logo",
    path: "/logo",
    description: "URL of the logo of a company, cryptocurrency, or forex pair.",
    shape: {
      symbol: z.string().min(1).describe("Ticker symbol, e.g. `AAPL`, `BTC/USD`, `EUR/USD`."),
      ...listing,
    },
    single: true,
  },
  statement(
    "income_statement",
    "Income statement",
    false,
    "revenue, expenses, and net income per fiscal period",
  ),
  statement(
    "income_statement",
    "Income statement",
    true,
    "income statement as reported, per fiscal period",
  ),
  statement(
    "balance_sheet",
    "Balance sheet",
    false,
    "assets, liabilities, and shareholders' equity per fiscal period",
  ),
  statement("balance_sheet", "Balance sheet", true, "balance sheet as reported, per fiscal period"),
  statement(
    "cash_flow",
    "Cash flow statement",
    false,
    "operating, investing, and financing cash flows per fiscal period",
  ),
  statement(
    "cash_flow",
    "Cash flow statement",
    true,
    "cash flow statement as reported, per fiscal period",
  ),
  {
    name: "earnings",
    path: "/earnings",
    description:
      "Historical and upcoming earnings of a company: estimated vs. actual EPS and the surprise.",
    shape: {
      ...instrument,
      type: instrumentType,
      period: z
        .enum(["latest", "next"])
        .optional()
        .describe(
          "Return only the latest or the next report; dates and outputsize are then ignored.",
        ),
      outputsize: outputsize(1000, "Number of reports (default 10)."),
      ...datedRange,
      dp: dp("Decimal places (0-11). Default 2."),
    },
  },
  {
    name: "earnings_calendar",
    path: "/earnings_calendar",
    description: "Earnings announcements scheduled in a date range (today by default).",
    shape: {
      ...listing,
      start_date: date("First day, `YYYY-MM-DD`. Default today."),
      end_date: date("Last day, `YYYY-MM-DD`."),
      dp: dp("Decimal places (0-11). Default 2."),
    },
  },
  {
    name: "dividends",
    path: "/dividends",
    description:
      "Dividend history of a stock: ex-date and amount, with `next` for the upcoming one.",
    shape: {
      ...instrument,
      range: z
        .enum(["last", "next", "1m", "3m", "6m", "ytd", "1y", "2y", "5y", "full"])
        .optional()
        .describe("Time range. Default `last`. Takes precedence over start_date and end_date."),
      ...datedRange,
      adjust: z.boolean().optional().describe("Adjust amounts for splits. Default true."),
    },
  },
  {
    name: "dividends_calendar",
    path: "/dividends_calendar",
    description: "Dividend events across the market (or one symbol) by ex-date range.",
    shape: {
      ...instrument,
      ...datedRange,
      outputsize: outputsize(500, "Number of events (default 100)."),
      page,
    },
  },
  {
    name: "splits",
    path: "/splits",
    description: "Stock split history of a company: date and split factor.",
    shape: {
      ...instrument,
      range: splitRange,
      ...datedRange,
    },
  },
  {
    name: "splits_calendar",
    path: "/splits_calendar",
    description: "Stock split events across the market (or one symbol) by date range.",
    shape: {
      ...instrument,
      ...datedRange,
      outputsize: outputsize(500, "Number of events (default 100)."),
      page,
    },
  },
  {
    name: "ipo_calendar",
    path: "/ipo_calendar",
    description: "Initial public offerings: past, today's, and upcoming, by date range.",
    shape: {
      ...listing,
      ...datedRange,
    },
  },
  {
    name: "statistics",
    path: "/statistics",
    description:
      "Key statistics of a company: valuation, financials, margins, share data, dividends, and price summary.",
    shape: { ...instrument },
    single: true,
  },
  {
    name: "key_executives",
    path: "/key_executives",
    description: "Key executives of a company: names, titles, age, and pay.",
    shape: { ...instrument },
  },
  {
    name: "market_cap",
    path: "/market_cap",
    description: "Historical market capitalization of a company.",
    shape: {
      ...instrument,
      ...datedRange,
      page,
      outputsize: outputsize(1000, "Number of records (default 10)."),
    },
  },
  {
    name: "press_releases",
    path: "/press_releases",
    description: "Official company press releases and corporate announcements.",
    shape: {
      ...instrumentId,
      exchange: listing.exchange,
      mic_code: listing.mic_code,
      ...datedRange,
      timezone,
      language: text("Comma-separated languages to keep."),
      outputsize: outputsize(10, "Press releases per page (default 2)."),
      page,
    },
  },
  {
    name: "last_change",
    path: "/last_change/{endpoint}",
    description:
      "Instruments whose data in a given dataset changed since a time. Use it to refresh cached fundamentals.",
    shape: {
      endpoint: z.enum(LAST_CHANGE_DATASETS).describe("Dataset to check."),
      start_date: date("Only changes since this time, `YYYY-MM-DDTHH:MM:SS`."),
      symbol: text("Filter by ticker symbol."),
      ...listing,
      page,
      outputsize: outputsize(1000, "Records per page (default 30)."),
    },
  },
];

export function fundamentalsTools(client: TwelveDataClient, limits: ResponseLimits) {
  return endpointTools(client, limits, fundamentalsSpecs);
}
