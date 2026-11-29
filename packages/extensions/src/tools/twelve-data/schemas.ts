import { z } from "zod";

/** Parameter fragments shared by the endpoint tools. Names and meanings follow the Twelve Data docs. */

export const INTERVALS = [
  "1min",
  "5min",
  "15min",
  "30min",
  "45min",
  "1h",
  "2h",
  "4h",
  "8h",
  "1day",
  "1week",
  "1month",
] as const;

export const INSTRUMENT_TYPES = [
  "American Depositary Receipt",
  "Bond",
  "Bond Fund",
  "Closed-end Fund",
  "Common Stock",
  "Depositary Receipt",
  "Digital Currency",
  "ETF",
  "Exchange-Traded Note",
  "Global Depositary Receipt",
  "Limited Partnership",
  "Mutual Fund",
  "Physical Currency",
  "Preferred Stock",
  "REIT",
  "Right",
  "Structured Product",
  "Trust",
  "Unit",
  "Warrant",
] as const;

const text = (description: string) => z.string().min(1).optional().describe(description);

export const interval = z.enum(INTERVALS).describe("Interval between two consecutive data points.");

export const instrumentType = z
  .enum(INSTRUMENT_TYPES)
  .optional()
  .describe("Asset class of the instrument; use it to disambiguate a symbol.");

export const dp = (description = "Decimal places for floating values (0-11).") =>
  z.number().int().min(0).max(11).optional().describe(description);

export const page = z.number().int().min(1).optional().describe("Page number of the results.");

export const outputsize = (max: number, description = "Number of records to return.") =>
  z.number().int().min(1).max(max).optional().describe(`${description} Range 1-${max}.`);

export const showPlan = z
  .boolean()
  .optional()
  .describe("Add which plan each symbol is available on.");

export const timezone = text(
  "Timezone of the returned datetimes: `Exchange`, `UTC`, or an IANA name such as `America/New_York`. Applies to intraday data only.",
);

export const date = (description: string) => text(description);

/** Identifiers that pick one instrument. Provide `symbol`, or one of the alternatives. */
export const instrumentId = {
  symbol: text("Ticker symbol, e.g. `AAPL`. Use a dot for share classes, e.g. `BRK.B`."),
  figi: text("Look up by FIGI (Financial Instrument Global Identifier)."),
  isin: text("Look up by ISIN."),
  cusip: text("Look up by CUSIP."),
};

/** Filters that disambiguate a symbol traded in several places. */
export const listing = {
  exchange: text("Exchange where the instrument trades, e.g. `NASDAQ`."),
  mic_code: text("Market Identifier Code (ISO 10383), e.g. `XNAS`."),
  country: text("Country name or alpha code, e.g. `United States` or `US`."),
};

export const instrument = { ...instrumentId, ...listing };

/** Identifiers used by the fund `world` endpoints (no exchange filter). */
export const fundId = {
  symbol: text("Fund ticker symbol."),
  figi: text("Look up by FIGI."),
  isin: text("Look up by ISIN."),
  cusip: text("Look up by CUSIP."),
  country: text("Country name or alpha code, e.g. `United States` or `US`."),
  dp: dp(),
};

export const period = z
  .enum(["annual", "quarterly"])
  .optional()
  .describe("Reporting period. Default `annual`.");

export const datedRange = {
  start_date: date("Return records on or after this date (`YYYY-MM-DD`)."),
  end_date: date("Return records on or before this date (`YYYY-MM-DD`)."),
};
