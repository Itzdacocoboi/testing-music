import type {
  ArtistRef,
  BrowseResponse,
  HomeResponse,
  HomeShelf,
  MoodChip,
  Playlist,
  RelatedResponse,
  SearchResponse,
  SearchTopResult,
  Song,
  SuggestionItem,
  SuggestionsResponse,
} from "../lib/types";

const YTMUSIC_API_BASE = "https://music.youtube.com/youtubei/v1";
const CLIENT_NAME = "WEB_REMIX";
const CLIENT_VERSION = "1.20250310.01.00";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

const SEARCH_FILTER_PARAMS: Record<string, string> = {
  songs: "EgWKAQIIAWoMEAMQBBAJEAoQBRAV",
  videos: "EgWKAQIQAWoMEAMQBBAJEAoQBRAV",
  albums: "EgWKAQIYAWoMEAMQBBAJEAoQBRAV",
  artists: "EgWKAQIgAWoMEAMQBBAJEAoQBRAV",
  playlists: "EgWKAQIoAWoMEAMQBBAJEAoQBRAV",
};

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

function getRuns(node: unknown): AnyObj[] {
  const obj = asObj(node);
  if (!obj) return [];
  return asArr(obj["runs"])
    .map(asObj)
    .filter((x): x is AnyObj => Boolean(x));
}

function getText(node: unknown): string {
  const obj = asObj(node);
  if (!obj) return "";
  const simple = str(obj["simpleText"]);
  if (simple) return simple;
  return getRuns(obj)
    .map((r) => str(r["text"]))
    .join("")
    .trim();
}

export function upgradeThumbnail(url?: string): string | undefined {
  if (!url || typeof url !== "string") return undefined;
  let cleaned = url.trim();
  if (cleaned.startsWith("//")) cleaned = `https:${cleaned}`;
  if (!cleaned.startsWith("http://") && !cleaned.startsWith("https://")) return undefined;

  if (
    cleaned.includes("lh3.googleusercontent.com") ||
    cleaned.includes("yt3.ggpht.com") ||
    cleaned.includes("yt3.googleusercontent.com")
  ) {
    // Strip existing sizing suffix and upgrade to crisp 544x544 square artwork
    const eqIdx = cleaned.indexOf("=w");
    const eqSIdx = cleaned.indexOf("=s");
    const cutIdx = eqIdx > 0 && eqSIdx > 0 ? Math.min(eqIdx, eqSIdx) : Math.max(eqIdx, eqSIdx);
    if (cutIdx > 0) {
      return `${cleaned.slice(0, cutIdx)}=w544-h544-l90-rj`;
    }
    return `${cleaned}=w544-h544-l90-rj`;
  }

  if (cleaned.includes("i.ytimg.com/vi/")) {
    return cleaned.replace(
      /\/(default|mqdefault|hqdefault|sddefault|hq720)\.(jpg|webp)(\?.*)?$/i,
      "/hqdefault.jpg",
    );
  }

  return cleaned;
}

function pickBestThumbnail(node: unknown): string | undefined {
  const obj = asObj(node);
  if (!obj) return undefined;

  const thumbs =
    asArr(
      asObj(obj["musicThumbnailRenderer"])?.["thumbnail"] &&
        asObj(asObj(obj["musicThumbnailRenderer"])?.["thumbnail"])?.["thumbnails"],
    ).length > 0
      ? asArr(asObj(asObj(obj["musicThumbnailRenderer"])?.["thumbnail"])?.["thumbnails"])
      : asArr(obj["thumbnails"]).length > 0
        ? asArr(obj["thumbnails"])
        : asArr(asObj(obj["thumbnail"])?.["thumbnails"]);

  let bestUrl: string | undefined;
  let bestArea = -1;
  for (const item of thumbs) {
    const t = asObj(item);
    if (!t) continue;
    const u = str(t["url"]);
    const w = typeof t["width"] === "number" ? t["width"] : 0;
    const h = typeof t["height"] === "number" ? t["height"] : 0;
    const area = w * h;
    if (u && area >= bestArea) {
      bestArea = area;
      bestUrl = u;
    }
  }
  return upgradeThumbnail(bestUrl);
}

const NON_ARTIST_LABELS = new Set([
  "song",
  "video",
  "single",
  "ep",
  "album",
  "playlist",
  "artist",
  "podcast",
  "episode",
  "live",
  "radio",
  "mix",
  "community playlist",
  "youtube music",
  "profile",
  "station",
]);

const DURATION_RE = /^\d{1,2}:\d{2}(:\d{2})?$/;
const YEAR_RE = /^(19|20)\d{2}$/;
const STATS_RE =
  /^\d[\d.,]*\s*[KMBT]?\+?\s*(plays?|views?|listeners?|monthly\s+listeners?|monthly\s+audience|subscribers?|songs?|tracks?|episodes?|videos?)$/i;
const PURE_SEP_RE = /^[\s,•·&|+/\-–—·•]+$/;

export function parseDurationToSec(dur?: string): number | undefined {
  if (!dur || !DURATION_RE.test(dur.trim())) return undefined;
  const parts = dur.trim().split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return undefined;
  if (parts.length === 2) {
    return (parts[0] ?? 0) * 60 + (parts[1] ?? 0);
  }
  if (parts.length === 3) {
    return (parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0);
  }
  return undefined;
}

