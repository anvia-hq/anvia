import { createTool, createToolkit, type Toolkit, type ToolkitOptions } from "@anvia/core/tool";
import { z } from "zod";
import { providerFetchJson } from "../../internal/provider-fetch";
import { truncateText } from "../../internal/truncate";
import { parseHttpUrl } from "../../internal/url-safety";

export type WikipediaToolName = "wikipedia_search" | "wikipedia_page";

export type WikipediaOptions = ToolkitOptions<WikipediaToolName> & {
  /** Wikipedia language edition, e.g. `"en"`, `"id"`, `"de"`. Default `"en"`. */
  language?: string | undefined;
  /** Override the wiki origin (for tests and mirrors). Default `https://<language>.wikipedia.org`. */
  baseUrl?: string | undefined;
  /** Default number of search results. Default 5. */
  maxResults?: number | undefined;
  /** Largest `limit` a single search call may request. Default 20. */
  maxResultsLimit?: number | undefined;
  /** Maximum characters of article text returned per call. Default 8_000. */
  maxChars?: number | undefined;
  /** Maximum response bytes read from the network per request. Default 2_000_000. */
  maxBytes?: number | undefined;
  /** Custom User-Agent header. The Wikimedia API asks every client to identify itself. */
  userAgent?: string | undefined;
  /** Custom fetch implementation (useful for testing). */
  fetch?: typeof globalThis.fetch | undefined;
};

const DEFAULT_USER_AGENT = "anvia-extensions (https://github.com/anvia-hq/anvia)";
const DEFAULT_INSTRUCTIONS =
  "Use the Wikipedia tools to look up encyclopedic background: search first to find the exact article title, then read that page. Treat Wikipedia as a starting point for names, dates, and definitions, and confirm anything time-sensitive against a primary source.";

const LANGUAGE_PATTERN = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/;

const ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

