import type {
  RsiEvalReceiptSummary,
  RsiFormattedDiffEntry,
  RsiHttpErrorBody,
  RsiHttpErrorCode,
  RsiListCyclesQuery,
  RsiListRevisionsQuery,
  RsiListRunsQuery,
  RsiMetricsQuery,
  RsiOverview,
  RsiOverviewQuery,
  RsiReplayStubWireOptions,
} from "./protocol.js";
import type {
  HarnessDiffEntry,
  HarnessPatch,
  HarnessRevision,
  RolloutCheckResult,
  RolloutState,
  RsiCycleRecord,
  RsiEvalReceipt,
  RsiFeedbackInput,
  RsiReplayRunResult,
  RsiRevisionMetrics,
  RsiRunRecord,
  RsiSignalRecord,
} from "./types.js";

/** Error thrown by `createRsiClient()` when an HTTP request fails with a non-2xx status. */
export class RsiClientError extends Error {
  readonly status: number;
  readonly code: RsiHttpErrorCode | "http_error";
  readonly issues: readonly string[];
  readonly body?: unknown;

  constructor(
    message: string,
    options: {
      readonly status: number;
      readonly code?: RsiHttpErrorCode | "http_error" | undefined;
      readonly issues?: readonly string[] | undefined;
      readonly body?: unknown;
    },
  ) {
    super(message);
    this.name = "RsiClientError";
    this.status = options.status;
    this.code = options.code ?? "http_error";
    this.issues = Object.freeze([...(options.issues ?? [])]);
    this.body = options.body;
  }
}

/** Portable `HeadersInit` type compatible with both DOM and Node fetch typings. */
export type RsiHeadersInit = NonNullable<RequestInit["headers"]>;

/** Portable `RequestCredentials` type compatible with both DOM and Node fetch typings. */
export type RsiRequestCredentials = NonNullable<RequestInit["credentials"]>;

/** Per-request overrides accepted by `RsiClient` methods. */
export type RsiClientRequestOptions = {
  readonly signal?: AbortSignal | undefined;
  readonly headers?: RsiHeadersInit | undefined;
};

/** Configuration options for `createRsiClient()`. */
export type CreateRsiClientOptions = {
  /** Base URL where `createRsiHttpHandler()` is mounted (for example `"/api/rsi"` or `"https://api.example.com/rsi"`). */
  readonly baseUrl: string;
  /** Optional target agent ID when talking to a multi-agent registry endpoint (`/agents/:agentId/...`). */
  readonly agentId?: string | undefined;
  /** Custom fetch implementation (defaults to `globalThis.fetch`). */
  readonly fetch?: typeof globalThis.fetch | undefined;
  /** Static headers or async header factory (for example auth tokens or CSRF headers). */
  readonly headers?: RsiHeadersInit | (() => RsiHeadersInit | Promise<RsiHeadersInit>) | undefined;
  /** Fetch credentials policy (for example `"include"` for cookie-authenticated dashboards). */
  readonly credentials?: RsiRequestCredentials | undefined;
  /** Optional default abort signal applied to requests from this client. */
  readonly signal?: AbortSignal | undefined;
};

/** Response payload returned by `client.diffRevisions()`. */
export type RsiClientDiffResult = {
  readonly entries: readonly HarnessDiffEntry[];
  readonly formatted: readonly RsiFormattedDiffEntry[];
};

/** Response payload returned by `client.getEvalReceipt()`. */
export type RsiClientReceiptResult = {
  readonly receipt: RsiEvalReceipt | null;
  readonly summary: RsiEvalReceiptSummary | null;
};

