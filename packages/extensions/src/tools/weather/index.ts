import { createTool, createToolkit, type Toolkit, type ToolkitOptions } from "@anvia/core/tool";
import { z } from "zod";
import { providerFetchJson } from "../../internal/provider-fetch";
import { truncateText } from "../../internal/truncate";
import { parseHttpUrl } from "../../internal/url-safety";

export type WeatherToolName = "weather_geocode" | "weather_current" | "weather_forecast";

export type WeatherUnits = "metric" | "imperial";

export type WeatherOptions = ToolkitOptions<WeatherToolName> & {
  /** Override the forecast API origin (for tests and proxies). Default `https://api.open-meteo.com`. */
  baseUrl?: string | undefined;
  /** Override the geocoding API origin. Default `https://geocoding-api.open-meteo.com`. */
  geocodingBaseUrl?: string | undefined;
  /** Default unit system for readings. Default `metric`. */
  units?: WeatherUnits | undefined;
  /** Default number of days for `weather_forecast`. Default 5. */
  days?: number | undefined;
  /** Maximum characters kept from each place name. Default 200. */
  maxChars?: number | undefined;
  /** Maximum response bytes read from the network per request. Default 2_000_000. */
  maxBytes?: number | undefined;
  /** Custom fetch implementation (useful for testing). */
  fetch?: typeof globalThis.fetch | undefined;
};

export type WeatherPlace = {
  name: string;
  country: string | null;
  countryCode: string | null;
  admin1: string | null;
  latitude: number;
  longitude: number;
  timezone: string | null;
  population: number | null;
};

export type WeatherCurrent = {
  time: string | null;
  weather: string;
  weatherCode: number | null;
  temperature: number | null;
  apparentTemperature: number | null;
  humidity: number | null;
  precipitation: number | null;
  cloudCover: number | null;
  pressure: number | null;
  windSpeed: number | null;
  windDirection: number | null;
  windGusts: number | null;
  isDay: boolean | null;
};

export type WeatherDay = {
  date: string;
  weather: string;
  weatherCode: number | null;
  temperatureMax: number | null;
  temperatureMin: number | null;
  precipitationSum: number | null;
  precipitationProbabilityMax: number | null;
  windSpeedMax: number | null;
  sunrise: string | null;
  sunset: string | null;
};

const DEFAULT_INSTRUCTIONS =
  'Use the weather tools for current conditions and daily forecasts anywhere on Earth. Either pass a place name (`location: "Jakarta"`), which is resolved through Open-Meteo geocoding and returned next to the reading, or pass `latitude` and `longitude` when you already have coordinates. Weather comes back with a WMO code and a plain-language description ("light rain", "overcast"), temperatures, wind, precipitation, and the local time zone; ask for `units: "imperial"` for °F, mph, and inches. Use `weather_geocode` to turn a name into coordinates and to disambiguate places with the same name. Forecasts cover at most 16 days. Data comes from Open-Meteo (https://open-meteo.com/), which needs attribution when you present it.';

const WMO_DESCRIPTIONS = new Map<number, string>([
  [0, "Clear sky"],
  [1, "Mainly clear"],
  [2, "Partly cloudy"],
  [3, "Overcast"],
  [45, "Fog"],
  [48, "Depositing rime fog"],
  [51, "Light drizzle"],
  [53, "Moderate drizzle"],
  [55, "Dense drizzle"],
  [56, "Light freezing drizzle"],
  [57, "Dense freezing drizzle"],
  [61, "Slight rain"],
  [63, "Moderate rain"],
  [65, "Heavy rain"],
  [66, "Light freezing rain"],
  [67, "Heavy freezing rain"],
  [71, "Slight snowfall"],
  [73, "Moderate snowfall"],
  [75, "Heavy snowfall"],
  [77, "Snow grains"],
  [80, "Slight rain showers"],
  [81, "Moderate rain showers"],
  [82, "Violent rain showers"],
  [85, "Slight snow showers"],
  [86, "Heavy snow showers"],
  [95, "Thunderstorm"],
  [96, "Thunderstorm with slight hail"],
  [99, "Thunderstorm with heavy hail"],
]);

const CURRENT_FIELDS = [
  "temperature_2m",
  "relative_humidity_2m",
  "apparent_temperature",
  "is_day",
  "precipitation",
  "weather_code",
  "cloud_cover",
  "pressure_msl",
  "wind_speed_10m",
  "wind_direction_10m",
  "wind_gusts_10m",
].join(",");

