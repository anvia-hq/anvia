import type { ToolkitOptions } from "@anvia/core/tool";
import type { UrlSafetyOptions } from "../../internal/url-safety";

/** One tool per Tavily endpoint, named after the endpoint in https://docs.tavily.com. */
export type TavilyToolName =
  | "tavily_search"
  | "tavily_extract"
  | "tavily_crawl"
  | "tavily_map"
  | "tavily_research"
  | "tavily_research_stream"
  | "tavily_research_get"
  | "tavily_feedback"
  | "tavily_usage"
  | "tavily_logs"
  | "tavily_generate_keys"
  | "tavily_deactivate_keys"
  | "tavily_key_info"
  | "tavily_org_usage";

export type TavilyToolsOptions = ToolkitOptions<TavilyToolName> &
  UrlSafetyOptions & {
    apiKey: string;
    /** Tavily API base URL. Default `https://api.tavily.com`. */
    baseUrl?: string | undefined;
    /**
     * Base URL of the Enterprise key-management API (`generate_keys`, `deactivate_keys`,
     * `key_info`). Default `https://api-key-generator.tavily.com`.
     */
    enterpriseBaseUrl?: string | undefined;
    /** Sent as `X-Project-ID` on every request to attribute usage to a project. */
    projectId?: string | undefined;
    /** Sent as `X-Session-Id` on every request to group related calls. */
    sessionId?: string | undefined;
    /** Sent as `X-Human-Id` on every request (an opaque end-user identifier). */
    humanId?: string | undefined;
    /** Maximum response bytes read from the network per request. Default 8_000_000. */
    maxResponseBytes?: number | undefined;
    /** Maximum characters kept per page or result content field. Default 8_000. */
    maxCharsPerResult?: number | undefined;
    /** Maximum total content characters returned by one call. Default 40_000. */
    maxTotalChars?: number | undefined;
    /** Hard cap for the model-supplied crawl and map `limit`. Default 100. */
    maxLimit?: number | undefined;
    /** Maximum serialized size of one tool result; larger results are rejected. Default 100_000. */
    maxOutputChars?: number | undefined;
    /**
     * Per-request timeout. Default depends on the endpoint (30s for most, up to 5 minutes for
     * crawl, map, and streamed research). Also applied as the per-call toolkit timeout.
     */
    timeoutMs?: number | undefined;
    /** Custom fetch implementation (useful for testing). */
    fetch?: typeof globalThis.fetch | undefined;
  };
