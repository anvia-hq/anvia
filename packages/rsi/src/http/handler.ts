import {
  RsiBoundsError,
  RsiError,
  RsiLockError,
  RsiNotFoundError,
  RsiStateError,
  RsiStorageError,
} from "../errors.js";
import {
  RsiProtocolError,
  parseRsiApproveBody,
  parseRsiDiffQuery,
  parseRsiFeedbackBody,
  parseRsiListCyclesQuery,
  parseRsiListRevisionsQuery,
  parseRsiListRunsQuery,
  parseRsiMetricsQuery,
  parseRsiOverviewQuery,
  parseRsiRejectBody,
  parseRsiReplayBody,
  parseRsiRollbackBody,
  parseRsiScopeBody,
  parseRsiScopeQuery,
  parseRsiSetScopeOverrideBody,
  type RsiHttpAction,
  type RsiHttpErrorBody,
  type RsiHttpErrorCode,
} from "../protocol/schemas.js";
import { formatHarnessDiff, summarizeEvalReceipt } from "../protocol/view-models.js";
import { normalizeScopeKey } from "../runtime/scope.js";
import { getRsiOverview, type RsiControlRuntime } from "./overview.js";

const DEFAULT_MAX_BODY_BYTES = 262_144;
const PRE_AUTH_CONTROL_BODY_BYTES = 16_384;

/**
 * Authorization resource context passed to `authorize(request, resource)` before any RSI action runs.
 * Note: revision-ID routes (`get_revision`, `get_receipt`, `approve`, `reject`, `promote`, `diff_revisions`)
 * pass `revisionId` (and `fromRevisionId`) without pre-loading the revision from storage to avoid
 * unauthenticated existence oracles; tenant-scoped authorizers should verify revision ownership via `getRevision()`.
 */
export type RsiHttpAuthorization = {
  readonly action: RsiHttpAction;
  readonly agentId?: string | undefined;
  readonly scopeKey?: string | undefined;
  readonly allScopes?: boolean | undefined;
  readonly revisionId?: string | undefined;
  readonly fromRevisionId?: string | undefined;
  readonly runId?: string | undefined;
  readonly runIds?: readonly string[] | undefined;
};

/** Multi-agent runtime registry accepted by `createRsiHttpHandler()`. */
export type RsiRuntimeRegistry =
  | Readonly<Record<string, RsiControlRuntime>>
  | ReadonlyMap<string, RsiControlRuntime>
  | ((agentId: string) => RsiControlRuntime | undefined | Promise<RsiControlRuntime | undefined>);

type RsiHttpHandlerCommonOptions = {
  /**
   * Optional request-level authentication hook executed before any body parsing, query validation,
   * or `authorize` call. Return `false` to reject immediately with `401 Unauthorized`.
   */
  readonly authenticate?: ((request: Request) => boolean | Promise<boolean>) | undefined;
  /**
   * Authenticate and authorize every operation, including reads. Return `false` to deny (`403`).
   * Runs before body reading on all path-addressed routes; on body-derived routes (`POST /feedback`,
   * `/evolve`, `/rollouts/check`, `/rollout/rollback|pause|resume`, `/replay`), runs immediately
   * after parsing the bounded request body so `scopeKey`/`runId`/`runIds` can be authorized.
   */
  readonly authorize: (
    request: Request,
    resource: RsiHttpAuthorization,
  ) => boolean | Promise<boolean>;
  /** Optional mount prefix (for example `"/api/rsi"`). Requests outside `basePath` receive 404. */
  readonly basePath?: string | undefined;
  /** Maximum accepted JSON request body size in bytes. Defaults to 256 KiB. */
  readonly maxBodyBytes?: number | undefined;
  /** When `false`, `POST /evolve` returns `403 Forbidden`. Defaults to `true`. */
  readonly allowEvolutionTriggers?: boolean | undefined;
  /** Optional server-side error hook invoked for unexpected internal/storage errors. */
  readonly onError?: ((error: unknown, request: Request) => void) | undefined;
};

