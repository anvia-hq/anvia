import type { ToolkitOptions } from "@anvia/core/tool";

export type EmailSendRequest = {
  from: string;
  to: readonly string[];
  cc?: readonly string[] | undefined;
  bcc?: readonly string[] | undefined;
  replyTo?: string | undefined;
  subject: string;
  /** Plain-text body. At least one of `text` or `html` is set. */
  text?: string | undefined;
  html?: string | undefined;
  abortSignal?: AbortSignal | undefined;
};

export type EmailSendResult = {
  /** Provider message id, when the provider returns one. */
  id?: string | undefined;
};

export interface EmailProvider {
  readonly name: string;
  send(request: EmailSendRequest): Promise<EmailSendResult>;
}

export type EmailToolName = "send_email";

export type EmailOptions = ToolkitOptions<EmailToolName> & {
  provider: EmailProvider;
  /** Sender address. Fixed by configuration; the model cannot choose it. */
  from: string;
  /** Exact recipient addresses the model may email (case-insensitive). */
  allowedRecipients?: readonly string[] | undefined;
  /**
   * Recipient domains the model may email. `example.com` matches that domain only;
   * `*.example.com` matches its subdomains. A recipient is allowed when it matches either
   * `allowedRecipients` or `allowedDomains`. When neither is set, any recipient is allowed.
   */
  allowedDomains?: readonly string[] | undefined;
  /** Maximum total recipients (to + cc + bcc) per message. Default 10. */
  maxRecipients?: number | undefined;
  /** Maximum subject length in characters. Default 200. */
  maxSubjectChars?: number | undefined;
  /** Maximum body size in UTF-8 bytes (text and html each). Default 100_000. */
  maxBodyBytes?: number | undefined;
};
