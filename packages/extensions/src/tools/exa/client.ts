import { providerFetchJson } from "../../internal/provider-fetch";
import { parseHttpUrl } from "../../internal/url-safety";

export type ExaApi = "main" | "websets" | "team";

export type ExaRequest = {
  api?: ExaApi | undefined;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Path segments are URL-encoded individually; pass them as an array. */
  path: readonly string[];
  query?: Record<string, unknown> | undefined;
  body?: unknown;
  headers?: Record<string, string> | undefined;
  /** Drop the top-level `warnings` array, which is for the maintainer and not for a model. */
  dropWarnings?: boolean | undefined;
  /** Keys removed (at any depth) from the result, e.g. secrets the model must not see. */
  redactKeys?: readonly string[] | undefined;
  /** Receives the raw response before it is shaped. */
  inspect?: ((response: unknown) => void | Promise<void>) | undefined;
  abortSignal?: AbortSignal | undefined;
};

export type ExaClientOptions = {
  apiKey: string;
  baseUrl: string;
  teamApiKey: string;
  teamBaseUrl: string;
  timeoutMs: number;
  maxBytes: number;
  maxChars: number;
  maxFieldChars: number;
  fetch: typeof globalThis.fetch;
};

export type ExaClient = {
  call(request: ExaRequest): Promise<unknown>;
};

export function normalizeBaseUrl(raw: string, label: string): string {
  const parsed = parseHttpUrl(raw);

  if (
    parsed.search !== "" ||
    parsed.hash !== "" ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    throw new TypeError(`${label} must not contain credentials, a query string, or a fragment.`);
  }

  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}

export function createExaClient(options: ExaClientOptions): ExaClient {
  const secrets = [options.apiKey, options.teamApiKey];

  return {
    async call(request) {
      const api = request.api ?? "main";
      const roots: Record<ExaApi, string> = {
        main: options.baseUrl,
        websets: `${options.baseUrl}/websets/v0`,
        team: options.teamBaseUrl,
      };
      const root = roots[api];
      const path = request.path.map(encodePathSegment).join("/");
      const query = serializeQuery(request.query);
      const url = `${root}/${path}${query}`;
      const headers: Record<string, string> = {
        accept: "application/json",
        "x-api-key": api === "team" ? options.teamApiKey : options.apiKey,
        ...request.headers,
      };

      if (request.body !== undefined) headers["content-type"] = "application/json";

      const fetchOptions: Parameters<typeof providerFetchJson>[0] = {
        fetch: options.fetch,
        url,
        method: request.method,
        headers,
        label: "Exa",
        timeoutMs: options.timeoutMs,
        maxBytes: options.maxBytes,
        secrets,
        abortSignal: request.abortSignal,
      };

      if (request.body !== undefined) fetchOptions.body = request.body;

      const response = await providerFetchJson(fetchOptions);

      await request.inspect?.(response);

      return shapeResult(response, {
        dropWarnings: request.dropWarnings === true,
        redactKeys: new Set(request.redactKeys ?? []),
        secrets,
        maxChars: options.maxChars,
        maxFieldChars: options.maxFieldChars,
      });
    },
  };
}

function encodePathSegment(segment: string): string {
  if (segment === "." || segment === ".." || segment.length === 0) {
    throw new Error('Invalid Exa resource id: it must not be empty, ".", or "..".');
  }

  return encodeURIComponent(segment);
}

function serializeQuery(query: Record<string, unknown> | undefined): string {
  if (query === undefined) return "";

  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;

    if (Array.isArray(value)) {
      for (const item of value) params.append(key, String(item));
    } else if (typeof value === "object") {
      for (const [inner, innerValue] of Object.entries(value)) {
        params.append(`${key}[${inner}]`, String(innerValue));
      }
    } else {
      params.append(key, String(value));
    }
  }

  const text = params.toString();

  return text.length === 0 ? "" : `?${text}`;
}

type ShapeOptions = {
  dropWarnings: boolean;
  redactKeys: ReadonlySet<string>;
  secrets: readonly string[];
  maxChars: number;
  maxFieldChars: number;
};

/**
 * Makes an Exa response safe to hand to a model: removes warnings and redacted keys, scrubs API
 * keys from any string, caps each string, and caps the whole payload.
 */
export function shapeResult(response: unknown, options: ShapeOptions): unknown {
  if (response === undefined) return { ok: true };

  let fieldsTruncated = false;

  const walk = (value: unknown, topLevel: boolean): unknown => {
    if (typeof value === "string") {
      let text = value;

      for (const secret of options.secrets) {
        if (secret.length > 0) text = text.split(secret).join("[redacted]");
      }

      if (text.length > options.maxFieldChars) {
        fieldsTruncated = true;
        return `${text.slice(0, options.maxFieldChars)}\n...[truncated]`;
      }

      return text;
    }

    if (Array.isArray(value)) return value.map((item) => walk(item, false));

    if (typeof value === "object" && value !== null) {
      const out: Record<string, unknown> = {};

      for (const [key, inner] of Object.entries(value)) {
        if (options.redactKeys.has(key)) continue;

        if (topLevel && options.dropWarnings && key === "warnings") continue;

        out[key] = walk(inner, false);
      }

      return out;
    }

    return value;
  };

  const shaped = walk(response, true);
  const serialized = JSON.stringify(shaped);

  if (serialized.length <= options.maxChars) {
    if (
      fieldsTruncated &&
      typeof shaped === "object" &&
      shaped !== null &&
      !Array.isArray(shaped)
    ) {
      return { ...(shaped as Record<string, unknown>), truncated: true };
    }

    return shaped;
  }

  return {
    truncated: true,
    originalChars: serialized.length,
    partialJson: serialized.slice(0, options.maxChars),
  };
}
