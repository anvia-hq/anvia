import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  isValidNanoAddress,
  nano,
  nanoAddressToPublicKey,
  publicKeyToNanoAddress,
  rawToXno,
  xnoToRaw,
  type NanoOptions,
} from "../src/tools/nano";
import { blake2b } from "../src/tools/nano/units";

/** The burn address (all-zero key) and the genesis account, both public ledger constants. */
const BURN = "nano_1111111111111111111111111111111111111111111111111111hifc8npp";
const GENESIS = "nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr3";
const GENESIS_KEY = "E89208DD038FBB269987689621D52292AE9C35941A7484756ECCED92A65093BA";
const HASH = "991CF190094C00F0B68E2E5F75F6BEE95A2E0BD93CEAA4A6734DB9F19B728948";
const NODE = "http://node.test:7076/";
const RPC_KEY = "rpc-secret-key-123";

type Handler = (body: Record<string, unknown>) => Response | Promise<Response>;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex").toUpperCase();

function setup(handler: Handler, options: Partial<NanoOptions> = {}) {
  const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) =>
    handler(JSON.parse(String(init?.body)) as Record<string, unknown>),
  );
  const kit = nano({
    nodeUrl: NODE,
    fetch: fetchMock as unknown as typeof globalThis.fetch,
    ...options,
  });
  const tool = (name: string) => kit.tools.find((t) => t.name === name)!;
  const lastCall = () => {
    const [url, init] = fetchMock.mock.calls.at(-1)!;

    return {
      url: String(url),
      method: init?.method,
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    };
  };

  return { kit, tool, fetchMock, lastCall };
}

describe("Nano addresses and amounts", () => {
  it("computes Blake2b digests that match Node's blake2b512 at 64 bytes", () => {
    for (const length of [0, 1, 32, 127, 128, 129, 256, 300]) {
      const data = new Uint8Array(length).map((_, i) => (i * 31 + 7) & 0xff);

      expect(Buffer.from(blake2b(data, 64)).toString("hex")).toBe(
        createHash("blake2b512").update(data).digest("hex"),
      );
    }
  });

  it("encodes and decodes the burn and genesis addresses", () => {
    expect(publicKeyToNanoAddress(new Uint8Array(32))).toBe(BURN);
    expect(hex(nanoAddressToPublicKey(GENESIS))).toBe(GENESIS_KEY);
    expect(publicKeyToNanoAddress(Uint8Array.from(Buffer.from(GENESIS_KEY, "hex")))).toBe(GENESIS);
    expect(hex(nanoAddressToPublicKey(GENESIS.replace("nano_", "xrb_")))).toBe(GENESIS_KEY);
  });

  it("rejects a wrong checksum, a bad prefix, bad characters, and a wrong length", () => {
    expect(isValidNanoAddress(GENESIS)).toBe(true);
    expect(isValidNanoAddress(`${GENESIS.slice(0, -1)}4`)).toBe(false);
    expect(isValidNanoAddress(GENESIS.replace("nano_", "ban_"))).toBe(false);
    expect(isValidNanoAddress(GENESIS.replace("t6k", "t0k"))).toBe(false);
    expect(isValidNanoAddress(GENESIS.slice(0, -2))).toBe(false);
    expect(() => nanoAddressToPublicKey(`${GENESIS.slice(0, -1)}4`)).toThrow(/checksum/);
  });

  it("converts between raw and XNO exactly", () => {
    expect(rawToXno("1000000000000000000000000000000")).toBe("1");
    expect(rawToXno("1000000000000000000000000000001")).toBe("1.000000000000000000000000000001");
    expect(rawToXno("0")).toBe("0");
    expect(rawToXno("1")).toBe("0.000000000000000000000000000001");
    expect(xnoToRaw("0.000001")).toBe("1000000000000000000000000");
    expect(xnoToRaw("133248.297")).toBe("133248297000000000000000000000000000");
    expect(xnoToRaw(rawToXno("123456789012345678901234567890123"))).toBe(
      "123456789012345678901234567890123",
    );
  });

  it("refuses negative, fractional-raw, over-precise, and out-of-range amounts", () => {
    expect(() => rawToXno("-1")).toThrow();
    expect(() => rawToXno("1.5")).toThrow();
    expect(() => rawToXno((1n << 128n).toString())).toThrow(/larger/);
    expect(() => xnoToRaw("0.0000000000000000000000000000001")).toThrow();
    expect(() => xnoToRaw("1e3")).toThrow();
    expect(() => xnoToRaw("340282366920938463463374607432")).toThrow(/larger/);
  });
});