const DAILY_FIELDS = [
  "weather_code",
  "temperature_2m_max",
  "temperature_2m_min",
  "precipitation_sum",
  "precipitation_probability_max",
  "wind_speed_10m_max",
  "sunrise",
  "sunset",
].join(",");

const MAX_FORECAST_DAYS = 16;

/**
 * Maps a WMO weather-interpretation code (the `weather_code` Open-Meteo returns) to a short
 * plain-language description, e.g. `61` to `"Slight rain"`. Unknown codes become
 * `"Unknown weather code <n>"` so the model never sees a bare number without a label.
 */
export function describeWeatherCode(code: number | null): string {
  if (code === null) return "Unknown weather";

  return WMO_DESCRIPTIONS.get(code) ?? `Unknown weather code ${code}`;
}

/**
 * The Open-Meteo weather toolkit: `weather_geocode`, `weather_current`, and `weather_forecast`.
 * No API key is needed. Forecasts use `timezone=auto` and WMO weather codes are mapped to short
 * descriptions. Data: Open-Meteo (https://open-meteo.com/).
 */
export function weather(options: WeatherOptions = {}): Toolkit {
  const units = options.units ?? "metric";
  const days = options.days ?? 5;
  const maxChars = options.maxChars ?? 200;
  const maxBytes = options.maxBytes ?? 2_000_000;
  const timeoutMs = options.timeoutMs ?? 20_000;

  if (units !== "metric" && units !== "imperial") {
    throw new TypeError('weather units must be "metric" or "imperial".');
  }

  if (!Number.isSafeInteger(days) || days < 1 || days > MAX_FORECAST_DAYS) {
    throw new RangeError(`weather days must be an integer between 1 and ${MAX_FORECAST_DAYS}.`);
  }

  for (const [name, value] of [
    ["maxChars", maxChars],
    ["maxBytes", maxBytes],
  ] as const) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`weather ${name} must be a positive safe integer.`);
    }
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("weather timeoutMs must be a positive finite number.");
  }

  const forecastBase = parseHttpUrl(options.baseUrl ?? "https://api.open-meteo.com");
  const geocodingBase = parseHttpUrl(
    options.geocodingBaseUrl ?? "https://geocoding-api.open-meteo.com",
  );
  const fetchImpl = options.fetch ?? globalThis.fetch;

  async function getJson(
    base: URL,
    path: string,
    params: Record<string, string | number>,
    label: string,
    abortSignal: AbortSignal | undefined,
  ): Promise<Record<string, unknown>> {
    const url = base.toString().replace(/\/+$/, "") + path;
    const requestUrl = new URL(url);

    for (const [key, value] of Object.entries(params)) {
      requestUrl.searchParams.set(key, String(value));
    }

    const payload = await providerFetchJson({
      fetch: fetchImpl,
      url: requestUrl.toString(),
      method: "GET",
      headers: { accept: "application/json" },
      label,
      timeoutMs,
      maxBytes,
      abortSignal,
    });

    if (!isRecord(payload)) {
      throw new Error(`Open-Meteo returned an unexpected response body for ${label}.`);
    }

    if (payload.error === true) {
      const reason = typeof payload.reason === "string" ? payload.reason.trim() : "unknown error";

      throw new Error(`Open-Meteo rejected the request: ${reason}`);
    }

    return payload;
  }

  async function geocode(
    name: string,
    count: number,
    language: string | undefined,
    abortSignal: AbortSignal | undefined,
  ): Promise<WeatherPlace[]> {
    const params: Record<string, string | number> = { name: name.trim(), count, format: "json" };

    if (language !== undefined) params.language = language;

    const payload = await getJson(
      geocodingBase,
      "/v1/search",
      params,
      "Open-Meteo geocoding",
      abortSignal,
    );
    const results = Array.isArray(payload.results) ? payload.results : [];
    const places: WeatherPlace[] = [];

    for (const entry of results) {
      const place = toPlace(entry, maxChars);

      if (place !== undefined) places.push(place);
    }

    return places;
  }

  type Coordinates = {
    latitude: number;
    longitude: number;
    place: WeatherPlace | null;
  };

  async function resolveCoordinates(
    args: {
      location?: string | undefined;
      latitude?: number | undefined;
      longitude?: number | undefined;
    },
    abortSignal: AbortSignal | undefined,
  ): Promise<Coordinates> {
    const hasLatitude = args.latitude !== undefined;
    const hasLongitude = args.longitude !== undefined;

    if (hasLatitude !== hasLongitude) {
      throw new TypeError("Pass both latitude and longitude, or neither.");
    }

    const hasCoordinates = hasLatitude && hasLongitude;
    const location = args.location?.trim();

    if (hasCoordinates && location !== undefined) {
      throw new TypeError("Pass either a location name or latitude and longitude, not both.");
    }

    if (hasCoordinates) {
      return { latitude: args.latitude!, longitude: args.longitude!, place: null };
    }

    if (location === undefined || location.length === 0) {
      throw new TypeError('Pass a location name (e.g. "Lisbon") or both latitude and longitude.');
    }

    const places = await geocode(location, 1, undefined, abortSignal);
    const place = places[0];

    if (place === undefined) {
      throw new Error(`Open-Meteo geocoding found no place named "${location}".`);
    }

    return { latitude: place.latitude, longitude: place.longitude, place };
  }

  function forecastParams(selected: WeatherUnits): Record<string, string | number> {
    const params: Record<string, string | number> = { timezone: "auto" };

    if (selected === "imperial") {
      params.temperature_unit = "fahrenheit";
      params.wind_speed_unit = "mph";
      params.precipitation_unit = "inch";
    }

    return params;
  }

  const geocodeTool = createTool({
    name: "weather_geocode",
    description:
      "Look up places by name with Open-Meteo geocoding: coordinates, country, region, time zone, and population.",
    inputSchema: z.object({
      name: z.string().min(1).describe('Place name to look up, e.g. "Springfield" or "Bandung".'),
      count: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .describe("Matches to return (default 5, at most 100)."),
      language: z
        .string()
        .min(2)
        .max(10)
        .optional()
        .describe('Result language as an ISO code, e.g. "en", "de", "id".'),
    }),
    async handler(args, context) {
      const places = await geocode(args.name, args.count ?? 5, args.language, context.abortSignal);

      return { name: args.name, returned: places.length, places };
    },
  });

  const currentTool = createTool({
    name: "weather_current",
    description:
      "Current weather for a place or coordinates: WMO condition, temperature, feels-like, humidity, wind, cloud cover, and pressure.",
    inputSchema: z.object({
      location: z.string().min(1).optional().describe('Place name, e.g. "Reykjavik".'),
      latitude: z.number().min(-90).max(90).optional().describe("Latitude in degrees."),
      longitude: z.number().min(-180).max(180).optional().describe("Longitude in degrees."),
      units: z.enum(["metric", "imperial"]).optional().describe(`Unit system. Default ${units}.`),
    }),
    async handler(args, context) {
      const coordinates = await resolveCoordinates(args, context.abortSignal);
      const selected = args.units ?? units;
      const params = {
        ...forecastParams(selected),
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
        current: CURRENT_FIELDS,
      };
      const payload = await getJson(
        forecastBase,
        "/v1/forecast",
        params,
        "Open-Meteo forecast",
        context.abortSignal,
      );
      const current = payload.current;

      if (!isRecord(current)) {
        throw new Error("Open-Meteo returned no current conditions for this location.");
      }

      return {
        ...describeLocation(payload, coordinates),
        units: unitLabels(selected),
        current: toCurrent(current),
      };
    },
  });

  const forecastTool = createTool({
    name: "weather_forecast",
    description:
      "Daily weather forecast for a place or coordinates: WMO condition, high and low, precipitation, wind, sunrise, and sunset.",
    inputSchema: z.object({
      location: z.string().min(1).optional().describe('Place name, e.g. "Osaka".'),
      latitude: z.number().min(-90).max(90).optional().describe("Latitude in degrees."),
      longitude: z.number().min(-180).max(180).optional().describe("Longitude in degrees."),
      days: z
        .number()
        .int()
        .min(1)
        .max(MAX_FORECAST_DAYS)
        .optional()
        .describe(`Forecast days (default ${days}, at most ${MAX_FORECAST_DAYS}).`),
      units: z.enum(["metric", "imperial"]).optional().describe(`Unit system. Default ${units}.`),
    }),
    async handler(args, context) {
      const coordinates = await resolveCoordinates(args, context.abortSignal);
      const selected = args.units ?? units;
      const params = {
        ...forecastParams(selected),
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
        daily: DAILY_FIELDS,
        forecast_days: args.days ?? days,
      };
      const payload = await getJson(
        forecastBase,
        "/v1/forecast",
        params,
        "Open-Meteo forecast",
        context.abortSignal,
      );
      const daily = payload.daily;

      if (!isRecord(daily)) {
        throw new Error("Open-Meteo returned no daily forecast for this location.");
      }

      return {
        ...describeLocation(payload, coordinates),
        units: unitLabels(selected),
        days: toDays(daily),
      };
    },
  });

  return createToolkit<WeatherToolName>(
    { name: "weather", tools: [geocodeTool, currentTool, forecastTool] },
    { ...options, instructions: options.instructions ?? DEFAULT_INSTRUCTIONS },
  );
}

