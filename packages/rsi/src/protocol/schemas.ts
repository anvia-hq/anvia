import type { JsonObject, JsonValue, ToolChoice } from "@anvia/core/completion";
import { z } from "zod";
import { RsiError } from "../errors.js";
import { normalizeScopeKey } from "../runtime/scope.js";
import type { HarnessPatch, RsiFeedbackInput, RsiRunRole, RsiToolStubOptions } from "../types.js";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_LIST_LIMIT = 1_000;
const MAX_OVERVIEW_REVISION_LIMIT = 200;
const MAX_REPLAY_RUN_IDS = 100;
const MAX_JSON_DEPTH = 32;
const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2}))?$/;

/** Raised when an HTTP request body, query string, or path parameter fails protocol validation. */
export class RsiProtocolError extends RsiError {
  readonly status: number;
  readonly issues: readonly string[];

  constructor(
    message: string,
    options?: { readonly status?: number; readonly issues?: readonly string[] },
  ) {
    super("RSI_PROTOCOL_ERROR", message);
    this.name = "RsiProtocolError";
    this.status = options?.status ?? 400;
    this.issues = Object.freeze([...(options?.issues ?? [])]);
  }
}

/** Canonical error code returned in JSON responses from `@anvia/rsi/http`. */
export type RsiHttpErrorCode =
  | "invalid_request"
  | "unsupported_media_type"
  | "payload_too_large"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "method_not_allowed"
  | "bounds_error"
  | "state_conflict"
  | "lock_conflict"
  | "storage_error"
  | "internal_error";

/** Standard JSON error envelope returned by `@anvia/rsi/http` and parsed by `@anvia/rsi/client`. */
export type RsiHttpErrorBody = {
  readonly error: {
    readonly code: RsiHttpErrorCode;
    readonly message: string;
    readonly issues?: readonly string[] | undefined;
  };
};

/** Fine-grained action identifiers passed to the `@anvia/rsi/http` `authorize` callback. */
export type RsiHttpAction =
  | "list_agents"
  | "overview"
  | "get_rollout"
  | "list_rollouts"
  | "list_revisions"
  | "get_revision"
  | "get_receipt"
  | "diff_revisions"
  | "get_metrics"
  | "list_cycles"
  | "list_runs"
  | "record_feedback"
  | "evolve"
  | "check_rollouts"
  | "approve"
  | "reject"
  | "promote"
  | "rollback"
  | "pause"
  | "resume"
  | "set_scope_override"
  | "clear_scope"
  | "replay";

/** Wire-safe subset of `RsiToolStubOptions` accepted over JSON (strictly offline, no live tools or callbacks). */
export type RsiReplayStubWireOptions = Pick<
  RsiToolStubOptions,
  "matchMode" | "reuseMatched" | "parseJsonResults"
> & {
  readonly onUnmatched?: "error" | undefined;
};

/** Wire payload for `POST /feedback` or `POST /runs/:runId/feedback`. */
export type RsiFeedbackRequestBody = RsiFeedbackInput & {
  readonly runId?: string | undefined;
};

/** Wire payload for `POST /revisions/:revisionId/approve`. */
export type RsiApproveRequestBody = {
  readonly directPromote?: boolean | undefined;
};

/** Wire payload for `POST /revisions/:revisionId/reject`. */
export type RsiRejectRequestBody = {
  readonly reason?: string | undefined;
};

/** Wire payload for `POST /rollout/rollback`. */
export type RsiRollbackRequestBody = {
  readonly targetRevisionId?: string | undefined;
  readonly reason?: string | undefined;
  readonly scopeKey?: string | undefined;
};

/** Wire payload for scope-targeted control actions (`evolve`, `checkRollouts`, `pause`, `resume`). */
export type RsiScopeRequestBody = {
  readonly scopeKey?: string | undefined;
};

/** Wire payload for `PUT /scopes/:scopeKey/override`. */
export type RsiSetScopeOverrideRequestBody = {
  readonly patch: HarnessPatch;
  readonly rationale?: string | undefined;
  readonly evaluate?: boolean | undefined;
  readonly directPromote?: boolean | undefined;
};

/** Wire payload for `POST /replay`. */
export type RsiReplayRequestBody = {
  readonly runIds: readonly string[];
  readonly revisionId?: string | undefined;
  readonly scopeKey?: string | undefined;
  readonly stub?: RsiReplayStubWireOptions | undefined;
};

/** Parsed query parameters for `GET /revisions`. */
export type RsiListRevisionsQuery = {
  readonly limit?: number | undefined;
  readonly scopeKey?: string | undefined;
  readonly allScopes?: boolean | undefined;
};

