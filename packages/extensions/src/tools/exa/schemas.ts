import { z } from "zod";

/** Zod building blocks that mirror the request schemas in Exa's OpenAPI spec (docs.exa.ai). */

const jsonObject = z.record(z.string(), z.unknown());

export const metadataSchema = z
  .record(z.string(), z.string().max(1000))
  .describe("Set of key-value pairs you want to associate with this object.");

const sections = z.enum([
  "header",
  "navigation",
  "banner",
  "body",
  "sidebar",
  "footer",
  "metadata",
]);

export const textOptions = z
  .union([
    z.boolean(),
    z.object({
      maxCharacters: z
        .number()
        .int()
        .min(1)
        .max(5_000_000)
        .optional()
        .describe("Maximum character limit for the full page text."),
      includeHtmlTags: z
        .boolean()
        .optional()
        .describe("Include lightweight HTML tags in the returned text."),
      linkStyle: z
        .enum(["full", "citation"])
        .optional()
        .describe("Keep links in the text: `full` markdown links or numbered `citation` links."),
      verbosity: z
        .enum(["compact", "standard", "full"])
        .optional()
        .describe("Text rendering verbosity (default compact)."),
      includeSections: z.array(sections).optional().describe("Only include these page sections."),
      excludeSections: z.array(sections).optional().describe("Exclude these page sections."),
    }),
  ])
  .describe("Return page text: true for defaults, or an options object.");

export const highlightsOptions = z
  .union([
    z.boolean(),
    z.object({
      query: z
        .string()
        .optional()
        .describe("Custom query that guides which highlights are picked."),
      maxCharacters: z
        .number()
        .int()
        .min(1)
        .max(1_000_000)
        .optional()
        .describe("Maximum characters of highlights per URL. Not compatible with `dynamic`."),
      verbosity: z
        .enum(["low", "medium", "high"])
        .optional()
        .describe("Preset highlight length. Beta; use together with `dynamic`."),
      dynamic: z
        .boolean()
        .optional()
        .describe(
          "Dynamic Highlights (beta): one shared context budget across all results. The beta header is sent automatically.",
        ),
    }),
  ])
  .describe("Return query-relevant excerpts: true for defaults, or an options object.");

export const summaryOptions = z
  .object({
    query: z.string().optional().describe("Custom query for the LLM-generated summary."),
    schema: jsonObject.optional().describe("JSON schema for a structured summary."),
  })
  .describe("Return an LLM-generated summary of each page.");

export const extrasOptions = z
  .object({
    links: z.number().int().min(0).max(1000).optional().describe("Links to return per page."),
    imageLinks: z.number().int().min(0).max(1000).optional().describe("Images to return per page."),
    richImageLinks: z
      .number()
      .int()
      .min(0)
      .max(1000)
      .optional()
      .describe("Images with alt text to return per page."),
  })
  .describe("Extra data to return for each result.");

export const freshnessFields = {
  livecrawlTimeout: z
    .number()
    .int()
    .min(1)
    .max(90_000)
    .optional()
    .describe("Timeout for livecrawling in milliseconds (default 10000, max 90000)."),
  maxAgeHours: z
    .number()
    .int()
    .min(-1)
    .max(720)
    .optional()
    .describe(
      "Maximum age of cached content in hours (max 720). 0 always fetches live content; -1 never livecrawls.",
    ),
  snapshotAsOf: z
    .string()
    .optional()
    .describe("Return the newest stored page version as of this ISO 8601 date or date-time."),
};

const contentFields = {
  text: textOptions.optional(),
  highlights: highlightsOptions.optional(),
  summary: summaryOptions.optional(),
  extras: extrasOptions.optional(),
  ...freshnessFields,
};

/** The `contents` object accepted by Search and Find Similar. */
export const contentsOptions = z
  .object(contentFields)
  .describe("Content options applied to each result (text, highlights, summary, extras).");

/** Content options for Monitors (also allows boolean summary and subpage options). */
export const monitorContentsOptions = z
  .object({
    ...contentFields,
    summary: z
      .union([z.boolean(), summaryOptions])
      .optional()
      .describe("Return an LLM-generated summary. true for defaults, or an object with `query`."),
    filterEmptyResults: z.boolean().optional().describe("Filter out results with no content."),
    subpages: z.number().int().min(0).max(100).optional().describe("Subpages to crawl per result."),
    subpageTarget: z
      .union([z.string().min(1).max(100), z.array(z.string().min(1).max(100)).max(100)])
      .optional()
      .describe("Term(s) used to find specific subpages."),
  })
  .describe("Content options applied to each monitor result.");

export const userLocationSchema = z
  .union([
    z.string().describe("Two-letter ISO 3166-1 country code, e.g. US."),
    z.object({
      country: z.string().optional().describe("Two-letter ISO 3166-1 country code."),
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
    }),
  ])
  .describe(
    "The end user's location: a country code or an object with country and/or coordinates.",
  );

