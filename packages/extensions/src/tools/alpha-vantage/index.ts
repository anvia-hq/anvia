import { type AnyTool, createToolkit, type Toolkit, type ToolkitOptions } from "@anvia/core/tool";
import { createAlphaVantageClient, type AlphaVantageClient } from "./client";
import { commodityTools } from "./commodities";
import { currencyTools } from "./currencies";
import { economicTools } from "./economic";
import { fundamentalTools } from "./fundamentals";
import { technicalIndicatorTools } from "./indicators";
import { indexTools } from "./indices";
import { intelligenceTools } from "./intelligence";
import { optionsTools } from "./options";
import { stockTools } from "./stocks";

export { createAlphaVantageClient } from "./client";
export type {
  AlphaVantageClient,
  AlphaVantageClientOptions,
  AlphaVantageCsvTable,
  AlphaVantageParams,
  AlphaVantageRequestOptions,
} from "./client";

export type AlphaVantageOptions = ToolkitOptions & {
  /** Alpha Vantage API key. Added to every request and scrubbed from errors; never returned in results. */
  apiKey: string;
  /** Override the API origin (default `https://www.alphavantage.co`). Useful for tests and proxies. */
  baseUrl?: string | undefined;
  /** Maximum characters of JSON returned per tool call. Default 24_000. */
  maxChars?: number | undefined;
  /** Maximum response bytes read from the network per request. Default 10_000_000. */
  maxBytes?: number | undefined;
  /** Custom fetch implementation (useful for testing). */
  fetch?: typeof globalThis.fetch | undefined;
};

const DEFAULT_INSTRUCTIONS =
  "Use the Alpha Vantage tools for market data: each tool maps to one Alpha Vantage API function and uses the parameter names from its documentation. Prefer compact output sizes and small maxPoints/maxItems/maxRows values, and use symbol_search to resolve a company name to a ticker. Rate limits and premium-only endpoints are reported as errors; do not retry immediately.";

export function alphaVantage(options: AlphaVantageOptions): Toolkit {
  const { apiKey, baseUrl, maxChars, maxBytes, fetch, ...toolkitOptions } = options;
  const client = createAlphaVantageClient({
    apiKey,
    baseUrl,
    maxChars,
    maxBytes,
    fetch,
    timeoutMs: options.timeoutMs,
  });

  return createToolkit(
    {
      name: "alpha-vantage",
      tools: alphaVantageTools(client),
      instructions: DEFAULT_INSTRUCTIONS,
    },
    toolkitOptions,
  );
}

function alphaVantageTools(client: AlphaVantageClient): AnyTool[] {
  return [
    ...stockTools(client),
    ...indexTools(client),
    ...optionsTools(client),
    ...intelligenceTools(client),
    ...fundamentalTools(client),
    ...currencyTools(client),
    ...commodityTools(client),
    ...economicTools(client),
    ...technicalIndicatorTools(client),
  ];
}
