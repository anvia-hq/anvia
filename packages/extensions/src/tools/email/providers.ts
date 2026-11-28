import { z } from "zod";
import { providerFetchJson } from "../../internal/provider-fetch";
import { parseHttpUrl } from "../../internal/url-safety";
import type { EmailProvider } from "./types";

type FetchLike = typeof globalThis.fetch;

export type ResendProviderOptions = {
  apiKey: string;
  baseUrl?: string | undefined;
  timeoutMs?: number | undefined;
  fetch?: FetchLike | undefined;
};

const resendResponseSchema = z.object({ id: z.string().nullish() });

export function resend(options: ResendProviderOptions): EmailProvider {
  const apiKey = options.apiKey.trim();

  if (apiKey.length === 0) throw new TypeError("Resend apiKey must not be empty.");

  const baseUrl = parseHttpUrl(options.baseUrl ?? "https://api.resend.com")
    .toString()
    .replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? 15_000;

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("Resend timeoutMs must be a positive finite number.");
  }

  const fetchImpl = options.fetch ?? globalThis.fetch;

  return {
    name: "resend",
    async send(request) {
      const body: Record<string, unknown> = {
        from: request.from,
        to: [...request.to],
        subject: request.subject,
      };

      if (request.cc !== undefined && request.cc.length > 0) body.cc = [...request.cc];

      if (request.bcc !== undefined && request.bcc.length > 0) body.bcc = [...request.bcc];

      if (request.replyTo !== undefined) body.reply_to = request.replyTo;

      if (request.text !== undefined) body.text = request.text;

      if (request.html !== undefined) body.html = request.html;

      const json = await providerFetchJson({
        fetch: fetchImpl,
        url: `${baseUrl}/emails`,
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body,
        label: "Resend",
        timeoutMs,
        maxBytes: 100_000,
        abortSignal: request.abortSignal,
        secrets: [apiKey],
      });
      const parsed = resendResponseSchema.parse(json ?? {});

      return parsed.id ? { id: parsed.id } : {};
    },
  };
}
