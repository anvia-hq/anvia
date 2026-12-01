import { describe, expect, it, vi } from "vitest";
import type { ResponseLimits } from "../src/tools/twelve-data/bound";
import type { TwelveDataClient } from "../src/tools/twelve-data/client";
import { technicalIndicatorTools } from "../src/tools/twelve-data/technical-indicators";

const limits: ResponseLimits = { maxPoints: 100, maxPointsLimit: 1_000, maxChars: 40_000 };

const DOCUMENTED_INDICATORS = [
  "bbands",
  "dema",
  "ema",
  "ht_trendline",
  "ichimoku",
  "kama",
  "keltner",
  "ma",
  "mama",
  "mcginley_dynamic",
  "midpoint",
  "midprice",
  "pivot_points_hl",
  "sar",
  "sarext",
  "sma",
  "t3ma",
  "tema",
  "trima",
  "vwap",
  "wma",
  "adx",
  "adxr",
  "apo",
  "aroon",
  "aroonosc",
  "bop",
  "cci",
  "cmo",
  "coppock",
  "crsi",
  "dpo",
  "dx",
  "kst",
  "macd",
  "macd_slope",
  "macdext",
  "mfi",
  "minus_di",
  "minus_dm",
  "mom",
  "percent_b",
  "plus_di",
  "plus_dm",
  "ppo",
  "roc",
  "rocp",
  "rocr",
  "rocr100",
  "rsi",
  "stoch",
  "stochf",
  "stochrsi",
  "ultosc",
  "willr",
  "ad",
  "adosc",
  "obv",
  "rvol",
  "atr",
  "natr",
  "supertrend",
  "supertrend_heikinashicandles",
  "trange",
  "add",
  "avg",
  "avgprice",
  "ceil",
  "div",
  "exp",
  "floor",
  "heikinashicandles",
  "hlc3",
  "ln",
  "log10",
  "medprice",
  "mult",
  "sqrt",
  "sub",
  "sum",
  "typprice",
  "wclprice",
  "ht_dcperiod",
  "ht_dcphase",
  "ht_phasor",
  "ht_sine",
  "ht_trendmode",
  "beta",
  "correl",
  "linearreg",
  "linearregangle",
  "linearregintercept",
  "linearregslope",
  "max",
  "maxindex",
  "min",
  "minindex",
  "minmax",
  "minmaxindex",
  "stddev",
  "tsf",
  "var",
];

function setup(response: unknown = { meta: {}, values: [], status: "ok" }) {
  const request = vi.fn<TwelveDataClient["request"]>(async () => response);
  const tools = technicalIndicatorTools({ request }, limits);
  const tool = (name: string) => {
    const found = tools.find((candidate) => candidate.name === name);

    if (found === undefined) throw new Error(`missing tool ${name}`);

    return found;
  };

  return { request, tools, tool };
}

describe("technicalIndicatorTools", () => {
  it("registers one tool for every documented technical indicator endpoint", () => {
    const { tools } = setup();

    expect(tools.map((tool) => tool.name).sort()).toEqual([...DOCUMENTED_INDICATORS].sort());
  });

  it("sends the indicator's own parameters to its endpoint and drops local options", async () => {
    const { request, tool } = setup();

    await tool("macdext").call({
      symbol: "AAPL",
      interval: "1day",
      fast_ma_type: "EMA",
      signal_period: 5,
      outputsize: 10,
      maxPoints: 5,
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toBe("/macdext");
    expect(request.mock.calls[0]?.[1]).toEqual({
      symbol: "AAPL",
      interval: "1day",
      fast_ma_type: "EMA",
      signal_period: 5,
      outputsize: 10,
    });
  });

  it("accepts any single instrument identifier but requires one", async () => {
    const { request, tool } = setup();

    await tool("rsi").call({ isin: "US0378331005", interval: "1h" });
    expect(request.mock.calls[0]?.[1]).toEqual({ isin: "US0378331005", interval: "1h" });

    await expect(tool("rsi").call({ interval: "1h" })).rejects.toThrow(
      /symbol, figi, isin or cusip/,
    );
  });

  it.each([
    ["time_period above the documented 800", { time_period: 801 }],
    ["a moving average type the docs do not list", { time_period: 9, ma_type: "HMA" }],
    ["an interval the docs do not list", { interval: "3min" }],
  ])("rejects %s before calling the API", async (_label, extra) => {
    const { request, tool } = setup();

    await expect(
      Promise.resolve().then(() =>
        tool("bbands").call({ symbol: "AAPL", interval: "1day", ...extra }),
      ),
    ).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it("only accepts the series types each indicator documents", async () => {
    const { tool } = setup();
    const base = { symbol: "AAPL", interval: "1day" };

    await expect(
      Promise.resolve().then(() => tool("stochrsi").call({ ...base, series_type: "volume" })),
    ).rejects.toThrow();
    await expect(tool("rsi").call({ ...base, series_type: "volume" })).resolves.toBeDefined();
  });

  it("shortens long value series and says so", async () => {
    const values = Array.from({ length: 250 }, (_, index) => ({
      datetime: `2024-01-${index}`,
      rsi: String(index),
    }));
    const { tool } = setup({ meta: { symbol: "AAPL" }, values, status: "ok" });

    const result = (await tool("rsi").call({
      symbol: "AAPL",
      interval: "1day",
      outputsize: 250,
      maxPoints: 40,
    })) as { values: { rsi: string }[]; truncated: unknown[] };

    expect(result.values).toHaveLength(40);
    expect(result.values[0]?.rsi).toBe("0");
    expect(result.truncated).toEqual([{ path: "values", total: 250, returned: 40 }]);
  });

  it("keeps an explicit outputsize above the default maxPoints", async () => {
    const values = Array.from({ length: 250 }, (_, index) => ({ rsi: String(index) }));
    const { tool } = setup({ values });

    const result = (await tool("rsi").call({
      symbol: "AAPL",
      interval: "1day",
      outputsize: 250,
    })) as { values: unknown[] };

    expect(result.values).toHaveLength(250);
  });

  it("halves oversized series so the result fits the character limit", async () => {
    const values = Array.from({ length: 100 }, () => ({ rsi: "x".repeat(1_000) }));
    const { tool } = setup({ values });

    const result = (await tool("rsi").call({ symbol: "AAPL", interval: "1day" })) as {
      values: unknown[];
      truncated: { path: string; total: number }[];
    };

    expect(JSON.stringify(result).length).toBeLessThanOrEqual(40_000);
    expect(result.values.length).toBeLessThan(100);
    expect(result.truncated[0]).toMatchObject({ path: "values", total: 100 });
  });
});
