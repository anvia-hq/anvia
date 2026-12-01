import { describe, expect, it, vi } from "vitest";
import { twelveData } from "../src/tools/twelve-data";
import { accountTools } from "../src/tools/twelve-data/account";
import { analysisSpecs } from "../src/tools/twelve-data/analysis";
import { batchTools, toolNameForEndpoint } from "../src/tools/twelve-data/batch";
import type { ResponseLimits } from "../src/tools/twelve-data/bound";
import type { TwelveDataClient } from "../src/tools/twelve-data/client";
import { coreDataSpecs } from "../src/tools/twelve-data/core-data";
import { fundamentalsSpecs } from "../src/tools/twelve-data/fundamentals";
import { fundSpecs } from "../src/tools/twelve-data/funds";
import { referenceDataSpecs } from "../src/tools/twelve-data/reference-data";
import { regulatorySpecs } from "../src/tools/twelve-data/regulatory";
import { technicalIndicatorTools } from "../src/tools/twelve-data/technical-indicators";

const limits: ResponseLimits = { maxPoints: 100, maxPointsLimit: 1_000, maxChars: 40_000 };

function setup(response: unknown) {
  const request = vi.fn<TwelveDataClient["request"]>(async () => response);
  const client: TwelveDataClient = { request };

  return { request, batch: batchTools(client, limits)[0]!, usage: accountTools(client)[0]! };
}

