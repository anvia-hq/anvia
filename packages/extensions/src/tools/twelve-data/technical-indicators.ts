import { type AnyTool, createTool } from "@anvia/core/tool";
import { z } from "zod";
import {
  boundOutput,
  DEFAULT_MAX_POINTS,
  MAX_OUTPUT_CHARS,
  MAX_POINTS_LIMIT,
} from "./bounded-output";
import type { TwelveDataClient, TwelveDataParams } from "./client";

type IndicatorParam = { name: string; schema: z.ZodType };

type IndicatorSpec = {
  name: string;
  title: string;
  group: string;
  params: readonly IndicatorParam[];
};

const INTERVALS = [
  "1min",
  "5min",
  "15min",
  "30min",
  "45min",
  "1h",
  "2h",
  "4h",
  "8h",
  "1day",
  "1week",
  "1month",
] as const;

const SERIES_TYPES = ["close", "open", "high", "low", "volume"] as const;
const PRICE_FIELDS = ["open", "high", "low", "close"] as const;
const MA_TYPES = ["SMA", "EMA", "WMA", "DEMA", "TEMA", "TRIMA", "KAMA", "MAMA", "T3MA"] as const;

const ASSET_TYPES = [
  "American Depositary Receipt",
  "Bond",
  "Bond Fund",
  "Closed-end Fund",
  "Common Stock",
  "Depositary Receipt",
  "Digital Currency",
  "ETF",
  "Exchange-Traded Note",
  "Global Depositary Receipt",
  "Limited Partnership",
  "Mutual Fund",
  "Physical Currency",
  "Preferred Stock",
  "REIT",
  "Right",
  "Structured Product",
  "Trust",
  "Unit",
  "Warrant",
] as const;

const IDENTIFIER_FIELDS = ["symbol", "figi", "isin", "cusip"] as const;

const withDefault = (description: string, fallback: string | number | boolean): string =>
  `${description} (default ${fallback}).`;

const series = (
  name = "series_type",
  fallback = "close",
  values: readonly string[] = SERIES_TYPES,
): IndicatorParam => ({
  name,
  schema: z
    .enum(values as [string, ...string[]])
    .optional()
    .describe(
      withDefault(
        name === "series_type"
          ? "Price type the indicator is calculated on"
          : `Price type used as the ${name.endsWith("1") ? "first" : "second"} input of the indicator`,
        fallback,
      ),
    ),
});

const maType = (name: string, description: string): IndicatorParam => ({
  name,
  schema: z.enum(MA_TYPES).optional().describe(withDefault(description, "SMA")),
});

const period = (name: string, fallback: number, description: string): IndicatorParam => ({
  name,
  schema: z.number().int().min(1).max(800).optional().describe(withDefault(description, fallback)),
});

const int = (name: string, fallback: number, description: string): IndicatorParam => ({
  name,
  schema: z.number().int().optional().describe(withDefault(description, fallback)),
});

const num = (
  name: string,
  fallback: number,
  description: string,
  min?: number,
): IndicatorParam => ({
  name,
  schema: (min === undefined ? z.number() : z.number().min(min))
    .optional()
    .describe(withDefault(description, fallback)),
});

const flag = (name: string, fallback: boolean, description: string): IndicatorParam => ({
  name,
  schema: z.boolean().optional().describe(withDefault(description, fallback)),
});

const text = (name: string, description: string): IndicatorParam => ({
  name,
  schema: z.string().min(1).optional().describe(`${description}.`),
});

const indicator = (
  name: string,
  title: string,
  group: string,
  params: readonly IndicatorParam[],
): IndicatorSpec => ({ name, title, group, params });

/**
 * Every technical indicator endpoint in the Twelve Data docs, with the parameters each one takes
 * on top of the shared time-series parameters.
 */