function cleanArtistToken(raw: string): string {
  return raw
    .replace(/^[\s,•·&|+/\-–—]+/, "")
    .replace(/[\s,•·&|+/\-–—]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isMetadataNoise(text: string): boolean {
  const lower = text.toLowerCase().trim();
  if (!lower || PURE_SEP_RE.test(lower)) return true;
  if (NON_ARTIST_LABELS.has(lower)) return true;
  if (DURATION_RE.test(lower)) return true;
  if (YEAR_RE.test(lower)) return true;
  if (STATS_RE.test(lower)) return true;
  if (/^\d+\s*(songs?|tracks?)$/i.test(lower)) return true;
  return false;
}

/**
 * Clean Artist Mapping & Metadata Extractor:
 * Handles YouTube Music's multi-run subtitle/flexColumns cleanly so artists never
 * contain broken `, ,` separators, view counts, durations, or "Song •" prefixes.
 */
export function parseArtistsAndMeta(runs: AnyObj[]): {
  artists: ArtistRef[];
  artistText: string;
  album?: string | undefined;
  albumId?: string | undefined;
  duration?: string | undefined;
  durationSec?: number | undefined;
} {
  // Split runs into bullet-delimited groups (" • ")
  const groups: AnyObj[][] = [[]];
  for (const run of runs) {
    const t = str(run["text"]);
    if (!t) continue;
    if (t.includes("•") || t.includes("·")) {
      const parts = t.split(/[•·]/);
      parts.forEach((part, idx) => {
        const trimmed = part.trim();
        if (trimmed) {
          groups[groups.length - 1]?.push({ ...run, text: trimmed });
        }
        if (idx < parts.length - 1) {
          groups.push([]);
        }
      });
    } else {
      groups[groups.length - 1]?.push(run);
    }
  }

  const artists: ArtistRef[] = [];
  const seenArtists = new Set<string>();
  let album: string | undefined;
  let albumId: string | undefined;
  let duration: string | undefined;

  const pushArtist = (name: string, browseId?: string) => {
    const cleaned = cleanArtistToken(name);
    if (!cleaned || isMetadataNoise(cleaned)) return;
    const key = cleaned.toLowerCase();
    if (seenArtists.has(key)) {
      // Upgrade browseId if we didn't have one before
      if (browseId) {
        const existing = artists.find((a) => a.name.toLowerCase() === key);
        if (existing && !existing.browseId) existing.browseId = browseId;
      }
      return;
    }
    seenArtists.add(key);
    artists.push(browseId ? { name: cleaned, browseId } : { name: cleaned });
  };

  // First pass: capture durations, albums, and explicitly-typed artist links
  const nonEmptyGroups = groups.filter((g) => g.length > 0);
  const candidateArtistGroups: AnyObj[][] = [];

  for (const group of nonEmptyGroups) {
    const fullGroupText = group
      .map((r) => str(r["text"]))
      .join("")
      .trim();
    if (!fullGroupText) continue;

    if (DURATION_RE.test(fullGroupText)) {
      duration = fullGroupText;
      continue;
    }
    if (isMetadataNoise(fullGroupText)) {
      continue;
    }

    // Check if the group explicitly links to an album or artist
    let groupIsAlbum = false;
    let groupHasExplicitArtist = false;

    for (const run of group) {
      const text = str(run["text"]).trim();
      if (!text || PURE_SEP_RE.test(text)) continue;
      const browseEp = asObj(asObj(run["navigationEndpoint"])?.["browseEndpoint"]);
      const browseId = str(browseEp?.["browseId"]);
      const pageType = str(
        asObj(
          asObj(browseEp?.["browseEndpointContextSupportedConfigs"])?.[
            "browseEndpointContextMusicConfig"
          ],
        )?.["pageType"],
      );

      if (pageType === "MUSIC_PAGE_TYPE_ALBUM" || browseId.startsWith("MPREb_")) {
        groupIsAlbum = true;
        if (!album) {
          album = text;
          if (browseId) albumId = browseId;
        }
      } else if (
        pageType === "MUSIC_PAGE_TYPE_ARTIST" ||
        pageType === "MUSIC_PAGE_TYPE_USER_CHANNEL" ||
        browseId.startsWith("UC")
      ) {
        groupHasExplicitArtist = true;
        pushArtist(text, browseId || undefined);
      }
    }

    if (!groupIsAlbum && !groupHasExplicitArtist) {
      candidateArtistGroups.push(group);
    }
  }

  // Second pass: if no explicit artist links were present, parse the first candidate group cleanly
  if (artists.length === 0 && candidateArtistGroups.length > 0) {
    const primaryGroup = candidateArtistGroups[0] ?? [];
    for (const run of primaryGroup) {
      const raw = str(run["text"]);
      if (!raw || PURE_SEP_RE.test(raw)) continue;
      const browseEp = asObj(asObj(run["navigationEndpoint"])?.["browseEndpoint"]);
      const browseId = str(browseEp?.["browseId"]) || undefined;
      // Split comma / ampersand separated unlinked artist strings cleanly
      if (!browseId && (raw.includes(",") || raw.includes("&"))) {
        const splitNames = raw.split(/\s*(?:,|&|\bfeat\.?\b|\bft\.?\b)\s*/i);
        for (const piece of splitNames) {
          pushArtist(piece);
        }
      } else {
        pushArtist(raw, browseId);
      }
    }
    // If there's a second candidate group and no album yet, it's typically the album name
    if (!album && candidateArtistGroups.length > 1) {
      const albumText = (candidateArtistGroups[1] ?? [])
        .map((r) => str(r["text"]))
        .join("")
        .trim();
      if (albumText && !isMetadataNoise(albumText)) {
        album = albumText;
      }
    }
  } else if (!album && candidateArtistGroups.length > 0) {
    // Explicit artist was found, remaining candidate group might be album
    const albumText = (candidateArtistGroups[0] ?? [])
      .map((r) => str(r["text"]))
      .join("")
      .trim();
    if (albumText && !isMetadataNoise(albumText)) {
      album = albumText;
    }
  }

  const artistText = artists.map((a) => a.name).join(", ");
  const durationSec = parseDurationToSec(duration);

  return {
    artists,
    artistText: artistText || "Unknown Artist",
    album,
    albumId,
    duration,
    durationSec,
  };
}

function buildContext(gl = "US") {
  const safeGl = /^[A-Z]{2}$/.test(gl) ? gl : "US";
  return {
    client: {
      clientName: CLIENT_NAME,
      clientVersion: CLIENT_VERSION,
      hl: "en",
      gl: safeGl,
      utcOffsetMinutes: 0,
    },
    user: {
      lockedSafetyMode: false,
    },
  };
}

export async function ytMusicPost(
  endpoint: string,
  body: Record<string, unknown>,
  gl = "US",
): Promise<AnyObj> {
  const url = `${YTMUSIC_API_BASE}/${endpoint}?prettyPrint=false`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": USER_AGENT,
      Origin: "https://music.youtube.com",
      Referer: "https://music.youtube.com/",
      "X-YouTube-Client-Name": "67",
      "X-YouTube-Client-Version": CLIENT_VERSION,
      "Accept-Language": "en-US,en;q=0.9",
    },
    body: JSON.stringify({
      context: buildContext(gl),
      ...body,
    }),
  });

  if (!res.ok) {
    throw new Error(`InnerTube ${endpoint} failed with HTTP ${res.status}`);
  }
  return (await res.json()) as AnyObj;
}

