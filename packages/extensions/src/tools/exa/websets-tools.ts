import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import { compact, deliverSecret, exaTool, type ExaToolContext } from "./define";
import {
  cadenceSchema,
  createEnrichmentFields,
  cursorSchema,
  entitySchema,
  enrichmentFormat,
  enrichmentOptions,
  excludeSchema,
  idSchema,
  isoDate,
  limitSchema,
  metadataSchema,
  sourceRef,
  webhookEvents,
  websetSearchFields,
  websetsMonitorBehavior,
} from "./schemas";

const websetRef = idSchema("id or externalId of the Webset");
const itemId = idSchema("id of the Webset Item");

export function websetsTools({ client, assertUrl, onWebhookSecret }: ExaToolContext): AnyTool[] {
  const api = "websets" as const;

  return [
    exaTool({
      name: "create_webset",
      description:
        "Exa Websets (POST /v0/websets): create a Webset, optionally with an initial search, imports, and enrichments. It starts processing immediately and costs money.",
      inputSchema: z.object({
        title: z
          .string()
          .min(1)
          .optional()
          .describe("Name of the Webset (generated when omitted)."),
        search: z
          .object({
            ...websetSearchFields,
            count: z
              .number()
              .min(1)
              .optional()
              .describe("Number of Items the Webset will attempt to find (default 10)."),
          })
          .optional()
          .describe("Initial search for the Webset."),
        import: z
          .array(sourceRef.extend({ evaluate: z.boolean().optional() }))
          .optional()
          .describe("Import data from existing Websets and Imports. `evaluate` requires a search."),
        enrichments: z
          .array(z.object(createEnrichmentFields))
          .optional()
          .describe("Enrichments that extract extra data from each Item."),
        exclude: excludeSchema.optional(),
        externalId: z.string().max(300).optional().describe("Your own identifier for the Webset."),
        metadata: metadataSchema.optional(),
      }),
      run: (args, abortSignal) =>
        client.call({ api, method: "POST", path: ["websets"], body: compact(args), abortSignal }),
    }),
    exaTool({
      name: "list_websets",
      description:
        "Exa Websets (GET /v0/websets): list Websets, optionally filtered by id, external ID, or title.",
      inputSchema: z.object({
        cursor: cursorSchema,
        limit: limitSchema(100, 25),
        search: z
          .string()
          .min(2)
          .max(50)
          .optional()
          .describe("Filter by ID, external ID, or title."),
      }),
      run: (args, abortSignal) =>
        client.call({ api, method: "GET", path: ["websets"], query: args, abortSignal }),
    }),
    exaTool({
      name: "get_webset",
      description:
        'Exa Websets (GET /v0/websets/{id}): get a Webset with its status, searches, imports, enrichments, and monitors. `expand: ["items"]` includes up to the first 100 items.',
      inputSchema: z.object({
        id: websetRef,
        expand: z.array(z.literal("items")).optional(),
      }),
      run: ({ id, expand }, abortSignal) =>
        client.call({ api, method: "GET", path: ["websets", id], query: { expand }, abortSignal }),
    }),
    exaTool({
      name: "update_webset",
      description: "Exa Websets (POST /v0/websets/{id}): update a Webset's title or metadata.",
      inputSchema: z.object({
        id: websetRef,
        title: z.string().min(1).optional(),
        metadata: metadataSchema.optional(),
      }),
      run: ({ id, ...body }, abortSignal) =>
        client.call({
          api,
          method: "POST",
          path: ["websets", id],
          body: compact(body),
          abortSignal,
        }),
    }),
    exaTool({
      name: "delete_webset",
      description:
        "Exa Websets (DELETE /v0/websets/{id}): delete a Webset and all its Items. Requires approval by default.",
      requiresApproval: true,
      inputSchema: z.object({ id: websetRef }),
      run: ({ id }, abortSignal) =>
        client.call({ api, method: "DELETE", path: ["websets", id], abortSignal }),
    }),
    exaTool({
      name: "cancel_webset",
      description:
        "Exa Websets (POST /v0/websets/{id}/cancel): cancel every running search and enrichment on a Webset.",
      inputSchema: z.object({ id: websetRef }),
      run: ({ id }, abortSignal) =>
        client.call({ api, method: "POST", path: ["websets", id, "cancel"], abortSignal }),
    }),
    exaTool({
      name: "preview_webset",
      description:
        "Exa Websets (POST /v0/websets/preview): see how a search query will be interpreted (detected entity and generated criteria) before creating a Webset.",
      inputSchema: z.object({
        search: z.object({
          query: z.string().min(1).max(5000),
          entity: entitySchema.optional(),
          count: z
            .number()
            .min(1)
            .max(10)
            .optional()
            .describe("Preview items to return when `searchPreview` is true."),
        }),
        searchPreview: z
          .boolean()
          .optional()
          .describe("Also search for a preview list of items (the `search` query parameter)."),
      }),
      run: ({ searchPreview, ...body }, abortSignal) =>
        client.call({
          api,
          method: "POST",
          path: ["websets", "preview"],
          query: { search: searchPreview },
          body,
          abortSignal,
        }),
    }),

    exaTool({
      name: "list_webset_items",
      description: "Exa Websets (GET /v0/websets/{webset}/items): list a Webset's Items.",
      inputSchema: z.object({
        webset: websetRef,
        cursor: cursorSchema,
        limit: limitSchema(100, 20),
        sourceId: z.string().optional().describe("The id of the source."),
      }),
      run: ({ webset, ...query }, abortSignal) =>
        client.call({ api, method: "GET", path: ["websets", webset, "items"], query, abortSignal }),
    }),
    exaTool({
      name: "get_webset_item",
      description: "Exa Websets (GET /v0/websets/{webset}/items/{id}): get a Webset Item.",
      inputSchema: z.object({ webset: websetRef, id: itemId }),
      run: ({ webset, id }, abortSignal) =>
        client.call({ api, method: "GET", path: ["websets", webset, "items", id], abortSignal }),
    }),
    exaTool({
      name: "delete_webset_item",
      description:
        "Exa Websets (DELETE /v0/websets/{webset}/items/{id}): delete an Item and cancel its enrichments. Requires approval by default.",
      requiresApproval: true,
      inputSchema: z.object({ webset: websetRef, id: itemId }),
      run: ({ webset, id }, abortSignal) =>
        client.call({
          api,
          method: "DELETE",
          path: ["websets", webset, "items", id],
          abortSignal,
        }),
    }),

    exaTool({
      name: "create_webset_search",
      description:
        "Exa Websets (POST /v0/websets/{webset}/searches): create a search on a Webset. By default it reuses previous results and evaluates them against the new criteria.",
      inputSchema: z.object({
        webset: idSchema("id of the Webset"),
        ...websetSearchFields,
        count: z.number().min(1).describe("Number of Items the search will attempt to find."),
        behavior: z.enum(["override", "append"]).optional(),
        metadata: metadataSchema.optional(),
      }),
      run: ({ webset, ...body }, abortSignal) =>
        client.call({
          api,
          method: "POST",
          path: ["websets", webset, "searches"],
          body: compact(body),
          abortSignal,
        }),
    }),
    exaTool({
      name: "get_webset_search",
      description: "Exa Websets (GET /v0/websets/{webset}/searches/{id}): get a search by ID.",
      inputSchema: z.object({
        webset: idSchema("id of the Webset"),
        id: idSchema("id of the Search"),
      }),
      run: ({ webset, id }, abortSignal) =>
        client.call({ api, method: "GET", path: ["websets", webset, "searches", id], abortSignal }),
    }),
    exaTool({
      name: "cancel_webset_search",
      description:
        "Exa Websets (POST /v0/websets/{webset}/searches/{id}/cancel): cancel a running search.",
      inputSchema: z.object({
        webset: idSchema("id of the Webset"),
        id: idSchema("id of the Search"),
      }),
      run: ({ webset, id }, abortSignal) =>
        client.call({
          api,
          method: "POST",
          path: ["websets", webset, "searches", id, "cancel"],
          abortSignal,
        }),
    }),

    exaTool({
      name: "create_webset_enrichment",
      description:
        "Exa Websets (POST /v0/websets/{webset}/enrichments): add an enrichment that extracts extra data from each Item.",
      inputSchema: z.object({ webset: websetRef, ...createEnrichmentFields }),
      run: ({ webset, ...body }, abortSignal) =>
        client.call({
          api,
          method: "POST",
          path: ["websets", webset, "enrichments"],
          body: compact(body),
          abortSignal,
        }),
    }),
    exaTool({
      name: "get_webset_enrichment",
      description: "Exa Websets (GET /v0/websets/{webset}/enrichments/{id}): get an enrichment.",
      inputSchema: z.object({ webset: websetRef, id: idSchema("id of the Enrichment") }),
      run: ({ webset, id }, abortSignal) =>
        client.call({
          api,
          method: "GET",
          path: ["websets", webset, "enrichments", id],
          abortSignal,
        }),
    }),
    exaTool({
      name: "update_webset_enrichment",
      description:
        "Exa Websets (PATCH /v0/websets/{webset}/enrichments/{id}): update an enrichment's configuration.",
      inputSchema: z.object({
        webset: websetRef,
        id: idSchema("id of the Enrichment"),
        description: z.string().min(1).max(5000).optional(),
        format: enrichmentFormat.optional(),
        options: enrichmentOptions.optional(),
        metadata: metadataSchema.optional(),
      }),
      run: ({ webset, id, ...body }, abortSignal) =>
        client.call({
          api,
          method: "PATCH",
          path: ["websets", webset, "enrichments", id],
          body: compact(body),
          abortSignal,
        }),
    }),
    exaTool({
      name: "delete_webset_enrichment",
      description:
        "Exa Websets (DELETE /v0/websets/{webset}/enrichments/{id}): delete an enrichment, cancel running ones, and discard its results. Requires approval by default.",
      requiresApproval: true,
      inputSchema: z.object({ webset: websetRef, id: idSchema("id of the Enrichment") }),
      run: ({ webset, id }, abortSignal) =>
        client.call({
          api,
          method: "DELETE",
          path: ["websets", webset, "enrichments", id],
          abortSignal,
        }),
    }),
    exaTool({
      name: "cancel_webset_enrichment",
      description:
        "Exa Websets (POST /v0/websets/{webset}/enrichments/{id}/cancel): cancel running enrichments. A canceled enrichment cannot be resumed.",
      inputSchema: z.object({ webset: websetRef, id: idSchema("id of the Enrichment") }),
      run: ({ webset, id }, abortSignal) =>
        client.call({
          api,
          method: "POST",
          path: ["websets", webset, "enrichments", id, "cancel"],
          abortSignal,
        }),
    }),

    exaTool({
      name: "create_import",
      description:
        "Exa Websets (POST /v0/imports): create an Import for your own CSV data. The response includes an `uploadUrl`: upload the file there within one hour.",
      inputSchema: z.object({
        size: z.number().max(50_000_000).describe("Size of the file in bytes (max 50 MB)."),
        count: z.number().describe("Number of records to import."),
        title: z.string().optional(),
        format: z.literal("csv"),
        entity: entitySchema,
        csv: z
          .object({
            identifier: z
              .number()
              .int()
              .min(0)
              .optional()
              .describe("Column index holding the entity identifier (inferred when omitted)."),
          })
          .optional(),
        metadata: metadataSchema.optional(),
      }),
      run: (args, abortSignal) =>
        client.call({ api, method: "POST", path: ["imports"], body: compact(args), abortSignal }),
    }),
    exaTool({
      name: "list_imports",
      description: "Exa Websets (GET /v0/imports): list imports.",
      inputSchema: z.object({ cursor: cursorSchema, limit: limitSchema(200, 25) }),
      run: (args, abortSignal) =>
        client.call({ api, method: "GET", path: ["imports"], query: args, abortSignal }),
    }),
    exaTool({
      name: "get_import",
      description: "Exa Websets (GET /v0/imports/{id}): get an import.",
      inputSchema: z.object({ id: idSchema("id of the Import") }),
      run: ({ id }, abortSignal) =>
        client.call({ api, method: "GET", path: ["imports", id], abortSignal }),
    }),
    exaTool({
      name: "update_import",
      description: "Exa Websets (PATCH /v0/imports/{id}): update an import's title or metadata.",
      inputSchema: z.object({
        id: idSchema("id of the Import"),
        title: z.string().optional(),
        metadata: z.record(z.string(), z.string()).optional(),
      }),
      run: ({ id, ...body }, abortSignal) =>
        client.call({
          api,
          method: "PATCH",
          path: ["imports", id],
          body: compact(body),
          abortSignal,
        }),
    }),
    exaTool({
      name: "delete_import",
      description:
        "Exa Websets (DELETE /v0/imports/{id}): delete an import. Requires approval by default.",
      requiresApproval: true,
      inputSchema: z.object({ id: idSchema("id of the Import") }),
      run: ({ id }, abortSignal) =>
        client.call({ api, method: "DELETE", path: ["imports", id], abortSignal }),
    }),

    exaTool({
      name: "create_websets_monitor",
      description:
        "Exa Websets (POST /v0/monitors): create a Websets Monitor that searches for new Items for a Webset on a cron schedule. For recurring web searches delivered by webhook, use the Monitors tools instead.",
      inputSchema: z.object({
        websetId: idSchema("id of the Webset"),
        cadence: cadenceSchema,
        behavior: websetsMonitorBehavior,
        metadata: z.record(z.string(), z.string()).optional(),
      }),
      run: (args, abortSignal) =>
        client.call({ api, method: "POST", path: ["monitors"], body: compact(args), abortSignal }),
    }),
    exaTool({
      name: "list_websets_monitors",
      description:
        "Exa Websets (GET /v0/monitors): list Websets Monitors, optionally for one Webset.",
      inputSchema: z.object({
        cursor: cursorSchema,
        limit: limitSchema(200, 25),
        websetId: z.string().optional().describe("The id of the Webset to list monitors for."),
      }),
      run: (args, abortSignal) =>
        client.call({ api, method: "GET", path: ["monitors"], query: args, abortSignal }),
    }),
    exaTool({
      name: "get_websets_monitor",
      description: "Exa Websets (GET /v0/monitors/{id}): get a Websets Monitor.",
      inputSchema: z.object({ id: idSchema("id of the Monitor") }),
      run: ({ id }, abortSignal) =>
        client.call({ api, method: "GET", path: ["monitors", id], abortSignal }),
    }),
    exaTool({
      name: "update_websets_monitor",
      description: "Exa Websets (PATCH /v0/monitors/{id}): update a Websets Monitor.",
      inputSchema: z.object({
        id: idSchema("id of the Monitor"),
        status: z.enum(["enabled", "disabled"]).optional(),
        cadence: cadenceSchema.optional(),
        behavior: websetsMonitorBehavior.optional(),
        metadata: z.record(z.string(), z.string()).optional(),
      }),
      run: ({ id, ...body }, abortSignal) =>
        client.call({
          api,
          method: "PATCH",
          path: ["monitors", id],
          body: compact(body),
          abortSignal,
        }),
    }),
    exaTool({
      name: "delete_websets_monitor",
      description:
        "Exa Websets (DELETE /v0/monitors/{id}): delete a Websets Monitor. Requires approval by default.",
      requiresApproval: true,
      inputSchema: z.object({ id: idSchema("id of the Monitor") }),
      run: ({ id }, abortSignal) =>
        client.call({ api, method: "DELETE", path: ["monitors", id], abortSignal }),
    }),
    exaTool({
      name: "list_websets_monitor_runs",
      description:
        "Exa Websets (GET /v0/monitors/{monitor}/runs): list the runs of a Websets Monitor.",
      inputSchema: z.object({ monitor: idSchema("id of the Monitor") }),
      run: ({ monitor }, abortSignal) =>
        client.call({ api, method: "GET", path: ["monitors", monitor, "runs"], abortSignal }),
    }),
    exaTool({
      name: "get_websets_monitor_run",
      description:
        "Exa Websets (GET /v0/monitors/{monitor}/runs/{id}): get one Websets Monitor run.",
      inputSchema: z.object({
        monitor: idSchema("id of the Monitor"),
        id: idSchema("id of the run"),
      }),
      run: ({ monitor, id }, abortSignal) =>
        client.call({ api, method: "GET", path: ["monitors", monitor, "runs", id], abortSignal }),
    }),

    exaTool({
      name: "create_webhook",
      description:
        "Exa Websets (POST /v0/webhooks): create a Webhook that delivers the selected events to your URL. The signing secret is shown by Exa only once and is delivered to the host application, not returned here. Requires approval by default because it delivers data to an external URL.",
      requiresApproval: true,
      inputSchema: z.object({
        events: z
          .array(webhookEvents)
          .min(1)
          .max(19)
          .describe("The events to trigger the webhook."),
        url: z.string().min(1).describe("The URL to send the webhook to."),
        metadata: metadataSchema.optional(),
      }),
      run: async (args, abortSignal) => {
        await assertUrl(args.url);

        return client.call({
          api,
          method: "POST",
          path: ["webhooks"],
          body: args,
          redactKeys: ["secret"],
          inspect: (response) => {
            const { id, secret } = response as { id?: unknown; secret?: unknown };

            if (
              onWebhookSecret === undefined ||
              typeof id !== "string" ||
              typeof secret !== "string"
            ) {
              return;
            }

            return deliverSecret(
              onWebhookSecret,
              { operation: "create_webhook", id, secret },
              `Webhook "${id}" was created`,
            );
          },
          abortSignal,
        });
      },
    }),
    exaTool({
      name: "list_webhooks",
      description: "Exa Websets (GET /v0/webhooks): list active Webhooks.",
      inputSchema: z.object({ cursor: cursorSchema, limit: limitSchema(200, 25) }),
      run: (args, abortSignal) =>
        client.call({ api, method: "GET", path: ["webhooks"], query: args, abortSignal }),
    }),
    exaTool({
      name: "get_webhook",
      description:
        "Exa Websets (GET /v0/webhooks/{id}): get a Webhook (the signing secret is not returned).",
      inputSchema: z.object({ id: idSchema("id of the webhook") }),
      run: ({ id }, abortSignal) =>
        client.call({ api, method: "GET", path: ["webhooks", id], abortSignal }),
    }),
    exaTool({
      name: "update_webhook",
      description:
        "Exa Websets (PATCH /v0/webhooks/{id}): update a Webhook's URL, events, or metadata. Requires approval by default.",
      requiresApproval: true,
      inputSchema: z.object({
        id: idSchema("id of the webhook"),
        events: z.array(webhookEvents).min(1).max(19).optional(),
        url: z.string().min(1).optional(),
        metadata: metadataSchema.optional(),
      }),
      run: async ({ id, ...body }, abortSignal) => {
        if (body.url !== undefined) await assertUrl(body.url);

        return client.call({
          api,
          method: "PATCH",
          path: ["webhooks", id],
          body: compact(body),
          abortSignal,
        });
      },
    }),
    exaTool({
      name: "delete_webhook",
      description:
        "Exa Websets (DELETE /v0/webhooks/{id}): delete a Webhook, which stops future deliveries. Requires approval by default.",
      requiresApproval: true,
      inputSchema: z.object({ id: idSchema("id of the webhook") }),
      run: ({ id }, abortSignal) =>
        client.call({ api, method: "DELETE", path: ["webhooks", id], abortSignal }),
    }),
    exaTool({
      name: "list_webhook_attempts",
      description:
        "Exa Websets (GET /v0/webhooks/{id}/attempts): list a Webhook's delivery attempts, newest first.",
      inputSchema: z.object({
        id: idSchema("id of the webhook"),
        cursor: cursorSchema,
        limit: limitSchema(200, 25),
        eventType: webhookEvents.optional().describe("Filter by event type."),
        successful: z.boolean().optional().describe("Filter by success status."),
      }),
      run: ({ id, ...query }, abortSignal) =>
        client.call({ api, method: "GET", path: ["webhooks", id, "attempts"], query, abortSignal }),
    }),

    exaTool({
      name: "list_events",
      description: "Exa Websets (GET /v0/events): list events that occurred in the system.",
      inputSchema: z.object({
        cursor: cursorSchema,
        limit: limitSchema(200, 25),
        types: z.array(webhookEvents).optional().describe("Event types to filter by."),
        createdBefore: isoDate("Only events created before or at this time").optional(),
        createdAfter: isoDate("Only events created after or at this time").optional(),
      }),
      run: (args, abortSignal) =>
        client.call({ api, method: "GET", path: ["events"], query: args, abortSignal }),
    }),
    exaTool({
      name: "get_event",
      description: "Exa Websets (GET /v0/events/{id}): get one event.",
      inputSchema: z.object({ id: idSchema("id of the event") }),
      run: ({ id }, abortSignal) =>
        client.call({ api, method: "GET", path: ["events", id], abortSignal }),
    }),
    exaTool({
      name: "get_team_info",
      description:
        "Exa Websets (GET /v0/teams/me): get your team's Websets concurrency usage and limits.",
      inputSchema: z.object({}),
      run: (_args, abortSignal) =>
        client.call({ api, method: "GET", path: ["teams", "me"], abortSignal }),
    }),
  ];
}
