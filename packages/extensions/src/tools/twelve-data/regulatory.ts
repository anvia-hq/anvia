import { z } from "zod";
import type { ResponseLimits } from "./bound";
import type { TwelveDataClient } from "./client";
import { type EndpointSpec, endpointTools } from "./endpoint";
import { date, instrument, instrumentId, listing, page } from "./schemas";

export const regulatorySpecs: readonly EndpointSpec[] = [
  {
    name: "insider_transactions",
    path: "/insider_transactions",
    description:
      "Trades by company insiders (executives, directors): who, when, shares, price, and transaction type.",
    shape: { ...instrument },
  },
  {
    name: "institutional_holders",
    path: "/institutional_holders",
    description:
      "Institutional investors (pension funds, banks, asset managers) holding a stock, with shares, value, and percent held.",
    shape: { ...instrument },
  },
  {
    name: "fund_holders",
    path: "/fund_holders",
    description: "Mutual funds holding a stock, with shares, value, and percent held.",
    shape: { ...instrument },
  },
  {
    name: "direct_holders",
    path: "/direct_holders",
    description: "Holders listed directly in the company's share registry, with shares held.",
    shape: { ...instrument },
  },
  {
    name: "tax_info",
    path: "/tax_info",
    description: "Tax information for an instrument: applicable tax rates and tax codes.",
    shape: {
      symbol: instrumentId.symbol,
      isin: instrumentId.isin,
      figi: instrumentId.figi,
      cusip: instrumentId.cusip,
      exchange: listing.exchange,
      mic_code: listing.mic_code,
    },
    single: true,
  },
  {
    name: "edgar_filings_archive",
    path: "/edgar_filings/archive",
    description:
      "SEC EDGAR filings (forms and exhibits) of a company, filterable by form type and filing date.",
    shape: {
      ...instrument,
      form_type: z.string().min(1).optional().describe("Form type, e.g. `8-K`, `10-K`, `EX-1.1`."),
      filled_from: date("Filed on or after this date, `YYYY-MM-DD`."),
      filled_to: date("Filed on or before this date, `YYYY-MM-DD`."),
      page,
      page_size: z.number().int().min(1).optional().describe("Filings per page (default 10)."),
    },
  },
  {
    name: "sanctions",
    path: "/sanctions/{source}",
    description:
      "Entities on a sanctions list: individuals, companies, and vessels. The lists are large, so only the first items are returned.",
    shape: {
      source: z.enum(["ofac", "uk", "eu", "au"]).describe("Sanctions authority."),
    },
  },
];

export function regulatoryTools(client: TwelveDataClient, limits: ResponseLimits) {
  return endpointTools(client, limits, regulatorySpecs);
}