function extractVideoIdFromNavigation(nav: unknown): string {
  const obj = asObj(nav);
  if (!obj) return "";
  const watchEp = asObj(obj["watchEndpoint"]);
  if (watchEp && str(watchEp["videoId"])) return str(watchEp["videoId"]);
  const watchPl = asObj(obj["watchPlaylistEndpoint"]);
  if (watchPl && str(watchPl["videoId"])) return str(watchPl["videoId"]);
  return "";
}

function extractBrowseIdFromNavigation(nav: unknown): { browseId: string; pageType: string } {
  const obj = asObj(nav);
  if (!obj) return { browseId: "", pageType: "" };
  const browseEp = asObj(obj["browseEndpoint"]);
  const browseId = str(browseEp?.["browseId"]);
  const pageType = str(
    asObj(
      asObj(browseEp?.["browseEndpointContextSupportedConfigs"])?.[
        "browseEndpointContextMusicConfig"
      ],
    )?.["pageType"],
  );
  if (browseId) return { browseId, pageType };

  const watchPl = asObj(obj["watchPlaylistEndpoint"]);
  const plId = str(watchPl?.["playlistId"]);
  if (plId)
    return {
      browseId: plId.startsWith("VL") ? plId : `VL${plId}`,
      pageType: "MUSIC_PAGE_TYPE_PLAYLIST",
    };
  return { browseId: "", pageType: "" };
}

function mapPageType(pageType: string, browseId: string): "playlist" | "album" | "artist" {
  if (pageType === "MUSIC_PAGE_TYPE_ARTIST" || browseId.startsWith("UC")) return "artist";
  if (pageType === "MUSIC_PAGE_TYPE_ALBUM" || browseId.startsWith("MPREb_")) return "album";
  return "playlist";
}

function parseResponsiveListItem(
  renderer: AnyObj,
  fallback?: {
    cover?: string | undefined;
    album?: string | undefined;
    albumId?: string | undefined;
    artist?: string | undefined;
  },
): { song?: Song; card?: Playlist } {
  const flexCols = asArr(renderer["flexColumns"])
    .map(asObj)
    .filter((x): x is AnyObj => Boolean(x));
  const firstCol = asObj(flexCols[0]?.["musicResponsiveListItemFlexColumnRenderer"]);
  const secondCol = asObj(flexCols[1]?.["musicResponsiveListItemFlexColumnRenderer"]);
  const thirdCol = asObj(flexCols[2]?.["musicResponsiveListItemFlexColumnRenderer"]);

  const fixedCols = asArr(renderer["fixedColumns"])
    .map(asObj)
    .filter((x): x is AnyObj => Boolean(x));
  const fixedColText = fixedCols
    .map((fc) => getText(asObj(fc["musicResponsiveListItemFixedColumnRenderer"])?.["text"]))
    .find((t) => DURATION_RE.test(t));

  const titleRuns = getRuns(firstCol?.["text"]);
  const title = getText(firstCol?.["text"]);
  if (!title) return {};

  const cover = pickBestThumbnail(renderer["thumbnail"]) ?? fallback?.cover;

  // Detect videoId from playlistItemData, title navigation, or overlay play button
  const playlistItemData = asObj(renderer["playlistItemData"]);
  let videoId = str(playlistItemData?.["videoId"]);

  if (!videoId) {
    for (const r of titleRuns) {
      const vid = extractVideoIdFromNavigation(r["navigationEndpoint"]);
      if (vid) {
        videoId = vid;
        break;
      }
    }
  }
  if (!videoId) {
    const overlayPlay = asObj(
      asObj(asObj(renderer["overlay"])?.["musicItemThumbnailOverlayRenderer"])?.["content"],
    );
    const playBtn = asObj(overlayPlay?.["musicPlayButtonRenderer"]);
    videoId = extractVideoIdFromNavigation(playBtn?.["playNavigationEndpoint"]);
  }

  const metaRuns = [
    ...getRuns(secondCol?.["text"]),
    ...(thirdCol ? [{ text: " • " }, ...getRuns(thirdCol["text"])] : []),
  ];

  if (videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    const meta = parseArtistsAndMeta(metaRuns);
    const duration = fixedColText || meta.duration;
    const durationSec = parseDurationToSec(duration) ?? meta.durationSec;
    const artistText =
      meta.artistText !== "Unknown Artist" ? meta.artistText : fallback?.artist || "Unknown Artist";

    const song: Song = {
      id: videoId,
      videoId,
      title,
      artist: artistText,
      artists:
        meta.artists.length > 0
          ? meta.artists
          : fallback?.artist
            ? [{ name: fallback.artist }]
            : undefined,
      album: meta.album ?? fallback?.album,
      albumId: meta.albumId ?? fallback?.albumId,
      duration,
      durationSec,
      url: `/api/stream/${videoId}`,
      cover,
      backdrop: cover,
      createdAt: Date.now(),
    };
    return { song };
  }

  // Otherwise check if this row is an artist / album / playlist card
  const nav = renderer["navigationEndpoint"] ?? titleRuns[0]?.["navigationEndpoint"];
  const { browseId, pageType } = extractBrowseIdFromNavigation(nav);
  if (browseId) {
    const subtitle = getText(secondCol?.["text"]);
    const meta = parseArtistsAndMeta(metaRuns);
    const card: Playlist = {
      id: browseId,
      name: title,
      description: meta.artistText !== "Unknown Artist" ? meta.artistText : subtitle,
      subtitle,
      cover,
      type: mapPageType(pageType, browseId),
      artists: meta.artists.length > 0 ? meta.artists : undefined,
      createdAt: Date.now(),
    };
    return { card };
  }

  return {};
}

