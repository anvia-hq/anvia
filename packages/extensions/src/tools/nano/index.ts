import { createTool, createToolkit, type Toolkit, type ToolkitOptions } from "@anvia/core/tool";
import { z } from "zod";
import { providerFetchJson } from "../../internal/provider-fetch";
import { isValidNanoAddress, nanoAddressToPublicKey, parseRaw, rawToXno, xnoToRaw } from "./units";

export {
  isValidNanoAddress,
  MAX_RAW,
  nanoAddressToPublicKey,
  publicKeyToNanoAddress,
  RAW_PER_XNO,
  rawToXno,
  xnoToRaw,
} from "./units";

export type NanoToolName =
  | "nano_account_balance"
  | "nano_receivable"
  | "nano_block_info"
  | "nano_convert";

export type NanoOptions = ToolkitOptions<NanoToolName> & {
  /**
   * Nano node RPC endpoint (e.g. `"http://127.0.0.1:7076"` or a hosted RPC URL). Required: the
   * toolkit has no default node, so the operator chooses whose view of the ledger it reads.
   */
  nodeUrl: string;
  /** Extra request headers, such as a hosted RPC key. Their values are scrubbed from errors. */
  headers?: Record<string, string> | undefined;
  /** Custom fetch implementation. Default `globalThis.fetch`. */
  fetch?: typeof globalThis.fetch | undefined;
  /** Per-request timeout in milliseconds. Default `15_000`. */
  requestTimeoutMs?: number | undefined;
  /** Largest RPC response body read, in bytes. Default `1_000_000`. */
  maxResponseBytes?: number | undefined;
  /** Upper bound on the `count` a model may ask `nano_receivable` for. Default `100`. */
  maxCount?: number | undefined;
};

const DEFAULT_INSTRUCTIONS =
  "Nano tools read the Nano (XNO) ledger through the configured node; they cannot sign or send. Use nano_account_balance for an account's confirmed balance, nano_receivable for incoming payments not yet received, and nano_block_info to check one payment by its block hash (confirmed, sender, recipient, amount). Amounts are integers in raw (1 XNO = 10^30 raw); use nano_convert instead of doing that arithmetic yourself.";

const accountSchema = z
  .string()
  .min(1)
  .describe("Nano account address (nano_... or legacy xrb_...).");

