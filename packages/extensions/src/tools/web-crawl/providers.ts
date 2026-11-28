import { z } from "zod";
import { providerFetchJson } from "../../internal/provider-fetch";
import { parseHttpUrl } from "../../internal/url-safety";
import type { WebCrawlPage, WebCrawlProvider } from "./types";

type FetchLike = typeof globalThis.fetch;

const MAX_PROVIDER_RESPONSE_BYTES = 8_000_000;

export type FirecrawlCrawlProviderOptions = {
  apiKey: string;
  baseUrl?: string | undefined;
  /** Delay between crawl status polls. Default 2000. */
  pollIntervalMs?: number | undefined;
  /** Maximum time to wait for a crawl; partial results are returned after it. Default 60_000. */
  maxWaitMs?: number | undefined;
  timeoutMs?: number | undefined;
  fetch?: FetchLike | undefined;
};

export type JinaCrawlProviderOptions = {
  apiKey?: string | undefined;
  baseUrl?: string | undefined;
  timeoutMs?: number | undefined;
  fetch?: FetchLike | undefined;
};

const firecrawlStartSchema = z.object({ id: z.string() });
const firecrawlStatusSchema = z.object({
  status: z.string(),
  data: z
    .array(
      z.object({
        markdown: z.string().nullish(),
        metadata: z
          .object({
            title: z.string().nullish(),
            sourceURL: z.string().nullish(),
            url: z.string().nullish(),
          })
          .nullish(),
      }),
    )
    .nullish(),
});
const firecrawlMapSchema = z.object({ links: z.array(z.string()).nullish() });
const firecrawlScrapeSchema = z.object({
  data: z.object({ json: z.unknown().optional() }).nullish(),
});

const jinaReaderSchema = z.object({
  data: z.object({
    title: z.string().nullish(),
    url: z.string().nullish(),
    content: z.string().nullish(),
    links: z
      .union([z.record(z.string(), z.string()), z.array(z.tuple([z.string(), z.string()]))])
      .nullish(),
  }),
});

export function firecrawlCrawl(options: FirecrawlCrawlProviderOptions): WebCrawlProvider {
  const apiKey = assertNonEmpty(options.apiKey, "Firecrawl apiKey");
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? "https://api.firecrawl.dev/v1");
  const timeoutMs = validatePositive(options.timeoutMs ?? 30_000, "timeoutMs");
  const pollIntervalMs = nonNegative(options.pollIntervalMs ?? 2_000, "pollIntervalMs");
  const maxWaitMs = nonNegative(options.maxWaitMs ?? 60_000, "maxWaitMs");
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const headers = { "content-type": "application/json", authorization: `Bearer ${apiKey}` };

  const call = (
    path: string,
    method: "GET" | "POST" | "DELETE",
    body: unknown,
    abortSignal: AbortSignal | undefined,
  ): Promise<unknown> =>
    providerFetchJson({
      fetch: fetchImpl,
      url: `${baseUrl}${path}`,
      method,
      headers,
      body,
      label: "Firecrawl",
      timeoutMs,
      maxBytes: MAX_PROVIDER_RESPONSE_BYTES,
      abortSignal,
      secrets: [apiKey],
    });

  return {
    name: "firecrawl",
    async crawl({ url, maxPages, maxDepth, includePaths, excludePaths, abortSignal }) {
      const body: Record<string, unknown> = {
        url,
        limit: maxPages,
        maxDepth,
        scrapeOptions: { formats: ["markdown"] },
      };

      if (includePaths !== undefined) body.includePaths = [...includePaths];

      if (excludePaths !== undefined) body.excludePaths = [...excludePaths];

      const { id } = firecrawlStartSchema.parse(await call("/crawl", "POST", body, abortSignal));
      const deadline = Date.now() + maxWaitMs;
      const statusPath = `/crawl/${encodeURIComponent(id)}`;

      while (true) {
        const status = firecrawlStatusSchema.parse(
          await call(statusPath, "GET", undefined, abortSignal),
        );
        const finished = status.status === "completed";

        if (status.status === "failed" || status.status === "cancelled") {
          throw new Error(`Firecrawl crawl ${status.status}.`);
        }

        if (finished || Date.now() >= deadline) {
          if (!finished) {
            await call(statusPath, "DELETE", undefined, undefined).catch(() => undefined);
          }

          const pages: WebCrawlPage[] = [];

          for (const item of status.data ?? []) {
            const pageUrl = item.metadata?.sourceURL ?? item.metadata?.url;

            if (!pageUrl) continue;

            pages.push({
              url: pageUrl,
              title: item.metadata?.title ?? undefined,
              content: item.markdown ?? "",
            });
          }

          return { pages: pages.slice(0, maxPages) };
        }

        await sleep(pollIntervalMs, abortSignal);
      }
    },
    async map({ url, limit, search, abortSignal }) {
      const body: Record<string, unknown> = { url, limit };

      if (search !== undefined) body.search = search;

      const payload = firecrawlMapSchema.parse(await call("/map", "POST", body, abortSignal));

      return { urls: (payload.links ?? []).slice(0, limit) };
    },
    async extract({ urls, prompt, schema, abortSignal }) {
      const results: { url: string; data: unknown }[] = [];

      for (const url of urls) {
        const jsonOptions: Record<string, unknown> = {};

        if (prompt !== undefined) jsonOptions.prompt = prompt;

        if (schema !== undefined) jsonOptions.schema = schema;

        const payload = firecrawlScrapeSchema.parse(
          await call("/scrape", "POST", { url, formats: ["json"], jsonOptions }, abortSignal),
        );

        results.push({ url, data: payload.data?.json ?? null });
      }

      return { results };
    },
  };
}

