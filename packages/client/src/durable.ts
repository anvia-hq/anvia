import {
  parseTaskSnapshot,
  parseTaskGraph,
  parseTaskPage,
  parseTaskEvent,
  type TaskSubmission,
  type TaskSnapshot,
  type TaskGraphSnapshot,
  type TaskPage,
  type TaskListOptions,
  type TaskEvent,
} from "@anvia/durable/protocol";
import type { AgentSteerInput, AgentSteerReceipt } from "@anvia/core/agent";
import type { AgentInteractionResponse } from "@anvia/core/agent/interactions";
import type { JsonValue, ToolResultOutput } from "@anvia/core/completion";
import {
  parseDurableEvent,
  parseDurableSteerReceipt,
  type DurableSteerOptions,
  parseDurableGraphSnapshot,
  parseDurableGraphEvent,
  parseDurableGraphPage,
  type DurableGraphSubmission,
  type DurableGraphSnapshot,
  type DurableGraphListOptions,
  type DurableGraphPage,
  type DurableGraphEvent,
  parseDurableRunPage,
  parseDurableSnapshot,
  type DurableEvent,
  type DurableListOptions,
  type DurableRunPage,
  type DurableSnapshot,
  type DurableSubmission,
  type DurableSubmitOptions,
} from "@anvia/durable/protocol";
import { readSseStream } from "./transport/streams";

export type DurableRequestOptions = { abortSignal?: AbortSignal };
// Hostnames and IP prefixes that resolve to private or link-local addresses.
// Mirrors packages/mcp/src/url-safety.ts blocklist for consistency.
const BLOCKED_HOSTNAME_LITERALS = new Set([
  "localhost",
  "localhost.localdomain",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "::",
  "broadcasthost",
]);

const BLOCKED_IPV4_PREFIXES = [
  "10.",
  "172.16.",
  "172.17.",
  "172.18.",
  "172.19.",
  "172.20.",
  "172.21.",
  "172.22.",
  "172.23.",
  "172.24.",
  "172.25.",
  "172.26.",
  "172.27.",
  "172.28.",
  "172.29.",
  "172.30.",
  "172.31.",
  "192.168.",
  "169.254.",
  "224.",
  "240.",
];

const BLOCKED_IPV6_PREFIXES = ["fc", "fd", "fe8", "ff"];

function isBlockedHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  if (BLOCKED_HOSTNAME_LITERALS.has(normalized)) return true;
  for (const prefix of BLOCKED_IPV4_PREFIXES) {
    if (normalized.startsWith(prefix)) return true;
  }
  for (const prefix of BLOCKED_IPV6_PREFIXES) {
    if (normalized.startsWith(prefix)) return true;
  }
  return false;
}

export type DurableRequestOptions = { abortSignal?: AbortSignal };
export class DurableHttpError extends Error {
  constructor(
    readonly status: number,
    /** Server-provided machine-readable code, such as `payload_too_large`. */
    readonly code?: string,
    /** Server-provided field name that exceeded a limit. */
    readonly field?: string,
    message?: string,
    /** Seconds from the `Retry-After` header on a rejection, when the server sent one. */
    readonly retryAfterSeconds?: number,
  ) {
    super(message ?? `Durable request failed with HTTP ${status}.`);
    this.name = "DurableHttpError";
  }
}

/** Parses an integer-seconds `Retry-After` value. HTTP-date values are ignored. */
function parseRetryAfter(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value.trim())) return undefined;

  const seconds = Number(value.trim());
  return Number.isSafeInteger(seconds) ? seconds : undefined;
}

/** Error bodies are best-effort: a non-JSON or oversized body must not mask the status. */
async function durableErrorBody(
  response: Response,
): Promise<{ message?: string; code?: string; field?: string }> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return {};
  }

  if (text.length === 0 || text.length > 8_192) return {};

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return {};
  }

  if (typeof body !== "object" || body === null) return {};

  const record = body as Record<string, unknown>;
  const details: { message?: string; code?: string; field?: string } = {};

  if (typeof record.error === "string") details.message = record.error;
  else if (typeof record.message === "string") details.message = record.message;

  if (typeof record.code === "string") details.code = record.code;

  if (typeof record.field === "string") details.field = record.field;

  return details;
}

