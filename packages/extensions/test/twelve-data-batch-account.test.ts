import { describe, expect, it, vi } from "vitest";
import { accountTools } from "../src/tools/twelve-data/account";
import { batchTools } from "../src/tools/twelve-data/batch";
import type { ResponseLimits } from "../src/tools/twelve-data/bound";
import type { TwelveDataClient } from "../src/tools/twelve-data/client";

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