function parseTwoRowItem(renderer: AnyObj): { song?: Song; card?: Playlist } {
  const title = getText(renderer["title"]);
  if (!title) return {};
  const cover = pickBestThumbnail(renderer["thumbnailRenderer"]);
  const subtitleRuns = getRuns(renderer["subtitle"]);
  const subtitle = getText(renderer["subtitle"]);
  const meta = parseArtistsAndMeta(subtitleRuns);

  const nav = renderer["navigationEndpoint"];
  const videoId = extractVideoIdFromNavigation(nav);

  if (videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return {
      song: {
        id: videoId,
        videoId,
        title,
        artist: meta.artistText,
        artists: meta.artists.length > 0 ? meta.artists : undefined,
        album: meta.album,
        albumId: meta.albumId,
        duration: meta.duration,
        durationSec: meta.durationSec,
        url: `/api/stream/${videoId}`,
        cover,
        backdrop: cover,
        createdAt: Date.now(),
      },
    };
  }

  const { browseId, pageType } = extractBrowseIdFromNavigation(nav);
  if (browseId) {
    return {
      card: {
        id: browseId,
        name: title,
        description: meta.artistText !== "Unknown Artist" ? meta.artistText : subtitle,
        subtitle,
        cover,
        type: mapPageType(pageType, browseId),
        artists: meta.artists.length > 0 ? meta.artists : undefined,
        createdAt: Date.now(),
      },
    };
  }

  return {};
}

function parseShelfContents(shelf: AnyObj, index: number): HomeShelf | null {
  const headerObj =
    asObj(asObj(shelf["header"])?.["musicCarouselShelfBasicHeaderRenderer"]) ??
    asObj(asObj(shelf["header"])?.["musicShelfBasicHeaderRenderer"]);
  const title =
    getText(headerObj?.["title"]) || getText(shelf["title"]) || `Recommended ${index + 1}`;
  const subtitle = getText(headerObj?.["strapline"]) || undefined;

  const contents = asArr(shelf["contents"]);
  const songs: Song[] = [];
  const items: Playlist[] = [];
  const seenSongs = new Set<string>();
  const seenCards = new Set<string>();

  for (const entry of contents) {
    const item = asObj(entry);
    if (!item) continue;

    const rli = asObj(item["musicResponsiveListItemRenderer"]);
    if (rli) {
      const parsed = parseResponsiveListItem(rli);
      if (parsed.song && !seenSongs.has(parsed.song.videoId)) {
        seenSongs.add(parsed.song.videoId);
        songs.push(parsed.song);
      } else if (parsed.card && !seenCards.has(parsed.card.id)) {
        seenCards.add(parsed.card.id);
        items.push(parsed.card);
      }
      continue;
    }

    const tri = asObj(item["musicTwoRowItemRenderer"]);
    if (tri) {
      const parsed = parseTwoRowItem(tri);
      if (parsed.song && !seenSongs.has(parsed.song.videoId)) {
        seenSongs.add(parsed.song.videoId);
        songs.push(parsed.song);
      } else if (parsed.card && !seenCards.has(parsed.card.id)) {
        seenCards.add(parsed.card.id);
        items.push(parsed.card);
      }
    }
  }

  if (songs.length === 0 && items.length === 0) return null;

  const kind: "songs" | "cards" = songs.length >= items.length ? "songs" : "cards";
  return {
    id: `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${index}`,
    title,
    subtitle,
    kind,
    songs,
    items,
  };
}

function extractChips(root: AnyObj): MoodChip[] {
  const chips: MoodChip[] = [];
  const headerCloud = asObj(
    asObj(asObj(asObj(root["contents"])?.["singleColumnBrowseResultsRenderer"])?.["tabs"]),
  );
  void headerCloud;

  const tabs = asArr(
    asObj(asObj(root["contents"])?.["singleColumnBrowseResultsRenderer"])?.["tabs"],
  );
  const firstTab = asObj(asObj(tabs[0])?.["tabRenderer"]);
  const slr = asObj(asObj(firstTab?.["content"])?.["sectionListRenderer"]);
  const cloud = asObj(asObj(slr?.["header"])?.["chipCloudRenderer"]);
  const chipNodes = asArr(cloud?.["chips"]);

  for (const node of chipNodes) {
    const chip = asObj(asObj(node)?.["chipCloudChipRenderer"]);
    if (!chip) continue;
    const title = getText(chip["text"]);
    const browseEp = asObj(asObj(chip["navigationEndpoint"])?.["browseEndpoint"]);
    const params = str(browseEp?.["params"]);
    const isSelected = Boolean(chip["isSelected"]);
    if (title && params) {
      chips.push({ title, params, isSelected });
    }
  }
  return chips;
}

