import { providerFetchJson, providerFetchText } from "../../internal/provider-fetch";

type FetchLike = typeof globalThis.fetch;

export type TavilyRequest = {
  /** `enterprise` targets the key-management host; everything else uses the main API host. */
  host: "api" | "enterprise";
  method: "GET" | "POST";
  path: string;
  body?: unknown;
  headers?: Record<string, string> | undefined;
  timeoutMs: number;
  abortSignal?: AbortSignal | undefined;
};

export type TavilyClientOptions = {
  fetch: FetchLike;
  apiKey: string;
  baseUrl: string;
  enterpriseBaseUrl: string;
  /** Headers sent on every request (project and session tracking). */
  headers: Record<string, string>;
  maxBytes: number;
};

export type TavilyClient = {
  json(request: TavilyRequest): Promise<unknown>;
  text(request: TavilyRequest): Promise<string>;
};

export function createTavilyClient(options: TavilyClientOptions): TavilyClient {
  const prepare = (request: TavilyRequest, accept: string) => {
    const base = request.host === "enterprise" ? options.enterpriseBaseUrl : options.baseUrl;

    const headers: Record<string, string> = {
      accept,
      authorization: `Bearer ${options.apiKey}`,
      ...options.headers,
      ...request.headers,
    };

    if (request.body !== undefined) headers["content-type"] = "application/json";

    return {
      fetch: options.fetch,
      url: `${base}${request.path}`,
      method: request.method,
      headers,
      body: request.body,
      label: "Tavily",
      timeoutMs: request.timeoutMs,
      maxBytes: options.maxBytes,
      abortSignal: request.abortSignal,
      secrets: [options.apiKey],
    };
  };

  return {
    json: (request) => providerFetchJson(prepare(request, "application/json")),
    text: (request) => providerFetchText(prepare(request, "text/event-stream")),
  };
}

/** Recursively replaces any occurrence of the API key in the strings of a parsed response. */
export function scrubValue<T>(value: T, secret: string): T {
  if (secret.length === 0) return value;

  const walk = (node: unknown): unknown => {
    if (typeof node === "string") return node.split(secret).join("[redacted]");

    if (Array.isArray(node)) return node.map(walk);

    if (typeof node === "object" && node !== null) {
      return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, walk(item)]));
    }

    return node;
  };

  return walk(value) as T;
}

export type TavilyStreamSummary = {
  model?: string;
  content: string | Record<string, unknown>;
  sources: unknown[];
  searchQueries: string[];
  completed: boolean;
};

/**
 * Folds a Tavily research Server-Sent Events body (OpenAI-style `chat.completion.chunk` events)
 * into one summary: the report content, the final sources, and the search queries issued.
 */
export function parseResearchStream(body: string): TavilyStreamSummary {
  let model: string | undefined;
  let text = "";
  let structured: Record<string, unknown> | undefined;
  let finalSources: unknown[] | undefined;
  const toolSources: unknown[] = [];
  const searchQueries: string[] = [];
  let completed = false;

  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();

    if (/^event:\s*done\b/.test(line)) {
      completed = true;
      continue;
    }

    if (!line.startsWith("data:")) continue;

    const payload = line.slice(5).trim();

    if (payload === "[DONE]") {
      completed = true;
      continue;
    }

    if (payload === "") continue;

    let event: Record<string, unknown>;

    try {
      const parsed: unknown = JSON.parse(payload);

      if (!isRecord(parsed)) continue;

      event = parsed;
    } catch {
      continue;
    }

    if (event.object === "error") {
      throw new Error(
        `Tavily research stream failed: ${typeof event.error === "string" ? event.error : "unknown error"}`,
      );
    }

    if (typeof event.model === "string") model = event.model;

    const choices = event.choices;
    const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
    const delta = isRecord(first) ? first.delta : undefined;

    if (!isRecord(delta)) continue;

    if (typeof delta.content === "string") text += delta.content;
    else if (isRecord(delta.content)) structured = delta.content;

    if (Array.isArray(delta.sources)) finalSources = delta.sources;

    const toolCalls = delta.tool_calls;

    if (!isRecord(toolCalls)) continue;

    for (const call of asArray(toolCalls.tool_call)) {
      if (!isRecord(call)) continue;

      for (const query of asArray(call.queries)) {
        if (typeof query === "string") searchQueries.push(query);
      }
    }

    for (const response of asArray(toolCalls.tool_response)) {
      if (isRecord(response)) toolSources.push(...asArray(response.sources));
    }
  }

  const summary: TavilyStreamSummary = {
    content: structured ?? text,
    sources: finalSources ?? dedupeByUrl(toolSources),
    searchQueries,
    completed,
  };

  if (model !== undefined) summary.model = model;

  return summary;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function dedupeByUrl(items: unknown[]): unknown[] {
  const seen = new Set<string>();
  const result: unknown[] = [];

  for (const item of items) {
    const url = isRecord(item) && typeof item.url === "string" ? item.url : undefined;

    if (url !== undefined) {
      if (seen.has(url)) continue;

      seen.add(url);
    }

    result.push(item);
  }

  return result;
}
