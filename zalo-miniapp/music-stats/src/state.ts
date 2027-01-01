import {readViews, type SavedViews} from '@/lib/view-preferences';
import {readPeriodListSize, type PeriodListSize} from "@/lib/list-preferences";
// Trạng thái giao diện (kỳ đang chọn, chip, ô tìm kiếm…). Giữ khi chuyển màn,
// Thống kê giữ kỳ đã chọn khi quay lại; lần đầu mặc định tháng hiện tại. Điều hướng do router đảm nhận.
import { atom } from "jotai";
import type { PageParents } from "@/lib/navigation";

export type Screen =
  | "recent" | "reconciliation" | "dayReplay" | "insights" | "memories" | "periodTop" | "today" | "bestAlbums" | "lovedPlaylists" | "top100" | "artistsAll" | "trend" | "overview"
  | "playlists" | "playlist" | "topPlaylistsAllTime" | "topGenres" | "genreArtists" | "releases" | "settings" | "library" | "unmatched" | "rules" | "rising" | "song" | "artist" | "artistSongs" | "album"
  | "notifications" | "search" | "releaseYears" | "trendMonth" | "trendYear" | "savedReleases" | "overviewLastMonth" | "overviewThisMonth" | "overviewThisYear" | "overviewAllTime"
  | "player" | "widgetPreview";

export const WEB_OVERVIEW_SCOPES: Partial<Record<Screen,string>> = {
  overviewLastMonth: "Tháng trước", overviewThisMonth: "Tháng",
  overviewThisYear: "Năm", overviewAllTime: "All time",
};

// Tab Thống kê mở trực tiếp Tổng quan.
export const TABS: Screen[] = ["today", "trend", "overview", "releases", "playlists", "settings"];
export const TAB_LABELS = ["Hôm nay", "Diễn biến", "All time", "Sắp ra mắt", "Playlist", "Cài đặt"];
export const tabOf = (s: Screen) => TABS.indexOf(s);
export const TAB_ICONS = ["zi-calendar", "zi-poll", "zi-more-grid", "zi-gallery", "zi-favorite-list", "zi-setting"] as const;
export const TITLE: Record<Screen, string> = {
  album: "Album", recent: "Vừa nghe", reconciliation: "Đối soát lượt nghe", dayReplay: "Today · Phát lại ngày", insights: "Insights", memories: "Memories", playlists: "Danh sách playlist", playlist: "Playlist", topPlaylistsAllTime: "Top Playlist", topGenres: "Top 12 Genre", genreArtists: "Nghệ sĩ theo thể loại", search: "Tìm kiếm",
  periodTop: "Top theo kỳ", today: "Hôm nay", bestAlbums: "Best album", lovedPlaylists: "Loved playlist", top100: "Top 100 All time", artistsAll: "Nghệ sĩ All time",
  trend: "Diễn biến", trendMonth: "Tháng", trendYear: "Năm", overview: "All time", releases: "Sắp ra mắt", savedReleases: "Khám phá", settings: "Cài đặt", library: "Cài đặt", unmatched: "Bài chưa khớp", rules: "Quy tắc thay thế", rising: "Bài đang lên hạng", song: "Bài hát", artist: "Nghệ sĩ", artistSongs: "Bài hát của nghệ sĩ",
  notifications: "Thông báo", releaseYears: "Năm phát hành",
  player: "Đang phát",
  widgetPreview: "Widget iPhone",
  overviewLastMonth: "Last Month", overviewThisMonth: "This Month", overviewThisYear: "This Year", overviewAllTime: "All Time",
};

export const pathOf = (screen: Screen, id?: string | null) => {
  switch (screen) {
    case "periodTop": return "/period-top/" + encodeURIComponent(id || "");
    case "today": return "/";
    case "bestAlbums": return "/best-albums";
    case "lovedPlaylists": return "/loved-playlists";
    case "recent": return "/recent";
    case "reconciliation": return "/reconciliation";
    case "dayReplay": return id ? "/day-replay/" + encodeURIComponent(id) : "/day-replay";
    case "insights": return id ? "/insights/" + encodeURIComponent(id) : "/insights";
    case "memories": return "/memories";
    case "trend": return "/trend";
    case "trendMonth": return "/trend-month";
    case "trendYear": return "/trend-year";
    case "overview": return "/overview";
    case "releaseYears": return "/release-years";
    case "overviewLastMonth": return "/last-month";
    case "overviewThisMonth": return "/this-month";
    case "overviewThisYear": return "/this-year";
    case "overviewAllTime": return "/all-time";
    case "releases": return "/releases";
    case "savedReleases": return "/saved-releases";
    case "playlists": return id ? "/playlists/" + encodeURIComponent(id) : "/playlists";
    case "playlist": return "/playlist/" + encodeURIComponent(id || "");
    case "topPlaylistsAllTime": return "/top-playlists";
    case "topGenres": return "/top-genres";
    case "genreArtists": return "/genre/" + encodeURIComponent(id || "");
    case "settings": return "/settings";
    case "library": return "/settings";
    case "top100": return "/top100";
    case "artistsAll": return "/artists";
    case "unmatched": return "/unmatched";
    case "rules": return "/rules";
    case "rising": return "/rising";
    case "song": return "/song/" + encodeURIComponent(id || "");
    case "album": return "/album/" + encodeURIComponent(id || "");
    case "artist": return "/artist/" + encodeURIComponent(id || "");
    case "artistSongs": return "/artist-songs/" + encodeURIComponent(id || "");
    case "notifications": return "/notifications";
    case "search": return "/search";
    case "player": return "/player";
    case "widgetPreview": return "/widget-preview";
  }
};