function extractSectionList(root: AnyObj): {
  sections: AnyObj[];
  continuation?: string | undefined;
} {
  // Initial browse response
  const tabs = asArr(
    asObj(asObj(root["contents"])?.["singleColumnBrowseResultsRenderer"])?.["tabs"],
  );
  if (tabs.length > 0) {
    const firstTab = asObj(asObj(tabs[0])?.["tabRenderer"]);
    const slr = asObj(asObj(firstTab?.["content"])?.["sectionListRenderer"]);
    const sections = asArr(slr?.["contents"])
      .map(asObj)
      .filter((x): x is AnyObj => Boolean(x));
    const conts = asArr(slr?.["continuations"]);
    const nextCont = str(asObj(asObj(conts[0])?.["nextContinuationData"])?.["continuation"]);
    return { sections, continuation: nextCont || undefined };
  }

  // Continuation browse response
  const contSlr = asObj(asObj(root["continuationContents"])?.["sectionListContinuation"]);
  if (contSlr) {
    const sections = asArr(contSlr["contents"])
      .map(asObj)
      .filter((x): x is AnyObj => Boolean(x));
    const conts = asArr(contSlr["continuations"]);
    const nextCont = str(asObj(asObj(conts[0])?.["nextContinuationData"])?.["continuation"]);
    return { sections, continuation: nextCont || undefined };
  }

  return { sections: [] };
}

export async function fetchHome(options: {
  params?: string | undefined;
  continuation?: string | undefined;
  gl?: string | undefined;
}): Promise<HomeResponse> {
  const gl = options.gl || "US";
  const body: Record<string, unknown> = options.continuation
    ? { continuation: options.continuation }
    : {
        browseId: "FEmusic_home",
        ...(options.params ? { params: options.params } : {}),
      };

  const data = await ytMusicPost("browse", body, gl);
  const chips = options.continuation ? [] : extractChips(data);
  const { sections, continuation } = extractSectionList(data);

  const shelves: HomeShelf[] = [];
  const quickPicks: Song[] = [];

  sections.forEach((sec, idx) => {
    const carousel = asObj(sec["musicCarouselShelfRenderer"]);
    const shelf = asObj(sec["musicShelfRenderer"]);
    const target = carousel ?? shelf;
    if (!target) return;
    const parsed = parseShelfContents(target, idx);
    if (!parsed) return;

    if (
      quickPicks.length === 0 &&
      parsed.kind === "songs" &&
      parsed.songs.length > 0 &&
      (parsed.title.toLowerCase().includes("quick pick") || idx === 0)
    ) {
      quickPicks.push(...parsed.songs);
    } else {
      shelves.push(parsed);
    }
  });

  // Supplement initial Home feed with Explore charts/new releases if sparse
  if (!options.continuation && !options.params && shelves.length < 3) {
    try {
      const explore = await ytMusicPost("browse", { browseId: "FEmusic_explore" }, gl);
      const { sections: exploreSections } = extractSectionList(explore);
      exploreSections.forEach((sec, idx) => {
        const target = asObj(sec["musicCarouselShelfRenderer"]) ?? asObj(sec["musicShelfRenderer"]);
        if (!target) return;
        const parsed = parseShelfContents(target, shelves.length + idx + 10);
        if (!parsed) return;
        if (quickPicks.length === 0 && parsed.kind === "songs" && parsed.songs.length > 0) {
          quickPicks.push(...parsed.songs);
        } else {
          shelves.push(parsed);
        }
      });
    } catch {
      // Non-fatal supplement
    }
  }

  return {
    chips,
    quickPicks,
    shelves,
    continuation,
  };
}

export async function fetchSuggestions(query: string, gl = "US"): Promise<SuggestionsResponse> {
  const trimmed = query.trim();
  if (!trimmed) return { query: "", suggestions: [] };

  const data = await ytMusicPost("music/get_search_suggestions", { input: trimmed }, gl);
  const contents = asArr(data["contents"]);
  const suggestions: SuggestionItem[] = [];
  const seen = new Set<string>();

  for (const section of contents) {
    const s = asObj(asObj(section)?.["searchSuggestionsSectionRenderer"]);
    if (!s) continue;
    for (const entry of asArr(s["contents"])) {
      const obj = asObj(entry);
      if (!obj) continue;

      const textSug = asObj(obj["searchSuggestionRenderer"]);
      if (textSug) {
        const q = getText(textSug["suggestion"]);
        if (q && !seen.has(q.toLowerCase())) {
          seen.add(q.toLowerCase());
          suggestions.push({ query: q, type: "query" });
        }
        continue;
      }

      const rli = asObj(obj["musicResponsiveListItemRenderer"]);
      if (rli) {
        const parsed = parseResponsiveListItem(rli);
        if (parsed.song) {
          suggestions.push({
            query: `${parsed.song.title} ${parsed.song.artist}`,
            type: "song",
            title: parsed.song.title,
            subtitle: parsed.song.artist,
            videoId: parsed.song.videoId,
            cover: parsed.song.cover,
          });
        } else if (parsed.card) {
          suggestions.push({
            query: parsed.card.name,
            type:
              parsed.card.type === "artist"
                ? "artist"
                : parsed.card.type === "album"
                  ? "album"
                  : "playlist",
            title: parsed.card.name,
            subtitle: parsed.card.description || parsed.card.subtitle,
            browseId: parsed.card.id,
            cover: parsed.card.cover,
          });
        }
      }
    }
  }

  return { query: trimmed, suggestions: suggestions.slice(0, 10) };
}

