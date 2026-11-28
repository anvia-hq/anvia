import { createTool, createToolkit, type AnyTool, type Toolkit } from "@anvia/core/tool";
import { z } from "zod";
import { truncateText } from "../../internal/truncate";
import { assertSafeUrl } from "../../internal/url-safety";
import type { WebCrawlOptions, WebCrawlToolName } from "./types";

export {
  firecrawlCrawl,
  jinaCrawl,
  type FirecrawlCrawlProviderOptions,
  type JinaCrawlProviderOptions,
} from "./providers";
export type {
  WebCrawlOptions,
  WebCrawlPage,
  WebCrawlProvider,
  WebCrawlRequest,
  WebCrawlResponse,
  WebCrawlToolName,
  WebExtractRequest,
  WebExtractResponse,
  WebExtractResult,
  WebMapRequest,
  WebMapResponse,
} from "./types";

const DEFAULT_INSTRUCTIONS =
  "Use the site map tool to discover a site's URLs, the crawl tool to read several linked pages, and the extract tool to pull structured data from known URLs. Keep page and depth limits small, and prefer the web fetch tool for a single page.";

/**
 * URLs returned by a provider are checked statically (scheme, literal IPs, host policy) without
 * DNS lookups: the provider, not this process, fetches them.
 */
const STATIC_CHECK_RESOLVER = async () => [{ address: "93.184.216.34", family: 4 }];

