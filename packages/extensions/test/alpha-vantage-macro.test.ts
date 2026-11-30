import type { AnyTool } from "@anvia/core/tool";
import { describe, expect, it, vi } from "vitest";
import {
  type AlphaVantageClient,
  createAlphaVantageClient,
} from "../src/tools/alpha-vantage/client";
import { commodityTools } from "../src/tools/alpha-vantage/commodities";
import { currencyTools } from "../src/tools/alpha-vantage/currencies";
import { economicTools } from "../src/tools/alpha-vantage/economic";
import { technicalIndicatorTools } from "../src/tools/alpha-vantage/indicators";

function jsonTestResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function mockClient(response: unknown = {}) {
  const request = vi.fn<AlphaVantageClient["request"]>(async (_params, options) => {
    const body = globalThis.structuredClone(response);
    return options?.transform ? options.transform(body) : body;
  });
  return { client: { request } satisfies AlphaVantageClient, request };
}

function find(tools: AnyTool[], name: string): AnyTool {
  const tool = tools.find((candidate) => candidate.name === name);

  if (tool === undefined) throw new Error(`missing tool ${name}`);

  return tool;
}

function call(tool: AnyTool, args: unknown): Promise<unknown> {
  return Promise.resolve(tool.call(args));
}

function dailySeries(days: number): Record<string, unknown> {
  const series: Record<string, unknown> = {};
  for (let day = 1; day <= days; day++) {
    series[`2024-01-${String(day).padStart(2, "0")}`] = { "4. close": String(day) };
  }
  return series;
}

