import { createTool, createToolkit, type Toolkit } from "@anvia/core/tool";
import { z } from "zod";
import { markNonRepeatable } from "../../internal/non-repeatable";
import type { EmailOptions, EmailToolName } from "./types";

export { resend, type ResendProviderOptions } from "./providers";
export type {
  EmailOptions,
  EmailProvider,
  EmailSendRequest,
  EmailSendResult,
  EmailToolName,
} from "./types";

const DEFAULT_INSTRUCTIONS =
  "Use the email tool to send a plain-text or HTML message on the user's behalf. Only send when the user asked for it, keep recipients minimal, and never include secrets in the message.";

const ADDRESS_PATTERN = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]+$/;
const MAX_ADDRESS_LENGTH = 254;

export function email(options: EmailOptions): Toolkit {
  const maxRecipients = options.maxRecipients ?? 10;
  const maxSubjectChars = options.maxSubjectChars ?? 200;
  const maxBodyBytes = options.maxBodyBytes ?? 100_000;

  for (const [name, value] of [
    ["maxRecipients", maxRecipients],
    ["maxSubjectChars", maxSubjectChars],
    ["maxBodyBytes", maxBodyBytes],
  ] as const) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`email ${name} must be a positive safe integer.`);
    }
  }

  const from = options.from.trim();

  if (!isValidAddress(from)) throw new TypeError("email from must be a valid email address.");

  if (options.allowedRecipients?.length === 0 && options.allowedDomains?.length === 0) {
    throw new TypeError("email allowedRecipients and allowedDomains must not both be empty.");
  }

  const allowedRecipients =
    options.allowedRecipients === undefined
      ? undefined
      : new Set(options.allowedRecipients.map((address) => address.trim().toLowerCase()));
  const allowedDomains = options.allowedDomains?.map((domain) => domain.trim().toLowerCase());
  const hasPolicy = allowedRecipients !== undefined || allowedDomains !== undefined;

  const isRecipientAllowed = (address: string): boolean => {
    if (!hasPolicy) return true;

    const lower = address.toLowerCase();

    if (allowedRecipients?.has(lower)) return true;

    const domain = lower.slice(lower.lastIndexOf("@") + 1);

    return (allowedDomains ?? []).some((pattern) =>
      pattern.startsWith("*.") ? domain.endsWith(pattern.slice(1)) : domain === pattern,
    );
  };

  const addressList = z.array(z.string().min(1)).min(1);

  const sendTool = createTool({
    name: "send_email",
    description: `Send an email via ${options.provider.name}. Requires approval by default.`,
    requiresApproval: true,
    inputSchema: z.object({
      to: addressList.describe("Recipient email addresses."),
      cc: z.array(z.string().min(1)).optional().describe("CC email addresses."),
      bcc: z.array(z.string().min(1)).optional().describe("BCC email addresses."),
      replyTo: z.string().min(1).optional().describe("Reply-To email address."),
      subject: z.string().min(1).describe("Email subject (single line)."),
      text: z.string().optional().describe("Plain-text body."),
      html: z.string().optional().describe("HTML body."),
    }),
    handler: async (args, context) => {
      if (args.text === undefined && args.html === undefined) {
        throw new Error("send_email requires a text or html body.");
      }

      if (args.subject.length > maxSubjectChars || /[\r\n]/.test(args.subject)) {
        throw new Error(`Subject must be a single line of at most ${maxSubjectChars} characters.`);
      }

      for (const [label, body] of [
        ["text", args.text],
        ["html", args.html],
      ] as const) {
        if (body !== undefined && Buffer.byteLength(body, "utf8") > maxBodyBytes) {
          throw new Error(`Email ${label} body exceeds ${maxBodyBytes} bytes.`);
        }
      }

      const to = normalizeAddresses(args.to);
      const cc = normalizeAddresses(args.cc ?? []);
      const bcc = normalizeAddresses(args.bcc ?? []);
      const replyTo = args.replyTo === undefined ? undefined : args.replyTo.trim();

      if (replyTo !== undefined && !isValidAddress(replyTo)) {
        throw new Error("replyTo is not a valid email address.");
      }

      const all = [...to, ...cc, ...bcc];

      if (all.length > maxRecipients) {
        throw new Error(`Too many recipients (${all.length}); the limit is ${maxRecipients}.`);
      }

      const rejected = all.filter((address) => !isRecipientAllowed(address));

      if (rejected.length > 0) {
        throw new Error(`Recipient(s) not permitted by the email policy: ${rejected.join(", ")}.`);
      }

      const result = await options.provider.send({
        from,
        to,
        cc,
        bcc,
        replyTo,
        subject: args.subject,
        text: args.text,
        html: args.html,
        abortSignal: context.abortSignal,
      });

      const payload: Record<string, unknown> = {
        provider: options.provider.name,
        status: "sent",
        recipients: all.length,
        to,
        subject: args.subject,
      };

      if (result.id !== undefined) payload.id = result.id;

      return payload;
    },
  });

  const toolkit = createToolkit<EmailToolName>(
    { name: "email", tools: [sendTool], instructions: DEFAULT_INSTRUCTIONS },
    options,
  );
  return markNonRepeatable(toolkit, ["send_email"], options.prefix);
}

function isValidAddress(address: string): boolean {
  return address.length <= MAX_ADDRESS_LENGTH && ADDRESS_PATTERN.test(address);
}

function normalizeAddresses(addresses: readonly string[]): string[] {
  return addresses.map((raw) => {
    const address = raw.trim();

    if (!isValidAddress(address)) throw new Error(`Invalid email address: "${raw.slice(0, 80)}".`);

    return address;
  });
}