const INDICATORS: readonly IndicatorSpec[] = [
  indicator("bbands", "Bollinger bands", "Overlap studies", [
    maType("ma_type", "The type of moving average used"),
    num("sd", 2, "Number of standard deviations. Must be at least `1`", 1),
    series(),
    period("time_period", 20, "Number of periods to average over"),
  ]),
  indicator("dema", "Double exponential moving average", "Overlap studies", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("ema", "Exponential moving average", "Overlap studies", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("ht_trendline", "Hilbert transform instantaneous trendline", "Overlap studies", [
    series(),
  ]),
  indicator("ichimoku", "Ichimoku cloud", "Overlap studies", [
    period(
      "conversion_line_period",
      9,
      "The time period used for generating the conversation line",
    ),
    period("base_line_period", 26, "The time period used for generating the base line"),
    period(
      "leading_span_b_period",
      52,
      "The time period used for generating the leading span B line",
    ),
    period("lagging_span_period", 26, "The time period used for generating the lagging span line"),
    flag("include_ahead_span_period", true, "Indicates whether to include ahead span period"),
  ]),
  indicator("kama", "Kaufman adaptive moving average", "Overlap studies", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("keltner", "Keltner channel", "Overlap studies", [
    period("time_period", 20, "Number of periods to average over"),
    period("atr_time_period", 10, "The time period used for calculating the Average True Range"),
    int("multiplier", 2, "The factor used to adjust the indicator's sensitivity"),
    series(),
    maType("ma_type", "The type of moving average used"),
  ]),
  indicator("ma", "Moving average", "Overlap studies", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
    maType("ma_type", "The type of moving average used"),
  ]),
  indicator("mama", "MESA adaptive moving average", "Overlap studies", [
    series(),
    num("fast_limit", 0.5, "The limit for the fast moving average"),
    num("slow_limit", 0.05, "The limit for the slow moving average"),
  ]),
  indicator("mcginley_dynamic", "McGinley dynamic indicator", "Overlap studies", [
    period("time_period", 14, "Number of periods to average over"),
  ]),
  indicator("midpoint", "Midpoint", "Overlap studies", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("midprice", "Midprice", "Overlap studies", [
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("pivot_points_hl", "Pivot points high low", "Overlap studies", [
    period("time_period", 10, "Number of periods to average over"),
  ]),
  indicator("sar", "Parabolic stop and reverse", "Overlap studies", [
    num("acceleration", 0.02, "The rate of change in the indicator's values"),
    num("maximum", 0.2, "The maximum value considered for the indicator calculation"),
  ]),
  indicator("sarext", "Parabolic stop and reverse extended", "Overlap studies", [
    num("start_value", 0, "The initial value for the indicator calculation"),
    num("offset_on_reverse", 0, "The adjustment applied when the indicator's direction changes"),
    num("acceleration_limit_long", 0.02, "The maximum acceleration value for long positions"),
    num("acceleration_long", 0.02, "The acceleration value for long positions"),
    num("acceleration_max_long", 0.2, "The highest allowed acceleration for long positions"),
    num("acceleration_limit_short", 0.02, "The maximum acceleration value for short positions"),
    num("acceleration_short", 0.02, "The acceleration value for short positions"),
    num("acceleration_max_short", 0.2, "The highest allowed acceleration for short positions"),
  ]),
  indicator("sma", "Simple moving average", "Overlap studies", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("t3ma", "Triple exponential moving average", "Overlap studies", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
    num("v_factor", 0.7, "The factor used to adjust the indicator's volatility"),
  ]),
  indicator("tema", "Triple exponential moving average", "Overlap studies", [
    series(),
    int("time_period", 9, "The time period used for calculation in the indicator. Default is 9"),
  ]),
  indicator("trima", "Triangular moving average", "Overlap studies", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("vwap", "Volume weighted average price", "Overlap studies", [
    num(
      "sd",
      0,
      "The standard deviation applied in the calculation. Must be greater than `0`. Recommended value is `2`. This parameter is only used together with `sd_time_period`",
    ),
    int(
      "sd_time_period",
      0,
      "The time period for the standard deviation calculation. Must be greater than `0`. Recommended value is `9`. This parameter is only used together with `sd`",
    ),
  ]),
  indicator("wma", "Weighted moving average", "Overlap studies", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("adx", "Average directional index", "Momentum indicators", [
    period("time_period", 14, "Number of periods to average over"),
  ]),
  indicator("adxr", "Average directional movement index rating", "Momentum indicators", [
    period("time_period", 14, "Number of periods to average over"),
  ]),
  indicator("apo", "Absolute price oscillator", "Momentum indicators", [
    period("fast_period", 12, "Number of periods for fast moving average"),
    maType("ma_type", "The type of moving average used"),
    series(),
    period("slow_period", 26, "Number of periods for slow moving average"),
  ]),
  indicator("aroon", "Aroon indicator", "Momentum indicators", [
    period("time_period", 14, "Number of periods to average over"),
  ]),
  indicator("aroonosc", "Aroon oscillator", "Momentum indicators", [
    period("time_period", 14, "Number of periods to average over"),
  ]),
  indicator("bop", "Balance of power", "Momentum indicators", []),
  indicator("cci", "Commodity channel index", "Momentum indicators", [
    period("time_period", 20, "Number of periods to average over"),
  ]),
  indicator("cmo", "Chande momentum oscillator", "Momentum indicators", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("coppock", "Coppock curve", "Momentum indicators", [
    period("long_roc_period", 14, "Number of periods for long term rate of change"),
    series(),
    period("short_roc_period", 11, "Number of periods for short term rate of change"),
    period("wma_period", 10, "Number of periods for weighted moving average"),
  ]),
  indicator("crsi", "Connors relative strength index", "Momentum indicators", [
    period("percent_rank_period", 100, "Number of periods used to calculate PercentRank"),
    period("rsi_period", 3, "Number of periods for RSI used to calculate price momentum"),
    series(),
    period("up_down_length", 2, "Number of periods for RSI used to calculate up/down trend"),
  ]),
  indicator("dpo", "Detrended price oscillator", "Momentum indicators", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
    flag("centered", false, "Specifies if there should be a shift to match the current price"),
  ]),
  indicator("dx", "Directional movement index", "Momentum indicators", [
    period("time_period", 14, "Number of periods to average over"),
  ]),
  indicator("kst", "Know sure thing", "Momentum indicators", [
    int("roc_period_1", 10, "The time period for the first Rate of Change calculation"),
    int("roc_period_2", 15, "The time period for the second Rate of Change calculation"),
    int("roc_period_3", 20, "The time period for the third Rate of Change calculation"),
    int("roc_period_4", 30, "The time period for the forth Rate of Change calculation"),
    int("sma_period_1", 10, "The time period for the first Simple Moving Average"),
    int("sma_period_2", 10, "The time period for the second Simple Moving Average"),
    int("sma_period_3", 10, "The time period for the third Simple Moving Average"),
    int("sma_period_4", 15, "The time period for the forth Simple Moving Average"),
    int("signal_period", 9, "The time period used for generating the signal line"),
  ]),
  indicator("macd", "Moving average convergence divergence", "Momentum indicators", [
    series(),
    period("fast_period", 12, "Number of periods for fast moving average"),
    period("slow_period", 26, "Number of periods for slow moving average"),
    int("signal_period", 9, "The time period used for generating the signal line"),
  ]),
  indicator("macd_slope", "Moving average convergence divergence slope", "Momentum indicators", [
    series(),
    period("fast_period", 12, "Number of periods for fast moving average"),
    period("slow_period", 26, "Number of periods for slow moving average"),
    int("signal_period", 9, "The time period used for generating the signal line"),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("macdext", "Moving average convergence divergence extension", "Momentum indicators", [
    series(),
    period("fast_period", 12, "Number of periods for fast moving average"),
    maType("fast_ma_type", "The type of fast moving average used in the calculation"),
    period("slow_period", 26, "Number of periods for slow moving average"),
    maType("slow_ma_type", "The type of slow moving average used in the calculation"),
    int("signal_period", 9, "The time period used for generating the signal line"),
    maType("signal_ma_type", "The type of fast moving average used for generating the signal line"),
  ]),
  indicator("mfi", "Money flow index", "Momentum indicators", [
    period("time_period", 14, "Number of periods to average over"),
  ]),
  indicator("minus_di", "Minus directional indicator", "Momentum indicators", [
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("minus_dm", "Minus directional movement", "Momentum indicators", [
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("mom", "Momentum", "Momentum indicators", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("percent_b", "Percent B", "Momentum indicators", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
    num("sd", 2, "The standard deviation applied in the calculation. Must be at least `1`", 1),
    maType("ma_type", "The type of moving average used"),
  ]),
  indicator("plus_di", "Plus directional indicator", "Momentum indicators", [
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("plus_dm", "Plus directional movement", "Momentum indicators", [
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("ppo", "Percentage price oscillator", "Momentum indicators", [
    series(),
    period("fast_period", 12, "Number of periods for fast moving average"),
    period("slow_period", 26, "Number of periods for slow moving average"),
    maType("ma_type", "The type of moving average used"),
  ]),
  indicator("roc", "Rate of change", "Momentum indicators", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("rocp", "Rate of change percentage", "Momentum indicators", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("rocr", "Rate of change ratio", "Momentum indicators", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("rocr100", "Rate of change ratio 100", "Momentum indicators", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("rsi", "Relative strength index", "Momentum indicators", [
    series(),
    period("time_period", 14, "Number of periods to average over"),
  ]),
  indicator("stoch", "Stochastic oscillator", "Momentum indicators", [
    period(
      "fast_k_period",
      14,
      "The time period for the fast %K line in the Stochastic Oscillator",
    ),
    period("slow_k_period", 1, "The time period for the slow %K line in the Stochastic Oscillator"),
    period("slow_d_period", 3, "The time period for the slow %D line in the Stochastic Oscillator"),
    maType("slow_kma_type", "The type of slow %K Moving Average used. Default is SMA"),
    maType("slow_dma_type", "The type of slow Displaced Moving Average used. Default is SMA"),
  ]),
  indicator("stochf", "Stochastic fast", "Momentum indicators", [
    period(
      "fast_k_period",
      14,
      "The time period for the fast %K line in the Stochastic Oscillator",
    ),
    period("fast_d_period", 3, "The time period for the fast %D line in the Stochastic Oscillator"),
    maType("fast_dma_type", "The type of fast Displaced Moving Average used"),
  ]),
  indicator("stochrsi", "Stochastic relative strength index", "Momentum indicators", [
    period("stoch_length", 14, "Period length for computing the stochastic oscillator of the RSI"),
    period("k_period", 3, "Period for smoothing the %K line"),
    period("d_period", 3, "Period for smoothing the %D line, which is a moving average of %K"),
    series("series_type", "close", PRICE_FIELDS),
    period("rsi_length", 14, "Length of period for calculating the RSI component"),
    text("slow_kma_type", "The type of slow %K moving average used"),
    text("slow_dma_type", "The type of slow %D moving average used"),
  ]),
  indicator("ultosc", "Ultimate oscillator endpoint", "Momentum indicators", [
    period("time_period_1", 7, "The first time period used for calculation in the indicator"),
    period("time_period_2", 14, "The second time period used for calculation in the indicator"),
    period("time_period_3", 28, "The third time period used for calculation in the indicator"),
  ]),
  indicator("willr", "Williams %R", "Momentum indicators", [
    period("time_period", 14, "Number of periods to average over"),
  ]),
  indicator("ad", "Accumulation/distribution", "Volume indicators", []),
  indicator("adosc", "Accumulation/distribution oscillator", "Volume indicators", [
    period("fast_period", 12, "Number of periods for fast moving average"),
    period("slow_period", 26, "Number of periods for slow moving average"),
  ]),
  indicator("obv", "On balance volume", "Volume indicators", [series()]),
  indicator("rvol", "Relative volume", "Volume indicators", [
    period("time_period", 14, "Number of periods to average over"),
  ]),
  indicator("atr", "Average true range", "Volatility indicators", [
    period("time_period", 14, "Number of periods to average over"),
  ]),
  indicator("natr", "Normalized average true range", "Volatility indicators", [
    period("time_period", 14, "Number of periods to average over"),
  ]),
  indicator("supertrend", "Supertrend", "Volatility indicators", [
    period("period", 10, "The period used for calculation in the indicator"),
    int("multiplier", 3, "The factor used to adjust the indicator's sensitivity"),
  ]),
  indicator(
    "supertrend_heikinashicandles",
    "Supertrend Heikin Ashi candles",
    "Volatility indicators",
    [
      period("period", 10, "The period used for calculation in the indicator"),
      int("multiplier", 3, "The factor used to adjust the indicator's sensitivity"),
    ],
  ),
  indicator("trange", "True range", "Volatility indicators", []),
  indicator("add", "Addition", "Price transform", [
    series("series_type_1", "open"),
    series("series_type_2", "close"),
  ]),
  indicator("avg", "Average", "Price transform", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("avgprice", "Average price", "Price transform", []),
  indicator("ceil", "Ceiling", "Price transform", [series()]),
  indicator("div", "Division", "Price transform", [
    series("series_type_1", "open"),
    series("series_type_2", "close"),
  ]),
  indicator("exp", "Exponential", "Price transform", [series()]),
  indicator("floor", "Floor", "Price transform", [series()]),
  indicator("heikinashicandles", "Heikinashi candles", "Price transform", []),
  indicator("hlc3", "High, low, close average", "Price transform", []),
  indicator("ln", "Natural logarithm", "Price transform", [series()]),
  indicator("log10", "Base-10 logarithm", "Price transform", [series()]),
  indicator("medprice", "Median price", "Price transform", []),
  indicator("mult", "Multiplication", "Price transform", [
    series("series_type_1", "open"),
    series("series_type_2", "close"),
  ]),
  indicator("sqrt", "Square root", "Price transform", [series()]),
  indicator("sub", "Subtraction", "Price transform", [
    series("series_type_1", "open"),
    series("series_type_2", "close"),
  ]),
  indicator("sum", "Summation", "Price transform", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("typprice", "Typical price", "Price transform", []),
  indicator("wclprice", "Weighted close price", "Price transform", []),
  indicator("ht_dcperiod", "Hilbert transform dominant cycle period", "Cycle indicators", [
    series(),
  ]),
  indicator("ht_dcphase", "Hilbert transform dominant cycle phase", "Cycle indicators", [series()]),
  indicator("ht_phasor", "Hilbert transform phasor components", "Cycle indicators", [series()]),
  indicator("ht_sine", "Hilbert transform sine wave", "Cycle indicators", [series()]),
  indicator("ht_trendmode", "Hilbert transform trend vs cycle mode", "Cycle indicators", [
    series(),
  ]),
  indicator("beta", "Beta indicator", "Statistic functions", [
    series("series_type_1", "open"),
    series("series_type_2", "close"),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("correl", "Correlation", "Statistic functions", [
    series("series_type_1", "open"),
    series("series_type_2", "close"),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("linearreg", "Linear regression", "Statistic functions", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("linearregangle", "Linear regression angle", "Statistic functions", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("linearregintercept", "Linear regression intercept", "Statistic functions", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("linearregslope", "Linear regression slope", "Statistic functions", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("max", "Maximum", "Statistic functions", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("maxindex", "Maximum Index", "Statistic functions", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("min", "Minimum", "Statistic functions", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("minindex", "Minimum index", "Statistic functions", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("minmax", "Minimum and maximum", "Statistic functions", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("minmaxindex", "Minimum and maximum index", "Statistic functions", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("stddev", "Standard deviation", "Statistic functions", [
    num("sd", 2, "The standard deviation applied in the calculation"),
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("tsf", "Time series forecast", "Statistic functions", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
  indicator("var", "Variance", "Statistic functions", [
    series(),
    period("time_period", 9, "Number of periods to average over"),
  ]),
];

const commonShape = {
  symbol: z
    .string()
    .min(1)
    .optional()
    .describe("Symbol ticker, e.g. AAPL, EUR/USD, ETH/BTC. Give one of symbol, figi, isin, cusip."),
  figi: z.string().min(1).optional().describe("FIGI of the instrument (Ultra plan and above)."),
  isin: z.string().min(1).optional().describe("ISIN of the instrument."),
  cusip: z.string().min(1).optional().describe("CUSIP of the instrument."),
  interval: z.enum(INTERVALS).describe("Interval between two consecutive points in the series."),
  exchange: z.string().min(1).optional().describe("Exchange where the instrument is traded."),
  mic_code: z.string().min(1).optional().describe("Market Identifier Code (ISO 10383)."),
  country: z.string().min(1).optional().describe("Country where the instrument is traded."),
  type: z.enum(ASSET_TYPES).optional().describe("Asset class of the instrument."),
  outputsize: z
    .number()
    .int()
    .min(1)
    .max(5_000)
    .optional()
    .describe(
      "Number of data points to request, 1-5000 (default 30 without date parameters, otherwise the maximum).",
    ),
  timezone: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Exchange, UTC, or an IANA name such as America/New_York. Intraday intervals only (default Exchange).",
    ),
  start_date: z
    .string()
    .min(1)
    .optional()
    .describe("Start of the range, 2006-01-02 or 2006-01-02T15:04:05."),
  end_date: z.string().min(1).optional().describe("End of the range, same format as start_date."),
  date: z.string().min(1).optional().describe("Exact date, e.g. 2021-10-27, today or yesterday."),
  order: z.enum(["asc", "desc"]).optional().describe("Sort order of the output (default desc)."),
  prepost: z
    .boolean()
    .optional()
    .describe("Include pre/post-market data for US equities on intraday intervals (Pro plan+)."),
  dp: z
    .number()
    .int()
    .min(0)
    .max(11)
    .optional()
    .describe("Decimal places for floating values, 0-11 (default automatic)."),
  previous_close: z
    .boolean()
    .optional()
    .describe("Add the previous bar's close to each value (default false)."),
  adjust: z
    .enum(["all", "splits", "dividends", "none"])
    .optional()
    .describe("Price adjustment mode (default splits)."),
  include_ohlc: z
    .boolean()
    .optional()
    .describe("Add open/high/low/close to each value (default false)."),
  maxPoints: z
    .number()
    .int()
    .min(1)
    .max(MAX_POINTS_LIMIT)
    .optional()
    .describe(
      `Most data points returned to the model, newest first (default ${DEFAULT_MAX_POINTS}, max ${MAX_POINTS_LIMIT}).`,
    ),
};

function buildTool(client: TwelveDataClient, spec: IndicatorSpec): AnyTool {
  const shape: Record<string, z.ZodType> = { ...commonShape };

  for (const param of spec.params) shape[param.name] = param.schema;

  const inputSchema = z.object(shape).refine(hasInstrumentIdentifier, {
    message: "Provide at least one of symbol, figi, isin or cusip.",
  });

  return createTool({
    name: spec.name,
    description: `${spec.title} (${spec.group.toLowerCase()}): GET /${spec.name}. Returns the indicator values for an instrument, newest first by default. Costs 1 API credit per symbol.`,
    inputSchema,
    async handler(args, context) {
      const { maxPoints, ...query } = args;
      const payload = await client.request(`/${spec.name}`, toParams(query), {
        abortSignal: context.abortSignal,
      });

      return boundOutput(payload, {
        maxPoints: typeof maxPoints === "number" ? maxPoints : DEFAULT_MAX_POINTS,
        maxChars: MAX_OUTPUT_CHARS,
      });
    },
  });
}

function hasInstrumentIdentifier(args: Record<string, unknown>): boolean {
  return IDENTIFIER_FIELDS.some((field) => {
    const value = args[field];

    return typeof value === "string" && value.trim().length > 0;
  });
}

function toParams(args: Record<string, unknown>): TwelveDataParams {
  const params: TwelveDataParams = {};

  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      params[key] = value;
    }
  }

  return params;
}

/** One read-only tool per Twelve Data technical indicator endpoint (`/sma`, `/rsi`, `/macd`, ...). */
export function technicalIndicatorTools(client: TwelveDataClient): AnyTool[] {
  return INDICATORS.map((spec) => buildTool(client, spec));
}

export const TWELVE_DATA_INDICATOR_NAMES: readonly string[] = INDICATORS.map((spec) => spec.name);
