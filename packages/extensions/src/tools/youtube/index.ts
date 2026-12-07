import { createTool, createToolkit, type Toolkit, type ToolkitOptions } from "@anvia/core/tool";
import { z } from "zod";
import { truncateText } from "../../internal/truncate";
import { createYoutubeClient, isRecord, type YoutubeParamValue } from "./client";

export type { YoutubeClient, YoutubeClientOptions, YoutubeResource } from "./client";

export type YoutubeToolName = "youtube_search" | "youtube_video" | "youtube_channel_videos";

export type YoutubeOptions = ToolkitOptions<YoutubeToolName> & {
  /** YouTube Data API v3 key. Required: the toolkit fails without it. */
  apiKey: string;
  /** Override the API origin (for tests and proxies). Default `https://www.googleapis.com`. */
  baseUrl?: string | undefined;
  /** Default number of items per call. Default 5. */
  maxResults?: number | undefined;
  /** Largest `maxResults` a single call may request. Default 50. */
  maxResultsLimit?: number | undefined;
  /** Maximum characters kept from each description. Default 1_000. */
  maxChars?: number | undefined;
  /** Maximum response bytes read from the network per request. Default 4_000_000. */
  maxBytes?: number | undefined;
  /** Custom fetch implementation (useful for testing). */
  fetch?: typeof globalThis.fetch | undefined;
};

export type YoutubeSearchResult = {
  videoId: string;
  title: string;
  url: string;
  channelId: string | null;
  channelTitle: string | null;
  publishedAt: string | null;
  description: string | null;
};

export type YoutubeVideo = {
  videoId: string;
  title: string;
  url: string;
  description: string | null;
  channelId: string | null;
  channelTitle: string | null;
  publishedAt: string | null;
  tags: string[];
  duration: string | null;
  durationSeconds: number | null;
  definition: string | null;
  captionsAvailable: boolean | null;
  liveBroadcastContent: string | null;
  viewCount: number | null;
  likeCount: number | null;
  commentCount: number | null;
};

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/;
const CHANNEL_HANDLE_PATTERN = /^@[A-Za-z0-9._-]{3,30}$/;

const DEFAULT_INSTRUCTIONS =
  "Use the YouTube tools to search videos, read one video's metadata and public statistics, and list a channel's recent uploads. `youtube_video` and `youtube_channel_videos` accept bare ids or URLs (youtube.com/watch, youtu.be, /shorts/, /embed/, /live/) and @handles. These tools return metadata, descriptions, and view counts, not the video's words: transcripts and captions are not available, so cite the video URL and check any quote against another source. Every call spends YouTube Data API quota, so search narrowly.";

/**
 * Normalizes a video reference into a YouTube video id. Accepts a bare 11-character id or a
 * youtube.com (watch, shorts, embed, live) or youtu.be URL.
 */
export function normalizeVideoId(raw: string): string {
  const trimmed = raw.trim();

  if (VIDEO_ID_PATTERN.test(trimmed)) return trimmed;

  let url: URL;

  try {
    url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    throw invalidVideoReference(raw);
  }

  const host = url.hostname.replace(/^(?:www\.|m\.)/i, "").toLowerCase();
  const segments = url.pathname.split("/").filter((segment) => segment.length > 0);
  let candidate: string | null = null;

  if (host === "youtu.be") {
    candidate = segments[0] ?? null;
  } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (segments[0] === "watch") candidate = url.searchParams.get("v");
    else if (["shorts", "embed", "live", "v"].includes(segments[0] ?? "")) {
      candidate = segments[1] ?? null;
    }
  }

  if (candidate === null || !VIDEO_ID_PATTERN.test(candidate)) throw invalidVideoReference(raw);

  return candidate;
}

function invalidVideoReference(raw: string): TypeError {
  return new TypeError(
    `"${raw}" is not a YouTube video. Use a bare 11-character id or a youtube.com, youtu.be, shorts, embed, or live URL.`,
  );
}

type ChannelReference = { kind: "id" | "handle"; value: string };

function normalizeChannelReference(raw: string): ChannelReference {
  const trimmed = raw.trim();

  if (CHANNEL_ID_PATTERN.test(trimmed)) return { kind: "id", value: trimmed };

  if (CHANNEL_HANDLE_PATTERN.test(trimmed)) return { kind: "handle", value: trimmed.slice(1) };

  let url: URL;

  try {
    url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    throw invalidChannelReference(raw);
  }

  const host = url.hostname.replace(/^(?:www\.|m\.)/i, "").toLowerCase();

  if (host !== "youtube.com" && host !== "youtube-nocookie.com") {
    throw invalidChannelReference(raw);
  }

  const segments = url.pathname.split("/").filter((segment) => segment.length > 0);
  const first = segments[0] ?? "";

  if (first === "channel" && segments[1] !== undefined && CHANNEL_ID_PATTERN.test(segments[1])) {
    return { kind: "id", value: segments[1] };
  }

  if (CHANNEL_HANDLE_PATTERN.test(first)) return { kind: "handle", value: first.slice(1) };

  throw invalidChannelReference(raw);
}

