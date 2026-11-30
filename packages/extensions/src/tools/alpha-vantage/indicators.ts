import type { AnyTool } from "@anvia/core/tool";
import { z } from "zod";
import type { AlphaVantageClient, AlphaVantageParams } from "./client";
import {
  defineAlphaVantageTool,
  limitSeries,
  maxPointsParam,
} from "./shared";

const INTERVALS = [
  "1min",
  "5min",
  "15min",
  "30min",
  "60min",
  "daily",
  "weekly",
  "monthly",
] as const;
const INTRADAY_INTERVALS = ["1min", "5min", "15min", "30min", "60min"] as const;
const SERIES_TYPES = ["close", "open", "high", "low"] as const;

const MA_TYPES =
  "0 = Simple Moving Average (SMA), 1 = Exponential Moving Average (EMA), 2 = Weighted Moving Average (WMA), 3 = Double Exponential Moving Average (DEMA), 4 = Triple Exponential Moving Average (TEMA), 5 = Triangular Moving Average (TRIMA), 6 = T3 Moving Average, 7 = Kaufman Adaptive Moving Average (KAMA), 8 = MESA Adaptive Moving Average (MAMA)";

/**
 * One indicator parameter from the Alpha Vantage docs.
 * - `period`: required positive integer `time_period`.
 * - `series`: required `series_type`.
 * - `int`/`float`: optional positive number; the server applies `default` when omitted.
 * - `matype`: optional moving-average type, integers 0-8.
 */
type ParamSpec =
  | { name: "time_period"; kind: "period" }
  | { name: "series_type"; kind: "series" }
  | { name: string; kind: "int" | "float"; default: number; describe: string }
  | { name: string; kind: "matype"; default: 0; describe: string };

type IndicatorSpec = {
  /** Alpha Vantage `function` value. */
  function: string;
  /** Docs title, e.g. "simple moving average". */
  title: string;
  params: readonly ParamSpec[];
  /** Supported intervals; VWAP is intraday only. */
  intervals?: readonly [string, ...string[]];
  note?: string;
};

const period: ParamSpec = { name: "time_period", kind: "period" };
const series: ParamSpec = { name: "series_type", kind: "series" };
const int = (name: string, defaultValue: number, describe: string): ParamSpec => ({
  name,
  kind: "int",
  default: defaultValue,
  describe,
});
const float = (name: string, defaultValue: number, describe: string): ParamSpec => ({
  name,
  kind: "float",
  default: defaultValue,
  describe,
});
const maType = (name: string, describe: string): ParamSpec => ({
  name,
  kind: "matype",
  default: 0,
  describe,
});

const FAST_PERIOD = int("fastperiod", 12, "The fast period.");
const SLOW_PERIOD = int("slowperiod", 26, "The slow period.");
const FASTK_PERIOD = int("fastkperiod", 5, "The time period of the fastk moving average.");
const FASTD_PERIOD = int("fastdperiod", 3, "The time period of the fastd moving average.");

