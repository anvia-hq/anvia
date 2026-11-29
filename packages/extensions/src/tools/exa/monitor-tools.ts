import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import { compact, deliverSecret, exaTool, type ExaToolContext } from "./define";
import {
  cursorSchema,
  domainList,
  idSchema,
  limitSchema,
  monitorContentsOptions,
  searchOutputSchema,
} from "./schemas";

const monitorSearchFields = {
  numResults: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Number of results per run (default 10, max 100)."),
  includeDomains: domainList("include").optional(),
  excludeDomains: domainList("exclude").optional(),
  contents: monitorContentsOptions.optional(),
};

const monitorSearch = z
  .object({
    query: z.string().min(1).describe("The query string for the search."),
    ...monitorSearchFields,
  })
  .describe("The search the monitor runs on each schedule tick.");

const monitorSearchUpdate = z
  .object({ query: z.string().min(1).optional(), ...monitorSearchFields })
  .describe("Partial search params to merge into the existing search.");

const trigger = z
  .object({
    type: z.literal("interval"),
    period: z
      .string()
      .describe(
        'How often the monitor runs, a single-unit duration such as "1h", "6h", "1d", "7d". Minimum 1h.',
      ),
  })
  .describe("The schedule.");

const monitorMetadata = z
  .record(z.string(), z.string())
  .describe("Key-value metadata echoed back in webhook deliveries.");

const monitorWebhookEvents = z
  .array(
    z.enum([
      "monitor.created",
      "monitor.updated",
      "monitor.deleted",
      "monitor.run.created",
      "monitor.run.completed",
    ]),
  )
  .optional()
  .describe("Events to subscribe to (default all).");

const monitorWebhook = z.object({
  url: z.string().min(1).describe("HTTPS URL that receives webhook events."),
  events: monitorWebhookEvents,
});

const monitorStatus = z.enum(["active", "paused", "disabled"]);
const monitorId = z.object({ id: idSchema("monitor ID") });

