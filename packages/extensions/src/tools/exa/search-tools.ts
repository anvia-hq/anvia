import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import { compact, exaTool, type ExaToolContext } from "./define";
import {
  categorySchema,
  contentsOptions,
  domainList,
  extrasOptions,
  freshnessFields,
  highlightsOptions,
  isoDate,
  jsonSchemaObject,
  searchOutputSchema,
  summaryOptions,
  textOptions,
  userIdentifierSchema,
  userLocationSchema,
} from "./schemas";

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

const DYNAMIC_HIGHLIGHTS_BETA = "dynamic-highlights-2026-08-28";

const numResults = z
  .number()
  .int()
  .min(1)
  .max(100)
  .optional()
  .describe("Number of results to return (default 10, max 100).");

function betaHeaders(contents: unknown): Record<string, string> | undefined {
  const highlights = (contents as { highlights?: unknown } | undefined)?.highlights;

  if (typeof highlights === "object" && highlights !== null) {
    const options = highlights as { dynamic?: unknown; verbosity?: unknown };

    if (options.dynamic !== undefined || options.verbosity !== undefined) {
      return { "exa-beta": DYNAMIC_HIGHLIGHTS_BETA };
    }
  }

  return undefined;
}

const searchSchema = z.object({
  query: z.string().min(1).describe("The query string for the search."),
  type: z
    .enum(["auto", "lite", "deep-lite", "deep", "deep-reasoning", "instant", "fast"])
    .optional()
    .describe(
      "Search mode. auto (default, balanced), lite (low latency), deep-lite and deep (multi-step research with synthesis), deep-reasoning (deep with stronger reasoning). instant and fast are legacy.",
    ),
  category: categorySchema.optional(),
  numResults,
  includeDomains: domainList("include (results only come from these)").optional(),
  excludeDomains: domainList("exclude").optional(),
  startPublishedDate: isoDate("Only links published after this").optional(),
  endPublishedDate: isoDate("Only links published before this").optional(),
  userLocation: userLocationSchema.optional(),
  moderation: z.boolean().optional().describe("Filter unsafe content from the results."),
  contents: contentsOptions.optional(),
  additionalQueries: z
    .array(z.string().min(1))
    .min(1)
    .max(10)
    .optional()
    .describe("Extra query variations for deep search types."),
  outputSchema: searchOutputSchema.optional(),
  objective: z
    .string()
    .max(4096)
    .optional()
    .describe("The broader goal this search serves: which documents should rank first and why."),
  systemPrompt: z
    .string()
    .optional()
    .describe("Instructions that guide synthesized output (source preferences, constraints)."),
  userIdentifier: userIdentifierSchema.optional(),
  compliance: z.literal("hipaa").optional().describe("Enterprise-only HIPAA compliance mode."),
});

const contentsSchema = z.object({
  urls: z
    .array(z.string().min(1).max(2048))
    .min(1)
    .max(100)
    .optional()
    .describe("URLs to fetch contents for. Provide either `urls` or `ids`."),
  ids: z
    .array(z.string().min(1).max(2048))
    .min(1)
    .max(100)
    .optional()
    .describe("Document IDs obtained from searches. Provide either `urls` or `ids`."),
  text: textOptions.optional(),
  highlights: highlightsOptions.optional(),
  summary: summaryOptions.optional(),
  extras: extrasOptions.optional(),
  ...freshnessFields,
  subpages: z
    .number()
    .int()
    .min(0)
    .max(100)
    .optional()
    .describe("Number of subpages to crawl for each URL."),
  subpageTarget: z
    .union([z.string().min(1).max(100), z.array(z.string().min(1).max(100)).max(100)])
    .optional()
    .describe("Term(s) used to find specific subpages."),
  compliance: z.literal("hipaa").optional().describe("Enterprise-only HIPAA compliance mode."),
  userIdentifier: userIdentifierSchema.optional(),
});

const answerSchema = z.object({
  query: z.string().min(1).describe("Natural-language question or instructions."),
  text: z.boolean().optional().describe("Return full page text for the citations."),
  model: z
    .enum(["exa", "exa-pro", "exa-research", "exa-fast"])
    .optional()
    .describe("The model used to generate the answer (default exa)."),
  systemPrompt: z.string().optional().describe("Additional instructions that guide the answer."),
  userLocation: userLocationSchema.optional(),
  outputSchema: jsonSchemaObject
    .optional()
    .describe("JSON Schema (draft 7) for a structured answer object."),
  userIdentifier: userIdentifierSchema.optional(),
});

const findSimilarSchema = z.object({
  url: z.string().min(3).describe("The URL for which you would like to find similar links."),
  numResults,
  includeDomains: domainList("include").optional(),
  excludeDomains: domainList("exclude").optional(),
  excludeSourceDomain: z
    .boolean()
    .optional()
    .describe("Exclude results from the same domain as the source URL."),
  startPublishedDate: isoDate("Only links published after this").optional(),
  endPublishedDate: isoDate("Only links published before this").optional(),
  category: categorySchema.optional(),
  contents: contentsOptions.optional(),
});

export function searchTools({ client, assertUrl }: ExaToolContext): AnyTool[] {
  return [
    exaTool({
      name: "search",
      description:
        "Exa Search (POST /search): search the web in natural language and optionally return page text, highlights, summaries, or synthesized output for each result.",
      inputSchema: searchSchema,
      run: (args, abortSignal) =>
        client.call({
          method: "POST",
          path: ["search"],
          body: compact(args),
          headers: betaHeaders(args.contents),
          dropWarnings: true,
          abortSignal,
        }),
    }),
    exaTool({
      name: "get_contents",
      description:
        "Exa Contents (POST /contents): get full page text, highlights, summaries, and metadata for a list of URLs or search result IDs.",
      inputSchema: contentsSchema,
      run: async (args, abortSignal) => {
        if ((args.urls === undefined) === (args.ids === undefined)) {
          throw new Error("get_contents requires exactly one of `urls` or `ids`.");
        }

        for (const url of args.urls ?? []) await assertUrl(url);

        for (const id of args.ids ?? []) {
          await assertUrl(URL_SCHEME.test(id) ? id : `https://${id}`);
        }

        return client.call({
          method: "POST",
          path: ["contents"],
          body: compact(args),
          headers: betaHeaders(args),
          dropWarnings: true,
          abortSignal,
        });
      },
    }),
    exaTool({
      name: "answer",
      description:
        "Exa Answer (POST /answer): ask a question and get an LLM answer grounded in Exa search results, with citations.",
      inputSchema: answerSchema,
      run: (args, abortSignal) =>
        client.call({ method: "POST", path: ["answer"], body: compact(args), abortSignal }),
    }),
    exaTool({
      name: "find_similar",
      description:
        "Exa Find Similar (POST /findSimilar, deprecated by Exa): find pages similar to a URL and optionally return their contents.",
      inputSchema: findSimilarSchema,
      run: async (args, abortSignal) => {
        await assertUrl(args.url);

        return client.call({
          method: "POST",
          path: ["findSimilar"],
          body: compact(args),
          headers: betaHeaders(args.contents),
          dropWarnings: true,
          abortSignal,
        });
      },
    }),
  ];
}
