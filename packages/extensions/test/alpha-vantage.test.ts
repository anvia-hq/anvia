import { describe, expect, it, vi } from "vitest";
import { alphaVantage } from "../src/tools/alpha-vantage";
import { createAlphaVantageClient } from "../src/tools/alpha-vantage/client";

const API_KEY = "SECRETKEY123";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function csvResponse(body: string): Response {
  return new Response(body, { status: 200, headers: { "content-type": "application/x-download" } });
}

function toolkitWith(
  handler: (url: URL) => Response | Promise<Response>,
  options: Partial<Parameters<typeof alphaVantage>[0]> = {},
) {
  const fetchMock = vi.fn<typeof fetch>(async (input) => handler(new URL(String(input))));
  const kit = alphaVantage({
    apiKey: API_KEY,
    baseUrl: "https://av.test",
    fetch: fetchMock,
    ...options,
  });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const tool = kit.tools.find((candidate) => candidate.name === name);

    if (tool === undefined) throw new Error(`missing tool ${name}`);

    return tool.call(args);
  };
  return { kit, call, fetchMock };
}

const MINIMAL_ARGS: Record<string, Record<string, unknown>> = {
  time_series_intraday: { symbol: "IBM", interval: "5min" },
  time_series_daily: { symbol: "IBM" },
  time_series_daily_adjusted: { symbol: "IBM" },
  time_series_weekly: { symbol: "IBM" },
  time_series_weekly_adjusted: { symbol: "IBM" },
  time_series_monthly: { symbol: "IBM" },
  time_series_monthly_adjusted: { symbol: "IBM" },
  global_quote: { symbol: "IBM" },
  realtime_bulk_quotes: { symbol: "MSFT,AAPL" },
  realtime_bulk_bid_ask_prices: { symbol: ["MSFT", "AAPL"] },
  symbol_search: { keywords: "tesco" },
  market_status: {},
  index_data: { symbol: "DJI", interval: "weekly" },
  index_catalog: {},
  realtime_options: { symbol: "IBM" },
  realtime_put_call_ratio: { symbol: "IBM" },
  realtime_volume_open_interest_ratio: { symbol: "NVDA" },
  historical_options: { symbol: "IBM" },
  historical_put_call_ratio: { symbol: "IBM" },
  historical_volume_open_interest_ratio: { symbol: "NVDA" },
  news_sentiment: {},
  earnings_call_transcript: { symbol: "IBM", quarter: "2024Q1" },
  top_gainers_losers: {},
  insider_transactions: { symbol: "IBM" },
  congress_trades: { symbol: "AAPL" },
  politician_metadata: {},
  institutional_holdings: { symbol: "IBM" },
  analytics_fixed_window: {
    SYMBOLS: "AAPL,IBM",
    RANGE: "full",
    INTERVAL: "DAILY",
    CALCULATIONS: "MEAN",
  },
  analytics_sliding_window: {
    SYMBOLS: "AAPL,IBM",
    RANGE: "1year",
    INTERVAL: "DAILY",
    WINDOW_SIZE: 20,
    CALCULATIONS: "MEAN",
  },
  overview: { symbol: "IBM" },
  company_logo: { symbol: "IBM" },
  etf_profile: { symbol: "QQQ" },
  dividends: { symbol: "IBM" },
  splits: { symbol: "IBM" },
  income_statement: { symbol: "IBM" },
  balance_sheet: { symbol: "IBM" },
  cash_flow: { symbol: "IBM" },
  shares_outstanding: { symbol: "MSFT" },
  earnings: { symbol: "IBM" },
  earnings_estimates: { symbol: "IBM" },
  listing_status: {},
  earnings_calendar: {},
  ipo_calendar: {},
};

