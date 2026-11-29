import { type AnyTool, createTool } from "@anvia/core/tool";
import { z } from "zod";
import type { TwelveDataClient } from "./client";

/** Account tools: `api_usage` reports the credits used this minute and the plan's limits. */
export function accountTools(client: TwelveDataClient): AnyTool[] {
  const apiUsage = createTool({
    name: "api_usage",
    description:
      "Get the API credits used in the current minute (current_usage) and the plan's per-minute limit (plan_limit). The free Basic plan also reports daily_usage and plan_daily_limit. Costs 1 API credit. Call it before large batches to stay under the limit.",
    inputSchema: z.object({
      timezone: z
        .string()
        .min(1)
        .optional()
        .describe("UTC or an IANA timezone name such as America/New_York (default UTC)."),
    }),
    async handler(args, context) {
      return client.request(
        "/api_usage",
        { timezone: args.timezone },
        { abortSignal: context.abortSignal },
      );
    },
  });

  return [apiUsage];
}