/** Parsed query parameters for `GET /cycles`. */
export type RsiListCyclesQuery = {
  readonly limit?: number | undefined;
  readonly since?: string | undefined;
  readonly scopeKey?: string | undefined;
  readonly allScopes?: boolean | undefined;
};

/** Parsed query parameters for `GET /runs`. */
export type RsiListRunsQuery = {
  readonly limit?: number | undefined;
  readonly revisionId?: string | undefined;
  readonly role?: RsiRunRole | undefined;
  readonly scopeKey?: string | undefined;
  readonly allScopes?: boolean | undefined;
  readonly since?: string | undefined;
};

/** Parsed query parameters for `GET /revisions/:revisionId/metrics`. */
export type RsiMetricsQuery = {
  readonly since?: string | undefined;
  readonly scopeKey?: string | undefined;
};

/** Parsed query parameters for `GET /revisions/diff`. */
export type RsiDiffQuery = {
  readonly from: string;
  readonly to: string;
};

/** Parsed query parameters for `GET /overview`. */
export type RsiOverviewQuery = {
  readonly scopeKey?: string | undefined;
  readonly allScopes?: boolean | undefined;
  readonly revisionLimit?: number | undefined;
  readonly cycleLimit?: number | undefined;
  readonly runLimit?: number | undefined;
  readonly since?: string | undefined;
};

function assertSafeKeys(value: unknown, path = "$", depth = 0): void {
  if (depth > MAX_JSON_DEPTH) {
    throw new RsiProtocolError(
      `Payload nesting depth exceeded maximum (${MAX_JSON_DEPTH}) at ${path}.`,
      {
        issues: [`Payload nesting depth exceeded maximum (${MAX_JSON_DEPTH}).`],
      },
    );
  }

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      assertSafeKeys(value[index], `${path}[${index}]`, depth + 1);
    }

    return;
  }

  if (typeof value === "object" && value !== null) {
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) {
        throw new RsiProtocolError(`Forbidden key "${key}" at ${path}.`, {
          issues: [`Forbidden key "${key}" at ${path}.`],
        });
      }

      assertSafeKeys((value as Record<string, unknown>)[key], `${path}.${key}`, depth + 1);
    }
  }
}

const nonEmptyIdSchema = z
  .string()
  .refine((value) => !value.includes("\u0000"), "Must not contain NUL bytes.")
  .refine((value) => value.trim().length > 0, "Must be a non-empty string.")
  .transform((value) => value.trim());

const optionalScopeKeySchema = z
  .string()
  .optional()
  .transform((value, ctx) => {
    if (value === undefined) return undefined;

    try {
      return normalizeScopeKey(value);
    } catch (error) {
      ctx.addIssue({
        code: "custom",
        message: error instanceof Error ? error.message : "Invalid scopeKey.",
      });
      return z.NEVER;
    }
  });

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

const jsonObjectSchema: z.ZodType<JsonObject> = z.record(z.string(), jsonValueSchema);

const virtualSkillSchema = z
  .object({
    name: nonEmptyIdSchema,
    description: z.string(),
    instructions: z.string(),
  })
  .strict();

const retrievalConfigSchema = z
  .object({
    topK: z.number().int().positive().optional(),
    minScore: z.number().finite().optional(),
    candidateTopK: z.number().int().positive().optional(),
  })
  .strict();

const compactionConfigSchema = z
  .object({
    afterTokens: z.number().int().positive().optional(),
    recentTurns: z.number().int().nonnegative().optional(),
    recentTokens: z.number().int().nonnegative().optional(),
  })
  .strict();

const toolChoiceSchema: z.ZodType<ToolChoice> = z.union([
  z.literal("auto"),
  z.literal("none"),
  z.literal("required"),
  z.object({ type: z.literal("function"), name: nonEmptyIdSchema }).strict(),
]);

const harnessPatchSchema: z.ZodType<HarnessPatch> = z
  .object({
    instructions: z.string().optional(),
    skills: z
      .object({
        upsert: z.array(virtualSkillSchema).optional(),
        remove: z.array(nonEmptyIdSchema).optional(),
      })
      .strict()
      .optional(),
    toolDescriptions: z.record(z.string(), z.string()).optional(),
    model: nonEmptyIdSchema.optional(),
    temperature: z.number().finite().optional(),
    maxTokens: z.number().int().positive().optional(),
    maxTurns: z.number().int().positive().optional(),
    controls: jsonObjectSchema.optional(),
    retries: z
      .object({
        maxAttempts: z.number().int().positive(),
      })
      .strict()
      .optional(),
    toolChoice: toolChoiceSchema.optional(),
    retrieval: z.record(z.string(), retrievalConfigSchema).optional(),
    compaction: compactionConfigSchema.optional(),
    custom: jsonObjectSchema.optional(),
  })
  .strict();

