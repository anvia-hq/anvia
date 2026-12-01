import { z } from "zod";
import type { ResponseLimits } from "./bound";
import type { TwelveDataClient } from "./client";
import { type EndpointSpec, endpointTools } from "./endpoint";
import { dp, fundId, instrumentId, listing, outputsize, page } from "./schemas";

const text = (description: string) => z.string().min(1).optional().describe(description);
const country = listing.country;
const fundFamily = text("Filter by the investment company that manages the fund.");
const fundType = text("Filter by fund type, e.g. `Large Blend`.");
const cik = text("Look up by SEC CIK number.");
const rating = (what: string) =>
  z.number().int().min(0).max(5).optional().describe(`Filter by ${what} rating, 0-5.`);

function worldSpec(name: string, path: string, title: string, shape: z.ZodRawShape): EndpointSpec {
  return { name, path, description: title, shape };
}

const fundSearch = {
  symbol: text("Filter by ticker symbol."),
  figi: instrumentId.figi,
  isin: instrumentId.isin,
  cusip: instrumentId.cusip,
  cik,
  country,
  fund_family: fundFamily,
  fund_type: fundType,
  dp: dp("Decimal places for floating values (0-11)."),
};

function worldGroup(
  prefix: "etfs" | "mutual_funds",
  noun: string,
  parts: readonly [string, string][],
) {
  return [
    worldSpec(
      `${prefix}_world`,
      `/${prefix}/world`,
      `Full data of a global ${noun}: summary, performance, risk, composition, and more in one response.`,
      fundId,
    ),
    ...parts.map(([part, summary]) =>
      worldSpec(
        `${prefix}_world_${part}`,
        `/${prefix}/world/${part}`,
        `${noun[0]!.toUpperCase()}${noun.slice(1)} ${summary}.`,
        fundId,
      ),
    ),
  ];
}

export const fundSpecs: readonly EndpointSpec[] = [
  {
    name: "etfs_list",
    path: "/etfs/list",
    description: "ETF directory with fund data, sorted by total assets (largest first).",
    shape: {
      ...fundSearch,
      page,
      outputsize: outputsize(1000, "Records per page (default 50)."),
    },
  },
  {
    name: "etfs_family",
    path: "/etfs/family",
    description: "List ETF families (groups of ETFs managed by the same investment company).",
    shape: { country, fund_family: fundFamily },
  },
  {
    name: "etfs_type",
    path: "/etfs/type",
    description: "List ETF types by market, e.g. `Large Blend` or `Equity Precious Metals`.",
    shape: { country, fund_type: fundType },
  },
  ...worldGroup("etfs", "ETF", [
    ["summary", "overview: name, symbol, asset class, and key figures"],
    ["performance", "trailing and annual returns"],
    ["risk", "risk metrics such as volatility and beta"],
    ["composition", "composition: sector allocation, top holdings, and exposure"],
  ]),
  {
    name: "mutual_funds_list",
    path: "/mutual_funds/list",
    description: "Mutual fund directory, sorted by total assets (largest first).",
    shape: {
      ...fundSearch,
      performance_rating: rating("performance"),
      risk_rating: rating("risk"),
      page,
      outputsize: outputsize(1000, "Records per page (default 100)."),
    },
  },
  {
    name: "mutual_funds_family",
    path: "/mutual_funds/family",
    description: "List mutual fund families (funds managed by the same investment company).",
    shape: { fund_family: fundFamily, country },
  },
  {
    name: "mutual_funds_type",
    path: "/mutual_funds/type",
    description: "List mutual fund types (equity, bond, balanced, ...) by market.",
    shape: { fund_type: fundType, country },
  },
  ...worldGroup("mutual_funds", "mutual fund", [
    ["summary", "overview: name, symbol, asset class, and region"],
    ["performance", "trailing, annual, and quarterly returns"],
    ["risk", "risk metrics such as standard deviation, beta, and Sharpe ratio"],
    ["ratings", "ratings of performance and quality"],
    ["composition", "portfolio composition: sector allocation and holdings"],
    ["purchase_info", "purchase info: minimum investment, pricing, and available share classes"],
    ["sustainability", "sustainability and ESG ratings"],
  ]),
  {
    name: "money_market_funds_list",
    path: "/money_market_funds/list",
    description: "Money market fund directory, sorted by fund size (largest first).",
    shape: {
      symbol: text("Filter by symbol (ISIN or ticker)."),
      page,
      outputsize: outputsize(1000, "Records per page (default 100)."),
    },
  },
  {
    name: "money_market_funds_world",
    path: "/money_market_funds/world",
    description:
      "Full data of a global money market fund: summary, performance, risk, and holdings.",
    shape: {
      symbol: text("Money market fund ticker symbol."),
      figi: instrumentId.figi,
      isin: instrumentId.isin,
      dp: dp("Decimal places for floating values (0-11)."),
    },
  },
];

export function fundTools(client: TwelveDataClient, limits: ResponseLimits) {
  return endpointTools(client, limits, fundSpecs);
}
