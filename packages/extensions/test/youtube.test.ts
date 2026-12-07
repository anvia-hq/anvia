import { describe, expect, it, vi } from "vitest";
import {
  normalizeVideoId,
  parseIsoDurationSeconds,
  youtube,
  type YoutubeOptions,
  type YoutubeSearchResult,
  type YoutubeVideo,
} from "../src/tools/youtube";

const VIDEO_ID = "dQw4w9WgXcQ";
const API_KEY = "test-youtube-key-9f2ab";

const SEARCH_PAYLOAD = {
  kind: "youtube#searchListResponse",
  pageInfo: { totalResults: 1234, resultsPerPage: 2 },
  items: [
    {
      kind: "youtube#searchResult",
      id: { kind: "youtube#video", videoId: VIDEO_ID },
      snippet: {
        publishedAt: "2009-10-25T06:57:33Z",
        channelId: "UCuAXFkgsw1L7xaCfnd5JJOw",
        title: "Rick Astley - Never Gonna Give You Up",
        description: "The official video. ".repeat(200),
        channelTitle: "Rick Astley",
      },
    },
    {
      kind: "youtube#searchResult",
      id: { kind: "youtube#channel", channelId: "UCuAXFkgsw1L7xaCfnd5JJOw" },
      snippet: { title: "A channel, not a video" },
    },
  ],
};

const VIDEO_PAYLOAD = {
  items: [
    {
      id: VIDEO_ID,
      snippet: {
        publishedAt: "2009-10-25T06:57:33Z",
        channelId: "UCuAXFkgsw1L7xaCfnd5JJOw",
        title: "Rick Astley - Never Gonna Give You Up",
        description: "Official video",
        tags: ["rick astley", "80s"],
        liveBroadcastContent: "none",
        channelTitle: "Rick Astley",
      },
      statistics: { viewCount: "1600000000", likeCount: "15000000", commentCount: "2000000" },
      contentDetails: { duration: "PT3M33S", definition: "hd", caption: "true" },
    },
  ],
};

const CHANNEL_PAYLOAD = {
  items: [
    {
      id: "UCuAXFkgsw1L7xaCfnd5JJOw",
      snippet: { title: "Rick Astley" },
      contentDetails: { relatedPlaylists: { uploads: "UUuAXFkgsw1L7xaCfnd5JJOw" } },
    },
  ],
};

const PLAYLIST_PAYLOAD = {
  items: [
    {
      snippet: {
        publishedAt: "2023-01-01T00:00:00Z",
        channelId: "UCuAXFkgsw1L7xaCfnd5JJOw",
        channelTitle: "Rick Astley",
        title: "Never Gonna Give You Up (Remastered)",
        description: "Remastered audio",
        resourceId: { kind: "youtube#video", videoId: "abcdefghijk" },
      },
    },
  ],
};

type Route = (url: URL) => Response;

type Retrieved = {
  query: string;
  returned: number;
  totalResults: number | null;
  results: YoutubeSearchResult[];
};

type ChannelListing = {
  channelId: string | null;
  channelTitle: string | null;
  uploadsPlaylistId: string;
  returned: number;
  videos: YoutubeSearchResult[];
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=UTF-8" },
  });
}

function toolkitWith(routes: Record<string, Route>, overrides: Partial<YoutubeOptions> = {}) {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    const resource = url.pathname.split("/").pop() ?? "";
    const route = routes[resource];

    if (route === undefined) throw new Error(`unexpected request to ${url.pathname}`);

    return route(url);
  });
  const kit = youtube({
    apiKey: API_KEY,
    baseUrl: "https://youtube.test",
    fetch: fetchMock,
    ...overrides,
  });
  const call = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
    const tool = kit.tools.find((candidate) => candidate.name === name);

    if (tool === undefined) throw new Error(`missing tool ${name}`);

    return tool.call(args);
  };

  return { kit, call, fetchMock };
}

