export type ArtistRef = {
  name: string;
  browseId?: string | undefined;
};

export type Song = {
  id: string;
  videoId: string;
  title: string;
  artist: string;
  artists?: ArtistRef[] | undefined;
  album?: string | undefined;
  albumId?: string | undefined;
  duration?: string | undefined;
  durationSec?: number | undefined;
  url: string;
  cover?: string | undefined;
  backdrop?: string | undefined;
  videoBackdrop?: string | undefined;
  playlistId?: string | undefined;
  isTrending?: boolean | undefined;
  trendingRank?: number | undefined;
  order?: number | undefined;
  createdAt: number;
};

export type Playlist = {
  id: string;
  name: string;
  description?: string | undefined;
  subtitle?: string | undefined;
  cover?: string | undefined;
  type?: "playlist" | "album" | "artist" | "liked" | undefined;
  artists?: ArtistRef[] | undefined;
  createdAt: number;
};

export type MoodChip = {
  title: string;
  params: string;
  isSelected: boolean;
};

export type HomeShelf = {
  id: string;
  title: string;
  subtitle?: string | undefined;
  kind: "songs" | "cards";
  songs: Song[];
  items: Playlist[];
};

export type HomeResponse = {
  chips: MoodChip[];
  quickPicks: Song[];
  shelves: HomeShelf[];
  continuation?: string | undefined;
};

export type SearchTopResult =
  ({ resultType: "song" } & Song) | ({ resultType: "playlist" | "album" | "artist" } & Playlist);

export type SearchResponse = {
  query: string;
  topResult: SearchTopResult | null;
  songs: Song[];
  videos: Song[];
  artists: Playlist[];
  albums: Playlist[];
  playlists: Playlist[];
};

export type SuggestionItem = {
  query: string;
  type: "query" | "song" | "artist" | "album" | "playlist";
  title?: string | undefined;
  subtitle?: string | undefined;
  videoId?: string | undefined;
  browseId?: string | undefined;
  cover?: string | undefined;
};

export type SuggestionsResponse = {
  query: string;
  suggestions: SuggestionItem[];
};

export type RelatedResponse = {
  videoId: string;
  songs: Song[];
  relatedPlaylists: Playlist[];
  lyricsBrowseId?: string | undefined;
};

export type LyricWord = {
  startTimeMs: number;
  endTimeMs: number;
  text: string;
};

export type LyricLine = {
  startTimeMs: number;
  endTimeMs?: number | undefined;
  text: string;
  agent?: string | undefined;
  words?: LyricWord[] | undefined;
};

export type LyricsResponse = {
  isSynced: boolean;
  isWordSynced?: boolean | undefined;
  source: string;
  lines: LyricLine[];
  ttml?: string | undefined;
};

export type BrowseResponse = {
  id: string;
  name: string;
  description?: string | undefined;
  subtitle?: string | undefined;
  cover?: string | undefined;
  type: "playlist" | "album" | "artist";
  songs: Song[];
  related: Playlist[];
};
