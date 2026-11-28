import type { ToolkitOptions } from "@anvia/core/tool";
import type { UrlSafetyOptions } from "../../internal/url-safety";

export type WebCrawlPage = {
  url: string;
  title?: string | undefined;
  /** Page content, typically markdown. */
  content: string;
};

export type WebCrawlRequest = {
  url: string;
  maxPages: number;
  maxDepth: number;
  includePaths?: readonly string[] | undefined;
  excludePaths?: readonly string[] | undefined;
  abortSignal?: AbortSignal | undefined;
};

export type WebCrawlResponse = {
  pages: readonly WebCrawlPage[];
};

export type WebMapRequest = {
  url: string;
  limit: number;
  search?: string | undefined;
  abortSignal?: AbortSignal | undefined;
};

export type WebMapResponse = {
  urls: readonly string[];
};

export type WebExtractRequest = {
  urls: readonly string[];
  prompt?: string | undefined;
  /** JSON Schema describing the desired output shape. */
  schema?: Record<string, unknown> | undefined;
  abortSignal?: AbortSignal | undefined;
};

export type WebExtractResult = {
  url: string;
  data: unknown;
};

export type WebExtractResponse = {
  results: readonly WebExtractResult[];
};

/**
 * A crawl backend. Every capability is optional: the toolkit only exposes the tools
 * (`crawl`, `map_site`, `extract`) the provider implements.
 */
export interface WebCrawlProvider {
  readonly name: string;
  crawl?(request: WebCrawlRequest): Promise<WebCrawlResponse>;
  map?(request: WebMapRequest): Promise<WebMapResponse>;
  extract?(request: WebExtractRequest): Promise<WebExtractResponse>;
}

export type WebCrawlToolName = "crawl" | "map_site" | "extract";

export type WebCrawlOptions = ToolkitOptions<WebCrawlToolName> &
  UrlSafetyOptions & {
    provider: WebCrawlProvider;
    /** Default pages per crawl. Default 10. */
    maxPages?: number | undefined;
    /** Hard cap for model-supplied maxPages. Default 50. */
    maxPagesLimit?: number | undefined;
    /** Default crawl depth. Default 2. */
    maxDepth?: number | undefined;
    /** Hard cap for model-supplied maxDepth. Default 5. */
    maxDepthLimit?: number | undefined;
    /** Default URLs returned by map_site. Default 100. */
    mapLimit?: number | undefined;
    /** Hard cap for model-supplied map limit. Default 1000. */
    mapLimitLimit?: number | undefined;
    /** Maximum URLs per extract call. Default 5. */
    maxExtractUrls?: number | undefined;
    /** Maximum characters kept per crawled page. Default 8_000. */
    maxCharsPerPage?: number | undefined;
    /** Maximum total content characters returned by one call. Default 40_000. */
    maxTotalChars?: number | undefined;
  };