export const searchOutputSchema = z
  .union([
    z.object({ type: z.literal("text"), description: z.string().optional() }),
    z.looseObject({
      type: z.literal("object"),
      description: z.string().optional(),
      properties: jsonObject.optional(),
      required: z.array(z.string()).optional(),
      additionalProperties: z.boolean().optional(),
    }),
  ])
  .describe(
    'JSON schema for synthesized output (root type "text" or "object"). Adds an `output` object to the response.',
  );

export const userIdentifierSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/)
  .describe(
    "Opaque ID for the end user (1-64 letters, digits, _ or -). Must not contain personal information.",
  );

export const domainList = (what: string) =>
  z.array(z.string().min(1)).max(1200).describe(`Domains or domain paths to ${what}.`);

export const categorySchema = z
  .enum(["company", "publication", "news", "personal site", "financial report", "people"])
  .describe("A data category to focus on.");

export const isoDate = (what: string) => z.string().describe(`${what} (ISO 8601 date-time).`);

export const limitSchema = (max: number, fallback: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .optional()
    .describe(`Number of results per page (default ${fallback}, max ${max}).`);

export const cursorSchema = z
  .string()
  .min(1)
  .optional()
  .describe("Pagination cursor from a previous response's nextCursor.");

export const idSchema = (what: string) => z.string().min(1).describe(`The ${what}.`);

export const jsonSchemaObject = jsonObject;

// Websets

export const entitySchema = z
  .union([
    z.object({ type: z.enum(["company", "person", "article", "research_paper"]) }),
    z.object({
      type: z.literal("custom"),
      description: z.string().min(2).max(200),
    }),
  ])
  .describe(
    'The entity type to find: company, person, article, research_paper, or { type: "custom", description }.',
  );

export const criteriaSchema = z
  .array(
    z.object({
      description: z.string().min(1).max(1000).describe("The description of the criterion."),
    }),
  )
  .min(1)
  .max(5)
  .describe("Criteria every Item is evaluated against. Generated from the query when omitted.");

const sourceRef = z.object({
  source: z.enum(["import", "webset"]),
  id: z.string().min(1).describe("The ID of the source."),
});

export const excludeSchema = z
  .array(sourceRef)
  .describe("Imports or Websets whose items are left out of the results.");

export const scopeSchema = z
  .array(
    sourceRef.extend({
      relationship: z
        .object({
          definition: z
            .string()
            .describe("What the relationship of the entities you hope to find is to the source."),
          limit: z.number().min(1).max(10),
        })
        .optional(),
    }),
  )
  .describe("Limit the search to specific sources (existing imports or websets).");

export const websetSearchFields = {
  query: z
    .string()
    .min(1)
    .max(5000)
    .describe("Natural language search query describing what you are looking for."),
  entity: entitySchema.optional(),
  criteria: criteriaSchema.optional(),
  maxPeoplePerCompany: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Soft cap of matching people per current employer company (people searches)."),
  exclude: excludeSchema.optional(),
  scope: scopeSchema.optional(),
  recall: z
    .boolean()
    .optional()
    .describe("Estimate how many relevant results exist; returned in the search's `recall`."),
};

export const enrichmentFormat = z.enum([
  "text",
  "date",
  "number",
  "options",
  "email",
  "phone",
  "url",
]);

export const enrichmentOptions = z
  .array(z.object({ label: z.string() }))
  .min(1)
  .max(150)
  .describe("When the format is options, the options for the enrichment agent to choose from.");

export const createEnrichmentFields = {
  description: z
    .string()
    .min(1)
    .max(5000)
    .describe("Description of the enrichment task to perform on each Webset Item."),
  format: enrichmentFormat.optional(),
  options: enrichmentOptions.optional(),
  metadata: metadataSchema.optional(),
};

export const cadenceSchema = z.object({
  cron: z
    .string()
    .describe("Unix cron expression with 5 fields. Must trigger at most once per day."),
  timezone: z.string().optional().describe('IANA timezone (default "Etc/UTC").'),
});

export const websetsMonitorBehavior = z.object({
  type: z.literal("search"),
  config: z.object({
    query: z.string().min(2).max(10_000).optional(),
    criteria: z
      .array(z.object({ description: z.string().min(2).max(1000) }))
      .max(5)
      .optional(),
    entity: entitySchema.optional(),
    count: z.number().min(1).describe("The maximum number of results to find."),
    behavior: z.enum(["override", "append"]).optional(),
  }),
});

export const webhookEvents = z.enum([
  "webset.created",
  "webset.deleted",
  "webset.paused",
  "webset.idle",
  "webset.search.created",
  "webset.search.canceled",
  "webset.search.completed",
  "webset.search.updated",
  "import.created",
  "import.completed",
  "webset.item.created",
  "webset.item.enriched",
  "monitor.created",
  "monitor.updated",
  "monitor.deleted",
  "monitor.run.created",
  "monitor.run.completed",
  "webset.export.created",
  "webset.export.completed",
]);
