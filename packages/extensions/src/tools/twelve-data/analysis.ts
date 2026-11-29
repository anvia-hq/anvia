import { z } from "zod";
import type { ResponseLimits } from "./bound";
import type { TwelveDataClient } from "./client";
import { type EndpointSpec, endpointTools } from "./endpoint";
import { dp, instrument, instrumentId, listing, outputsize } from "./schemas";

const ratingChange = z
  .enum(["Maintains", "Upgrade", "Downgrade", "Initiates", "Reiterates"])
  .optional()
  .describe("Only ratings with this action.");
const symbolListing = { symbol: instrumentId.symbol, ...listing };

export const analysisSpecs: readonly EndpointSpec[] = [
  {
    name: "earnings_estimate",
    path: "/earnings_estimate",
    description:
      "Analyst EPS estimates for the current and next quarter and year: average, low, high, and analyst count.",
    shape: { ...instrument },
    single: true,
  },
  {
    name: "revenue_estimate",
    path: "/revenue_estimate",
    description:
      "Analyst revenue estimates for the current and next quarter and year: average, low, high, and growth.",
    shape: { ...instrument, dp: dp() },
    single: true,
  },
  {
    name: "eps_trend",
    path: "/eps_trend",
    description:
      "How the consensus EPS estimate moved over the last 7, 30, 60, and 90 days, per period.",
    shape: { ...instrument },
    single: true,
  },
  {
    name: "eps_revisions",
    path: "/eps_revisions",
    description:
      "How many analysts revised their EPS estimates up or down in the last 7 and 30 days, per period.",
    shape: { ...instrument },
    single: true,
  },
  {
    name: "growth_estimates",
    path: "/growth_estimates",
    description:
      "Consensus EPS growth estimates for the current and next quarter and year and the next 5 years, with actual past growth.",
    shape: { ...instrument },
    single: true,
  },
  {
    name: "price_target",
    path: "/price_target",
    description: "Analyst price target for a stock: high, low, average, median, and current.",
    shape: { ...symbolListing },
    single: true,
  },
  {
    name: "recommendations",
    path: "/recommendations",
    description:
      "Analyst recommendations summary: counts of strong buy, buy, hold, and sell, plus a numeric rating.",
    shape: { ...symbolListing },
    single: true,
  },
  {
    name: "analyst_ratings_light",
    path: "/analyst_ratings/light",
    description:
      "Snapshot of analyst rating changes from firms worldwide: firm, rating, previous rating, and action.",
    shape: {
      ...instrument,
      rating_change: ratingChange,
      outputsize: outputsize(1000, "Number of ratings (default 30)."),
    },
  },
  {
    name: "analyst_ratings_us_equities",
    path: "/analyst_ratings/us_equities",
    description:
      "Detailed analyst ratings for US stocks: firm, rating, previous rating, price targets, and date.",
    shape: {
      symbol: instrumentId.symbol,
      figi: instrumentId.figi,
      isin: instrumentId.isin,
      cusip: instrumentId.cusip,
      exchange: listing.exchange,
      mic_code: listing.mic_code,
      rating_change: ratingChange,
      outputsize: outputsize(1000, "Number of ratings (default 30)."),
    },
  },
];

export function analysisTools(client: TwelveDataClient, limits: ResponseLimits) {
  return endpointTools(client, limits, analysisSpecs);
}