describe("batch", () => {
  it("posts each request as an id-keyed relative URL without an apikey", async () => {
    const { request, batch } = setup({ code: 200, status: "success", data: {} });

    await batch.call({
      requests: [
        {
          id: "aapl",
          endpoint: "/time_series",
          params: { symbol: "AAPL", interval: "1day", outputsize: 2 },
        },
        { id: "fx", endpoint: "exchange_rate", params: { symbol: "USD/JPY" } },
        { id: "movers", endpoint: "market_movers/stocks" },
        { id: "usage", endpoint: "api_usage" },
      ],
    });

    const [path, params, options] = request.mock.calls[0]!;

    expect(path).toBe("/batch");
    expect(params).toEqual({});
    expect(options?.method).toBe("POST");
    expect(options?.body).toEqual({
      aapl: { url: "/time_series?symbol=AAPL&interval=1day&outputsize=2" },
      fx: { url: "/exchange_rate?symbol=USD%2FJPY" },
      movers: { url: "/market_movers/stocks" },
      usage: { url: "/api_usage" },
    });
  });

  it.each([
    [
      "more sub-requests than the cap",
      Array.from({ length: 21 }, (_, i) => ({
        id: `r${i}`,
        endpoint: "price",
        params: { symbol: "AAPL" },
      })),
    ],
    ["an empty list", []],
    [
      "a duplicate id",
      [
        { id: "a", endpoint: "price" },
        { id: "a", endpoint: "quote" },
      ],
    ],
    ["an apikey param", [{ id: "a", endpoint: "price", params: { symbol: "AAPL", ApiKey: "k" } }]],
    ["the batch endpoint itself", [{ id: "a", endpoint: "batch" }]],
    ["an unknown endpoint", [{ id: "a", endpoint: "nope" }]],
    ["a query string smuggled into the endpoint", [{ id: "a", endpoint: "price?apikey=x" }]],
    ["a path traversal", [{ id: "a", endpoint: "market_movers/.." }]],
  ])("rejects %s without calling the API", async (_label, requests) => {
    const { request, batch } = setup({});

    await expect(Promise.resolve().then(() => batch.call({ requests }))).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps a request id named __proto__ in the posted body", async () => {
    const { request, batch } = setup({ code: 200, status: "success", data: {} });

    await batch.call({
      requests: [{ id: "__proto__", endpoint: "price", params: { symbol: "AAPL" } }],
    });

    const options = request.mock.calls[0]![2]!;

    expect(Object.keys(options.body as object)).toEqual(["__proto__"]);
  });

  it("shortens long series in every sub-response and keeps per-request errors", async () => {
    const values = Array.from({ length: 300 }, (_, index) => ({ close: String(index) }));
    const { batch } = setup({
      code: 200,
      status: "success",
      data: {
        a: { status: "success", response: { values } },
        b: { status: "error", response: "404 page not found" },
      },
    });

    const result = (await batch.call({
      requests: [
        { id: "a", endpoint: "time_series", params: { symbol: "AAPL", interval: "1day" } },
        { id: "b", endpoint: "price", params: { symbol: "NOPE" } },
      ],
      maxPoints: 10,
    })) as { data: { a: { response: { values: unknown[] } }; b: unknown } };

    expect(result.data.a.response.values).toHaveLength(10);
    expect(result.data.b).toEqual({ status: "error", response: "404 page not found" });
  });

  it("keeps the whole output bounded by omitting responses that no longer fit", async () => {
    const big = { response: { rows: Array.from({ length: 100 }, () => "y".repeat(1_000)) } };
    const data = Object.fromEntries(Array.from({ length: 5 }, (_, index) => [`r${index}`, big]));
    const { batch } = setup({ code: 200, status: "success", data });

    const result = await batch.call({
      requests: Array.from({ length: 5 }, (_, index) => ({
        id: `r${index}`,
        endpoint: "quote",
        params: { symbol: "AAPL" },
      })),
      maxPoints: 1_000,
    });

    expect(JSON.stringify(result).length).toBeLessThan(45_000);
    expect(JSON.stringify(result)).toContain("omitted");
  });

  it("maps every endpoint family to its toolkit tool", () => {
    expect(toolNameForEndpoint("quote")).toBe("quote");
    expect(toolNameForEndpoint("time_series/cross")).toBe("time_series_cross");
    expect(toolNameForEndpoint("analyst_ratings/light")).toBe("analyst_ratings_light");
    expect(toolNameForEndpoint("analyst_ratings/us_equities")).toBe("analyst_ratings_us_equities");
    expect(toolNameForEndpoint("balance_sheet/consolidated")).toBe("balance_sheet_consolidated");
    expect(toolNameForEndpoint("market_movers/stocks")).toBe("market_movers");
    expect(toolNameForEndpoint("last_change/profile")).toBe("last_change");
    expect(toolNameForEndpoint("sanctions/ofac")).toBe("sanctions");
    expect(toolNameForEndpoint("api_usage")).toBe("api_usage");
    expect(toolNameForEndpoint("rsi")).toBe("rsi");
  });

  it("every toolkit tool is reachable through batch", async () => {
    const probeFetch = vi.fn<typeof fetch>(async () => jsonOk({ data: {} }));
    const kit = twelveData({ apiKey: "key", fetch: probeFetch });
    const batch = kit.tools.find((tool) => tool.name === "batch");

    if (batch === undefined) throw new Error("No batch tool");

    for (const endpoint of batchProbes()) {
      await batch.call({ requests: [{ id: "probe", endpoint }] });
    }

    expect(probeFetch).toHaveBeenCalled();
  });
});

/**
 * One batch endpoint per toolkit tool, derived from the same specs the tools are built
 * from, so adding a tool without batch coverage fails here. Templated paths use one
 * representative value each.
 */