export async function fetchSearch(
  query: string,
  filter?: string,
  gl = "US",
): Promise<SearchResponse> {
  const trimmed = query.trim();
  const empty: SearchResponse = {
    query: trimmed,
    topResult: null,
    songs: [],
    videos: [],
    artists: [],
    albums: [],
    playlists: [],
  };
  if (!trimmed) return empty;

  const filterKey = (filter ?? "").toLowerCase();
  const params = SEARCH_FILTER_PARAMS[filterKey];
  const data = await ytMusicPost("search", { query: trimmed, ...(params ? { params } : {}) }, gl);

  const tabs = asArr(asObj(asObj(data["contents"])?.["tabbedSearchResultsRenderer"])?.["tabs"]);
  const firstTab = asObj(asObj(tabs[0])?.["tabRenderer"]);
  const sections = asArr(
    asObj(asObj(firstTab?.["content"])?.["sectionListRenderer"])?.["contents"],
  );

  let topResult: SearchTopResult | null = null;
  const songs: Song[] = [];
  const videos: Song[] = [];
  const artists: Playlist[] = [];
  const albums: Playlist[] = [];
  const playlists: Playlist[] = [];
  const seenSongs = new Set<string>();
  const seenVideos = new Set<string>();
  const seenCards = new Set<string>();

  for (const secNode of sections) {
    const sec = asObj(secNode);
    if (!sec) continue;

    // Top Result Card Shelf
    const cardShelf = asObj(sec["musicCardShelfRenderer"]);
    if (cardShelf && !topResult) {
      const title = getText(cardShelf["title"]);
      const subtitleRuns = getRuns(cardShelf["subtitle"]);
      const subtitle = getText(cardShelf["subtitle"]);
      const cover = pickBestThumbnail(cardShelf["thumbnail"]);
      const meta = parseArtistsAndMeta(subtitleRuns);
      const nav =
        asObj(cardShelf["title"]) && getRuns(cardShelf["title"])[0]?.["navigationEndpoint"];
      const onTap = cardShelf["onTap"] ?? nav;
      let vid = extractVideoIdFromNavigation(onTap);

      // Also check Play button command inside musicCardShelfRenderer.buttons
      if (!vid) {
        for (const btnNode of asArr(cardShelf["buttons"])) {
          const cmd = asObj(asObj(btnNode)?.["buttonRenderer"])?.["command"];
          const found = extractVideoIdFromNavigation(cmd);
          if (found) {
            vid = found;
            break;
          }
        }
      }

      if (vid && /^[a-zA-Z0-9_-]{11}$/.test(vid)) {
        topResult = {
          resultType: "song",
          id: vid,
          videoId: vid,
          title,
          artist: meta.artistText,
          artists: meta.artists.length > 0 ? meta.artists : undefined,
          album: meta.album,
          albumId: meta.albumId,
          duration: meta.duration,
          durationSec: meta.durationSec,
          url: `/api/stream/${vid}`,
          cover,
          backdrop: cover,
          createdAt: Date.now(),
        };
      } else {
        const { browseId, pageType } = extractBrowseIdFromNavigation(onTap);
        if (browseId && title && !browseId.startsWith("MPED")) {
          const type = mapPageType(pageType, browseId);
          topResult = {
            resultType: type,
            id: browseId,
            name: title,
            description: meta.artistText !== "Unknown Artist" ? meta.artistText : subtitle,
            subtitle,
            cover,
            type,
            artists: meta.artists.length > 0 ? meta.artists : undefined,
            createdAt: Date.now(),
          };
        }
      }

      // Also collect any nested songs inside the top result card shelf
      const fallbackCardArtist =
        topResult?.resultType === "artist"
          ? topResult.name
          : meta.artistText !== "Unknown Artist"
            ? meta.artistText
            : undefined;
      for (const subEntry of asArr(cardShelf["contents"])) {
        const rli = asObj(asObj(subEntry)?.["musicResponsiveListItemRenderer"]);
        if (!rli) continue;
        const parsed = parseResponsiveListItem(rli, { artist: fallbackCardArtist });
        if (parsed.song && !seenSongs.has(parsed.song.videoId)) {
          seenSongs.add(parsed.song.videoId);
          songs.push(parsed.song);
        }
      }
      continue;
    }

    // Standard Music Shelf OR flat itemSectionRenderer (YouTube Music WEB_REMIX 2025 layout)
    const shelf = asObj(sec["musicShelfRenderer"]);
    const itemSec = asObj(sec["itemSectionRenderer"]);
    const container = shelf ?? itemSec;
    if (!container) continue;
    const shelfTitle = shelf ? getText(shelf["title"]).toLowerCase() : "";

    for (const entry of asArr(container["contents"])) {
      const rli = asObj(asObj(entry)?.["musicResponsiveListItemRenderer"]);
      if (!rli) continue;

      // Read subtitle prefix ("Song • ...", "Video • ...", "Artist • ...", "Album • ...")
      const flexCols = asArr(rli["flexColumns"])
        .map(asObj)
        .filter((x): x is AnyObj => Boolean(x));
      const secondText = getText(
        asObj(flexCols[1]?.["musicResponsiveListItemFlexColumnRenderer"])?.["text"],
      ).toLowerCase();

      const parsed = parseResponsiveListItem(rli);

      if (parsed.song) {
        const isVideoItem =
          filterKey === "videos" || shelfTitle.includes("video") || secondText.startsWith("video");
        if (isVideoItem) {
          if (!seenVideos.has(parsed.song.videoId)) {
            seenVideos.add(parsed.song.videoId);
            videos.push(parsed.song);
          }
        } else {
          if (!seenSongs.has(parsed.song.videoId)) {
            seenSongs.add(parsed.song.videoId);
            songs.push(parsed.song);
          }
        }
      } else if (parsed.card) {
        if (seenCards.has(parsed.card.id)) continue;
        seenCards.add(parsed.card.id);

        if (
          parsed.card.type === "artist" ||
          shelfTitle.includes("artist") ||
          secondText.startsWith("artist")
        ) {
          artists.push({ ...parsed.card, type: "artist" });
        } else if (
          parsed.card.type === "album" ||
          shelfTitle.includes("album") ||
          secondText.startsWith("album") ||
          secondText.startsWith("single") ||
          secondText.startsWith("ep ")
        ) {
          albums.push({ ...parsed.card, type: "album" });
        } else {
          playlists.push({ ...parsed.card, type: "playlist" });
        }
      }
    }
  }

  if (!topResult && songs[0]) {
    topResult = { resultType: "song", ...songs[0] };
  } else if (!topResult && artists[0]) {
    topResult = { resultType: "artist", ...artists[0] };
  }

  return {
    query: trimmed,
    topResult,
    songs,
    videos,
    artists,
    albums,
    playlists,
  };
}

