import { createTool, type AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import type { ExaClient, ExaRequest } from "./client";
import type { ExaToolName } from "./types";

export type ExaToolContext = {
  client: ExaClient;
  /** Throws when a model-supplied URL violates the SSRF / host policy. */
  assertUrl(url: string): Promise<void>;
};

type ExaToolDefinition<Schema extends z.ZodObject> = {
  name: ExaToolName;
  description: string;
  inputSchema: Schema;
  /** Gate the tool behind approval by default (callers can still override per tool). */
  requiresApproval?: boolean;
  run(args: z.output<Schema>, abortSignal: AbortSignal | undefined): Promise<unknown>;
};

export function exaTool<Schema extends z.ZodObject>(
  definition: ExaToolDefinition<Schema>,
): AnyTool {
  return createTool({
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    ...(definition.requiresApproval === true ? { requiresApproval: true } : {}),
    handler: (args: z.output<Schema>, context) => definition.run(args, context?.abortSignal),
  });
}

/** Removes undefined values so optional tool arguments are not sent to Exa as null. */
export function compact<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export function request(call: ExaRequest, abortSignal: AbortSignal | undefined): ExaRequest {
  return { ...call, abortSignal };
}