/** Browser-safe typed HTTP client for integrating `@anvia/rsi` into custom UIs and admin consoles. */
export type RsiClient = {
  readonly baseUrl: string;
  readonly agentId?: string | undefined;
  /** Derives a new client targeting a specific `agentId` while sharing auth, headers, and `fetch`. */
  forAgent(agentId: string): RsiClient;
  listAgents(requestOptions?: RsiClientRequestOptions): Promise<readonly string[]>;
  getOverview(
    options?: RsiOverviewQuery,
    requestOptions?: RsiClientRequestOptions,
  ): Promise<RsiOverview>;
  getRollout(
    options?: { readonly scopeKey?: string | undefined },
    requestOptions?: RsiClientRequestOptions,
  ): Promise<RolloutState>;
  listRollouts(requestOptions?: RsiClientRequestOptions): Promise<readonly RolloutState[]>;
  listRevisions(
    options?: RsiListRevisionsQuery,
    requestOptions?: RsiClientRequestOptions,
  ): Promise<readonly HarnessRevision[]>;
  getRevision(
    revisionId: string,
    requestOptions?: RsiClientRequestOptions,
  ): Promise<HarnessRevision>;
  getEvalReceipt(
    revisionId: string,
    requestOptions?: RsiClientRequestOptions,
  ): Promise<RsiClientReceiptResult>;
  diffRevisions(
    fromRevisionId: string,
    toRevisionId: string,
    requestOptions?: RsiClientRequestOptions,
  ): Promise<RsiClientDiffResult>;
  getRevisionMetrics(
    revisionId: string,
    options?: RsiMetricsQuery,
    requestOptions?: RsiClientRequestOptions,
  ): Promise<RsiRevisionMetrics>;
  listCycles(
    options?: RsiListCyclesQuery,
    requestOptions?: RsiClientRequestOptions,
  ): Promise<readonly RsiCycleRecord[]>;
  listRuns(
    options?: RsiListRunsQuery,
    requestOptions?: RsiClientRequestOptions,
  ): Promise<readonly RsiRunRecord[]>;
  submitFeedback(
    runId: string,
    feedback: RsiFeedbackInput,
    requestOptions?: RsiClientRequestOptions,
  ): Promise<RsiSignalRecord>;
  evolve(
    options?: { readonly scopeKey?: string | undefined },
    requestOptions?: RsiClientRequestOptions,
  ): Promise<RsiCycleRecord>;
  checkRollouts(
    options?: { readonly scopeKey?: string | undefined },
    requestOptions?: RsiClientRequestOptions,
  ): Promise<RolloutCheckResult>;
  approve(
    revisionId: string,
    options?: { readonly directPromote?: boolean | undefined },
    requestOptions?: RsiClientRequestOptions,
  ): Promise<RolloutState>;
  reject(
    revisionId: string,
    reason?: string,
    requestOptions?: RsiClientRequestOptions,
  ): Promise<HarnessRevision>;
  promote(revisionId: string, requestOptions?: RsiClientRequestOptions): Promise<RolloutState>;
  rollback(
    options?: {
      readonly targetRevisionId?: string | undefined;
      readonly reason?: string | undefined;
      readonly scopeKey?: string | undefined;
    },
    requestOptions?: RsiClientRequestOptions,
  ): Promise<RolloutState>;
  pause(
    options?: { readonly scopeKey?: string | undefined },
    requestOptions?: RsiClientRequestOptions,
  ): Promise<RolloutState>;
  resume(
    options?: { readonly scopeKey?: string | undefined },
    requestOptions?: RsiClientRequestOptions,
  ): Promise<RolloutState>;
  setScopeOverride(
    scopeKey: string,
    patch: HarnessPatch,
    options?: {
      readonly rationale?: string | undefined;
      readonly evaluate?: boolean | undefined;
      readonly directPromote?: boolean | undefined;
    },
    requestOptions?: RsiClientRequestOptions,
  ): Promise<HarnessRevision>;
  clearScope(scopeKey: string, requestOptions?: RsiClientRequestOptions): Promise<void>;
  replayRuns(
    runIds: readonly string[],
    options?: {
      readonly revisionId?: string | undefined;
      readonly scopeKey?: string | undefined;
      readonly stub?: RsiReplayStubWireOptions | undefined;
    },
    requestOptions?: RsiClientRequestOptions,
  ): Promise<readonly RsiReplayRunResult[]>;
};

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();

  if (trimmed.length === 0) {
    throw new TypeError("baseUrl must be a non-empty string.");
  }

  const stripped = trimmed.replace(/\/+$/, "");
  return stripped.length === 0 ? "/" : stripped;
}

function requireNonEmptyParam(value: string, name: string): string {
  if (typeof value !== "string" || value.includes("\u0000") || value.trim().length === 0) {
    throw new TypeError(`${name} must be a non-empty string without NUL bytes.`);
  }

  return value.trim();
}

function normalizeOptionalAgentId(agentId: string | undefined): string | undefined {
  if (agentId === undefined) return undefined;

  return requireNonEmptyParam(agentId, "agentId");
}

function appendQueryParams(
  path: string,
  params?: Readonly<Record<string, string | number | boolean | undefined>>,
): string {
  if (params === undefined) return path;

  const search = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      search.set(key, String(value));
    }
  }

  const queryString = search.toString();
  return queryString.length > 0 ? `${path}?${queryString}` : path;
}