describe("nano toolkit", () => {
  it("exposes read-only tools and requires a node URL", () => {
    const { kit } = setup(() => json({}));

    expect(kit.tools.map((t) => t.name)).toEqual([
      "nano_account_balance",
      "nano_receivable",
      "nano_block_info",
      "nano_convert",
    ]);
    expect(() => nano({ nodeUrl: "" })).toThrow(TypeError);
    expect(() => nano({ nodeUrl: "ftp://node.test" })).toThrow(/http/);
    expect(() => nano({ nodeUrl: NODE, maxCount: 0 })).toThrow(RangeError);
  });

  it("reads a confirmed balance and the receivable total", async () => {
    const { tool, lastCall } = setup(
      () =>
        json({
          balance: "2500000000000000000000000000000",
          pending: "1000000000000000000000000",
          receivable: "1000000000000000000000000",
        }),
      { headers: { authorization: RPC_KEY } },
    );

    const result = await tool("nano_account_balance").call({ account: GENESIS });
    const call = lastCall();

    expect(call.url).toBe(NODE);
    expect(call.method).toBe("POST");
    expect(call.headers.get("authorization")).toBe(RPC_KEY);
    expect(call.body).toEqual({
      action: "account_balance",
      account: GENESIS,
      include_only_confirmed: "true",
    });
    expect(result).toEqual({
      account: GENESIS,
      balance_raw: "2500000000000000000000000000000",
      balance_xno: "2.5",
      receivable_raw: "1000000000000000000000000",
      receivable_xno: "0.000001",
    });
  });

  it("falls back to pending on nodes that do not send receivable", async () => {
    const { tool } = setup(() => json({ balance: "0", pending: "5" }));

    await expect(tool("nano_account_balance").call({ account: BURN })).resolves.toMatchObject({
      receivable_raw: "5",
    });
  });

  it("checks the address checksum before calling the node", async () => {
    const { tool, fetchMock } = setup(() => json({ balance: "0", receivable: "0" }));

    await expect(
      tool("nano_account_balance").call({ account: `${GENESIS.slice(0, -1)}4` }),
    ).rejects.toThrow(/checksum/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lists receivable blocks with amounts and senders", async () => {
    const { tool, lastCall } = setup(() =>
      json({
        blocks: {
          [HASH]: { amount: "1000000000000000000000000000000", source: BURN },
        },
      }),
    );

    const result = await tool("nano_receivable").call({
      account: GENESIS,
      count: 5,
      threshold_raw: "1000",
    });

    expect(lastCall().body).toEqual({
      action: "receivable",
      account: GENESIS,
      count: "5",
      source: "true",
      threshold: "1000",
    });
    expect(result).toEqual({
      account: GENESIS,
      blocks: [
        {
          hash: HASH,
          amount_raw: "1000000000000000000000000000000",
          amount_xno: "1",
          source: BURN,
        },
      ],
    });
  });

  it("treats an empty receivable answer as no blocks and caps count", async () => {
    const { tool, fetchMock } = setup(() => json({ blocks: "" }), { maxCount: 20 });

    await expect(tool("nano_receivable").call({ account: GENESIS })).resolves.toEqual({
      account: GENESIS,
      blocks: [],
    });
    await expect(tool("nano_receivable").call({ account: GENESIS, count: 21 })).rejects.toThrow(
      /at most 20/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports a confirmed send with its recipient", async () => {
    const { tool, lastCall } = setup(() =>
      json({
        block_account: BURN,
        amount: "1000000000000000000000000",
        balance: "0",
        height: "12",
        local_timestamp: "1733300000",
        confirmed: "true",
        subtype: "send",
        contents: { type: "state", link_as_account: GENESIS },
      }),
    );

    const result = await tool("nano_block_info").call({ hash: HASH.toLowerCase() });

    expect(lastCall().body).toEqual({ action: "block_info", json_block: "true", hash: HASH });
    expect(result).toEqual({
      hash: HASH,
      confirmed: true,
      account: BURN,
      subtype: "send",
      amount_raw: "1000000000000000000000000",
      amount_xno: "0.000001",
      recipient: GENESIS,
      height: "12",
      local_timestamp: "1733300000",
    });
  });

  it("reports an unconfirmed receive without a recipient", async () => {
    const { tool } = setup(() =>
      json({
        block_account: GENESIS,
        amount: "7",
        confirmed: "false",
        subtype: "receive",
        contents: { type: "state", link_as_account: BURN },
      }),
    );

    await expect(tool("nano_block_info").call({ hash: HASH })).resolves.toMatchObject({
      confirmed: false,
      subtype: "receive",
      recipient: null,
    });
  });

  it("refuses a malformed block hash without calling the node", async () => {
    const { tool, fetchMock } = setup(() => json({}));

    await expect(tool("nano_block_info").call({ hash: "abc" })).rejects.toThrow(/64 hexadecimal/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("turns node errors into tool errors and scrubs header secrets", async () => {
    const { tool } = setup(() => json({ error: "Block not found" }));

    await expect(tool("nano_block_info").call({ hash: HASH })).rejects.toThrow(
      /block_info failed: Block not found/,
    );

    const failing = setup(() => json({ message: `bad key ${RPC_KEY}` }, 401), {
      headers: { authorization: RPC_KEY },
    });
    let message = "";

    try {
      await failing.tool("nano_account_balance").call({ account: GENESIS });
    } catch (caught) {
      message = caught instanceof Error ? caught.message : String(caught);
    }

    expect(message).toContain("401");
    expect(message).toContain("[redacted]");
    expect(message).not.toContain(RPC_KEY);
  });

  it("refuses a balance outside the raw range", async () => {
    const { tool } = setup(() => json({ balance: (1n << 128n).toString(), receivable: "0" }));

    await expect(tool("nano_account_balance").call({ account: GENESIS })).rejects.toThrow(/larger/);
  });

  it("converts amounts without calling the node", async () => {
    const { tool, fetchMock } = setup(() => json({}));

    await expect(tool("nano_convert").call({ amount: "0.1", from: "xno" })).resolves.toEqual({
      raw: "100000000000000000000000000000",
      xno: "0.1",
    });
    await expect(
      tool("nano_convert").call({ amount: "100000000000000000000000000000", from: "raw" }),
    ).resolves.toEqual({ raw: "100000000000000000000000000000", xno: "0.1" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
