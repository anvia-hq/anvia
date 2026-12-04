import { responseErrorMessage } from "../../app-errors";

export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "RequestError";
  }
}

export async function requestJson<T>(
  url: string,
  label: string,
  signal?: AbortSignal,
  cache: RequestCache = "default",
  init: RequestInit = {},
): Promise<T> {
  const request: RequestInit = {
    ...init,
    cache,
  };

  if (signal !== undefined) request.signal = signal;

  const response = await fetch(url, request);

  if (!response.ok) {
    throw new RequestError(await responseErrorMessage(response, label), response.status);
  }

  return (await response.json()) as T;
}
