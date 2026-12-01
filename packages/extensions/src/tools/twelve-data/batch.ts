import { type AnyTool, createTool } from "@anvia/core/tool";
import { z } from "zod";
import { boundResponse, type ResponseLimits } from "./bound";
import type { TwelveDataClient } from "./client";

const MAX_BATCH_REQUESTS = 20;
const ENTRY_SHARE = 0.4;
const MIN_ENTRY_CHARS = 500;

const ENDPOINTS = new Set([
  "ad",
  "add",
  "adosc",
  "adx",
  "adxr",
  "analyst_ratings/light",
  "analyst_ratings/us_equities",
  "api_usage",
  "apo",
  "aroon",
  "aroonosc",
  "atr",
  "avg",
  "avgprice",
  "balance_sheet",
  "balance_sheet/consolidated",
  "bbands",
  "beta",
  "bonds",
  "bop",
  "cash_flow",
  "cash_flow/consolidated",
  "cci",
  "ceil",
  "cmo",
  "commodities",
  "coppock",
  "correl",
  "countries",
  "cross_listings",
  "crsi",
  "cryptocurrencies",
  "cryptocurrency_exchanges",
  "currency_conversion",
  "dema",
  "direct_holders",
  "div",
  "dividends",
  "dividends_calendar",
  "dpo",
  "dx",
  "earliest_timestamp",
  "earnings",
  "earnings_calendar",
  "earnings_estimate",
  "edgar_filings/archive",
  "ema",
  "eod",
  "eps_revisions",
  "eps_trend",
  "etfs",
  "etfs/family",
  "etfs/list",
  "etfs/type",
  "etfs/world",
  "etfs/world/composition",
  "etfs/world/performance",
  "etfs/world/risk",
  "etfs/world/summary",
  "exchange_rate",
  "exchange_schedule",
  "exchanges",
  "exp",
  "floor",
  "forex_pairs",
  "fund_holders",
  "funds",
  "growth_estimates",
  "heikinashicandles",
  "hlc3",
  "ht_dcperiod",
  "ht_dcphase",
  "ht_phasor",
  "ht_sine",
  "ht_trendline",
  "ht_trendmode",
  "ichimoku",
  "income_statement",
  "income_statement/consolidated",
  "insider_transactions",
  "institutional_holders",
  "instrument_type",
  "intervals",
  "ipo_calendar",
  "kama",
  "keltner",
  "key_executives",
  "kst",
  "linearreg",
  "linearregangle",
  "linearregintercept",
  "linearregslope",
  "ln",
  "log10",
  "logo",
  "ma",
  "macd",
  "macd_slope",
  "macdext",
  "mama",
  "market_cap",
  "market_state",
  "max",
  "maxindex",
  "mcginley_dynamic",
  "medprice",
  "mfi",
  "midpoint",
  "midprice",
  "min",
  "minindex",
  "minmax",
  "minmaxindex",
  "minus_di",
  "minus_dm",
  "mom",
  "money_market_funds/list",
  "money_market_funds/world",
  "mult",
  "mutual_funds/family",
  "mutual_funds/list",
  "mutual_funds/type",
  "mutual_funds/world",
  "mutual_funds/world/composition",
  "mutual_funds/world/performance",
  "mutual_funds/world/purchase_info",
  "mutual_funds/world/ratings",
  "mutual_funds/world/risk",
  "mutual_funds/world/summary",
  "mutual_funds/world/sustainability",
  "natr",
  "obv",
  "percent_b",
  "pivot_points_hl",
  "plus_di",
  "plus_dm",
  "ppo",
  "press_releases",
  "price",
  "price_target",
  "profile",
  "quote",
  "recommendations",
  "revenue_estimate",
  "roc",
  "rocp",
  "rocr",
  "rocr100",
  "rsi",
  "rvol",
  "sar",
  "sarext",
  "sma",
  "splits",
  "splits_calendar",
  "sqrt",
  "statistics",
  "stddev",
  "stoch",
  "stochf",
  "stochrsi",
  "stocks",
  "sub",
  "sum",
  "supertrend",
  "supertrend_heikinashicandles",
  "symbol_search",
  "t3ma",
  "tax_info",
  "technical_indicators",
  "tema",
  "time_series",
  "time_series/cross",
  "trange",
  "trima",
  "tsf",
  "typprice",
  "ultosc",
  "var",
  "vwap",
  "wclprice",
  "willr",
  "wma",
]);

