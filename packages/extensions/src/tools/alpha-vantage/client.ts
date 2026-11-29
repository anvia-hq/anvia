import { providerFetchJson } from "../../internal/provider-fetch";
import { parseHttpUrl } from "../../internal/url-safety";
import { boundJson } from "./bound";

export const ALPHA_VANTAGE_DEFAULT_BASE_URL = "https://www.alphavantage.co";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BYTES = 10_000_000;
const DEFAULT_MAX_CHARS = 24_000;

/**
 * Query parameters. `undefined` values are omitted; an array repeats the key
 * (`RANGE=2023-07-01&RANGE=2023-08-31`, which the analytics endpoints need).
 */
export type AlphaVantageParams = Record<
  string,
  string | number | boolean | readonly string[] | undefined
>;

export type AlphaVantageRequestOptions = {
  abortSignal?: AbortSignal | undefined;
  /**
   * Reshapes the parsed body (for example, keeps the newest N points of a time series) before the
   * client's final `maxChars` bound is applied.
   */
  transform?: ((body: unknown) => unknown) | undefined;
};

/**
 * Thin authenticated client for the Alpha Vantage `query` endpoint. Every tool group builds its
 * request as `{ function: "TIME_SERIES_DAILY", symbol: "IBM", ... }`; the client adds the API key,
 * enforces timeouts and size caps, and turns Alpha Vantage's 200-OK error notices into errors.
 */
export type AlphaVantageClient = {
  /**
   * Calls `GET {baseUrl}/query` and returns the parsed body: JSON for most functions, and
   * `{ columns, rows }` for the CSV-only functions (listing status and the calendars).
   * `undefined` parameters are omitted. Throws on HTTP errors, rate-limit notices, premium notices,
   * and `Error Message` bodies; the API key is scrubbed from every error. The result is bounded
   * to `maxChars` of JSON: the largest lists are halved and `truncated: true` is set.
   */
  request(params: AlphaVantageParams, options?: AlphaVantageRequestOptions): Promise<unknown>;
};

export type AlphaVantageClientOptions = {
  apiKey: string;
  /** Override the API origin (default `https://www.alphavantage.co`). Useful for tests and proxies. */
  baseUrl?: string | undefined;
  /** Per-request timeout in milliseconds. Default 30_000. */
  timeoutMs?: number | undefined;
  /** Maximum response bytes read from the network. Default 10_000_000. */
  maxBytes?: number | undefined;
  /** Maximum characters of JSON returned from a request. Default 24_000. */
  maxChars?: number | undefined;
  /** Custom fetch implementation (useful for testing). */
  fetch?: typeof globalThis.fetch | undefined;
};

export type AlphaVantageCsvTable = {
  columns: string[];
  rows: Record<string, string>[];
};

export function createAlphaVantageClient(options: AlphaVantageClientOptions): AlphaVantageClient {
  const apiKey = options.apiKey?.trim();

  if (typeof apiKey !== "string" || apiKey.length === 0) {
    throw new TypeError("alphaVantage apiKey must not be empty.");
  }

  const base = parseHttpUrl(options.baseUrl ?? ALPHA_VANTAGE_DEFAULT_BASE_URL);
  const endpoint = `${base.toString().replace(/\/+$/, "")}/query`;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("alphaVantage timeoutMs must be a positive finite number.");
  }

  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError("alphaVantage maxBytes must be a positive safe integer.");
  }

  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;

  if (!Number.isSafeInteger(maxChars) || maxChars < 1_000) {
    throw new RangeError("alphaVantage maxChars must be a safe integer >= 1000.");
  }

  const secrets = [apiKey, encodeURIComponent(apiKey)];
  const scrub = (text: string): string => {
    let result = text;
    for (const secret of secrets) result = result.split(secret).join("[redacted]");
    return result;
  };
  const fetchImpl = options.fetch ?? globalThis.fetch;

  return {
    async request(params, requestOptions) {
      const url = new URL(endpoint);

      for (const [key, value] of Object.entries(params)) {
        if (value === undefined || key === "apikey") continue;

        if (typeof value === "object") {
          for (const item of value) url.searchParams.append(key, item);
        } else {
          url.searchParams.set(key, String(value));
        }
      }

      url.searchParams.set("apikey", apiKey);

      let text: string;
      try {
        text = (await providerFetchJson({
          fetch: fetchImpl,
          url: url.toString(),
          method: "GET",
          headers: { accept: "application/json, text/csv" },
          label: "Alpha Vantage",
          timeoutMs,
          maxBytes,
          abortSignal: requestOptions?.abortSignal,
          secrets,
          responseType: "text",
        })) as string;
      } catch (error) {
        throw new Error(scrub(error instanceof Error ? error.message : String(error)));
      }

      const body = parseAlphaVantageBody(scrub(text));
      return boundJson(requestOptions?.transform ? requestOptions.transform(body) : body, maxChars);
    },
  };
}

const CSV_HEADER = /^[A-Za-z_][A-Za-z0-9_]*(,[A-Za-z_][A-Za-z0-9_]*)+$/;

const NOTICE_KEYS = ["Error Message", "Note", "Information"] as const;

function parseAlphaVantageBody(text: string): unknown {
  const trimmed = text.trim();

  if (trimmed.length === 0) {
    throw new Error("Alpha Vantage returned an empty response.");
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let json: unknown;
    try {
      json = JSON.parse(trimmed);
    } catch {
      throw new Error(`Alpha Vantage returned invalid JSON: ${trimmed.slice(0, 200)}`);
    }

    assertNoNotice(json);
    return json;
  }

  const [header = ""] = trimmed.split(/\r?\n/, 1);

  if (!CSV_HEADER.test(header)) {
    throw new Error(`Alpha Vantage returned an unexpected response: ${trimmed.slice(0, 200)}`);
  }

  return parseCsv(trimmed);
}

/** Alpha Vantage reports failures, rate limits, and premium-only access as HTTP 200 JSON. */
function assertNoNotice(json: unknown): void {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return;

  const body = json as Record<string, unknown>;

  for (const key of NOTICE_KEYS) {
    const message = body[key];

    if (typeof message === "string" && message.trim().length > 0) {
      const kind = key === "Error Message" ? "error" : "notice";
      throw new Error(`Alpha Vantage ${kind}: ${message.trim().slice(0, 500)}`);
    }
  }
}

export function parseCsv(text: string): AlphaVantageCsvTable {
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;

      record.push(field);
      field = "";
      records.push(record);
      record = [];
    } else {
      field += char;
    }
  }

  if (field.length > 0 || record.length > 0) {
    record.push(field);
    records.push(record);
  }

  const [header, ...body] = records.filter((row) => row.length > 1 || row[0] !== "");
  const columns = header ?? [];
  const rows = body.map((row) => {
    const out: Record<string, string> = {};
    columns.forEach((column, index) => {
      out[column] = row[index] ?? "";
    });
    return out;
  });

  return { columns, rows };
}