function parsePlaylistPanelVideo(renderer: AnyObj): Song | null {
  const videoId = str(renderer["videoId"]);
  if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
  const title = getText(renderer["title"]);
  if (!title) return null;

  const bylineRuns = getRuns(renderer["longBylineText"]).length
    ? getRuns(renderer["longBylineText"])
    : getRuns(renderer["shortBylineText"]);
  const meta = parseArtistsAndMeta(bylineRuns);
  const lengthText = getText(renderer["lengthText"]) || meta.duration;
  const cover = pickBestThumbnail(renderer["thumbnail"]);

  return {
    id: videoId,
    videoId,
    title,
    artist: meta.artistText,
    artists: meta.artists.length > 0 ? meta.artists : undefined,
    album: meta.album,
    albumId: meta.albumId,
    duration: lengthText,
    durationSec: parseDurationToSec(lengthText),
    url: `/api/stream/${videoId}`,
    cover,
    backdrop: cover,
    createdAt: Date.now(),
  };
}

export async function fetchRelated(videoId: string, gl = "US"): Promise<RelatedResponse> {
  const attempt = async (playlistId: string) => {
    return ytMusicPost(
      "next",
      {
        videoId,
        playlistId,
        isAudioOnly: true,
        enablePersistentPlaylistPanel: true,
        tunerSettingValue: "AUTOMIX_SETTING_NORMAL",
      },
      gl,
    );
  };

  let data = await attempt(`RDAMVM${videoId}`);
  let songs: Song[] = [];
  let lyricsBrowseId: string | undefined;
  let relatedBrowseId: string | undefined;

  const parseNextPayload = (payload: AnyObj) => {
    const watchRoot = asObj(
      asObj(asObj(payload["contents"])?.["singleColumnMusicWatchNextResultsRenderer"])?.[
        "tabbedRenderer"
      ],
    );
    const tabs = asArr(asObj(watchRoot?.["watchNextTabbedResultsRenderer"])?.["tabs"]);
    const extracted: Song[] = [];
    const seen = new Set<string>();

    for (const tabNode of tabs) {
      const tab = asObj(asObj(tabNode)?.["tabRenderer"]);
      if (!tab) continue;
      const tabTitle = str(tab["title"]).toLowerCase();
      const epBrowseId = str(asObj(asObj(tab["endpoint"])?.["browseEndpoint"])?.["browseId"]);

      if (tabTitle.includes("lyric") || epBrowseId.startsWith("MPLYt_")) {
        lyricsBrowseId = epBrowseId || lyricsBrowseId;
      } else if (tabTitle.includes("related") || epBrowseId.startsWith("MPTRt_")) {
        relatedBrowseId = epBrowseId || relatedBrowseId;
      }

      const panel = asObj(asObj(asObj(tab["content"])?.["musicQueueRenderer"])?.["content"]);
      const playlistPanel = asObj(panel?.["playlistPanelRenderer"]);
      for (const item of asArr(playlistPanel?.["contents"])) {
        const obj = asObj(item);
        const videoRenderer =
          asObj(obj?.["playlistPanelVideoRenderer"]) ??
          asObj(
            asObj(obj?.["playlistPanelVideoWrapperRenderer"])?.["primaryRenderer"] &&
              asObj(asObj(obj?.["playlistPanelVideoWrapperRenderer"])?.["primaryRenderer"])?.[
                "playlistPanelVideoRenderer"
              ],
          );
        if (!videoRenderer) continue;
        const parsed = parsePlaylistPanelVideo(videoRenderer);
        if (parsed && !seen.has(parsed.videoId)) {
          seen.add(parsed.videoId);
          extracted.push(parsed);
        }
      }
    }
    return extracted;
  };

  songs = parseNextPayload(data);

  // Fallback to RD + videoId if RDAMVM returned too few tracks
  if (songs.length <= 1) {
    try {
      data = await attempt(`RD${videoId}`);
      const fallbackSongs = parseNextPayload(data);
      if (fallbackSongs.length > songs.length) {
        songs = fallbackSongs;
      }
    } catch {
      // keep what we have
    }
  }

  // Optionally fetch a few related playlists from the Related tab for dynamic Home discovery
  const relatedPlaylists: Playlist[] = [];
  if (relatedBrowseId) {
    try {
      const relData = await ytMusicPost("browse", { browseId: relatedBrowseId }, gl);
      const { sections } = extractSectionList(relData);
      for (const sec of sections) {
        const target = asObj(sec["musicCarouselShelfRenderer"]) ?? asObj(sec["musicShelfRenderer"]);
        if (!target) continue;
        const parsed = parseShelfContents(target, 0);
        if (!parsed) continue;
        if (parsed.items.length > 0) {
          relatedPlaylists.push(...parsed.items.slice(0, 6));
        }
        if (relatedPlaylists.length >= 8) break;
      }
    } catch {
      // Non-fatal
    }
  }

  return {
    videoId,
    songs: songs.filter((s) => s.videoId !== videoId),
    relatedPlaylists: relatedPlaylists.slice(0, 8),
    lyricsBrowseId,
  };
}

