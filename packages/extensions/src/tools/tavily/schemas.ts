import { z } from "zod";

/** Request schemas, mirroring the parameter names and bounds in https://docs.tavily.com. */

const COUNTRIES = [
  "afghanistan",
  "albania",
  "algeria",
  "andorra",
  "angola",
  "argentina",
  "armenia",
  "australia",
  "austria",
  "azerbaijan",
  "bahamas",
  "bahrain",
  "bangladesh",
  "barbados",
  "belarus",
  "belgium",
  "belize",
  "benin",
  "bhutan",
  "bolivia",
  "bosnia and herzegovina",
  "botswana",
  "brazil",
  "brunei",
  "bulgaria",
  "burkina faso",
  "burundi",
  "cambodia",
  "cameroon",
  "canada",
  "cape verde",
  "central african republic",
  "chad",
  "chile",
  "china",
  "colombia",
  "comoros",
  "congo",
  "costa rica",
  "croatia",
  "cuba",
  "cyprus",
  "czech republic",
  "denmark",
  "djibouti",
  "dominican republic",
  "ecuador",
  "egypt",
  "el salvador",
  "equatorial guinea",
  "eritrea",
  "estonia",
  "ethiopia",
  "fiji",
  "finland",
  "france",
  "gabon",
  "gambia",
  "georgia",
  "germany",
  "ghana",
  "greece",
  "guatemala",
  "guinea",
  "haiti",
  "honduras",
  "hungary",
  "iceland",
  "india",
  "indonesia",
  "iran",
  "iraq",
  "ireland",
  "israel",
  "italy",
  "jamaica",
  "japan",
  "jordan",
  "kazakhstan",
  "kenya",
  "kuwait",
  "kyrgyzstan",
  "latvia",
  "lebanon",
  "lesotho",
  "liberia",
  "libya",
  "liechtenstein",
  "lithuania",
  "luxembourg",
  "madagascar",
  "malawi",
  "malaysia",
  "maldives",
  "mali",
  "malta",
  "mauritania",
  "mauritius",
  "mexico",
  "moldova",
  "monaco",
  "mongolia",
  "montenegro",
  "morocco",
  "mozambique",
  "myanmar",
  "namibia",
  "nepal",
  "netherlands",
  "new zealand",
  "nicaragua",
  "niger",
  "nigeria",
  "north korea",
  "north macedonia",
  "norway",
  "oman",
  "pakistan",
  "panama",
  "papua new guinea",
  "paraguay",
  "peru",
  "philippines",
  "poland",
  "portugal",
  "qatar",
  "romania",
  "russia",
  "rwanda",
  "saudi arabia",
  "senegal",
  "serbia",
  "singapore",
  "slovakia",
  "slovenia",
  "somalia",
  "south africa",
  "south korea",
  "south sudan",
  "spain",
  "sri lanka",
  "sudan",
  "sweden",
  "switzerland",
  "syria",
  "taiwan",
  "tajikistan",
  "tanzania",
  "thailand",
  "togo",
  "trinidad and tobago",
  "tunisia",
  "turkey",
  "turkmenistan",
  "uganda",
  "ukraine",
  "united arab emirates",
  "united kingdom",
  "united states",
  "uruguay",
  "uzbekistan",
  "venezuela",
  "vietnam",
  "yemen",
  "zambia",
  "zimbabwe",
] as const;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
const score = z.union([z.number(), z.string().max(64)]);
const labeledScore = z.object({
  label: z.string().max(64).describe("Name of the dimension being scored."),
  value: score.describe("A numeric score, or a short string label."),
});
const extractDepth = z
  .enum(["basic", "advanced"])
  .optional()
  .describe(
    'Extraction depth (default "basic"). "advanced" also retrieves tables and embedded content at a higher credit cost and latency.',
  );
const contentFormat = z
  .enum(["markdown", "text"])
  .optional()
  .describe('Content format (default "markdown"). "text" may increase latency.');
const includeUsage = z
  .boolean()
  .optional()
  .describe("Include credit usage information in the response.");
const chunksPerSource = z
  .number()
  .int()
  .min(1)
  .max(5)
  .optional()
  .describe("Maximum relevant ~800-character chunks per source (default 3).");
const regexList = (description: string) =>
  z.array(z.string().min(1)).optional().describe(description);

