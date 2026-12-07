import type { LyricLine, LyricsResponse } from "../lib/types";
import { ytMusicPost } from "./ytmusic-innertube";

type AnyObj = Record<string, unknown>;

function asObj(v: unknown): AnyObj | undefined {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as AnyObj) : undefined;
}

function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function cleanTrackTitle(raw: string): string {
  return raw
    .replace(
      /\s*[([](?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|lyrics?|full\s*song|full\s*video|hd|4k|audio|visualizer|feat\.?[^)\]]*|ft\.?[^)\]]*|from\s+[^)\]]*)[)\]]/gi,
      "",
    )
    .replace(/\s*-\s*(?:official\s*video|lyric\s*video|lyrics|full\s*song).*$/i, "")
    .replace(/\s*\|\s*.*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanPrimaryArtist(raw: string): string {
  const first = raw.split(",")[0] ?? raw;
  return first
    .replace(/\s*-\s*topic$/i, "")
    .replace(/\s*(?:vevo|official)$/i, "")
    .trim();
}

export function parseLrc(lrcText: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const rows = lrcText.split(/\r?\n/);

  for (const row of rows) {
    const matches = [...row.matchAll(/\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
    if (matches.length === 0) continue;
    const text = row.replace(/\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g, "").trim();
    if (!text) continue;

    for (const m of matches) {
      const mins = Number(m[1] ?? 0);
      const secs = Number(m[2] ?? 0);
      const fracStr = m[3] ?? "0";
      const ms =
        fracStr.length === 1
          ? Number(fracStr) * 100
          : fracStr.length === 2
            ? Number(fracStr) * 10
            : Number(fracStr.slice(0, 3));
      const startTimeMs = mins * 60_000 + secs * 1000 + ms;
      if (Number.isFinite(startTimeMs)) {
        lines.push({ startTimeMs, text });
      }
    }
  }

  lines.sort((a, b) => a.startTimeMs - b.startTimeMs);
  return lines;
}

function parsePlainLyrics(plainText: string): LyricLine[] {
  return plainText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((text) => ({ startTimeMs: 0, text }));
}

type LrcLibItem = {
  id?: number;
  trackName?: string;
  artistName?: string;
  duration?: number;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
};

async function fetchFromLrcLib(
  title?: string,
  artist?: string,
  durationSec?: number,
): Promise<LyricsResponse | null> {
  if (!title) return null;
  const cleanedTitle = cleanTrackTitle(title);
  const cleanedArtist = artist ? cleanPrimaryArtist(artist) : "";
  if (!cleanedTitle) return null;

  const headers = {
    "User-Agent": "VelvetMusicWeb/1.0 (https://github.com/UmangSattawan/Velvet)",
    Accept: "application/json",
  };

  // 1. Exact match via lrclib.net/api/get
  if (cleanedArtist) {
    try {
      const qs = new URLSearchParams({
        track_name: cleanedTitle,
        artist_name: cleanedArtist,
      });
      if (durationSec && durationSec > 10) {
        qs.set("duration", String(Math.round(durationSec)));
      }
      const res = await fetch(`https://lrclib.net/api/get?${qs.toString()}`, { headers });
      if (res.ok) {
        const data = (await res.json()) as LrcLibItem;
        if (data.syncedLyrics) {
          const lines = parseLrc(data.syncedLyrics);
          if (lines.length > 0) {
            return { isSynced: true, source: "LRCLIB", lines };
          }
        }
        if (data.plainLyrics) {
          const lines = parsePlainLyrics(data.plainLyrics);
          if (lines.length > 0) {
            return { isSynced: false, source: "LRCLIB", lines };
          }
        }
      }
    } catch {
      // fall through to search
    }
  }

  // 2. Fuzzy search via lrclib.net/api/search
  try {
    const qs = new URLSearchParams({
      q: cleanedArtist ? `${cleanedTitle} ${cleanedArtist}` : cleanedTitle,
    });
    const res = await fetch(`https://lrclib.net/api/search?${qs.toString()}`, { headers });
    if (res.ok) {
      const results = (await res.json()) as LrcLibItem[];
      if (Array.isArray(results) && results.length > 0) {
        // Score candidates: prefer synced lyrics & close duration match
        const scored = results
          .filter((item) => item.syncedLyrics || item.plainLyrics)
          .map((item) => {
            let score = item.syncedLyrics ? 100 : 10;
            if (durationSec && typeof item.duration === "number") {
              const diff = Math.abs(item.duration - durationSec);
              if (diff <= 3) score += 50;
              else if (diff <= 8) score += 25;
              else if (diff > 25) score -= 40;
            }
            const tLower = (item.trackName ?? "").toLowerCase();
            if (tLower === cleanedTitle.toLowerCase()) score += 30;
            else if (tLower.includes(cleanedTitle.toLowerCase())) score += 15;
            return { item, score };
          });

        scored.sort((a, b) => b.score - a.score);
        const best = scored[0]?.item;
        if (best?.syncedLyrics) {
          const lines = parseLrc(best.syncedLyrics);
          if (lines.length > 0) {
            return { isSynced: true, source: "LRCLIB", lines };
          }
        }
        if (best?.plainLyrics) {
          const lines = parsePlainLyrics(best.plainLyrics);
          if (lines.length > 0) {
            return { isSynced: false, source: "LRCLIB", lines };
          }
        }
      }
    }
  } catch {
    // ignore
  }

  return null;
}

async function fetchFromYtMusic(videoId: string): Promise<LyricsResponse | null> {
  try {
    const nextData = await ytMusicPost("next", { videoId, isAudioOnly: true });
    const watchRoot = asObj(
      asObj(asObj(nextData["contents"])?.["singleColumnMusicWatchNextResultsRenderer"])?.[
        "tabbedRenderer"
      ],
    );
    const tabs = asArr(asObj(watchRoot?.["watchNextTabbedResultsRenderer"])?.["tabs"]);

    let lyricsBrowseId = "";
    for (const t of tabs) {
      const tab = asObj(asObj(t)?.["tabRenderer"]);
      if (!tab) continue;
      const title = str(tab["title"]).toLowerCase();
      const bid = str(asObj(asObj(tab["endpoint"])?.["browseEndpoint"])?.["browseId"]);
      if (title.includes("lyric") || bid.startsWith("MPLYt_")) {
        lyricsBrowseId = bid;
        break;
      }
    }

    if (!lyricsBrowseId) return null;

    const browseData = await ytMusicPost("browse", { browseId: lyricsBrowseId });
    const sections = asArr(
      asObj(asObj(asObj(browseData["contents"])?.["sectionListRenderer"]))?.["contents"],
    );

    for (const secNode of sections) {
      const sec = asObj(secNode);
      if (!sec) continue;

      // Check timed lyrics renderer if returned
      const timed = asObj(sec["elementRenderer"]);
      void timed;

      // Standard YouTube Music lyrics shelf
      const descShelf = asObj(sec["musicDescriptionShelfRenderer"]);
      if (descShelf) {
        const descObj = asObj(descShelf["description"]);
        const runs = asArr(descObj?.["runs"])
          .map(asObj)
          .filter((x): x is AnyObj => Boolean(x));
        const text = runs.map((r) => str(r["text"])).join("");
        const footerRuns = asArr(asObj(descShelf["footer"])?.["runs"])
          .map(asObj)
          .filter((x): x is AnyObj => Boolean(x));
        const source =
          footerRuns
            .map((r) => str(r["text"]))
            .join("")
            .trim() || "YouTube Music";
        const lines = parsePlainLyrics(text);
        if (lines.length > 0) {
          return { isSynced: false, source, lines };
        }
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export async function fetchLyrics(options: {
  videoId: string;
  title?: string | undefined;
  artist?: string | undefined;
  durationSec?: number | undefined;
}): Promise<LyricsResponse> {
  const [lrcResult, ytResult] = await Promise.all([
    fetchFromLrcLib(options.title, options.artist, options.durationSec),
    fetchFromYtMusic(options.videoId),
  ]);

  // Prefer synced LRC lyrics whenever available
  if (lrcResult?.isSynced && lrcResult.lines.length > 0) {
    return lrcResult;
  }

  // Otherwise prefer YouTube Music official lyrics, then plain LRCLIB
  if (ytResult && ytResult.lines.length > 0) {
    return ytResult;
  }

  if (lrcResult && lrcResult.lines.length > 0) {
    return lrcResult;
  }

  return {
    isSynced: false,
    source: "none",
    lines: [],
  };
}