describe("alphaVantage toolkit", () => {
  it("exposes one read-only tool per documented function and requests exactly that function", async () => {
    const { kit, call, fetchMock } = toolkitWith(() => jsonResponse({ ok: true }));

    expect(kit.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(Object.keys(MINIMAL_ARGS)),
    );
    expect(kit.tools.every((tool) => tool.requiresApproval === undefined)).toBe(true);

    for (const name of Object.keys(MINIMAL_ARGS)) {
      fetchMock.mockClear();
      await call(name, MINIMAL_ARGS[name]);
      const url = new URL(String(fetchMock.mock.calls[0]![0]));
      expect(url.origin + url.pathname).toBe("https://av.test/query");
      expect(url.searchParams.get("function")).toBe(name.toUpperCase());
      expect(url.searchParams.get("apikey")).toBe(API_KEY);
    }
  });

  it("maps documented parameters, omits unset ones, and does not forward local trimming options", async () => {
    const { call, fetchMock } = toolkitWith(() => jsonResponse({}));

    await call("time_series_intraday", {
      symbol: "IBM",
      interval: "5min",
      month: "2009-01",
      outputsize: "full",
      adjusted: false,
      extended_hours: true,
      maxPoints: 10,
    });

    const params = new URL(String(fetchMock.mock.calls[0]![0])).searchParams;
    expect(Object.fromEntries(params)).toEqual({
      function: "TIME_SERIES_INTRADAY",
      symbol: "IBM",
      interval: "5min",
      month: "2009-01",
      outputsize: "full",
      adjusted: "false",
      extended_hours: "true",
      apikey: API_KEY,
    });
  });

  it("sends repeated RANGE parameters and joins list parameters for the analytics endpoints", async () => {
    const { call, fetchMock } = toolkitWith(() => jsonResponse({}));

    await call("analytics_fixed_window", {
      SYMBOLS: ["AAPL", "MSFT"],
      RANGE: ["2023-07-01", "2023-08-31"],
      INTERVAL: "DAILY",
      OHLC: "close",
      CALCULATIONS: ["MEAN", "STDDEV(annualized=True)"],
    });

    const params = new URL(String(fetchMock.mock.calls[0]![0])).searchParams;
    expect(params.getAll("RANGE")).toEqual(["2023-07-01", "2023-08-31"]);
    expect(params.get("SYMBOLS")).toBe("AAPL,MSFT");
    expect(params.get("CALCULATIONS")).toBe("MEAN,STDDEV(annualized=True)");
  });

  it("validates arguments before calling the API", async () => {
    const { call, fetchMock } = toolkitWith(() => jsonResponse({}));

    await expect(
      call("time_series_intraday", { symbol: "IBM", interval: "2min" }),
    ).rejects.toThrow();
    await expect(
      call("earnings_call_transcript", { symbol: "IBM", quarter: "2024-1" }),
    ).rejects.toThrow();
    await expect(call("congress_trades", {})).rejects.toThrow(/symbol or bioguide_id/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the newest maxPoints of a time series and reports what was dropped", async () => {
    const series: Record<string, unknown> = {};
    for (let day = 30; day >= 1; day--) {
      series[`2024-06-${String(day).padStart(2, "0")}`] = { "1. open": String(day) };
    }
    const { call } = toolkitWith(() =>
      jsonResponse({ "Meta Data": { "2. Symbol": "IBM" }, "Time Series (Daily)": series }),
    );

    const result = (await call("time_series_daily", { symbol: "IBM", maxPoints: 3 })) as Record<
      string,
      unknown
    >;

    expect(Object.keys(result["Time Series (Daily)"] as object)).toEqual([
      "2024-06-30",
      "2024-06-29",
      "2024-06-28",
    ]);
    expect(result["Meta Data"]).toEqual({ "2. Symbol": "IBM" });
    expect(result.trimmed).toEqual({ "Time Series (Daily)": { returned: 3, available: 30 } });
  });

  it("trims index data arrays and list-valued fundamentals", async () => {
    const data = Array.from({ length: 8 }, (_, index) => ({ date: `2024-01-0${index + 1}` }));
    const { call } = toolkitWith((url) =>
      url.searchParams.get("function") === "INDEX_DATA"
        ? jsonResponse({ symbol: "DJI", data })
        : jsonResponse({ symbol: "IBM", annualReports: data, quarterlyReports: data }),
    );

    const index = (await call("index_data", {
      symbol: "DJI",
      interval: "daily",
      maxPoints: 2,
    })) as {
      data: unknown[];
    };
    expect(index.data).toHaveLength(2);

    const income = (await call("income_statement", { symbol: "IBM", maxReports: 1 })) as {
      annualReports: unknown[];
      quarterlyReports: unknown[];
    };
    expect(income.annualReports).toHaveLength(1);
    expect(income.quarterlyReports).toHaveLength(1);
  });

  it("parses CSV-only endpoints into columns and rows and trims only the rows", async () => {
    const { call, fetchMock } = toolkitWith(() =>
      csvResponse(
        'symbol,name,exchange\r\nA,"Agilent, Inc.",NYSE\r\nB,"The ""B"" Co",NASDAQ\r\nC,Citi,NYSE\r\n',
      ),
    );

    const all = await call("listing_status", { state: "delisted", date: "2014-07-10" });
    expect(all).toEqual({
      columns: ["symbol", "name", "exchange"],
      rows: [
        { symbol: "A", name: "Agilent, Inc.", exchange: "NYSE" },
        { symbol: "B", name: 'The "B" Co', exchange: "NASDAQ" },
        { symbol: "C", name: "Citi", exchange: "NYSE" },
      ],
    });
    const params = new URL(String(fetchMock.mock.calls[0]![0])).searchParams;
    expect(params.get("state")).toBe("delisted");
    expect(params.get("date")).toBe("2014-07-10");

    const trimmed = (await call("earnings_calendar", { maxRows: 1 })) as {
      columns: string[];
      rows: unknown[];
      trimmed: unknown;
    };
    expect(trimmed.columns).toEqual(["symbol", "name", "exchange"]);
    expect(trimmed.rows).toHaveLength(1);
    expect(trimmed.trimmed).toEqual({ rows: { returned: 1, available: 3 } });
  });

  it("turns Alpha Vantage's 200-OK notices into errors", async () => {
    const bodies = [
      { "Error Message": "Invalid API call. Please retry or visit the documentation." },
      {
        Note: "Thank you for using Alpha Vantage! Our standard API rate limit is 25 requests per day.",
      },
      { Information: "This is a premium endpoint. Please subscribe to a premium plan." },
    ];

    for (const body of bodies) {
      const { call } = toolkitWith(() => jsonResponse(body));
      const message = Object.values(body)[0]!;
      await expect(call("global_quote", { symbol: "IBM" })).rejects.toThrow(
        new RegExp(`Alpha Vantage (error|notice): ${message.slice(0, 20)}`),
      );
    }
  });

  it("scrubs the API key from HTTP errors and never returns it in results", async () => {
    const failing = toolkitWith(
      (url) =>
        new Response(`bad request for ${url.toString()}`, {
          status: 400,
          statusText: "Bad Request",
        }),
    );
    const failure = await failing
      .call("global_quote", { symbol: "IBM" })
      .catch((error: Error) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toMatch(/400/);
    expect((failure as Error).message).not.toContain(API_KEY);

    const echoing = toolkitWith((url) =>
      jsonResponse({ Symbol: "IBM", echoedUrl: url.toString(), key: API_KEY }),
    );
    const result = await echoing.call("overview", { symbol: "IBM" });
    expect(JSON.stringify(result)).not.toContain(API_KEY);

    const thrown = toolkitWith(() => {
      throw new Error(`connect failed for apikey=${API_KEY}`);
    });
    const networkFailure = await thrown
      .call("overview", { symbol: "IBM" })
      .catch((error: Error) => error);
    expect((networkFailure as Error).message).toMatch(/connect failed/);
    expect((networkFailure as Error).message).not.toContain(API_KEY);
  });

  it("bounds oversized responses to maxChars by halving the largest list", async () => {
    const feed = Array.from({ length: 400 }, (_, index) => ({
      title: `Headline ${index}`,
      summary: "x".repeat(200),
    }));
    const { call } = toolkitWith(() => jsonResponse({ items: "400", feed }), { maxChars: 5_000 });

    const result = (await call("news_sentiment", { maxItems: 400 })) as {
      feed: { title: string }[];
      truncated?: boolean;
    };

    expect(JSON.stringify(result).length).toBeLessThanOrEqual(5_000);
    expect(result.truncated).toBe(true);
    expect(result.feed[0]!.title).toBe("Headline 0");
    expect(result.feed.length).toBeLessThan(400);
  });

  it("never strips fields from a single report when bounding; it drops older reports instead", async () => {
    const report = (year: number) =>
      Object.fromEntries([
        ["fiscalDateEnding", `${year}-12-31`],
        ...Array.from({ length: 40 }, (_, field) => [`field${field}`, "1234567890"]),
      ]);
    const reports = Array.from({ length: 12 }, (_, index) => report(2025 - index));
    const { call } = toolkitWith(
      () => jsonResponse({ symbol: "IBM", annualReports: reports, quarterlyReports: reports }),
      { maxChars: 4_000 },
    );

    const result = (await call("income_statement", { symbol: "IBM", maxReports: 12 })) as {
      annualReports: Record<string, string>[];
      quarterlyReports: Record<string, string>[];
      truncated?: boolean;
    };

    expect(JSON.stringify(result).length).toBeLessThanOrEqual(4_000);
    expect(result.truncated).toBe(true);
    expect(result.annualReports[0]!.fiscalDateEnding).toBe("2025-12-31");

    for (const kept of [...result.annualReports, ...result.quarterlyReports]) {
      expect(Object.keys(kept)).toHaveLength(41);
    }
  });

  it("rejects 200 bodies that are neither JSON nor CSV instead of returning an empty table", async () => {
    const html = toolkitWith(() => new Response("<html><body>Bad gateway</body></html>"));
    await expect(html.call("listing_status")).rejects.toThrow(/unexpected response/);

    const text = toolkitWith(() => new Response("Service temporarily unavailable"));
    await expect(text.call("listing_status")).rejects.toThrow(/unexpected response/);

    const commaText = toolkitWith(() => new Response("Sorry, the service is down, try later"));
    await expect(commaText.call("listing_status")).rejects.toThrow(/unexpected response/);
  });

  it("trims the index catalog map and still trims lists if the shape ever nests them", async () => {
    const map = toolkitWith(() => jsonResponse({ DJI: "Dow", SPX: "S&P", COMP: "Nasdaq" }));
    expect(await map.call("index_catalog", { maxItems: 2 })).toEqual({
      catalog: { DJI: "Dow", SPX: "S&P" },
      trimmed: { catalog: { returned: 2, available: 3 } },
    });

    const nested = toolkitWith(() =>
      jsonResponse({ updated: "2024-01-01", data: [{ symbol: "A" }, { symbol: "B" }] }),
    );
    expect(await nested.call("index_catalog", { maxItems: 1 })).toEqual({
      updated: "2024-01-01",
      data: [{ symbol: "A" }],
      trimmed: { data: { returned: 1, available: 2 } },
    });
  });

  it("enforces request timeouts and the network byte cap", async () => {
    const hanging = toolkitWith(() => new Promise<Response>(() => undefined), { timeoutMs: 20 });
    await expect(hanging.call("market_status")).rejects.toThrow(/timed out/);

    const big = toolkitWith(() => new Response("x".repeat(5_000)), { maxBytes: 1_000 });
    await expect(big.call("market_status")).rejects.toThrow(/exceeded 1000 bytes/);
  });

  it("applies ToolkitOptions: include, exclude, prefix, requiresApproval, and instructions", () => {
    const base = { apiKey: API_KEY, fetch: vi.fn<typeof fetch>() };

    const included = alphaVantage({
      ...base,
      include: ["overview", "global_quote"],
      prefix: "av_",
    });
    expect(included.tools.map((tool) => tool.name)).toEqual(["av_global_quote", "av_overview"]);

    const excluded = alphaVantage({ ...base, exclude: ["historical_options"] });
    expect(excluded.tools.map((tool) => tool.name)).not.toContain("historical_options");

    const gated = alphaVantage({ ...base, include: ["overview"], requiresApproval: true });
    expect(gated.tools[0]!.requiresApproval).toBe(true);

    expect(alphaVantage({ ...base, instructions: false }).instructions).toBeUndefined();
    expect(alphaVantage({ ...base, instructions: "Custom." }).instructions).toBe("Custom.");
    expect(() => alphaVantage({ ...base, include: ["nope"] })).toThrow(/Unknown tool/);
  });

  it("rejects an empty API key and a non-http baseUrl", () => {
    expect(() => alphaVantage({ apiKey: "  " })).toThrow(/apiKey/);
    expect(() => alphaVantage({ apiKey: API_KEY, baseUrl: "ftp://example.com" })).toThrow(
      /protocol/,
    );
  });
});

describe("createAlphaVantageClient", () => {
  it("never lets callers override the configured apikey", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ ok: true }));
    const client = createAlphaVantageClient({ apiKey: API_KEY, fetch: fetchMock });

    await client.request({ function: "OVERVIEW", symbol: "IBM", apikey: "attacker" });

    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.origin).toBe("https://www.alphavantage.co");
    expect(url.searchParams.getAll("apikey")).toEqual([API_KEY]);
  });
});
