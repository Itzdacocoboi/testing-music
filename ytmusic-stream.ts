import { Innertube, UniversalCache } from "youtubei.js";

type ResolvedStream = {
  url: string;
  mimeType: string;
  contentLength?: number | undefined;
  bitrate: number;
  userAgent: string;
  expiresAt: number;
};

type RawFormat = {
  url?: string | undefined;
  mimeType?: string | undefined;
  bitrate?: number | undefined;
  averageBitrate?: number | undefined;
  contentLength?: string | number | undefined;
  audioQuality?: string | undefined;
  hasVideo?: boolean | undefined;
  hasAudio?: boolean | undefined;
};

const streamCache = new Map<string, ResolvedStream>();
const MAX_CACHE_SIZE = 200;

let innertubePromise: Promise<Innertube> | null = null;

async function getInnertube(): Promise<Innertube> {
  if (!innertubePromise) {
    const cookie =
      typeof process !== "undefined" ? process.env["YOUTUBE_COOKIE"] || undefined : undefined;
    innertubePromise = Innertube.create({
      cache: new UniversalCache(false),
      generate_session_locally: true,
      retrieve_player: true,
      ...(cookie ? { cookie } : {}),
    }).catch((err) => {
      innertubePromise = null;
      throw err;
    });
  }
  return innertubePromise;
}

const VALID_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const VALID_RANGE_RE = /^bytes=\d+-\d*$/;

function isAllowedMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host.endsWith(".googlevideo.com") || host === "googlevideo.com";
  } catch {
    return false;
  }
}

function getExpireTimestampMs(mediaUrl: string): number {
  const defaultExpiry = Date.now() + 15 * 60 * 1000;
  try {
    const parsed = new URL(mediaUrl);
    const exp = Number(parsed.searchParams.get("expire"));
    if (Number.isFinite(exp) && exp > 0) {
      // Refresh 2 minutes early
      return Math.min(defaultExpiry, exp * 1000 - 120_000);
    }
  } catch {
    // ignore
  }
  return defaultExpiry;
}

function pickBestAudioFormat(formats: RawFormat[]): RawFormat | null {
  const audioOnly = formats.filter((f) => {
    if (!f.url || !isAllowedMediaUrl(f.url)) return false;
    const mime = (f.mimeType ?? "").toLowerCase();
    if (mime.startsWith("audio/")) return true;
    return f.hasAudio === true && f.hasVideo === false;
  });

  if (audioOnly.length === 0) return null;

  // Prefer highest bitrate audio/mp4 or audio/webm (Opus), targeting 160-256kbps
  const scored = audioOnly.map((f) => {
    const mime = (f.mimeType ?? "").toLowerCase();
    const bitrate = Number(f.averageBitrate ?? f.bitrate ?? 0);
    let score = bitrate;

    // Slight preference for mp4/aac & opus webm (universal HTML5 audio support)
    if (mime.includes("audio/mp4")) score += 30_000;
    else if (mime.includes("audio/webm") && mime.includes("opus")) score += 25_000;

    // Prefer 128-260kbps sweet spot
    if (bitrate >= 128_000 && bitrate <= 265_000) score += 20_000;
    return { f, score, bitrate };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.f ?? null;
}

type DirectClientProfile = {
  name: string;
  userAgent: string;
  context: Record<string, unknown>;
};

const DIRECT_CLIENTS: DirectClientProfile[] = [
  {
    name: "ANDROID_VR",
    userAgent:
      "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
    context: {
      client: {
        clientName: "ANDROID_VR",
        clientVersion: "1.60.19",
        deviceMake: "Oculus",
        deviceModel: "Quest 3",
        osName: "Android",
        osVersion: "12L",
        androidSdkVersion: 32,
        hl: "en",
        gl: "US",
      },
    },
  },
  {
    name: "IOS",
    userAgent: "com.google.ios.youtube/19.45.4 (iPhone16,2; U; CPU iOS 18_1_0 like Mac OS X;)",
    context: {
      client: {
        clientName: "IOS",
        clientVersion: "19.45.4",
        deviceMake: "Apple",
        deviceModel: "iPhone16,2",
        osName: "iPhone",
        osVersion: "18.1.0.22B83",
        hl: "en",
        gl: "US",
      },
    },
  },
  {
    name: "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
    userAgent: "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version",
    context: {
      client: {
        clientName: "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
        clientVersion: "2.0",
        hl: "en",
        gl: "US",
      },
      thirdParty: {
        embedUrl: "https://www.youtube.com/",
      },
    },
  },
];

async function resolveViaDirectInnerTube(videoId: string): Promise<ResolvedStream | null> {
  for (const profile of DIRECT_CLIENTS) {
    try {
      const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": profile.userAgent,
          Origin: "https://www.youtube.com",
          Referer: "https://www.youtube.com/",
        },
        body: JSON.stringify({
          videoId,
          context: profile.context,
          contentCheckOk: true,
          racyCheckOk: true,
        }),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        streamingData?: { adaptiveFormats?: RawFormat[]; formats?: RawFormat[] };
      };
      const allFormats = [
        ...(json.streamingData?.adaptiveFormats ?? []),
        ...(json.streamingData?.formats ?? []),
      ];
      const best = pickBestAudioFormat(allFormats);
      if (best?.url) {
        const mimeType = (best.mimeType ?? "audio/mp4").split(";")[0]?.trim() || "audio/mp4";
        const contentLength = best.contentLength ? Number(best.contentLength) : undefined;
        return {
          url: best.url,
          mimeType,
          contentLength: Number.isFinite(contentLength) ? contentLength : undefined,
          bitrate: Number(best.averageBitrate ?? best.bitrate ?? 128_000),
          userAgent: profile.userAgent,
          expiresAt: getExpireTimestampMs(best.url),
        };
      }
    } catch {
      // try next client
    }
  }
  return null;
}