export const searchSchema = z.object({
  query: z.string().min(1).describe("The search query to execute with Tavily."),
  search_depth: z
    .enum(["advanced", "basic", "fast", "ultra-fast"])
    .optional()
    .describe(
      'Latency vs. relevance tradeoff (default "basic"). "advanced" costs 2 credits; the others cost 1.',
    ),
  chunks_per_source: z
    .number()
    .int()
    .min(1)
    .max(3)
    .optional()
    .describe(
      "Maximum snippets per source (default 3). Available for advanced, basic, and fast depths.",
    ),
  max_results: z
    .number()
    .int()
    .min(0)
    .max(20)
    .optional()
    .describe("Maximum number of results (default 10)."),
  topic: z
    .enum(["general", "news", "finance"])
    .optional()
    .describe('Search category (default "general").'),
  time_range: z
    .enum(["day", "week", "month", "year", "d", "w", "m", "y"])
    .optional()
    .describe("Only results published within this time range back from today."),
  start_date: date.optional().describe("Only results published after this date (YYYY-MM-DD)."),
  end_date: date.optional().describe("Only results published before this date (YYYY-MM-DD)."),
  include_published_date: z
    .boolean()
    .optional()
    .describe("Include published_date in each result (beta; automatic for topic news)."),
  filter_by_published_date: z
    .boolean()
    .optional()
    .describe(
      "Drop results whose published date is outside the time_range/start_date/end_date window, including results with no detectable date.",
    ),
  max_age_hours: z
    .number()
    .int()
    .min(-1)
    .max(720)
    .optional()
    .describe(
      "Maximum age in hours of the cached copy of each result: 1-720 for a cached copy at most that old, 0 to always fetch live, -1 to never fetch live. Useful for prices and weather.",
    ),
  include_answer: z
    .union([z.boolean(), z.enum(["basic", "advanced"])])
    .optional()
    .describe('LLM-generated answer: true or "basic" for a quick one, "advanced" for more detail.'),
  include_raw_content: z
    .union([z.boolean(), z.enum(["markdown", "text"])])
    .optional()
    .describe(
      'Include the cleaned page content of each result: true or "markdown", or "text" for plain text.',
    ),
  include_images: z.boolean().optional().describe("Include query-related images."),
  include_image_descriptions: z
    .boolean()
    .optional()
    .describe("With include_images, add a description for each image."),
  include_favicon: z.boolean().optional().describe("Include the favicon URL of each result."),
  include_domains: z
    .array(z.string().min(1))
    .max(300)
    .optional()
    .describe("Domains to include in the results (max 300)."),
  exclude_domains: z
    .array(z.string().min(1))
    .max(150)
    .optional()
    .describe("Domains to exclude from the results (max 150)."),
  include_domains_mode: z
    .enum(["restrict", "prefer"])
    .optional()
    .describe(
      'How include_domains applies (default "restrict"). "prefer" also searches the rest of the web. Requires include_domains.',
    ),
  country: z
    .enum(COUNTRIES)
    .optional()
    .describe('Boost results from this country. Only when topic is "general".'),
  language: z
    .string()
    .min(1)
    .optional()
    .describe('Boost results in this language: an ISO 639-1 code ("en") or English name.'),
  filter_by_language: z
    .boolean()
    .optional()
    .describe("Strictly drop results that do not match language. Requires language."),
  auto_parameters: z
    .boolean()
    .optional()
    .describe("Let Tavily pick search parameters from the query. May use 2 credits."),
  exact_match: z
    .boolean()
    .optional()
    .describe("Only return results containing the exact quoted phrases in the query."),
  include_usage: includeUsage,
  safe_search: z
    .boolean()
    .optional()
    .describe("Filter out adult or unsafe content. Not supported for fast or ultra-fast depths."),
});

export const extractSchema = z.object({
  urls: z
    .array(z.string().min(1))
    .min(1)
    .max(20)
    .describe("1-20 http(s) URLs to extract content from. Options apply to every URL."),
  query: z
    .string()
    .min(1)
    .optional()
    .describe("User intent used to rerank the extracted content chunks."),
  chunks_per_source: chunksPerSource,
  extract_depth: extractDepth,
  include_images: z.boolean().optional().describe("Include the images extracted from each URL."),
  include_favicon: z.boolean().optional().describe("Include the favicon URL of each result."),
  include_published_date: z.boolean().optional().describe("Include published_date in each result."),
  format: contentFormat,
  timeout: z
    .number()
    .min(1)
    .max(60)
    .optional()
    .describe("Seconds to wait for extraction before timing out (1-60)."),
  include_usage: includeUsage,
});

const sitePathFilters = {
  select_paths: regexList("Regex patterns: only follow URLs with matching paths (e.g. /docs/.*)."),
  select_domains: regexList(
    "Regex patterns: only follow matching domains or subdomains (e.g. ^docs\\.example\\.com$).",
  ),
  exclude_paths: regexList("Regex patterns: skip URLs with matching paths (e.g. /private/.*)."),
  exclude_domains: regexList("Regex patterns: skip matching domains or subdomains."),
  allow_external: z
    .boolean()
    .optional()
    .describe("Include links to external domains in the results (default true)."),
};