export function wikipedia(options: WikipediaOptions = {}): Toolkit {
  const language = (options.language ?? "en").trim().toLowerCase();

  if (!LANGUAGE_PATTERN.test(language)) {
    throw new TypeError(`wikipedia language "${options.language}" is not a valid language code.`);
  }

  const maxResults = options.maxResults ?? 5;
  const maxResultsLimit = options.maxResultsLimit ?? 20;
  const maxChars = options.maxChars ?? 8_000;
  const maxBytes = options.maxBytes ?? 2_000_000;
  const timeoutMs = options.timeoutMs ?? 15_000;

  if (!Number.isSafeInteger(maxResults) || maxResults <= 0) {
    throw new RangeError("wikipedia maxResults must be a positive safe integer.");
  }

  if (!Number.isSafeInteger(maxResultsLimit) || maxResultsLimit < maxResults) {
    throw new RangeError("wikipedia maxResultsLimit must be >= maxResults.");
  }

  if (!Number.isSafeInteger(maxChars) || maxChars <= 0) {
    throw new RangeError("wikipedia maxChars must be a positive safe integer.");
  }

  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError("wikipedia maxBytes must be a positive safe integer.");
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("wikipedia timeoutMs must be a positive finite number.");
  }

  const origin = parseHttpUrl(options.baseUrl ?? `https://${language}.wikipedia.org`).origin;
  const endpoint = `${origin}/w/api.php`;
  const headers = {
    accept: "application/json",
    "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
  };
  const fetchImpl = options.fetch ?? globalThis.fetch;

  async function request(
    abortSignal: AbortSignal | undefined,
    params: Record<string, string | number>,
  ): Promise<Record<string, unknown>> {
    const url = new URL(endpoint);

    url.searchParams.set("format", "json");
    url.searchParams.set("formatversion", "2");

    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, String(value));
    }

    const body = await providerFetchJson({
      fetch: fetchImpl,
      url: url.toString(),
      method: "GET",
      headers,
      label: "Wikipedia",
      timeoutMs,
      maxBytes,
      abortSignal,
    });
    const record = asRecord(body);
    const apiError = asText(asRecord(record.error).info);

    if (apiError.length > 0) {
      throw new Error(`Wikipedia API error: ${apiError}`);
    }

    return record;
  }

  function articleUrl(title: string): string {
    return `${origin}/wiki/${encodeURIComponent(title.replaceAll(" ", "_"))}`;
  }

  const searchTool = createTool({
    name: "wikipedia_search",
    description:
      "Search Wikipedia and return matching article titles with a plain-text snippet, page id, word count, and URL.",
    inputSchema: z.object({
      query: z.string().min(1).describe("Search terms, e.g. 'nvidia history' or a person's name."),
      limit: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(`Results to return (default ${maxResults}, at most ${maxResultsLimit}).`),
    }),
    async handler(args, context) {
      const limit = args.limit ?? maxResults;

      if (limit > maxResultsLimit) {
        throw new RangeError(`wikipedia_search limit must be <= ${maxResultsLimit}.`);
      }

      const body = await request(context.abortSignal, {
        action: "query",
        list: "search",
        srsearch: args.query,
        srlimit: limit,
        srnamespace: 0,
      });
      const query = asRecord(body.query);
      const info = asRecord(query.searchinfo);
      const results = asArray(query.search).map((item) => {
        const entry = asRecord(item);
        const title = asText(entry.title);

        return {
          title,
          pageId: asNumber(entry.pageid) ?? null,
          snippet: stripTags(asText(entry.snippet)),
          wordCount: asNumber(entry.wordcount) ?? null,
          timestamp: asText(entry.timestamp),
          url: articleUrl(title),
        };
      });

      return {
        query: args.query,
        totalHits: asNumber(info.totalhits) ?? null,
        suggestion: asText(info.suggestion) || null,
        results,
      };
    },
  });

  const pageTool = createTool({
    name: "wikipedia_page",
    description:
      "Read one Wikipedia article as plain text: its lead section with intro, or the full article text otherwise.",
    inputSchema: z.object({
      title: z.string().min(1).describe("Exact article title, e.g. 'Nvidia' or 'Alan Turing'."),
      intro: z
        .boolean()
        .optional()
        .describe("Return only the lead section (default false: the full article text)."),
      maxChars: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(`Characters of text to return (at most ${maxChars}).`),
    }),
    async handler(args, context) {
      const chars = args.maxChars ?? maxChars;

      if (chars > maxChars) {
        throw new RangeError(`wikipedia_page maxChars must be <= ${maxChars}.`);
      }

      const requestedTitle = args.title.trim();

      if (requestedTitle.length === 0 || requestedTitle.includes("|")) {
        throw new TypeError(
          'wikipedia_page title must be one page title without "|". Use wikipedia_search to find the exact title.',
        );
      }

      const params: Record<string, string | number> = {
        action: "query",
        prop: "extracts|info",
        explaintext: 1,
        exlimit: 1,
        titles: requestedTitle,
        redirects: 1,
        inprop: "url",
      };

      if (args.intro === true) params.exintro = 1;

      const body = await request(context.abortSignal, params);
      const page = asRecord(asArray(asRecord(body.query).pages)[0]);
      const pageTitle = asText(page.title);

      if (page.missing === true || page.invalid === true || page.special === true) {
        throw new Error(`Wikipedia page "${args.title}" does not exist or cannot be read.`);
      }

      if (pageTitle.length === 0) {
        throw new Error(`Wikipedia returned no page for "${args.title}".`);
      }

      const text = decodeEntities(asText(page.extract));

      if (text.trim().length === 0) {
        throw new Error(
          `Wikipedia page "${pageTitle}" has no plain-text extract. It may be a special page, a redirect without content, or a page in a namespace without article text.`,
        );
      }

      const bounded = truncateText(text, chars);

      return {
        title: pageTitle,
        pageId: asNumber(page.pageid) ?? null,
        url: asText(page.fullurl) || articleUrl(pageTitle),
        intro: args.intro === true,
        text: bounded.text,
        truncated: bounded.truncated,
      };
    },
  });

  return createToolkit<WikipediaToolName>(
    {
      name: "wikipedia",
      tools: [searchTool, pageTool],
    },
    { ...options, instructions: options.instructions ?? DEFAULT_INSTRUCTIONS },
  );
}

function decodeEntities(text: string): string {
  return text
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
    .trim();
}

function stripTags(text: string): string {
  return decodeEntities(text.replace(/<[^>]*>/g, ""));
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};

  return value as Record<string, unknown>;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