export async function fetchBrowse(rawId: string, gl = "US"): Promise<BrowseResponse> {
  // Normalize playlist IDs that don't yet have the VL prefix
  let browseId = rawId.trim();
  if (
    !browseId.startsWith("VL") &&
    !browseId.startsWith("MPREb_") &&
    !browseId.startsWith("UC") &&
    !browseId.startsWith("FE") &&
    (browseId.startsWith("PL") ||
      browseId.startsWith("RD") ||
      browseId.startsWith("OLAK") ||
      browseId.startsWith("LM"))
  ) {
    browseId = `VL${browseId}`;
  }

  const data = await ytMusicPost("browse", { browseId }, gl);

  // Header extraction (handles twoColumnBrowseResultsRenderer, musicDetailHeaderRenderer, musicResponsiveHeaderRenderer, musicImmersiveHeaderRenderer)
  const twoCol = asObj(asObj(data["contents"])?.["twoColumnBrowseResultsRenderer"]);
  const headerTabs = asArr(twoCol?.["tabs"]);
  const headerSlr = asObj(asObj(asObj(headerTabs[0])?.["tabRenderer"])?.["content"]);
  const headerSection = asObj(asArr(asObj(headerSlr?.["sectionListRenderer"])?.["contents"])[0]);

  const headerNode =
    asObj(headerSection?.["musicResponsiveHeaderRenderer"]) ??
    asObj(
      headerSection?.["musicEditablePlaylistDetailHeaderRenderer"] &&
        asObj(asObj(headerSection?.["musicEditablePlaylistDetailHeaderRenderer"])?.["header"])?.[
          "musicResponsiveHeaderRenderer"
        ],
    ) ??
    asObj(asObj(data["header"])?.["musicDetailHeaderRenderer"]) ??
    asObj(asObj(data["header"])?.["musicImmersiveHeaderRenderer"]) ??
    asObj(asObj(data["header"])?.["musicVisualHeaderRenderer"]) ??
    asObj(asObj(data["header"])?.["musicHeaderRenderer"]);

  const name = getText(headerNode?.["title"]) || "Collection";
  const subtitle = getText(headerNode?.["subtitle"]) || getText(headerNode?.["secondSubtitle"]);
  const description =
    getText(headerNode?.["description"]) ||
    getText(
      asObj(headerNode?.["description"])?.["musicDescriptionShelfRenderer"] &&
        asObj(asObj(headerNode?.["description"])?.["musicDescriptionShelfRenderer"])?.[
          "description"
        ],
    ) ||
    subtitle;
  const cover =
    pickBestThumbnail(headerNode?.["thumbnail"]) ??
    pickBestThumbnail(headerNode?.["foregroundThumbnail"]);

  const type: "playlist" | "album" | "artist" = browseId.startsWith("UC")
    ? "artist"
    : browseId.startsWith("MPREb_")
      ? "album"
      : "playlist";

  // Extract primary artist for albums/artist pages so tracks without per-row artist columns still map cleanly
  const headerMeta = parseArtistsAndMeta([
    ...getRuns(headerNode?.["straplineTextOne"]),
    ...getRuns(headerNode?.["subtitle"]),
  ]);
  const fallbackArtist =
    type === "artist"
      ? name
      : headerMeta.artistText !== "Unknown Artist"
        ? headerMeta.artistText
        : undefined;

  const songs: Song[] = [];
  const related: Playlist[] = [];
  const seenSongs = new Set<string>();
  const seenCards = new Set<string>();

  // Gather sections from twoColumnBrowseResultsRenderer OR singleColumnBrowseResultsRenderer
  const secondarySections = asArr(
    asObj(asObj(twoCol?.["secondaryContents"])?.["sectionListRenderer"])?.["contents"],
  );
  const singleSections = extractSectionList(data).sections;
  const allSections = [...secondarySections, ...singleSections]
    .map(asObj)
    .filter((x): x is AnyObj => Boolean(x));

  for (const sec of allSections) {
    const playlistShelf = asObj(sec["musicPlaylistShelfRenderer"]);
    const musicShelf = asObj(sec["musicShelfRenderer"]);
    const carousel = asObj(sec["musicCarouselShelfRenderer"]);

    const listContents = asArr(playlistShelf?.["contents"] ?? musicShelf?.["contents"]);
    for (const entry of listContents) {
      const rli = asObj(asObj(entry)?.["musicResponsiveListItemRenderer"]);
      if (!rli) continue;
      const parsed = parseResponsiveListItem(rli, {
        cover,
        album: type === "album" ? name : undefined,
        albumId: type === "album" ? browseId : undefined,
        artist: fallbackArtist,
      });
      if (parsed.song && !seenSongs.has(parsed.song.videoId)) {
        seenSongs.add(parsed.song.videoId);
        songs.push(parsed.song);
      } else if (parsed.card && !seenCards.has(parsed.card.id)) {
        seenCards.add(parsed.card.id);
        related.push(parsed.card);
      }
    }

    if (carousel) {
      const parsedShelf = parseShelfContents(carousel, 0);
      if (parsedShelf) {
        for (const s of parsedShelf.songs) {
          if (!seenSongs.has(s.videoId)) {
            seenSongs.add(s.videoId);
            songs.push(s);
          }
        }
        for (const c of parsedShelf.items) {
          if (!seenCards.has(c.id)) {
            seenCards.add(c.id);
            related.push(c);
          }
        }
      }
    }
  }

  return {
    id: rawId,
    name,
    description: description || undefined,
    subtitle: subtitle || undefined,
    cover: cover ?? songs[0]?.cover,
    type,
    songs,
    related: related.slice(0, 12),
  };
}