const feedbackBodySchema = z
  .object({
    runId: nonEmptyIdSchema.optional(),
    score: z.number().finite().min(0).max(1).optional(),
    label: z.string().optional(),
    comment: z.string().optional(),
    metadata: jsonObjectSchema.optional(),
  })
  .strict();

const approveBodySchema = z
  .object({
    directPromote: z.boolean().optional(),
  })
  .strict();

const rejectBodySchema = z
  .object({
    reason: z.string().optional(),
  })
  .strict();

const rollbackBodySchema = z
  .object({
    targetRevisionId: nonEmptyIdSchema.optional(),
    reason: z.string().optional(),
    scopeKey: optionalScopeKeySchema,
  })
  .strict();

const scopeBodySchema = z
  .object({
    scopeKey: optionalScopeKeySchema,
  })
  .strict();

const setScopeOverrideBodySchema = z
  .object({
    patch: harnessPatchSchema,
    rationale: z.string().optional(),
    evaluate: z.boolean().optional(),
    directPromote: z.boolean().optional(),
  })
  .strict();

const replayStubWireSchema = z
  .object({
    matchMode: z.enum(["exact", "sequential", "exact_then_sequential"]).optional(),
    reuseMatched: z.boolean().optional(),
    parseJsonResults: z.boolean().optional(),
    onUnmatched: z.literal("error").optional(),
  })
  .strict();

const replayBodySchema = z
  .object({
    runIds: z.array(nonEmptyIdSchema).min(1).max(MAX_REPLAY_RUN_IDS),
    revisionId: nonEmptyIdSchema.optional(),
    scopeKey: optionalScopeKeySchema,
    stub: replayStubWireSchema.optional(),
  })
  .strict();

function runZodParse<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  assertSafeKeys(value);
  const parsed = schema.safeParse(value);

  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
      return `${path}${issue.message}`;
    });
    throw new RsiProtocolError(`Invalid ${label}: ${issues.join("; ")}`, { issues });
  }

  return parsed.data;
}

function readSingleParams(
  source: URLSearchParams | Readonly<Record<string, string | undefined>>,
  allowedKeys: ReadonlySet<string>,
): Record<string, string> {
  const result: Record<string, string> = {};

  if (source instanceof URLSearchParams) {
    for (const [key, value] of source.entries()) {
      if (!allowedKeys.has(key)) {
        throw new RsiProtocolError(`Unknown query parameter "${key}".`, {
          issues: [`Unknown query parameter "${key}".`],
        });
      }

      if (Object.hasOwn(result, key)) {
        throw new RsiProtocolError(`Duplicate query parameter "${key}".`, {
          issues: [`Duplicate query parameter "${key}".`],
        });
      }

      result[key] = value;
    }

    return result;
  }

  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;

    if (!allowedKeys.has(key)) {
      throw new RsiProtocolError(`Unknown query parameter "${key}".`, {
        issues: [`Unknown query parameter "${key}".`],
      });
    }

    result[key] = value;
  }

  return result;
}

function parseOptionalLimit(
  raw: string | undefined,
  name = "limit",
  maxLimit = MAX_LIST_LIMIT,
): number | undefined {
  if (raw === undefined) return undefined;

  if (!/^\d+$/.test(raw)) {
    throw new RsiProtocolError(`Invalid "${name}" query parameter: must be a positive integer.`, {
      issues: [`${name} must be a positive integer.`],
    });
  }

  const parsed = Number(raw);

  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maxLimit) {
    throw new RsiProtocolError(
      `Invalid "${name}" query parameter: must be between 1 and ${maxLimit}.`,
      {
        issues: [`${name} must be between 1 and ${maxLimit}.`],
      },
    );
  }

  return parsed;
}

function parseOptionalBoolean(raw: string | undefined, name: string): boolean | undefined {
  if (raw === undefined) return undefined;

  if (raw === "true" || raw === "1") return true;

  if (raw === "false" || raw === "0") return false;

  throw new RsiProtocolError(`Invalid "${name}" query parameter: expected "true" or "false".`, {
    issues: [`${name} must be a boolean string.`],
  });
}