async function resolveViaYoutubei(videoId: string): Promise<ResolvedStream | null> {
  try {
    const yt = await getInnertube();
    const clients = ["ANDROID_VR", "IOS", "TV_EMBEDDED", "WEB"] as const;

    for (const client of clients) {
      try {
        const info = await yt.getBasicInfo(videoId, { client });
        const rawFormats = [
          ...(info.streaming_data?.adaptive_formats ?? []),
          ...(info.streaming_data?.formats ?? []),
        ];

        const candidates: RawFormat[] = [];
        for (const f of rawFormats) {
          if (!f.has_audio || f.has_video) continue;
          let resolvedUrl = f.url;
          if (!resolvedUrl && yt.session.player) {
            try {
              resolvedUrl = await f.decipher(yt.session.player);
            } catch {
              continue;
            }
          }
          if (!resolvedUrl) continue;
          candidates.push({
            url: resolvedUrl,
            mimeType: f.mime_type,
            bitrate: f.bitrate,
            averageBitrate: f.average_bitrate,
            contentLength: f.content_length,
            hasAudio: f.has_audio,
            hasVideo: f.has_video,
          });
        }

        const best = pickBestAudioFormat(candidates);
        if (best?.url) {
          const mimeType = (best.mimeType ?? "audio/mp4").split(";")[0]?.trim() || "audio/mp4";
          const contentLength = best.contentLength ? Number(best.contentLength) : undefined;
          return {
            url: best.url,
            mimeType,
            contentLength: Number.isFinite(contentLength) ? contentLength : undefined,
            bitrate: Number(best.averageBitrate ?? best.bitrate ?? 128_000),
            userAgent:
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
            expiresAt: getExpireTimestampMs(best.url),
          };
        }
      } catch {
        // try next youtubei client
      }
    }
  } catch (err) {
    console.warn("[ytmusic-stream] youtubei.js fallback error:", err);
  }
  return null;
}

function setCachedStream(videoId: string, resolved: ResolvedStream) {
  if (streamCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = streamCache.keys().next().value;
    if (oldestKey) streamCache.delete(oldestKey);
  }
  streamCache.set(videoId, resolved);
}

export async function resolveAudioStream(
  videoId: string,
  forceRefresh = false,
): Promise<ResolvedStream> {
  if (!VALID_VIDEO_ID_RE.test(videoId)) {
    throw new Error("Invalid videoId");
  }

  if (!forceRefresh) {
    const cached = streamCache.get(videoId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached;
    }
  }

  // Try fast direct InnerTube clients first (ANDROID_VR / IOS / TV_EMBEDDED), then youtubei.js decipher
  const direct = await resolveViaDirectInnerTube(videoId);
  if (direct) {
    setCachedStream(videoId, direct);
    return direct;
  }

  const viaLib = await resolveViaYoutubei(videoId);
  if (viaLib) {
    setCachedStream(videoId, viaLib);
    return viaLib;
  }

  throw new Error("Unable to resolve playable audio stream for this track");
}

export async function proxyAudioStream(videoId: string, request: Request): Promise<Response> {
  if (!VALID_VIDEO_ID_RE.test(videoId)) {
    return Response.json({ error: "Invalid video ID" }, { status: 400 });
  }

  const rawRange = request.headers.get("range");
  const safeRange = rawRange && VALID_RANGE_RE.test(rawRange.trim()) ? rawRange.trim() : null;
  const isHead = request.method === "HEAD";

  let resolved: ResolvedStream;
  try {
    resolved = await resolveAudioStream(videoId, false);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Stream unavailable" },
      { status: 502 },
    );
  }

  const fetchUpstream = async (stream: ResolvedStream): Promise<Response> => {
    const headers: Record<string, string> = {
      "User-Agent": stream.userAgent,
      Accept: "*/*",
      "Accept-Encoding": "identity",
    };
    if (safeRange) {
      headers["Range"] = safeRange;
    } else {
      headers["Range"] = "bytes=0-";
    }
    return fetch(stream.url, {
      method: isHead ? "HEAD" : "GET",
      headers,
    });
  };

  let upstream = await fetchUpstream(resolved);

  // If cached signed URL expired or returned 403/410, refresh once automatically
  if (upstream.status === 403 || upstream.status === 410 || upstream.status === 404) {
    streamCache.delete(videoId);
    try {
      resolved = await resolveAudioStream(videoId, true);
      upstream = await fetchUpstream(resolved);
    } catch {
      return Response.json({ error: "Audio stream expired and refresh failed" }, { status: 502 });
    }
  }

  if (!upstream.ok && upstream.status !== 206) {
    return Response.json(
      { error: `Upstream audio returned HTTP ${upstream.status}` },
      { status: 502 },
    );
  }

  const responseHeaders = new Headers();
  responseHeaders.set(
    "Content-Type",
    upstream.headers.get("content-type") || resolved.mimeType || "audio/mp4",
  );
  responseHeaders.set("Accept-Ranges", "bytes");
  responseHeaders.set("Cache-Control", "private, max-age=300");

  const contentLength = upstream.headers.get("content-length");
  if (contentLength) {
    responseHeaders.set("Content-Length", contentLength);
  }
  const contentRange = upstream.headers.get("content-range");
  if (contentRange) {
    responseHeaders.set("Content-Range", contentRange);
  }

  const status = safeRange && (upstream.status === 206 || contentRange) ? 206 : upstream.status;

  return new Response(isHead ? null : upstream.body, {
    status,
    headers: responseHeaders,
  });
}