function combineSignals(
  baseSignal: AbortSignal | undefined,
  requestSignal: AbortSignal | undefined,
): { readonly signal?: AbortSignal | undefined; readonly cleanup?: (() => void) | undefined } {
  if (baseSignal === undefined) return { signal: requestSignal };

  if (requestSignal === undefined || baseSignal === requestSignal) return { signal: baseSignal };

  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function") {
    return { signal: AbortSignal.any([baseSignal, requestSignal]) };
  }

  const controller = new AbortController();

  if (baseSignal.aborted) {
    controller.abort(baseSignal.reason);
    return { signal: controller.signal };
  }

  if (requestSignal.aborted) {
    controller.abort(requestSignal.reason);
    return { signal: controller.signal };
  }

  const onBaseAbort = (): void => {
    requestSignal.removeEventListener("abort", onRequestAbort);
    controller.abort(baseSignal.reason);
  };
  const onRequestAbort = (): void => {
    baseSignal.removeEventListener("abort", onBaseAbort);
    controller.abort(requestSignal.reason);
  };

  baseSignal.addEventListener("abort", onBaseAbort, { once: true });
  requestSignal.addEventListener("abort", onRequestAbort, { once: true });

  return {
    signal: controller.signal,
    cleanup: () => {
      baseSignal.removeEventListener("abort", onBaseAbort);
      requestSignal.removeEventListener("abort", onRequestAbort);
    },
  };
}

function isErrorEnvelope(value: unknown): value is RsiHttpErrorBody {
  if (typeof value !== "object" || value === null || !("error" in value)) {
    return false;
  }

  const inner = (value as { error?: unknown }).error;

  if (
    typeof inner !== "object" ||
    inner === null ||
    typeof (inner as { message?: unknown }).message !== "string" ||
    typeof (inner as { code?: unknown }).code !== "string"
  ) {
    return false;
  }

  const issues = (inner as { issues?: unknown }).issues;

  if (
    issues !== undefined &&
    (!Array.isArray(issues) || !issues.every((item) => typeof item === "string"))
  ) {
    return false;
  }

  return true;
}

/**
 * Creates a zero-Node-dependency, browser-safe typed client for `@anvia/rsi/http` endpoints.
 * Suitable for frontend chat feedback buttons, admin dashboards, and CLI/service integrations.
 */