export function monitorTools({ client, assertUrl, onWebhookSecret }: ExaToolContext): AnyTool[] {
  return [
    exaTool({
      name: "create_monitor",
      description:
        "Exa Monitors (POST /monitors): create a monitor that runs a search on a schedule and sends only new results to your webhook. The webhook signing secret is shown by Exa only once and is delivered to the host application, not returned here. Requires approval by default because it delivers data to an external URL.",
      requiresApproval: true,
      inputSchema: z.object({
        name: z.string().optional().describe("An optional name for the monitor."),
        search: monitorSearch,
        trigger: trigger.optional(),
        outputSchema: searchOutputSchema.optional(),
        metadata: monitorMetadata.optional(),
        webhook: monitorWebhook,
      }),
      run: async (args, abortSignal) => {
        await assertUrl(args.webhook.url);

        return client.call({
          method: "POST",
          path: ["monitors"],
          body: compact(args),
          redactKeys: ["webhookSecret"],
          inspect: (response) => {
            const { id, webhookSecret } = response as { id?: unknown; webhookSecret?: unknown };

            if (
              onWebhookSecret === undefined ||
              typeof id !== "string" ||
              typeof webhookSecret !== "string"
            ) {
              return;
            }

            return deliverSecret(
              onWebhookSecret,
              { operation: "create_monitor", id, secret: webhookSecret },
              `Monitor "${id}" was created`,
            );
          },
          abortSignal,
        });
      },
    }),
    exaTool({
      name: "list_monitors",
      description:
        "Exa Monitors (GET /monitors): list monitors, filtered by status, name, or metadata.",
      inputSchema: z.object({
        status: monitorStatus.optional().describe("Filter monitors by status."),
        name: z
          .string()
          .max(250)
          .optional()
          .describe("Filter by name (case-insensitive substring match)."),
        metadata: monitorMetadata.optional(),
        cursor: cursorSchema,
        limit: limitSchema(100, 50),
      }),
      run: (args, abortSignal) =>
        client.call({ method: "GET", path: ["monitors"], query: args, abortSignal }),
    }),
    exaTool({
      name: "get_monitor",
      description: "Exa Monitors (GET /monitors/{id}): retrieve a monitor by ID.",
      inputSchema: monitorId,
      run: ({ id }, abortSignal) =>
        client.call({ method: "GET", path: ["monitors", id], abortSignal }),
    }),
    exaTool({
      name: "update_monitor",
      description:
        "Exa Monitors (PATCH /monitors/{id}): update a monitor. All fields are optional; set `trigger` to null to remove the schedule. Requires approval by default.",
      requiresApproval: true,
      inputSchema: z.object({
        id: idSchema("monitor ID"),
        name: z.string().optional(),
        status: z.enum(["active", "paused"]).optional().describe("Set to active or paused."),
        search: monitorSearchUpdate.optional(),
        trigger: trigger.nullable().optional(),
        outputSchema: searchOutputSchema.optional(),
        metadata: monitorMetadata.optional(),
        webhook: z
          .object({ url: z.string().min(1).optional(), events: monitorWebhookEvents })
          .optional(),
      }),
      run: async ({ id, ...body }, abortSignal) => {
        if (body.webhook?.url !== undefined) await assertUrl(body.webhook.url);

        return client.call({
          method: "PATCH",
          path: ["monitors", id],
          body: compact(body),
          abortSignal,
        });
      },
    }),
    exaTool({
      name: "delete_monitor",
      description:
        "Exa Monitors (DELETE /monitors/{id}): permanently delete a monitor. Requires approval by default.",
      requiresApproval: true,
      inputSchema: monitorId,
      run: ({ id }, abortSignal) =>
        client.call({ method: "DELETE", path: ["monitors", id], abortSignal }),
    }),
    exaTool({
      name: "trigger_monitor",
      description:
        "Exa Monitors (POST /monitors/{id}/trigger): run a monitor immediately, regardless of its schedule.",
      inputSchema: monitorId,
      run: ({ id }, abortSignal) =>
        client.call({ method: "POST", path: ["monitors", id, "trigger"], abortSignal }),
    }),
    exaTool({
      name: "batch_monitors",
      description:
        "Exa Monitors (POST /monitors/batch): delete, pause, or unpause every monitor matching a filter. dry_run defaults to true and only previews the affected monitors; repeat until has_more is false. Requires approval by default.",
      requiresApproval: true,
      inputSchema: z.object({
        action: z.enum(["delete", "pause", "unpause"]),
        filter: z
          .object({
            name: z.string().max(250).optional(),
            status: monitorStatus.optional(),
            metadata: z.record(z.string(), z.string().max(1000)).optional(),
          })
          .describe("At least one filter field is required."),
        dry_run: z
          .boolean()
          .optional()
          .describe("Preview the affected monitors without acting (default true)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(500)
          .optional()
          .describe("Monitors per request (default 50)."),
      }),
      run: (args, abortSignal) => {
        const { name, status, metadata } = args.filter;

        if (name === undefined && status === undefined && metadata === undefined) {
          throw new Error("batch_monitors requires at least one filter field.");
        }

        return client.call({
          method: "POST",
          path: ["monitors", "batch"],
          body: compact(args),
          abortSignal,
        });
      },
    }),
    exaTool({
      name: "list_monitor_runs",
      description: "Exa Monitors (GET /monitors/{id}/runs): list a monitor's runs, newest first.",
      inputSchema: z.object({
        id: idSchema("monitor ID"),
        cursor: cursorSchema,
        limit: limitSchema(100, 50),
      }),
      run: ({ id, ...query }, abortSignal) =>
        client.call({ method: "GET", path: ["monitors", id, "runs"], query, abortSignal }),
    }),
    exaTool({
      name: "get_monitor_run",
      description:
        "Exa Monitors (GET /monitors/{id}/runs/{runId}): retrieve one monitor run, including its output when completed.",
      inputSchema: z.object({
        id: idSchema("monitor ID"),
        runId: idSchema("run ID"),
      }),
      run: ({ id, runId }, abortSignal) =>
        client.call({ method: "GET", path: ["monitors", id, "runs", runId], abortSignal }),
    }),
  ];
}
