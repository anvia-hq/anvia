import { describe, expect, it, vi } from "vitest";
import {
  describeWeatherCode,
  weather,
  type WeatherCurrent,
  type WeatherDay,
  type WeatherOptions,
  type WeatherPlace,
} from "../src/tools/weather";

const GEOCODE_PAYLOAD = {
  results: [
    {
      id: 1642911,
      name: "Jakarta",
      latitude: -6.21462,
      longitude: 106.84513,
      elevation: 8,
      country_code: "ID",
      country: "Indonesia",
      admin1: "Jakarta",
      timezone: "Asia/Jakarta",
      population: 8_540_121,
    },
    {
      id: 1642912,
      name: "Jakarta",
      latitude: -6.1,
      longitude: 106.9,
      country_code: "ID",
      country: "Indonesia",
    },
  ],
};

const CURRENT_PAYLOAD = {
  latitude: -6.25,
  longitude: 106.875,
  timezone: "Asia/Jakarta",
  timezone_abbreviation: "GMT+7",
  utc_offset_seconds: 25_200,
  current: {
    time: "2026-12-06T10:15",
    temperature_2m: 29.4,
    relative_humidity_2m: 82,
    apparent_temperature: 34.1,
    is_day: 1,
    precipitation: 0.4,
    weather_code: 61,
    cloud_cover: 75,
    pressure_msl: 1008.2,
    wind_speed_10m: 11.5,
    wind_direction_10m: 270,
    wind_gusts_10m: 24.8,
  },
};

const DAILY_PAYLOAD = {
  latitude: -6.25,
  longitude: 106.875,
  timezone: "Asia/Jakarta",
  timezone_abbreviation: "GMT+7",
  daily: {
    time: ["2026-12-06", "2026-12-07"],
    weather_code: [61, 95],
    temperature_2m_max: [31.2, 30.5],
    temperature_2m_min: [24.8, 24.1],
    precipitation_sum: [5.4, 12.9],
    precipitation_probability_max: [70, 90],
    wind_speed_10m_max: [18.4, 21.1],
    sunrise: ["2026-12-06T05:33", "2026-12-07T05:33"],
    sunset: ["2026-12-06T18:01", "2026-12-07T18:01"],
  },
};

type Route = (url: URL) => Response;

type CurrentResult = {
  latitude: number;
  location: WeatherPlace | null;
  timezone: string | null;
  units: { temperature: string; windSpeed: string; precipitation: string };
  current: WeatherCurrent;
};

type ForecastResult = {
  location: WeatherPlace | null;
  units: { temperature: string; windSpeed: string; precipitation: string };
  days: WeatherDay[];
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function toolkitWith(routes: Record<string, Route>, overrides: Partial<WeatherOptions> = {}) {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    const route = routes[url.pathname];

    if (route === undefined) throw new Error(`unexpected request to ${url.pathname}`);

    return route(url);
  });
  const kit = weather({
    geocodingBaseUrl: "https://geocode.test",
    baseUrl: "https://weather.test",
    fetch: fetchMock,
    ...overrides,
  });
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<unknown> => {
    const tool = kit.tools.find((candidate) => candidate.name === name);

    if (tool === undefined) throw new Error(`missing tool ${name}`);

    return tool.call(args);
  };

  return { kit, call, fetchMock };
}

describe("weather code descriptions", () => {
  it("maps WMO codes to short descriptions", () => {
    expect(describeWeatherCode(0)).toBe("Clear sky");
    expect(describeWeatherCode(61)).toBe("Slight rain");
    expect(describeWeatherCode(95)).toBe("Thunderstorm");
    expect(describeWeatherCode(42)).toBe("Unknown weather code 42");
    expect(describeWeatherCode(null)).toBe("Unknown weather");
  });
});

