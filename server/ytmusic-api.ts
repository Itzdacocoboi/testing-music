import {
  fetchBrowse,
  fetchHome,
  fetchRelated,
  fetchSearch,
  fetchSuggestions,
} from "./ytmusic-innertube";
import { fetchLyrics } from "./ytmusic-lyrics";
import { proxyAudioStream } from "./ytmusic-stream";

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const BROWSE_ID_RE = /^[a-zA-Z0-9_-]{2,128}$/;

function getGlParam(url: URL, request: Request): string {
  const explicit = url.searchParams.get("gl")?.toUpperCase().trim();
  if (explicit && /^[A-Z]{2}$/.test(explicit)) return explicit;

  const lang = request.headers.get("accept-language") || "";
  const regionMatch = lang.match(/-[A-Z]{2}\b/);
  if (regionMatch) {
    return regionMatch[0].slice(1);
  }
  return "US";
}

function jsonResponse(data: unknown, status = 200, maxAgeSec = 0): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
  };
  if (maxAgeSec > 0) {
    headers["Cache-Control"] = `public, max-age=${maxAgeSec}`;
  } else {
    headers["Cache-Control"] = "no-store";
  }
  return new Response(JSON.stringify(data), { status, headers });
}

export async function handleApiRequest(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (!pathname.startsWith("/api/")) {
    return null;
  }

  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const gl = getGlParam(url, request);

  try {
    // 1. GET /api/home
    if (pathname === "/api/home") {
      const params = url.searchParams.get("params")?.slice(0, 256) || undefined;
      const continuation = url.searchParams.get("continuation")?.slice(0, 1024) || undefined;
      const data = await fetchHome({ params, continuation, gl });
      return jsonResponse(data, 200, continuation ? 0 : 120);
    }

    // 2. GET /api/suggestions?q=...
    if (pathname === "/api/suggestions") {
      const q = (url.searchParams.get("q") ?? "").slice(0, 160);
      const data = await fetchSuggestions(q, gl);
      return jsonResponse(data, 200, 60);
    }

    // 3. GET /api/search?q=...&filter=...
    if (pathname === "/api/search") {
      const q = (url.searchParams.get("q") ?? "").slice(0, 200);
      const filter = url.searchParams.get("filter")?.slice(0, 32) || undefined;
      const data = await fetchSearch(q, filter, gl);
      return jsonResponse(data, 200, 60);
    }

    // 4. GET|HEAD /api/stream/:videoId
    if (pathname.startsWith("/api/stream/")) {
      const videoId = decodeURIComponent(pathname.slice("/api/stream/".length)).trim();
      if (!VIDEO_ID_RE.test(videoId)) {
        return jsonResponse({ error: "Invalid videoId" }, 400);
      }
      return await proxyAudioStream(videoId, request);
    }

    // 5. GET /api/related/:videoId
    if (pathname.startsWith("/api/related/")) {
      const videoId = decodeURIComponent(pathname.slice("/api/related/".length)).trim();
      if (!VIDEO_ID_RE.test(videoId)) {
        return jsonResponse({ error: "Invalid videoId" }, 400);
      }
      const data = await fetchRelated(videoId, gl);
      return jsonResponse(data, 200, 180);
    }

    // 6. GET /api/lyrics/:videoId?title=...&artist=...&duration=...
    if (pathname.startsWith("/api/lyrics/")) {
      const videoId = decodeURIComponent(pathname.slice("/api/lyrics/".length)).trim();
      if (!VIDEO_ID_RE.test(videoId)) {
        return jsonResponse({ error: "Invalid videoId" }, 400);
      }
      const title = url.searchParams.get("title")?.slice(0, 200) || undefined;
      const artist = url.searchParams.get("artist")?.slice(0, 200) || undefined;
      const durRaw = Number(url.searchParams.get("duration"));
      const durationSec = Number.isFinite(durRaw) && durRaw > 0 ? durRaw : undefined;
      const data = await fetchLyrics({ videoId, title, artist, durationSec });
      return jsonResponse(data, 200, 600);
    }

    // 7. GET /api/browse/:id
    if (pathname.startsWith("/api/browse/")) {
      const id = decodeURIComponent(pathname.slice("/api/browse/".length)).trim();
      if (!BROWSE_ID_RE.test(id)) {
        return jsonResponse({ error: "Invalid browse ID" }, 400);
      }
      const data = await fetchBrowse(id, gl);
      return jsonResponse(data, 200, 180);
    }

    return jsonResponse({ error: "API route not found" }, 404);
  } catch (err) {
    console.error(`[api] Error handling ${pathname}:`, err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : "Internal server error" },
      500,
    );
  }
}