const TEMPLATED_ENDPOINTS = new Set(["last_change", "market_movers", "sanctions"]);

const paramValue = z.union([z.string(), z.number(), z.boolean()]);

function batchInputSchema(limits: ResponseLimits) {
  return z.object({
    requests: z
      .array(
        z.object({
          id: z
            .string()
            .regex(/^[A-Za-z0-9_.-]{1,64}$/)
            .describe("Unique request ID, used as the key of this request in the response."),
          endpoint: z
            .string()
            .min(1)
            .describe(
              "Twelve Data GET endpoint without the query string, e.g. time_series, quote, rsi, market_movers/stocks.",
            ),
          params: z
            .record(z.string(), paramValue)
            .optional()
            .describe(
              "Query parameters of that endpoint, e.g. { symbol: 'AAPL', interval: '1day', outputsize: 5 }. Do not pass apikey.",
            ),
        }),
      )
      .min(1)
      .max(MAX_BATCH_REQUESTS)
      .describe(`Requests to run together (1-${MAX_BATCH_REQUESTS}).`),
    maxPoints: z
      .number()
      .int()
      .min(1)
      .max(limits.maxPointsLimit)
      .optional()
      .describe(
        `Most data points kept per array in each response, newest first (default ${limits.maxPoints}, max ${limits.maxPointsLimit}).`,
      ),
  });
}

type BatchRequest = z.output<ReturnType<typeof batchInputSchema>>["requests"][number];

/**
 * Toolkit policy enforced on every `batch` sub-request. `allowedTools` holds the tool names
 * selected by the toolkit's `include`/`exclude` options; `requiresApproval` resolves a tool
 * name to its per-tool approval requirement.
 */
export type BatchPolicy = {
  allowedTools?: ReadonlySet<string> | undefined;
  requiresApproval?: ((toolName: string) => unknown) | undefined;
};

/** Maps a normalized batch endpoint to the toolkit tool that serves it. */
export function toolNameForEndpoint(endpoint: string): string {
  const [first = "", ...rest] = endpoint.split("/");

  if (TEMPLATED_ENDPOINTS.has(first) && rest.length === 1) {
    if (first === "market_movers") return "market_movers";

    if (first === "last_change") return "last_change";

    return "sanctions";
  }

  if (endpoint.endsWith("/consolidated")) {
    return `${endpoint.slice(0, -"/consolidated".length).replaceAll("/", "_")}_consolidated`;
  }

  return endpoint.replaceAll("/", "_");
}

/** Twelve Data's `/batch` endpoint: several read-only GET requests in one call. */
export function batchTools(
  client: TwelveDataClient,
  limits: ResponseLimits,
  policy: BatchPolicy = {},
): AnyTool[] {
  const allowedTools = policy.allowedTools;
  const approvalFor = policy.requiresApproval;
  const batch = createTool({
    name: "batch",
    description: `Run up to ${MAX_BATCH_REQUESTS} Twelve Data GET requests in one call (POST /batch). Each request is { id, endpoint, params }; the response is keyed by id and one failing request does not affect the others. Credits are charged per sub-request, so the total is the sum of all of them. A sub-request is rejected when its endpoint's tool was excluded from the toolkit with include/exclude, and the batch asks for approval when any sub-request's tool requires it. Responses are shortened to keep the output small.`,
    inputSchema: batchInputSchema(limits),
    requiresApproval: (args) => batchRequiresApproval(args.requests, approvalFor),
    async handler(args, context) {
      const ids = new Set<string>();
      const entries: [string, { url: string }][] = [];

      for (const request of args.requests) {
        if (ids.has(request.id)) throw new Error(`Duplicate batch request id "${request.id}".`);

        ids.add(request.id);
        entries.push([request.id, { url: buildRequestUrl(request, allowedTools) }]);
      }

      const body = Object.fromEntries(entries);

      const payload = await client.request(
        "/batch",
        {},
        { method: "POST", body, abortSignal: context.abortSignal },
      );

      return boundBatch(payload, args.maxPoints ?? limits.maxPoints, limits.maxChars);
    },
  });

  return [batch];
}

