import { describe, expect, it, vi } from "vitest";
import { createTwelveDataClient, TwelveDataError, twelveData } from "../src/tools/twelve-data";

const API_KEY = "td-secret-key-123";

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

function mockFetch(
  respond: (url: URL, init: RequestInit | undefined) => Response | Promise<Response>,
) {
  return vi.fn<typeof fetch>(async (input, init) => respond(new URL(String(input)), init));
}

async function callTool(
  kit: ReturnType<typeof twelveData>,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const tool = kit.tools.find((candidate) => candidate.name === name);

  if (tool === undefined) throw new Error(`No tool ${name}`);

  return await tool.call(args);
}

describe("twelve data client", () => {
  it("sends the key in the Authorization header, not the URL, and drops undefined params", async () => {
    const fetchMock = mockFetch((url, init) => {
      expect(url.origin + url.pathname).toBe("http://td.test/v1/time_series");
      expect(url.search).not.toContain(API_KEY);
      expect(url.searchParams.get("symbol")).toBe("EUR/USD");
      expect(url.searchParams.get("prepost")).toBe("false");
      expect(url.searchParams.has("exchange")).toBe(false);
      expect((init?.headers as Record<string, string>).authorization).toBe(`apikey ${API_KEY}`);
      return jsonResponse({ values: [] });
    });
    const client = createTwelveDataClient({
      apiKey: API_KEY,
      baseUrl: "http://td.test/v1/",
      fetch: fetchMock,
    });

    await client.request("/time_series", {
      symbol: "EUR/USD",
      prepost: false,
      exchange: undefined,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("turns a 200 response with status error into a TwelveDataError", async () => {
    const client = createTwelveDataClient({
      apiKey: API_KEY,
      fetch: mockFetch(() =>
        jsonResponse({
          code: 400,
          status: "error",
          message: "Invalid **interval** provided: 0.99min",
        }),
      ),
    });

    await expect(client.request("/time_series", {})).rejects.toMatchObject({
      name: "TwelveDataError",
      code: 400,
      rateLimited: false,
      message: expect.stringContaining("Invalid **interval** provided: 0.99min"),
    });
  });

  it("reports credit limits with a wait hint and the Retry-After value", async () => {
    const client = createTwelveDataClient({
      apiKey: API_KEY,
      fetch: mockFetch(() =>
        jsonResponse(
          {
            code: 429,
            status: "error",
            message: "You have run out of API credits for the current minute.",
          },
          { status: 429, headers: { "retry-after": "17" } },
        ),
      ),
    });
    const error = (await client
      .request("/price", {})
      .catch((caught: unknown) => caught)) as TwelveDataError;

    expect(error).toBeInstanceOf(TwelveDataError);
    expect(error.rateLimited).toBe(true);
    expect(error.retryAfterSeconds).toBe(17);
    expect(error.message).toContain("17 seconds");
  });

  it("scrubs the API key from API errors, HTTP errors, and successful bodies", async () => {
    const echoing = createTwelveDataClient({
      apiKey: API_KEY,
      fetch: mockFetch(() =>
        jsonResponse({
          code: 401,
          status: "error",
          message: `bad key ${API_KEY} at /price?apikey=${API_KEY}`,
        }),
      ),
    });
    const apiError = (await echoing
      .request("/price", {})
      .catch((caught: unknown) => caught)) as Error;
    expect(apiError.message).not.toContain(API_KEY);
    expect(apiError.message).toContain("[redacted]");

    const html = createTwelveDataClient({
      apiKey: API_KEY,
      fetch: mockFetch(
        () => new Response(`<html>upstream failed for ${API_KEY}</html>`, { status: 502 }),
      ),
    });
    const httpError = (await html
      .request("/price", {})
      .catch((caught: unknown) => caught)) as Error;
    expect(httpError.message).toContain("502");
    expect(httpError.message).not.toContain(API_KEY);

    const leaky = createTwelveDataClient({
      apiKey: API_KEY,
      fetch: mockFetch(() => jsonResponse({ note: `echo ${API_KEY}` })),
    });
    expect(JSON.stringify(await leaky.request("/price", {}))).not.toContain(API_KEY);

    const failing = createTwelveDataClient({
      apiKey: API_KEY,
      fetch: vi.fn<typeof fetch>(async () => {
        throw new Error(`connect failed for https://x/?apikey=${API_KEY}`);
      }),
    });
    const transport = (await failing
      .request("/price", {})
      .catch((caught: unknown) => caught)) as Error;
    expect(transport.message).not.toContain(API_KEY);
  });

  it("posts a JSON body with the same header auth when asked", async () => {
    const fetchMock = mockFetch(async (url, init) => {
      expect(init?.method).toBe("POST");
      expect(url.pathname).toBe("/batch");
      expect(url.search).not.toContain(API_KEY);
      expect((init?.headers as Record<string, string>)["content-type"]).toBe("application/json");
      expect(JSON.parse(String(init?.body))).toEqual({ a: { url: "/price?symbol=AAPL" } });
      return jsonResponse({ a: { status: "success" } });
    });
    const client = createTwelveDataClient({ apiKey: API_KEY, fetch: fetchMock });

    await client.request(
      "/batch",
      {},
      { method: "POST", body: { a: { url: "/price?symbol=AAPL" } } },
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("times out a request that never answers", async () => {
    const client = createTwelveDataClient({
      apiKey: API_KEY,
      timeoutMs: 20,
      fetch: vi.fn<typeof fetch>(
        (_input, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
          }),
      ),
    });

    await expect(client.request("/price", {})).rejects.toThrow("timed out after 20ms");
  });

  it("rejects a response larger than the byte cap", async () => {
    const client = createTwelveDataClient({
      apiKey: API_KEY,
      maxBytes: 100,
      fetch: mockFetch(() => jsonResponse({ blob: "x".repeat(500) })),
    });

    await expect(client.request("/sanctions/ofac", {})).rejects.toThrow("exceeded 100 bytes");
  });

  it("refuses to let callers override the key or escape the base URL", async () => {
    const client = createTwelveDataClient({
      apiKey: API_KEY,
      fetch: mockFetch(() => jsonResponse({})),
    });

    await expect(client.request("/price", { apikey: "other" })).rejects.toThrow("apikey");
    await expect(client.request("/../admin", {})).rejects.toThrow("Invalid Twelve Data path");
    expect(() => createTwelveDataClient({ apiKey: "  " })).toThrow("apiKey");
  });
});

describe("twelveData toolkit", () => {
  const routes: [tool: string, args: Record<string, unknown>, path: string][] = [
    ["stocks", {}, "/stocks"],
    ["forex_pairs", {}, "/forex_pairs"],
    ["cryptocurrencies", {}, "/cryptocurrencies"],
    ["etfs", {}, "/etfs"],
    ["funds", {}, "/funds"],
    ["bonds", {}, "/bonds"],
    ["commodities", {}, "/commodities"],
    ["exchanges", {}, "/exchanges"],
    ["exchange_schedule", {}, "/exchange_schedule"],
    ["cryptocurrency_exchanges", {}, "/cryptocurrency_exchanges"],
    ["market_state", {}, "/market_state"],
    ["instrument_type", {}, "/instrument_type"],
    ["countries", {}, "/countries"],
    ["intervals", {}, "/intervals"],
    ["technical_indicators", {}, "/technical_indicators"],
    ["earliest_timestamp", { symbol: "AAPL", interval: "1day" }, "/earliest_timestamp"],
    ["symbol_search", { symbol: "apple" }, "/symbol_search"],
    ["cross_listings", { symbol: "AAPL" }, "/cross_listings"],
    ["time_series", { symbol: "AAPL", interval: "1day" }, "/time_series"],
    ["time_series_cross", { base: "AAPL", quote: "INR", interval: "1day" }, "/time_series/cross"],
    ["exchange_rate", { symbol: "EUR/USD" }, "/exchange_rate"],
    ["currency_conversion", { symbol: "EUR/USD", amount: 10 }, "/currency_conversion"],
    ["quote", { symbol: "AAPL" }, "/quote"],
    ["price", { symbol: "AAPL" }, "/price"],
    ["eod", { symbol: "AAPL" }, "/eod"],
    ["market_movers", { market: "stocks" }, "/market_movers/stocks"],
    ["profile", { symbol: "AAPL" }, "/profile"],
    ["logo", { symbol: "AAPL" }, "/logo"],
    ["income_statement", { symbol: "AAPL" }, "/income_statement"],
    ["income_statement_consolidated", { symbol: "AAPL" }, "/income_statement/consolidated"],
    ["balance_sheet", { symbol: "AAPL" }, "/balance_sheet"],
    ["balance_sheet_consolidated", { symbol: "AAPL" }, "/balance_sheet/consolidated"],
    ["cash_flow", { symbol: "AAPL" }, "/cash_flow"],
    ["cash_flow_consolidated", { symbol: "AAPL" }, "/cash_flow/consolidated"],
    ["earnings", { symbol: "AAPL" }, "/earnings"],
    ["earnings_calendar", {}, "/earnings_calendar"],
    ["dividends", { symbol: "AAPL" }, "/dividends"],
    ["dividends_calendar", {}, "/dividends_calendar"],
    ["splits", { symbol: "AAPL" }, "/splits"],
    ["splits_calendar", {}, "/splits_calendar"],
    ["ipo_calendar", {}, "/ipo_calendar"],
    ["statistics", { symbol: "AAPL" }, "/statistics"],
    ["key_executives", { symbol: "AAPL" }, "/key_executives"],
    ["market_cap", { symbol: "AAPL" }, "/market_cap"],
    ["press_releases", { symbol: "AAPL" }, "/press_releases"],
    ["last_change", { endpoint: "profile" }, "/last_change/profile"],
    ["earnings_estimate", { symbol: "AAPL" }, "/earnings_estimate"],
    ["revenue_estimate", { symbol: "AAPL" }, "/revenue_estimate"],
    ["eps_trend", { symbol: "AAPL" }, "/eps_trend"],
    ["eps_revisions", { symbol: "AAPL" }, "/eps_revisions"],
    ["growth_estimates", { symbol: "AAPL" }, "/growth_estimates"],
    ["price_target", { symbol: "AAPL" }, "/price_target"],
    ["recommendations", { symbol: "AAPL" }, "/recommendations"],
    ["analyst_ratings_light", {}, "/analyst_ratings/light"],
    ["analyst_ratings_us_equities", {}, "/analyst_ratings/us_equities"],
    ["insider_transactions", { symbol: "AAPL" }, "/insider_transactions"],
    ["institutional_holders", { symbol: "AAPL" }, "/institutional_holders"],
    ["fund_holders", { symbol: "AAPL" }, "/fund_holders"],
    ["direct_holders", { symbol: "AAPL" }, "/direct_holders"],
    ["tax_info", { symbol: "AAPL" }, "/tax_info"],
    ["edgar_filings_archive", { symbol: "AAPL" }, "/edgar_filings/archive"],
    ["sanctions", { source: "ofac" }, "/sanctions/ofac"],
    ["etfs_list", {}, "/etfs/list"],
    ["etfs_family", {}, "/etfs/family"],
    ["etfs_type", {}, "/etfs/type"],
    ["etfs_world", { symbol: "SPY" }, "/etfs/world"],
    ["etfs_world_summary", { symbol: "SPY" }, "/etfs/world/summary"],
    ["etfs_world_performance", { symbol: "SPY" }, "/etfs/world/performance"],
    ["etfs_world_risk", { symbol: "SPY" }, "/etfs/world/risk"],
    ["etfs_world_composition", { symbol: "SPY" }, "/etfs/world/composition"],
    ["mutual_funds_list", {}, "/mutual_funds/list"],
    ["mutual_funds_family", {}, "/mutual_funds/family"],
    ["mutual_funds_type", {}, "/mutual_funds/type"],
    ["mutual_funds_world", { symbol: "VFIAX" }, "/mutual_funds/world"],
    ["mutual_funds_world_summary", { symbol: "VFIAX" }, "/mutual_funds/world/summary"],
    ["mutual_funds_world_performance", { symbol: "VFIAX" }, "/mutual_funds/world/performance"],
    ["mutual_funds_world_risk", { symbol: "VFIAX" }, "/mutual_funds/world/risk"],
    ["mutual_funds_world_ratings", { symbol: "VFIAX" }, "/mutual_funds/world/ratings"],
    ["mutual_funds_world_composition", { symbol: "VFIAX" }, "/mutual_funds/world/composition"],
    ["mutual_funds_world_purchase_info", { symbol: "VFIAX" }, "/mutual_funds/world/purchase_info"],
    [
      "mutual_funds_world_sustainability",
      { symbol: "VFIAX" },
      "/mutual_funds/world/sustainability",
    ],
    ["money_market_funds_list", {}, "/money_market_funds/list"],
    ["money_market_funds_world", { symbol: "VMFXX" }, "/money_market_funds/world"],
  ];

  it("routes every endpoint tool to its documented REST path with the key in the header", async () => {
    const seen: string[] = [];
    const fetchMock = mockFetch((url, init) => {
      expect(url.search).not.toContain(API_KEY);
      expect((init?.headers as Record<string, string>).authorization).toBe(`apikey ${API_KEY}`);
      expect(init?.method).toBe("GET");
      seen.push(url.pathname);
      return jsonResponse({ ok: true });
    });
    const kit = twelveData({ apiKey: API_KEY, fetch: fetchMock });

    for (const [tool, args] of routes) await callTool(kit, tool, args);

    expect(seen).toEqual(routes.map(([, , path]) => path));
    const names = new Set(kit.tools.map((tool) => tool.name));
    expect(routes.filter(([tool]) => !names.has(tool))).toEqual([]);
  });

  it("maps arguments to query parameters and keeps the key out of the model-facing schema", async () => {
    const fetchMock = mockFetch((url) => {
      expect(Object.fromEntries(url.searchParams)).toEqual({
        symbol: "AAPL",
        interval: "1h",
        outputsize: "5",
        order: "asc",
        prepost: "true",
      });
      return jsonResponse({
        meta: { symbol: "AAPL" },
        values: [{ datetime: "2025-01-02" }],
        status: "ok",
      });
    });
    const kit = twelveData({ apiKey: API_KEY, fetch: fetchMock });

    expect(
      await callTool(kit, "time_series", {
        symbol: "AAPL",
        interval: "1h",
        outputsize: 5,
        order: "asc",
        prepost: true,
      }),
    ).toEqual({
      meta: { symbol: "AAPL" },
      values: [{ datetime: "2025-01-02" }],
      status: "ok",
    });

    for (const tool of kit.tools) {
      const definition = await tool.definition("");
      const properties = (definition.parameters as { properties?: object }).properties ?? {};
      expect(Object.keys(properties).map((key) => key.toLowerCase())).not.toContain("apikey");
    }

    await expect(
      callTool(kit, "time_series", { symbol: "AAPL", interval: "7min" }),
    ).rejects.toThrow();
    await expect(
      callTool(kit, "time_series", { symbol: "AAPL", interval: "1h", outputsize: 6000 }),
    ).rejects.toThrow();
  });

  it("cuts long lists to maxPoints, newest first, and says what was cut", async () => {
    const values = Array.from({ length: 300 }, (_, index) => ({ datetime: `d${index}` }));
    const kit = twelveData({
      apiKey: API_KEY,
      maxPoints: 50,
      fetch: mockFetch(() => jsonResponse({ meta: { symbol: "AAPL" }, values })),
    });

    const defaulted = (await callTool(kit, "time_series", {
      symbol: "AAPL",
      interval: "1day",
    })) as {
      values: { datetime: string }[];
      truncated: unknown;
    };
    expect(defaulted.values).toHaveLength(50);
    expect(defaulted.values[0]?.datetime).toBe("d0");
    expect(defaulted.truncated).toEqual([{ path: "values", total: 300, returned: 50 }]);

    const requested = (await callTool(kit, "time_series", {
      symbol: "AAPL",
      interval: "1day",
      maxPoints: 120,
    })) as { values: unknown[] };
    expect(requested.values).toHaveLength(120);

    await expect(
      callTool(kit, "time_series", { symbol: "AAPL", interval: "1day", maxPoints: 5000 }),
    ).rejects.toThrow();
  });

  it("wraps a truncated top-level list and shrinks results that exceed maxChars", async () => {
    const rows = Array.from({ length: 40 }, (_, index) => ({
      symbol: `S${index}`,
      name: "x".repeat(100),
    }));
    const kit = twelveData({
      apiKey: API_KEY,
      maxPoints: 40,
      maxChars: 1_500,
      fetch: mockFetch(() => jsonResponse(rows)),
    });

    const result = (await callTool(kit, "countries", {})) as {
      items: unknown[];
      truncated: { path: string; total: number; returned: number }[];
    };
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(1_500);
    expect(result.items.length).toBeLessThan(40);
    expect(result.truncated[0]).toMatchObject({
      path: "(root)",
      total: 40,
      returned: result.items.length,
    });
  });

  it("keeps as many items as an explicit outputsize asks for, even above maxPoints", async () => {
    const values = Array.from({ length: 200 }, (_, index) => ({ datetime: `d${index}` }));
    const kit = twelveData({
      apiKey: API_KEY,
      maxPoints: 50,
      fetch: mockFetch(() => jsonResponse({ values })),
    });

    const result = (await callTool(kit, "time_series", {
      symbol: "AAPL",
      interval: "1day",
      outputsize: 200,
    })) as { values: unknown[]; truncated?: unknown };
    expect(result.values).toHaveLength(200);
    expect(result.truncated).toBeUndefined();
  });

  it("counts the truncated report toward maxChars", async () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({
      symbol: `S${index}`,
      pad: "x".repeat(40),
    }));
    const fits = JSON.stringify({ values: rows.slice(0, 10) }).length;
    const kit = twelveData({
      apiKey: API_KEY,
      maxPoints: 10,
      maxChars: fits + 5,
      fetch: mockFetch(() => jsonResponse({ values: rows })),
    });

    const result = (await callTool(kit, "time_series", { symbol: "AAPL", interval: "1day" })) as {
      values: unknown[];
      truncated: unknown[];
    };
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(fits + 5);
    expect(result.values.length).toBeLessThan(10);
    expect(result.truncated).toHaveLength(1);
  });

  it("ignores lists inside cut items when shrinking and reporting", async () => {
    const sections = Array.from({ length: 6 }, (_, index) => ({
      name: `s${index}`,
      rows: Array.from({ length: 8 }, (_unused, row) => ({ row, pad: "x".repeat(30) })),
    }));
    const kit = twelveData({
      apiKey: API_KEY,
      maxPoints: 6,
      maxChars: 900,
      fetch: mockFetch(() => jsonResponse({ sections })),
    });

    const result = (await callTool(kit, "time_series", { symbol: "AAPL", interval: "1day" })) as {
      sections: { rows: unknown[] }[];
      truncated: { path: string; total: number; returned: number }[];
    };
    const shown = result.sections.reduce((sum, section) => sum + section.rows.length, 0);
    const rowsReport = result.truncated.find((entry) => entry.path === "sections[].rows");

    expect(JSON.stringify(result).length).toBeLessThanOrEqual(900);
    expect(rowsReport?.returned).toBe(shown);
    expect(rowsReport?.total).toBe(result.sections.length * 8);
  });

  it("asks the API for at most maxPoints records from unbounded catalogs", async () => {
    const outputsizes: (string | null)[] = [];
    const kit = twelveData({
      apiKey: API_KEY,
      maxPoints: 25,
      fetch: mockFetch((url) => {
        outputsizes.push(url.searchParams.get("outputsize"));
        return jsonResponse({ data: [] });
      }),
    });

    await callTool(kit, "stocks", { exchange: "NASDAQ" });
    await callTool(kit, "stocks", { exchange: "NASDAQ", maxPoints: 10 });
    await callTool(kit, "stocks", { exchange: "NASDAQ", outputsize: 3 });

    expect(outputsizes).toEqual(["25", "10", "3"]);
  });

  it("surfaces API error payloads as tool errors without the key", async () => {
    const kit = twelveData({
      apiKey: API_KEY,
      fetch: mockFetch(() =>
        jsonResponse(
          {
            code: 403,
            status: "error",
            message: `/market_movers/stocks&apikey=${API_KEY} needs a higher plan`,
          },
          { status: 403 },
        ),
      ),
    });
    const error = (await callTool(kit, "market_movers", { market: "stocks" }).catch(
      (caught: unknown) => caught,
    )) as Error;

    expect(error.message).toContain("needs a higher plan");
    expect(error.message).not.toContain(API_KEY);
  });

  it("supports the shared toolkit options and the baseUrl override", async () => {
    const urls: string[] = [];
    const kit = twelveData({
      apiKey: API_KEY,
      baseUrl: "http://mock.test",
      prefix: "td_",
      include: ["price", "quote"],
      instructions: false,
      fetch: mockFetch((url) => {
        urls.push(url.origin);
        return jsonResponse({ price: "1" });
      }),
    });

    expect(kit.tools.map((tool) => tool.name)).toEqual(["td_quote", "td_price"]);
    expect(kit.instructions).toBeUndefined();
    await callTool(kit, "td_price", { symbol: "AAPL" });
    expect(urls).toEqual(["http://mock.test"]);

    expect(
      twelveData({ apiKey: API_KEY, exclude: ["stocks"] }).tools.some(
        (tool) => tool.name === "stocks",
      ),
    ).toBe(false);
    expect(twelveData({ apiKey: API_KEY }).instructions).toContain("credits");
    expect(() => twelveData({ apiKey: API_KEY, maxPoints: 0 })).toThrow(RangeError);
  });
});
