import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import type { AlphaVantageClient } from "./client";
import {
  dateParam,
  defineAlphaVantageTool,
  limitLists,
  maxItemsParam,
  symbolParam,
} from "./shared";

const equitySymbol = symbolParam("The name of the equity of your choice. For example: symbol=IBM");

const contract = z
  .string()
  .min(1)
  .optional()
  .describe(
    "The US options contract ID you would like to specify. By default, the entire option chain for the symbol is returned.",
  );

const historicalDate = dateParam(
  "Return data for this trading day (YYYY-MM-DD). By default the previous trading session is returned. Any date later than 2008-01-01 is accepted. For example: date=2017-11-15.",
).optional();

const symbolOnly = z.object({ symbol: equitySymbol });
const symbolAndDate = z.object({ symbol: equitySymbol, date: historicalDate });

export function optionsTools(client: AlphaVantageClient): AnyTool[] {
  return [
    defineAlphaVantageTool(client, {
      name: "realtime_options",
      function: "REALTIME_OPTIONS",
      description:
        "REALTIME_OPTIONS: realtime US options chain for an equity, with optional greeks and implied volatility. Premium endpoint.",
      inputSchema: z.object({
        symbol: equitySymbol,
        require_greeks: z
          .boolean()
          .optional()
          .describe(
            "Enable greeks and implied volatility (IV) fields. By default, require_greeks=false.",
          ),
        contract,
        expiration: dateParam(
          "The contract expiration date (YYYY-MM-DD), on or after today. By default contracts across all expiration dates are returned.",
        ).optional(),
        maxItems: maxItemsParam,
      }),
      params: (a) => ({
        symbol: a.symbol,
        require_greeks: a.require_greeks,
        contract: a.contract,
        expiration: a.expiration,
      }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "realtime_put_call_ratio",
      function: "REALTIME_PUT_CALL_RATIO",
      description:
        "REALTIME_PUT_CALL_RATIO: the realtime put-call ratio of an equity's option chain, overall and by expiration, a bullish/bearish sentiment signal.",
      inputSchema: symbolOnly,
      params: (a) => ({ symbol: a.symbol }),
    }),
    defineAlphaVantageTool(client, {
      name: "realtime_volume_open_interest_ratio",
      function: "REALTIME_VOLUME_OPEN_INTEREST_RATIO",
      description:
        "REALTIME_VOLUME_OPEN_INTEREST_RATIO: the realtime volume-to-open-interest ratio of an equity's option chain, overall and by expiration.",
      inputSchema: symbolOnly,
      params: (a) => ({ symbol: a.symbol }),
    }),
    defineAlphaVantageTool(client, {
      name: "historical_options",
      function: "HISTORICAL_OPTIONS",
      description:
        "HISTORICAL_OPTIONS: the historical US options chain (with greeks and implied volatility) for any trading day in the past 15+ years. Premium endpoint.",
      inputSchema: z.object({
        symbol: equitySymbol,
        date: historicalDate,
        contract,
        expiration: dateParam(
          "The contract expiration date (YYYY-MM-DD). By default contracts across all expiration dates are returned.",
        ).optional(),
        maxItems: maxItemsParam,
      }),
      params: (a) => ({
        symbol: a.symbol,
        date: a.date,
        contract: a.contract,
        expiration: a.expiration,
      }),
      shape: (body, a) => limitLists(body, a.maxItems),
    }),
    defineAlphaVantageTool(client, {
      name: "historical_put_call_ratio",
      function: "HISTORICAL_PUT_CALL_RATIO",
      description:
        "HISTORICAL_PUT_CALL_RATIO: the put-call ratio of an equity's option chain on a past trading day.",
      inputSchema: symbolAndDate,
      params: (a) => ({ symbol: a.symbol, date: a.date }),
    }),
    defineAlphaVantageTool(client, {
      name: "historical_volume_open_interest_ratio",
      function: "HISTORICAL_VOLUME_OPEN_INTEREST_RATIO",
      description:
        "HISTORICAL_VOLUME_OPEN_INTEREST_RATIO: the volume-to-open-interest ratio of an equity's option chain on a past trading day.",
      inputSchema: symbolAndDate,
      params: (a) => ({ symbol: a.symbol, date: a.date }),
    }),
  ];
}