describe("youtube video id normalization", () => {
  it("accepts bare ids and every documented URL form", () => {
    for (const input of [
      VIDEO_ID,
      `https://www.youtube.com/watch?v=${VIDEO_ID}&t=42s`,
      `https://youtube.com/watch?v=${VIDEO_ID}`,
      `https://youtu.be/${VIDEO_ID}?si=abc`,
      `https://www.youtube.com/shorts/${VIDEO_ID}`,
      `https://www.youtube.com/embed/${VIDEO_ID}`,
      `https://www.youtube.com/live/${VIDEO_ID}`,
      `m.youtube.com/watch?v=${VIDEO_ID}`,
    ]) {
      expect(normalizeVideoId(input)).toBe(VIDEO_ID);
    }
  });

  it("rejects a reference that is not a video", () => {
    expect(() => normalizeVideoId("https://example.com/watch?v=short")).toThrow(
      /not a YouTube video/,
    );
  });
});

describe("youtube duration parsing", () => {
  it("converts ISO 8601 durations to seconds", () => {
    expect(parseIsoDurationSeconds("PT3M33S")).toBe(213);
    expect(parseIsoDurationSeconds("PT1H2M3S")).toBe(3723);
    expect(parseIsoDurationSeconds("P1DT12H")).toBe(129_600);
    expect(parseIsoDurationSeconds("nonsense")).toBeNull();
  });
});

