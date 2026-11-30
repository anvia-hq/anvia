import { createTool, type AnyTool, type ToolCallContext } from "@anvia/core/tool";
import { z } from "zod";
import type { ExaClient } from "./client";
import type { ExaToolName, ExaWebhookSecretEvent } from "./types";

export type ExaToolContext = {
  client: ExaClient;
  /** Throws when a model-supplied URL violates the SSRF / host policy. */
  assertUrl(url: string): Promise<void>;
  onWebhookSecret?: ((event: ExaWebhookSecretEvent) => void | Promise<void>) | undefined;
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
  const base = {
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    handler: (args: z.output<Schema>, context: ToolCallContext) =>
      definition.run(args, context?.abortSignal),
  };

  if (definition.requiresApproval === true) {
    return createTool({ ...base, requiresApproval: true });
  }

  return createTool(base);
}

/** Removes undefined values so optional tool arguments are not sent to Exa as null. */
export function compact<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/**
 * Hands a one-time secret to the host. The resource already exists by now, so a failing callback
 * is reported with the resource id (and without the secret) instead of silently losing the secret.
 */
export async function deliverSecret<Event extends { secret: string }>(
  deliver: (event: Event) => void | Promise<void>,
  event: Event,
  outcome: string,
): Promise<void> {
  try {
    await deliver(event);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);

    throw new Error(
      `${outcome}, but delivering its secret failed: ${reason.split(event.secret).join("[redacted]")}`,
    );
  }
}
