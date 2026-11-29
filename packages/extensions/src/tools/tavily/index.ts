import { createTool, createToolkit, type AnyTool, type Toolkit } from "@anvia/core/tool";
import { z } from "zod";
import { truncateText } from "../../internal/truncate";
import { assertSafeUrl } from "../../internal/url-safety";
import { createTavilyClient, parseResearchStream, scrubValue, type TavilyRequest } from "./client";
import {
  crawlResponseSchema,
  crawlSchema,
  deactivateKeysSchema,
  extractResponseSchema,
  extractSchema,
  feedbackSchema,
  generateKeysSchema,
  keyInfoSchema,
  logsSchema,
  mapResponseSchema,
  mapSchema,
  objectResponseSchema,
  orgUsageSchema,
  researchGetResponseSchema,
  researchGetSchema,
  researchSchema,
  searchResponseSchema,
  searchSchema,
  usageSchema,
} from "./schemas";
import type { TavilyToolName, TavilyToolsOptions } from "./types";

export type { TavilyToolName, TavilyToolsOptions } from "./types";

const DEFAULT_INSTRUCTIONS =
  "Tavily gives web access. Use tavily_search when sources are unknown, tavily_extract when the URL is known, tavily_map before tavily_crawl to learn a site's structure, and tavily_research for a cited report (start it, then poll tavily_research_get with the returned request_id, or use tavily_research_stream to wait for the finished report). Keep result counts, depth, and limits small: every call spends credits.";

const DEFAULT_BASE_URL = "https://api.tavily.com";
const DEFAULT_ENTERPRISE_BASE_URL = "https://api-key-generator.tavily.com";

/** Per-endpoint request timeouts, sized above Tavily's own server-side timeouts. */
const TIMEOUT_MS = {
  default: 30_000,
  extract: 70_000,
  site: 160_000,
  researchStream: 300_000,
} as const;

/**
 * URLs returned by Tavily are checked statically (scheme, literal IPs, host policy) without
 * DNS lookups: Tavily, not this process, fetched them.
 */
const STATIC_CHECK_RESOLVER = async () => [{ address: "93.184.216.34", family: 4 }];

type ContentBudget = {
  readonly truncated: boolean;
  clip(text: string | null | undefined): string | null | undefined;
};