export function webCrawl(options: WebCrawlOptions): Toolkit {
  const { provider } = options;
  const maxPages = options.maxPages ?? 10;
  const maxPagesLimit = options.maxPagesLimit ?? Math.max(50, maxPages);
  const maxDepth = options.maxDepth ?? 2;
  const maxDepthLimit = options.maxDepthLimit ?? Math.max(5, maxDepth);
  const mapLimit = options.mapLimit ?? 100;
  const mapLimitLimit = options.mapLimitLimit ?? Math.max(1000, mapLimit);
  const maxExtractUrls = options.maxExtractUrls ?? 5;
  const maxCharsPerPage = options.maxCharsPerPage ?? 8_000;
  const maxTotalChars = options.maxTotalChars ?? 40_000;

  for (const [name, value] of [
    ["maxPages", maxPages],
    ["maxDepthLimit", maxDepthLimit],
    ["mapLimit", mapLimit],
    ["maxExtractUrls", maxExtractUrls],
    ["maxCharsPerPage", maxCharsPerPage],
    ["maxTotalChars", maxTotalChars],
  ] as const) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`webCrawl ${name} must be a positive safe integer.`);
    }
  }

  if (!Number.isSafeInteger(maxDepth) || maxDepth < 0 || maxDepth > maxDepthLimit) {
    throw new RangeError("webCrawl maxDepth must be an integer between 0 and maxDepthLimit.");
  }

  if (!Number.isSafeInteger(maxPagesLimit) || maxPagesLimit < maxPages) {
    throw new RangeError("webCrawl maxPagesLimit must be >= maxPages.");
  }

  if (!Number.isSafeInteger(mapLimitLimit) || mapLimitLimit < mapLimit) {
    throw new RangeError("webCrawl mapLimitLimit must be >= mapLimit.");
  }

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

  const tools: AnyTool[] = [];

  if (provider.crawl !== undefined) {
    const providerCrawl = provider.crawl.bind(provider);

    tools.push(
      createTool({
        name: "crawl",
        description: `Crawl a website from a start URL using ${provider.name} and return page contents.`,
        inputSchema: z.object({
          url: z.string().min(1).describe("Start http(s) URL."),
          maxPages: z
            .number()
            .int()
            .min(1)
            .max(maxPagesLimit)
            .optional()
            .describe(`Pages to fetch (default ${maxPages}, max ${maxPagesLimit}).`),
          maxDepth: z
            .number()
            .int()
            .min(0)
            .max(maxDepthLimit)
            .optional()
            .describe(`Link depth from the start URL (default ${maxDepth}, max ${maxDepthLimit}).`),
          includePaths: z.array(z.string()).optional().describe("Only crawl these path prefixes."),
          excludePaths: z.array(z.string()).optional().describe("Skip these path prefixes."),
        }),
        handler: async (args, context) => {
          await assertSafeUrl(args.url, safetyOptions);

          const pageLimit = args.maxPages ?? maxPages;
          const response = await providerCrawl({
            url: args.url,
            maxPages: pageLimit,
            maxDepth: args.maxDepth ?? maxDepth,
            includePaths: args.includePaths,
            excludePaths: args.excludePaths,
            abortSignal: context.abortSignal,
          });

          let remaining = maxTotalChars;
          let truncated = false;
          let skipped = 0;
          const pages: Record<string, unknown>[] = [];

          for (const page of response.pages.slice(0, pageLimit)) {
            if (!(await isUrlSafe(page.url))) {
              skipped += 1;
              continue;
            }

            if (remaining <= 0) {
              truncated = true;
              continue;
            }

            const { text, truncated: pageTruncated } = truncateText(
              page.content,
              Math.min(maxCharsPerPage, remaining),
            );
            remaining -= text.length;
            truncated ||= pageTruncated;

            const entry: Record<string, unknown> = { url: page.url, content: text };

            if (page.title !== undefined) entry.title = page.title;

            pages.push(entry);
          }

          const payload: Record<string, unknown> = {
            provider: provider.name,
            url: args.url,
            pageCount: pages.length,
            truncated,
            pages,
          };

          if (skipped > 0) payload.skippedUnsafeUrls = skipped;

          return payload;
        },
      }),
    );
  }

  if (provider.map !== undefined) {
    const providerMap = provider.map.bind(provider);

    tools.push(
      createTool({
        name: "map_site",
        description: `List the URLs of a website using ${provider.name}, optionally filtered by a search term.`,
        inputSchema: z.object({
          url: z.string().min(1).describe("Site http(s) URL."),
          search: z.string().min(1).optional().describe("Only return URLs relevant to this term."),
          limit: z
            .number()
            .int()
            .min(1)
            .max(mapLimitLimit)
            .optional()
            .describe(`URLs to return (default ${mapLimit}, max ${mapLimitLimit}).`),
        }),
        handler: async (args, context) => {
          await assertSafeUrl(args.url, safetyOptions);

          const limit = args.limit ?? mapLimit;
          const response = await providerMap({
            url: args.url,
            limit,
            search: args.search,
            abortSignal: context.abortSignal,
          });
          const urls: string[] = [];

          for (const url of response.urls) {
            if (urls.length >= limit) break;

            if (await isUrlSafe(url)) urls.push(url);
          }

          return { provider: provider.name, url: args.url, count: urls.length, urls };
        },
      }),
    );
  }

  if (provider.extract !== undefined) {
    const providerExtract = provider.extract.bind(provider);

    tools.push(
      createTool({
        name: "extract",
        description: `Extract structured data from web pages using ${provider.name}, guided by a prompt and/or a JSON Schema.`,
        inputSchema: z.object({
          urls: z
            .array(z.string().min(1))
            .min(1)
            .max(maxExtractUrls)
            .describe(`Page http(s) URLs (max ${maxExtractUrls}).`),
          prompt: z.string().min(1).optional().describe("What to extract."),
          schema: z
            .record(z.string(), z.unknown())
            .optional()
            .describe("JSON Schema describing the output shape."),
        }),
        handler: async (args, context) => {
          if (args.prompt === undefined && args.schema === undefined) {
            throw new Error("extract requires a prompt or a schema.");
          }

          for (const url of args.urls) await assertSafeUrl(url, safetyOptions);

          const response = await providerExtract({
            urls: args.urls,
            prompt: args.prompt,
            schema: args.schema,
            abortSignal: context.abortSignal,
          });
          const requested = new Set(args.urls);
          const results = response.results
            .filter((result) => requested.has(result.url))
            .map((result) => ({ url: result.url, data: result.data }));

          if (JSON.stringify(results).length > maxTotalChars) {
            throw new Error(
              `Extraction result exceeds ${maxTotalChars} characters; narrow the prompt or schema.`,
            );
          }

          return { provider: provider.name, results };
        },
      }),
    );
  }

  if (tools.length === 0) {
    throw new TypeError("webCrawl provider must implement at least one of crawl, map, or extract.");
  }

  return createToolkit<WebCrawlToolName>(
    { name: "web-crawl", tools, instructions: DEFAULT_INSTRUCTIONS },
    options,
  );
}