/**
 * True when running this batch must ask for approval: any sub-request targets a tool whose
 * own policy requires approval. Unknown endpoints are ignored here; the handler rejects
 * them with an error.
 */
function batchRequiresApproval(
  requests: readonly BatchRequest[],
  approvalFor: ((toolName: string) => unknown) | undefined,
): boolean {
  if (approvalFor === undefined) return false;

  return requests.some((request) => {
    let endpoint: string;

    try {
      endpoint = normalizeEndpoint(request.endpoint);
    } catch {
      return false;
    }

    const requirement = approvalFor(toolNameForEndpoint(endpoint));

    return requirement !== undefined && requirement !== false;
  });
}

function buildRequestUrl(
  request: BatchRequest,
  allowedTools: ReadonlySet<string> | undefined,
): string {
  const endpoint = normalizeEndpoint(request.endpoint);

  if (allowedTools !== undefined && !allowedTools.has(toolNameForEndpoint(endpoint))) {
    throw new Error(
      `Batch request "${request.id}" targets "${endpoint}", whose tool is not in this toolkit (excluded by include/exclude).`,
    );
  }

  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(request.params ?? {})) {
    if (key.toLowerCase() === "apikey") {
      throw new Error("Do not pass apikey in batch params; the configured key is used.");
    }

    query.set(key, String(value));
  }

  const queryString = query.toString();

  return `/${endpoint}${queryString === "" ? "" : `?${queryString}`}`;
}

function normalizeEndpoint(raw: string): string {
  const endpoint = raw.trim().replace(/^\/+/, "");

  if (!/^[a-z0-9_]+(\/[A-Za-z0-9_]+)*$/.test(endpoint)) {
    throw new Error(`Invalid batch endpoint "${raw}".`);
  }

  const [first = "", ...rest] = endpoint.split("/");
  const known = ENDPOINTS.has(endpoint) || (TEMPLATED_ENDPOINTS.has(first) && rest.length === 1);

  if (!known) throw new Error(`Unknown Twelve Data endpoint "${raw}" for batch requests.`);

  return endpoint;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Bounds every sub-response and the total, so one large entry cannot crowd out the others. */
function boundBatch(payload: unknown, maxPoints: number, maxChars: number): unknown {
  if (!isRecord(payload) || !isRecord(payload.data)) {
    return boundResponse(payload, { maxPoints, maxChars });
  }

  const entryChars = Math.max(MIN_ENTRY_CHARS, Math.floor(maxChars * ENTRY_SHARE));
  let remaining = maxChars;
  const entries: [string, unknown][] = [];

  for (const [id, entry] of Object.entries(payload.data)) {
    if (remaining < MIN_ENTRY_CHARS) {
      entries.push([
        id,
        { omitted: true, note: "Output size limit reached; request this ID separately." },
      ]);
      continue;
    }

    const bounded = boundResponse(entry, {
      maxPoints,
      maxChars: Math.min(remaining, entryChars),
    });

    remaining -= (JSON.stringify(bounded) ?? "").length;
    entries.push([id, bounded]);
  }

  return { ...payload, data: Object.fromEntries(entries) };
}
