import { readBoundedText } from "../../internal/provider-fetch";

type FetchLike = typeof globalThis.fetch;

export const YOUTUBE_DEFAULT_BASE_URL = "https://www.googleapis.com";

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_BYTES = 4_000_000;
const REDACTED = "[redacted]";

export type YoutubeResource = "search" | "videos" | "channels" | "playlistItems";

export type YoutubeParamValue = string | number | undefined;

export type YoutubeRequestOptions = {
  abortSignal?: AbortSignal | undefined;
};

export type YoutubeClient = {
  /**
   * Calls one YouTube Data API v3 resource (`search`, `videos`, `channels`, or `playlistItems`) and
   * returns the parsed JSON object. The API key is added as the `key` query parameter, cannot be
   * passed by callers, and is scrubbed from every error. Google error payloads
   * (`{ error: { code, message, errors: [{ reason }] } }`) become thrown errors carrying the
   * message and the first reason.
   */
  request(
    resource: YoutubeResource,
    params: Record<string, YoutubeParamValue>,
    options?: YoutubeRequestOptions,
  ): Promise<Record<string, unknown>>;
};

export type YoutubeClientOptions = {
  apiKey: string;
  /** Override the API origin, e.g. to point tests at a mock. Default `https://www.googleapis.com`. */
  baseUrl?: string | undefined;
  /** Custom fetch implementation (useful for testing). */
  fetch?: FetchLike | undefined;
  /** Per-request timeout in milliseconds. Default 20_000. */
  timeoutMs?: number | undefined;
  /** Maximum response bytes read from the network per request. Default 4_000_000. */
  maxBytes?: number | undefined;
};

export function createYoutubeClient(options: YoutubeClientOptions): YoutubeClient {
  const apiKey = options.apiKey.trim();

  if (apiKey.length === 0) throw new TypeError("youtube apiKey must not be empty.");

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("youtube timeoutMs must be a positive finite number.");
  }

  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError("youtube maxBytes must be a positive safe integer.");
  }

  const base = parseBaseUrl(options.baseUrl ?? YOUTUBE_DEFAULT_BASE_URL);
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const encodedKey = encodeURIComponent(apiKey);
  const scrub = (text: string): string => {
    const withoutRaw = text.split(apiKey).join(REDACTED);

    return encodedKey === apiKey ? withoutRaw : withoutRaw.split(encodedKey).join(REDACTED);
  };

  return {
    async request(resource, params, requestOptions = {}) {
      const url = new URL(`${base}/youtube/v3/${resource}`);

      for (const [name, value] of Object.entries(params)) {
        if (value === undefined) continue;

        if (name.toLowerCase() === "key") {
          throw new TypeError("The key parameter is set by the client and cannot be passed.");
        }

        if (typeof value === "number" && !Number.isFinite(value)) {
          throw new TypeError(`YouTube parameter "${name}" must be a finite number.`);
        }

        url.searchParams.set(name, String(value));
      }

      url.searchParams.set("key", apiKey);

      const controller = new AbortController();
      const timer = setTimeout(
        () =>
          controller.abort(new Error(`YouTube Data API request timed out after ${timeoutMs}ms.`)),
        timeoutMs,
      );
      timer.unref();
      const signal =
        requestOptions.abortSignal === undefined
          ? controller.signal
          : AbortSignal.any([requestOptions.abortSignal, controller.signal]);

      try {
        const response = await fetchImpl(url.toString(), {
          method: "GET",
          headers: { accept: "application/json" },
          redirect: "error",
          signal,
        });

        const text = await readBoundedText(response, maxBytes, signal, "YouTube Data API");

        return interpretResponse(response, text, scrub);
      } catch (error) {
        throw new Error(scrub(error instanceof Error ? error.message : String(error)));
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
): Record<string, unknown> {
  const text = scrub(rawText);
  let parsed: unknown;

  try {
    parsed = text.trim().length === 0 ? undefined : (JSON.parse(text) as unknown);
  } catch {
    if (!response.ok) throw httpError(response, text);

    throw new Error(`YouTube Data API returned a non-JSON response: ${text.slice(0, 200)}`);
  }

  const googleError = isRecord(parsed) ? parsed.error : undefined;

  if (isRecord(googleError)) throw apiError(googleError, response.status);

  if (!response.ok) throw httpError(response, text);

  if (!isRecord(parsed)) {
    throw new Error(`YouTube Data API returned an unexpected response body: ${text.slice(0, 200)}`);
  }

  return parsed;
}

function apiError(error: Record<string, unknown>, status: number): Error {
  const code = typeof error.code === "number" ? error.code : status;
  const message =
    typeof error.message === "string" ? error.message.trim() : "the API returned an error";
  const reason = firstReason(error.errors);
  const reasonText = reason === undefined ? "" : ` (${reason})`;

  return new Error(`YouTube Data API error ${code}: ${message}${reasonText}${guidanceFor(code)}`);
}

function firstReason(errors: unknown): string | undefined {
  if (!Array.isArray(errors)) return undefined;

  const first = errors[0];

  if (!isRecord(first)) return undefined;

  return typeof first.reason === "string" ? first.reason : undefined;
}

function httpError(response: Response, text: string): Error {
  const detail = text.trim().length > 0 ? `: ${text.slice(0, 300)}` : "";

  return new Error(
    `YouTube Data API request failed (${response.status} ${response.statusText})${detail}${guidanceFor(response.status)}`,
  );
}

function guidanceFor(code: number): string {
  if (code === 401) return " Check the configured YouTube Data API key.";

  if (code === 403) {
    return " The API key may be restricted, the YouTube Data API v3 may not be enabled for it, or the daily quota may be exhausted.";
  }

  if (code === 429) return " The YouTube Data API quota is exhausted; make fewer calls.";

  return "";
}

function parseBaseUrl(raw: string): string {
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    throw new TypeError("youtube baseUrl must be a valid http(s) URL.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TypeError("youtube baseUrl must be a valid http(s) URL.");
  }

  if (url.search !== "" || url.hash !== "") {
    throw new TypeError("youtube baseUrl must not include a query string or fragment.");
  }

  return url.toString().replace(/\/+$/, "");
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
