import { readBoundedText } from "../../internal/provider-fetch";

type FetchLike = typeof globalThis.fetch;

export const TWELVE_DATA_DEFAULT_BASE_URL = "https://api.twelvedata.com";
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 2_000_000;
const REDACTED = "[redacted]";

export type TwelveDataParams = Record<string, string | number | boolean | undefined>;

export type TwelveDataRequestOptions = {
  /** HTTP method. Defaults to `GET`; `/batch` is the only endpoint that needs `POST`. */
  method?: "GET" | "POST" | undefined;
  /** JSON body for `POST` requests. */
  body?: unknown;
  abortSignal?: AbortSignal | undefined;
};

export type TwelveDataClient = {
  /**
   * Calls one Twelve Data REST endpoint and returns the parsed JSON body. `path` starts with `/`
   * (for example `/time_series`); `params` become the query string, with `undefined` values
   * dropped. Rejects with a `TwelveDataError` for API error payloads and with a plain `Error`
   * for transport problems. The API key is injected by the client and scrubbed from every error.
   */
  request(
    path: string,
    params: TwelveDataParams,
    options?: TwelveDataRequestOptions,
  ): Promise<unknown>;
};

export type TwelveDataClientOptions = {
  apiKey: string;
  /** Override the API origin, e.g. to point tests at a mock. Defaults to `https://api.twelvedata.com`. */
  baseUrl?: string | undefined;
  /** Custom fetch implementation (useful for testing). */
  fetch?: FetchLike | undefined;
  /** Per-request timeout in milliseconds. Default 15_000. */
  timeoutMs?: number | undefined;
  /** Maximum response bytes read from the network. Default 2_000_000. */
  maxBytes?: number | undefined;
};

/**
 * A Twelve Data API failure. `code` is the code from the error payload (or the HTTP status when
 * the body had none). Rate and credit limits (`429`) set `rateLimited`.
 */
export class TwelveDataError extends Error {
  readonly code: number;
  readonly rateLimited: boolean;
  readonly retryAfterSeconds: number | undefined;

  constructor(message: string, options: { code: number; retryAfterSeconds?: number | undefined }) {
    super(message);
    this.name = "TwelveDataError";
    this.code = options.code;
    this.rateLimited = options.code === 429;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export function createTwelveDataClient(options: TwelveDataClientOptions): TwelveDataClient {
  const apiKey = options.apiKey.trim();

  if (apiKey.length === 0) throw new TypeError("twelveData apiKey must not be empty.");

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("twelveData timeoutMs must be a positive finite number.");
  }

  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError("twelveData maxBytes must be a positive safe integer.");
  }

  const base = parseBaseUrl(options.baseUrl ?? TWELVE_DATA_DEFAULT_BASE_URL);
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const scrub = (text: string): string => text.split(apiKey).join(REDACTED);

  return {
    async request(path, params, requestOptions = {}) {
      const url = buildUrl(base, path, params);
      const method = requestOptions.method ?? "GET";
      const headers: Record<string, string> = {
        accept: "application/json",
        authorization: `apikey ${apiKey}`,
      };
      const init: RequestInit = { method, headers, redirect: "error" };

      if (requestOptions.body !== undefined) {
        headers["content-type"] = "application/json";
        init.body = JSON.stringify(requestOptions.body);
      }

      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(new Error(`Twelve Data request timed out after ${timeoutMs}ms.`)),
        timeoutMs,
      );
      timer.unref();
      const signal =
        requestOptions.abortSignal === undefined
          ? controller.signal
          : AbortSignal.any([requestOptions.abortSignal, controller.signal]);
      init.signal = signal;

      try {
        let response: Response;
        let text: string;

        try {
          response = await fetchImpl(url, init);
          text = await readBoundedText(response, maxBytes, signal, "Twelve Data");
        } catch (error) {
          throw new Error(scrub(error instanceof Error ? error.message : String(error)));
        }

        return interpretResponse(response, text, scrub);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function interpretResponse(
  response: Response,
  rawText: string,
  scrub: (text: string) => string,
): unknown {
  const text = scrub(rawText);
  let parsed: unknown;
  let isJson = true;

  try {
    parsed = text.trim().length === 0 ? undefined : (JSON.parse(text) as unknown);
  } catch {
    isJson = false;
  }

  if (isRecord(parsed) && parsed.status === "error") {
    const code = typeof parsed.code === "number" ? parsed.code : response.status;
    const message = typeof parsed.message === "string" ? parsed.message : "Unknown error.";
    throw errorFor(code, message, response);
  }

  if (!response.ok) {
    const detail = text.trim().length > 0 ? `: ${text.slice(0, 300)}` : "";
    throw errorFor(
      response.status,
      `HTTP ${response.status} ${response.statusText}${detail}`,
      response,
    );
  }

  if (!isJson) {
    throw new Error(`Twelve Data returned a non-JSON response: ${text.slice(0, 200)}`);
  }

  return parsed;
}

function errorFor(code: number, message: string, response: Response): TwelveDataError {
  const retryAfter = Number(response.headers.get("retry-after"));
  const retryAfterSeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined;
  const guidance = guidanceFor(code, retryAfterSeconds);

  return new TwelveDataError(`Twelve Data error ${code}: ${message}${guidance}`, {
    code,
    retryAfterSeconds,
  });
}

function guidanceFor(code: number, retryAfterSeconds: number | undefined): string {
  if (code === 429) {
    return ` Twelve Data counts API credits per minute: wait about ${retryAfterSeconds ?? 60} seconds before retrying, or make fewer and smaller requests.`;
  }

  if (code === 401) return " Check the configured API key.";

  if (code === 403) return " The API key's plan may not include this data.";

  return "";
}

function parseBaseUrl(raw: string): string {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    throw new TypeError("twelveData baseUrl must be a valid http(s) URL.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TypeError("twelveData baseUrl must be a valid http(s) URL.");
  }

  if (url.search !== "" || url.hash !== "") {
    throw new TypeError("twelveData baseUrl must not include a query string or fragment.");
  }

  return url.toString().replace(/\/+$/, "");
}

function buildUrl(base: string, path: string, params: TwelveDataParams): string {
  if (!path.startsWith("/") || /[?#]/.test(path) || path.split("/").includes("..")) {
    throw new TypeError(`Invalid Twelve Data path "${path}".`);
  }

  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;

    if (key.toLowerCase() === "apikey") {
      throw new TypeError("The apikey parameter is set by the client and cannot be passed.");
    }

    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new TypeError(`Twelve Data parameter "${key}" must be a finite number.`);
    }

    query.set(key, String(value));
  }

  const queryString = query.toString();

  return `${base}${path}${queryString === "" ? "" : `?${queryString}`}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