export type UI = {
  albumFullId?: string;
  views: SavedViews;
  playlistSort: string;
  playlistListSort: string;
  playlistTrackSort: string;
  playlistFolder: string;
  playlistMode?: import('./lib/playlist-mode').PlaylistMode|null;
  listLimit: number;
  releaseMode: string;
  savedReleaseSource?: "all"|"other"|"recommend"|"playlistRecommend"|"recent"|"upcoming"|"newPlaylists"|"recentAdded"|"favorites";
  trendMode: "rising" | "Tháng trước" | "Tháng" | "Năm";
  trendAsOf: string;
  trendFocus: "Artist" | "Song" | "Rank" | "Star" | "Bonus" | "Eras" | "Lifecycle";
  focusEraId?: string;
  openJourney?: number;
  bonusTrackId?: string;
  bonusTrackTitle?: string;
  trendRankQuery: string;
  songDetailOrigin?: {trackId:string;queueContext:NonNullable<import("./components/shortcuts").ShortcutEntity["queueContext"]>;applePid?:string};
  rankFocus?: {key:string;kind:'song'|'artist';label:string;request:number};
  periodListSize: PeriodListSize;
  pageParents: PageParents;
  tab: number;
  filter: string;
  periodSort: "Giờ nghe" | "Điểm All time" | "Lượt" | "Lịch sử";
  periodFilter: string;
  artistFilter: string;
  artistRankAsOf: string;
  songRankAsOf: string;
  albumFilter: string;
  albumRankAsOf: string;
  albumSort: "Giờ nghe" | "Lượt" | "Lịch sử" | "Nghe liên tiếp";
  songView: "Danh sách" | "Yêu thích" | "Lịch sử" | "Nghe liên tiếp";
  sort: "Giờ nghe" | "Điểm" | "Lượt" | "Lịch sử" | "Nghe liên tiếp";
  scope: string;
  open: number;
  q: string;
  searchSource: "library" | "apple";
  artistAppleAutoOpen: string;
  qd: string;
  pick: Record<number, number>;
  matched: Record<number, { plays: number; to: string }>;
  findK: number | null;
  fq: string;
  fqd: string;
  rmTouched: boolean;
  remaster: boolean;
  remerge: boolean;
  lfmBusy: boolean;
  libBusy: boolean;
  ptoast: string; // toast của nút đồng bộ
  // Lựa chọn biểu đồ được lưu theo màn; sheet / toast đóng khi chuyển màn.
  sel: Record<string, number>;
  sheet: boolean;
  toast: string;
};

export const BASE: UI = {
  views: readViews(), playlistSort: "Thứ tự gốc", playlistListSort: "Thứ tự gốc", playlistTrackSort: "default", playlistFolder: "Tất cả", listLimit: 50, releaseMode: "recent", trendMode: "rising", trendAsOf: "",
  trendFocus: "Star", trendRankQuery: "",
  periodListSize: readPeriodListSize(),
  pageParents: {},
  artistFilter: "Tất cả", artistRankAsOf: "", songRankAsOf: "", albumFilter: "Tất cả", albumRankAsOf: "", albumSort: "Giờ nghe",
  tab: 0, songView: "Danh sách", periodSort: "Giờ nghe", periodFilter: "Tất cả", filter: "Tất cả", sort: "Giờ nghe", scope: "Tháng",
  open: 0, q: "", searchSource: "library", artistAppleAutoOpen: "", qd: "", lfmBusy: false, libBusy: false, ptoast: "", pick: {}, matched: {},
  findK: null, fq: "", fqd: "", rmTouched: false, remaster: true, remerge: false, sel: {}, sheet: false, toast: "",
};

export const uiAtom = atom<UI>(BASE);