/** Options for `createRsiHttpHandler()` in single-runtime or multi-agent registry mode. */
export type CreateRsiHttpHandlerOptions =
  | (RsiHttpHandlerCommonOptions & {
      readonly runtime: RsiControlRuntime;
      readonly runtimes?: undefined;
      readonly listAgentIds?: undefined;
    })
  | (RsiHttpHandlerCommonOptions & {
      readonly runtime?: undefined;
      readonly runtimes: RsiRuntimeRegistry;
      readonly listAgentIds?: (() => readonly string[] | Promise<readonly string[]>) | undefined;
    });

/** Structured HTTP status + JSON body produced by `mapRsiErrorToHttp()`. */
export type RsiMappedHttpError = {
  readonly status: number;
  readonly body: RsiHttpErrorBody;
};

function statusToProtocolCode(status: number): RsiHttpErrorCode {
  if (status === 413) return "payload_too_large";

  if (status === 415) return "unsupported_media_type";

  if (status === 401) return "unauthorized";

  if (status === 403) return "forbidden";

  if (status === 404) return "not_found";

  if (status === 405) return "method_not_allowed";

  return "invalid_request";
}

/**
 * Maps any `@anvia/rsi` or protocol error into an HTTP status code and safe JSON error envelope.
 * Internal and storage errors are sanitized so raw database details never leak over HTTP.
 */
export function mapRsiErrorToHttp(error: unknown): RsiMappedHttpError {
  if (error instanceof RsiProtocolError) {
    return {
      status: error.status,
      body: {
        error: {
          code: statusToProtocolCode(error.status),
          message: error.message,
          issues: error.issues.length > 0 ? error.issues : undefined,
        },
      },
    };
  }

  if (error instanceof RsiBoundsError) {
    return {
      status: 400,
      body: {
        error: {
          code: "bounds_error",
          message: error.message,
          issues: error.issues.length > 0 ? error.issues : undefined,
        },
      },
    };
  }

  if (error instanceof RsiNotFoundError) {
    return {
      status: 404,
      body: {
        error: {
          code: "not_found",
          message: error.message,
        },
      },
    };
  }

  if (error instanceof RsiStateError) {
    return {
      status: 409,
      body: {
        error: {
          code: "state_conflict",
          message: error.message,
        },
      },
    };
  }

  if (error instanceof RsiLockError) {
    return {
      status: 423,
      body: {
        error: {
          code: "lock_conflict",
          message: error.message,
        },
      },
    };
  }

  if (error instanceof RsiStorageError) {
    return {
      status: 500,
      body: {
        error: {
          code: "storage_error",
          message: "RSI storage operation failed.",
        },
      },
    };
  }

  if (error instanceof RsiError) {
    return {
      status: 400,
      body: {
        error: {
          code: "invalid_request",
          message: error.message,
        },
      },
    };
  }

  return {
    status: 500,
    body: {
      error: {
        code: "internal_error",
        message: "Internal server error.",
      },
    },
  };
}

