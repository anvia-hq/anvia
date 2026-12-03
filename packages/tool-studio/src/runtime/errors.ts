import type { ClientStreamError } from "@anvia/client";
import type { JsonObject, JsonValue } from "@anvia/core/completion";
import { serializeUnknown } from "./json";

function isJsonObject(value: JsonValue): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function serializeError(error: unknown): JsonValue {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
    };
  }

  return serializeUnknown(error);
}

/**
 * Maps an unhandled run error into a client stream error for Studio's local UI.
 */
export function toClientStreamError(error: unknown): ClientStreamError {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
    };
  }

  if (typeof error === "string") {
    return { message: error };
  }

  const serialized = serializeUnknown(error);

  if (isJsonObject(serialized) && typeof serialized.message === "string") {
    const clientError: ClientStreamError = {
      message: serialized.message,
    };

    if (typeof serialized.name === "string") {
      clientError.name = serialized.name;
    }

    return clientError;
  }

  return {
    message: typeof serialized === "string" ? serialized : JSON.stringify(serialized),
  };
}