function unitLabels(units: WeatherUnits): {
  temperature: string;
  windSpeed: string;
  precipitation: string;
} {
  if (units === "imperial") return { temperature: "°F", windSpeed: "mph", precipitation: "inch" };

  return { temperature: "°C", windSpeed: "km/h", precipitation: "mm" };
}

function describeLocation(
  payload: Record<string, unknown>,
  coordinates: { latitude: number; longitude: number; place: WeatherPlace | null },
): {
  latitude: number;
  longitude: number;
  location: WeatherPlace | null;
  timezone: string | null;
  timezoneAbbreviation: string | null;
  utcOffsetSeconds: number | null;
} {
  return {
    latitude: coordinates.latitude,
    longitude: coordinates.longitude,
    location: coordinates.place,
    timezone: asString(payload.timezone) ?? null,
    timezoneAbbreviation: asString(payload.timezone_abbreviation) ?? null,
    utcOffsetSeconds: asNumber(payload.utc_offset_seconds),
  };
}

function toPlace(value: unknown, maxChars: number): WeatherPlace | undefined {
  if (!isRecord(value)) return undefined;

  const name = asString(value.name);
  const latitude = asNumber(value.latitude);
  const longitude = asNumber(value.longitude);

  if (name === undefined || latitude === null || longitude === null) return undefined;

  return {
    name: truncateText(name, maxChars).text,
    country: boundText(value.country, maxChars),
    countryCode: asString(value.country_code) ?? null,
    admin1: boundText(value.admin1, maxChars),
    latitude,
    longitude,
    timezone: asString(value.timezone) ?? null,
    population: asNumber(value.population),
  };
}