export function tavilyTools(options: TavilyToolsOptions): Toolkit {
  const apiKey = options.apiKey?.trim();

  if (typeof apiKey !== "string" || apiKey.length === 0) {
    throw new TypeError("tavilyTools apiKey must be a non-empty string.");
  }

  const maxResponseBytes = options.maxResponseBytes ?? 8_000_000;
  const maxCharsPerResult = options.maxCharsPerResult ?? 8_000;
  const maxTotalChars = options.maxTotalChars ?? 40_000;
  const maxLimit = options.maxLimit ?? 100;
  const maxOutputChars = options.maxOutputChars ?? 100_000;

  for (const [name, value] of [
    ["maxResponseBytes", maxResponseBytes],
    ["maxCharsPerResult", maxCharsPerResult],
    ["maxTotalChars", maxTotalChars],
    ["maxLimit", maxLimit],
    ["maxOutputChars", maxOutputChars],
  ] as const) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`tavilyTools ${name} must be a positive safe integer.`);
    }
  }

  if (
    options.timeoutMs !== undefined &&
    (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)
  ) {
    throw new RangeError("tavilyTools timeoutMs must be a positive finite number.");
  }

  const trackingHeaders: Record<string, string> = {};

  if (options.projectId !== undefined) trackingHeaders["x-project-id"] = options.projectId;

  if (options.sessionId !== undefined) trackingHeaders["x-session-id"] = options.sessionId;

  if (options.humanId !== undefined) trackingHeaders["x-human-id"] = options.humanId;

  const client = createTavilyClient({
    fetch: options.fetch ?? globalThis.fetch,
    apiKey,
    baseUrl: normalizeBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL, "baseUrl"),
    enterpriseBaseUrl: normalizeBaseUrl(
      options.enterpriseBaseUrl ?? DEFAULT_ENTERPRISE_BASE_URL,
      "enterpriseBaseUrl",
    ),
    headers: trackingHeaders,
    maxBytes: maxResponseBytes,
  });

  const safetyOptions = {
    allowedHosts: options.allowedHosts,
    allowedOrigins: options.allowedOrigins,
    blockedHosts: options.blockedHosts,
    allowPrivateAddresses: options.allowPrivateAddresses,
    resolveAddress: options.resolveAddress,
  };

  const isUrlSafe = async (url: string): Promise<boolean> => {
    try {
      await assertSafeUrl(url, { ...safetyOptions, resolveAddress: STATIC_CHECK_RESOLVER });
      return true;
    } catch {
      return false;
    }
  };

  const filterSafe = async <T>(
    items: readonly T[],
    urlOf: (item: T) => string | null | undefined,
  ): Promise<{ kept: T[]; skipped: number }> => {
    const kept: T[] = [];
    let skipped = 0;

    for (const item of items) {
      const url = urlOf(item);

      if (typeof url === "string" && !(await isUrlSafe(url))) skipped += 1;
      else kept.push(item);
    }

    return { kept, skipped };
  };

  const createBudget = (): ContentBudget => {
    let remaining = maxTotalChars;
    let truncated = false;

    return {
      get truncated() {
        return truncated;
      },
      clip(text) {
        if (typeof text !== "string") return text;

        if (remaining <= 0) {
          truncated ||= text.length > 0;

          return "";
        }

        const result = truncateText(text, Math.min(maxCharsPerResult, remaining));
        remaining -= result.text.length;
        truncated ||= result.truncated;

        return result.text;
      },
    };
  };

  const clipFields = <T extends Record<string, unknown>>(
    item: T,
    fields: readonly string[],
    budget: ContentBudget,
  ): T => {
    const copy: Record<string, unknown> = { ...item };

    for (const field of fields) {
      const value = copy[field];

      if (typeof value === "string") copy[field] = budget.clip(value);
    }

    return copy as T;
  };

  /** Clips a research report (markdown or structured) to the total character budget. */
  const clipReport = (
    content: string | Record<string, unknown> | null | undefined,
  ): { content: unknown; truncated: boolean } => {
    if (typeof content === "string") {
      const result = truncateText(content, maxTotalChars);

      return { content: result.text, truncated: result.truncated };
    }

    if (content === null || content === undefined) return { content, truncated: false };

    const json = JSON.stringify(content);

    if (json.length <= maxTotalChars) return { content, truncated: false };

    return { content: truncateText(json, maxTotalChars).text, truncated: true };
  };

  const finish = (payload: Record<string, unknown>): Record<string, unknown> => {
    const scrubbed = scrubValue(payload, apiKey);

    if (JSON.stringify(scrubbed).length > maxOutputChars) {
      throw new Error(
        `Tavily result exceeds ${maxOutputChars} characters; narrow the request (fewer results, lower limit, or a smaller scope).`,
      );
    }

    return scrubbed;
  };

  const parse = <S extends z.ZodType>(schema: S, data: unknown, endpoint: string): z.infer<S> => {
    const result = schema.safeParse(data);

    if (!result.success) {
      throw new Error(`Tavily ${endpoint} returned an unexpected response shape.`);
    }

    return result.data;
  };

  const request = (
    base: Pick<TavilyRequest, "host" | "method" | "path"> & Partial<TavilyRequest>,
    defaultTimeoutMs: number,
    abortSignal: AbortSignal | undefined,
  ): TavilyRequest => ({
    ...base,
    timeoutMs: options.timeoutMs ?? defaultTimeoutMs,
    abortSignal,
  });

  const tools: AnyTool[] = [];

  tools.push(
    createTool({
      name: "tavily_search",
      description:
        "Tavily Search: real-time web search optimized for AI agents. Returns ranked results with content snippets, and optionally an LLM answer, raw page content, and images.",
      inputSchema: searchSchema,
      handler: async (args, context) => {
        const data = parse(
          searchResponseSchema,
          await client.json(
            request(
              { host: "api", method: "POST", path: "/search", body: args },
              TIMEOUT_MS.default,
              context.abortSignal,
            ),
          ),
          "search",
        );
        const budget = createBudget();
        const answer = budget.clip(data.answer);
        const results = data.results.map((result) =>
          clipFields(result, ["content", "raw_content"], budget),
        );

        const payload: Record<string, unknown> = { ...data, results };

        if (answer !== undefined) payload.answer = answer;

        if (budget.truncated) payload.truncated = true;

        return finish(payload);
      },
    }),
  );

  tools.push(
    createTool({
      name: "tavily_extract",
      description:
        "Tavily Extract: extract clean content from 1-20 URLs. Check both results and failed_results: per-URL failures are reported next to a successful call.",
      inputSchema: extractSchema,
      handler: async (args, context) => {
        for (const url of args.urls) await assertSafeUrl(url, safetyOptions);

        const data = parse(
          extractResponseSchema,
          await client.json(
            request(
              { host: "api", method: "POST", path: "/extract", body: args },
              TIMEOUT_MS.extract,
              context.abortSignal,
            ),
          ),
          "extract",
        );
        const safeResults = await filterSafe(data.results, (result) => result.url);
        const safeFailures = await filterSafe(data.failed_results ?? [], (result) => result.url);
        const budget = createBudget();
        const results = safeResults.kept.map((result) =>
          clipFields(result, ["raw_content"], budget),
        );
        const skipped = safeResults.skipped + safeFailures.skipped;

        const payload: Record<string, unknown> = { ...data, results };

        if (data.failed_results !== undefined && data.failed_results !== null) {
          payload.failed_results = safeFailures.kept;
        }

        if (budget.truncated) payload.truncated = true;

        if (skipped > 0) payload.skippedUnsafeUrls = skipped;

        return finish(payload);
      },
    }),
  );

  tools.push(
    createTool({
      name: "tavily_crawl",
      description:
        "Tavily Crawl: graph-based website traversal with built-in content extraction and intelligent discovery. Use tavily_map first to learn the site's structure.",
      inputSchema: crawlSchema(maxLimit),
      handler: async (args, context) => {
        await assertSafeUrl(args.url, safetyOptions);

        const data = parse(
          crawlResponseSchema,
          await client.json(
            request(
              { host: "api", method: "POST", path: "/crawl", body: args },
              TIMEOUT_MS.site,
              context.abortSignal,
            ),
          ),
          "crawl",
        );
        const safeResults = await filterSafe(data.results, (result) => result.url);
        const budget = createBudget();
        const results = safeResults.kept.map((result) =>
          clipFields(result, ["raw_content"], budget),
        );

        const payload: Record<string, unknown> = { ...data, results };

        if (budget.truncated) payload.truncated = true;

        if (safeResults.skipped > 0) payload.skippedUnsafeUrls = safeResults.skipped;

        return finish(payload);
      },
    }),
  );

  tools.push(
    createTool({
      name: "tavily_map",
      description:
        "Tavily Map: traverse a website like a graph and return the list of URLs it discovers, without page content.",
      inputSchema: mapSchema(maxLimit),
      handler: async (args, context) => {
        await assertSafeUrl(args.url, safetyOptions);

        const data = parse(
          mapResponseSchema,
          await client.json(
            request(
              { host: "api", method: "POST", path: "/map", body: args },
              TIMEOUT_MS.site,
              context.abortSignal,
            ),
          ),
          "map",
        );
        const safeResults = await filterSafe(data.results, (url) => url);
        const results = safeResults.kept.slice(0, args.limit ?? maxLimit);

        const payload: Record<string, unknown> = { ...data, results };

        if (safeResults.skipped > 0) payload.skippedUnsafeUrls = safeResults.skipped;

        return finish(payload);
      },
    }),
  );

  tools.push(
    createTool({
      name: "tavily_research",
      description:
        "Tavily Research (create task): start a research task that searches, analyzes sources, and writes a cited report. Returns a request_id immediately; fetch the report with tavily_research_get.",
      inputSchema: researchSchema,
      handler: async (args, context) =>
        finish(
          parse(
            objectResponseSchema,
            await client.json(
              request(
                { host: "api", method: "POST", path: "/research", body: args },
                TIMEOUT_MS.default,
                context.abortSignal,
              ),
            ),
            "research",
          ),
        ),
    }),
  );

  tools.push(
    createTool({
      name: "tavily_research_stream",
      description:
        "Tavily Research (streaming): run a research task with stream=true and wait for it to finish, returning the report, sources, and the search queries issued. Prefer tavily_research plus tavily_research_get when you do not need to wait.",
      inputSchema: researchSchema,
      handler: async (args, context) => {
        const body = await client.text(
          request(
            { host: "api", method: "POST", path: "/research", body: { ...args, stream: true } },
            TIMEOUT_MS.researchStream,
            context.abortSignal,
          ),
        );
        const summary = parseResearchStream(body);

        if (!summary.completed && summary.content === "") {
          throw new Error("Tavily research stream ended without a report.");
        }

        const report = clipReport(summary.content);

        const payload: Record<string, unknown> = { ...summary, content: report.content };

        if (report.truncated) payload.truncated = true;

        return finish(payload);
      },
    }),
  );

  tools.push(
    createTool({
      name: "tavily_research_get",
      description:
        "Tavily Research (get task): get the status and result of a research task by request_id. While status is pending or in_progress, call again later.",
      inputSchema: researchGetSchema,
      handler: async (args, context) => {
        const query =
          args.include_usage === undefined ? "" : `?include_usage=${args.include_usage}`;
        const data = parse(
          researchGetResponseSchema,
          await client.json(
            request(
              {
                host: "api",
                method: "GET",
                path: `/research/${encodeURIComponent(args.request_id)}${query}`,
              },
              TIMEOUT_MS.default,
              context.abortSignal,
            ),
          ),
          "research get",
        );
        const report = clipReport(data.content);

        const payload: Record<string, unknown> = { ...data };

        if (data.content !== undefined) payload.content = report.content;

        if (report.truncated) payload.truncated = true;

        return finish(payload);
      },
    }),
  );

  tools.push(
    createTool({
      name: "tavily_feedback",
      description:
        "Tavily Feedback (beta): submit feedback on how relevant and useful the results of a search request or session were.",
      inputSchema: feedbackSchema,
      handler: async (args, context) => {
        if (args.request_id === undefined && args.session_id === undefined) {
          throw new Error("tavily_feedback requires a request_id or a session_id.");
        }

        return finish(
          parse(
            objectResponseSchema,
            await client.json(
              request(
                { host: "api", method: "POST", path: "/feedback", body: args },
                TIMEOUT_MS.default,
                context.abortSignal,
              ),
            ),
            "feedback",
          ),
        );
      },
    }),
  );

  tools.push(
    createTool({
      name: "tavily_usage",
      description:
        "Tavily Usage: get credit usage and limits for the configured API key and its account plan.",
      inputSchema: usageSchema,
      handler: async (args, context) =>
        finish(
          parse(
            objectResponseSchema,
            await client.json(
              request(
                {
                  host: "api",
                  method: "GET",
                  path: "/usage",
                  headers:
                    args.project_id === undefined ? undefined : { "x-project-id": args.project_id },
                },
                TIMEOUT_MS.default,
                context.abortSignal,
              ),
            ),
            "usage",
          ),
        ),
    }),
  );

  tools.push(
    createTool({
      name: "tavily_logs",
      description:
        "Tavily Logs (paid plans): per-request usage logs (endpoint, depth, credits, request_id) for your API keys. Never includes request inputs or outputs.",
      inputSchema: logsSchema,
      handler: async (args, context) =>
        finish(
          parse(
            objectResponseSchema,
            await client.json(
              request(
                { host: "api", method: "POST", path: "/logs", body: args },
                TIMEOUT_MS.default,
                context.abortSignal,
              ),
            ),
            "logs",
          ),
        ),
    }),
  );

  tools.push(
    createTool({
      name: "tavily_generate_keys",
      description:
        "Tavily Enterprise: generate one or more API keys with custom limits and expiry. The new keys are returned in the result. Requires approval by default.",
      requiresApproval: true,
      inputSchema: generateKeysSchema,
      handler: async (args, context) =>
        finish(
          parse(
            objectResponseSchema,
            await client.json(
              request(
                { host: "enterprise", method: "POST", path: "/generate-keys", body: args },
                TIMEOUT_MS.default,
                context.abortSignal,
              ),
            ),
            "generate keys",
          ),
        ),
    }),
  );

  tools.push(
    createTool({
      name: "tavily_deactivate_keys",
      description:
        "Tavily Enterprise: deactivate every key generated by a previous tavily_generate_keys call, identified by its request_id. The configured API key itself can never be deactivated through this tool. Requires approval by default.",
      requiresApproval: true,
      inputSchema: deactivateKeysSchema,
      handler: async (args, context) =>
        finish(
          parse(
            objectResponseSchema,
            await client.json(
              request(
                { host: "enterprise", method: "POST", path: "/deactivate-keys", body: args },
                TIMEOUT_MS.default,
                context.abortSignal,
              ),
            ),
            "deactivate keys",
          ),
        ),
    }),
  );

  tools.push(
    createTool({
      name: "tavily_key_info",
      description:
        "Tavily Enterprise: get the name, type, creation and expiry time, and status of the configured API key.",
      inputSchema: keyInfoSchema,
      handler: async (_args, context) =>
        finish(
          parse(
            objectResponseSchema,
            await client.json(
              request(
                { host: "enterprise", method: "GET", path: "/key-info" },
                TIMEOUT_MS.default,
                context.abortSignal,
              ),
            ),
            "key info",
          ),
        ),
    }),
  );

  tools.push(
    createTool({
      name: "tavily_org_usage",
      description:
        "Tavily Enterprise: usage (credits), pay-as-you-go cost, and request counts for every API key in an organization. Needs the organization owner's personal API key.",
      inputSchema: orgUsageSchema,
      handler: async (args, context) =>
        finish(
          parse(
            objectResponseSchema,
            await client.json(
              request(
                { host: "api", method: "POST", path: "/org-usage", body: args },
                TIMEOUT_MS.default,
                context.abortSignal,
              ),
            ),
            "org usage",
          ),
        ),
    }),
  );

  return createToolkit<TavilyToolName>(
    { name: "tavily", tools, instructions: DEFAULT_INSTRUCTIONS },
    options,
  );
}

function normalizeBaseUrl(value: string, name: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    throw new TypeError(`tavilyTools ${name} must be a valid URL.`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new TypeError(`tavilyTools ${name} must be an http(s) URL.`);
  }

  return trimmed;
}