function invalidChannelReference(raw: string): TypeError {
  return new TypeError(
    `"${raw}" is not a YouTube channel. Use a channel id ("UC…"), an @handle, or a youtube.com/channel/… or youtube.com/@… URL.`,
  );
}

/**
 * The YouTube Data API v3 toolkit: `youtube_search`, `youtube_video`, and
 * `youtube_channel_videos`. Requires a YouTube Data API key. Video transcripts and captions are
 * not part of the toolkit: the timedtext endpoint needs a proof-of-origin token and
 * `captions.download` needs owner OAuth.
 */
export function youtube(options: YoutubeOptions): Toolkit {
  const maxResults = options.maxResults ?? 5;
  const maxResultsLimit = options.maxResultsLimit ?? 50;
  const maxChars = options.maxChars ?? 1_000;
  const maxBytes = options.maxBytes ?? 4_000_000;
  const timeoutMs = options.timeoutMs ?? 20_000;

  for (const [name, value] of [
    ["maxResults", maxResults],
    ["maxResultsLimit", maxResultsLimit],
    ["maxChars", maxChars],
    ["maxBytes", maxBytes],
  ] as const) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new RangeError(`youtube ${name} must be a positive safe integer.`);
    }
  }

  if (maxResultsLimit > 50) {
    throw new RangeError("youtube maxResultsLimit must be <= 50, the YouTube Data API page size.");
  }

  if (maxResultsLimit < maxResults) {
    throw new RangeError("youtube maxResultsLimit must be >= maxResults.");
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("youtube timeoutMs must be a positive finite number.");
  }

  const client = createYoutubeClient({
    apiKey: options.apiKey,
    baseUrl: options.baseUrl,
    fetch: options.fetch,
    timeoutMs,
    maxBytes,
  });

  const bound = (value: string | null): string | null => {
    if (value === null) return null;

    return truncateText(value, maxChars).text;
  };

  const searchTool = createTool({
    name: "youtube_search",
    description:
      "Search YouTube videos and return each video's id, URL, title, channel, publish date, and description.",
    inputSchema: z.object({
      query: z.string().min(1).describe('What to search for, e.g. "rust ownership explained".'),
      maxResults: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(`Videos to return (default ${maxResults}, at most ${maxResultsLimit}).`),
      order: z
        .enum(["relevance", "date", "viewCount", "rating"])
        .optional()
        .describe("Result order. Default relevance."),
      channelId: z.string().optional().describe("Only search inside this channel id (UC…)."),
    }),
    async handler(args, context) {
      const limit = args.maxResults ?? maxResults;

      if (limit > maxResultsLimit) {
        throw new RangeError(`youtube_search maxResults must be <= ${maxResultsLimit}.`);
      }

      const params: Record<string, YoutubeParamValue> = {
        part: "snippet",
        type: "video",
        q: args.query,
        maxResults: limit,
        order: args.order ?? "relevance",
      };

      if (args.channelId !== undefined) params.channelId = args.channelId.trim();

      const payload = await client.request("search", params, { abortSignal: context.abortSignal });
      const results: YoutubeSearchResult[] = [];

      for (const item of asArray(payload.items)) {
        const snippet = asRecord(asRecord(item)?.snippet);
        const videoId = asString(asRecord(asRecord(item)?.id)?.videoId);

        if (snippet === undefined || videoId === undefined) continue;

        results.push({
          videoId,
          title: asString(snippet.title) ?? "",
          url: `https://www.youtube.com/watch?v=${videoId}`,
          channelId: asString(snippet.channelId) ?? null,
          channelTitle: asString(snippet.channelTitle) ?? null,
          publishedAt: asString(snippet.publishedAt) ?? null,
          description: bound(asString(snippet.description) ?? null),
        });
      }

      return {
        query: args.query,
        returned: results.length,
        totalResults: asNumber(asRecord(payload.pageInfo)?.totalResults),
        results,
      };
    },
  });

  const videoTool = createTool({
    name: "youtube_video",
    description:
      "Read one YouTube video by id or URL: title, description, tags, duration, publish date, and view/like/comment counts.",
    inputSchema: z.object({
      video: z
        .string()
        .min(1)
        .describe(
          'Video id or URL, e.g. "dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ", or a /shorts/, /embed/, or /live/ URL.',
        ),
    }),
    async handler(args, context) {
      const videoId = normalizeVideoId(args.video);
      const payload = await client.request(
        "videos",
        { part: "snippet,statistics,contentDetails", id: videoId },
        { abortSignal: context.abortSignal },
      );
      const item = asRecord(asArray(payload.items)[0]);

      if (item === undefined) throw new Error(`YouTube has no video with id "${videoId}".`);

      return toVideo(item, videoId, bound);
    },
  });

  const channelVideosTool = createTool({
    name: "youtube_channel_videos",
    description:
      "List a YouTube channel's recent uploads with ids, URLs, titles, publish dates, and descriptions.",
    inputSchema: z.object({
      channel: z
        .string()
        .min(1)
        .describe('Channel id ("UC…"), @handle, or youtube.com channel URL.'),
      maxResults: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(`Uploads to return (default ${maxResults}, at most ${maxResultsLimit}).`),
    }),
    async handler(args, context) {
      const limit = args.maxResults ?? maxResults;

      if (limit > maxResultsLimit) {
        throw new RangeError(`youtube_channel_videos maxResults must be <= ${maxResultsLimit}.`);
      }

      const reference = normalizeChannelReference(args.channel);
      const channelParams: Record<string, YoutubeParamValue> = {
        part: "snippet,contentDetails",
      };

      if (reference.kind === "id") channelParams.id = reference.value;
      else channelParams.forHandle = reference.value;

      const channelPayload = await client.request("channels", channelParams, {
        abortSignal: context.abortSignal,
      });
      const channel = asRecord(asArray(channelPayload.items)[0]);

      if (channel === undefined) {
        throw new Error(`YouTube has no channel matching "${args.channel}".`);
      }

      const uploads = asString(
        asRecord(asRecord(channel.contentDetails)?.relatedPlaylists)?.uploads,
      );

      if (uploads === undefined) {
        throw new Error(`YouTube channel "${args.channel}" has no uploads playlist.`);
      }

      const playlistPayload = await client.request(
        "playlistItems",
        { part: "snippet", playlistId: uploads, maxResults: limit },
        { abortSignal: context.abortSignal },
      );
      const videos: YoutubeSearchResult[] = [];

      for (const entry of asArray(playlistPayload.items)) {
        const snippet = asRecord(asRecord(entry)?.snippet);
        const videoId = asString(asRecord(snippet?.resourceId)?.videoId);

        if (snippet === undefined || videoId === undefined) continue;

        videos.push({
          videoId,
          title: asString(snippet.title) ?? "",
          url: `https://www.youtube.com/watch?v=${videoId}`,
          channelId: asString(snippet.channelId) ?? asString(channel.id) ?? null,
          channelTitle:
            asString(snippet.channelTitle) ?? asString(asRecord(channel.snippet)?.title) ?? null,
          publishedAt: asString(snippet.publishedAt) ?? null,
          description: bound(asString(snippet.description) ?? null),
        });
      }

      return {
        channelId: asString(channel.id) ?? null,
        channelTitle: asString(asRecord(channel.snippet)?.title) ?? null,
        uploadsPlaylistId: uploads,
        returned: videos.length,
        videos,
      };
    },
  });

  return createToolkit<YoutubeToolName>(
    { name: "youtube", tools: [searchTool, videoTool, channelVideosTool] },
    { ...options, instructions: options.instructions ?? DEFAULT_INSTRUCTIONS },
  );
}