function toCurrent(current: Record<string, unknown>): WeatherCurrent {
  const weatherCode = asNumber(current.weather_code);
  const isDay = asNumber(current.is_day);

  return {
    time: asString(current.time) ?? null,
    weather: describeWeatherCode(weatherCode),
    weatherCode,
    temperature: asNumber(current.temperature_2m),
    apparentTemperature: asNumber(current.apparent_temperature),
    humidity: asNumber(current.relative_humidity_2m),
    precipitation: asNumber(current.precipitation),
    cloudCover: asNumber(current.cloud_cover),
    pressure: asNumber(current.pressure_msl),
    windSpeed: asNumber(current.wind_speed_10m),
    windDirection: asNumber(current.wind_direction_10m),
    windGusts: asNumber(current.wind_gusts_10m),
    isDay: isDay === null ? null : isDay === 1,
  };
}

function toDays(daily: Record<string, unknown>): WeatherDay[] {
  const dates = Array.isArray(daily.time) ? daily.time : [];
  const codes = arrayAt(daily.weather_code);
  const maxima = arrayAt(daily.temperature_2m_max);
  const minima = arrayAt(daily.temperature_2m_min);
  const precipitation = arrayAt(daily.precipitation_sum);
  const probability = arrayAt(daily.precipitation_probability_max);
  const wind = arrayAt(daily.wind_speed_10m_max);
  const sunrise = arrayAt(daily.sunrise);
  const sunset = arrayAt(daily.sunset);
  const days: WeatherDay[] = [];

  for (const [index, date] of dates.entries()) {
    const label = asString(date);

    if (label === undefined) continue;

    const weatherCode = asNumber(codes[index]);

    days.push({
      date: label,
      weather: describeWeatherCode(weatherCode),
      weatherCode,
      temperatureMax: asNumber(maxima[index]),
      temperatureMin: asNumber(minima[index]),
      precipitationSum: asNumber(precipitation[index]),
      precipitationProbabilityMax: asNumber(probability[index]),
      windSpeedMax: asNumber(wind[index]),
      sunrise: asString(sunrise[index]) ?? null,
      sunset: asString(sunset[index]) ?? null,
    });
  }

  return days;
}

function boundText(value: unknown, maxChars: number): string | null {
  const text = asString(value);

  if (text === undefined) return null;

  return truncateText(text, maxChars).text;
}

function arrayAt(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;

  if (typeof value !== "string" || value.trim().length === 0) return null;

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
}
