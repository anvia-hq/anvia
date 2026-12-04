import { EventStreamHttpError } from "@anvia/client/transport";
import { errorMessage } from "./modules/shared/format";

export async function responseErrorMessage(response: Response, label: string): Promise<string> {
  let detail = "";
  try {
    const body = (await response.json()) as unknown;

    if (
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof body.error === "object" &&
      body.error !== null &&
      "message" in body.error &&
      typeof body.error.message === "string"
    ) {
      detail = `: ${body.error.message}`;
    }
  } catch {}
  return `${label} with HTTP ${response.status}${detail}`;
}

export function agentRunErrorMessage(error: unknown): string {
  if (error instanceof EventStreamHttpError) {
    return error.response.status === 401
      ? "Authentication required"
      : `Run failed with HTTP ${error.response.status}`;
  }

  return errorMessage(error);
}

export type RunErrorDisplay = { title: string; message: string };

/** Splits a stored run error, which may be a serialized `{ name, message }`, into a heading and body. */
export function describeRunError(text: string): RunErrorDisplay {
  const trimmed = text.trim();

  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;

      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "message" in parsed &&
        typeof parsed.message === "string"
      ) {
        const name = "name" in parsed && typeof parsed.name === "string" ? parsed.name : "";
        return { title: runErrorTitle(name), message: parsed.message };
      }
    } catch {}
  }

  return { title: "Run failed", message: trimmed };
}

function runErrorTitle(name: string): string {
  const words = name
    .replace(/Error$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();

  if (words.length === 0) return "Run failed";

  return `${words.charAt(0).toUpperCase()}${words.slice(1)} error`;
}

export function eventStreamResponseErrorMessage(
  error: EventStreamHttpError,
  label: string,
): string {
  let detail = "";
  try {
    const body = JSON.parse(error.body) as unknown;

    if (
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof body.error === "object" &&
      body.error !== null &&
      "message" in body.error &&
      typeof body.error.message === "string"
    ) {
      detail = `: ${body.error.message}`;
    }
  } catch {}
  return `${label} with HTTP ${error.response.status}${detail}`;
}

export function serializedStreamErrorText(error: unknown): string {
  if (typeof error === "string") {
    return error;
  }

  if (error instanceof Error) {
    return error.message;
  }

  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}