export function crawlSchema(maxLimit: number) {
  return z.object({
    url: z.string().min(1).describe("The root http(s) URL to begin the crawl."),
    instructions: z
      .string()
      .min(1)
      .optional()
      .describe("Natural language instructions for the crawler. Doubles the mapping cost."),
    chunks_per_source: chunksPerSource,
    max_depth: z
      .number()
      .int()
      .min(1)
      .max(5)
      .optional()
      .describe("How far from the base URL the crawler may explore (default 1)."),
    max_breadth: z
      .number()
      .int()
      .min(1)
      .max(500)
      .optional()
      .describe("Links to follow per page (default 20)."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(maxLimit)
      .optional()
      .describe(`Total links to process before stopping (default 50, max ${maxLimit}).`),
    ...sitePathFilters,
    include_images: z.boolean().optional().describe("Include images in the crawl results."),
    extract_depth: extractDepth,
    format: contentFormat,
    include_favicon: z.boolean().optional().describe("Include the favicon URL of each result."),
    timeout: z
      .number()
      .min(10)
      .max(150)
      .optional()
      .describe("Seconds to wait for the crawl before timing out (10-150, default 150)."),
    include_usage: includeUsage,
  });
}

export function mapSchema(maxLimit: number) {
  return z.object({
    url: z.string().min(1).describe("The root http(s) URL to begin the mapping."),
    instructions: z
      .string()
      .min(1)
      .optional()
      .describe("Natural language instructions for the crawler. Doubles the cost."),
    max_depth: z
      .number()
      .int()
      .min(1)
      .max(5)
      .optional()
      .describe("How far from the base URL the mapper may explore (default 1)."),
    max_breadth: z
      .number()
      .int()
      .min(1)
      .max(500)
      .optional()
      .describe("Links to follow per page (default 20)."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(maxLimit)
      .optional()
      .describe(`Total links to process before stopping (default 50, max ${maxLimit}).`),
    ...sitePathFilters,
    timeout: z
      .number()
      .min(10)
      .max(150)
      .optional()
      .describe("Seconds to wait for the mapping before timing out (10-150, default 150)."),
    include_usage: includeUsage,
  });
}

const outputSchemaProperty = z.looseObject({
  type: z.enum(["object", "string", "integer", "number", "array"]),
  description: z.string(),
  properties: z.record(z.string(), z.unknown()).optional().describe("Required for type object."),
  items: z.record(z.string(), z.unknown()).optional().describe("Required for type array."),
});

const researchFields = {
  input: z.string().min(1).describe("The research task or question to investigate."),
  model: z
    .enum(["mini", "pro", "auto"])
    .optional()
    .describe(
      'Research agent (default "auto"). "mini" suits narrow questions; "pro" suits broad, multi-angle topics.',
    ),
  output_schema: z
    .object({
      properties: z
        .record(z.string(), outputSchemaProperty)
        .describe("Property definitions, keyed by property name."),
      required: z.array(z.string()).optional().describe("Names of the required properties."),
    })
    .optional()
    .describe("JSON Schema for a structured research output."),
  citation_format: z
    .enum(["numbered", "mla", "apa", "chicago"])
    .optional()
    .describe('Citation style of the report (default "numbered").'),
  include_domains: z
    .array(z.string().min(1))
    .max(20)
    .optional()
    .describe("Domains to prefer as sources (soft preference, max 20)."),
  exclude_domains: z
    .array(z.string().min(1))
    .max(20)
    .optional()
    .describe("Domains (and their subdomains) that never appear in the response (max 20)."),
  output_length: z
    .enum(["short", "standard", "long"])
    .optional()
    .describe('Target response size (default "standard").'),
  files: z
    .array(
      z.object({
        name: z.string().min(1).describe("Filename with extension (.txt, .md, or .json)."),
        data: z.string().min(1).describe("Base64-encoded file contents."),
        type: z.literal("base64").optional().describe('Encoding of data (default "base64").'),
      }),
    )
    .max(5)
    .optional()
    .describe("Files the research agent uses as a source alongside the web (max 5)."),
};

export const researchSchema = z.object(researchFields);

export const researchGetSchema = z.object({
  request_id: z.string().min(1).describe("The request_id returned when the research was created."),
  include_usage: includeUsage,
});

export const feedbackSchema = z.object({
  request_id: z
    .string()
    .max(200)
    .optional()
    .describe("The search request_id to give feedback on. Optional if session_id is set."),
  session_id: z
    .string()
    .max(200)
    .optional()
    .describe("The X-Session-Id of the session to give feedback on, when request_id is omitted."),
  agent_score: score.optional().describe("Overall score for how useful the results were."),
  human_score: score.optional().describe("Feedback from the end user, if collected."),
  extra_scores: z
    .array(labeledScore)
    .max(50)
    .optional()
    .describe("Additional labeled scores (max 50)."),
  comment: z.string().max(10_000).optional().describe("Free-text explanation of the feedback."),
  response_delivered: z
    .string()
    .max(50_000)
    .optional()
    .describe("The final answer produced using the results."),
  used_ids: z
    .array(z.string().max(200))
    .max(100)
    .optional()
    .describe("IDs of the results actually used. Alternative to used_urls."),
  used_urls: z
    .array(z.string().max(2000))
    .max(100)
    .optional()
    .describe("URLs of the results actually used. Alternative to used_ids."),
  used_citations: z
    .array(z.string().max(2000))
    .max(100)
    .optional()
    .describe("Content snippets quoted from the results."),
  urls_scores: z
    .array(
      z.object({
        id: z.string().max(200).optional().describe("The result id."),
        url: z.string().max(2000).optional().describe("The result URL, when id is not known."),
        agent_score: score.optional().describe("Score for this result."),
        scores: z.array(labeledScore).max(20).optional().describe("Extra labeled scores."),
        comment: z.string().max(2000).optional().describe("Explanation for this result."),
      }),
    )
    .max(100)
    .optional()
    .describe("Per-result feedback. Each item needs an id or a url."),
});

export const usageSchema = z.object({
  project_id: z
    .string()
    .min(1)
    .optional()
    .describe("Scope the usage query to this project (sent as X-Project-ID)."),
});

export const logsSchema = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(10_000)
    .optional()
    .describe("Maximum logs to return, most recent first (default 10)."),
  start_date: date.optional().describe("Inclusive start of the log window (YYYY-MM-DD)."),
  end_date: date.optional().describe("Inclusive end of the log window (YYYY-MM-DD)."),
  endpoints: z
    .array(z.enum(["search", "extract", "map", "crawl", "research"]))
    .optional()
    .describe("Only logs for these endpoints (default all)."),
  project_id: z.string().min(1).optional().describe("Only logs for this project."),
  filter_by_api_key: z
    .boolean()
    .optional()
    .describe("Only logs for the configured API key instead of every key on the account."),
});