const INDICATORS: readonly IndicatorSpec[] = [
  { function: "SMA", title: "simple moving average (SMA)", params: [period, series] },
  { function: "EMA", title: "exponential moving average (EMA)", params: [period, series] },
  { function: "WMA", title: "weighted moving average (WMA)", params: [period, series] },
  { function: "DEMA", title: "double exponential moving average (DEMA)", params: [period, series] },
  { function: "TEMA", title: "triple exponential moving average (TEMA)", params: [period, series] },
  { function: "TRIMA", title: "triangular moving average (TRIMA)", params: [period, series] },
  { function: "KAMA", title: "Kaufman adaptive moving average (KAMA)", params: [period, series] },
  {
    function: "MAMA",
    title: "MESA adaptive moving average (MAMA)",
    params: [
      series,
      float("fastlimit", 0.01, "Positive floats are accepted."),
      float("slowlimit", 0.01, "Positive floats are accepted."),
    ],
  },
  {
    function: "VWAP",
    title: "volume weighted average price (VWAP) for the intraday time series",
    params: [],
    intervals: INTRADAY_INTERVALS,
  },
  { function: "T3", title: "Tilson moving average (T3)", params: [period, series] },
  {
    function: "MACD",
    title: "moving average convergence / divergence (MACD)",
    params: [series, FAST_PERIOD, SLOW_PERIOD, int("signalperiod", 9, "The signal period.")],
  },
  {
    function: "MACDEXT",
    title:
      "moving average convergence / divergence (MACDEXT) with controllable moving average type",
    params: [
      series,
      FAST_PERIOD,
      SLOW_PERIOD,
      int("signalperiod", 9, "The signal period."),
      maType("fastmatype", "Moving average type for the faster moving average."),
      maType("slowmatype", "Moving average type for the slower moving average."),
      maType("signalmatype", "Moving average type for the signal moving average."),
    ],
  },
  {
    function: "STOCH",
    title: "stochastic oscillator (STOCH)",
    params: [
      FASTK_PERIOD,
      int("slowkperiod", 3, "The time period of the slowk moving average."),
      int("slowdperiod", 3, "The time period of the slowd moving average."),
      maType("slowkmatype", "Moving average type for the slowk moving average."),
      maType("slowdmatype", "Moving average type for the slowd moving average."),
    ],
  },
  {
    function: "STOCHF",
    title: "stochastic fast (STOCHF)",
    params: [
      FASTK_PERIOD,
      FASTD_PERIOD,
      maType("fastdmatype", "Moving average type for the fastd moving average."),
    ],
  },
  { function: "RSI", title: "relative strength index (RSI)", params: [period, series] },
  {
    function: "STOCHRSI",
    title: "stochastic relative strength index (STOCHRSI)",
    params: [
      period,
      series,
      FASTK_PERIOD,
      FASTD_PERIOD,
      maType("fastdmatype", "Moving average type for the fastd moving average."),
    ],
  },
  { function: "WILLR", title: "Williams' %R (WILLR)", params: [period] },
  { function: "ADX", title: "average directional movement index (ADX)", params: [period] },
  { function: "ADXR", title: "average directional movement index rating (ADXR)", params: [period] },
  {
    function: "APO",
    title: "absolute price oscillator (APO)",
    params: [series, FAST_PERIOD, SLOW_PERIOD, maType("matype", "Moving average type.")],
  },
  {
    function: "PPO",
    title: "percentage price oscillator (PPO)",
    params: [series, FAST_PERIOD, SLOW_PERIOD, maType("matype", "Moving average type.")],
  },
  { function: "MOM", title: "momentum (MOM)", params: [period, series] },
  { function: "BOP", title: "balance of power (BOP)", params: [] },
  { function: "CCI", title: "commodity channel index (CCI)", params: [period] },
  { function: "CMO", title: "Chande momentum oscillator (CMO)", params: [period, series] },
  { function: "ROC", title: "rate of change (ROC)", params: [period, series] },
  { function: "ROCR", title: "rate of change ratio (ROCR)", params: [period, series] },
  { function: "AROON", title: "Aroon (AROON)", params: [period] },
  { function: "AROONOSC", title: "Aroon oscillator (AROONOSC)", params: [period] },
  { function: "MFI", title: "money flow index (MFI)", params: [period] },
  {
    function: "TRIX",
    title: "1-day rate of change of a triple smooth exponential moving average (TRIX)",
    params: [period, series],
  },
  {
    function: "ULTOSC",
    title: "ultimate oscillator (ULTOSC)",
    params: [
      int("timeperiod1", 7, "The first time period for the indicator."),
      int("timeperiod2", 14, "The second time period for the indicator."),
      int("timeperiod3", 28, "The third time period for the indicator."),
    ],
  },
  { function: "DX", title: "directional movement index (DX)", params: [period] },
  { function: "MINUS_DI", title: "minus directional indicator (MINUS_DI)", params: [period] },
  { function: "PLUS_DI", title: "plus directional indicator (PLUS_DI)", params: [period] },
  { function: "MINUS_DM", title: "minus directional movement (MINUS_DM)", params: [period] },
  { function: "PLUS_DM", title: "plus directional movement (PLUS_DM)", params: [period] },
  {
    function: "BBANDS",
    title: "Bollinger bands (BBANDS)",
    params: [
      period,
      series,
      int("nbdevup", 2, "The standard deviation multiplier of the upper band."),
      int("nbdevdn", 2, "The standard deviation multiplier of the lower band."),
      maType("matype", "Moving average type of the time series."),
    ],
  },
  {
    function: "MIDPOINT",
    title: "midpoint (MIDPOINT), (highest value + lowest value)/2",
    params: [period, series],
  },
  {
    function: "MIDPRICE",
    title: "midpoint price (MIDPRICE), (highest high + lowest low)/2",
    params: [period],
  },
  {
    function: "SAR",
    title: "parabolic SAR (SAR)",
    params: [
      float("acceleration", 0.01, "The acceleration factor. Positive floats are accepted."),
      float("maximum", 0.2, "The acceleration factor maximum value. Positive floats are accepted."),
    ],
  },
  { function: "TRANGE", title: "true range (TRANGE)", params: [] },
  { function: "ATR", title: "average true range (ATR)", params: [period] },
  { function: "NATR", title: "normalized average true range (NATR)", params: [period] },
  { function: "AD", title: "Chaikin A/D line (AD)", params: [] },
  {
    function: "ADOSC",
    title: "Chaikin A/D oscillator (ADOSC)",
    params: [
      int("fastperiod", 3, "The time period of the fast EMA."),
      int("slowperiod", 10, "The time period of the slow EMA."),
    ],
  },
  { function: "OBV", title: "on balance volume (OBV)", params: [] },
  {
    function: "HT_TRENDLINE",
    title: "Hilbert transform, instantaneous trendline (HT_TRENDLINE)",
    params: [series],
  },
  { function: "HT_SINE", title: "Hilbert transform, sine wave (HT_SINE)", params: [series] },
  {
    function: "HT_TRENDMODE",
    title: "Hilbert transform, trend vs cycle mode (HT_TRENDMODE)",
    params: [series],
  },
  {
    function: "HT_DCPERIOD",
    title: "Hilbert transform, dominant cycle period (HT_DCPERIOD)",
    params: [series],
  },
  {
    function: "HT_DCPHASE",
    title: "Hilbert transform, dominant cycle phase (HT_DCPHASE)",
    params: [series],
  },
  {
    function: "HT_PHASOR",
    title: "Hilbert transform, phasor components (HT_PHASOR)",
    params: [series],
  },
];