describe("weather toolkit", () => {
  it("geocodes a place name with the documented parameters", async () => {
    const { call, fetchMock } = toolkitWith({
      "/v1/search": () => jsonResponse(GEOCODE_PAYLOAD),
    });

    const result = (await call("weather_geocode", {
      name: "Jakarta",
      count: 2,
      language: "en",
    })) as {
      returned: number;
      places: WeatherPlace[];
    };

    expect(result.returned).toBe(2);
    expect(result.places[0]).toEqual({
      name: "Jakarta",
      country: "Indonesia",
      countryCode: "ID",
      admin1: "Jakarta",
      latitude: -6.21462,
      longitude: 106.84513,
      timezone: "Asia/Jakarta",
      population: 8_540_121,
    });
    expect(result.places[1]).toMatchObject({ name: "Jakarta", admin1: null, timezone: null });

    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.origin).toBe("https://geocode.test");
    expect(url.pathname).toBe("/v1/search");
    expect(url.searchParams.get("name")).toBe("Jakarta");
    expect(url.searchParams.get("count")).toBe("2");
    expect(url.searchParams.get("language")).toBe("en");
  });

  it("resolves a location name and returns current conditions with units", async () => {
    const { call, fetchMock } = toolkitWith({
      "/v1/search": () => jsonResponse(GEOCODE_PAYLOAD),
      "/v1/forecast": () => jsonResponse(CURRENT_PAYLOAD),
    });

    const result = (await call("weather_current", { location: "Jakarta" })) as CurrentResult;

    expect(result.latitude).toBe(-6.21462);
    expect(result.location?.name).toBe("Jakarta");
    expect(result.timezone).toBe("Asia/Jakarta");
    expect(result.units).toEqual({ temperature: "°C", windSpeed: "km/h", precipitation: "mm" });
    expect(result.current).toEqual({
      time: "2026-12-06T10:15",
      weather: "Slight rain",
      weatherCode: 61,
      temperature: 29.4,
      apparentTemperature: 34.1,
      humidity: 82,
      precipitation: 0.4,
      cloudCover: 75,
      pressure: 1008.2,
      windSpeed: 11.5,
      windDirection: 270,
      windGusts: 24.8,
      isDay: true,
    });

    expect(new URL(String(fetchMock.mock.calls[0]![0])).pathname).toBe("/v1/search");

    const forecastUrl = new URL(String(fetchMock.mock.calls[1]![0]));
    expect(forecastUrl.origin).toBe("https://weather.test");
    expect(forecastUrl.pathname).toBe("/v1/forecast");
    expect(forecastUrl.searchParams.get("latitude")).toBe("-6.21462");
    expect(forecastUrl.searchParams.get("longitude")).toBe("106.84513");
    expect(forecastUrl.searchParams.get("timezone")).toBe("auto");
    expect(forecastUrl.searchParams.get("current")).toContain("weather_code");
    expect(forecastUrl.searchParams.get("temperature_unit")).toBeNull();
  });

  it("switches to imperial units when asked", async () => {
    const { call, fetchMock } = toolkitWith({
      "/v1/forecast": () => jsonResponse(CURRENT_PAYLOAD),
    });

    const result = (await call("weather_current", {
      latitude: 40.71,
      longitude: -74.01,
      units: "imperial",
    })) as CurrentResult;

    expect(result.location).toBeNull();
    expect(result.units).toEqual({ temperature: "°F", windSpeed: "mph", precipitation: "inch" });

    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.searchParams.get("temperature_unit")).toBe("fahrenheit");
    expect(url.searchParams.get("wind_speed_unit")).toBe("mph");
    expect(url.searchParams.get("precipitation_unit")).toBe("inch");
  });

  it("returns a multi-day forecast with codes, rain, wind, and sun times", async () => {
    const { call, fetchMock } = toolkitWith({
      "/v1/forecast": () => jsonResponse(DAILY_PAYLOAD),
    });

    const result = (await call("weather_forecast", {
      latitude: -6.25,
      longitude: 106.875,
      days: 2,
    })) as ForecastResult;

    expect(result.days).toHaveLength(2);
    expect(result.days[0]).toEqual({
      date: "2026-12-06",
      weather: "Slight rain",
      weatherCode: 61,
      temperatureMax: 31.2,
      temperatureMin: 24.8,
      precipitationSum: 5.4,
      precipitationProbabilityMax: 70,
      windSpeedMax: 18.4,
      sunrise: "2026-12-06T05:33",
      sunset: "2026-12-06T18:01",
    });
    expect(result.days[1]!.weather).toBe("Thunderstorm");

    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.searchParams.get("forecast_days")).toBe("2");
    expect(url.searchParams.get("daily")).toContain("sunrise");
  });

  it("rejects neither, both, and half of a location", async () => {
    const { call, fetchMock } = toolkitWith({
      "/v1/search": () => jsonResponse(GEOCODE_PAYLOAD),
      "/v1/forecast": () => jsonResponse(CURRENT_PAYLOAD),
    });

    await expect(call("weather_current", {})).rejects.toThrow(/location name .* latitude/);
    await expect(
      call("weather_current", { location: "Jakarta", latitude: 1, longitude: 2 }),
    ).rejects.toThrow(/not both/);
    await expect(call("weather_current", { latitude: 1 })).rejects.toThrow(
      /both latitude and longitude/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("surfaces a geocoding miss and an API error payload", async () => {
    const miss = toolkitWith({ "/v1/search": () => jsonResponse({ generationtime_ms: 0.1 }) });

    await expect(miss.call("weather_current", { location: "Atlantis" })).rejects.toThrow(
      /found no place named "Atlantis"/,
    );

    const failure = toolkitWith({
      "/v1/search": () => jsonResponse(GEOCODE_PAYLOAD),
      "/v1/forecast": () =>
        jsonResponse(
          {
            error: true,
            reason: "Latitude must be in range of -90 to 90°. Given: 91.0.",
          },
          400,
        ),
    });

    await expect(failure.call("weather_forecast", { latitude: 89, longitude: 1 })).rejects.toThrow(
      /Latitude must be in range/,
    );
  });

  it("reports a response that carries no current conditions", async () => {
    const { call } = toolkitWith({
      "/v1/forecast": () => jsonResponse({ latitude: 1, longitude: 2, timezone: "UTC" }),
    });

    await expect(call("weather_current", { latitude: 1, longitude: 2 })).rejects.toThrow(
      /no current conditions/,
    );
  });

  it("validates options at construction", () => {
    expect(() => weather({ units: "kelvin" as WeatherOptions["units"] })).toThrow(
      /metric.*imperial/,
    );
    expect(() => weather({ days: 17 })).toThrow(/between 1 and 16/);
    expect(() => weather({ maxChars: 0 })).toThrow(/positive safe integer/);
    expect(() => weather({ baseUrl: "ftp://weather.test" })).toThrow(/http/i);
  });

  it("exposes three tools with instructions that state the Open-Meteo attribution", () => {
    const kit = weather({ fetch: vi.fn() });

    expect(kit.tools.map((tool) => tool.name)).toEqual([
      "weather_geocode",
      "weather_current",
      "weather_forecast",
    ]);
    expect(kit.instructions).toMatch(/Open-Meteo/);
  });
});