describe("youtube toolkit", () => {
  it("searches with the documented parameters and maps video results", async () => {
    const { call, fetchMock } = toolkitWith({ search: () => jsonResponse(SEARCH_PAYLOAD) });

    const result = (await call("youtube_search", {
      query: "never gonna give you up",
      maxResults: 2,
      order: "viewCount",
    })) as Retrieved;

    expect(result.query).toBe("never gonna give you up");
    expect(result.totalResults).toBe(1234);
    expect(result.returned).toBe(1);
    expect(result.results[0]).toEqual({
      videoId: VIDEO_ID,
      title: "Rick Astley - Never Gonna Give You Up",
      url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
      channelId: "UCuAXFkgsw1L7xaCfnd5JJOw",
      channelTitle: "Rick Astley",
      publishedAt: "2009-10-25T06:57:33Z",
      description: expect.stringMatching(/^The official video\. [\s\S]*\[truncated\]$/),
    });

    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.origin).toBe("https://youtube.test");
    expect(url.pathname).toBe("/youtube/v3/search");
    expect(url.searchParams.get("part")).toBe("snippet");
    expect(url.searchParams.get("type")).toBe("video");
    expect(url.searchParams.get("q")).toBe("never gonna give you up");
    expect(url.searchParams.get("maxResults")).toBe("2");
    expect(url.searchParams.get("order")).toBe("viewCount");
    expect(url.searchParams.get("key")).toBe(API_KEY);
  });

  it("reads one video from a URL and converts statistics and duration", async () => {
    const { call, fetchMock } = toolkitWith({ videos: () => jsonResponse(VIDEO_PAYLOAD) });

    const video = (await call("youtube_video", {
      video: `https://youtu.be/${VIDEO_ID}`,
    })) as YoutubeVideo;

    expect(video.videoId).toBe(VIDEO_ID);
    expect(video.title).toBe("Rick Astley - Never Gonna Give You Up");
    expect(video.duration).toBe("PT3M33S");
    expect(video.durationSeconds).toBe(213);
    expect(video.viewCount).toBe(1_600_000_000);
    expect(video.likeCount).toBe(15_000_000);
    expect(video.commentCount).toBe(2_000_000);
    expect(video.captionsAvailable).toBe(true);
    expect(video.tags).toEqual(["rick astley", "80s"]);

    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.pathname).toBe("/youtube/v3/videos");
    expect(url.searchParams.get("part")).toBe("snippet,statistics,contentDetails");
    expect(url.searchParams.get("id")).toBe(VIDEO_ID);
  });

  it("resolves a handle to a channel and lists its uploads", async () => {
    const { call, fetchMock } = toolkitWith({
      channels: () => jsonResponse(CHANNEL_PAYLOAD),
      playlistItems: () => jsonResponse(PLAYLIST_PAYLOAD),
    });

    const result = (await call("youtube_channel_videos", {
      channel: "@RickAstleyYT",
    })) as ChannelListing;

    expect(result.channelId).toBe("UCuAXFkgsw1L7xaCfnd5JJOw");
    expect(result.channelTitle).toBe("Rick Astley");
    expect(result.uploadsPlaylistId).toBe("UUuAXFkgsw1L7xaCfnd5JJOw");
    expect(result.videos[0]).toMatchObject({
      videoId: "abcdefghijk",
      url: "https://www.youtube.com/watch?v=abcdefghijk",
      title: "Never Gonna Give You Up (Remastered)",
      channelTitle: "Rick Astley",
      description: "Remastered audio",
    });

    const channelUrl = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(channelUrl.pathname).toBe("/youtube/v3/channels");
    expect(channelUrl.searchParams.get("forHandle")).toBe("RickAstleyYT");
    expect(channelUrl.searchParams.get("id")).toBeNull();

    const playlistUrl = new URL(String(fetchMock.mock.calls[1]![0]));
    expect(playlistUrl.pathname).toBe("/youtube/v3/playlistItems");
    expect(playlistUrl.searchParams.get("playlistId")).toBe("UUuAXFkgsw1L7xaCfnd5JJOw");
    expect(playlistUrl.searchParams.get("maxResults")).toBe("5");
  });

  it("reads a channel id out of a channel URL", async () => {
    const { call, fetchMock } = toolkitWith({
      channels: () => jsonResponse(CHANNEL_PAYLOAD),
      playlistItems: () => jsonResponse(PLAYLIST_PAYLOAD),
    });

    await call("youtube_channel_videos", {
      channel: "https://www.youtube.com/channel/UCuAXFkgsw1L7xaCfnd5JJOw",
    });

    const channelUrl = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(channelUrl.searchParams.get("id")).toBe("UCuAXFkgsw1L7xaCfnd5JJOw");
    expect(channelUrl.searchParams.get("forHandle")).toBeNull();
  });

  it("turns a Google error payload into an error with the message and reason, never the key", async () => {
    const { call } = toolkitWith({
      search: () =>
        jsonResponse(
          {
            error: {
              code: 403,
              message: "The request cannot be completed because you have exceeded your quota.",
              errors: [{ reason: "quotaExceeded", domain: "youtube.quota" }],
            },
          },
          403,
        ),
    });

    const failure = call("youtube_search", { query: "anything" });

    await expect(failure).rejects.toThrow(
      /YouTube Data API error 403: The request cannot be completed.*\(quotaExceeded\)/,
    );
    await expect(failure).rejects.not.toThrow(new RegExp(API_KEY));
  });

  it("reports a non-JSON body and an unexpected payload", async () => {
    const { call } = toolkitWith({
      videos: () => new Response("<html>not json</html>", { status: 200 }),
      search: () => jsonResponse([]),
    });

    await expect(call("youtube_video", { video: VIDEO_ID })).rejects.toThrow(/non-JSON response/);
    await expect(call("youtube_search", { query: "x" })).rejects.toThrow(/unexpected response/);
  });

  it("reports a missing video, a missing channel, and an oversized result count", async () => {
    const { call } = toolkitWith({
      videos: () => jsonResponse({ items: [] }),
      channels: () => jsonResponse({ items: [] }),
    });

    await expect(call("youtube_video", { video: "not a video" })).rejects.toThrow(
      /not a YouTube video/,
    );
    await expect(call("youtube_video", { video: VIDEO_ID })).rejects.toThrow(/no video with id/);
    await expect(call("youtube_channel_videos", { channel: "@nobodyhere" })).rejects.toThrow(
      /no channel matching/,
    );
    await expect(call("youtube_search", { query: "x", maxResults: 51 })).rejects.toThrow(
      /maxResults must be <= 50/,
    );
  });

  it("validates options at construction", () => {
    expect(() => youtube({ apiKey: "  " })).toThrow(/apiKey must not be empty/);
    expect(() => youtube({ apiKey: API_KEY, maxResultsLimit: 100 })).toThrow(/must be <= 50/);
    expect(() => youtube({ apiKey: API_KEY, maxResults: 30, maxResultsLimit: 10 })).toThrow(
      /maxResultsLimit must be >= maxResults/,
    );
    expect(() => youtube({ apiKey: API_KEY, baseUrl: "ftp://youtube.test" })).toThrow(/valid http/);
  });

  it("exposes the three tools with instructions that name the caption limit", () => {
    const kit = youtube({ apiKey: API_KEY, fetch: vi.fn() });

    expect(kit.tools.map((tool) => tool.name)).toEqual([
      "youtube_search",
      "youtube_video",
      "youtube_channel_videos",
    ]);
    expect(kit.instructions).toMatch(/transcripts and captions are not available/);
  });

  it("rejects empty or malformed @handle URLs in youtube_channel_videos", async () => {
    const { call } = toolkitWith({});

    await expect(
      call("youtube_channel_videos", { channel: "https://www.youtube.com/@" }),
    ).rejects.toThrow(/not a YouTube channel/);
    await expect(
      call("youtube_channel_videos", { channel: "https://www.youtube.com/@a" }),
    ).rejects.toThrow(/not a YouTube channel/);
  });

  it("returns null for empty or trailing-T ISO durations and 0 for zero durations", () => {
    expect(parseIsoDurationSeconds("P")).toBeNull();
    expect(parseIsoDurationSeconds("PT")).toBeNull();
    expect(parseIsoDurationSeconds("P1DT")).toBeNull();
    expect(parseIsoDurationSeconds("P0D")).toBe(0);
    expect(parseIsoDurationSeconds("PT0S")).toBe(0);
  });

  it("maps empty, null, and boolean statistics to null instead of 0", async () => {
    const { call } = toolkitWith({
      videos: () =>
        jsonResponse({
          items: [
            {
              id: VIDEO_ID,
              snippet: { title: "Stats test" },
              statistics: { viewCount: "", likeCount: null, commentCount: false },
            },
          ],
        }),
    });

    const result = (await call("youtube_video", { video: VIDEO_ID })) as YoutubeVideo;

    expect(result.viewCount).toBeNull();
    expect(result.likeCount).toBeNull();
    expect(result.commentCount).toBeNull();
  });

  it("scrubs both raw and URL-encoded API keys from HTTP error bodies and fetch errors", async () => {
    const specialKey = "key+with/special=chars";
    const encodedKey = encodeURIComponent(specialKey);

    const httpErrorKit = youtube({
      apiKey: specialKey,
      baseUrl: "https://youtube.test",
      fetch: vi.fn(async () =>
        jsonResponse(
          {
            error: {
              code: 403,
              message: `Denied for key=${specialKey} (${encodedKey})`,
              errors: [{ reason: "forbidden" }],
            },
          },
          403,
        ),
      ),
    });

    const httpFailure = httpErrorKit.tools[0]!.call({ query: "test" });
    await expect(httpFailure).rejects.toThrow(/\[redacted\]/);
    await expect(httpFailure).rejects.not.toThrow(specialKey);
    await expect(httpFailure).rejects.not.toThrow(encodedKey);

    const networkErrorKit = youtube({
      apiKey: specialKey,
      baseUrl: "https://youtube.test",
      fetch: vi.fn(async (input) => {
        throw new Error(`request failed for ${String(input)} raw=${specialKey}`);
      }),
    });

    const networkFailure = networkErrorKit.tools[0]!.call({ query: "test" });
    await expect(networkFailure).rejects.toThrow(/\[redacted\]/);
    await expect(networkFailure).rejects.not.toThrow(specialKey);
    await expect(networkFailure).rejects.not.toThrow(encodedKey);
  });
});