export const generateKeysSchema = z.object({
  permission_level: z.enum(["admin", "user"]).describe("Permission level of the keys."),
  name: z.string().min(1).optional().describe("Name of the key(s); auto-generated when omitted."),
  scope: z
    .array(z.literal("api:generate_keys"))
    .optional()
    .describe('Permission scopes. Only for permission_level "user".'),
  key_type: z
    .enum(["development", "production"])
    .optional()
    .describe('Type of key (default "development").'),
  key_limit: z
    .number()
    .int()
    .min(1)
    .max(100_000)
    .optional()
    .describe("Credits for each generated key (default 200)."),
  ttl_hours: z
    .number()
    .int()
    .min(1)
    .max(8760)
    .optional()
    .describe("Hours before the keys are deactivated (default 10)."),
  count: z.number().int().min(1).max(200).optional().describe("Number of keys (default 1)."),
});

export const deactivateKeysSchema = z.object({
  request_id: z
    .string()
    .min(1)
    .describe("The request_id from a previous generate_keys call; all its keys are deactivated."),
});

export const keyInfoSchema = z.object({});

export const orgUsageSchema = z.object({
  organization_name: z
    .string()
    .min(1)
    .describe("Exact, case-sensitive organization name. The API key owner must own it."),
  start_date: date.optional().describe("Inclusive start of the window (default: billing cycle)."),
  end_date: date.optional().describe("Inclusive end of the window (default: today)."),
  project_id: z.string().min(1).optional().describe("Scope usage to a single project."),
  depth: z
    .enum(["basic", "advanced", "fast", "pro", "mini", "auto", "ultra-fast"])
    .optional()
    .describe("Scope usage to a single request depth."),
});

/** Loose response schemas: only the fields the toolkit post-processes are checked. */

const looseRecord = z.record(z.string(), z.unknown());

export const searchResponseSchema = z.looseObject({
  answer: z.string().nullish(),
  results: z.array(
    z.looseObject({
      url: z.string(),
      content: z.string().nullish(),
      raw_content: z.string().nullish(),
    }),
  ),
});

export const extractResponseSchema = z.looseObject({
  results: z.array(z.looseObject({ url: z.string(), raw_content: z.string().nullish() })),
  failed_results: z
    .array(z.looseObject({ url: z.string().nullish(), error: z.string().nullish() }))
    .nullish(),
});

export const crawlResponseSchema = z.looseObject({
  results: z.array(z.looseObject({ url: z.string(), raw_content: z.string().nullish() })),
});

export const mapResponseSchema = z.looseObject({ results: z.array(z.string()) });

export const researchGetResponseSchema = z.looseObject({
  status: z.string(),
  content: z.union([z.string(), looseRecord]).nullish(),
});

export const objectResponseSchema = looseRecord;
