import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import { compact, deliverSecret, exaTool, type ExaToolContext } from "./define";
import { idSchema, isoDate } from "./schemas";
import type { ExaTeamManagementOptions } from "./types";

/** `id` and `secret` both carry the key's secret in Team Management responses. */
const SECRET_KEYS = ["id", "secret"] as const;

const publicId = idSchema("publicId of the API key");
const keyFields = {
  name: z.string().optional().describe("Name of the API key."),
  rateLimit: z.number().int().optional().describe("Rate limit in requests per second."),
  budgetCents: z
    .number()
    .int()
    .min(0)
    .nullable()
    .optional()
    .describe("Spending budget for the current billing period, in cents. null removes it."),
};

function readNewKey(response: unknown): { publicId: string; secret: string } {
  const apiKey = (response as { apiKey?: { publicId?: unknown; secret?: unknown } } | undefined)
    ?.apiKey;

  if (typeof apiKey?.publicId !== "string" || typeof apiKey.secret !== "string") {
    throw new Error("Exa returned an API key response without publicId and secret.");
  }

  return { publicId: apiKey.publicId, secret: apiKey.secret };
}

/**
 * Team Management tools. API key secrets (`secret`, and the `id` field that duplicates it) are
 * removed from every result; a created or rotated secret is delivered only to `onSecret`.
 */
export function teamTools({ client }: ExaToolContext, team: ExaTeamManagementOptions): AnyTool[] {
  const api = "team" as const;
  const { onSecret } = team;
  const tools: AnyTool[] = [];

  if (onSecret !== undefined) {
    tools.push(
      exaTool({
        name: "create_api_key",
        description:
          "Exa Team Management (POST /api-keys): create an API key for your team. The new secret is delivered to the host application, not returned here. Requires approval by default.",
        requiresApproval: true,
        inputSchema: z.object(keyFields),
        run: (args, abortSignal) =>
          client.call({
            api,
            method: "POST",
            path: ["api-keys"],
            body: compact(args),
            redactKeys: SECRET_KEYS,
            inspect: (response) => {
              const key = readNewKey(response);

              return deliverSecret(
                onSecret,
                { operation: "create_api_key", ...key },
                `API key "${key.publicId}" was created`,
              );
            },
            abortSignal,
          }),
      }),
    );
  }

  tools.push(
    exaTool({
      name: "list_api_keys",
      description:
        "Exa Team Management (GET /api-keys): list your team's API keys with their metadata (secrets are never shown).",
      inputSchema: z.object({
        api_key_id: z.string().optional().describe("publicId of a single key to return."),
      }),
      run: (args, abortSignal) =>
        client.call({
          api,
          method: "GET",
          path: ["api-keys"],
          query: args,
          redactKeys: SECRET_KEYS,
          abortSignal,
        }),
    }),
    exaTool({
      name: "get_api_key",
      description:
        "Exa Team Management (GET /api-keys/{id}): get an API key's details by publicId.",
      inputSchema: z.object({ id: publicId }),
      run: ({ id }, abortSignal) =>
        client.call({
          api,
          method: "GET",
          path: ["api-keys", id],
          redactKeys: SECRET_KEYS,
          abortSignal,
        }),
    }),
    exaTool({
      name: "update_api_key",
      description:
        "Exa Team Management (PUT /api-keys/{id}): update an API key's name, rate limit, or budget. Requires approval by default.",
      requiresApproval: true,
      inputSchema: z.object({ id: publicId, ...keyFields }),
      run: ({ id, ...body }, abortSignal) =>
        client.call({
          api,
          method: "PUT",
          path: ["api-keys", id],
          body: compact(body),
          redactKeys: SECRET_KEYS,
          abortSignal,
        }),
    }),
  );

  if (onSecret !== undefined) {
    tools.push(
      exaTool({
        name: "rotate_api_key",
        description:
          "Exa Team Management (POST /api-keys/{id}/rotate): replace an API key's secret, keeping the old one valid for a grace period. The new secret is delivered to the host application, not returned here. Requires approval by default.",
        requiresApproval: true,
        inputSchema: z.object({
          id: publicId,
          gracePeriodSeconds: z
            .number()
            .int()
            .min(0)
            .max(7_776_000)
            .describe(
              "How long the old secret keeps working, in seconds (max 90 days). 0 revokes it now.",
            ),
          force: z
            .boolean()
            .optional()
            .describe(
              "Rotate even if an earlier rotation's old secret is still in its grace period.",
            ),
        }),
        run: ({ id, ...body }, abortSignal) =>
          client.call({
            api,
            method: "POST",
            path: ["api-keys", id, "rotate"],
            body: compact(body),
            redactKeys: SECRET_KEYS,
            inspect: (response) => {
              const key = readNewKey(response);

              return deliverSecret(
                onSecret,
                { operation: "rotate_api_key", ...key },
                `API key "${key.publicId}" was rotated`,
              );
            },
            abortSignal,
          }),
      }),
    );
  }

  tools.push(
    exaTool({
      name: "revoke_previous_api_key_secret",
      description:
        "Exa Team Management (POST /api-keys/{id}/revoke-previous): end a rotation's grace period early so the old secret stops working now. Requires approval by default.",
      requiresApproval: true,
      inputSchema: z.object({ id: publicId }),
      run: ({ id }, abortSignal) =>
        client.call({
          api,
          method: "POST",
          path: ["api-keys", id, "revoke-previous"],
          redactKeys: SECRET_KEYS,
          abortSignal,
        }),
    }),
    exaTool({
      name: "delete_api_key",
      description:
        "Exa Team Management (DELETE /api-keys/{id}): permanently delete an API key. Requires approval by default.",
      requiresApproval: true,
      inputSchema: z.object({ id: publicId }),
      run: ({ id }, abortSignal) =>
        client.call({ api, method: "DELETE", path: ["api-keys", id], abortSignal }),
    }),
    exaTool({
      name: "get_api_key_usage",
      description:
        "Exa Team Management (GET /api-keys/{id}/usage): get usage and billing data for an API key.",
      inputSchema: z.object({
        id: publicId,
        start_date: isoDate("Start of the usage period (default 30 days ago)").optional(),
        end_date: isoDate("End of the usage period (default now)").optional(),
        group_by: z
          .enum(["hour", "day", "month"])
          .optional()
          .describe("Has no effect on the response."),
      }),
      run: ({ id, ...query }, abortSignal) =>
        client.call({
          api,
          method: "GET",
          path: ["api-keys", id, "usage"],
          query,
          redactKeys: ["api_key_id"],
          abortSignal,
        }),
    }),
    exaTool({
      name: "get_team_credits",
      description:
        "Exa Team Management (GET /credits): get your team's remaining credit balance in USD.",
      inputSchema: z.object({}),
      run: (_args, abortSignal) =>
        client.call({ api, method: "GET", path: ["credits"], abortSignal }),
    }),
  );

  return tools;
}