export function nano(options: NanoOptions): Toolkit {
  const nodeUrl = normalizeNodeUrl(options.nodeUrl);
  const requestTimeoutMs = options.requestTimeoutMs ?? 15_000;
  const maxResponseBytes = options.maxResponseBytes ?? 1_000_000;
  const maxCount = options.maxCount ?? 100;

  for (const [name, value] of [
    ["requestTimeoutMs", requestTimeoutMs],
    ["maxResponseBytes", maxResponseBytes],
    ["maxCount", maxCount],
  ] as const) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`nano ${name} must be a positive safe integer.`);
    }
  }

  const extraHeaders = { ...options.headers };
  const secrets = Object.values(extraHeaders).filter((value) => value.length > 0);
  const fetchImpl = options.fetch ?? globalThis.fetch;

  const rpc = async (
    body: Record<string, unknown>,
    abortSignal: AbortSignal | undefined,
  ): Promise<Record<string, unknown>> => {
    const result = await providerFetchJson({
      fetch: fetchImpl,
      url: nodeUrl,
      method: "POST",
      headers: { ...extraHeaders, "content-type": "application/json" },
      body,
      label: "Nano node",
      timeoutMs: requestTimeoutMs,
      maxBytes: maxResponseBytes,
      abortSignal,
      secrets,
    });

    if (result === null || typeof result !== "object" || Array.isArray(result)) {
      throw new Error(`Nano node returned an unexpected ${body.action} response.`);
    }

    const record = result as Record<string, unknown>;

    if (typeof record.error === "string") {
      throw new Error(`Nano node ${body.action} failed: ${record.error}`);
    }

    return record;
  };

  const accountBalanceTool = createTool({
    name: "nano_account_balance",
    description:
      "Get a Nano account's confirmed balance and its receivable total (sent to it, not yet received), in raw and XNO.",
    inputSchema: z.object({ account: accountSchema }),
    async handler(args, context) {
      const account = checkedAccount(args.account);
      const result = await rpc(
        { action: "account_balance", account, include_only_confirmed: "true" },
        context.abortSignal,
      );
      const balance = rawField(result, "balance", "account_balance");
      const receivable = rawField(
        result,
        typeof result.receivable === "string" ? "receivable" : "pending",
        "account_balance",
      );

      return {
        account,
        balance_raw: balance,
        balance_xno: rawToXno(balance),
        receivable_raw: receivable,
        receivable_xno: rawToXno(receivable),
      };
    },
  });

  const receivableTool = createTool({
    name: "nano_receivable",
    description:
      "List incoming payments to a Nano account that it has not received yet: block hash, amount, and sender.",
    inputSchema: z.object({
      account: accountSchema,
      count: z.number().int().min(1).optional().describe("Most blocks to return. Default 10."),
      threshold_raw: z
        .string()
        .optional()
        .describe("Only list payments of at least this many raw (decimal integer string)."),
    }),
    async handler(args, context) {
      const account = checkedAccount(args.account);
      const count = args.count ?? 10;

      if (count > maxCount) {
        throw new RangeError(`nano_receivable count must be at most ${maxCount}.`);
      }

      const body: Record<string, unknown> = {
        action: "receivable",
        account,
        count: String(count),
        source: "true",
      };

      if (args.threshold_raw !== undefined) {
        body.threshold = parseRaw(args.threshold_raw).toString();
      }

      const result = await rpc(body, context.abortSignal);
      const entries = receivableEntries(result.blocks);

      return {
        account,
        blocks: entries.slice(0, count).map(([hash, value]) => {
          const detail =
            typeof value === "object" && value !== null
              ? (value as Record<string, unknown>)
              : { amount: value };
          const amount = rawField(detail, "amount", "receivable");

          return {
            hash: checkedHash(hash),
            amount_raw: amount,
            amount_xno: rawToXno(amount),
            source: typeof detail.source === "string" ? detail.source : null,
          };
        }),
      };
    },
  });

  const blockInfoTool = createTool({
    name: "nano_block_info",
    description:
      "Look up one Nano block by hash: whether it is confirmed, its account, subtype (send, receive, ...), amount, and for a send the recipient. Use it to check a payment someone says they made.",
    inputSchema: z.object({
      hash: z.string().min(1).describe("Block hash: 64 hexadecimal characters."),
    }),
    async handler(args, context) {
      const hash = checkedHash(args.hash);
      const result = await rpc(
        { action: "block_info", json_block: "true", hash },
        context.abortSignal,
      );
      const amount = rawField(result, "amount", "block_info");
      const contents =
        typeof result.contents === "object" && result.contents !== null
          ? (result.contents as Record<string, unknown>)
          : {};
      const subtype = typeof result.subtype === "string" ? result.subtype : null;
      const recipient =
        subtype === "send" &&
        typeof contents.link_as_account === "string" &&
        isValidNanoAddress(contents.link_as_account)
          ? contents.link_as_account
          : null;

      return {
        hash,
        confirmed: result.confirmed === "true" || result.confirmed === true,
        account: typeof result.block_account === "string" ? result.block_account : null,
        subtype,
        amount_raw: amount,
        amount_xno: rawToXno(amount),
        recipient,
        height: typeof result.height === "string" ? result.height : null,
        local_timestamp: typeof result.local_timestamp === "string" ? result.local_timestamp : null,
      };
    },
  });

  const convertTool = createTool({
    name: "nano_convert",
    description:
      "Convert an amount between XNO and raw exactly (1 XNO = 10^30 raw), without floating point.",
    inputSchema: z.object({
      amount: z.string().min(1).describe("Decimal amount as a string."),
      from: z.enum(["xno", "raw"]).describe("Unit of `amount`."),
    }),
    handler(args) {
      if (args.from === "raw") {
        const raw = parseRaw(args.amount).toString();
        return { raw, xno: rawToXno(raw) };
      }

      const raw = xnoToRaw(args.amount);
      return { raw, xno: rawToXno(raw) };
    },
  });

  const toolkitOptions: ToolkitOptions<NanoToolName> = {
    instructions: options.instructions ?? DEFAULT_INSTRUCTIONS,
  };

  if (options.include !== undefined) toolkitOptions.include = options.include;

  if (options.exclude !== undefined) toolkitOptions.exclude = options.exclude;

  if (options.prefix !== undefined) toolkitOptions.prefix = options.prefix;

  if (options.requiresApproval !== undefined) {
    toolkitOptions.requiresApproval = options.requiresApproval;
  }

  if (options.timeoutMs !== undefined) toolkitOptions.timeoutMs = options.timeoutMs;

  return createToolkit(
    {
      name: "nano",
      tools: [accountBalanceTool, receivableTool, blockInfoTool, convertTool],
    },
    toolkitOptions,
  );
}

function normalizeNodeUrl(raw: string): string {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new TypeError("nano nodeUrl must be a non-empty string.");
  }

  let url: URL;

  try {
    url = new URL(raw.trim());
  } catch {
    throw new TypeError(`nano nodeUrl "${raw}" is not a valid URL.`);
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TypeError("nano nodeUrl must use http or https.");
  }

  return url.toString();
}

/** Nodes answer `blocks: ""` when nothing is receivable, else an object keyed by block hash. */
function receivableEntries(blocks: unknown): [string, unknown][] {
  if (blocks === "" || blocks === undefined) return [];

  if (typeof blocks !== "object" || blocks === null || Array.isArray(blocks)) {
    throw new Error("Nano node returned an unexpected receivable response.");
  }

  return Object.entries(blocks as Record<string, unknown>);
}

function checkedAccount(account: string): string {
  const trimmed = account.trim();
  nanoAddressToPublicKey(trimmed);
  return trimmed;
}

function checkedHash(hash: string): string {
  const trimmed = hash.trim();

  if (!/^[0-9A-Fa-f]{64}$/.test(trimmed)) {
    throw new Error(`Invalid Nano block hash "${hash}": expected 64 hexadecimal characters.`);
  }

  return trimmed.toUpperCase();
}

function rawField(record: Record<string, unknown>, key: string, action: string): string {
  const value = record[key];

  if (typeof value !== "string") {
    throw new Error(`Nano node ${action} response has no ${key}.`);
  }

  return parseRaw(value).toString();
}