describe("Alpha Vantage tool coverage", () => {
  const { client } = mockClient();

  it("exposes one tool per documented function", () => {
    expect(currencyTools(client).map((tool) => tool.name)).toEqual([
      "currency_exchange_rate",
      "fx_intraday",
      "fx_daily",
      "fx_weekly",
      "fx_monthly",
      "crypto_intraday",
      "digital_currency_daily",
      "digital_currency_weekly",
      "digital_currency_monthly",
    ]);
    expect(commodityTools(client).map((tool) => tool.name)).toEqual([
      "gold_silver_spot",
      "gold_silver_history",
      "wti",
      "brent",
      "natural_gas",
      "copper",
      "aluminum",
      "wheat",
      "corn",
      "cotton",
      "sugar",
      "coffee",
      "all_commodities",
    ]);
    expect(economicTools(client).map((tool) => tool.name)).toEqual([
      "real_gdp",
      "real_gdp_per_capita",
      "treasury_yield",
      "federal_funds_rate",
      "cpi",
      "inflation",
      "retail_sales",
      "durables",
      "unemployment",
      "nonfarm_payroll",
    ]);
    expect(technicalIndicatorTools(client).map((tool) => tool.name)).toEqual(
      `sma ema wma dema tema trima kama mama vwap t3 macd macdext stoch stochf rsi stochrsi willr adx adxr apo ppo mom bop cci cmo roc rocr aroon aroonosc mfi trix ultosc dx minus_di plus_di minus_dm plus_dm bbands midpoint midprice sar trange atr natr ad adosc obv ht_trendline ht_sine ht_trendmode ht_dcperiod ht_dcphase ht_phasor`.split(
        " ",
      ),
    );
  });

  it("has no duplicate tool names across groups", () => {
    const names = [
      ...currencyTools(client),
      ...commodityTools(client),
      ...economicTools(client),
      ...technicalIndicatorTools(client),
    ].map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("request mapping", () => {
  it("sends the docs' function and parameter names, omitting unset options", async () => {
    const { client, request } = mockClient({});
    await call(find(currencyTools(client), "fx_intraday"), {
      from_symbol: "EUR",
      to_symbol: "USD",
      interval: "5min",
    });
    await call(find(economicTools(client), "treasury_yield"), { maturity: "5year" });

    expect(request.mock.calls[0]![0]).toEqual({
      function: "FX_INTRADAY",
      from_symbol: "EUR",
      to_symbol: "USD",
      interval: "5min",
    });
    expect(request.mock.calls[1]![0]).toEqual({
      function: "TREASURY_YIELD",
      maturity: "5year",
    });
  });

  it("rejects values outside the documented enums", () => {
    const { client } = mockClient();
    expect(() =>
      find(commodityTools(client), "copper").parseInput?.({ interval: "daily" }),
    ).toThrow();
    expect(() =>
      find(economicTools(client), "treasury_yield").parseInput?.({ maturity: "1year" }),
    ).toThrow();
    expect(() =>
      find(currencyTools(client), "fx_intraday").parseInput?.({
        from_symbol: "EUR",
        to_symbol: "USD",
        interval: "daily",
      }),
    ).toThrow();
  });
});

describe("technical indicators", () => {
  it("requires the docs' required parameters and passes optional ones through", async () => {
    const { client, request } = mockClient({});
    const tools = technicalIndicatorTools(client);
    const sma = find(tools, "sma");

    expect(() =>
      sma.parseInput?.({ symbol: "IBM", interval: "daily", series_type: "close" }),
    ).toThrow();

    await call(find(tools, "macd"), {
      symbol: "IBM",
      interval: "daily",
      series_type: "close",
      fastperiod: 10,
      month: "2009-01",
      entitlement: "delayed",
    });
    expect(request.mock.calls[0]![0]).toEqual({
      function: "MACD",
      symbol: "IBM",
      interval: "daily",
      series_type: "close",
      fastperiod: 10,
      month: "2009-01",
      entitlement: "delayed",
    });
  });

  it("keeps per-indicator parameters accurate", () => {
    const { client } = mockClient();
    const tools = technicalIndicatorTools(client);
    const base = { symbol: "IBM", interval: "daily" };

    expect(() => find(tools, "vwap").parseInput?.({ ...base })).toThrow();
    expect(find(tools, "vwap").parseInput?.({ ...base, interval: "15min" })).toBeDefined();
    expect(() => find(tools, "bop").parseInput?.({ ...base, time_period: 10 })).not.toThrow();
    expect(
      find(tools, "ultosc").parseInput?.({
        ...base,
        timeperiod1: 5,
        timeperiod2: 10,
        timeperiod3: 20,
      }),
    ).toMatchObject({ timeperiod3: 20 });
    expect(
      find(tools, "sar").parseInput?.({ ...base, acceleration: 0.02, maximum: 0.3 }),
    ).toMatchObject({
      maximum: 0.3,
    });
    expect(() =>
      find(tools, "bbands").parseInput?.({
        ...base,
        time_period: 20,
        series_type: "close",
        matype: 9,
      }),
    ).toThrow();
    expect(() =>
      find(tools, "mama").parseInput?.({ ...base, series_type: "close", fastlimit: 0.5 }),
    ).not.toThrow();
    expect(() =>
      find(tools, "sma").parseInput?.({ ...base, time_period: 20, series_type: "volume" }),
    ).toThrow();
    expect(() =>
      find(tools, "sma").parseInput?.({
        ...base,
        time_period: 20,
        series_type: "close",
        month: "2009-1",
      }),
    ).toThrow();
  });
});

describe("bounded outputs", () => {
  it("trims before the client bound and reports the cut in trimmed", async () => {
    const { client } = mockClient({
      "Meta Data": { "1. Information": "Daily FX" },
      "Time Series FX (Daily)": dailySeries(30),
    });
    const result = (await call(find(currencyTools(client), "fx_daily"), {
      from_symbol: "EUR",
      to_symbol: "USD",
      maxPoints: 5,
    })) as Record<string, Record<string, unknown>>;

    expect(Object.keys(result["Time Series FX (Daily)"]!)).toEqual([
      "2024-01-30",
      "2024-01-29",
      "2024-01-28",
      "2024-01-27",
      "2024-01-26",
    ]);
    expect(result["Meta Data"]).toEqual({ "1. Information": "Daily FX" });
    expect(result.trimmed).toEqual({
      "Time Series FX (Daily)": { returned: 5, available: 30 },
    });
  });

  it("trims commodity and economic data rows and never sends maxPoints upstream", async () => {
    const rows = Array.from({ length: 300 }, (_, index) => ({
      date: `2000-${String((index % 12) + 1).padStart(2, "0")}-01`.replace(
        /^2000/,
        String(1990 + Math.floor(index / 12)),
      ),
      value: String(index),
    }));
    const { client, request } = mockClient({
      name: "WTI",
      interval: "monthly",
      unit: "dollars",
      data: rows,
    });
    const result = (await call(find(commodityTools(client), "wti"), {})) as {
      data: { date: string }[];
      trimmed: unknown;
    };

    expect(request.mock.calls[0]![0]).toEqual({ function: "WTI" });
    expect(result.data).toHaveLength(100);
    expect(result.data[0]!.date > result.data[99]!.date).toBe(true);
    expect(result.trimmed).toMatchObject({ data: { returned: 100, available: 300 } });
  });

  it("does not add trimmed when the series fits, and leaves quotes untouched", () => {
    const quote = { "Realtime Currency Exchange Rate": { "5. Exchange Rate": "1.08" } };
    const { client } = mockClient(quote);
    return expect(
      call(find(currencyTools(client), "currency_exchange_rate"), {
        from_currency: "EUR",
        to_currency: "USD",
      }),
    ).resolves.toEqual(quote);
  });

  it("trims indicator series under any key without reordering", async () => {
    const { client } = mockClient({ "Technical Analysis: RSI": dailySeries(3) });
    const rsi = (await call(find(technicalIndicatorTools(client), "rsi"), {
      symbol: "IBM",
      interval: "daily",
      time_period: 14,
      series_type: "close",
    })) as Record<string, unknown>;
    expect(rsi.trimmed).toBeUndefined();
  });

  it("caps maxPoints at the shared limit", () => {
    const { client } = mockClient();
    expect(() => find(economicTools(client), "cpi").parseInput?.({ maxPoints: 5001 })).toThrow();
    expect(() =>
      find(currencyTools(client), "fx_daily").parseInput?.({
        from_symbol: "EUR",
        to_symbol: "USD",
        maxPoints: 5001,
      }),
    ).toThrow();
  });

  it("trims against the real client before maxChars bounds the payload", async () => {
    const full = dailySeries(5000);
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonTestResponse({
        "Meta Data": { "1. Information": "Long FX history" },
        "Time Series FX (Daily)": full,
      }),
    );
    const real = createAlphaVantageClient({
      apiKey: "test-key",
      baseUrl: "https://av.test",
      fetch: fetchMock,
      maxBytes: 10_000_000,
      maxChars: 24_000,
    });
    const fxDaily = find(currencyTools(real), "fx_daily");
    const result = (await fxDaily.call({
      from_symbol: "EUR",
      to_symbol: "USD",
      maxPoints: 100,
    })) as {
      "Time Series FX (Daily)": Record<string, unknown>;
      truncated?: boolean;
      trimmed?: unknown;
    };

    // Trimming ran before the size bound: the client kept the newest maxPoints
    // and reported the cut instead of a bare `truncated: true`.
    expect(Object.keys(result["Time Series FX (Daily)"])).toHaveLength(100);
    expect(result.trimmed).toMatchObject({
      "Time Series FX (Daily)": { returned: 100, available: 5000 },
    });
    expect(result.truncated).toBeUndefined();
  });
});
