import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import { compact, exaTool, type ExaToolContext } from "./define";
import {
  cursorSchema,
  idSchema,
  jsonSchemaObject,
  limitSchema,
  userIdentifierSchema,
} from "./schemas";

const runId = idSchema("Agent run ID (prefixed agent_run_)");
const records = z.array(z.record(z.string(), z.unknown()));

const BATCH_BETA = { "exa-beta": "batches-2026-06-06" };

const batchId = z.object({ id: idSchema("batch ID") });

export function agentTools({ client }: ExaToolContext): AnyTool[] {
  return [
    exaTool({
      name: "create_agent_run",
      description:
        "Exa Agent (POST /agent/runs): start an asynchronous Agent run for deep research, list building, or enrichment. Returns the run immediately; poll it with the get tool. Costs money, scaled by `effort`.",
      inputSchema: z.object({
        query: z.string().min(1).describe("Natural-language question or instructions."),
        systemPrompt: z.string().optional().describe("Additional instructions for the run."),
        effort: z
          .enum(["minimal", "low", "medium", "high", "xhigh", "auto", "ultra"])
          .optional()
          .describe("Cost and reasoning effort (default auto)."),
        input: z
          .object({
            data: records.optional().describe("Records the agent should process or enrich."),
            exclusion: records.optional().describe("Records or entities the agent should avoid."),
          })
          .optional(),
        outputSchema: jsonSchemaObject
          .nullable()
          .optional()
          .describe("JSON Schema for validated structured output in `output.structured`."),
        previousRunId: z
          .string()
          .min(1)
          .max(200)
          .regex(/^[A-Za-z0-9_.:-]+$/)
          .optional()
          .describe("Continue from a previous Agent run."),
        metadata: z.record(z.string(), z.string()).optional(),
        dataSources: z
          .array(z.object({ provider: z.string().min(1) }))
          .max(5)
          .optional()
          .describe("Exa Connect data providers to enable, e.g. { provider: 'fiber' }."),
        budget: z
          .object({
            maxCostDollars: z.number().min(1).max(100).optional(),
            maxDurationSeconds: z.number().int().min(300).max(10_800).optional(),
          })
          .optional()
          .describe("Per-run cost limit ($1-$100) and, for ultra effort, a duration limit."),
        userIdentifier: userIdentifierSchema.optional(),
        exaBeta: z
          .array(z.string().min(1))
          .optional()
          .describe("Beta feature tokens sent in the Exa-Beta header."),
      }),
      run: ({ exaBeta, ...body }, abortSignal) =>
        client.call({
          method: "POST",
          path: ["agent", "runs"],
          body: compact(body),
          headers: exaBeta === undefined ? undefined : { "exa-beta": exaBeta.join(",") },
          abortSignal,
        }),
    }),
    exaTool({
      name: "list_agent_runs",
      description: "Exa Agent (GET /agent/runs): list Agent runs, newest first.",
      inputSchema: z.object({ limit: limitSchema(100, 20), cursor: cursorSchema }),
      run: (args, abortSignal) =>
        client.call({ method: "GET", path: ["agent", "runs"], query: args, abortSignal }),
    }),
    exaTool({
      name: "get_agent_run",
      description:
        "Exa Agent (GET /agent/runs/{id}): retrieve an Agent run, including its status and output once finished.",
      inputSchema: z.object({ id: runId }),
      run: ({ id }, abortSignal) =>
        client.call({ method: "GET", path: ["agent", "runs", id], abortSignal }),
    }),
    exaTool({
      name: "cancel_agent_run",
      description:
        "Exa Agent (POST /agent/runs/{id}/cancel): cancel a queued or running run immediately without results. Usage so far is billed.",
      inputSchema: z.object({ id: runId }),
      run: ({ id }, abortSignal) =>
        client.call({ method: "POST", path: ["agent", "runs", id, "cancel"], abortSignal }),
    }),
    exaTool({
      name: "stop_agent_run",
      description:
        "Exa Agent (POST /agent/runs/{id}/stop): stop a running run early and keep the results gathered so far (high, xhigh, and ultra effort).",
      inputSchema: z.object({ id: runId }),
      run: ({ id }, abortSignal) =>
        client.call({ method: "POST", path: ["agent", "runs", id, "stop"], abortSignal }),
    }),
    exaTool({
      name: "delete_agent_run",
      description:
        "Exa Agent (DELETE /agent/runs/{id}): delete a stored Agent run. Requires approval by default.",
      requiresApproval: true,
      inputSchema: z.object({ id: runId }),
      run: ({ id }, abortSignal) =>
        client.call({ method: "DELETE", path: ["agent", "runs", id], abortSignal }),
    }),
    exaTool({
      name: "list_agent_run_events",
      description:
        "Exa Agent (GET /agent/runs/{id}/events): list the stored events of an Agent run.",
      inputSchema: z.object({
        id: runId,
        limit: limitSchema(100, 20),
        cursor: cursorSchema,
      }),
      run: ({ id, ...query }, abortSignal) =>
        client.call({ method: "GET", path: ["agent", "runs", id, "events"], query, abortSignal }),
    }),
    exaTool({
      name: "create_batch",
      description:
        "Exa Batch (POST /batches): submit many /search or /agent/runs requests to run asynchronously. Poll with the get tool; the finished batch exposes a resultsUrl.",
      inputSchema: z.object({
        requests: z
          .array(
            z.object({
              customId: z
                .string()
                .min(1)
                .max(64)
                .describe("Your unique handle for this request within the batch."),
              method: z.literal("POST").optional(),
              url: z.enum(["/search", "/agent/runs"]).describe("Target API route."),
              body: z
                .record(z.string(), z.unknown())
                .describe("Request body for the target route. `stream` is not allowed."),
            }),
          )
          .min(1),
        metadata: z.record(z.string(), z.string()).optional(),
      }),
      run: (args, abortSignal) => {
        const ids = new Set<string>();

        for (const item of args.requests) {
          if (ids.has(item.customId)) {
            throw new Error(`Duplicate customId "${item.customId}" in create_batch.`);
          }

          if (item.body.stream === true) {
            throw new Error("create_batch requests must not set stream: true.");
          }

          ids.add(item.customId);
        }

        return client.call({
          method: "POST",
          path: ["batches"],
          body: {
            ...args,
            requests: args.requests.map((item) => ({ ...item, method: "POST" })),
          },
          headers: BATCH_BETA,
          abortSignal,
        });
      },
    }),
    exaTool({
      name: "list_batches",
      description: "Exa Batch (GET /batches): list batches, newest first.",
      inputSchema: z.object({
        cursor: cursorSchema,
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe("Batches per page (default 100)."),
        status: z.literal("completed").optional().describe("Return only completed batches."),
      }),
      run: (args, abortSignal) =>
        client.call({
          method: "GET",
          path: ["batches"],
          query: args,
          headers: BATCH_BETA,
          abortSignal,
        }),
    }),
    exaTool({
      name: "get_batch",
      description: "Exa Batch (GET /batches/{id}): retrieve a batch by ID.",
      inputSchema: batchId,
      run: ({ id }, abortSignal) =>
        client.call({ method: "GET", path: ["batches", id], headers: BATCH_BETA, abortSignal }),
    }),
    exaTool({
      name: "cancel_batch",
      description:
        "Exa Batch (POST /batches/{id}/cancel): stop scheduling new requests in a batch and drain in-flight work.",
      inputSchema: batchId,
      run: ({ id }, abortSignal) =>
        client.call({
          method: "POST",
          path: ["batches", id, "cancel"],
          headers: BATCH_BETA,
          abortSignal,
        }),
    }),
    exaTool({
      name: "delete_batch",
      description:
        "Exa Batch (DELETE /batches/{id}): delete a batch in a terminal status. Requires approval by default.",
      requiresApproval: true,
      inputSchema: batchId,
      run: ({ id }, abortSignal) =>
        client.call({ method: "DELETE", path: ["batches", id], headers: BATCH_BETA, abortSignal }),
    }),
  ];
}
