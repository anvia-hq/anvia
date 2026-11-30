export type ProviderFetchOptions = {
  fetch: typeof globalThis.fetch;
  url: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers: Record<string, string>;
  body?: unknown;
  /** Human-readable provider label used in error messages (e.g. "Resend"). */
  label: string;
  timeoutMs: number;
  maxBytes: number;
  abortSignal?: AbortSignal | undefined;
  /** Secret values scrubbed from any error text. */
  secrets?: readonly string[] | undefined;
};

/**
 * Calls a JSON provider API with a timeout, a bounded response body, no redirects, and
 * secret-scrubbed errors. Returns the parsed JSON body (or `undefined` for an empty body).
 */
export async function providerFetchJson(options: ProviderFetchOptions): Promise<unknown> {
  const text = await providerFetchText(options);

  if (text.trim().length === 0) return undefined;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(
      scrubSecrets(
        `${options.label} returned invalid JSON: ${text.slice(0, 200)}`,
        options.secrets,
      ),
    );
  }
}

/**
 * Same transport guarantees as {@link providerFetchJson} (timeout, bounded body, no redirects,
 * secret-scrubbed errors) but returns the raw response text, for non-JSON bodies such as
 * Server-Sent Events.
 */
export async function providerFetchText(options: ProviderFetchOptions): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(
    () =>
      controller.abort(
        new Error(`${options.label} request timed out after ${options.timeoutMs}ms.`),
      ),
    options.timeoutMs,
  );
  timer.unref();
  const signal =
    options.abortSignal === undefined
      ? controller.signal
      : AbortSignal.any([options.abortSignal, controller.signal]);

  try {
    const init: RequestInit = {
      method: options.method,
      headers: options.headers,
      redirect: "error",
      signal,
    };

    if (options.body !== undefined) init.body = JSON.stringify(options.body);

    const response = await options.fetch(options.url, init);
    const text = await readBoundedText(response, options.maxBytes, signal, options.label);

    if (!response.ok) {
      throw new Error(
        scrubSecrets(
          `${options.label} request failed (${response.status} ${response.statusText})${text ? `: ${text.slice(0, 300)}` : ""}`,
          options.secrets,
        ),
      );
    }

    return text;
  } finally {
    clearTimeout(timer);
  }
}

function scrubSecrets(text: string, secrets: readonly string[] | undefined): string {
  let result = text;
  for (const secret of secrets ?? []) {
    if (secret.length > 0) result = result.split(secret).join("[redacted]");
  }
  return result;
}

/** Reads a response body as text, failing once it grows past `maxBytes` or `signal` aborts. */
export async function readBoundedText(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
  label: string,
): Promise<string> {
  if (response.body === null) return "";

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const onAbort = (): void => {
    void reader.cancel(signal.reason).catch(() => undefined);
  };
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    while (true) {
      if (signal.aborted) {
        const reason = signal.reason;
        throw reason instanceof Error ? reason : new Error(`${label} response read aborted.`);
      }

      const { done, value } = await reader.read();

      if (done) break;

      if (value === undefined) continue;

      if (total + value.byteLength > maxBytes) {
        await reader.cancel();
        throw new Error(`${label} response exceeded ${maxBytes} bytes.`);
      }

      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(combined);
}