const SYMBOL = z.string().min(1).describe("The ticker symbol, e.g. IBM.");

const MONTH = z
  .string()
  .regex(/^\d{4}-\d{2}$/, "Use YYYY-MM.")
  .optional()
  .describe(
    "Return indicator values for one specific month in history (YYYY-MM, e.g. 2009-01). By default the length of the underlying time series is used.",
  );

const ENTITLEMENT = z
  .enum(["realtime", "delayed"])
  .optional()
  .describe(
    "Data freshness. Unset returns historical data; realtime returns realtime data during the US trading day; delayed returns 15-minute delayed data.",
  );

function paramSchema(spec: ParamSpec, fn: string): z.ZodType {
  switch (spec.kind) {
    case "period":
      return z
        .number()
        .int()
        .positive()
        .describe(
          `Number of data points used to calculate each ${fn} value. Positive integers are accepted (e.g. 60, 200).`,
        );
    case "series":
      return z.enum(SERIES_TYPES).describe("The desired price type in the time series.");
    case "int":
      return z
        .number()
        .int()
        .positive()
        .optional()
        .describe(`${spec.describe} Positive integers are accepted. By default, ${spec.default}.`);
    case "float":
      return z
        .number()
        .positive()
        .optional()
        .describe(`${spec.describe} Positive floats are accepted. By default, ${spec.default}.`);
    case "matype":
      return z
        .number()
        .int()
        .min(0)
        .max(8)
        .optional()
        .describe(`${spec.describe} Integers 0-8: ${MA_TYPES}. By default, ${spec.default}.`);
  }
}

function indicatorShape(spec: IndicatorSpec): z.ZodRawShape {
  const intervals = spec.intervals ?? INTERVALS;

  return {
    symbol: SYMBOL,
    interval: z
      .enum(intervals)
      .describe(`Time interval between two data points: ${intervals.join(", ")}.`),
    month: MONTH,
    ...Object.fromEntries(
      spec.params.map((param) => [param.name, paramSchema(param, spec.function)]),
    ),
    entitlement: ENTITLEMENT,
    maxPoints: maxPointsParam,
  };
}

/** Every Alpha Vantage technical indicator, generated from the table above. */
export function technicalIndicatorTools(client: AlphaVantageClient): AnyTool[] {
  return INDICATORS.map((spec) =>
    defineAlphaVantageTool(client, {
      name: spec.function.toLowerCase(),
      function: spec.function,
      description: `Alpha Vantage ${spec.function}: ${spec.title} values.`,
      inputSchema: z.object(indicatorShape(spec)),
      params: (a) => {
        const { maxPoints: _dropped, ...params } = a as Record<string, unknown>;
        return params as AlphaVantageParams;
      },
      shape: (body, a) => limitSeries(body, a.maxPoints as number | undefined),
    }),
  );
}