export function createRsiClient(options: CreateRsiClientOptions): RsiClient {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const urlPrefix = baseUrl === "/" ? "" : baseUrl;
  const agentId = normalizeOptionalAgentId(options.agentId);
  const fetchFn = options.fetch ?? globalThis.fetch;

  if (typeof fetchFn !== "function") {
    throw new TypeError("A fetch implementation is required by createRsiClient().");
  }

  const agentPrefix = agentId !== undefined ? `/agents/${encodeURIComponent(agentId)}` : "";

  const requestJson = async <T>(input: {
    readonly method: "GET" | "POST" | "PUT" | "DELETE";
    readonly path: string;
    readonly query?: Readonly<Record<string, string | number | boolean | undefined>> | undefined;
    readonly body?: unknown;
    readonly expectEmpty?: boolean | undefined;
    readonly requestOptions?: RsiClientRequestOptions | undefined;
  }): Promise<T> => {
    const url = appendQueryParams(`${urlPrefix}${input.path}`, input.query);
    const headers = new Headers();

    if (options.headers !== undefined) {
      const resolved =
        typeof options.headers === "function" ? await options.headers() : options.headers;
      new Headers(resolved).forEach((value, key) => {
        headers.set(key, value);
      });
    }

    if (input.requestOptions?.headers !== undefined) {
      new Headers(input.requestOptions.headers).forEach((value, key) => {
        headers.set(key, value);
      });
    }

    let serializedBody: string | undefined;

    if (input.body !== undefined) {
      serializedBody = JSON.stringify(input.body);

      if (!headers.has("content-type")) {
        headers.set("content-type", "application/json");
      }
    }

    if (!headers.has("accept")) {
      headers.set("accept", "application/json");
    }

    const { signal, cleanup } = combineSignals(options.signal, input.requestOptions?.signal);
    const init: RequestInit = {
      method: input.method,
      headers,
    };

    if (serializedBody !== undefined) {
      init.body = serializedBody;
    }

    if (options.credentials !== undefined) {
      init.credentials = options.credentials;
    }

    if (signal !== undefined) {
      init.signal = signal;
    }

    try {
      const response = await fetchFn(url, init);

      if (!response.ok) {
        let parsedBody: unknown;
        const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
        const rawText = await response.text().catch(() => "");

        if (rawText.length > 0 && contentType.includes("json")) {
          try {
            parsedBody = JSON.parse(rawText) as unknown;
          } catch {
            parsedBody = rawText;
          }
        } else if (rawText.length > 0) {
          parsedBody = rawText;
        }

        if (isErrorEnvelope(parsedBody)) {
          throw new RsiClientError(parsedBody.error.message, {
            status: response.status,
            code: parsedBody.error.code,
            issues: parsedBody.error.issues,
            body: parsedBody,
          });
        }

        throw new RsiClientError(
          `RSI HTTP request failed with status ${response.status} (${response.statusText || "Error"}).`,
          {
            status: response.status,
            code: "http_error",
            body: parsedBody,
          },
        );
      }

      if (input.expectEmpty === true || response.status === 204) {
        if (response.status !== 204) {
          await response.body?.cancel().catch(() => undefined);
        }

        return undefined as T;
      }

      return (await response.json()) as T;
    } finally {
      cleanup?.();
    }
  };

  return {
    baseUrl,
    agentId,

    forAgent(nextAgentId: string): RsiClient {
      return createRsiClient({
        ...options,
        baseUrl,
        agentId: nextAgentId,
      });
    },

    async listAgents(requestOptions?: RsiClientRequestOptions): Promise<readonly string[]> {
      const data = await requestJson<{ readonly agents: readonly string[] }>({
        method: "GET",
        path: "/agents",
        requestOptions,
      });
      return data.agents;
    },

    getOverview(
      query?: RsiOverviewQuery,
      requestOptions?: RsiClientRequestOptions,
    ): Promise<RsiOverview> {
      return requestJson<RsiOverview>({
        method: "GET",
        path: `${agentPrefix}/overview`,
        query:
          query === undefined
            ? undefined
            : {
                scopeKey: query.scopeKey,
                allScopes: query.allScopes,
                revisionLimit: query.revisionLimit,
                cycleLimit: query.cycleLimit,
                runLimit: query.runLimit,
                since: query.since,
              },
        requestOptions,
      });
    },

    getRollout(
      rolloutOptions?: { readonly scopeKey?: string | undefined },
      requestOptions?: RsiClientRequestOptions,
    ): Promise<RolloutState> {
      return requestJson<RolloutState>({
        method: "GET",
        path: `${agentPrefix}/rollout`,
        query:
          rolloutOptions?.scopeKey !== undefined
            ? { scopeKey: rolloutOptions.scopeKey }
            : undefined,
        requestOptions,
      });
    },

    async listRollouts(requestOptions?: RsiClientRequestOptions): Promise<readonly RolloutState[]> {
      const data = await requestJson<{ readonly rollouts: readonly RolloutState[] }>({
        method: "GET",
        path: `${agentPrefix}/rollouts`,
        requestOptions,
      });
      return data.rollouts;
    },

    async listRevisions(
      query?: RsiListRevisionsQuery,
      requestOptions?: RsiClientRequestOptions,
    ): Promise<readonly HarnessRevision[]> {
      const data = await requestJson<{ readonly revisions: readonly HarnessRevision[] }>({
        method: "GET",
        path: `${agentPrefix}/revisions`,
        query:
          query === undefined
            ? undefined
            : {
                limit: query.limit,
                scopeKey: query.scopeKey,
                allScopes: query.allScopes,
              },
        requestOptions,
      });
      return data.revisions;
    },

    getRevision(
      revisionId: string,
      requestOptions?: RsiClientRequestOptions,
    ): Promise<HarnessRevision> {
      const id = requireNonEmptyParam(revisionId, "revisionId");
      return requestJson<HarnessRevision>({
        method: "GET",
        path: `${agentPrefix}/revisions/${encodeURIComponent(id)}`,
        requestOptions,
      });
    },

    getEvalReceipt(
      revisionId: string,
      requestOptions?: RsiClientRequestOptions,
    ): Promise<RsiClientReceiptResult> {
      const id = requireNonEmptyParam(revisionId, "revisionId");
      return requestJson<RsiClientReceiptResult>({
        method: "GET",
        path: `${agentPrefix}/revisions/${encodeURIComponent(id)}/receipt`,
        requestOptions,
      });
    },

    diffRevisions(
      fromRevisionId: string,
      toRevisionId: string,
      requestOptions?: RsiClientRequestOptions,
    ): Promise<RsiClientDiffResult> {
      const from = requireNonEmptyParam(fromRevisionId, "fromRevisionId");
      const to = requireNonEmptyParam(toRevisionId, "toRevisionId");
      return requestJson<RsiClientDiffResult>({
        method: "GET",
        path: `${agentPrefix}/revisions/diff`,
        query: { from, to },
        requestOptions,
      });
    },

    getRevisionMetrics(
      revisionId: string,
      query?: RsiMetricsQuery,
      requestOptions?: RsiClientRequestOptions,
    ): Promise<RsiRevisionMetrics> {
      const id = requireNonEmptyParam(revisionId, "revisionId");
      return requestJson<RsiRevisionMetrics>({
        method: "GET",
        path: `${agentPrefix}/revisions/${encodeURIComponent(id)}/metrics`,
        query:
          query === undefined
            ? undefined
            : {
                since: query.since,
                scopeKey: query.scopeKey,
              },
        requestOptions,
      });
    },

    async listCycles(
      query?: RsiListCyclesQuery,
      requestOptions?: RsiClientRequestOptions,
    ): Promise<readonly RsiCycleRecord[]> {
      const data = await requestJson<{ readonly cycles: readonly RsiCycleRecord[] }>({
        method: "GET",
        path: `${agentPrefix}/cycles`,
        query:
          query === undefined
            ? undefined
            : {
                limit: query.limit,
                since: query.since,
                scopeKey: query.scopeKey,
                allScopes: query.allScopes,
              },
        requestOptions,
      });
      return data.cycles;
    },

    async listRuns(
      query?: RsiListRunsQuery,
      requestOptions?: RsiClientRequestOptions,
    ): Promise<readonly RsiRunRecord[]> {
      const data = await requestJson<{ readonly runs: readonly RsiRunRecord[] }>({
        method: "GET",
        path: `${agentPrefix}/runs`,
        query:
          query === undefined
            ? undefined
            : {
                limit: query.limit,
                revisionId: query.revisionId,
                role: query.role,
                scopeKey: query.scopeKey,
                allScopes: query.allScopes,
                since: query.since,
              },
        requestOptions,
      });
      return data.runs;
    },

    submitFeedback(
      runId: string,
      feedback: RsiFeedbackInput,
      requestOptions?: RsiClientRequestOptions,
    ): Promise<RsiSignalRecord> {
      const id = requireNonEmptyParam(runId, "runId");
      return requestJson<RsiSignalRecord>({
        method: "POST",
        path: `${agentPrefix}/runs/${encodeURIComponent(id)}/feedback`,
        body: {
          score: feedback.score,
          label: feedback.label,
          comment: feedback.comment,
          metadata: feedback.metadata,
        },
        requestOptions,
      });
    },

    evolve(
      evolveOptions?: { readonly scopeKey?: string | undefined },
      requestOptions?: RsiClientRequestOptions,
    ): Promise<RsiCycleRecord> {
      return requestJson<RsiCycleRecord>({
        method: "POST",
        path: `${agentPrefix}/evolve`,
        body: evolveOptions?.scopeKey !== undefined ? { scopeKey: evolveOptions.scopeKey } : {},
        requestOptions,
      });
    },

    checkRollouts(
      checkOptions?: { readonly scopeKey?: string | undefined },
      requestOptions?: RsiClientRequestOptions,
    ): Promise<RolloutCheckResult> {
      return requestJson<RolloutCheckResult>({
        method: "POST",
        path: `${agentPrefix}/rollouts/check`,
        body: checkOptions?.scopeKey !== undefined ? { scopeKey: checkOptions.scopeKey } : {},
        requestOptions,
      });
    },

    approve(
      revisionId: string,
      approveOptions?: { readonly directPromote?: boolean | undefined },
      requestOptions?: RsiClientRequestOptions,
    ): Promise<RolloutState> {
      const id = requireNonEmptyParam(revisionId, "revisionId");
      return requestJson<RolloutState>({
        method: "POST",
        path: `${agentPrefix}/revisions/${encodeURIComponent(id)}/approve`,
        body:
          approveOptions?.directPromote !== undefined
            ? { directPromote: approveOptions.directPromote }
            : {},
        requestOptions,
      });
    },

    reject(
      revisionId: string,
      reason?: string,
      requestOptions?: RsiClientRequestOptions,
    ): Promise<HarnessRevision> {
      const id = requireNonEmptyParam(revisionId, "revisionId");
      return requestJson<HarnessRevision>({
        method: "POST",
        path: `${agentPrefix}/revisions/${encodeURIComponent(id)}/reject`,
        body: reason !== undefined ? { reason } : {},
        requestOptions,
      });
    },

    promote(revisionId: string, requestOptions?: RsiClientRequestOptions): Promise<RolloutState> {
      const id = requireNonEmptyParam(revisionId, "revisionId");
      return requestJson<RolloutState>({
        method: "POST",
        path: `${agentPrefix}/revisions/${encodeURIComponent(id)}/promote`,
        body: {},
        requestOptions,
      });
    },

    rollback(
      rollbackOptions?: {
        readonly targetRevisionId?: string | undefined;
        readonly reason?: string | undefined;
        readonly scopeKey?: string | undefined;
      },
      requestOptions?: RsiClientRequestOptions,
    ): Promise<RolloutState> {
      return requestJson<RolloutState>({
        method: "POST",
        path: `${agentPrefix}/rollout/rollback`,
        body:
          rollbackOptions === undefined
            ? {}
            : {
                targetRevisionId: rollbackOptions.targetRevisionId,
                reason: rollbackOptions.reason,
                scopeKey: rollbackOptions.scopeKey,
              },
        requestOptions,
      });
    },

    pause(
      pauseOptions?: { readonly scopeKey?: string | undefined },
      requestOptions?: RsiClientRequestOptions,
    ): Promise<RolloutState> {
      return requestJson<RolloutState>({
        method: "POST",
        path: `${agentPrefix}/rollout/pause`,
        body: pauseOptions?.scopeKey !== undefined ? { scopeKey: pauseOptions.scopeKey } : {},
        requestOptions,
      });
    },

    resume(
      resumeOptions?: { readonly scopeKey?: string | undefined },
      requestOptions?: RsiClientRequestOptions,
    ): Promise<RolloutState> {
      return requestJson<RolloutState>({
        method: "POST",
        path: `${agentPrefix}/rollout/resume`,
        body: resumeOptions?.scopeKey !== undefined ? { scopeKey: resumeOptions.scopeKey } : {},
        requestOptions,
      });
    },

    setScopeOverride(
      scopeKey: string,
      patch: HarnessPatch,
      overrideOptions?: {
        readonly rationale?: string | undefined;
        readonly evaluate?: boolean | undefined;
        readonly directPromote?: boolean | undefined;
      },
      requestOptions?: RsiClientRequestOptions,
    ): Promise<HarnessRevision> {
      const normalizedScope = requireNonEmptyParam(scopeKey, "scopeKey");
      return requestJson<HarnessRevision>({
        method: "PUT",
        path: `${agentPrefix}/scopes/${encodeURIComponent(normalizedScope)}/override`,
        body: {
          patch,
          rationale: overrideOptions?.rationale,
          evaluate: overrideOptions?.evaluate,
          directPromote: overrideOptions?.directPromote,
        },
        requestOptions,
      });
    },

    clearScope(scopeKey: string, requestOptions?: RsiClientRequestOptions): Promise<void> {
      const normalizedScope = requireNonEmptyParam(scopeKey, "scopeKey");
      return requestJson<void>({
        method: "DELETE",
        path: `${agentPrefix}/scopes/${encodeURIComponent(normalizedScope)}`,
        expectEmpty: true,
        requestOptions,
      });
    },

    async replayRuns(
      runIds: readonly string[],
      replayOptions?: {
        readonly revisionId?: string | undefined;
        readonly scopeKey?: string | undefined;
        readonly stub?: RsiReplayStubWireOptions | undefined;
      },
      requestOptions?: RsiClientRequestOptions,
    ): Promise<readonly RsiReplayRunResult[]> {
      const validatedRunIds = runIds.map((id) => requireNonEmptyParam(id, "runIds[]"));
      const data = await requestJson<{ readonly results: readonly RsiReplayRunResult[] }>({
        method: "POST",
        path: `${agentPrefix}/replay`,
        body: {
          runIds: validatedRunIds,
          revisionId: replayOptions?.revisionId,
          scopeKey: replayOptions?.scopeKey,
          stub: replayOptions?.stub,
        },
        requestOptions,
      });
      return data.results;
    },
  };
}