function toVideo(
  item: Record<string, unknown>,
  videoId: string,
  bound: (value: string | null) => string | null,
): YoutubeVideo {
  const snippet = asRecord(item.snippet) ?? {};
  const statistics = asRecord(item.statistics) ?? {};
  const contentDetails = asRecord(item.contentDetails) ?? {};
  const duration = asString(contentDetails.duration) ?? null;
  const tags = asArray(snippet.tags).filter((tag): tag is string => typeof tag === "string");
  const captionsAvailable =
    contentDetails.caption === undefined ? null : contentDetails.caption === "true";

  return {
    videoId,
    title: asString(snippet.title) ?? "",
    url: `https://www.youtube.com/watch?v=${videoId}`,
    description: bound(asString(snippet.description) ?? null),
    channelId: asString(snippet.channelId) ?? null,
    channelTitle: asString(snippet.channelTitle) ?? null,
    publishedAt: asString(snippet.publishedAt) ?? null,
    tags,
    duration,
    durationSeconds: duration === null ? null : parseIsoDurationSeconds(duration),
    definition: asString(contentDetails.definition) ?? null,
    captionsAvailable,
    liveBroadcastContent: asString(snippet.liveBroadcastContent) ?? null,
    viewCount: asNumber(statistics.viewCount),
    likeCount: asNumber(statistics.likeCount),
    commentCount: asNumber(statistics.commentCount),
  };
}

/**
 * Converts a YouTube ISO 8601 duration (`PT1H2M3S`, `P1DT12H`, `PT45S`) into seconds.
 * Returns `null` when the value is not a duration this parser understands.
 */
export function parseIsoDurationSeconds(raw: string): number | null {
  const match = /^P(?:(\d+)D)?(?:T(?=\d)(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(raw.trim());

  if (match === null || (match[1] ?? match[2] ?? match[3] ?? match[4]) === undefined) {
    return null;
  }

  const days = Number(match[1] ?? 0);
  const hours = Number(match[2] ?? 0);
  const minutes = Number(match[3] ?? 0);
  const seconds = Number(match[4] ?? 0);

  return days * 86_400 + hours * 3_600 + minutes * 60 + seconds;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;

  if (typeof value !== "string") return null;

  const trimmed = value.trim();

  if (trimmed.length === 0) return null;

  const parsed = Number(trimmed);

  return Number.isFinite(parsed) ? parsed : null;
}
