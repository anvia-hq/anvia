import { type AnyTool, createTool } from "@anvia/core/tool";
import { z } from "zod";
import { boundResponse, type ResponseLimits } from "./bound";
import type { TwelveDataClient, TwelveDataParams } from "./client";

export type EndpointSpec = {
  /** Tool name: the endpoint path with `/` as `_` (`/time_series/cross` is `time_series_cross`). */
  name: string;
  /** REST path. `{name}` segments are filled from the matching input field. */
  path: string;
  description: string;
  /** The endpoint's documented parameters. */
  shape: z.ZodRawShape;
  /**
   * Set when the API returns every record unless `outputsize` is passed (symbol catalogs). The
   * tool then sends the call's `maxPoints` as `outputsize` so the response stays small.
   */
  unboundedList?: boolean;
  /** Set when the response is a single object, so the tool takes no `maxPoints` input. */
  single?: boolean;
};

/** Builds one read-only tool that calls one Twelve Data endpoint through the shared client. */
export function endpointTool(
  client: TwelveDataClient,
  limits: ResponseLimits,
  spec: EndpointSpec,
): AnyTool {
  const maxPointsField = z
    .number()
    .int()
    .min(1)
    .max(limits.maxPointsLimit)
    .optional()
    .describe(
      `Maximum list items to return (default ${limits.maxPoints}, max ${limits.maxPointsLimit}). Longer lists are cut after that many items, in the API's order (newest first unless order=asc).`,
    );
  const inputSchema = z.object(
    spec.single === true ? spec.shape : { ...spec.shape, maxPoints: maxPointsField },
  );

  const tool = createTool({
    name: spec.name,
    description: spec.description,
    inputSchema,
    handler: async (args, context) => {
      const { maxPoints: requested, ...rest } = args as Record<string, unknown>;
      const outputsize = typeof rest.outputsize === "number" ? rest.outputsize : undefined;
      const maxPoints =
        typeof requested === "number" ? requested : Math.max(limits.maxPoints, outputsize ?? 0);
      let path = spec.path;
      const params: TwelveDataParams = {};

      for (const [key, value] of Object.entries(rest)) {
        if (value === undefined) continue;

        const token = `{${key}}`;

        if (path.includes(token)) {
          path = path.replace(token, encodeURIComponent(String(value)));
        } else {
          params[key] = value as string | number | boolean;
        }
      }

      if (spec.unboundedList === true && params.outputsize === undefined) {
        params.outputsize = maxPoints;
      }

      const body = await client.request(path, params, { abortSignal: context.abortSignal });

      return boundResponse(body, { maxPoints, maxChars: limits.maxChars });
    },
  });

  return tool as unknown as AnyTool;
}

export function endpointTools(
  client: TwelveDataClient,
  limits: ResponseLimits,
  specs: readonly EndpointSpec[],
): AnyTool[] {
  return specs.map((spec) => endpointTool(client, limits, spec));
}