/**
 * Jina Reader crawl. The reader fetches one page at a time, so `crawl` walks same-origin
 * links breadth-first (up to `maxPages` / `maxDepth`). Jina offers no site map or structured
 * extraction, so only the `crawl` tool is available with this provider.
 */
export function jinaCrawl(options: JinaCrawlProviderOptions = {}): WebCrawlProvider {
  const apiKey =
    options.apiKey === undefined ? undefined : assertNonEmpty(options.apiKey, "Jina apiKey");
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? "https://r.jina.ai");
  const timeoutMs = validatePositive(options.timeoutMs ?? 30_000, "timeoutMs");
  const fetchImpl = options.fetch ?? globalThis.fetch;

  const read = async (url: string, abortSignal: AbortSignal | undefined) => {
    const headers: Record<string, string> = {
      accept: "application/json",
      "x-with-links-summary": "true",
    };

    if (apiKey !== undefined) headers.authorization = `Bearer ${apiKey}`;

    const json = await providerFetchJson({
      fetch: fetchImpl,
      url: `${baseUrl}/${url}`,
      method: "GET",
      headers,
      label: "Jina",
      timeoutMs,
      maxBytes: MAX_PROVIDER_RESPONSE_BYTES,
      abortSignal,
      secrets: apiKey === undefined ? [] : [apiKey],
    });

    return jinaReaderSchema.parse(json).data;
  };

  return {
    name: "jina",
    async crawl({ url, maxPages, maxDepth, includePaths, excludePaths, abortSignal }) {
      const start = parseHttpUrl(url);
      start.hash = "";
      const seen = new Set<string>([start.toString()]);
      let frontier: URL[] = [start];
      const pages: WebCrawlPage[] = [];

      for (let depth = 0; depth <= maxDepth && frontier.length > 0; depth++) {
        const next: URL[] = [];

        for (const current of frontier) {
          if (pages.length >= maxPages) return { pages };

          const data = await read(current.toString(), abortSignal);

          pages.push({
            url: data.url ?? current.toString(),
            title: data.title ?? undefined,
            content: data.content ?? "",
          });

          if (depth === maxDepth) continue;

          const links = Array.isArray(data.links)
            ? data.links.map(([, href]) => href)
            : Object.values(data.links ?? {});

          for (const href of links) {
            let link: URL;
            try {
              link = parseHttpUrl(new URL(href, current).toString());
            } catch {
              continue;
            }

            link.hash = "";

            if (link.origin !== start.origin || seen.has(link.toString())) continue;

            if (!pathAllowed(link.pathname, includePaths, excludePaths)) continue;

            seen.add(link.toString());
            next.push(link);
          }
        }

        frontier = next;
      }

      return { pages };
    },
  };
}

function pathAllowed(
  pathname: string,
  include: readonly string[] | undefined,
  exclude: readonly string[] | undefined,
): boolean {
  if (exclude?.some((prefix) => pathname.startsWith(prefix))) return false;

  if (include !== undefined && include.length > 0) {
    return include.some((prefix) => pathname.startsWith(prefix));
  }

  return true;
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error("Aborted."));
      return;
    }

    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new Error("Aborted."));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function assertNonEmpty(value: string, label: string): string {
  const trimmed = value.trim();

  if (trimmed.length === 0) throw new TypeError(`${label} must not be empty.`);

  return trimmed;
}

function normalizeBaseUrl(rawUrl: string): string {
  return parseHttpUrl(rawUrl).toString().replace(/\/+$/, "");
}

function validatePositive(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`Crawl provider ${name} must be a positive finite number.`);
  }

  return value;
}

function nonNegative(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`Crawl provider ${name} must be a non-negative finite number.`);
  }

  return value;
}