function parseOptionalScopeParam(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;

  try {
    return normalizeScopeKey(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid scopeKey.";
    throw new RsiProtocolError(message, { issues: [message] });
  }
}

function parseOptionalIsoTimestamp(raw: string | undefined, name: string): string | undefined {
  if (raw === undefined) return undefined;

  const trimmed = raw.trim();

  if (!ISO_TIMESTAMP_PATTERN.test(trimmed)) {
    throw new RsiProtocolError(
      `Invalid "${name}" query parameter: expected an ISO-8601 timestamp.`,
      {
        issues: [`${name} must be a valid ISO-8601 timestamp.`],
      },
    );
  }

  const normalizedInput = trimmed.includes("T") ? trimmed : `${trimmed}T00:00:00.000Z`;
  const ms = Date.parse(normalizedInput);

  if (Number.isNaN(ms)) {
    throw new RsiProtocolError(
      `Invalid "${name}" query parameter: expected an ISO-8601 timestamp.`,
      {
        issues: [`${name} must be a valid ISO-8601 timestamp.`],
      },
    );
  }

  return new Date(ms).toISOString();
}

function parseOptionalIdParam(raw: string | undefined, name: string): string | undefined {
  if (raw === undefined) return undefined;

  return runZodParse(nonEmptyIdSchema, raw, `${name} parameter`);
}

/** Validates and parses a feedback payload for `POST /feedback` or `POST /runs/:runId/feedback`. */
export function parseRsiFeedbackBody(value: unknown): RsiFeedbackRequestBody {
  return runZodParse(feedbackBodySchema, value, "feedback body");
}

/** Validates and parses an approval payload (`{ directPromote? }`). */
export function parseRsiApproveBody(value: unknown): RsiApproveRequestBody {
  return runZodParse(approveBodySchema, value === undefined ? {} : value, "approve body");
}

/** Validates and parses a rejection payload (`{ reason? }`). */
export function parseRsiRejectBody(value: unknown): RsiRejectRequestBody {
  return runZodParse(rejectBodySchema, value === undefined ? {} : value, "reject body");
}

/** Validates and parses a rollback payload (`{ targetRevisionId?, reason?, scopeKey? }`). */
export function parseRsiRollbackBody(value: unknown): RsiRollbackRequestBody {
  return runZodParse(rollbackBodySchema, value === undefined ? {} : value, "rollback body");
}

/** Validates and parses an optional `{ scopeKey? }` control payload. */
export function parseRsiScopeBody(value: unknown): RsiScopeRequestBody {
  return runZodParse(scopeBodySchema, value === undefined ? {} : value, "scope body");
}

/** Validates and parses a scoped override payload (`{ patch, rationale?, evaluate?, directPromote? }`). */
export function parseRsiSetScopeOverrideBody(value: unknown): RsiSetScopeOverrideRequestBody {
  return runZodParse(setScopeOverrideBodySchema, value, "scope override body");
}

/** Validates and parses a deterministic trace-replay request payload (`{ runIds, revisionId?, scopeKey?, stub? }`). */
export function parseRsiReplayBody(value: unknown): RsiReplayRequestBody {
  return runZodParse(replayBodySchema, value, "replay body");
}

/** Validates query parameters for listing revisions (`limit`, `scopeKey`, `allScopes`). */
export function parseRsiListRevisionsQuery(
  source: URLSearchParams | Readonly<Record<string, string | undefined>>,
): RsiListRevisionsQuery {
  const params = readSingleParams(source, new Set(["limit", "scopeKey", "allScopes"]));
  const allScopes = parseOptionalBoolean(params.allScopes, "allScopes");
  const scopeKey = parseOptionalScopeParam(params.scopeKey);

  if (allScopes === true && scopeKey !== undefined) {
    throw new RsiProtocolError('Cannot specify both "scopeKey" and "allScopes=true".', {
      issues: ['Cannot combine "scopeKey" with "allScopes=true".'],
    });
  }

  return {
    limit: parseOptionalLimit(params.limit),
    scopeKey,
    allScopes,
  };
}

/** Validates query parameters for listing evolution cycles (`limit`, `since`, `scopeKey`, `allScopes`). */
export function parseRsiListCyclesQuery(
  source: URLSearchParams | Readonly<Record<string, string | undefined>>,
): RsiListCyclesQuery {
  const params = readSingleParams(source, new Set(["limit", "since", "scopeKey", "allScopes"]));
  const allScopes = parseOptionalBoolean(params.allScopes, "allScopes");
  const scopeKey = parseOptionalScopeParam(params.scopeKey);

  if (allScopes === true && scopeKey !== undefined) {
    throw new RsiProtocolError('Cannot specify both "scopeKey" and "allScopes=true".', {
      issues: ['Cannot combine "scopeKey" with "allScopes=true".'],
    });
  }

  return {
    limit: parseOptionalLimit(params.limit),
    since: parseOptionalIsoTimestamp(params.since, "since"),
    scopeKey,
    allScopes,
  };
}

/** Validates query parameters for listing recorded runs (`limit`, `revisionId`, `role`, `scopeKey`, `allScopes`, `since`). */
export function parseRsiListRunsQuery(
  source: URLSearchParams | Readonly<Record<string, string | undefined>>,
): RsiListRunsQuery {
  const params = readSingleParams(
    source,
    new Set(["limit", "revisionId", "role", "scopeKey", "allScopes", "since"]),
  );
  const allScopes = parseOptionalBoolean(params.allScopes, "allScopes");
  const scopeKey = parseOptionalScopeParam(params.scopeKey);

  if (allScopes === true && scopeKey !== undefined) {
    throw new RsiProtocolError('Cannot specify both "scopeKey" and "allScopes=true".', {
      issues: ['Cannot combine "scopeKey" with "allScopes=true".'],
    });
  }

  let role: RsiRunRole | undefined;

  if (params.role !== undefined) {
    if (params.role !== "champion" && params.role !== "canary") {
      throw new RsiProtocolError(
        'Invalid "role" query parameter: expected "champion" or "canary".',
        {
          issues: ['role must be "champion" or "canary".'],
        },
      );
    }

    role = params.role;
  }

  return {
    limit: parseOptionalLimit(params.limit),
    revisionId: parseOptionalIdParam(params.revisionId, "revisionId"),
    role,
    scopeKey,
    allScopes,
    since: parseOptionalIsoTimestamp(params.since, "since"),
  };
}

/** Validates query parameters for revision health metrics (`since`, `scopeKey`). */
export function parseRsiMetricsQuery(
  source: URLSearchParams | Readonly<Record<string, string | undefined>>,
): RsiMetricsQuery {
  const params = readSingleParams(source, new Set(["since", "scopeKey"]));
  return {
    since: parseOptionalIsoTimestamp(params.since, "since"),
    scopeKey: parseOptionalScopeParam(params.scopeKey),
  };
}

/** Validates query parameters for revision diffs (`from`, `to`). */
export function parseRsiDiffQuery(
  source: URLSearchParams | Readonly<Record<string, string | undefined>>,
): RsiDiffQuery {
  const params = readSingleParams(source, new Set(["from", "to"]));
  const from = parseOptionalIdParam(params.from, "from");
  const to = parseOptionalIdParam(params.to, "to");

  if (from === undefined || to === undefined) {
    throw new RsiProtocolError('Both "from" and "to" revision ID query parameters are required.', {
      issues: ['Both "from" and "to" query parameters are required.'],
    });
  }

  return { from, to };
}

/** Validates query parameters for `GET /overview` (`scopeKey`, `allScopes`, `revisionLimit`, `cycleLimit`, `runLimit`, `since`). */
export function parseRsiOverviewQuery(
  source: URLSearchParams | Readonly<Record<string, string | undefined>>,
): RsiOverviewQuery {
  const params = readSingleParams(
    source,
    new Set(["scopeKey", "allScopes", "revisionLimit", "cycleLimit", "runLimit", "since"]),
  );
  const allScopes = parseOptionalBoolean(params.allScopes, "allScopes");
  const scopeKey = parseOptionalScopeParam(params.scopeKey);

  if (allScopes === true && scopeKey !== undefined) {
    throw new RsiProtocolError('Cannot specify both "scopeKey" and "allScopes=true".', {
      issues: ['Cannot combine "scopeKey" with "allScopes=true".'],
    });
  }

  return {
    scopeKey,
    allScopes,
    revisionLimit: parseOptionalLimit(
      params.revisionLimit,
      "revisionLimit",
      MAX_OVERVIEW_REVISION_LIMIT,
    ),
    cycleLimit: parseOptionalLimit(params.cycleLimit, "cycleLimit"),
    runLimit: parseOptionalLimit(params.runLimit, "runLimit"),
    since: parseOptionalIsoTimestamp(params.since, "since"),
  };
}

/** Validates a single query object containing only an optional `scopeKey`. */
export function parseRsiScopeQuery(
  source: URLSearchParams | Readonly<Record<string, string | undefined>>,
): { readonly scopeKey?: string | undefined } {
  const params = readSingleParams(source, new Set(["scopeKey"]));
  return {
    scopeKey: parseOptionalScopeParam(params.scopeKey),
  };
}