function jsonResponse(
  value: unknown,
  status = 200,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return Response.json(value, {
    status,
    headers: {
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function errorResponse(
  code: RsiHttpErrorCode,
  message: string,
  status: number,
  extraHeaders: Readonly<Record<string, string>> = {},
): Response {
  const body: RsiHttpErrorBody = {
    error: { code, message },
  };
  return jsonResponse(body, status, extraHeaders);
}

function normalizeBasePath(basePath: string | undefined): string {
  if (basePath === undefined || basePath.trim().length === 0) {
    return "";
  }

  const trimmed = basePath.trim();
  const withLeadingSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeadingSlash.replace(/\/+$/, "");
}

function stripBasePath(pathname: string, basePath: string): string | undefined {
  if (basePath.length === 0) {
    return pathname.length === 0 ? "/" : pathname;
  }

  if (pathname === basePath) {
    return "/";
  }

  if (pathname.startsWith(`${basePath}/`)) {
    return pathname.slice(basePath.length);
  }

  return undefined;
}

function decodeSegment(raw: string, name: string): string {
  let decoded: string;

  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw new RsiProtocolError(`Malformed URL encoding in ${name} path parameter.`);
  }

  if (decoded.includes("\u0000") || decoded.trim().length === 0) {
    throw new RsiProtocolError(`Invalid ${name} path parameter.`);
  }

  return decoded.trim();
}

async function readJsonBody(
  request: Request,
  maxBodyBytes: number,
  options: { readonly optional: boolean },
): Promise<unknown> {
  const rawContentType = request.headers.get("content-type");
  const normalizedContentType = rawContentType?.split(";")[0]?.trim().toLowerCase();

  if (
    rawContentType !== null &&
    rawContentType.trim().length > 0 &&
    normalizedContentType !== "application/json"
  ) {
    throw new RsiProtocolError("Expected Content-Type: application/json.", { status: 415 });
  }

  if (!options.optional && normalizedContentType !== "application/json") {
    throw new RsiProtocolError("Expected Content-Type: application/json.", { status: 415 });
  }

  const contentLengthHeader = request.headers.get("content-length");

  if (contentLengthHeader !== null && /^\d+$/.test(contentLengthHeader.trim())) {
    const declaredBytes = Number(contentLengthHeader.trim());

    if (declaredBytes > maxBodyBytes) {
      throw new RsiProtocolError(`Request body exceeds maxBodyBytes (${maxBodyBytes}).`, {
        status: 413,
      });
    }
  }

  if (request.body === null) {
    if (options.optional) return {};

    throw new RsiProtocolError("Expected a JSON request body.");
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";

  try {
    while (true) {
      const next = await reader.read();

      if (next.done) break;

      bytes += next.value.byteLength;

      if (bytes > maxBodyBytes) {
        await reader.cancel();
        throw new RsiProtocolError(`Request body exceeds maxBodyBytes (${maxBodyBytes}).`, {
          status: 413,
        });
      }

      text += decoder.decode(next.value, { stream: true });
    }

    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }

  if (text.trim().length === 0) {
    if (options.optional) return {};

    throw new RsiProtocolError("Expected a JSON request body.");
  }

  if (normalizedContentType !== "application/json") {
    throw new RsiProtocolError("Expected Content-Type: application/json.", { status: 415 });
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new RsiProtocolError("Malformed JSON request body.");
  }
}

type RuntimeResolver = {
  readonly isSingleMode: boolean;
  readonly defaultAgentId?: string | undefined;
  resolve(agentId: string): Promise<RsiControlRuntime | undefined>;
  listIds(): Promise<readonly string[]>;
};

function isReadonlyMap(value: RsiRuntimeRegistry): value is ReadonlyMap<string, RsiControlRuntime> {
  return value instanceof Map;
}

function createRuntimeResolver(options: CreateRsiHttpHandlerOptions): RuntimeResolver {
  if (options.runtime !== undefined) {
    const single = options.runtime;
    return {
      isSingleMode: true,
      defaultAgentId: single.agentId,
      async resolve(agentId: string) {
        return agentId === single.agentId ? single : undefined;
      },
      async listIds() {
        return [single.agentId];
      },
    };
  }

  const registry = options.runtimes;

  if (typeof registry === "function") {
    return {
      isSingleMode: false,
      async resolve(agentId: string) {
        return registry(agentId);
      },
      async listIds() {
        if (options.listAgentIds !== undefined) {
          return options.listAgentIds();
        }

        return [];
      },
    };
  }

  if (isReadonlyMap(registry)) {
    return {
      isSingleMode: false,
      async resolve(agentId: string) {
        return registry.get(agentId);
      },
      async listIds() {
        if (options.listAgentIds !== undefined) {
          return options.listAgentIds();
        }

        return [...registry.keys()];
      },
    };
  }

  return {
    isSingleMode: false,
    async resolve(agentId: string) {
      return Object.hasOwn(registry, agentId) ? registry[agentId] : undefined;
    },
    async listIds() {
      if (options.listAgentIds !== undefined) {
        return options.listAgentIds();
      }

      return Object.keys(registry);
    },
  };
}

function methodNotAllowed(allowedMethods: readonly string[]): Response {
  return errorResponse(
    "method_not_allowed",
    `Method not allowed. Allowed: ${allowedMethods.join(", ")}.`,
    405,
    { allow: allowedMethods.join(", ") },
  );
}

/**
 * Creates a Web Standard `(request: Request) => Promise<Response>` HTTP handler for `@anvia/rsi`.
 * Works directly with Next.js App Router, Hono, Bun, Deno, Node fetch servers, and custom APIs.
 * Supports both a single `RsiRuntime` and a multi-agent registry (`/agents/:agentId/...`).
 */
export function createRsiHttpHandler(
  options: CreateRsiHttpHandlerOptions,
): (request: Request) => Promise<Response> {
  if (options.authenticate !== undefined && typeof options.authenticate !== "function") {
    throw new RsiBoundsError("createRsiHttpHandler() authenticate option must be a function.", [
      "authenticate must be a function when provided.",
    ]);
  }

  if (typeof options.authorize !== "function") {
    throw new RsiBoundsError("createRsiHttpHandler() requires an authorize callback.", [
      "authorize must be a function.",
    ]);
  }

  const hasSingle = options.runtime !== undefined;
  const hasRegistry = options.runtimes !== undefined;

  if (hasSingle === hasRegistry) {
    throw new RsiBoundsError(
      "createRsiHttpHandler() requires exactly one of runtime or runtimes.",
      ["Provide either runtime or runtimes, not both or neither."],
    );
  }

  const basePath = normalizeBasePath(options.basePath);
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const controlBodyLimit =
    options.authenticate !== undefined
      ? maxBodyBytes
      : Math.min(maxBodyBytes, PRE_AUTH_CONTROL_BODY_BYTES);
  const allowEvolutionTriggers = options.allowEvolutionTriggers ?? true;
  const resolver = createRuntimeResolver(options);

  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1) {
    throw new RsiBoundsError("maxBodyBytes must be a positive safe integer.", [
      `Invalid maxBodyBytes: ${maxBodyBytes}.`,
    ]);
  }

  const assertAuthorized = async (
    request: Request,
    resource: RsiHttpAuthorization,
  ): Promise<Response | undefined> => {
    const allowed = await options.authorize(request, resource);

    if (!allowed) {
      return errorResponse("forbidden", "Forbidden.", 403);
    }

    return undefined;
  };

  const requireRuntime = async (agentId: string): Promise<RsiControlRuntime> => {
    const runtime = await resolver.resolve(agentId);

    if (runtime === undefined) {
      throw new RsiNotFoundError(`RSI agent "${agentId}" not found.`);
    }

    return runtime;
  };

  return async (request: Request): Promise<Response> => {
    try {
      const url = new URL(request.url);
      const relativePath = stripBasePath(url.pathname, basePath);

      if (relativePath === undefined) {
        return errorResponse("not_found", "Not found.", 404);
      }

      if (options.authenticate !== undefined) {
        const authenticated = await options.authenticate(request);

        if (!authenticated) {
          return errorResponse("unauthorized", "Unauthorized.", 401);
        }
      }

      const rawSegments = relativePath.split("/").filter((segment) => segment.length > 0);
      const method = request.method.toUpperCase();

      if (rawSegments.length === 1 && rawSegments[0] === "agents") {
        if (method !== "GET") return methodNotAllowed(["GET"]);

        const denied = await assertAuthorized(request, { action: "list_agents" });

        if (denied !== undefined) return denied;

        const agents = await resolver.listIds();
        return jsonResponse({ agents });
      }

      let agentId: string;
      let segments: readonly string[];

      if (rawSegments.length >= 2 && rawSegments[0] === "agents") {
        agentId = decodeSegment(rawSegments[1]!, "agentId");
        segments = rawSegments.slice(2);
      } else if (resolver.isSingleMode && resolver.defaultAgentId !== undefined) {
        agentId = resolver.defaultAgentId;
        segments = rawSegments;
      } else {
        return errorResponse("not_found", "Not found.", 404);
      }

      if (segments.length === 1 && segments[0] === "overview") {
        if (method !== "GET") return methodNotAllowed(["GET"]);

        const query = parseRsiOverviewQuery(url.searchParams);
        const denied = await assertAuthorized(request, {
          action: "overview",
          agentId,
          scopeKey: query.scopeKey,
          allScopes: query.allScopes,
        });

        if (denied !== undefined) return denied;

        const runtime = await requireRuntime(agentId);
        const overview = await getRsiOverview(runtime, query);
        return jsonResponse(overview);
      }

      if (segments.length === 1 && segments[0] === "rollout") {
        if (method !== "GET") return methodNotAllowed(["GET"]);

        const query = parseRsiScopeQuery(url.searchParams);
        const denied = await assertAuthorized(request, {
          action: "get_rollout",
          agentId,
          scopeKey: query.scopeKey,
        });

        if (denied !== undefined) return denied;

        const runtime = await requireRuntime(agentId);
        const rollout = await runtime.getRollout({ scopeKey: query.scopeKey });
        return jsonResponse(rollout);
      }

      if (segments.length === 1 && segments[0] === "rollouts") {
        if (method !== "GET") return methodNotAllowed(["GET"]);

        const denied = await assertAuthorized(request, {
          action: "list_rollouts",
          agentId,
        });

        if (denied !== undefined) return denied;

        const runtime = await requireRuntime(agentId);
        const rollouts = await runtime.listRollouts();
        return jsonResponse({ rollouts });
      }

      if (segments.length === 2 && segments[0] === "rollouts" && segments[1] === "check") {
        if (method !== "POST") return methodNotAllowed(["POST"]);

        const body = parseRsiScopeBody(
          await readJsonBody(request, controlBodyLimit, { optional: true }),
        );
        const denied = await assertAuthorized(request, {
          action: "check_rollouts",
          agentId,
          scopeKey: body.scopeKey,
        });

        if (denied !== undefined) return denied;

        const runtime = await requireRuntime(agentId);
        const result = await runtime.checkRollouts({ scopeKey: body.scopeKey });
        return jsonResponse(result);
      }

      if (segments.length === 2 && segments[0] === "rollout") {
        const sub = segments[1];

        if (sub === "rollback") {
          if (method !== "POST") return methodNotAllowed(["POST"]);

          const body = parseRsiRollbackBody(
            await readJsonBody(request, controlBodyLimit, { optional: true }),
          );
          const denied = await assertAuthorized(request, {
            action: "rollback",
            agentId,
            scopeKey: body.scopeKey,
            revisionId: body.targetRevisionId,
          });

          if (denied !== undefined) return denied;

          const runtime = await requireRuntime(agentId);
          const rollout = await runtime.rollback(body);
          return jsonResponse(rollout);
        }

        if (sub === "pause") {
          if (method !== "POST") return methodNotAllowed(["POST"]);

          const body = parseRsiScopeBody(
            await readJsonBody(request, controlBodyLimit, { optional: true }),
          );
          const denied = await assertAuthorized(request, {
            action: "pause",
            agentId,
            scopeKey: body.scopeKey,
          });

          if (denied !== undefined) return denied;

          const runtime = await requireRuntime(agentId);
          const rollout = await runtime.pause({ scopeKey: body.scopeKey });
          return jsonResponse(rollout);
        }

        if (sub === "resume") {
          if (method !== "POST") return methodNotAllowed(["POST"]);

          const body = parseRsiScopeBody(
            await readJsonBody(request, controlBodyLimit, { optional: true }),
          );
          const denied = await assertAuthorized(request, {
            action: "resume",
            agentId,
            scopeKey: body.scopeKey,
          });

          if (denied !== undefined) return denied;

          const runtime = await requireRuntime(agentId);
          const rollout = await runtime.resume({ scopeKey: body.scopeKey });
          return jsonResponse(rollout);
        }
      }

      if (segments.length === 1 && segments[0] === "revisions") {
        if (method !== "GET") return methodNotAllowed(["GET"]);

        const query = parseRsiListRevisionsQuery(url.searchParams);
        const denied = await assertAuthorized(request, {
          action: "list_revisions",
          agentId,
          scopeKey: query.scopeKey,
          allScopes: query.allScopes,
        });

        if (denied !== undefined) return denied;

        const runtime = await requireRuntime(agentId);
        const revisions = await runtime.listRevisions(query.limit, {
          scopeKey: query.scopeKey,
          allScopes: query.allScopes,
        });
        return jsonResponse({ revisions });
      }

      if (segments.length === 2 && segments[0] === "revisions" && segments[1] === "diff") {
        if (method !== "GET") return methodNotAllowed(["GET"]);

        const query = parseRsiDiffQuery(url.searchParams);
        const denied = await assertAuthorized(request, {
          action: "diff_revisions",
          agentId,
          fromRevisionId: query.from,
          revisionId: query.to,
        });

        if (denied !== undefined) return denied;

        const runtime = await requireRuntime(agentId);
        const entries = await runtime.diffRevisions(query.from, query.to);
        return jsonResponse({
          entries,
          formatted: formatHarnessDiff(entries),
        });
      }

      if (segments.length === 2 && segments[0] === "revisions") {
        if (method !== "GET") return methodNotAllowed(["GET"]);

        const revisionId = decodeSegment(segments[1]!, "revisionId");
        const denied = await assertAuthorized(request, {
          action: "get_revision",
          agentId,
          revisionId,
        });

        if (denied !== undefined) return denied;

        const runtime = await requireRuntime(agentId);
        const revision = await runtime.getRevision(revisionId);

        if (revision === undefined) {
          throw new RsiNotFoundError(`Revision "${revisionId}" not found for agent "${agentId}".`);
        }

        return jsonResponse(revision);
      }

      if (segments.length === 3 && segments[0] === "revisions") {
        const revisionId = decodeSegment(segments[1]!, "revisionId");
        const sub = segments[2];

        if (sub === "receipt") {
          if (method !== "GET") return methodNotAllowed(["GET"]);

          const denied = await assertAuthorized(request, {
            action: "get_receipt",
            agentId,
            revisionId,
          });

          if (denied !== undefined) return denied;

          const runtime = await requireRuntime(agentId);
          const revision = await runtime.getRevision(revisionId);

          if (revision === undefined) {
            throw new RsiNotFoundError(
              `Revision "${revisionId}" not found for agent "${agentId}".`,
            );
          }

          const receipt = await runtime.store.getLatestEvalReceipt(revisionId);
          return jsonResponse({
            receipt: receipt ?? null,
            summary: receipt !== undefined ? summarizeEvalReceipt(receipt) : null,
          });
        }

        if (sub === "metrics") {
          if (method !== "GET") return methodNotAllowed(["GET"]);

          const query = parseRsiMetricsQuery(url.searchParams);
          const denied = await assertAuthorized(request, {
            action: "get_metrics",
            agentId,
            revisionId,
            scopeKey: query.scopeKey,
          });

          if (denied !== undefined) return denied;

          const runtime = await requireRuntime(agentId);
          const revision = await runtime.getRevision(revisionId);

          if (
            revision === undefined ||
            (revision.scopeKey !== undefined && revision.scopeKey !== query.scopeKey)
          ) {
            throw new RsiNotFoundError(
              `Revision "${revisionId}" not found for agent "${agentId}".`,
            );
          }

          const metrics = await runtime.getRevisionMetrics(revisionId, query.since, {
            scopeKey: query.scopeKey,
          });
          return jsonResponse(metrics);
        }

        if (sub === "approve") {
          if (method !== "POST") return methodNotAllowed(["POST"]);

          const denied = await assertAuthorized(request, {
            action: "approve",
            agentId,
            revisionId,
          });

          if (denied !== undefined) return denied;

          const body = parseRsiApproveBody(
            await readJsonBody(request, maxBodyBytes, { optional: true }),
          );
          const runtime = await requireRuntime(agentId);
          const rollout = await runtime.approve(revisionId, {
            directPromote: body.directPromote,
          });
          return jsonResponse(rollout);
        }

        if (sub === "reject") {
          if (method !== "POST") return methodNotAllowed(["POST"]);

          const denied = await assertAuthorized(request, {
            action: "reject",
            agentId,
            revisionId,
          });

          if (denied !== undefined) return denied;

          const body = parseRsiRejectBody(
            await readJsonBody(request, maxBodyBytes, { optional: true }),
          );
          const runtime = await requireRuntime(agentId);
          const revision = await runtime.reject(revisionId, body.reason);
          return jsonResponse(revision);
        }

        if (sub === "promote") {
          if (method !== "POST") return methodNotAllowed(["POST"]);

          const denied = await assertAuthorized(request, {
            action: "promote",
            agentId,
            revisionId,
          });

          if (denied !== undefined) return denied;

          const runtime = await requireRuntime(agentId);
          const rollout = await runtime.promote(revisionId);
          return jsonResponse(rollout);
        }
      }

      if (segments.length === 1 && segments[0] === "cycles") {
        if (method !== "GET") return methodNotAllowed(["GET"]);

        const query = parseRsiListCyclesQuery(url.searchParams);
        const denied = await assertAuthorized(request, {
          action: "list_cycles",
          agentId,
          scopeKey: query.scopeKey,
          allScopes: query.allScopes,
        });

        if (denied !== undefined) return denied;

        const runtime = await requireRuntime(agentId);
        const cycles = await runtime.store.listCycles(runtime.agentId, query);
        return jsonResponse({ cycles });
      }

      if (segments.length === 1 && segments[0] === "runs") {
        if (method !== "GET") return methodNotAllowed(["GET"]);

        const query = parseRsiListRunsQuery(url.searchParams);
        const denied = await assertAuthorized(request, {
          action: "list_runs",
          agentId,
          scopeKey: query.scopeKey,
          allScopes: query.allScopes,
          revisionId: query.revisionId,
        });

        if (denied !== undefined) return denied;

        const runtime = await requireRuntime(agentId);
        const globalOnly = query.scopeKey === undefined && query.allScopes !== true;
        const rawRuns = await runtime.store.listRuns({
          agentId: runtime.agentId,
          revisionId: query.revisionId,
          role: query.role,
          scopeKey: query.scopeKey,
          globalOnly,
          since: query.since,
          limit: query.limit,
        });
        const runs = globalOnly ? rawRuns.filter((run) => run.scopeKey === undefined) : rawRuns;
        return jsonResponse({ runs });
      }

      if (segments.length === 3 && segments[0] === "runs" && segments[2] === "feedback") {
        if (method !== "POST") return methodNotAllowed(["POST"]);

        const runId = decodeSegment(segments[1]!, "runId");
        const denied = await assertAuthorized(request, {
          action: "record_feedback",
          agentId,
          runId,
        });

        if (denied !== undefined) return denied;

        const body = parseRsiFeedbackBody(
          await readJsonBody(request, maxBodyBytes, { optional: false }),
        );

        if (body.runId !== undefined && body.runId !== runId) {
          throw new RsiProtocolError("Feedback body runId does not match path runId.");
        }

        const runtime = await requireRuntime(agentId);
        const signal = await runtime.recordFeedback(runId, {
          score: body.score,
          label: body.label,
          comment: body.comment,
          metadata: body.metadata,
        });
        return jsonResponse(signal, 201);
      }

      if (segments.length === 1 && segments[0] === "feedback") {
        if (method !== "POST") return methodNotAllowed(["POST"]);

        const body = parseRsiFeedbackBody(
          await readJsonBody(request, controlBodyLimit, { optional: false }),
        );

        if (body.runId === undefined) {
          throw new RsiProtocolError('Field "runId" is required on POST /feedback.');
        }

        const denied = await assertAuthorized(request, {
          action: "record_feedback",
          agentId,
          runId: body.runId,
        });

        if (denied !== undefined) return denied;

        const runtime = await requireRuntime(agentId);
        const signal = await runtime.recordFeedback(body.runId, {
          score: body.score,
          label: body.label,
          comment: body.comment,
          metadata: body.metadata,
        });
        return jsonResponse(signal, 201);
      }

      if (segments.length === 1 && segments[0] === "evolve") {
        if (method !== "POST") return methodNotAllowed(["POST"]);

        if (!allowEvolutionTriggers) {
          return errorResponse(
            "forbidden",
            "Evolution triggers are disabled on this endpoint.",
            403,
          );
        }

        const body = parseRsiScopeBody(
          await readJsonBody(request, controlBodyLimit, { optional: true }),
        );
        const denied = await assertAuthorized(request, {
          action: "evolve",
          agentId,
          scopeKey: body.scopeKey,
        });

        if (denied !== undefined) return denied;

        const runtime = await requireRuntime(agentId);
        const cycle = await runtime.evolve({ scopeKey: body.scopeKey });
        return jsonResponse(cycle);
      }

      if (segments.length === 3 && segments[0] === "scopes" && segments[2] === "override") {
        if (method !== "PUT") return methodNotAllowed(["PUT"]);

        const scopeKey = normalizeScopeKey(decodeSegment(segments[1]!, "scopeKey"))!;
        const denied = await assertAuthorized(request, {
          action: "set_scope_override",
          agentId,
          scopeKey,
        });

        if (denied !== undefined) return denied;

        const body = parseRsiSetScopeOverrideBody(
          await readJsonBody(request, maxBodyBytes, { optional: false }),
        );
        const runtime = await requireRuntime(agentId);
        const revision = await runtime.setScopeOverride(scopeKey, body.patch, {
          rationale: body.rationale,
          evaluate: body.evaluate,
          directPromote: body.directPromote,
        });
        return jsonResponse(revision);
      }

      if (segments.length === 2 && segments[0] === "scopes") {
        if (method !== "DELETE") return methodNotAllowed(["DELETE"]);

        const scopeKey = normalizeScopeKey(decodeSegment(segments[1]!, "scopeKey"))!;
        const denied = await assertAuthorized(request, {
          action: "clear_scope",
          agentId,
          scopeKey,
        });

        if (denied !== undefined) return denied;

        const runtime = await requireRuntime(agentId);
        await runtime.clearScope(scopeKey);
        return new Response(null, {
          status: 204,
          headers: { "cache-control": "no-store" },
        });
      }

      if (segments.length === 1 && segments[0] === "replay") {
        if (method !== "POST") return methodNotAllowed(["POST"]);

        const body = parseRsiReplayBody(
          await readJsonBody(request, controlBodyLimit, { optional: false }),
        );
        const denied = await assertAuthorized(request, {
          action: "replay",
          agentId,
          scopeKey: body.scopeKey,
          revisionId: body.revisionId,
          runIds: body.runIds,
        });

        if (denied !== undefined) return denied;

        const runtime = await requireRuntime(agentId);
        const results = await runtime.replayRuns(body.runIds, {
          revisionId: body.revisionId,
          scopeKey: body.scopeKey,
          stub: body.stub,
        });
        return jsonResponse({ results });
      }

      return errorResponse("not_found", "Not found.", 404);
    } catch (error) {
      const mapped = mapRsiErrorToHttp(error);

      if (mapped.status >= 500) {
        try {
          options.onError?.(error, request);
        } catch {}
      }

      return jsonResponse(mapped.body, mapped.status);
    }
  };
}