/** Browser-safe HTTP client. Reconnect explicitly using a snapshot or last applied event cursor. */
export class DurableClient {
  private readonly endpoint: string;
  constructor(private readonly options: DurableClientOptions) {
    const endpoint = new URL(options.endpoint);

    if (
      !["http:", "https:"].includes(endpoint.protocol) ||
      endpoint.search ||
      endpoint.hash ||
      endpoint.username ||
      endpoint.password
    )
      throw new TypeError(
        "endpoint must be an HTTP(S) base URL without credentials, query, or fragment.",
      );

    if (isBlockedHostname(endpoint.hostname)) {
      throw new TypeError(
        `endpoint must not point to a private or link-local address: ${endpoint.hostname}`,
      );
    }

    this.endpoint = endpoint.href.replace(/\/$/, "");

  async submitTask(
    /** Trace context is set by the server's `trace` hook. */
    submission: Omit<TaskSubmission, "trace">,
    options: DurableRequestOptions = {},
  ): Promise<TaskSnapshot> {
    return parseTaskSnapshot(
      await (await this.request("/tasks", "POST", submission, options)).json(),
    );
  }
  async taskSnapshot(id: string, options: DurableRequestOptions = {}): Promise<TaskSnapshot> {
    const snapshot = parseTaskSnapshot(
      await (await this.request(this.taskPath(id), "GET", undefined, options)).json(),
    );

    if (snapshot.task.id !== id) throw new TypeError("Snapshot belongs to another task.");

    return snapshot;
  }
  async taskGraph(id: string, options: DurableRequestOptions = {}): Promise<TaskGraphSnapshot> {
    const graph = parseTaskGraph(
      await (await this.request(`${this.taskPath(id)}/graph`, "GET", undefined, options)).json(),
    );

    if (!graph.nodes.some((task) => task.id === id))
      throw new TypeError("Graph belongs to another task.");

    return graph;
  }
  async listTasks(
    filter: TaskListOptions & { sessionId: string },
    options: DurableRequestOptions = {},
  ): Promise<TaskPage> {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filter))
      if (value !== undefined) query.set(key, String(value));
    return parseTaskPage(
      await (await this.request(`/tasks?${query}`, "GET", undefined, options)).json(),
    );
  }
  async signalTask(
    id: string,
    name: string,
    requestId: string,
    value: JsonValue,
    options: DurableRequestOptions = {},
  ): Promise<void> {
    await this.request(`${this.taskPath(id)}/signal`, "POST", { name, requestId, value }, options);
  }
  async resolveEffect(
    id: string,
    key: string,
    value: JsonValue,
    options: DurableRequestOptions = {},
  ): Promise<void> {
    await this.request(`${this.taskPath(id)}/resolve-effect`, "POST", { key, value }, options);
  }
  async retryTask(id: string, options: DurableRequestOptions = {}): Promise<void> {
    await this.request(`${this.taskPath(id)}/retry`, "POST", undefined, options);
  }
  async cancelTask(id: string, options: DurableRequestOptions = {}): Promise<void> {
    await this.request(`${this.taskPath(id)}/cancel`, "POST", undefined, options);
  }
  async *streamTask(
    id: string,
    options: DurableRequestOptions & { after?: number } = {},
  ): AsyncIterable<TaskEvent> {
    let cursor = options.after ?? 0;

    if (!Number.isSafeInteger(cursor) || cursor < 0) throw new TypeError("Invalid task cursor.");

    const snapshot = await this.taskSnapshot(id, options);
    const response = await this.request(
      `${this.taskPath(id)}/events?after=${cursor}`,
      "GET",
      undefined,
      options,
    );

    if (
      !response.headers.get("content-type")?.startsWith("text/event-stream") ||
      response.body === null
    )
      throw new TypeError("Expected a task SSE response.");

    for await (const value of readSseStream<unknown>(response.body, { strict: true })) {
      options.abortSignal?.throwIfAborted();
      const event = parseTaskEvent(value);

      if (event.rootId !== snapshot.task.rootId || event.sequence <= cursor)
        throw new TypeError("Invalid task event order or root ID.");

      cursor = event.sequence;
      yield event;
    }
  }
  private taskPath(id: string): string {
    if (id.trim().length === 0 || id === "." || id === "..") throw new TypeError("Invalid taskId.");

    return `/tasks/${encodeURIComponent(id)}`;
  }

  async submitGraph(
    submission: DurableGraphSubmission,
    options: DurableRequestOptions = {},
  ): Promise<DurableGraphSnapshot> {
    return parseDurableGraphSnapshot(
      await (await this.request("/graphs", "POST", submission, options)).json(),
    );
  }
  async graphSnapshot(
    graphId: string,
    options: DurableRequestOptions = {},
  ): Promise<DurableGraphSnapshot> {
    const snapshot = parseDurableGraphSnapshot(
      await (await this.request(this.graphPath(graphId), "GET", undefined, options)).json(),
    );

    if (snapshot.id !== graphId) throw new TypeError("Snapshot belongs to another graph.");

    return snapshot;
  }
  async listGraphs(
    filter: DurableGraphListOptions & { sessionId: string },
    options: DurableRequestOptions = {},
  ): Promise<DurableGraphPage> {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filter))
      if (value !== undefined) query.set(key, String(value));
    return parseDurableGraphPage(
      await (await this.request(`/graphs?${query}`, "GET", undefined, options)).json(),
    );
  }
  async cancelGraph(graphId: string, options: DurableRequestOptions = {}): Promise<void> {
    await this.request(`${this.graphPath(graphId)}/cancel`, "POST", undefined, options);
  }
  async *streamGraph(
    graphId: string,
    options: DurableRequestOptions & { after?: number } = {},
  ): AsyncIterable<DurableGraphEvent> {
    let cursor = options.after ?? 0;

    if (!Number.isSafeInteger(cursor) || cursor < 0) throw new TypeError("Invalid graph cursor.");

    const response = await this.request(
      `${this.graphPath(graphId)}/events?after=${cursor}`,
      "GET",
      undefined,
      options,
    );

    if (
      !response.headers.get("content-type")?.startsWith("text/event-stream") ||
      response.body === null
    )
      throw new TypeError("Expected a graph SSE response.");

    for await (const value of readSseStream<unknown>(response.body, { strict: true })) {
      options.abortSignal?.throwIfAborted();
      const event = parseDurableGraphEvent(value);

      if (event.graphId !== graphId || event.sequence <= cursor)
        throw new TypeError("Invalid graph event order or ID.");

      cursor = event.sequence;
      yield event;
    }
  }

  async submit(
    /** Trace context is set by the server's `trace` hook. */
    submission: Omit<DurableSubmission, "trace">,
    options: DurableSubmitOptions & DurableRequestOptions = {},
  ): Promise<DurableSnapshot> {
    const body: Omit<DurableSubmission, "trace"> & DurableSubmitOptions = { ...submission };

    if (options.enqueue !== undefined) {
      body.enqueue = options.enqueue;
    }

    const response = await this.request("/runs", "POST", body, options);

    return parseDurableSnapshot(await response.json());
  }

  async listRuns(
    filter: DurableListOptions & { sessionId: string },
    options: DurableRequestOptions = {},
  ): Promise<DurableRunPage> {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filter))
      if (value !== undefined) query.set(key, String(value));
    return parseDurableRunPage(
      await (await this.request(`/runs?${query}`, "GET", undefined, options)).json(),
    );
  }
  async snapshot(runId: string, options: DurableRequestOptions = {}): Promise<DurableSnapshot> {
    const snapshot = parseDurableSnapshot(
      await (await this.request(this.path(runId), "GET", undefined, options)).json(),
    );

    if (snapshot.run.id !== runId) throw new TypeError("Durable snapshot belongs to another run.");

    return snapshot;
  }
  async *stream(
    runId: string,
    options: DurableRequestOptions & { after?: number } = {},
  ): AsyncIterable<DurableEvent> {
    let cursor = options.after ?? 0;

    if (!Number.isSafeInteger(cursor) || cursor < 0) throw new TypeError("Invalid event cursor.");

    const response = await this.request(
      `${this.path(runId)}/events?after=${cursor}`,
      "GET",
      undefined,
      options,
    );

    if (
      !response.headers.get("content-type")?.startsWith("text/event-stream") ||
      response.body === null
    )
      throw new TypeError("Expected a durable SSE response.");

    for await (const value of readSseStream<unknown>(response.body, { strict: true })) {
      options.abortSignal?.throwIfAborted();
      const event = parseDurableEvent(value);

      if (event.runId !== runId || event.sequence <= cursor)
        throw new TypeError("Invalid durable event order or run ID.");

      cursor = event.sequence;
      yield event;
    }
  }
  async steer(
    runId: string,
    input: AgentSteerInput,
    options: DurableSteerOptions & DurableRequestOptions = {},
  ): Promise<AgentSteerReceipt> {
    const path = `${this.path(runId)}/steer`;
    const body: { input: AgentSteerInput; requestId?: string } = { input };

    if (options.requestId !== undefined) {
      body.requestId = options.requestId;
    }

    const response = await this.request(path, "POST", body, options);

    return parseDurableSteerReceipt(await response.json());
  }

  async respond(
    runId: string,
    interactionId: string,
    response: AgentInteractionResponse,
    options: DurableRequestOptions = {},
  ): Promise<void> {
    await this.request(`${this.path(runId)}/respond`, "POST", { interactionId, response }, options);
  }
  async resolveTool(
    runId: string,
    operationId: string,
    output: ToolResultOutput,
    options: DurableRequestOptions = {},
  ): Promise<void> {
    await this.request(
      `${this.path(runId)}/resolve-tool`,
      "POST",
      { operationId, output },
      options,
    );
  }
  async resolveMemoryWrite(
    runId: string,
    operationKey: string,
    resolution: "applied" | "discarded",
    options: DurableRequestOptions = {},
  ): Promise<void> {
    await this.request(
      `${this.path(runId)}/resolve-memory-write`,
      "POST",
      { operationKey, resolution },
      options,
    );
  }
  async retry(runId: string, options: DurableRequestOptions = {}): Promise<void> {
    await this.request(`${this.path(runId)}/retry`, "POST", undefined, options);
  }
  async cancel(runId: string, options: DurableRequestOptions = {}): Promise<void> {
    await this.request(`${this.path(runId)}/cancel`, "POST", undefined, options);
  }

  private graphPath(id: string): string {
    if (id.trim().length === 0 || id === "." || id === "..")
      throw new TypeError("Invalid graphId.");

    return `/graphs/${encodeURIComponent(id)}`;
  }
  private path(id: string): string {
    if (id.trim().length === 0) throw new TypeError("runId must not be empty.");

    return `/runs/${encodeURIComponent(id)}`;
  }
  private async request(
    path: string,
    method: string,
    body: unknown,
    options: DurableRequestOptions,
  ): Promise<Response> {
    options.abortSignal?.throwIfAborted();
    const supplied =
      typeof this.options.headers === "function"
        ? await this.options.headers()
        : this.options.headers;
    const headers = new Headers(supplied);

    if (body !== undefined) headers.set("content-type", "application/json");

    const fetch = this.options.fetch ?? globalThis.fetch;
    const url = `${this.endpoint}${path}`;
    const init: RequestInit = {
      method,
      headers,
    };

    if (body !== undefined) {
      init.body = JSON.stringify(body);
    }

    if (options.abortSignal !== undefined) {
      init.signal = options.abortSignal;
    }

    if (this.options.credentials !== undefined) {
      init.credentials = this.options.credentials;
    }

    const response = await fetch(url, init);

    if (!response.ok) {
      const details = await durableErrorBody(response);
      throw new DurableHttpError(
        response.status,
        details.code,
        details.field,
        details.message,
        parseRetryAfter(response.headers.get("retry-after")),
      );
    }

    return response;
  }
}
