import { createTool, createToolkit, type Toolkit, type ToolkitOptions } from "@anvia/core/tool";
import { z } from "zod";
import { providerFetchText } from "../../internal/provider-fetch";
import { truncateText } from "../../internal/truncate";
import { parseHttpUrl } from "../../internal/url-safety";
import { parseArxivFeed, type ArxivEntry } from "./atom";

export type { ArxivEntry, ArxivFeed } from "./atom";

export type ArxivToolName = "arxiv_search" | "arxiv_paper";

export type ArxivOptions = ToolkitOptions<ArxivToolName> & {
  /** Override the API origin (for tests and mirrors). Default `https://export.arxiv.org`. */
  baseUrl?: string | undefined;
  /** Default number of entries per search. Default 5. */
  maxResults?: number | undefined;
  /** Largest `maxResults` a single call may request. Default 20. */
  maxResultsLimit?: number | undefined;
  /** Maximum characters kept from each abstract. Default 2_000. */
  maxAbstractChars?: number | undefined;
  /** Maximum response bytes read from the network per request. Default 4_000_000. */
  maxBytes?: number | undefined;
  /** Custom User-Agent header. arXiv asks clients to identify themselves. */
  userAgent?: string | undefined;
  /** Custom fetch implementation (useful for testing). */
  fetch?: typeof globalThis.fetch | undefined;
};

const DEFAULT_USER_AGENT = "anvia-extensions (https://github.com/anvia-hq/anvia)";
const DEFAULT_INSTRUCTIONS =
  'Use the arXiv tools for scientific and technical literature: search with arXiv syntax (for example `all:"graph neural networks"`, `ti:transformer`, `au:hinton`, `cat:cs.LG`) and read one paper\'s metadata with its id. Cite the arXiv id or the abs URL. arXiv asks clients to send at most one request every three seconds, so search narrowly instead of polling.';

const NEW_ID_PATTERN = /^\d{4}\.\d{4,5}(?:v\d+)?$/;
const OLD_ID_PATTERN = /^[a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?$/;

function normalizePaperId(raw: string): string {
  const id = raw
    .trim()
    .replace(/^https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf)\//i, "")
    .replace(/\.pdf$/i, "");

  if (!NEW_ID_PATTERN.test(id) && !OLD_ID_PATTERN.test(id)) {
    throw new Error(
      `"${raw}" is not an arXiv identifier. Use a bare id such as "2201.00978" or "hep-th/9901001".`,
    );
  }

  return id;
}

export function arxiv(options: ArxivOptions = {}): Toolkit {
  const maxResults = options.maxResults ?? 5;
  const maxResultsLimit = options.maxResultsLimit ?? 20;
  const maxAbstractChars = options.maxAbstractChars ?? 2_000;
  const maxBytes = options.maxBytes ?? 4_000_000;
  const timeoutMs = options.timeoutMs ?? 30_000;

  for (const [name, value] of [
    ["maxResults", maxResults],
    ["maxResultsLimit", maxResultsLimit],
    ["maxAbstractChars", maxAbstractChars],
    ["maxBytes", maxBytes],
  ] as const) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`arxiv ${name} must be a positive safe integer.`);
    }
  }

  if (maxResultsLimit < maxResults) {
    throw new RangeError("arxiv maxResultsLimit must be >= maxResults.");
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("arxiv timeoutMs must be a positive finite number.");
  }

  const endpoint = `${parseHttpUrl(options.baseUrl ?? "https://export.arxiv.org").origin}/api/query`;
  const headers = {
    accept: "application/atom+xml",
    "user-agent": options.userAgent ?? DEFAULT_USER_AGENT,
  };
  const fetchImpl = options.fetch ?? globalThis.fetch;

  async function query(
    params: Record<string, string | number>,
    abortSignal: AbortSignal | undefined,
  ): Promise<ArxivEntry[]> {
    const url = new URL(endpoint);

    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, String(value));
    }

    const body = await providerFetchText({
      fetch: fetchImpl,
      url: url.toString(),
      method: "GET",
      headers,
      label: "arXiv",
      timeoutMs,
      maxBytes,
      abortSignal,
    });

    return parseArxivFeed(body).entries.map((entry) => boundEntry(entry, maxAbstractChars));
  }

  const searchTool = createTool({
    name: "arxiv_search",
    description:
      "Search arXiv and return matching papers with title, authors, abstract, categories, dates, and links.",
    inputSchema: z.object({
      query: z
        .string()
        .min(1)
        .describe(
          'arXiv search expression, e.g. all:"graph neural networks" or cat:cs.LG combined with au:hinton.',
        ),
      maxResults: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(`Entries to return (default ${maxResults}, at most ${maxResultsLimit}).`),
      sortBy: z
        .enum(["relevance", "lastUpdatedDate", "submittedDate"])
        .optional()
        .describe("Result order. Default relevance."),
      start: z.number().int().min(0).optional().describe("Zero-based result offset."),
    }),
    async handler(args, context) {
      const limit = args.maxResults ?? maxResults;

      if (limit > maxResultsLimit) {
        throw new RangeError(`arxiv_search maxResults must be <= ${maxResultsLimit}.`);
      }

      const entries = await query(
        {
          search_query: args.query,
          start: args.start ?? 0,
          max_results: limit,
          sortBy: args.sortBy ?? "relevance",
        },
        context.abortSignal,
      );

      return { query: args.query, returned: entries.length, entries };
    },
  });

  const paperTool = createTool({
    name: "arxiv_paper",
    description: "Read one arXiv paper by id: title, authors, abstract, categories, and links.",
    inputSchema: z.object({
      id: z
        .string()
        .min(1)
        .describe('arXiv identifier or URL, e.g. "2201.00978", "2201.00978v2", "hep-th/9901001".'),
    }),
    async handler(args, context) {
      const id = normalizePaperId(args.id);
      const entries = await query({ id_list: id, max_results: 1 }, context.abortSignal);

      if (entries.length === 0) {
        throw new Error(`arXiv has no paper with id "${id}".`);
      }

      return entries[0]!;
    },
  });

  return createToolkit<ArxivToolName>(
    {
      name: "arxiv",
      tools: [searchTool, paperTool],
    },
    { ...options, instructions: options.instructions ?? DEFAULT_INSTRUCTIONS },
  );
}

function boundEntry(entry: ArxivEntry, maxAbstractChars: number): ArxivEntry {
  const abstract = truncateText(entry.abstract, maxAbstractChars);

  if (!abstract.truncated) return entry;

  return { ...entry, abstract: abstract.text };
}