function batchProbes(): string[] {
  const endpoints = new Set<string>();

  for (const specs of [
    referenceDataSpecs,
    coreDataSpecs,
    fundamentalsSpecs,
    analysisSpecs,
    regulatorySpecs,
    fundSpecs,
  ]) {
    for (const spec of specs) {
      endpoints.add(
        spec.path
          .replace("{market}", "stocks")
          .replace("{endpoint}", "profile")
          .replace("{source}", "ofac"),
      );
    }
  }

  for (const name of batchProbeIndicatorNames()) endpoints.add(`/${name}`);

  endpoints.add("/api_usage");

  const kit = twelveData({ apiKey: "key", fetch: async () => jsonOk({}) });

  for (const endpoint of endpoints) {
    const name = toolNameForEndpoint(endpoint.replace(/^\//, ""));

    if (!kit.tools.some((tool) => tool.name === name)) {
      throw new Error(`Batch endpoint "${endpoint}" maps to unknown tool "${name}"`);
    }
  }

  return [...endpoints].map((endpoint) => endpoint.replace(/^\//, ""));
}

/** Indicator endpoint names, from the same builders the toolkit uses. */
function batchProbeIndicatorNames(): string[] {
  const stub: TwelveDataClient = {
    request: async () => ({}),
  };

  return technicalIndicatorTools(stub, {
    maxPoints: 100,
    maxPointsLimit: 1_000,
    maxChars: 40_000,
  }).map((tool) => tool.name);
}

function jsonOk(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("batch toolkit policy", () => {
  const fetchOk = vi.fn<typeof fetch>(async () => jsonOk({ code: 200, status: "ok", data: {} }));

  async function callBatch(
    options: Partial<Parameters<typeof twelveData>[0]>,
    requests: { id: string; endpoint: string; params?: Record<string, string> }[],
  ): Promise<unknown> {
    const kit = twelveData({ apiKey: "key", fetch: fetchOk, ...options });
    const batch = kit.tools.find((tool) => tool.name === "batch");

    if (batch === undefined) throw new Error("No batch tool");

    return batch.call({ requests });
  }

  function approvalOf(tool: { requiresApproval?: unknown }) {
    if (typeof tool.requiresApproval !== "function") {
      throw new Error("Expected a requiresApproval predicate");
    }

    const predicate = tool.requiresApproval as (args: {
      requests: { id: string; endpoint: string }[];
    }) => boolean | Promise<boolean>;

    return async (args: { requests: { id: string; endpoint: string }[] }): Promise<boolean> =>
      predicate(args);
  }

  it("rejects a sub-request whose tool was excluded, without calling the API", async () => {
    fetchOk.mockClear();

    await expect(
      callBatch({ exclude: ["quote"] }, [{ id: "q", endpoint: "quote" }]),
    ).rejects.toThrow("whose tool is not in this toolkit");
    expect(fetchOk).not.toHaveBeenCalled();
  });

  it("only allows the tools kept by include", async () => {
    await expect(
      callBatch({ include: ["batch", "price"] }, [{ id: "q", endpoint: "quote" }]),
    ).rejects.toThrow("whose tool is not in this toolkit");

    await expect(
      callBatch({ include: ["batch", "quote"] }, [{ id: "q", endpoint: "quote" }]),
    ).resolves.toBeDefined();
  });

  it("requires approval when any sub-request's tool requires it", async () => {
    const kit = twelveData({
      apiKey: "key",
      fetch: fetchOk,
      requiresApproval: { quote: true },
    });
    const batch = kit.tools.find((tool) => tool.name === "batch");

    if (batch === undefined) throw new Error("No batch tool");

    const needsApproval = approvalOf(batch);

    await expect(needsApproval({ requests: [{ id: "q", endpoint: "quote" }] })).resolves.toBe(true);
    await expect(needsApproval({ requests: [{ id: "p", endpoint: "price" }] })).resolves.toBe(
      false,
    );
    await expect(
      needsApproval({
        requests: [
          { id: "p", endpoint: "price" },
          { id: "q", endpoint: "quote" },
        ],
      }),
    ).resolves.toBe(true);
  });

  it("asks no approval when no sub-request's tool requires it", async () => {
    const kit = twelveData({ apiKey: "key", fetch: fetchOk });
    const batch = kit.tools.find((tool) => tool.name === "batch");

    if (batch === undefined) throw new Error("No batch tool");

    await expect(approvalOf(batch)({ requests: [{ id: "p", endpoint: "price" }] })).resolves.toBe(
      false,
    );
  });
});

describe("api_usage", () => {
  it("forwards the timezone and returns the usage payload", async () => {
    const payload = { current_usage: 3, plan_limit: 8, plan_category: "basic" };
    const { request, usage } = setup(payload);

    await expect(usage.call({ timezone: "America/New_York" })).resolves.toEqual(payload);
    expect(request.mock.calls[0]?.[0]).toBe("/api_usage");
    expect(request.mock.calls[0]?.[1]).toEqual({ timezone: "America/New_York" });
  });
});
