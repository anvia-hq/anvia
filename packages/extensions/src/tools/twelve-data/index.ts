import { type AnyTool, createToolkit, type Toolkit, type ToolkitOptions } from "@anvia/core/tool";
import { accountTools } from "./account";
import { analysisTools } from "./analysis";
import { batchTools } from "./batch";
import type { ResponseLimits } from "./bound";
import { createTwelveDataClient } from "./client";
import { coreDataTools } from "./core-data";
import { fundamentalsTools } from "./fundamentals";
import { fundTools } from "./funds";
import { referenceDataTools } from "./reference-data";
import { regulatoryTools } from "./regulatory";
import { technicalIndicatorTools } from "./technical-indicators";

export {
  createTwelveDataClient,
  TwelveDataError,
  type TwelveDataClient,
  type TwelveDataClientOptions,
  type TwelveDataParams,
  type TwelveDataRequestOptions,
} from "./client";
export type { ResponseLimits, TruncatedList } from "./bound";

export type TwelveDataOptions = ToolkitOptions & {
  /** Twelve Data API key. Sent in the `Authorization` header; never included in tool results or errors. */
  apiKey: string;
  /** Override the API origin (useful for tests). Defaults to `https://api.twelvedata.com`. */
  baseUrl?: string | undefined;
  /** Default number of items kept per list in a response. Default 100. */
  maxPoints?: number | undefined;
  /** Largest `maxPoints` a single call may request. Default `max(1000, maxPoints)`. */
  maxPointsLimit?: number | undefined;
  /** Maximum serialized characters returned per call. Default 40_000. */
  maxChars?: number | undefined;
  /** Maximum response bytes read from the network per request. Default 2_000_000. */
  maxResponseBytes?: number | undefined;
  /** Custom fetch implementation (useful for testing). */
  fetch?: typeof globalThis.fetch | undefined;
};

const DEFAULT_INSTRUCTIONS =
  "Use the Twelve Data tools for read-only financial market data. Find the right symbol with the search and catalog tools before fetching prices, history, fundamentals, or analyst data; never guess a symbol. Every call spends API credits against a per-minute limit: ask for only the data you need, keep windows small with outputsize, date ranges, or maxPoints, and when a rate-limit error comes back wait before retrying. Some data needs a higher plan; report that to the user instead of retrying.";

export function twelveData(options: TwelveDataOptions): Toolkit {
  const maxPoints = options.maxPoints ?? 100;
  const maxPointsLimit = options.maxPointsLimit ?? Math.max(1000, maxPoints);
  const maxChars = options.maxChars ?? 40_000;

  if (!Number.isSafeInteger(maxPoints) || maxPoints <= 0) {
    throw new RangeError("twelveData maxPoints must be a positive safe integer.");
  }

  if (!Number.isSafeInteger(maxPointsLimit) || maxPointsLimit < maxPoints) {
    throw new RangeError("twelveData maxPointsLimit must be >= maxPoints.");
  }

  if (!Number.isSafeInteger(maxChars) || maxChars <= 0) {
    throw new RangeError("twelveData maxChars must be a positive safe integer.");
  }

  const client = createTwelveDataClient({
    apiKey: options.apiKey,
    baseUrl: options.baseUrl,
    fetch: options.fetch,
    timeoutMs: options.timeoutMs,
    maxBytes: options.maxResponseBytes,
  });
  const limits: ResponseLimits = { maxPoints, maxPointsLimit, maxChars };

  const tools: AnyTool[] = [
    ...referenceDataTools(client, limits),
    ...coreDataTools(client, limits),
    ...fundamentalsTools(client, limits),
    ...analysisTools(client, limits),
    ...regulatoryTools(client, limits),
    ...fundTools(client, limits),
    ...technicalIndicatorTools(client, limits),
    ...batchTools(client, limits),
    ...accountTools(client),
  ];

  return createToolkit({ name: "twelve-data", tools, instructions: DEFAULT_INSTRUCTIONS }, options);
}
