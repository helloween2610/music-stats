import {CurrentAffinityView, AllTimeAffinityPanel} from '@/components/current-affinity-view';
import {CurrentStreakBadge} from '@/components/current-streak-badge';
import {currentSongStreakDays} from '@/lib/song-streak';
import {SongLifecyclePanel} from '@/components/song-lifecycle-panel';
import {ThroneAndRacesPanel} from '@/components/throne-and-races-panel';
import {fixedAlbumCover} from '@/lib/album-cover-artwork';
import {type PlayPresentation} from '@/lib/play-presentation';
import {curatedCoverTitleTone,coverTitleColor,cachedCoverTitleTone,sampleCoverTitleTone,type CoverTitleTone} from '@/lib/cover-title-tone';
import {playlistMotionAsset} from '@/lib/playlist-motion';
import {PlaylistMotionCover} from '@/components/playlist-motion-cover';
import {PlaylistManagementActions} from '@/components/playlist-management';
import {FavoriteAction} from '@/components/favorite-action';
import {RandomShuffleMark} from '@/components/random-shuffle-mark';
import {OldestFirstMark} from '@/components/oldest-first-mark';
import {isOldestFirst,isOneSongPerArtist,randomPlaybackSnapshot,subscribeRandomPlayback} from '@/lib/random-playback';
import {RecentlyAddedTile,useFavoriteAlbumTiles,type RecentlyAddedItem} from './discovery';
import {BROWSER_PREVIEW} from '@/config';
import {useNetworkOnline} from '@/lib/network-status';
import {usePlaylistTopMenu} from '@/components/use-playlist-top-menu';
import {ListeningPlanButton} from '@/components/listening-plan-button';
import {PlaylistMenuMetadata} from '@/components/playlist-menu-metadata';
import {NativeArtworkThumb} from '@/components/native-artwork-thumb';
import {SongFileIndicator} from '@/components/song-file-indicator';
import { MANUAL_RECONCILIATION_ENABLED } from "@/lib/lastfm-policy";
import {MetadataHelp} from '@/components/metadata-help';
import { dislikedPersistentIds, isArchivedSong, isDislikedSong, persistentIdKey } from '@/lib/song-visibility';
import { SongListeningMetrics } from '@/components/song-listening-metrics';
import { SongRankProgress } from '@/components/song-rank-progress';
import { LastfmScrobbleRefreshButton, LastfmTrackMetrics } from '@/components/lastfm-track-metrics';
import { presentCollectionPlayback, FromHereActions, appendPlaylistToQueue, playPlaylistOneSongPerArtistInNativeApp, playPlaylistWithShuffleStrategyInNativeApp, ShortcutTarget, songShortcut, artistShortcut, RankFocus, PlayNextMetricButton, reconciliationServerPlayId, useShortcutSelection } from '@/components/shortcuts';
import { ShortcutActionIcon, ShortcutIconLabel } from '@/components/shortcut-action-icon';
import { ShortcutSheetNav, useSheetMotion, useSheetSwipeDismiss } from '@/components/shortcut-sheet-controls';
import { AlbumGrid } from '@/components/album-grid';
import { invalidate, postJson } from '@/lib/api';
import { canonicalGenreName, genreArtworkKey } from '@/lib/genre-covers';
import { PlaylistAlbumCovers } from '@/components/playlist-album-covers';
import { PlaylistMenuCover } from '@/components/playlist-menu-cover';
import { fixedPlaylistCover, fixedPlaylistTile, playlistCoverSnapshot, subscribePlaylistCovers } from '@/lib/playlist-cover-artwork';
import { generateAndAssignPlaylistCover } from '@/lib/playlist-cover-generation';
import { playlistAlbums, summarizeAlbumLibrary } from '@/lib/playlist-albums';
import {listDisplayLimit} from "@/lib/list-preferences";
import { ArtworkRank } from '@/components/artwork-rank';
import { useRankAttribution } from '@/components/rank-attribution-sheet';
import { MonthSummaryCard } from '@/components/month-summary-card';
import { MonthlySummaryReadout } from '@/components/month-summary-popup';
import { MusicStoryView } from '@/components/music-story-view';
import { MusicWorldMapView } from '@/components/music-world-map-view';
import {usePanePortalTarget} from '@/components/pane-portal';
// Các màn của 4 tab đầu + trang con của Xếp hạng.
import { createPortal } from "react-dom";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
const LazyMusicalErasPanel = lazy(() => import('@/components/musical-eras-panel').then(m => ({ default: m.MusicalErasPanel })));
const LazyBonusDashboardView = lazy(() => import('@/components/bonus-dashboard').then(m => ({ default: m.BonusDashboardView })));
import { RecentAlbumYear } from '@/components/recent-album-year';
import { Ctx, VM } from "@/vm";
import { LastPlayedText, MetadataValue, MusicMetadata, SongDownloadAvailability, SongLongevityIcons, SongRankingBadges, SongTitle, compactPlays } from "@/components/music-metadata";
import { MonthWeeksChart } from "@/lib/month-weeks";
import { ChartCard, EmptyState, EndOfPage, Flags, Legend, PartRows, SampleChip, ScopeTabs, Sec, SecLink, SecSide, SegTabs, Thumb } from "@/components/ui";
import { vnDate, type NowPlayingTrack } from '@/lib/discovery';
import { addDays, fmtH, fmtPlays, vn } from '@/lib/fmt';
import { durationLabel, durationTone, elapsedAgeLabel, lastPlayedColor, ratingTone, trackMetadata } from '@/lib/metadata';
import { songArtworkBlurTier, songPlayedWithinRecentThreshold, songPlayedWithinWindow } from '@/lib/recent-play';
import { ListSectionScope, listDisplayStyle, listMetadataKey, orderSongTemporalMetadata, prepareListMetadata, sortSectionRows, useListDisplayPreference, useSongListVariant, useSongMetadataZones } from '@/lib/list-display';
import { playlistSettingEventAffects, PLAYLIST_KEYWORDS_EVENT, PLAYLIST_PREFERENCES_EVENT, PLAYLIST_RANK_EXCLUDES_EVENT, PLAYLIST_RANK_HISTORY_EVENT, PLAYLIST_SNAPSHOT_EVENT, PLAYLIST_SNAPSHOT_REFRESH_EVENT, addPlaylistRankExclude, playlistSnapshotRevision, playlistLibraryRevision, buildAllTimePlaylistRankRows, buildPlaylistMetaRows, buildPlaylistRankRows, invalidatePlaylistSnapshot, isPebblePlaylistFavorite, isPlaylistFavorite, isPlaylistRankExcluded, isPlaylistSnapshotRefreshPending, loadPlaylistSnapshot, lovedPlaylists, mergePlaylistPlaybackDates, pebblePlaylistNameKey, peekPlaylistSnapshot, playlistTileToneStyle, readPlaylistRankExcludes, readPlaylistPreferences,sharedPlaylistLastPlayed,lovedPlaylistSortTime,migrateLegacyPlaylistFavorites, syncPlaylistRankingSettings, togglePlaylistFavorite, togglePlaylistHidden, togglePlaylistRankExclude, type Playlist, type PlaylistRankRow, type PlaylistSnapshot } from '@/lib/playlists';
import { loadPlaylistFavoriteIdsInNativeApp, openPlaylistInMusicNativeApp, playPlaylistInNativeApp, publishWidgetTopPlaylistsInNativeApp, setPlaylistFavoriteInNativeApp } from '@/lib/ios-bridge';
import { longPress } from '@/lib/long-press';
import { bonusEventRows, bonusHours, loadBonusEvents, type BonusRow } from '@/lib/bonus';
// BonusDashboardView lazy-loaded above via LazyBonusDashboardView
import { lockTextSelection } from '@/lib/selection-lock';
import { DESKTOP_WEB, IOS_APP, IPAD_CONTENT_LAYOUT, MAC_DESKTOP, NATIVE_LOOPBACK_ORIGIN } from '@/config';
import { useSortReorderAnimation } from '@/components/use-sort-reorder-animation';
import { PlaylistRankBadge } from '@/components/playlist-rank-badge';
import { nativePlayerSnapshot, subscribeNativePlayer } from '@/lib/native-player';
import { DEFAULT_OVERVIEW_SECTIONS, DEFAULT_TODAY_SECTIONS, readInterfacePreferences, subscribeInterfacePreferences, type InterfacePreferences, type OverviewSectionId, type TodaySectionId, type TodaySectionPreference } from '@/lib/interface-preferences';
import { readPlaylistRankingFormula, subscribePlaylistRankingFormula } from '@/lib/ranking-preferences';
import { useCurrentNativeSong } from '@/lib/current-native-song';
import { playlistCountMetadata, mergePlaylistCountMetadata, usePlaylistInclusionCount } from '@/lib/playlist-membership';
import { subscribeAppForeground } from '@/lib/foreground';
import { PlaylistModeMarks, PlaylistName } from '@/components/playlist-name';

type P = { vm: VM; c: Ctx };
type Any = any;
const EMPTY_NATIVE_QUEUE:any[]=[];
const nativePlaylistQueueSnapshot=()=>nativePlayerSnapshot().state?.queue || EMPTY_NATIVE_QUEUE;
const lastfmRows = (rows: Any[]) => rows.filter(r=>r && (r.gone || r.unmatched || r.in_library===0) && r.title && r.artist);
const lastfmQueries = (rows: Any[]) => lastfmRows(rows).map(r=>({artist:r.artist || '',title:r.title || '',trackId:r.tid}));

// Tạm ẩn mọi nút Chia sẻ (bật lại: true).
export const SHOW_SHARE = false;

// Tạm ẩn mục Nghệ sĩ theo điểm trên trang Thống kê.
export const SHOW_OVERVIEW_ARTIST_POINTS = false;

// Tạm ẩn biểu đồ Top 10 bài trên trang Diễn biến.
export const SHOW_TREND_SONG_HISTORY = false;

// Ẩn biểu đồ nhỏ trong danh sách bài hát; giữ dữ liệu để bật lại.
export const SHOW_SONG_LIST_SPARKLINES = false;
export const SHOW_MOBILE_RELEASE_YEAR_CHART = false;
const ALBUM_ALL_TIME_LIMIT = 24;
const WEB_SONG_ALL_TIME_LIMIT = 100;
const WEB_ARTIST_ALL_TIME_LIMIT = 32;
const WEB_PLAYLIST_ALL_TIME_LIMIT = 24;
const MAC_PLAYLIST_ALL_TIME_LIMIT = 18;
const MOBILE_PLAYLIST_ALL_TIME_LIMIT = 20;
const mobileTopLimit = (preference:unknown) => listDisplayLimit(false,preference);

function RankingControls({children,capture}:{children:ReactNode;capture?:()=>void}) {
  return <div className="ranking-controls-sticky" onPointerDownCapture={capture} onKeyDownCapture={event=>{
    if((event.key==='Enter'||event.key===' ')&&capture)capture();
  }}>{children}</div>;
}

function ReorderMonthTabs({items,capture}:{items:{label:string;active:boolean;onTap:()=>void}[];capture:()=>void}) {
  return <div className="ranking-month-tabs"><SegTabs items={items.map(item=>({...item,onTap:()=>{if(!item.active)capture();item.onTap();}}))} scrollActive /></div>;
}
const playlistIsPebble = isPebblePlaylistFavorite;
type BridgeNowPlayingTrack = NowPlayingTrack & { playing?: boolean; auto_stars?: number };
async function loadBridgeNowPlaying(signal?:AbortSignal):Promise<BridgeNowPlayingTrack|null> {
  const response=await fetch(`${NATIVE_LOOPBACK_ORIGIN}/status`,{signal});
  if(!response.ok)return null;
  const data=await response.json();
  const now=data?.nowPlaying || data;
  if(!now || !now.title || now.title==='Nothing playing')return null;
  return {
    title:String(now.title),
    artist:String(now.subtitle || ''),
    album:String(now.album || '') || undefined,
    persistentId:String(now.persistentID || now.persistentId || '') || undefined,
    duration_s:Number(now.duration) || undefined,
    year:Number(now.year) || undefined,
    playing:!!now.playing,
  };
}

async function controlBridge(action:string) {
  const response=await fetch(`${NATIVE_LOOPBACK_ORIGIN}/control?action=`+encodeURIComponent(action));
  if(!response.ok)throw new Error('Chưa điều khiển được iPhone.');
}

function normalizeNowPart(value?:string) {
  return String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}

function enrichNowPlayingFromLibrary(track:BridgeNowPlayingTrack,rows?:NowPlayingTrack[]):BridgeNowPlayingTrack {
  if(!rows?.length)return track;
  const persistentId=String(track.persistentId || '').toUpperCase();
  const title=normalizeNowPart(track.title),artist=normalizeNowPart(track.artist);
  const hit=(persistentId && rows.find(row=>String(row.persistentId || '').toUpperCase()===persistentId))
    || rows.find(row=>normalizeNowPart(row.title)===title && normalizeNowPart(row.artist)===artist && (row as Any).in_library!==0)
    || rows.find(row=>normalizeNowPart(row.title)===title && normalizeNowPart(row.artist)===artist);
  if(!hit)return track;
  return {
    ...track,
    album:hit.album || track.album,
    image:hit.image || track.image,
    libraryTrackId:hit.libraryTrackId || track.libraryTrackId,
    duration_s:track.duration_s || hit.duration_s,
    year:track.year || hit.year,
    date_added:hit.date_added || track.date_added,
    last_played:hit.last_played || track.last_played,
    my_rating:hit.my_rating ?? track.my_rating,
    titleTone:hit.titleTone || track.titleTone,
    artistTone:hit.artistTone || track.artistTone,
    albumTone:hit.albumTone || track.albumTone,
    plays:hit.plays ?? track.plays,
    allTimeRank:hit.allTimeRank ?? track.allTimeRank,
    allTimeChange:hit.allTimeChange ?? track.allTimeChange,
    allTimeComparison:hit.allTimeComparison || track.allTimeComparison,
  };
}

function sameNowPlayingMeta(a:NowPlayingTrack,b:NowPlayingTrack) {
  return a.album===b.album && a.image===b.image && a.libraryTrackId===b.libraryTrackId
    && a.duration_s===b.duration_s && a.year===b.year && a.date_added===b.date_added
    && a.last_played===b.last_played && a.my_rating===b.my_rating && a.plays===b.plays
    && a.albumTone===b.albumTone && a.allTimeRank===b.allTimeRank && a.allTimeChange===b.allTimeChange && a.allTimeComparison===b.allTimeComparison;
}

export function NowPlayingButton({c,vm,alwaysShow=false}:{c:Ctx;vm?:Any;alwaysShow?:boolean}) {
  const [track,setTrack]=useState<BridgeNowPlayingTrack|null>(null),[busy,setBusy]=useState(alwaysShow);
  const [controlBusy,setControlBusy]=useState<string>('');
  const [error,setError]=useState('');
  const controller=useRef<AbortController>();
  const notify=useRef(c.ptoast);notify.current=c.ptoast;
  const libraryRef=useRef<NowPlayingTrack[]|undefined>();libraryRef.current=vm?.nowPlayingLibrary;
  const check=useCallback(async (silent=false)=>{
    if(controller.current)return;
    const request=new AbortController();controller.current=request;setBusy(true);setError('');
    try{
      const bridge=await loadBridgeNowPlaying(request.signal).catch(()=>null);
      if(request.signal.aborted)return;
      if(bridge){
        setTrack(enrichNowPlayingFromLibrary(bridge,libraryRef.current));
      }else{
        setTrack(null);
        if(!silent)notify.current('iPhone chưa báo bài đang nghe.');
      }
    }catch(error){
      if(!request.signal.aborted){
        const message=error instanceof Error?error.message:'Chưa lấy được bài đang nghe từ iPhone.';
        setTrack(null);
        setError(message);
        if(!silent)notify.current(message);
      }
    }finally{
      if(controller.current===request){controller.current=undefined;if(!request.signal.aborted)setBusy(false);}
    }
  },[]);
  useEffect(()=>{
    const refresh=()=>{if(document.visibilityState==='visible')void check(true);};
    refresh();
    const timer=setInterval(refresh,alwaysShow?15000:5000);
    window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
    return()=>{clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);controller.current?.abort();controller.current=undefined;};
  },[alwaysShow,check]);
  useEffect(()=>{
    setTrack(current=>{
      if(!current)return current;
      const enriched=enrichNowPlayingFromLibrary(current,vm?.nowPlayingLibrary);
      return sameNowPlayingMeta(current,enriched)?current:enriched;
    });
  },[vm?.nowPlayingLibrary]);
  const runControl=useCallback(async(action:string)=>{
    if(controlBusy)return;
    setControlBusy(action);
    try{
      await controlBridge(action);
      await new Promise(resolve=>setTimeout(resolve,250));
      await check(true);
    }catch(error){
      notify.current(error instanceof Error?error.message:'Chưa điều khiển được iPhone.');
    }finally{
      setControlBusy('');
    }
  },[check,controlBusy]);
  if(!track&&alwaysShow)return <div className="now-playing-wrap now-playing-idle" aria-live="polite">
    <span className="now-playing-cover" aria-hidden="true">♫</span>
    <div className="now-playing-idle-copy"><span className="now-playing-label">Đang nghe · iPhone</span><strong>{busy?'Đang tải bài đang nghe…':error?'Chưa kết nối được iPhone':'Chưa có bài đang nghe'}</strong><span>{error||'Tự cập nhật khi bạn nghe nhạc.'}</span><button type="button" className="now-playing-button" disabled={busy} onClick={()=>void check(true)}>{busy?'Đang kiểm tra…':'Cập nhật'}</button></div>
  </div>;
  if(!track)return null;
  const listening=track.plays!=null && track.duration_s?fmtH(track.plays*track.duration_s/3600):undefined;
  const trackMeta=trackMetadata({...track,allHours:track.plays!=null&&track.duration_s?track.plays*track.duration_s/3600:0},vnDate());
  const duration=trackMeta.find(item=>item.title==='Độ dài bài hát')?.text;
  const row={tid:track.libraryTrackId,title:track.title,artist:track.artist,album:track.album,albumArtist:track.artist,metadata:trackMeta,
    img:track.image,metric:track.plays!=null?vn(track.plays)+' lượt':undefined,listening,shortcutActionsOnly:true,
    unmatched:!track.libraryTrackId,titleTone:track.titleTone || ratingTone(Number(track.auto_stars || 0)*20),artistTone:track.artistTone || 'gray',allTimeRank:track.allTimeRank,allTimeChange:track.allTimeChange,allTimeComparison:track.allTimeComparison,
    albumTone:track.albumTone || 'gray',
    onTap:track.libraryTrackId?()=>c.go('song',track.libraryTrackId!):undefined};
  return <div className="now-playing-wrap now-playing-result">
    <ShortcutTarget entity={songShortcut(row)}><div className="now-playing-card now-playing-row" onClick={row.onTap} role={row.onTap?'button':undefined} tabIndex={row.onTap?0:undefined} aria-label={track.libraryTrackId?`Mở chi tiết bài đang nghe: ${track.title}`:`Bài đang nghe: ${track.title} · ${track.artist}`}>
      <span className="now-playing-cover-wrap"><span className="now-playing-cover">{track.image?<img src={track.image} alt={`Bìa ${track.album || track.title}`} />:<span aria-hidden="true">{track.title.slice(0,2).toUpperCase()}</span>}</span><ArtworkRank rank={track.allTimeRank} change={track.allTimeChange} comparison={track.allTimeComparison}/></span>
      <span className="now-playing-details">
        <span className="now-playing-summary">
          <span className="now-playing-copy">
            <span className={`now-playing-artist ell tone-${row.artistTone}`}>{track.artist}</span>
            <span className="now-playing-title-line"><span className={`now-playing-title ell tone-${row.titleTone}`}>{track.title}</span>{duration&&<span className="now-playing-duration">{duration}</span>}</span>
            {track.album&&<span className={`now-playing-album ell tone-${row.albumTone || 'gray'}`}>{track.album}</span>}
          </span>
        </span>
        <div className="song-file-metadata-line"><MusicMetadata items={trackMeta.filter(item=>item.title!=='Độ dài bài hát')}/><SongFileIndicator track={track}/></div>
      </span>
      <span className="now-playing-controls" onClick={event=>event.stopPropagation()}>
        <NowPlayingControl label="Previous" busy={controlBusy==='previous'} onClick={()=>void runControl('previous')} icon="previous"/>
        <NowPlayingControl label={track.playing?'Pause':'Play'} busy={controlBusy==='playpause'} onClick={()=>void runControl('playpause')} icon={track.playing?'pause':'play'}/>
        <NowPlayingControl label="Next" busy={controlBusy==='next'} onClick={()=>void runControl('next')} icon="next"/>
      </span>
    </div></ShortcutTarget>
  </div>;
}

function NowPlayingControl({label,busy,onClick,icon}:{label:string;busy:boolean;onClick:()=>void;icon:'previous'|'play'|'pause'|'next'}) {
  return <button type="button" className="now-playing-control" disabled={busy} onClick={event=>{event.preventDefault();event.stopPropagation();onClick();}} aria-label={label} aria-description={label}>
    {busy?<span aria-hidden="true">…</span>:<NowPlayingControlSvg icon={icon}/>}
  </button>;
}

function NowPlayingControlSvg({icon}:{icon:'previous'|'play'|'pause'|'next'}) {
  const paths={
    previous:<><path d="M6 5v14"/><path d="M18 5 8 12l10 7Z"/></>,
    play:<path d="M8 5v14l11-7Z"/>,
    pause:<><path d="M7 5h4v14H7z"/><path d="M13 5h4v14h-4z"/></>,
    next:<><path d="M18 5v14"/><path d="M6 5l10 7-10 7Z"/></>,
  }[icon];
  return <svg viewBox="0 0 24 24" aria-hidden="true">{paths}</svg>;
}

const todayComparisonVisible=(value:string)=>value.replace(/[▲▼]\s*/g,'').replace('so với','với');
const todayComparisonLabel=(value:string)=>value.replace(/▲\s*/g,'tăng ').replace(/▼\s*/g,'giảm ');
function TodayComparison({value,label,color}:{value:string;label?:string;color?:string}) {
  return <div className="today-week-change" aria-description={label} aria-label={todayComparisonLabel(value)} style={{color}}>{todayComparisonVisible(value)}</div>;
}

export function TodayScreen({ vm, c }: P) {
  const interfacePreferences = useSyncExternalStore(subscribeInterfacePreferences, readInterfacePreferences, readInterfacePreferences);
  const todaySections = interfacePreferences.version === 3 ? interfacePreferences.today : DEFAULT_TODAY_SECTIONS;
  const section = (id: TodaySectionId) => todaySections.find(item => item.id === id) || DEFAULT_TODAY_SECTIONS.find(item => item.id === id)!;
  const sectionStyle = (id: TodaySectionId): CSSProperties => ({ order: todaySections.findIndex(item => item.id === id), display: section(id).visible || IOS_APP&&id==='albums' ? undefined : 'none' });
  const topSongOverride=interfacePreferences.sectionOverrides['today.topSongs'];
  const recentOverride=interfacePreferences.sectionOverrides['today.recent'];
  const topSongs = interfacePreferences.version === 3 ? sortSectionRows(vm.top5, {...topSongOverride,count:topSongOverride?.count||interfacePreferences.limits.todayTopSongs||(IPAD_CONTENT_LAYOUT?6:5)}) : vm.top5;
  const recentSongs = interfacePreferences.version === 3 ? sortSectionRows(vm.recent, {...recentOverride,count:recentOverride?.count||interfacePreferences.limits.todayRecent||15}) : vm.recent.slice(0,15);
  const todayArtistOverride=interfacePreferences.version===3?interfacePreferences.sectionOverrides['today.artists']:undefined;
  const todayArtistRows=sortSectionRows(vm.weekTable,todayArtistOverride).slice(0,todayArtistOverride?.count || 3);
  const artistColumns = MAC_DESKTOP
    ? "minmax(190px,5fr) repeat(7,minmax(0,1fr)) minmax(24px,.67fr)"
    : IPAD_CONTENT_LAYOUT
    ? "minmax(190px,3.6fr) repeat(7,minmax(0,.72fr)) minmax(24px,.65fr)"
    : "minmax(136px,2.6fr) repeat(7,minmax(0,1fr)) minmax(28px,.8fr)";
  const artistAvatarSize = IPAD_CONTENT_LAYOUT ? 60 : 44;
  const weekLegend = [{ color: "var(--c2)", label: "Trung bình/ngày" }, { color: "var(--text3)", label: "Tuần trước" }, { color: "var(--accent)", label: "Tuần này" }];
  const weekSummaries = <div className="today-week-pair">
    <button type="button" className="today-week-summary today-summary-card today-month-summary-button" aria-label="Mở Insights tuần này" onClick={() => c.go("dayReplay", "week")}>
      <div className="today-week-plays today-summary-plays">
        <div className="num today-summary-total">{vm.wk.plays}<span className="today-plays-unit">x</span></div>
      </div>
      <div className="today-week-sub today-summary-sub t2">{vm.wk.sub}</div>
      <div className="today-change-stack">
        <TodayComparison value={vm.wk.chg} label={vm.wk.chgTitle} color={vm.wk.col}/>
        <TodayComparison value={vm.wk.averageChg} color={vm.wk.averageCol}/>
        <TodayComparison value={vm.wk.progressChg} color={vm.wk.progressCol}/>
      </div>
    </button>
    <button type="button" className="today-month-summary today-summary-card today-month-summary-button" aria-label="Mở thống kê tháng hiện tại" onClick={() => c.go("dayReplay", "calendar")}>
      <div className="today-month-plays today-summary-plays">
        <div className="num today-month-total today-summary-total">{vm.mo.plays}<span className="today-plays-unit">x</span></div>
      </div>
      <div className="today-month-sub today-summary-sub">{vm.mo.sub}</div>
      <div className="today-change-stack">
        <TodayComparison value={vm.mo.chg} label={vm.mo.chgTitle} color={vm.mo.col}/>
        <TodayComparison value={vm.mo.averageChg} color={vm.mo.averageCol}/>
        <TodayComparison value={vm.mo.progressChg} color={vm.mo.progressCol}/>
      </div>
    </button>
    {MAC_DESKTOP && <div className="today-year-summary today-summary-card">
      <div className="today-summary-plays"><div className="num today-summary-total">{vm.yr.plays}<span className="today-plays-unit">x</span></div></div>
      <div className="today-summary-sub t2">{vm.yr.sub}</div>
      <div className="today-change-stack">
        <div className="today-week-change" style={{ color: vm.yr.col }}>{vm.yr.chg}</div>
      </div>
    </div>}
    {MAC_DESKTOP && <div className="today-alltime-summary today-summary-card">
      <div className="today-summary-plays"><div className="num today-summary-total">{vm.at.plays}<span className="today-plays-unit">x</span></div></div>
      <div className="today-summary-sub t2">{vm.at.sub}</div>
      <div className="today-change-stack">
        <div className="today-week-change">{vm.at.albums} · {vm.at.genres}</div>
      </div>
    </div>}
  </div>;
  return (
    <>
      <SampleChip show={vm.sampleChip} text={vm.chipText} />
      <div className="today-custom-sections">
      <section className="today-custom-section" data-today-section="overview" style={sectionStyle('overview')}>
      <div className="today-overview-row">
        {!MAC_DESKTOP && <ChartCard>
          <Legend items={weekLegend} />
          <div className="readout" hidden>{vm.rd.week}</div>
          {vm.ch.week}
        </ChartCard>}
        {!MAC_DESKTOP && weekSummaries}
      </div>
      </section>
      <section className="today-custom-section" data-today-section="artists" style={sectionStyle('artists')}>
      {!MAC_DESKTOP && <SecSide title={section('artists').label} />}
      <div className="card today-artist-table" style={{ padding: "6px 0 4px" }}>
        {MAC_DESKTOP && <div className="today-artist-week-chart" style={{ gridTemplateColumns: artistColumns }}>
          {weekSummaries}
          <div className="today-artist-week-legend"><Legend items={weekLegend} /></div>
          <div className="today-artist-week-plot">
            <div className="readout" hidden>{vm.rd.week}</div>
            {vm.ch.week}
          </div>
        </div>}
        <div className="today-artist-table-head" style={{ display: "grid", gridTemplateColumns: artistColumns, gap: 3, padding: "6px 8px 6px 0", fontSize: "var(--type-caption, 11px)", fontWeight: 600, color: "var(--text3)", textAlign: "center" }}>
          {MAC_DESKTOP ? <div className="today-artist-prelude today-artist-prelude-head">
            <div style={{ textAlign: "left" }}>Top Artist this week</div>
            <div aria-description="Tổng lượt phát trong 30 ngày">30 ngày</div>
            <div aria-description="Tổng lượt phát tuần trước">Tuần trước</div>
          </div> : <div style={{ textAlign: "left" }}>Nghệ sĩ</div>}
          {["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map(d => <div key={d}>{d}</div>)}
          <div style={{ textAlign: "right" }}>{MAC_DESKTOP ? "Tuần này" : "Σ"}</div>
        </div>
        {todayArtistRows.map((r: Any) => {
          const compact = true;
          const identity = <div className="today-artist-identity" style={{ display: "flex", flexDirection: compact ? "row" : "column", alignItems: "center", gap: compact ? 8 : 6, minWidth: 0, textAlign: compact ? "left" : "center" }}>
            <div className="today-artist-avatar" style={{ position: "relative", width: compact ? artistAvatarSize : 64, maxWidth: "100%", aspectRatio: "1" }}>
              <Thumb ini={r.ini} img={r.img} round size={compact ? artistAvatarSize : 64} label={r.name} style={{ fontSize: compact ? (IPAD_CONTENT_LAYOUT ? 18 : 12) : 20, maxWidth: "100%", height: "auto", aspectRatio: "1" }} />
              <ArtworkRank rank={r.allTimeRank ?? r.rank} change={r.allTimeChange ?? r.rankChange} comparison={r.allTimeComparison} comparisonBasis={r.allTimeChange == null ? "tuần trước" : undefined} />
            </div>
            <div className="today-artist-name-line">
              <div className={`today-artist-name tone-${r.titleTone || "gray"}`} aria-description={r.name}>{r.name}</div>
              <Flags hot={r.hot} cold={r.cold} /><CurrentStreakBadge days={r.currentStreakDays} min={3} kind="artist"/>
            </div>
          </div>;
          return (
          <ShortcutTarget key={r.name} entity={artistShortcut(r)}><div className={`today-artist-row num${compact ? " today-artist-row-compact" : ""}`} style={{ display: "grid", gridTemplateColumns: artistColumns, gap: 3, padding: "5px 8px 5px 0", borderTop: "0.5px solid var(--line)", fontSize: 14, textAlign: "center", alignItems: "center" }}>
            {MAC_DESKTOP ? <div className="today-artist-prelude">
              {identity}
              <div className="today-artist-period-total" aria-description="Tổng lượt phát trong 30 ngày">{r.plays30d == null ? "–" : vn(r.plays30d)}</div>
              <div className="today-artist-period-total" aria-description="Tổng lượt phát tuần trước">{r.previousWeekPlays == null ? "–" : vn(r.previousWeekPlays)}</div>
            </div> : identity}
            {r.cells.map((cl: Any, j: number) => <div key={j} className="today-artist-day-cell" style={cl.s}>
              {MAC_DESKTOP && cl.peak > 0 && <span className="today-artist-day-peak">{cl.peak}</span>}
              <span className={MAC_DESKTOP && typeof cl.v === "number" ? "today-artist-day-value" : undefined}>{cl.v}</span>
            </div>)}
            <div style={{ fontWeight: 600, textAlign: "right" }}>{r.total}</div>
          </div></ShortcutTarget>
          );
        })}
      </div>
      </section>

      <TodayPlaylistRanks vm={vm} c={c} sections={todaySections}/>

      <section className="today-custom-section" data-today-section="topSongs" style={sectionStyle('topSongs')}>
      <CurrentAffinityView vm={vm} c={c} compact />
      <ListSectionScope sectionKey="today.topSongs">
      <SecLink title={interfacePreferences.version === 3 ? `${section('topSongs').label} · 30 ngày` : vm.top5Title} link="Xem tất cả" onTap={vm.viewTodaySongs} />
      {vm.top5Prev && (
        <div style={{ padding: "0 20px 8px", display: "flex", flexDirection: "column", gap: 2 }}>
          <div className="t2" style={{ fontSize: 14 }}>{vm.top5Note}</div>
          <div className="t3" style={{ fontSize: "var(--type-caption, 11px)", fontWeight: 600, letterSpacing: 0.4, textTransform: "uppercase" }}>{vm.top5Sub}</div>
        </div>
      )}
      <div className="card song-list">
        {topSongs.slice(0, 3).map((r: Any, k: number) => <SongListRow key={k} r={{...r,listIndex:k+1}} twoLine />)}
      </div>
      {!!lastfmRows(topSongs).length&&<LastfmScrobbleRefreshButton notify={c.ptoast} tracks={lastfmQueries(topSongs)}/>}
      </ListSectionScope>
      </section>

      <section className="today-custom-section" data-today-section="recent" style={sectionStyle('recent')}>
      <ListSectionScope sectionKey="today.recent">
      <SecLink title={section('recent').label} link="Xem thêm" onTap={()=>c.go('recent')} />
      <RecentSongs rows={recentSongs} twoLine hideLastPlayed />
      </ListSectionScope>
      </section>
      </div>
      <EndOfPage />

    </>
  );
}

export function beginReconciliationReview(row:Any,start:()=>void):boolean {
  if(!MANUAL_RECONCILIATION_ENABLED||!reconciliationServerPlayId(row?.playRecordId)||!row?.reconciliationReview)return false;
  start();
  return true;
}

export function ReconciliationReviewAction({row}:{row:Any}) {
  const entity=songShortcut(row);
  const selection=useShortcutSelection(entity);
  if(!MANUAL_RECONCILIATION_ENABLED||!reconciliationServerPlayId(row.playRecordId)||!row.reconciliationReview)return null;
  return <button type="button" className="reconciliation-row-action" data-shortcut-action aria-label={`Xử lý lượt chưa đối soát: ${row.title || ''}`} aria-description="OK, Merge hoặc Xoá" onClick={event=>{
    event.preventDefault();
    event.stopPropagation();
    beginReconciliationReview(row,selection.start);
  }}><ShortcutActionIcon kind="confirm"/><span>Xử lý</span></button>;
}

export function RecentSongs({rows,twoLine=false,hideLastPlayed=false,reviewActions=false}:{rows:Any[];twoLine?:boolean;hideLastPlayed?:boolean;reviewActions?:boolean}) {
  return <div className="card song-list">{rows.map((r:Any,k:number)=><SongListRow key={r.playRecordId || k} r={r} twoLine={twoLine} hideLastPlayed={hideLastPlayed} rowAction={reviewActions?<ReconciliationReviewAction row={r}/>:undefined} right={
    <div className="recent-time num t3">{r.date && <span className="recent-date">{r.date}</span>}<span className="recent-clock">{r.time}{r.reconcileStatus&&<span className={`recent-source-badge source-${r.reconcileStatus}${r.reconcileBadge==='P'?' badge-P':''}`} data-apple-evidence={r.appleEvidence} data-macos={r.reconcileBadge==='M'?r.macVersion:undefined} aria-description={r.appleEvidence?(r.appleEvidence==='both'?'Native + Apple Music đã đối soát':r.appleEvidence==='ap'?'Chỉ có Apple Music':'Chỉ có native iPhone'):r.macVersion?`Phát từ macOS ${r.macVersion}`:r.reconcileStatus==='M'?'Native + Last.fm đã đối soát':r.reconcileStatus==='O'?'Đã xác nhận đúng':r.reconcileStatus==='N'?(r.nativeDevice==='mac'?'Native Mac · chưa thấy trên Last.fm':r.nativeDevice==='ios'?'Native iPhone · chưa thấy trên Last.fm':'Native · chưa rõ thiết bị'):'Chỉ có trên Last.fm'} aria-label={r.appleEvidence?(r.appleEvidence==='both'?'Native + Apple Music đã đối soát':r.appleEvidence==='ap'?'Chỉ có Apple Music':'Chỉ có native iPhone'):r.macVersion?`Phát từ macOS ${r.macVersion}`:r.reconcileStatus==='M'?'Đã đối soát native và Last.fm':r.reconcileStatus==='O'?'Đã xác nhận đúng':r.reconcileStatus==='N'?(r.nativeDevice==='mac'?'Chỉ có native Mac':r.nativeDevice==='ios'?'Chỉ có native iPhone':'Chỉ có native'):'Chỉ có Last.fm'}>{r.reconcileBadge||r.reconcileStatus}</span>}</span></div>
  } />)}</div>;
}
export function RecentScreen({vm}:P) {
  const [hideMerged,setHideMerged]=useState(false);
  const rows=hideMerged?vm.recent.filter((row:Any)=>row.reconcileStatus!=='M'&&row.reconcileStatus!=='O'):vm.recent;
  const mergedCount=vm.recent.length-rows.length;
  return <><SampleChip show={vm.sampleChip} text={vm.chipText}/>
    <div className="sec-row recent-review-heading">
      <Sec>100 lượt nghe gần nhất</Sec>
      <button type="button" className={`recent-review-filter${hideMerged?' on':''}`} aria-pressed={hideMerged} aria-label={hideMerged?'Hiện các lượt đã đối soát':'Ẩn các lượt đã đối soát'} aria-description={hideMerged?'Hiện các lượt đã xong':'Ẩn các lượt đã xong'} onClick={()=>setHideMerged(value=>!value)}>
        <ShortcutActionIcon kind="filter"/><span>{hideMerged?`Hiện đã xong (${mergedCount})`:'Ẩn đã xong'}</span>
      </button>
    </div>
    <ListSectionScope sectionKey="standalone.recent" songVariant="1">{rows.length ? <RecentSongs rows={rows} twoLine hideLastPlayed/> : <EmptyState title={hideMerged?'Không còn lượt cần đối soát':'Chưa có lượt nghe'} note=""/>}</ListSectionScope></>;
}

export function ReconciliationScreen({vm}:P) {
  return <><SampleChip show={vm.sampleChip} text={vm.chipText}/>
    <div className="sec-row recent-review-heading">
      <Sec>{vm.recent.length} lượt chưa đối soát</Sec>
    </div>
    <ListSectionScope sectionKey="standalone.reconciliation" songVariant="1">
      {vm.recent.length
        ? <RecentSongs rows={vm.recent} twoLine hideLastPlayed reviewActions/>
        : <EmptyState title="Không có lượt mới cần đối soát" note="Các lượt đã merge hoặc xác nhận OK sẽ tự biến mất khỏi danh sách này."/>}
    </ListSectionScope>
  </>;
}

export function songTitleTone(r:Any) {
  if(isDislikedSong(r))return 'muted';
  if(r.outsideLibrary || r.gone || r.unmatched || r.in_library===0)return 'outside-library';
  return r.titleTone;
}

export function songRightQueueGestureEligible(r:Any) {
  const entity=songShortcut(r);
  const hasResolvableIdentity=!!(entity.applePid||entity.storeId||entity.catalogUrl||entity.id||(entity.title&&entity.artist));
  return hasResolvableIdentity
    && entity.titleTone!=='unreleased'
    && entity.queueContext?.kind!=='nativeQueue'
    && !r.reconciliationReview
    && !r.reconciliationSource
    && !r.playRecordId;
}

export const SongListRow = ({ r, right, overrideRight = false, rowAction, hideAlbum = false, hideArtist = false, hideRight = false, showListRank = false, showPlayNext = false, hideLastPlayed = false, hideMetadata = false, albumFileIndicator = false, showAlbumTrackPosition = false, showCurrentStreakBadge = true, twoLine = false, forceTwoLineArtist = false, softFocusArtwork = false, artworkRecentWindowMs }: { r: Any; right?: ReactNode; overrideRight?:boolean; rowAction?:ReactNode; hideAlbum?:boolean; hideArtist?:boolean; hideRight?:boolean; showListRank?:boolean; showPlayNext?:boolean; hideLastPlayed?:boolean; hideMetadata?:boolean; albumFileIndicator?:boolean; showAlbumTrackPosition?:boolean; showCurrentStreakBadge?:boolean; twoLine?:boolean; forceTwoLineArtist?:boolean; softFocusArtwork?:boolean; artworkRecentWindowMs?:number }) => {
  const preference=useListDisplayPreference('song');
  const songVariant=useSongListVariant();
  const configuredZones=useSongMetadataZones();
  const isCurrentNativeSong=useCurrentNativeSong(r,true);
  const networkOnline=useNetworkOnline();
  const offlineUnavailable=!networkOnline&&r.isCloudItem===true;
  const includedPlaylistCount=usePlaylistInclusionCount({
    title:r.title,
    artist:r.artist,
    album:r.originalAlbum||r.album,
    albumArtist:r.albumArtist||r.album_artist,
    persistentId:r.applePid||r.apple_pid||r.persistentId,
  },r.membershipExcludePlaylistId);
  const artworkBlurTier=songArtworkBlurTier(r);
  const isRecentlyPlayedSong=softFocusArtwork && (artworkBlurTier === 'clear' || (artworkRecentWindowMs!=null && songPlayedWithinWindow(r,artworkRecentWindowMs)));
  if(isArchivedSong(r))return null;
  const membershipMetadata=mergePlaylistCountMetadata(r.metadata,includedPlaylistCount);
  const albumRightPlaylistItem=albumFileIndicator?playlistCountMetadata(includedPlaylistCount):undefined;
  const placedMetadata=albumFileIndicator?membershipMetadata.filter((m:Any)=>m.title!=='Playlist chứa bài'):membershipMetadata;
  const sourceMetadata=hideLastPlayed ? placedMetadata.filter((m:Any)=>m.title!=='Lần nghe cuối') : placedMetadata;
  const metadata=(orderSongTemporalMetadata(prepareListMetadata(sourceMetadata,preference)) || []).filter((item:Any)=>!(r.unmatched || r.outsideLibrary || r.gone || r.in_library===0 || r.inLibrary===false) || item.title!=='Thêm vào thư viện');
  const rowMetadata=metadata.filter((m:Any)=>m.title!=='Lần nghe cuối');
  const playlistBadgeNode=albumRightPlaylistItem?(
    <MetadataHelp key="playlistCount" item={albumRightPlaylistItem}>
      <span data-meta-key="playlistCount" className="song-right-playlist-count num tone-gray" aria-description={`${albumRightPlaylistItem.title}: ${albumRightPlaylistItem.detail||albumRightPlaylistItem.text}`} aria-label={`${albumRightPlaylistItem.title}: ${albumRightPlaylistItem.detail||albumRightPlaylistItem.text}`}>
        <MetadataValue item={albumRightPlaylistItem}/>
      </span>
    </MetadataHelp>
  ):null;
  const metadataSet=new Set(preference.metadata);
  const inlineArtist=twoLine&&!hideArtist&&(forceTwoLineArtist||metadataSet.has('artist'));
  const showAlbum=!twoLine&&!hideAlbum&&(metadataSet.has('album')||(songVariant==='1'&&metadataSet.has('artist')))&&(r.albumDisplay||r.album);
  const showSecondary=inlineArtist||showAlbum||(showAlbumTrackPosition&&Number(r.trackNumber)>0&&Number(r.albumTrackCount)>0)||(!hideMetadata&&(metadata?.length||r.unmatched));
  const hideVariantRight=(songVariant==='1'||songVariant==='2')&&!metadataSet.has('lastPlayed');
  const configuredRightVisible=!!configuredZones&&(overrideRight?!!right:configuredZones.right.length>0);
  const shortcutEntity=songShortcut(r);
  const rightQueueGestureEligible=songRightQueueGestureEligible(r);
  const configuredRightQueueGesture=rightQueueGestureEligible&&!!configuredZones?.right.some(key=>key!=='lastPlayed');
  const queueMetric=(content:ReactNode,enabled:boolean,key?:string)=>enabled&&content
    ? <PlayNextMetricButton key={key} entity={shortcutEntity}>{content}</PlayNextMetricButton>
    : content;
  const configuredHasIndex=!!configuredZones&&(['row1','row2','row3','right'] as const).some(zone=>configuredZones[zone].includes('index'));
  const configuredTitleZone=configuredZones&&(['row1','row2','row3','right'] as const).find(zone=>configuredZones[zone].includes('title'));
  const configuredDurationZone=configuredZones&&(['row1','row2','row3','right'] as const).find(zone=>configuredZones[zone].includes('duration'));
  const configuredDurationItem=(metadata||[]).find((candidate:Any)=>listMetadataKey(candidate)==='duration');
  const configuredDurationSeconds=Number(r.duration_s||r.durationSeconds)||0;
  const configuredDurationText=configuredDurationItem?.text||(configuredDurationSeconds>0?durationLabel(configuredDurationSeconds):'');
  const configuredPlaylistKey=(['row2','row3','row1'] as const).some(z=>configuredZones?.[z].includes('added'))?'added':(['row2','row3','row1'] as const).some(z=>configuredZones?.[z].includes('year'))?'year':'added';
  const configuredMetadataForKey=(key:string)=>(metadata||[]).filter((item:Any)=>{
    if(item.title==='Playlist chứa bài')return !albumFileIndicator && key===configuredPlaylistKey;
    return listMetadataKey(item)===key;
  });
  // On macOS the duration is part of the title readout, even when a custom
  // layout stored it in another zone. This keeps it beside the title instead
  // of letting a full-width title row push it to the far edge.
  const macInlineConfiguredDuration=MAC_DESKTOP&&!!configuredTitleZone&&!!configuredDurationZone&&!!configuredDurationText;
  const configuredInlineDuration=macInlineConfiguredDuration?[{
    ...(configuredDurationItem||{title:'Độ dài bài hát'}),
    text:configuredDurationText,
  }]:undefined;
  const listIndex=r.listIndex??(showListRank?r.rank:undefined)??((showAlbumTrackPosition||configuredHasIndex)?r.trackNumber:undefined);
  const rankingBadges=<SongRankingBadges rankWeight={r.rankWeight??r.rank_weight} noRating={Boolean(r.noRating??r.no_rating)} stopRating={Boolean(r.stopRating??r.stop_rating??r.stop_rating_at??/stop rating/i.test(String(r.comments||'')))}/>;
  const downloadAvailability=<SongDownloadAvailability isCloudItem={r.isCloudItem}/>;
  const fileIndicatorZone=albumFileIndicator?null:(configuredZones?.row3.length||configuredTitleZone==='row2'?'row3':'row2');
  const renderConfiguredZone=(zone:'row1'|'row2'|'row3'|'right')=>{
    if(!configuredZones)return null;
    const keys=configuredZones[zone];
    if(!keys.length&&zone!==fileIndicatorZone)return null;
    const inlineRankingInDuration = Boolean(
      rankingBadges &&
      keys.includes('rankingStatus') &&
      ((keys.includes('duration') && !macInlineConfiguredDuration && configuredDurationText) ||
        (keys.includes('title') && macInlineConfiguredDuration)),
    );
    let metricsRendered=false;
    const content=keys.flatMap(key=>{
      if(key==='title'){
        const songTrackId=String(r.tid || r.id || r.track_id || '') || undefined;
        const resolvedStreak=r.currentStreakDays ?? (songTrackId ? currentSongStreakDays(songTrackId) : 0);
        if(zone==='right')return [<span key="title" className={`song-zone-title ell tone-${songTitleTone(r)}`}>{r.title}</span>,...(macInlineConfiguredDuration?[<MetadataHelp key="duration-inline" item={configuredInlineDuration![0]}><span data-meta-key="duration" style={configuredDurationItem?.color?{color:configuredDurationItem.color}:undefined} className={`song-zone-text song-duration num tone-${configuredDurationItem?.tone||durationTone(configuredDurationSeconds,0)}`} aria-description={configuredDurationItem?.detail||configuredDurationText}>{configuredDurationText}</span></MetadataHelp>,inlineRankingInDuration&&<span key="rankingStatus-inline" className="song-ranking-status-slot">{rankingBadges}</span>,showCurrentStreakBadge&&<CurrentStreakBadge key="current-streak-inline" days={resolvedStreak}/>,<SongDownloadAvailability key="downloadAvailability-inline" isCloudItem={r.isCloudItem}/>].filter(Boolean) : [])];
        return [<SongTitle key="title" trackId={songTrackId} rankWeight={r.rankWeight ?? r.rank_weight} hideLongevityIcons currentStreakDays={showCurrentStreakBadge && (macInlineConfiguredDuration || !configuredDurationZone)?resolvedStreak:0} beforeIcons={inlineRankingInDuration && macInlineConfiguredDuration ? <span className="song-ranking-status-slot">{rankingBadges}</span> : undefined} title={r.title} tone={songTitleTone(r)} items={configuredInlineDuration} availability={macInlineConfiguredDuration?downloadAvailability:undefined} trackNumber={showAlbumTrackPosition||configuredHasIndex?undefined:r.trackNumber}/>];
      }
      if(key==='rankingStatus')return !inlineRankingInDuration && rankingBadges?[<span key="rankingStatus" className="song-ranking-status-slot">{rankingBadges}</span>]:[];
      if(key==='index')return listIndex!=null?[<span key="index" className="song-list-index num">{listIndex}.</span>]:[];
      if(key==='trackNumber'){
        const trackNumber=Number(r.trackNumber||r.track||r.track_number)||0;
        const trackCount=Number(r.albumTrackCount||r.trackCount||r.track_count)||0;
        const text=trackNumber>0?(trackCount>0?`${trackNumber}/${trackCount}`:String(trackNumber)):'';
        return text?[<span key="trackNumber" className="song-album-track-position num" aria-description="Vị trí bài trong album">{text}</span>]:[];
      }
      if(key==='duration'){
        if(macInlineConfiguredDuration)return [];
        const item=configuredDurationItem;
        const seconds=configuredDurationSeconds;
        const text=configuredDurationText;
        const durTrackId=String(r.tid || r.id || r.track_id || '') || undefined;
        const durStreak=r.currentStreakDays ?? (durTrackId ? currentSongStreakDays(durTrackId) : 0);
        return text?[<MetadataHelp key="duration" item={item||{title:'Độ dài bài hát',text}}><span data-meta-key="duration" style={item?.color?{color:item.color}:undefined} className={`song-zone-text song-duration num tone-${item?.tone||durationTone(seconds,0)}`} aria-description={item?.detail||text}>{text}</span></MetadataHelp>,inlineRankingInDuration&&<span key="rankingStatus-duration" className="song-ranking-status-slot">{rankingBadges}</span>,showCurrentStreakBadge&&<CurrentStreakBadge key="current-streak" days={durStreak}/>,<SongDownloadAvailability key="downloadAvailability" isCloudItem={r.isCloudItem}/>].filter(Boolean):[];
      }
      if(key==='rankHistory')return r.spark?[<div key="rankHistory" className="rising-song-chart song-history-metadata" aria-description={r.rankHistoryNote} aria-label={r.rankHistoryNote}>{r.spark}</div>]:[];
      if(key==='artist')return r.artist?[<MetadataHelp key="artist" item={{title:'Màu nghệ sĩ',text:r.artist}}><span className={`song-zone-text ell tone-${r.artistTone||'gray'}`}>{r.artist}</span></MetadataHelp>]:[];
      if(key==='album')return !hideAlbum&&(r.albumDisplay||r.album)?[<span key="album" className={`song-zone-text ell tone-${r.albumDisplayTone||r.albumTone||'gray'}`} aria-description={r.albumDisplay||r.album}>{r.albumDisplay||r.album}</span>]:[];
      if(key==='plays'||key==='listening'){
        if(metricsRendered)return [];
        metricsRendered=true;
        const set=new Set(keys);
        const metrics=<SongListeningMetrics count={r.metricPlays} hours={r.metricHours} plays={set.has('plays')?r.metric||r.v:undefined} listening={set.has('listening')?r.listening:undefined} duration={r.duration_s} metadata={metadata} rankWeight={r.rankWeight??r.rank_weight} timeFirst={r.timeFirst} inline={songVariant==='4'}>
          {songVariant==='4'&&SHOW_SONG_LIST_SPARKLINES&&r.spark}
          {songVariant==='4'&&SHOW_SONG_LIST_SPARKLINES&&r.spark&&<small className="song-spark-label">{r.sparkLabel??'18 tháng'}</small>}
        </SongListeningMetrics>;
        return [songVariant==='4'?<div key="metrics" className="rising-song-metrics">{metrics}</div>:<div key="metrics" className="song-zone-metrics">{metrics}</div>];
      }
      if(key==='lastPlayed'){
        if(zone!=='right')return [];
        if(right&&songVariant!=='4')return [<div key="lastPlayed" className="song-zone-external">{right}</div>,playlistBadgeNode].filter(Boolean);
        const lpNodes=configuredMetadataForKey(key).map((item:Any,index:number)=><MetadataHelp key={`${key}-${index}`} item={item}><span data-meta-key={key} style={item.color?{color:item.color}:undefined} className={`song-zone-text num tone-${item.tone||'gray'}`} aria-description={`${item.title}: ${item.detail||item.text}`}><MetadataValue item={item}/></span></MetadataHelp>);
        return [...lpNodes,playlistBadgeNode].filter(Boolean);
      }
      return configuredMetadataForKey(key).map((item:Any,index:number)=><MetadataHelp key={`${key}-${index}`} item={item}><span data-meta-key={key} style={item.color?{color:item.color}:undefined} className={`song-zone-text num tone-${item.tone||'gray'}`} aria-description={`${item.title}: ${item.detail||item.text}`}><MetadataValue item={item}/></span></MetadataHelp>);
    });
    if(zone==='right'&&playlistBadgeNode&&!keys.includes('lastPlayed')){
      content.push(playlistBadgeNode);
    }
    if(zone===fileIndicatorZone&&!albumFileIndicator){
      content.push(<SongFileIndicator key="fileStatus" track={r}/>);
    }
    return content.length?<div className={`song-config-row song-config-${zone}`}>{content}</div>:null;
  };
  const nativeArtworkId=String(r.applePid||r.apple_pid||r.persistentId||'').trim();
  // Mini player already reads Music's native artwork. Reuse that same source
  // for ordinary song rows when the server artwork cache has no entry, so a
  // played library song does not fall back to an empty placeholder forever.

  const configuredRightContent=overrideRight
    ?(playlistBadgeNode?<div className="song-right-with-playlist">{right}{playlistBadgeNode}</div>:right)
    :renderConfiguredZone('right');
  const openRankAttribution=useRankAttribution();
  const configuredRight=configuredZones?<div className="song-configured-right">{queueMetric(configuredRightContent,rightQueueGestureEligible&&(configuredRightQueueGesture||showPlayNext))}</div>:null;
  const baseDefaultRight=right ?? ((r.gone || r.unmatched || r.in_library===0)
    ? <LastfmTrackMetrics artist={r.artist || ''} title={r.title || ''} trackId={r.tid} outsideLibrary={r.titleTone!=='unreleased'} addToLibrary={r.titleTone!=='unreleased'?{query:{kind:'song',artist:r.artist || '',title:r.title || '',album:r.originalAlbum || r.album,trackId:r.tid},notify:(message)=>{window.dispatchEvent(new CustomEvent('app-toast',{detail:message}));}}:undefined}/>
    : <SongListeningMetrics count={r.metricPlays} hours={r.metricHours} plays={metadataSet.has('plays') ? r.metric || r.v : undefined} listening={metadataSet.has('listening') ? r.listening : undefined} duration={r.duration_s} metadata={metadata} rankWeight={r.rankWeight ?? r.rank_weight} timeFirst={r.timeFirst}>
      {SHOW_SONG_LIST_SPARKLINES && r.spark}
      {SHOW_SONG_LIST_SPARKLINES && r.spark && <small className="song-spark-label">{r.sparkLabel ?? '18 tháng'}</small>}
    </SongListeningMetrics>);
  const defaultRight=playlistBadgeNode?<div className="song-right-with-playlist">{baseDefaultRight}{playlistBadgeNode}</div>:baseDefaultRight;
  const defaultRightQueueGesture=rightQueueGestureEligible&&(right==null||showPlayNext);
  return <ShortcutTarget entity={shortcutEntity} tapMenu={!r.openAppleMusicOnTap}><div data-song-variant={songVariant||undefined} className={`row song-row list-display-song${albumFileIndicator?' album-song-row':''}${offlineUnavailable?' is-offline-unavailable':''} ${r.rankTrendClass || ''}${r.rankLookup ? ' rank-lookup-song-row' : ''}${isDislikedSong(r) ? ' song-disliked' : ''} artwork-blur-${artworkBlurTier}${softFocusArtwork ? ' song-artwork-soft-focus' : ''}${isCurrentNativeSong ? ' is-current-native-song' : ''}${isRecentlyPlayedSong ? ' is-recently-played-song' : ''}`} style={listDisplayStyle(preference)} onClick={r.onTap}>
    <div className="song-artwork"><NativeArtworkThumb ini={r.ini || r.title?.slice(0,2) || '♫'} img={fixedAlbumCover(r.albumArtist || r.album_artist || r.artist,r.album) || r.img} nativeId={nativeArtworkId} size={46} /><ArtworkRank rank={r.allTimeRank} change={r.allTimeChange} comparison={r.allTimeComparison} /><SongLongevityIcons trackId={String(r.tid || r.id || r.track_id || '') || undefined} rankWeight={r.rankWeight ?? r.rank_weight} onCover /></div>
    <div className={`song-copy${twoLine?' song-copy-two-line':''}`}>
      {configuredZones?<>{renderConfiguredZone('row1')}{renderConfiguredZone('row2')}{renderConfiguredZone('row3')}</>:<>
      {!twoLine&&!hideArtist && metadataSet.has('artist') && <MetadataHelp item={{title:'Màu nghệ sĩ',text:r.artist}}><div className={`song-artist-line sub13 ell tone-${r.artistTone || 'gray'}`}>{showListRank && Number.isInteger(r.rank) && r.rank > 0 && <span className="song-list-number num">{r.rank}.</span>}<span className="ell">{r.artist}</span></div></MetadataHelp>}
      <SongTitle trackId={String(r.tid || r.id || r.track_id || '') || undefined} rankWeight={r.rankWeight ?? r.rank_weight} hideLongevityIcons currentStreakDays={showCurrentStreakBadge?r.currentStreakDays:0} title={r.title} tone={songTitleTone(r)} items={metadataSet.has('duration') ? metadata : metadata?.filter((m:Any)=>m.title!=='Độ dài bài hát')} trackNumber={showAlbumTrackPosition ? undefined : r.trackNumber} availability={metadataSet.has('duration')?downloadAvailability:undefined} beforeIcons={metadataSet.has('rankingStatus')?rankingBadges:undefined}/>
      {(showSecondary||!hideMetadata||!albumFileIndicator) && <div className="song-album-line">
        {showAlbumTrackPosition && Number(r.trackNumber)>0 && Number(r.albumTrackCount)>0 && <span className="song-album-track-position num" aria-description="Vị trí bài trong album">{r.trackNumber}/{r.albumTrackCount}</span>}
        {inlineArtist && <MetadataHelp item={{title:'Màu nghệ sĩ',text:r.artist}}><div className={`song-album song-inline-artist ell tone-${r.artistTone || 'gray'}`} aria-description={r.artist}>{showListRank && Number.isInteger(r.rank) && r.rank > 0 && <span className="song-list-number num">{r.rank}. </span>}{r.artist}</div></MetadataHelp>}
        {showAlbum && <div className={`song-album ell tone-${r.albumDisplayTone || r.albumTone || 'gray'}`} aria-description={r.albumDisplay || r.album}>{r.albumDisplay || r.album}</div>}
        {!hideMetadata && <MusicMetadata items={rowMetadata}/>}
        {!albumFileIndicator&&<SongFileIndicator track={r}/>}
        {r.unmatched && !r.metadata?.some((m:Any)=>m.title==='Năm phát hành') && <RecentAlbumYear artist={r.artist} title={r.title} album={r.album} />}
      </div>}
      {!twoLine&&!r.metadata?.length && r.added && <div className="sub13">{r.added}</div>}</>}
    </div>
    {(isCurrentNativeSong||(!hideRight && (configuredZones?configuredRightVisible:!hideVariantRight))) && (configuredZones?configuredRight:queueMetric(defaultRight,defaultRightQueueGesture))}
    {rowAction}
  </div></ShortcutTarget>;
};

export const ArtistStatsLine = ({ r }: { r: Any }) => {
  const added = r.metadata?.filter((m: Any) => m.title === 'Thêm vào thư viện');
  const inlineAdded = !!added?.length;
  const counts = r.libraryTracks != null && r.listenedTracks != null;
  const lastPlayedLabel=r.lastPlayedAt?elapsedAgeLabel(r.lastPlayedAt):r.lastPlayed;
  return (counts || inlineAdded || r.lastPlayed) ? <div className="artist-sub artist-stats-line num">
      {counts && <span aria-description={`${r.listenedTracks} bài đã nghe trong kỳ / ${r.libraryTracks} bài trong thư viện`} aria-label={`${r.listenedTracks} bài đã nghe trong kỳ / ${r.libraryTracks} bài trong thư viện`}>{r.listenedTracks}/{r.libraryTracks}<span className="track-note" aria-hidden="true">♪</span></span>}
      {inlineAdded && <div className="artist-added-inline"><MusicMetadata items={added} /></div>}
      {r.lastPlayed && <span className="last-played" style={r.lastPlayedAt?{color:lastPlayedColor(r.lastPlayedAt)}:undefined} aria-description={`Nghe lần cuối: ${lastPlayedLabel}`} aria-label={`Nghe lần cuối: ${lastPlayedLabel}`}><svg width="6.1" height="6.8" viewBox="0 0 9 10" aria-hidden="true"><path d="M1.5 1.5 7.5 5 1.5 8.5Z" fill="none" stroke="currentColor" strokeWidth="1.05" strokeLinejoin="round" /></svg>{lastPlayedLabel}</span>}
    </div> : null;
};

export const ArtistListRow = ({ r, timeFirst = false, showListRank = true }: { r: Any; timeFirst?: boolean; showListRank?: boolean }) => {
  const openRankAttribution=useRankAttribution();
  const preference=useListDisplayPreference('artist');
  const metadata=prepareListMetadata(r.metadata,preference);
  const primary = r.big || r.v;
  const isPlays = (value: string) => /^[\d.,]+(?: lượt|x)$/.test(value || '');
  const swapMetrics = timeFirst ? isPlays(primary) : isPlays(r.small);
  const counts = r.libraryTracks != null && r.listenedTracks != null;
  return <ShortcutTarget entity={artistShortcut(r)}><button type="button" className="artist-tile list-display-artist" style={listDisplayStyle(preference)} onClick={r.onTap}>
    <div className="artist-avatar-wrap"><Thumb ini={r.ini || r.name?.slice(0,2) || '♫'} img={r.img} round size={136} /><ArtworkRank rank={r.allTimeRank} change={r.allTimeChange} comparison={r.allTimeComparison} onClick={openRankAttribution && r.allTimeRank && r.name ? () => openRankAttribution({ entityType: 'artist', entityId: r.name, title: r.name, currentRank: r.allTimeRank, metric: 'hours' }) : undefined}/></div>
    <div className="artist-title-line"><MetadataHelp item={{title:'Màu nghệ sĩ',text:r.name}}><div className={`artist-name tone-${r.titleTone || 'gray'}`}>{showListRank && <><span className="tile-rank">{r.rank}.</span> </>}{r.name} <Flags hot={r.hot} cold={r.cold} /> <CurrentStreakBadge days={r.currentStreakDays} min={3} kind="artist"/></div></MetadataHelp>
    </div>
    {!counts && <MusicMetadata items={metadata} hideAdded />}
    <ArtistStatsLine r={r} />
    {!counts && !r.lastPlayed && r.sub && <div className="artist-sub">{r.sub.replace(/nghe lần cuối\s*/, '▷')}</div>}
    {r.streakDays!=null ? <div className="collection-streak-metrics num" title={`Thời gian nghe trong chuỗi: ${Math.round(r.listeningSeconds/60)} phút`}><strong>{r.streakDays}d</strong><span>{r.small}</span></div> : <div className="tile-metrics num"><strong>{compactPlays(swapMetrics ? r.small : primary)}</strong><span>{compactPlays(swapMetrics ? primary : r.small)}</span></div>}
  </button></ShortcutTarget>;
};

export function Top100Screen({ vm, c }: P) {
  const limit=WEB_SONG_ALL_TIME_LIMIT;
  const orderKey=vm.top100Rows.slice(0,limit).map((row:Any)=>row.tid||row.track_id||row.id||row.title).join('\u001f');
  const {containerRef,capture}=useSortReorderAnimation(orderKey);
  const [affinityHelpOpen, setAffinityHelpOpen] = useState(false);
  const [rankChangesOpen, setRankChangesOpen] = useState(false);
  const showRankChangesBar = !vm.songIsHistory && !vm.songIsStreak && !vm.songIsAffinity && (!c.p.filter || c.p.filter === 'Tất cả');
  const rankChangedRows = useMemo(() => {
    if (!showRankChangesBar) return [];
    return vm.top100Rows
      .slice(0, 100)
      .filter((r: Any) => {
        const cur = r.monthRankCurrent ?? r.rank;
        const prev = r.monthRankPrevious !== undefined ? r.monthRankPrevious : r.prevPeriodRank;
        return Number.isInteger(cur) && cur > 0 && (prev == null || prev > cur);
      });
  }, [vm.top100Rows, showRankChangesBar]);
  return (
    <>
      <SampleChip show={vm.sampleChip} text={vm.chipText} />
      <RankingControls capture={capture}>
        <div className="ranking-tabs top-song-tabs"><SegTabs items={vm.songViewTabs} /></div>
        {!vm.songIsHistory && !vm.songIsStreak && (
          vm.songIsAffinity ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingRight: 'var(--screen-gutter)' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <ReorderMonthTabs items={vm.songRankMonthChips || []} capture={capture}/>
              </div>
              <button
                type="button"
                className="lifecycle-radar-help-btn is-inline"
                aria-label="Cách tính điểm Yêu thích All-time"
                title="Cách tính điểm Yêu thích All-time"
                onClick={() => setAffinityHelpOpen(true)}
              >
                ?
              </button>
            </div>
          ) : (
            <ReorderMonthTabs items={vm.songRankMonthChips || []} capture={capture}/>
          )
        )}
      </RankingControls>
      {vm.songIsAffinity ? (
        <ListSectionScope sectionKey="rankings.top100" songVariant="4">
          <AllTimeAffinityPanel
            vm={vm}
            c={c}
            asOf={c.p.songRankAsOf || undefined}
            helpOpen={affinityHelpOpen}
            onCloseHelp={() => setAffinityHelpOpen(false)}
          />
        </ListSectionScope>
      ) : vm.songIsHistory ? <RankHistoryPanel vm={vm} /> : <>
      {showRankChangesBar && vm.top100Rows.length > 0 && (
        <div className="lifecycle-changes-box" style={{ margin: '4px var(--screen-gutter) 0' }}>
          <button
            type="button"
            className="lifecycle-changes-toggle"
            aria-expanded={rankChangesOpen}
            onClick={() => setRankChangesOpen(v => !v)}
          >
            <span>Tăng hạng Top 100</span>
            <span className="lifecycle-changes-badge num">{rankChangedRows.length}</span>
            <span className="lifecycle-changes-chev" aria-hidden="true">{rankChangesOpen ? '▾' : '▸'}</span>
          </button>
          {rankChangesOpen && (
            <div className="lifecycle-changes-list">
              {rankChangedRows.length === 0 ? (
                <div className="lifecycle-change-row t3" style={{ fontSize: 11.5 }}>
                  Chưa có bài tăng hạng trong tháng này.
                </div>
              ) : rankChangedRows.map((r: Any, idx: number) => {
                const prev = r.monthRankPrevious !== undefined ? r.monthRankPrevious : r.prevPeriodRank;
                const cur = r.monthRankCurrent ?? r.rank;
                const isNew = prev == null || prev > 100;
                const delta = prev != null ? prev - cur : 0;
                return (
                  <div key={r.tid || idx} className="lifecycle-change-row">
                    <button
                      type="button"
                      className="lifecycle-change-song"
                      onClick={r.onTap}
                    >
                      <strong className="ellipsis">{r.title}</strong>
                      <span className="t3 ellipsis">{r.artist}</span>
                    </button>
                    <button
                      type="button"
                      className="lifecycle-change-trans num"
                      onClick={r.onTap}
                    >
                      <span className="t3">{prev != null ? `#${prev}` : 'Mới'}</span>
                      <span className="t3">→</span>
                      <span style={{ color: '#8ee0a8', fontWeight: 600 }}>#{cur}</span>
                      {!isNew && delta > 0 && (
                        <span style={{ color: '#8ee0a8', fontSize: 10 }}>
                          (+{delta})
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {vm.songFilterNote && <div className="note">{vm.songFilterNote}</div>}
      {!vm.songIsStreak && <RankFocus c={c} rows={vm.top100Rows} kind="song" />}
      {vm.songIsStreak && !vm.top100Rows.length && <EmptyState title="Chưa có lịch sử nghe theo ngày" note=""/>}
      <ListSectionScope sectionKey="rankings.top100" songVariant="4"><div ref={containerRef} className={`card web-song-grid${vm.songIsStreak ? " song-streak-list" : ""}`} style={{ marginTop: 10 }}>
        {vm.top100Rows.slice(0,limit).map((r: Any, k: number) => (
          vm.songIsStreak ? <SongListRow key={r.tid} r={r} showListRank showPlayNext overrideRight right={
            <div className="rising-song-metrics song-streak-metrics num"><div className="song-metrics"><strong>{r.streakDays}d</strong></div><small>{r.streakRange}</small></div>
          }/> : <RisingRow key={k} r={r} showListRank />
        ))}
      </div></ListSectionScope>
      {!!lastfmRows(vm.top100Rows.slice(0,limit)).length&&<LastfmScrobbleRefreshButton notify={c.ptoast} tracks={lastfmQueries(vm.top100Rows.slice(0,limit))}/>}
      </>}
    </>
  );
}

export function ArtistsAllScreen({ vm, c }: P) {
  const limit=MAC_DESKTOP ? 24 : DESKTOP_WEB ? WEB_ARTIST_ALL_TIME_LIMIT : mobileTopLimit(c?.p?.periodListSize);
  const orderKey=vm.artistRows.slice(0,limit).map((row:Any)=>row.an||row.name||row.artist).join('\u001f');
  const {containerRef,capture}=useSortReorderAnimation(orderKey);
  return (
    <>
      <SampleChip show={vm.sampleChip} text={vm.chipText} />
      <RankingControls capture={capture}>
        <div className="ranking-tabs top-song-tabs"><SegTabs items={vm.sortChips} /></div>
        {!vm.artistIsHistory && !vm.artistIsStreak && <ReorderMonthTabs items={vm.artistRankMonthChips || []} capture={capture}/>}
      </RankingControls>
      {vm.artistIsHistory ? <RankHistoryPanel vm={vm} /> : <>
      {vm.artistFilterNote && <div className="note">{vm.artistFilterNote}</div>}
      {!vm.artistIsStreak && <RankFocus c={c} rows={vm.artistRows} kind="artist" />}
      {!vm.artistRows.length && <EmptyState title="Chưa có nghệ sĩ phù hợp" note=""/>}
      <div ref={containerRef} className="artist-grid" style={{ marginTop: 12 }}>
        {vm.artistRows.slice(0,limit).map((r: Any, k: number) => (
          <ArtistListRow key={k} r={r} timeFirst />
        ))}
      </div>
      {vm.sortPts && <div className="note" style={{ paddingTop: 6 }}>Chỉ 30 nghệ sĩ trong nhóm chấm điểm có điểm. Nghệ sĩ khác hiện “–” và không có trong danh sách này.</div>}
      </>}
    </>
  );
}

// Dùng cùng cover và metadata với các danh sách bài hát khác.
export const RisingRow = ({ r, showListRank = false }: { r: Any; showListRank?: boolean }) => r.gone ? <SongListRow r={r} twoLine forceTwoLineArtist showListRank={showListRank}/> : (
  <SongListRow r={r} twoLine forceTwoLineArtist showListRank={showListRank} showPlayNext right={
    <div className={`rising-song-metrics tone-${r.titleTone || 'gray'}`}>
      <SongListeningMetrics count={r.metricPlays} hours={r.metricHours} plays={r.metric || r.v} listening={r.listening} duration={r.duration_s} metadata={r.metadata} rankWeight={r.rankWeight ?? r.rank_weight} timeFirst={r.timeFirst} inline/>
      {r.rankHistoryLabel && <div className="rising-song-history-note song-spark-label" aria-description={r.rankHistoryNote}>{r.rankHistoryLabel}</div>}
      {r.hideRankProgress ? <div className="song-rank-progress num is-empty" aria-hidden="true">&nbsp;</div> : r.monthRankCurrent != null ? <div className="song-rank-progress num" aria-label={`Hạng ${r.monthRankPreviousPeriod}: #${r.monthRankPrevious ?? '–'}; hạng ${r.monthRankCurrentPeriod}: #${r.monthRankCurrent}${r.monthRankPrevious ? `; thay đổi ${r.monthRankPrevious-r.monthRankCurrent} bậc` : ''}`}>
        {r.monthRankPrevious != null && <><strong className="t3">{r.monthRankPrevious}</strong><span className={r.monthRankPrevious-r.monthRankCurrent >= 0 ? "rank-up" : "rank-down"} aria-hidden="true">▶</span></>}<strong className={r.monthRankPrevious == null ? "t3" : r.monthRankPrevious-r.monthRankCurrent >= 0 ? "rank-up" : "rank-down"}>{r.monthRankCurrent}</strong>
      </div> : r.risingRank != null ? <div className="song-rank-progress num" aria-label={`Hạng cuối ${r.risingPreviousPeriod}: #${r.risingPreviousRank ?? '–'}; hạng trong tháng này: #${r.risingRank}${r.risingPreviousRank ? `; tăng ${r.risingPreviousRank-r.risingRank} bậc` : ''}`}>
        {r.risingPreviousRank != null && <><strong className="t3">{r.risingPreviousRank}</strong><span className={r.risingPreviousRank-r.risingRank >= 0 ? "rank-up" : "rank-down"} aria-hidden="true">▶</span></>}<strong className={r.risingPreviousRank == null ? "t3" : r.risingPreviousRank-r.risingRank >= 0 ? "rank-up" : "rank-down"}>{r.risingRank}</strong>
      </div> : <SongRankProgress best={r.allTimeBestRank} previous={r.allTimePreviousRank} current={r.allTimeRank} previousPeriod={r.allTimePreviousPeriod}/>} 
    </div>
  } />
);

export function RisingSongGroups({ vm, rows }: { vm: Any; rows: Any[] }) {
  const groups = vm.risingGroups || (rows.length ? [{ month: "T09/26", rows }] : []);
  return <div className="rising-song-groups" style={{ margin: "0 var(--screen-gutter)", display: "flex", flexDirection: "column", gap: 12 }}>
    {groups.map((g: Any) => <div className="rising-song-month" key={g.month} style={{ borderRadius: 16, overflow: "hidden" }}>
      <RisingMonthHeader group={g}/>
      {g.rows.map((r: Any, k: number) => <RisingRow key={r.tid || k} r={r}/>)}
    </div>)}
    {!groups.length && <EmptyState title="Chưa có bài phù hợp" note="Chỉ hiện bài tăng hạng và có lượt nghe trong tháng tương ứng."/>}
  </div>;
}

export const RisingArtistRow = ({ r }: { r: Any }) => {
  const [previous,current]=String(r.ranks || '').split(' → ').map((rank:string)=>rank.replace(/#/g,''));
  const [plays,listening]=String(r.sub || '').split(' · ');
  return <ShortcutTarget entity={artistShortcut(r)}><div className="row rising-artist-row" onClick={r.onTap} style={{ display: "grid", gridTemplateColumns: "64px minmax(0,1fr) auto", columnGap: 10, padding: "10px 14px", alignItems: "center" }}>
    <span className="ranked-thumb rising-artist-avatar"><Thumb ini={r.ini} img={r.img} round size={64} style={{ fontSize: "var(--type-caption, 10px)" }} /><ArtworkRank rank={r.allTimeRank ?? (Number(current) || undefined)} change={r.allTimeChange} comparison={r.allTimeComparison}/></span>
    <div className="rising-artist-copy">
      <div className="rising-artist-title-line">
        <div className={`title15 ell tone-${r.titleTone || 'gray'}`}>{r.name}</div>
        <Flags hot={r.hot} cold={r.cold} />
      </div>
      <div className="artist-row-details rising-artist-date"><ArtistStatsLine r={r} /></div>
      <div className="song-metrics num song-metrics-inline rising-artist-metric"><strong>{plays}</strong>{listening && <span>{listening}</span>}</div>
    </div>
    <div style={{ textAlign: "right" }}>
      <div className="num" style={{ fontSize: 14, fontWeight: 700, color: "var(--up)", whiteSpace: "nowrap" }}><span style={{ color: "var(--text3)" }}>{previous}</span><span aria-hidden="true" style={{ fontSize: 9, margin: '0 3px', verticalAlign: 'middle' }}>▶</span>{current}</div>
      <div className="t3" style={{ fontSize: "var(--type-caption, 10px)" }}>All time{r.rise > 0 && <span className="num" style={{ color: "var(--up)", marginLeft: 5 }}>▲{r.rise}</span>}</div>
    </div>
  </div></ShortcutTarget>;
};

function RisingMonthHeader({group}:{group:Any}) {
  return <div className="rising-month-head" style={{ minHeight: 38, padding: "4px 8px 2px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: "var(--type-caption, 11px)", fontWeight: 600, letterSpacing: 0.5, color: "var(--text2)" }}>
    <span>{group.month}</span>
    {group.onViewAll && <button type="button" onClick={group.onViewAll} style={{ border: 0, background: "transparent", color: "var(--accent)", font: "inherit", letterSpacing: 0, padding: "7px 6px", cursor: "pointer" }}>Xem tất cả</button>}
  </div>;
}

export function RisingArtistGroups({groups,emptyNote,maxRows}:{groups:Any[];emptyNote:string;maxRows?:number}) {
  return <div className="rising-artist-groups" style={{ margin: "0 var(--screen-gutter)", display: "flex", flexDirection: "column", gap: 12 }}>
    {groups.map((g:Any)=><div className="rising-artist-month" key={g.month} style={{ borderRadius: 16, overflow: "hidden" }}>
      <RisingMonthHeader group={g}/>
      {g.rows.slice(0,maxRows ?? g.rows.length).map((r:Any,j:number)=><RisingArtistRow key={r.an || j} r={r}/>)}
    </div>)}
    {!groups.length && <EmptyState title="Chưa có nghệ sĩ phù hợp" note={emptyNote}/>}
  </div>;
}

export function RisingScreen({ vm }: P) {
  return (
    <>
      <SampleChip show={vm.sampleChip} text={vm.chipText} />
      <div className="t2 pretty" style={{ padding: "16px 20px 10px", fontSize: 13 }}>{vm.risingHead}</div>
      <RisingSongGroups vm={vm} rows={vm.risingAll}/>
    </>
  );
}

export function TrendFocusCards({vm,c}:{vm:VM;c:Ctx}) {
  const artistCount=(vm.risingArtists || []).reduce((sum:number,group:Any)=>sum+(group.rows?.length || 0),0);
  const items=[
    {key:'Star' as const,count:vm.starUpCount || 0,label:'bài nên tăng sao'},
    {key:'Song' as const,count:vm.risingCount || 0,label:'bài đang lên'},
    {key:'Artist' as const,count:artistCount,label:'nghệ sĩ'},
    {key:'Rank' as const,count:vm.rankAnalytics?.rankedSongs || 0,label:'bài có hạng'},
  ];
  return <div className="trend-focus-cards has-star-up" role="group" aria-label="Nội dung diễn biến">
    {items.map(item=><button type="button" key={item.key} className={'trend-focus-card'+(c.p.trendFocus===item.key?' on':'')} aria-pressed={c.p.trendFocus===item.key} onClick={()=>c.set(()=>({trendFocus:item.key}))}>
      <strong>{item.key==='Star'?'Rise':item.key}</strong><span>{`${vn(item.count)} ${item.label}`}</span>
    </button>)}
  </div>;
}

export function StarUpPanel({vm}:{vm:VM}) {
  const rows=vm.starUpRows || [];
  return <div className="rank-drop-list star-up-panel">
    <div className="rank-drop-list-head"><strong>Bài có thể tăng sao</strong><span>{vn(vm.starUpCount || rows.length)} bài · sao Apple Music → mức đề xuất</span></div>
    {rows.length ? <div className="card song-list">{rows.map((r:Any)=><SongListRow key={r.tid} r={r} twoLine forceTwoLineArtist showPlayNext right={<div className="song-metrics num star-up-metric"><strong className="star-up-rating" aria-label={`${r.currentStars} lên ${r.targetStars} sao`}><span className={`tone-${ratingTone(r.currentStars*20)}`}>★ {r.currentStars}</span> &gt; <span className={`tone-${ratingTone(r.targetStars*20)}`}>{r.targetStars}</span></strong><span>{r.metric} {r.listening}</span></div>}/>)}</div>
      : <EmptyState title="Chưa có bài cần tăng sao" note="Các bài đã đạt mức đề xuất sẽ tự biến mất khỏi danh sách."/>}
    <div className="note pretty star-up-note">Mức bên trái là sao thật hiện có trong Apple Music; mức bên phải là đề xuất từ lượt nghe. Chạm vào bài để mở Apple Music và tự tăng sao.</div>
  </div>;
}

function BonusPanel({c,vm}:{c:Ctx;vm:VM}) {
  const libraryRows=vm.nowPlayingLibrary || [];
  const library=useMemo(()=>new Map(libraryRows.map((track:Any)=>[String(track.id || track.tid || track.libraryTrackId),track])),[libraryRows]);
  const resolveTrackArtwork=useCallback((trackId:string)=>{
    const track:Any=library.get(trackId);
    if(!track)return undefined;
    return {
      img: track.image || track.img,
      rank: Number(track.allTimeRank || track.rank || 0) || undefined,
      change: Number.isInteger(track.allTimeChange) ? track.allTimeChange : undefined,
      comparison: track.allTimeComparison,
    };
  },[library]);
  return <Suspense fallback={<div className="note pretty" role="status">Đang tải phân tích thưởng &amp; phạt…</div>}><LazyBonusDashboardView c={c} inline initialTrackId={c.p.bonusTrackId} initialTrackTitle={c.p.bonusTrackTitle} resolveTrackArtwork={resolveTrackArtwork}/></Suspense>;
}

export function RankAnalyticsPanel({vm,c}:{vm:VM;c:Ctx}) {
  const [showDrops,setShowDrops]=useState(false);
  const [showClimbs,setShowClimbs]=useState(false);
  const [lookupNewestFirst,setLookupNewestFirst]=useState(true);
  const data=vm.rankAnalytics;
  if(!data?.rankedSongs)return <EmptyState title="Chưa có dữ liệu xếp hạng" note=""/>;
  const rankClimbs=data.rankClimbs.filter(climb=>climb.gain>=80);
  const rankDrops=data.rankDrops.filter(drop=>drop.drop>29);
  const rawQuery=String(c.p.trendRankQuery || '').replace(/\D/g,'').slice(0,5);
  const query=Number(rawQuery) || 0;
  const periodOrder=(period:string)=>{
    if(period==='Hiện tại')return Number.MAX_SAFE_INTEGER;
    const match=/^T(\d{2})\/(\d{2})$/.exec(period);
    return match ? (2000+Number(match[2]))*12+Number(match[1]) : 0;
  };
  const matches=query ? [...(data.holdersByRank[String(query)] || [])].sort((a,b)=>{
    const aCurrent=a.periods.includes('Hiện tại'), bCurrent=b.periods.includes('Hiện tại');
    if(aCurrent!==bCurrent)return lookupNewestFirst ? (aCurrent ? -1 : 1) : (aCurrent ? 1 : -1);
    const aLatest=Math.max(...a.periods.map(periodOrder),0), bLatest=Math.max(...b.periods.map(periodOrder),0);
    return (lookupNewestFirst ? bLatest-aLatest : aLatest-bLatest) || a.currentRank-b.currentRank || a.title.localeCompare(b.title,'vi');
  }) : [];
  const suggestions=[1,25,50,100,data.worstCurrent?.rank || 0]
    .filter((rank,index,all)=>rank>0 && rank<=data.maxRecordedRank && all.indexOf(rank)===index);
  const openSong=(trackId:string)=>trackId&&c.go('song',trackId);
  const asOf=c.p.trendAsOf || new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date());
  const libraryByTrackId=new Map((vm.nowPlayingLibrary || []).map((row:any)=>[String(row.tid || row.id || row.libraryTrackId),row]));
  const tonesFor=(trackId:string)=>{
    const row=libraryByTrackId.get(String(trackId));
    return row ? {titleTone:row.titleTone,artistTone:row.artistTone} : {titleTone:'gray',artistTone:'gray'};
  };
  const standardSongRow=(trackId:string,title:string,artist:string)=>{
    const track:any=libraryByTrackId.get(String(trackId)) || {};
    const duration=Number(track.duration_s || track.durationSeconds) || 0;
    const metadata=track.id || track.tid || track.libraryTrackId ? trackMetadata({...track,duration_s:duration},asOf) : [];
    return {
      ...track,
      tid:trackId,
      title:title || track.title,
      artist:artist || track.artist,
      ini:(title || track.title || '').slice(0,2),
      img:vm.artwork?.tracks?.[trackId] || track.image || track.img || '',
      applePid:track.persistentId || track.apple_pid || track.applePid,
      album:track.album,
      albumDisplay:undefined,
      index:undefined,pos:undefined,trackNumber:undefined,track:undefined,track_number:undefined,
      duration_s:duration,
      metadata,
      ...tonesFor(trackId),
    };
  };
  const holderRows=matches.map(holder=>({
    ...standardSongRow(holder.trackId,holder.title,holder.artist),
    metadata:holder.periods.length ? [{text:holder.periods.length > 1 ? `${holder.periods[0]} → ${holder.periods[holder.periods.length - 1]}` : holder.periods[0],title:'Các kỳ giữ hạng',detail:holder.periods.join(' → '),tone:'gray' as const}] : [],
    allTimeRank:holder.currentRank,
    allTimeChange:holder.bestRank && holder.bestRank !== holder.currentRank ? holder.bestRank - holder.currentRank : undefined,
    allTimeComparison:holder.bestPeriod,
    rankLookup:true,
    onTap:()=>openSong(holder.trackId),
  }));
  const dropRows=rankDrops.map(drop=>({
    ...standardSongRow(drop.trackId,drop.title,drop.artist),
    allTimeRank:drop.currentRank,
    allTimeChange:-drop.drop,
    allTimeComparison:drop.bestPeriod,
    metric:`▼${vn(drop.drop)}`,
    lastPlayed:drop.lastPlayedAt,
    onTap:()=>openSong(drop.trackId),
  }));
  const climbRows=rankClimbs.map(climb=>({
    ...standardSongRow(climb.trackId,climb.title,climb.artist),
    allTimeRank:climb.currentRank,
    allTimeChange:climb.gain,
    allTimeComparison:climb.bestPeriod,
    metric:`▲${vn(climb.gain)}`,
    lastPlayed:climb.lastPlayedAt,
    onTap:()=>openSong(climb.trackId),
  }));
  const showWorst=data.worstCurrent && data.worstCurrent.rank !== data.rankedSongs;
  return <div className="rank-analytics">
    <div className="rank-summary-grid">
      {showWorst ? <button type="button" className="rank-summary-card is-action" onClick={()=>openSong(data.worstCurrent!.trackId)}>
        <span className="rank-summary-head"><span>Bài đứng cuối bảng</span><span className="rank-summary-cue" aria-hidden="true">↗</span></span><strong className="num">#{data.worstCurrent!.rank}</strong><small className="ell"><span className={`tone-${tonesFor(data.worstCurrent!.trackId).titleTone}`}>{data.worstCurrent!.title}</span> · <span className={`tone-${tonesFor(data.worstCurrent!.trackId).artistTone}`}>{data.worstCurrent!.artist}</span></small>
      </button> : null}
      <div className="rank-summary-card"><span>Số bài có hạng</span><strong className="num">{vn(data.rankedSongs)}</strong><small className="ell">{vn(data.recordedPeriods)} kỳ lịch sử đang lưu</small></div>
      {data.mostVisited ? <div className="rank-summary-card"><span>Nhiều bài từng đi qua</span><strong className="num">#{data.mostVisited.rank}</strong><small className="ell">{vn(data.mostVisited.count)} bài từng giữ hạng này</small></div> : null}
      {!!rankClimbs.length && <button type="button" className={'rank-summary-card is-action is-toggle'+(showClimbs?' on':'')} aria-expanded={showClimbs} onClick={()=>{setShowClimbs(value=>!value);setShowDrops(false);}}>
        <span className="rank-summary-head"><span>Tăng xa nhất</span><span className="rank-summary-cue" aria-hidden="true">▾</span></span><strong className="num is-up"><span className="rank-summary-arrow">▲</span>{vn(rankClimbs[0].gain)}</strong><small className="ell"><span className={`tone-${tonesFor(rankClimbs[0].trackId).titleTone}`}>{rankClimbs[0].title}</span> · #{rankClimbs[0].from} → #{rankClimbs[0].to}</small>
      </button>}
      {!!rankDrops.length && <button type="button" className={'rank-summary-card is-action is-toggle'+(showDrops?' on':'')} aria-expanded={showDrops} onClick={()=>{setShowDrops(value=>!value);setShowClimbs(false);}}>
        <span className="rank-summary-head"><span>Tụt hạng nhiều nhất</span><span className="rank-summary-cue" aria-hidden="true">▾</span></span><strong className="num is-down"><span className="rank-summary-arrow">▼</span>{vn(rankDrops[0].drop)}</strong><small className="ell"><span className={`tone-${tonesFor(rankDrops[0].trackId).titleTone}`}>{rankDrops[0].title}</span> · #{rankDrops[0].bestRank} → #{rankDrops[0].currentRank}</small>
      </button>}
    </div>
    {showClimbs && rankClimbs.length>0 && <div className="rank-drop-list rank-rise-list">
      <div className="rank-drop-list-head"><strong>Bài tăng hạng nhiều nhất</strong><span>{vn(rankClimbs.length)} bài · nhiều đến ít</span></div>
      <div className="card song-list">{climbRows.map(row=><SongListRow key={row.tid} r={row} twoLine forceTwoLineArtist showPlayNext right={<div className="song-metrics num rank-rise-metric"><strong>▲{vn(row.allTimeChange!)}</strong><span style={row.lastPlayed!=null ? {color:lastPlayedColor(row.lastPlayed)} : undefined}>{row.lastPlayed!=null ? <LastPlayedText text={`▷${elapsedAgeLabel(row.lastPlayed)}`}/> : '—'}</span></div>}/>)}</div>
    </div>}
    {showDrops && rankDrops.length>0 && <div className="rank-drop-list">
      <div className="rank-drop-list-head"><strong>Bài bị giảm hạng</strong><span>{vn(rankDrops.length)} bài · nhiều đến ít</span></div>
      <div className="card song-list">{dropRows.map(row=><SongListRow key={row.tid} r={row} twoLine forceTwoLineArtist showPlayNext right={<div className="song-metrics num rank-drop-metric"><strong>▼{vn(-row.allTimeChange!)}</strong><span style={row.lastPlayed!=null ? {color:lastPlayedColor(row.lastPlayed)} : undefined}>{row.lastPlayed!=null ? <LastPlayedText text={`▷${elapsedAgeLabel(row.lastPlayed)}`}/> : '—'}</span></div>}/>)}</div>
    </div>}
    <ThroneAndRacesPanel vm={vm} c={c}/>
    <div className="rank-lookup">
      <div className="rank-lookup-head"><label htmlFor="trend-rank-query">Tra cứu thứ hạng</label><span>Hiện tại + lịch sử</span></div>
      <div className="rank-lookup-input"><span aria-hidden="true">#</span><input id="trend-rank-query" inputMode="numeric" pattern="[0-9]*" value={rawQuery} placeholder={`1–${data.maxRecordedRank}`} aria-label="Nhập thứ hạng cần tra cứu" onChange={event=>c.set(()=>({trendRankQuery:event.currentTarget.value.replace(/\D/g,'').slice(0,5)}))}/></div>
      <div className="rank-suggestions" aria-label="Mốc hạng gợi ý">
        {suggestions.map(rank=><button type="button" key={rank} className={query===rank?'on':''} onClick={()=>c.set(()=>({trendRankQuery:String(rank)}))}>#{rank}</button>)}
        <button type="button" className="rank-sort-toggle" aria-label={lookupNewestFirst?'Đổi sang sắp xếp từ cũ đến mới':'Đổi sang sắp xếp từ mới đến cũ'} aria-description={lookupNewestFirst?'Cũ → mới':'Mới → cũ'} onClick={()=>setLookupNewestFirst(value=>!value)}>{lookupNewestFirst?'Mới → cũ':'Cũ → mới'}</button>
      </div>
      <div className="rank-lookup-result" aria-live="polite">
        {query ? <><strong>{vn(matches.length)} bài từng ở hạng #{query}</strong>{matches.length ? <div className="card song-list">{holderRows.slice(0,25).map(row=><SongListRow key={row.tid} r={row} twoLine forceTwoLineArtist hideRight/>)}</div> : <div className="t3 pretty">Chưa có bài nào giữ hạng này trong dữ liệu đã lưu.</div>}</> : <div className="t3 pretty">Nhập một hạng để xem số bài và các bài từng giữ vị trí đó.</div>}
      </div>
    </div>
  </div>;
}

export function TrendScreen({ vm, c }: P) {
  const standaloneMode = c.screen === "trendMonth" ? "Tháng" : c.screen === "trendYear" ? "Năm" : c.p.trendMode;
  if (standaloneMode !== "rising") {
    return (
      <>
        {standaloneMode === "Tháng" && <div className="ranking-month-tabs"><SegTabs items={vm.trendMonthChips || []} scrollActive /></div>}
        <OverviewScreen vm={vm} c={c} hideScopeTabs />
      </>
    );
  }
  return (
    <>
      <SampleChip show={vm.sampleChip} text={vm.chipText} />
      <TrendFocusCards vm={vm} c={c}/>
      {c.p.trendFocus==='Artist'&&<RisingArtistGroups groups={vm.risingArtists} maxRows={MAC_DESKTOP?9:undefined} emptyNote="Chỉ hiện nghệ sĩ tăng hạng trong tháng tương ứng."/>}
      {c.p.trendFocus==='Song'&&<RisingSongGroups vm={vm} rows={vm.rising}/>}
      {c.p.trendFocus==='Lifecycle'&&<SongLifecyclePanel vm={vm} c={c}/>}
      {c.p.trendFocus==='Rank'&&<RankAnalyticsPanel vm={vm} c={c}/>}
      {c.p.trendFocus==='Star'&&<StarUpPanel vm={vm}/>}
      {c.p.trendFocus==='Bonus'&&<BonusPanel c={c} vm={vm}/>}

      {SHOW_TREND_SONG_HISTORY && <>
        <Sec>Top 10 bài · 12 tháng</Sec>
        <div className="card chart-surface" style={{ padding: "14px 12px 10px", overflow: "visible" }}>{vm.bumpEl}</div>
      </>}
    </>
  );
}

export function OverviewScreen({ vm, c, hideScopeTabs = false }: P & { hideScopeTabs?: boolean }) {
  const interfacePreferences = useSyncExternalStore(subscribeInterfacePreferences, readInterfacePreferences, readInterfacePreferences);
  const overviewSections = interfacePreferences.version === 3 ? interfacePreferences.overview : DEFAULT_OVERVIEW_SECTIONS;
  const section = (id: OverviewSectionId) => overviewSections.find(item => item.id === id) || DEFAULT_OVERVIEW_SECTIONS.find(item => item.id === id)!;
  const sectionStyle = (id: OverviewSectionId): CSSProperties => ({ order: overviewSections.findIndex(item => item.id === id), display: section(id).visible ? undefined : 'none' });
  const sectionRows = <T extends Record<string,any>>(rows:T[], sectionKey:string, limitKey:keyof InterfacePreferences['limits']) => interfacePreferences.version === 3 ? sortSectionRows(rows, interfacePreferences.sectionOverrides[sectionKey] || {count:interfacePreferences.limits[limitKey]}) : rows;
  const artistRows = sectionRows(vm.hourArtists, 'overview.artists', 'overviewArtists');
  const albumRows = sectionRows(vm.albums, 'overview.albums', 'overviewAlbums');
  const songRows = sectionRows(vm.top15, 'overview.songs', 'overviewSongs');
  const genreRows = sectionRows(vm.genres, 'overview.genres', 'overviewGenres');
  return (
    <div className="overview-layout">
      <SampleChip show={vm.sampleChip} text={vm.chipText} />
      {!hideScopeTabs && c.screen !== "overview" && <ScopeTabs items={vm.scopeChips} />}
      <div className="overview-custom-sections">
      <section className="overview-custom-section" data-overview-section="summary" style={sectionStyle('summary')}>
      {!vm.monthSummary && <div className="overview-stats-grid" style={{ margin: "10px var(--screen-gutter) 0", display: "grid", gridTemplateColumns: "repeat(6,minmax(0,1fr))", gap: 8 }}>
        {vm.stats.map((s: Any, k: number) => (
          <div key={k} style={{ gridColumn: `span ${s.span}`, minWidth: 0 }}>
            <div style={{ background: "var(--surface)", borderRadius: 14, padding: 12 }}>
              <div className="num" style={{ fontSize: 20, fontWeight: 700, lineHeight: 1 }}>{s.v}</div>
              <div style={{ fontSize: "var(--type-caption, 12px)", color: "var(--text2)", marginTop: 4 }}>{s.l}</div>
            </div>
          </div>
        ))}
      </div>}
      {vm.monthSummary?.storyKind && vm.monthSummary?.storyKey && (
        <div style={{ margin: '10px var(--screen-gutter) 0' }}>
          <MusicStoryView
            vm={vm}
            c={c}
            embeddedKind={vm.monthSummary.storyKind}
            embeddedKey={vm.monthSummary.storyKey}
          />
        </div>
      )}
      {vm.monthSummary && <MonthSummaryCard summary={vm.monthSummary}/>}
      </section>

      <section className="overview-custom-section" data-overview-section="charts" style={sectionStyle('charts')}>
      {!vm.isMonth && <div className="overview-time-charts">
        <section>
          <Sec>Lượt nghe theo tháng</Sec>
          <ChartCard readout={vm.rd.month}>
            {vm.ch.month}
          </ChartCard>
        </section>
        <section>
          <SecSide title="Giờ nghe theo tháng" side="tất cả nghệ sĩ" />
          <ChartCard readout={<MonthlySummaryReadout value={vm.rd.hours} c={c} months={vm.periodOptions?.hours} onMonthSelect={index => c.set(q => ({ sel: { ...q.sel, hours: index } }))}/>}>{vm.ch.hours}</ChartCard>
        </section>
      </div>}

      {vm.isMonth && (
        <>
          <Sec>{vm.dayTitle}</Sec>
          {vm.monthEmpty ? (
            <div className="card">
              <EmptyState iconOnly title="Chưa có lượt nghe" note="" />
            </div>
          ) : (
            <div className="overview-month-charts">
              <div className="overview-month-main-charts">
                <ChartCard readout={<><strong className="overview-card-title">Theo ngày</strong><span className="overview-card-sub">{vm.rd.day}</span></>}>{vm.ch.day}</ChartCard>
                {!!vm.monthWeeks?.length && <ChartCard readout={<strong className="overview-card-title">Theo tuần</strong>} style={{ marginTop: 14 }}><MonthWeeksChart key={vm.dayTitle} weeks={vm.monthWeeks} /></ChartCard>}
              </div>
              <div className="overview-chart-pair">
                {[["Theo thứ", vm.rd.wd, vm.ch.wd], ["Theo giờ", vm.rd.hr, vm.ch.hr]].map(([t, rdv, chv]: Any) => (
                  <div key={t} className="overview-chart-small">
                    <div style={{ fontSize: 13, fontWeight: 600, margin: "0 2px 2px" }}>{t}</div>
                    <div className="overview-chart-readout num t2" aria-live="polite">{rdv}</div>
                    <div className="overview-chart-plot">{chv}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      </section>

      <section className="overview-custom-section" data-overview-section="artists" style={sectionStyle('artists')}>
      <ListSectionScope sectionKey="overview.artists">
      <SecLink title={interfacePreferences.version === 3 ? section('artists').label : vm.topArtistsTitle} link="Xem tất cả" onTap={vm.viewArtists} />
      <div className="artist-grid">
        {!artistRows.length && <EmptyState iconOnly title="Chưa có kết quả" note="" />}
        {artistRows.map((r: Any, k: number) => <ArtistListRow key={k} r={r} timeFirst showListRank={false} />)}
      </div>

      {vm.isAll && SHOW_OVERVIEW_ARTIST_POINTS && (
        <>
          <SecSide title="Nghệ sĩ theo điểm" side="chạm để xem 8 thành phần" anchor="points" />
          <div className="card">
            {vm.scoreRows.map((r: Any, k: number) => (
              <div key={k} style={{ borderTop: k ? "0.5px solid var(--line)" : 0 }}>
                <div onClick={r.onTap} style={{ display: "grid", gridTemplateColumns: "18px minmax(0,1fr) 44px", gap: 10, alignItems: "center", padding: "10px 14px", cursor: "pointer" }}>
                  <div className="rank-sm">{r.rank}</div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0 }}>
                      <div className="ell" style={{ fontSize: 14, fontWeight: 600 }}>{r.name}</div>
                      <Flags hot={r.hot} cold={r.cold} />
                    </div>
                    {r.bar}
                  </div>
                  <div className="num" style={{ fontSize: 14, fontWeight: 700, textAlign: "right" }}>{r.score}</div>
                </div>
                {r.open && <div style={{ padding: "0 14px 12px 42px" }}><PartRows parts={r.parts} /></div>}
              </div>
            ))}
          </div>
          <div className="note pretty">Điểm là tổng 8 phần, không có trần, tính theo All time cho 30 nghệ sĩ trong nhóm chấm điểm.</div>
        </>
      )}
      </ListSectionScope>
      </section>

      <section className="overview-custom-section" data-overview-section="albums" style={sectionStyle('albums')}>
      <ListSectionScope sectionKey="overview.albums">
      <SecLink title={interfacePreferences.version === 3 ? section('albums').label : vm.topAlbumsTitle} link="Xem tất cả" onTap={vm.viewAlbums} />
      {albumRows.length ? <AlbumGrid albums={albumRows}/> : <EmptyState iconOnly title="Chưa có kết quả" note=""/>}
      </ListSectionScope>
      </section>

      <section className="overview-custom-section" data-overview-section="songs" style={sectionStyle('songs')}>
      <ListSectionScope sectionKey="overview.songs">
      <SecLink title={interfacePreferences.version === 3 ? section('songs').label : vm.topSongsTitle} link="Xem tất cả" onTap={vm.viewSongs} />
      <div className="card song-list">
        {!songRows.length && <EmptyState iconOnly title="Chưa có kết quả" note="" />}
        {songRows.map((r: Any, k: number) => <SongListRow key={k} r={{...r,listIndex:k+1}} twoLine />)}
      </div>
      {!!lastfmRows(songRows).length&&<LastfmScrobbleRefreshButton notify={c.ptoast} tracks={lastfmQueries(songRows)}/>}
      </ListSectionScope>
      </section>

      <section className="overview-custom-section" data-overview-section="playlists" style={sectionStyle('playlists')}>
      <ListSectionScope sectionKey="overview.playlists">
      <TopPlaylistsOverview vm={vm} c={c} title={interfacePreferences.version === 3 ? section('playlists').label : undefined} limit={!MAC_DESKTOP ? 6 : interfacePreferences.version === 3 ? interfacePreferences.sectionOverrides['overview.playlists']?.count ?? interfacePreferences.limits.overviewPlaylists : 0} />
      </ListSectionScope>
      </section>

      <section className="overview-custom-section" data-overview-section="genres" style={sectionStyle('genres')}>
      <Sec>{interfacePreferences.version === 3 ? section('genres').label : vm.topGenresTitle}</Sec>
      <div className="card" style={{ padding: "6px 14px 10px" }}>
        {!genreRows.length && <EmptyState iconOnly title="Chưa có kết quả" note=""/>}
        {genreRows.map((r: Any, k: number) => (
          <div key={k} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 10, alignItems: "center", padding: "6px 0" }}>
            <div style={{ minWidth: 0 }}>
              <div className="ell" style={{ fontSize: 13, fontWeight: 600 }}>{r.name?.toLocaleUpperCase("vi")}</div>
              {r.detail && <div className="sub13">{r.detail}</div>}
              {r.bar}
            </div>
            <div className="num t2" style={{ fontSize: "var(--type-caption, 12px)", textAlign: "right" }}>{compactPlays(r.v)}</div>
          </div>
        ))}
      </div>
      </section>

      {vm.isAll && SHOW_MOBILE_RELEASE_YEAR_CHART && <>
      <div className="sec pretty">Bài thêm vào thư viện theo năm phát hành</div>
      <ChartCard readout={vm.rd.area} style={{ padding: 12 }}>
        {vm.ch.area}
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: "5px 10px", marginTop: 10 }}>
          {vm.areaLegend.map((g: Any, k: number) => (
            <div key={k} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: "var(--type-caption, 11px)", color: "var(--text2)", minWidth: 0 }}>
              <div style={{ width: 8, height: 8, borderRadius: 2, background: g.color, flex: "none" }} />
              <div className="ell">{g.name}</div>
            </div>
          ))}
        </div>
      </ChartCard>
      </>}
      </div>
      {vm.isAll && (
        <section>
          <Sec>Bản đồ âm nhạc</Sec>
          <div style={{ margin: '0 var(--screen-gutter)' }}>
            <MusicWorldMapView vm={vm} c={c} />
          </div>
        </section>
      )}
    </div>
  );
}

function usePlaylistRankRows(vm:VM, enabled:boolean, limit:number, saveHistory=false) {
  // The scoped display snapshot is bounded and already persisted locally.
  // Seed React from it synchronously so Loved playlist / Best album do not
  // show a loading placeholder until the post-mount effect runs.
  const [snapshot,setSnapshot]=useState<PlaylistSnapshot|null>(()=>enabled?peekPlaylistSnapshot():null);
  const [failed,setFailed]=useState(false);
  const [refreshing,setRefreshing]=useState(()=>isPlaylistSnapshotRefreshPending());
  const [rankExcludes,setRankExcludes]=useState(()=>readPlaylistRankExcludes());
  const [keywordsVersion,setKeywordsVersion]=useState(0);
  const [historyVersion,setHistoryVersion]=useState(0);
  const rankingFormula=useSyncExternalStore(subscribePlaylistRankingFormula,readPlaylistRankingFormula,readPlaylistRankingFormula);
  useEffect(()=>{
    if(!enabled)return;
    const refresh=()=>setHistoryVersion(version=>version+1);
    window.addEventListener(PLAYLIST_RANK_HISTORY_EVENT,refresh);
    // applyPlaylistRankingSettings emits the precise history/exclude/keyword
    // event when native settings actually changed. Do not force a second full
    // roster derivation after an unchanged local settings read.
    void syncPlaylistRankingSettings();
    const unsubscribeForeground=subscribeAppForeground(()=>{void syncPlaylistRankingSettings();},{deferMs:IOS_APP?400:0});
    return()=>{unsubscribeForeground();window.removeEventListener(PLAYLIST_RANK_HISTORY_EVENT,refresh);};
  },[enabled]);
  useEffect(()=>{
    const sync=(event:Event)=>{if(playlistSettingEventAffects(event,'excludes'))setRankExcludes(readPlaylistRankExcludes());};
    window.addEventListener(PLAYLIST_RANK_EXCLUDES_EVENT,sync);
    window.addEventListener('storage',sync);
    return()=>{window.removeEventListener(PLAYLIST_RANK_EXCLUDES_EVENT,sync);window.removeEventListener('storage',sync);};
  },[]);
  useEffect(()=>{
    const sync=(event:Event)=>{if(!playlistSettingEventAffects(event,'keywords')&&!playlistSettingEventAffects(event,'preferences'))return;invalidatePlaylistSnapshot();setKeywordsVersion(n=>n+1);};
    window.addEventListener(PLAYLIST_KEYWORDS_EVENT,sync);
    window.addEventListener(PLAYLIST_PREFERENCES_EVENT,sync);
    window.addEventListener('storage',sync);
    return()=>{window.removeEventListener(PLAYLIST_KEYWORDS_EVENT,sync);window.removeEventListener(PLAYLIST_PREFERENCES_EVENT,sync);window.removeEventListener('storage',sync);};
  },[]);
  useEffect(()=>{
    if(!enabled)return;
    let active=true;
    setFailed(false);
    loadPlaylistSnapshot()
      .then(data=>{if(active)setSnapshot(data);})
      .catch(()=>{if(active)setFailed(true);});
    return()=>{active=false;};
  },[enabled,keywordsVersion]);
  useEffect(()=>{
    if(!enabled)return;
    let active=true;
    const refresh=(event?:Event)=>{
      if(event instanceof CustomEvent)setRefreshing(!!event.detail);
      else setRefreshing(isPlaylistSnapshotRefreshPending());
      if(isPlaylistSnapshotRefreshPending())return;
      void loadPlaylistSnapshot().then(data=>{if(active)setSnapshot(data);}).catch(()=>{});
    };
    window.addEventListener(PLAYLIST_SNAPSHOT_EVENT,refresh);
    window.addEventListener(PLAYLIST_SNAPSHOT_REFRESH_EVENT,refresh);
    return()=>{active=false;window.removeEventListener(PLAYLIST_SNAPSHOT_EVENT,refresh);window.removeEventListener(PLAYLIST_SNAPSHOT_REFRESH_EVENT,refresh);};
  },[enabled]);
  const nativeQueue=useSyncExternalStore(subscribeNativePlayer,nativePlaylistQueueSnapshot,nativePlaylistQueueSnapshot);
  const baseRankLibrary=vm.nowPlayingLibrary?.length ? vm.nowPlayingLibrary : vm.playlistLibrary;
  const rankLibrary=useMemo(()=>mergePlaylistPlaybackDates(baseRankLibrary,nativeQueue),[baseRankLibrary,nativeQueue]);
  // React receives replacement snapshots. Share their content revisions across
  // the rank, badge-history and metadata reads for this render.
  const snapshotRevision=useMemo(()=>snapshot && playlistSnapshotRevision(snapshot),[snapshot]);
  const libraryRevision=useMemo(()=>rankLibrary && playlistLibraryRevision(rankLibrary),[rankLibrary]);
  const revision=useMemo(()=>snapshotRevision && libraryRevision
    ? {snapshot:snapshotRevision, library:libraryRevision} : undefined,[snapshotRevision,libraryRevision]);
  // History notifications only redraw badges. Persist on actual ranking inputs,
  // never as a render side effect (mounted screens may hold different snapshots).
  useEffect(()=>{
    if(enabled && saveHistory)buildPlaylistRankRows(snapshot,rankLibrary,1000,rankExcludes,true,revision);
  },[enabled,saveHistory,snapshot,rankLibrary,rankExcludes,rankingFormula,revision]);
  const rows=useMemo(()=>enabled
    ? buildPlaylistRankRows(snapshot,rankLibrary,limit,rankExcludes,false,revision)
    : [],[snapshot,enabled,rankLibrary,limit,rankExcludes,saveHistory,historyVersion,rankingFormula,revision]);
  const exclude=(row:PlaylistRankRow|Playlist)=>setRankExcludes(addPlaylistRankExclude(row));
  return {rows,failed,exclude,snapshot,rankLibrary,refreshing,revision};
}

export function PlaylistRankGrid({rows,c,failed,snapshot,artwork,library,refreshing,onExclude,emptyTitle,albumRows=[],vm,coverTitleColors=false,motionCovers=false,autoplayMotionCovers=false,topLeftBadges}:{topLeftBadges?:Record<string,{matched:string;denom:string;playlistPct?:string}>;coverTitleColors?:boolean;autoplayMotionCovers?:boolean;motionCovers?:boolean;albumRows?:RecentlyAddedItem[];vm?:VM;rows:PlaylistRankRow[];c:Ctx;failed:boolean;snapshot:PlaylistSnapshot|null;artwork:Record<string,string>;library:any[]|undefined;refreshing?:boolean;onExclude:(row:PlaylistRankRow|Playlist)=>void;emptyTitle?:string}) {
  const listPreference=useListDisplayPreference('playlist');
  const [menu,setMenu]=useState<{playlist:Playlist;anchor?:{x:number;y:number}}|null>(null);
  const [favoriteIds,setFavoriteIds]=useState<Set<string>|null>(null);
  const excludedIds=useMemo(()=>{
    if(!menu)return [];
    const members=new Set(menu.playlist.items.map(persistentIdKey));
    return dislikedPersistentIds(library).filter(id=>members.has(persistentIdKey(id)));
  },[menu,library]);
  const playlistById=useMemo(()=>new Map((snapshot?.playlists||[]).map(playlist=>[playlist.id,playlist])),[snapshot]);
  const playlistByName=useMemo(()=>{
    const result=new Map<string,Playlist|null>();
    for(const playlist of snapshot?.playlists||[]){
      const key=playlist.name.normalize('NFC').trim().toLocaleLowerCase('vi');
      result.set(key,result.has(key)?null:playlist);
    }
    return result;
  },[snapshot]);
  const resolvePlaylist=(row:PlaylistRankRow)=>playlistById.get(row.id)
    || playlistByName.get(row.name.normalize('NFC').trim().toLocaleLowerCase('vi'))
    || undefined;
  useEffect(()=>{
    if(!snapshot)return;
    let active=true;
    const fallback=new Set(snapshot.playlists.filter(playlist=>playlistIsPebble(playlist,null)).map(playlist=>playlist.id));
    setFavoriteIds(fallback);
    const refresh=()=>void loadPlaylistFavoriteIdsInNativeApp().then(ids=>{if(active&&ids){setFavoriteIds(ids);void migrateLegacyPlaylistFavorites(snapshot,ids).catch(()=>{});}}).catch(()=>{});
    refresh();window.addEventListener('music-stats:pebble-playlists',refresh);
    return()=>{active=false;window.removeEventListener('music-stats:pebble-playlists',refresh);};
  },[snapshot]);
  const setPebbleFavorite=(playlist:Playlist, enabled:boolean)=>{
    setFavoriteIds(current=>{
      const next=new Set(current || snapshot?.playlists.filter(item=>playlistIsPebble(item,null)).map(item=>item.id) || []);
      if(enabled){next.add(playlist.id);next.add(pebblePlaylistNameKey(playlist));}
      else {next.delete(playlist.id);next.delete(pebblePlaylistNameKey(playlist));}
      return next;
    });
  };
  const openMenu=(row:PlaylistRankRow,anchor?:{x:number;y:number})=>{
    const playlist=resolvePlaylist(row);
    if(playlist)setMenu({playlist,anchor});
  };
  return <>
    <div className="playlist-grid overview-playlist-grid list-display-grid" style={listDisplayStyle(listPreference)}>
      {!rows.length && !albumRows.length && <EmptyState iconOnly title={failed?'Chưa tải được playlist':refreshing?'Đang cập nhật playlist…':snapshot?emptyTitle || 'Chưa có playlist phù hợp':'Đang tải playlist…'} note=""/>}
      {[...rows.map(r=>({key:'playlist:'+r.id,time:r.lastPlayedMs||0,name:r.name,node:(()=>{const playlist=resolvePlaylist(r);return <PlaylistRankTile topLeftBadge={topLeftBadges?.[r.id]} coverTitleColors={coverTitleColors} autoplayMotionCover={autoplayMotionCovers} motionCover={motionCovers} key={r.id} row={r} playlist={playlist} playlistId={playlist?.id || r.id} c={c} pebble={!!playlist&&playlistIsPebble(playlist,favoriteIds)} menu={anchor=>openMenu(r,anchor)}/>;})()})),...albumRows.map(row=>({key:'album:'+row.key,time:row.lastPlayed||0,name:row.title,node:<RecentlyAddedTile key={row.key} row={row} c={c} vm={vm} fullCover coverTitleColors={coverTitleColors}/>}))].sort((a,b)=>albumRows.length?b.time-a.time||a.name.localeCompare(b.name,'vi'):0).map(item=>item.node)}
    </div>
    {menu&&<TopPlaylistActionMenu library={library} playlist={menu.playlist} anchor={menu.anchor} artwork={artwork} pebble={playlistIsPebble(menu.playlist,favoriteIds)} excludedIds={excludedIds} c={c} close={()=>setMenu(null)} onPebbleChange={enabled=>setPebbleFavorite(menu.playlist,enabled)} onExclude={()=>{onExclude(menu.playlist);c.ptoast('Đã exclude playlist khỏi ranking.');setMenu(null);}}/>}
  </>;
}

function useTodayLovedPlaylists(vm:VM, limit:number|null=6) {
  const {rows:rankRows,failed,exclude,snapshot,rankLibrary,refreshing,revision}=usePlaylistRankRows(vm,true,1000,true);
  const [favoriteIds,setFavoriteIds]=useState<Set<string>|null>(null);
  useEffect(()=>{
    if(!snapshot)return;
    let active=true;
    const refresh=()=>void loadPlaylistFavoriteIdsInNativeApp().then(ids=>{if(active&&ids){setFavoriteIds(ids);void migrateLegacyPlaylistFavorites(snapshot,ids).catch(()=>{});}}).catch(()=>{});
    refresh();
    window.addEventListener('music-stats:pebble-playlists',refresh);
    return()=>{active=false;window.removeEventListener('music-stats:pebble-playlists',refresh);};
  },[snapshot]);
  const rows=useMemo<PlaylistRankRow[]>(()=>{
    if(!snapshot)return [];
    const loved=lovedPlaylists(snapshot,favoriteIds).sort((a,b)=>a.name.localeCompare(b.name,'vi'));
    const playlistById=new Map(loved.map(playlist=>[playlist.id,playlist]));
    const rankedById=new Map(rankRows.map(row=>[row.id,row]));
    const needsMetadata=loved.some(playlist=>!rankedById.get(playlist.id)?.metadata.length);
    const metaById=new Map((needsMetadata ? buildPlaylistMetaRows(snapshot,rankLibrary,revision) : []).map(row=>[row.id,row]));
    const preferences=readPlaylistPreferences();
    const sortTimes=new Map(loved.map(playlist=>[playlist.id,lovedPlaylistSortTime(playlist,sharedPlaylistLastPlayed(playlist),preferences)]));
    const ordered=loved.map((playlist,index)=>{
      const ranked=rankedById.get(playlist.id);
      const meta=metaById.get(playlist.id);
      if(ranked)return {
        ...ranked,
        lastPlayedMs:sharedPlaylistLastPlayed(playlist),
        ...(meta&&!ranked.metadata.length?{metadata:meta.metadata,explanation:meta.explanation,trackCount:meta.trackCount}:{}),
      };
      return {
        contentContribution:meta?.contentContribution,
        usageContribution:meta?.usageContribution,
        metadata:meta?.metadata || [],
        explanation:meta?.explanation || `${playlist.path} · ${vn(playlist.items.length)} bài`,
        trackCount:meta?.trackCount || playlist.items.length,
        lastPlayedMs:sharedPlaylistLastPlayed(playlist),
        id:playlist.id,
        name:playlist.name,
        rank:1001+index,
        v:'',
        avg:0,
        score:0,
        referenceScore:0,
        recency:0,
        hue:index*137.508%360,
      };
    }).sort((a,b)=>sortTimes.get(b.id)!-sortTimes.get(a.id)! || a.name.localeCompare(b.name,'vi'));
    const visible=limit==null?ordered:ordered.slice(0,limit);
    return visible.map((row,index)=>{
      const playlist=playlistById.get(row.id)!;
      return {...row,rank:index+1,loved:true,path:playlist.path};
    });
  },[favoriteIds,limit,rankLibrary,rankRows,snapshot,revision]);
  return {rows,rankRows,failed,exclude,snapshot,rankLibrary,refreshing};
}

function TodayPlaylistRanks({vm,c,sections=DEFAULT_TODAY_SECTIONS}:P&{sections?:TodaySectionPreference[]}) {
  const interfacePreferences=useSyncExternalStore(subscribeInterfacePreferences,readInterfacePreferences,readInterfacePreferences);
  const playlistOverride=interfacePreferences.version===3?interfacePreferences.sectionOverrides['today.playlists']:undefined;
  const playlistLimit=MAC_DESKTOP?(playlistOverride?.count || 10):9;
  const {rows:sourceRows,rankRows,failed,exclude,snapshot,rankLibrary,refreshing}=useTodayLovedPlaylists(vm,playlistLimit);
  const albumSummary=useMemo(()=>summarizeAlbumLibrary(rankLibrary,vm.artwork?.tracks),[rankLibrary,vm.artwork?.tracks]);
  const best=playlistAlbums(snapshot,rankLibrary,vm.artwork,vm.currentAlbumBadges,undefined,albumSummary);
  usePublishWidgetPlaylists(vm,rankRows,snapshot);
  const sortedLoved=interfacePreferences.version===3?sortSectionRows(sourceRows,playlistOverride):sourceRows;
  const rows=MAC_DESKTOP?sortedLoved:sortedLoved.slice(0,9);
  const albumOverride=interfacePreferences.version===3?interfacePreferences.sectionOverrides['today.albums']:undefined;
  const albums=interfacePreferences.version===3?sortSectionRows(best.albums,albumOverride):best.albums;
  const displayAlbums=albumOverride?.count?albums:MAC_DESKTOP?albums.slice(0,18):IPAD_CONTENT_LAYOUT?albums.slice(0,8):albums;
  const preference=(id:TodaySectionId)=>sections.find(section=>section.id===id) || DEFAULT_TODAY_SECTIONS.find(section=>section.id===id)!;
  const style=(id:TodaySectionId):CSSProperties=>({order:sections.findIndex(section=>section.id===id),display:preference(id).visible || IOS_APP&&id==='albums'?undefined:'none'});
  return <>
    <section className="today-custom-section" data-today-section="playlists" style={style('playlists')}>
    <ListSectionScope sectionKey="today.playlists">
    <SecLink title={preference('playlists').label} link="Xem tất cả" onTap={()=>c.go('lovedPlaylists')} onHold={()=>c.go('insights','affinity:playlists')}/>
    <PlaylistRankGrid coverTitleColors rows={rows} c={c} failed={failed} snapshot={snapshot} artwork={vm.playlistArtwork || {}} library={vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary} refreshing={refreshing} onExclude={exclude} emptyTitle="Chưa có playlist Loved" motionCovers={!IOS_APP}/>
    </ListSectionScope>
    </section>
    <section className="today-custom-section" data-today-section="albums" style={style('albums')}>
    <ListSectionScope sectionKey="today.albums">
    <SecLink title={`${best.albums.length} ${preference('albums').label}`} link="Xem tất cả" onTap={()=>c.go('bestAlbums')}/>
    {displayAlbums.length?<PlaylistAlbumCovers albums={displayAlbums} open={id=>c.go('album',id)}/>
      :<EmptyState title={failed?'Chưa tải được playlist':refreshing?'Đang cập nhật album…':!snapshot?'Đang tải playlist…':!best.found?'Chưa tìm thấy playlist _Best album':'Playlist _Best album chưa có album'} note=""/>}
    </ListSectionScope>
    </section>
  </>;
}

export function LovedPlaylistsScreen({vm,c}:P) {
  const {rows,failed,exclude,snapshot,refreshing}=useTodayLovedPlaylists(vm,null);
  const albumRows=useFavoriteAlbumTiles(snapshot,vm,c);
  return <div className={"loved-playlists-screen today-custom-section"+(MAC_DESKTOP?" loved-playlists-mac":"")} data-today-section="playlists">
    <ListSectionScope sectionKey="today.playlists">
      <PlaylistRankGrid coverTitleColors albumRows={albumRows} vm={vm} rows={rows} c={c} failed={failed} snapshot={snapshot} artwork={vm.playlistArtwork || {}} library={vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary} refreshing={refreshing} onExclude={exclude} emptyTitle="Chưa có playlist Loved" motionCovers={!IOS_APP} autoplayMotionCovers={!IOS_APP}/>
    </ListSectionScope>
  </div>;
}

export function BestAlbumsScreen({vm,c}:P) {
  const {failed,snapshot,rankLibrary,refreshing}=usePlaylistRankRows(vm,true,0);
  const albumSummary=useMemo(()=>summarizeAlbumLibrary(rankLibrary,vm.artwork?.tracks),[rankLibrary,vm.artwork?.tracks]);
  const best=playlistAlbums(snapshot,rankLibrary,vm.artwork,vm.currentAlbumBadges,undefined,albumSummary);
  return <div className="best-albums-screen">
    {best.albums.length
      ? <PlaylistAlbumCovers albums={best.albums} continuous shelf open={id=>c.go('album',id)}/>
      : <EmptyState title={failed?'Chưa tải được playlist':refreshing?'Đang cập nhật album…':!snapshot?'Đang tải playlist…':!best.found?'Chưa tìm thấy playlist _Best album':'Playlist _Best album chưa có album'} note=""/>}
  </div>;
}

export function NativeWidgetPlaylistPublisher({vm}:{vm:VM}) {
  const {rows,snapshot}=usePlaylistRankRows(vm,true,1000,true);
  usePublishWidgetPlaylists(vm,rows,snapshot);
  return null;
}
function usePublishWidgetPlaylists(vm:VM,rows:PlaylistRankRow[],snapshot:PlaylistSnapshot|null) {
  useEffect(()=>{
    if(!IOS_APP || !snapshot || !Array.isArray(vm.todayPlaylistRows) || !rows.length)return;
    const playlistById=new Map(snapshot.playlists.map(playlist=>[playlist.id,playlist]));
    void publishWidgetTopPlaylistsInNativeApp(rows.slice(0,4).map(row=>{
      const playlist=playlistById.get(row.id);
      return {
        id:row.id,
        name:row.name,
        path:playlist?.path || playlist?.folder || '',
        rank:row.rank,
        plays:Math.max(0,Math.round(row.score)),
        trackCount:row.trackCount,
        hue:row.hue,
      };
    }));
  },[rows,snapshot,vm.todayPlaylistRows]);
}
function PlaylistRankTile({row:r,playlist,playlistId,c,pebble,menu,coverTitleColors=false,motionCover=false,autoplayMotionCover=false,topLeftBadge}:{topLeftBadge?:{matched:string;denom:string;playlistPct?:string};coverTitleColors?:boolean;autoplayMotionCover?:boolean;motionCover?:boolean;row:PlaylistRankRow;playlist?:Playlist;playlistId:string;c:Ctx;pebble:boolean;menu:(anchor?:{x:number;y:number})=>void}) {
  useSyncExternalStore(subscribePlaylistCovers,playlistCoverSnapshot,playlistCoverSnapshot);
  const listPreference=useListDisplayPreference('playlist');
  const scoreParts:NonNullable<Parameters<typeof MusicMetadata>[0]['items']>=Number.isFinite(r.contentContribution)&&Number.isFinite(r.usageContribution)?[
    {title:'Điểm Content',text:r.contentContribution!.toLocaleString('vi-VN',{maximumFractionDigits:1}),tone:'gold' as const,color:'var(--meta-gold)',detail:'Điểm Content đã nhân tỷ trọng'},
    {title:'Điểm Usage',text:r.usageContribution!.toLocaleString('vi-VN',{maximumFractionDigits:1}),tone:'sage' as const,color:'var(--meta-sage)',detail:'Điểm Usage đã nhân tỷ trọng'},
  ].filter(item=>item.title!=='Điểm Usage'||r.usageContribution!>0):[];
  const displayMetadata=prepareListMetadata(r.metadata,listPreference)?.flatMap(item=>/Điểm ranking|Điểm tham khảo/.test(item.title||'')?scoreParts:[item]);
  const generatedCover=fixedPlaylistTile(r);
  const [sampledTitle,setSampledTitle]=useState<{url:string;tone:CoverTitleTone}|null>(null);
  const coverTone=curatedCoverTitleTone(r.name)||(generatedCover?(cachedCoverTitleTone(generatedCover)||(sampledTitle?.url===generatedCover?sampledTitle.tone:'gray')):'gray');
  const lovedMetadata=[
    {title:'Số bài trong playlist',text:`${vn(playlist?.items.length ?? r.trackCount)}♪`,tone:'gray'},
    ...scoreParts,
    {title:'Lần nghe cuối',text:Number.isFinite(r.lastPlayedMs)&&r.lastPlayedMs>0?'▷'+elapsedAgeLabel(r.lastPlayedMs/1000):'-',tone:'gray',color:Number.isFinite(r.lastPlayedMs)&&r.lastPlayedMs>0?lastPlayedColor(r.lastPlayedMs/1000):undefined},
  ].filter(Boolean) as Parameters<typeof MusicMetadata>[0]['items'];
  const generatedCoverMetadata=[
    {title:'Số bài',text:`${vn(r.trackCount)}♪`,tone:'gray'},
    ...scoreParts,
    {title:'Lần nghe cuối',text:Number.isFinite(r.lastPlayedMs)&&r.lastPlayedMs>0?'▷'+elapsedAgeLabel(r.lastPlayedMs/1000):'-',tone:'gray',color:Number.isFinite(r.lastPlayedMs)&&r.lastPlayedMs>0?lastPlayedColor(r.lastPlayedMs/1000):undefined},
  ].filter(Boolean) as Parameters<typeof MusicMetadata>[0]['items'];
  const gesture=useRef<ReturnType<typeof longPress>>();
  const pointerAnchor=useRef<{x:number;y:number}>();
  const latest=useRef(menu);latest.current=menu;
  if(!gesture.current)gesture.current=longPress(()=>latest.current(MAC_DESKTOP?pointerAnchor.current:undefined));
  useEffect(()=>()=>{gesture.current?.cancel();},[]);
  return <button type="button" className={'playlist-tile overview-playlist-tile list-display-playlist'+(r.allTimeRank?' has-rank':'')+(pebble?' pebble-favorite':'')+(generatedCover?' has-generated-artwork':'')} onClick={()=>c.go('playlist',playlistId)} style={{...playlistTileToneStyle(r.id),...listDisplayStyle(listPreference)}} aria-description={`${r.name}
${r.explanation}`} aria-label={`${r.name}${r.allTimeRank?`. Hạng All time ${r.allTimeRank}`:''}${r.change?r.change>0?`; tăng ${r.change} bậc so với hạng trước đó #${r.bestRank}${r.comparison?' '+r.comparison:''}`:`; giảm ${Math.abs(r.change)} bậc so với hạng trước đó #${r.bestRank}${r.comparison?' '+r.comparison:''}`:''}. ${r.explanation}`}
    onPointerDown={e=>{pointerAnchor.current={x:e.clientX,y:e.clientY};if(MAC_DESKTOP||!e.isPrimary||e.button!==0){gesture.current!.cancel();return;}gesture.current!.start(e.clientX,e.clientY);}}
    onPointerMove={e=>gesture.current!.move(e.clientX,e.clientY)}
    onPointerUp={()=>gesture.current!.end()}
    onPointerCancel={()=>gesture.current!.cancel()}
    onPointerLeave={()=>gesture.current!.cancel()}
    onClickCapture={e=>{if(gesture.current!.consumeClick()){e.preventDefault();e.stopPropagation();}}}
    onContextMenu={e=>{e.preventDefault();e.stopPropagation();gesture.current!.blockClick();menu(MAC_DESKTOP?{x:e.clientX,y:e.clientY}:undefined);}}>
    {generatedCover&&<img className="playlist-generated-artwork" src={generatedCover} onLoad={coverTitleColors?event=>{const tone=sampleCoverTitleTone(event.currentTarget);setSampledTitle({url:generatedCover,tone});}:undefined} alt="" aria-hidden="true" loading="lazy" decoding="async"/>}
    {generatedCover&&motionCover&&playlistMotionAsset(playlist||{id:playlistId,name:r.name})&&<PlaylistMotionCover playlist={playlist||{id:playlistId,name:r.name}} playWhenVisible={autoplayMotionCover}/>}
    {topLeftBadge&&<span className="playlist-overlap-badge is-static num" aria-hidden="true"><span className="playlist-overlap-ratio"><span className="playlist-overlap-pct">{topLeftBadge.matched}</span><span className="playlist-overlap-denom">/{topLeftBadge.denom}</span></span>{topLeftBadge.playlistPct&&<span className="playlist-overlap-sub-pct">{topLeftBadge.playlistPct}</span>}</span>}
    {r.allTimeRank&&<PlaylistRankBadge rank={{...r,rank:r.allTimeRank}}/>}
    <span className="playlist-tile-name collection-title-with-shuffle">{<PlaylistName playlistId={r.id} name={r.name} average={r.avg} showModeMarks={false} style={coverTitleColors?{color:coverTitleColor(coverTone)}:undefined}/>}</span>
    <div className="playlist-rank-meta">
      {r.loved ? <MusicMetadata items={lovedMetadata} afterTrackCount={<PlaylistModeMarks playlistId={r.id} name={r.name} className="metadata-mode-marks"/>}/> : generatedCover ? <MusicMetadata items={generatedCoverMetadata} afterTrackCount={<PlaylistModeMarks playlistId={r.id} name={r.name} className="metadata-mode-marks"/>}/> : <>
        <MusicMetadata items={displayMetadata?.slice(0,3)} afterTrackCount={<PlaylistModeMarks playlistId={r.id} name={r.name} className="metadata-mode-marks"/>}/>
        <MusicMetadata items={displayMetadata?.slice(3)}/>
      </>}
    </div>
  </button>;
}

function TopPlaylistActionMenu({playlist,library,anchor,artwork,excludedIds,c,close:onDismiss,onPebbleChange}:{playlist:Playlist;library?:any[];anchor?:{x:number;y:number};artwork:Record<string,string>;pebble:boolean;excludedIds:string[];c:Ctx;close:()=>void;onPebbleChange:(enabled:boolean)=>void;onExclude:()=>void}) {
  const showTopPlaylist=usePlaylistTopMenu(playlist.id,library);
  useSyncExternalStore(subscribePlaylistCovers,playlistCoverSnapshot,playlistCoverSnapshot);
  const portalTarget=usePanePortalTarget();
  const {close,exit,motionProps}=useSheetMotion(onDismiss);
  const swipeDismiss=useSheetSwipeDismiss(close);
  const panel=useRef<HTMLDivElement>(null);
  const [menuPosition,setMenuPosition]=useState(anchor || null);
  const ignoreClicksUntil=useRef(0);
  const actionIntent=useRef(false);
  const [busy,setBusy]=useState('');
  useSyncExternalStore(subscribeRandomPlayback,randomPlaybackSnapshot,randomPlaybackSnapshot);
  const [rankExcluded,setRankExcluded]=useState(()=>isPlaylistRankExcluded(playlist));
  const [favorite,setFavorite]=useState(()=>isPlaylistFavorite(playlist));
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null;
    const overflow=document.body.style.overflow;document.body.style.overflow='hidden';
    const unlockSelection=lockTextSelection();
    ignoreClicksUntil.current=Date.now()+650;
    panel.current?.focus({preventScroll:true});
    return()=>{unlockSelection();document.body.style.overflow=overflow;if(previous?.isConnected)previous.focus({preventScroll:true});};
  },[]);
  useEffect(()=>{
    if(!anchor||!panel.current)return;
    const place=()=>{
      const rect=panel.current!.getBoundingClientRect(),gap=8;
      setMenuPosition({x:Math.max(gap,Math.min(anchor.x,window.innerWidth-rect.width-gap)),y:Math.max(gap,Math.min(anchor.y,window.innerHeight-rect.height-gap))});
    };
    place();
    const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(place);
    observer?.observe(panel.current);window.addEventListener('resize',place);
    return()=>{observer?.disconnect();window.removeEventListener('resize',place);};
  },[anchor?.x,anchor?.y]);
  async function run(kind:'music'|'play'|'shuffle'|'next'|'after'|'last',presentation:PlayPresentation='normal',minutes?:number,oldestFirst=false,oneSongPerArtist=false) {
    const intended=actionIntent.current;actionIntent.current=false;
    if(!intended || Date.now()<ignoreClicksUntil.current)return;
    if(busy)return;
    setBusy(kind);
    try {
      let ok=false;
      let usedSmart=false;
      if(kind==='music'){
        ok=await openPlaylistInMusicNativeApp(playlist.id);
      }else if(oneSongPerArtist&&kind==='shuffle'&&!oldestFirst){
        ok=await playPlaylistOneSongPerArtistInNativeApp(playlist.id,excludedIds,minutes);
      }else if(kind==='shuffle'&&!oldestFirst){
        const smartRes=await playPlaylistWithShuffleStrategyInNativeApp(playlist.id,excludedIds,library,{minutes});
        if(smartRes.handled){ok=smartRes.ok;usedSmart=smartRes.strategy==='smart';}
        else ok=await playPlaylistInNativeApp(playlist.id,kind,{minutes,oldestFirst},excludedIds);
      }else{
        ok=await playPlaylistInNativeApp(playlist.id,kind,{minutes,oldestFirst},excludedIds);
      }
      if(!ok)throw new Error('Chỉ điều khiển Apple Music được trên iPhone.');
      c.ptoast(kind==='music'?'Đang mở playlist trong Apple Music.'
        : (oneSongPerArtist&&!oldestFirst)?'Đang phát ngẫu nhiên một bài cho mỗi nghệ sĩ.':oldestFirst?'Đang phát các bài lâu chưa nghe trước.':kind==='shuffle'?(usedSmart?'Đang phát playlist ở chế độ Smart Shuffle.':'Đang phát playlist ở chế độ xáo trộn.'):kind==='play'?'Đang phát playlist.':kind==='next'?'Đã thêm playlist vào phát tiếp theo.':kind==='after'?'Đã thêm playlist vào Phát sau.':'Đã thêm playlist vào cuối hàng chờ.');
      close();
      if(kind==='play'||kind==='shuffle')await presentCollectionPlayback(c,presentation);
    } catch(error) {
      c.ptoast(error instanceof Error?error.message:'Chưa thực hiện được.');
    } finally {
      setBusy('');
    }
  }
  async function appendFromHere() {
    if(busy||Date.now()<ignoreClicksUntil.current)return;
    setBusy('last');
    try {c.ptoast(await appendPlaylistToQueue(playlist,excludedIds));close();}
    catch(error){c.ptoast(error instanceof Error?error.message:'Chưa thêm được playlist.');}
    finally{setBusy('');}
  }
  async function generateCover() {
    const intended=actionIntent.current;actionIntent.current=false;
    if(!intended || Date.now()<ignoreClicksUntil.current || busy)return;
    setBusy('cover');
    c.ptoast('Đang tạo cover bằng AI…');
    try {
      await generateAndAssignPlaylistCover(playlist);
      c.ptoast('Đã tạo và gán cover cho playlist.');
    } catch(error) {
      c.ptoast(error instanceof Error?error.message:'Chưa tạo được cover.');
    } finally {
      setBusy('');
    }
  }
  const actionEvents={
    onPointerDown:(event:PointerEvent)=>{if(event.isPrimary && event.button===0)actionIntent.current=true;},
    onKeyDown:(event:KeyboardEvent)=>{if(event.key==='Enter'||event.key===' ')actionIntent.current=true;},
  };
  return createPortal(<div {...motionProps} className={`shortcut-backdrop${anchor?' mac-context-shortcut':''}`} onClick={event=>{if(event.target===event.currentTarget)close();}}>
    <div {...(anchor?{}:swipeDismiss)} ref={panel} tabIndex={-1} role="dialog" aria-modal={anchor?undefined:true} aria-label={'Playlist actions: '+playlist.name} className="shortcut-sheet" style={anchor&&menuPosition?{left:menuPosition.x,top:menuPosition.y}:undefined} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();close();}}}>
      <ShortcutSheetNav canBack back={close} close={close}/>
      <button type="button" className="shortcut-heading shortcut-heading-link playlist-menu-heading" onClick={()=>exit(()=>{onDismiss();c.go('playlist',playlist.id);})}>
        <PlaylistMenuCover name={playlist.name} items={playlist.items} artwork={artwork} cover={fixedPlaylistCover(playlist)}/>
        <PlaylistMenuMetadata playlist={playlist}/>
      </button>
      <div className="shortcut-native-group" role="group" aria-label="Điều khiển playlist Apple Music">
        <FromHereActions fullQueueLines oldestFirst={isOldestFirst({kind:'playlist',id:playlist.id,title:playlist.name})} oneSongPerArtist={isOneSongPerArtist({kind:'playlist',id:playlist.id,title:playlist.name})} energySource={{kind:'playlist',playlistId:playlist.id}} label={<PlaylistName playlistId={playlist.id} name={playlist.name} wrap={false}/>} count={playlist.items.length} disabled={!!busy}
          onShuffle={(mode,minutes,oldestFirst)=>{actionIntent.current=true;void run('shuffle',mode,minutes,oldestFirst,!oldestFirst&&isOneSongPerArtist({kind:'playlist',id:playlist.id,title:playlist.name}));}}
          onArtistShuffle={minutes=>{actionIntent.current=true;void run('shuffle','normal',minutes,false,!isOneSongPerArtist({kind:'playlist',id:playlist.id,title:playlist.name}));}}
          onPlay={(mode,minutes)=>{actionIntent.current=true;void run('play',mode,minutes);}}
          onLast={()=>void appendFromHere()}/>

      </div>
      <div className="shortcut-icon-actions shortcut-playlist-menu-actions" role="group" aria-label="Thao tác playlist">
        <FavoriteAction item={{kind:'playlist',id:playlist.id,title:playlist.name}} favorite={favorite} disabled={!!busy} onError={c.ptoast} onToggle={()=>{if(Date.now()<ignoreClicksUntil.current)return;const next=togglePlaylistFavorite(playlist);setFavorite(next);if(IOS_APP){void setPlaylistFavoriteInNativeApp(playlist.id,next).then(()=>onPebbleChange(next)).catch(()=>{});}c.ptoast(next?'Đã thêm playlist vào Loved playlist.':'Đã bỏ playlist khỏi Loved playlist.');}}/>
        <button type="button" className="shortcut-icon-action playlist-generate-cover-action" disabled={!!busy} {...actionEvents} aria-label="Tạo cover bằng AI" aria-description="Tạo cover bằng AI" onClick={()=>void generateCover()}><ShortcutIconLabel label={busy==='cover'?'Đang tạo…':'Tạo cover'} kind="generate"/></button>
        <button type="button" className="shortcut-icon-action" disabled={!!busy} {...actionEvents} aria-label="Open in Music" aria-description="Open in Music" onClick={()=>void run('music')}><ShortcutIconLabel label={busy==='music'?'Đang mở…':'Open in Music'} kind="music"/></button>
        <button type="button" className="shortcut-icon-action playlist-hide-action" disabled={!!busy} {...actionEvents} aria-label="Ẩn playlist" aria-description="Ẩn playlist" onClick={()=>{const intended=actionIntent.current;actionIntent.current=false;if(!intended||Date.now()<ignoreClicksUntil.current)return;togglePlaylistHidden(playlist);c.ptoast('Đã ẩn playlist trong Stats.');close();}}><ShortcutIconLabel label="Ẩn playlist" kind="hide"/></button>
        <button type="button" className={`shortcut-icon-action playlist-rank-exclude-action${rankExcluded?' is-active':''}`} disabled={!!busy} {...actionEvents} aria-pressed={rankExcluded} aria-label={rankExcluded?'Đưa lại vào ranking':'Loại khỏi ranking'} aria-description={rankExcluded?'Đưa lại vào ranking':'Loại khỏi ranking'} onClick={()=>{const intended=actionIntent.current;actionIntent.current=false;if(!intended||Date.now()<ignoreClicksUntil.current)return;const next=togglePlaylistRankExclude(playlist);setRankExcluded(next);c.ptoast(next?'Đã loại playlist khỏi ranking.':'Đã đưa playlist lại vào ranking.');}}><ShortcutIconLabel label={rankExcluded?'Đưa lại vào ranking':'Loại khỏi ranking'} kind="rankExclude"/></button>
        <ListeningPlanButton item={{kind:"playlist",id:playlist.id,title:playlist.name,image:fixedPlaylistCover(playlist)}} notify={c.ptoast}/>
        <PlaylistManagementActions playlist={playlist} close={close}/>
      </div>
      <button type="button" className="shortcut-close" onClick={close}>Đóng</button>
    </div>
  </div>,portalTarget);
}

function TopPlaylistsOverview({vm,c,title,limit=0}:P&{title?:string;limit?:number}) {
  const rowLimit=limit || 12;
  const {rows,failed,exclude,snapshot,refreshing}=usePlaylistRankRows(vm,vm.isAll,rowLimit,false);
  if(!vm.isAll)return null;
  return <>
    <SecLink title={title || `Top ${rowLimit} Playlists All time`} link="Xem tất cả" onTap={()=>c.go('topPlaylistsAllTime')} />
    <PlaylistRankGrid coverTitleColors rows={rows} c={c} failed={failed} snapshot={snapshot} artwork={vm.playlistArtwork || {}} library={vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary} refreshing={refreshing} onExclude={exclude}/>
  </>;
}

export function TopPlaylistsScreen({vm,c}:P) {
  const limit=MAC_DESKTOP ? MAC_PLAYLIST_ALL_TIME_LIMIT : DESKTOP_WEB ? WEB_PLAYLIST_ALL_TIME_LIMIT : MOBILE_PLAYLIST_ALL_TIME_LIMIT;
  const {rows,failed,exclude,snapshot,refreshing}=usePlaylistRankRows(vm,true,limit,true);
  return <>
    <PlaylistRankGrid coverTitleColors rows={rows} c={c} failed={failed} snapshot={snapshot} artwork={vm.playlistArtwork || {}} library={vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary} refreshing={refreshing} onExclude={exclude} motionCovers={!IOS_APP} autoplayMotionCovers={!IOS_APP}/>
  </>;
}

export function TopPlaylistsAllTimeScreen({vm,c}:P) {
  const limit=MAC_DESKTOP ? MAC_PLAYLIST_ALL_TIME_LIMIT : DESKTOP_WEB ? WEB_PLAYLIST_ALL_TIME_LIMIT : MOBILE_PLAYLIST_ALL_TIME_LIMIT;
  const {failed,exclude,snapshot,refreshing}=usePlaylistRankRows(vm,true,limit,false);
  const library=vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary;
  const excluded=readPlaylistRankExcludes();
  const rows=useMemo(()=>{
    if(!snapshot||!library?.length)return [] as PlaylistRankRow[];
    return buildAllTimePlaylistRankRows(snapshot,library,limit,excluded);
  },[snapshot,library,limit,excluded.size]);
  return <>
    <PlaylistRankGrid coverTitleColors rows={rows} c={c} failed={failed} snapshot={snapshot} artwork={vm.playlistArtwork || {}} library={library} refreshing={refreshing} onExclude={exclude} motionCovers={!IOS_APP} autoplayMotionCovers={!IOS_APP}/>
    {!!rows.length&&<div className="note">Công thức All time (0–100đ, không giảm sau 30 ngày): 60% Chất lượng nội dung · 20% Giờ nghe tích lũy · 10% Độ phủ bài đã nghe · 10% Số ngày sử dụng tích lũy.</div>}
  </>;
}

function GenreTileCard({
  row,
  img,
  onTap,
  onOpenMenu,
}: {
  row: Any;
  img?: string;
  onTap: (row: Any) => void;
  onOpenMenu: (row: Any, anchor?: { x: number; y: number }) => void;
}) {
  const latest = useRef(onOpenMenu);
  latest.current = onOpenMenu;
  const pointerAnchor = useRef<{ x: number; y: number } | undefined>(undefined);
  const gesture = useRef<ReturnType<typeof longPress>>();
  if (!gesture.current) gesture.current = longPress(() => latest.current(row, MAC_DESKTOP ? pointerAnchor.current : undefined));
  const reset = () => { gesture.current!.cancel(); };
  return (
    <div
      role="button"
      tabIndex={0}
      className="album-tile list-display-album genre-tile shortcut-target"
      style={row.style}
      aria-label={`#${row.rank} ${row.title} · ${row.listening}`}
      onClick={() => {
        if (gesture.current!.consumeClick()) return;
        onTap(row);
      }}
      onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onTap(row);
        }
      }}
      onContextMenu={event => {
        event.preventDefault();
        reset();
        onOpenMenu(row, MAC_DESKTOP ? { x: event.clientX, y: event.clientY } : undefined);
      }}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) { reset(); return; }
        pointerAnchor.current = { x: event.clientX, y: event.clientY };
        gesture.current!.start(event.clientX, event.clientY);
      }}
      onPointerMove={event => { gesture.current!.move(event.clientX, event.clientY); }}
      onPointerUp={() => { gesture.current!.end(); }}
      onPointerCancel={reset}
    >
      <div className={`album-cover${img ? '' : ' is-empty-cover'}`}>
        {img ? <NativeArtworkThumb ini="" img={img} size={160} blurredExtension/> : null}
        <ArtworkRank rank={row.rank} rankLabel="Hạng All time theo giờ phát"/>
      </div>
      <div className="album-config-row album-config-row-1 genre-title-row">
        <div className="album-title tone-gray">{row.title}</div>
        {row.artists > 0 && (
          <span className="genre-artist-count num" aria-label={`${row.artists} nghệ sĩ`} title={`${row.artists} nghệ sĩ`}>
            <ShortcutActionIcon kind="artist"/>
            <span>{vn(row.artists)}</span>
          </span>
        )}
      </div>
      <div className="album-config-row album-config-row-2">
        <div className="tile-metrics num">
          <strong style={{color:'var(--accent)',fontWeight:500}}>{compactPlays(row.listening)}</strong>
          <span style={{color:'var(--text2)'}}>{compactPlays(row.plays)}</span>
        </div>
      </div>
    </div>
  );
}

function GenreShortcutMenu({
  row,
  img,
  anchor,
  c,
  onGenerated,
  onDismiss,
}: {
  row: Any;
  img?: string;
  anchor?: { x: number; y: number };
  c: Ctx;
  onGenerated: (key: string, url: string) => void;
  onDismiss: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const actionIntent = useRef(false);
  const ignoreClicksUntil = useRef(Date.now() + 260);
  const { motionProps, close } = useSheetMotion(onDismiss);
  const swipeDismiss = useSheetSwipeDismiss(close);
  const portalTarget = usePanePortalTarget();
  const [menuPosition, setMenuPosition] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    if (!anchor || !panel.current) return;
    const rect = panel.current.getBoundingClientRect();
    const pad = 12;
    const left = Math.min(Math.max(pad, anchor.x), Math.max(pad, window.innerWidth - rect.width - pad));
    const top = Math.min(Math.max(pad, anchor.y), Math.max(pad, window.innerHeight - rect.height - pad));
    setMenuPosition({ left, top });
  }, [anchor]);

  async function generateCover() {
    const intended = actionIntent.current;
    actionIntent.current = false;
    if (!intended || Date.now() < ignoreClicksUntil.current || busy) return;
    setBusy(true);
    c.ptoast('Đang tạo cover bằng AI…');
    try {
      const result = await postJson(
        '/genre-covers/generate',
        { genre: row.rawName, displayName: row.title },
        { timeoutMs: 240000 },
      );
      if (!result?.data?.ok || !result.data.url) {
        throw new Error(result?.data?.message || result?.data?.error || 'Chưa tạo được cover.');
      }
      onGenerated(genreArtworkKey(row.rawName), result.data.url);
      invalidate((p: string) => p.startsWith('/artwork'));
      c.ptoast('Đã tạo và gán cover cho thể loại.');
      close();
    } catch (error) {
      c.ptoast(error instanceof Error ? error.message : 'Chưa tạo được cover.');
    } finally {
      setBusy(false);
    }
  }

  const actionEvents = {
    onPointerDown: (event: PointerEvent) => { if (event.isPrimary && event.button === 0) actionIntent.current = true; },
    onKeyDown: (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') actionIntent.current = true; },
  };

  return createPortal(
    <div {...motionProps} className={`shortcut-backdrop${anchor ? ' mac-context-shortcut' : ''}`} onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div
        {...(anchor ? {} : swipeDismiss)}
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal={anchor ? undefined : true}
        aria-label={`Thao tác thể loại: ${row.title}`}
        className="shortcut-sheet"
        style={anchor && menuPosition ? { left: menuPosition.left, top: menuPosition.top } : undefined}
        onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close(); } }}
      >
        <ShortcutSheetNav canBack back={close} close={close}/>
        <div className="shortcut-heading playlist-menu-heading">
          <div className={`album-cover genre-menu-cover${img ? '' : ' is-empty-cover'}`}>
            {img ? <img className="genre-cover-img" src={img} alt=""/> : null}
          </div>
          <div className="playlist-menu-heading-copy">
            <strong className="shortcut-song-title">{row.title}</strong>
            <span className="playlist-menu-folder num">#{row.rank} · {compactPlays(row.listening)} · {compactPlays(row.plays)}</span>
          </div>
        </div>
        <div className="shortcut-icon-actions" role="group" aria-label="Thao tác thể loại">
          <button
            type="button"
            className="shortcut-icon-action playlist-generate-cover-action"
            disabled={busy}
            {...actionEvents}
            aria-label="Tạo cover bằng AI"
            aria-description="Tạo cover bằng AI"
            onClick={() => void generateCover()}
          >
            <ShortcutIconLabel label={busy ? 'Đang tạo…' : 'Tạo cover'} kind="generate"/>
          </button>
        </div>
        <button type="button" className="shortcut-close" onClick={close}>Đóng</button>
      </div>
    </div>,
    portalTarget,
  );
}

export function TopGenresScreen({vm,c}:P) {
  const rows: Any[] = Array.isArray(vm.topGenres) ? vm.topGenres : [];
  const preference = useListDisplayPreference('album', 'ranking');
  const [menu, setMenu] = useState<{ row: Any; anchor?: { x: number; y: number } } | null>(null);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const library = vm.nowPlayingLibrary?.length ? vm.nowPlayingLibrary : vm.playlistLibrary;
  const artistCountsByGenre = useMemo(() => {
    const map = new Map<string, Set<string>>();
    if (Array.isArray(library)) {
      for (const t of library) {
        const g = canonicalGenreName(t?.genre).toLowerCase();
        const a = String(t?.album_artist || t?.artist || '').trim().toLowerCase();
        if (!g || !a) continue;
        let set = map.get(g);
        if (!set) { set = new Set(); map.set(g, set); }
        set.add(a);
      }
    }
    return map;
  }, [library]);
  if (!rows.length) return <EmptyState title="Chưa có thể loại phù hợp" note=""/>;
  const tileStyle = listDisplayStyle(preference);
  return <>
    <div className="album-grid list-display-grid genre-rank-grid" data-album-variant="ranking" style={{'--list-row-gap':`${preference.rowGap}px`} as CSSProperties}>
      {rows.map((r: Any) => {
        const key = genreArtworkKey(r.rawName);
        const img = overrides[key] || r.img;
        const artists = Number(r.artists || 0) || (artistCountsByGenre.get(canonicalGenreName(r.rawName).toLowerCase())?.size || 0);
        return (
          <GenreTileCard
            key={r.key}
            row={{ ...r, artists, style: tileStyle }}
            img={img}
            onTap={row => c.go('genreArtists', row.rawName)}
            onOpenMenu={(row, anchor) => setMenu({ row, anchor })}
          />
        );
      })}
    </div>
    {menu && (
      <GenreShortcutMenu
        row={menu.row}
        img={overrides[genreArtworkKey(menu.row.rawName)] || menu.row.img}
        anchor={menu.anchor}
        c={c}
        onGenerated={(key, url) => setOverrides(prev => ({ ...prev, [key]: url }))}
        onDismiss={() => setMenu(null)}
      />
    )}
  </>;
}

export function GenreArtistsScreen({ vm }: P) {
  const rows: Any[] = Array.isArray(vm.artistRows) ? vm.artistRows : [];
  return (
    <>
      {!rows.length && <EmptyState title="Chưa có nghệ sĩ phù hợp" note="" />}
      <div className="artist-grid" style={{ marginTop: 12 }}>
        {rows.map((r: Any, k: number) => (
          <ArtistListRow key={r.an || k} r={r} timeFirst />
        ))}
      </div>
    </>
  );
}

function RankHistoryPanel({ vm }: { vm: VM }) {
  return <>
    <Sec>{vm.rankHistoryTitle}</Sec>
    {vm.rankHistoryChart && <div className="card chart-surface rank-history-chart" style={{ padding: "14px 12px 10px" }}>{!!vm.rankHistoryLabels?.length && <div className="rank-history-axis"><div>{vm.rankHistoryLabels.map((label:string,i:number,labels:string[]) => (i % Math.ceil(labels.length/9) === 0 || i === labels.length-1) && <span key={i} style={{left:`${i/Math.max(1,labels.length-1)*100}%`}}>{label}</span>)}</div></div>}{vm.rankHistoryChart}</div>}
    <div className="note">{vm.rankHistoryNote}</div>
  </>;
}

export function PeriodTopScreen({ vm, c }: P) {
  const albumLimit=vm.periodAllTime ? (MAC_DESKTOP ? ALBUM_ALL_TIME_LIMIT : DESKTOP_WEB ? ALBUM_ALL_TIME_LIMIT : mobileTopLimit(c?.p?.periodListSize)) : listDisplayLimit(vm.periodAllTime,c?.p?.periodListSize);
  const orderKey=vm.periodIsAlbums
    ? (vm.albums||[]).slice(0,albumLimit).map((row:Any)=>row.ak||`${row.artist}\u001f${row.title}`).join('\u001f')
    : (vm.periodRows||[]).map((row:Any)=>row.tid||row.an||row.id||row.title||row.name).join('\u001f');
  const {containerRef,capture}=useSortReorderAnimation(orderKey);
  if(vm.periodIsAlbums){
    const limit=albumLimit;
    return <><RankingControls capture={capture}><div className="ranking-tabs top-song-tabs"><SegTabs items={vm.albumSortChips || []}/></div>
      {vm.periodAllTime && !vm.albumIsHistory && !vm.albumIsStreak && <ReorderMonthTabs items={vm.albumRankMonthChips || []} capture={capture}/>}
    </RankingControls>
      {vm.albumIsHistory ? <RankHistoryPanel vm={vm}/> : <>
      {vm.albums.length ? <div ref={containerRef}><AlbumGrid albums={vm.albums.slice(0,limit)} showRank inlineArtist variant="ranking"/></div> : <EmptyState title="Chưa có album phù hợp" note=""/>}
      </>}
    </>;
  }
  return <>
    <SampleChip show={vm.sampleChip} text={vm.chipText} />
    <div onPointerDownCapture={capture} onKeyDownCapture={event=>{if(event.key==='Enter'||event.key===' ')capture();}}>
      {vm.periodIsArtists ? <div className="period-top-tabs ranking-tabs"><SegTabs items={vm.periodSortChips} /></div> : !vm.periodListOnly && <div className="ranking-tabs"><SegTabs items={vm.songViewTabs} /></div>}
    </div>
    {vm.periodIsHistory ? <RankHistoryPanel vm={vm} /> : <>
    {vm.periodRisingNote && <div className="note">{vm.periodRisingNote}</div>}
    {vm.periodIsArtists && vm.periodRisingNote ? <RisingArtistGroups groups={(vm.periodRisingGroups || []).map((g:Any)=>({...g,rows:g.rows.slice(0,listDisplayLimit(false,c?.p?.periodListSize))}))} emptyNote={vm.periodEmpty}/>
    : <ListSectionScope sectionKey="rankings.periodTop" songVariant="3"><div ref={containerRef} className={vm.periodIsArtists ? "artist-grid" : `card song-list${vm.periodListOnly?' period-home-song-list':''}`} style={{ marginTop: 12 }}>
      {!vm.periodRows.length && <EmptyState title="Chưa có kết quả" note={vm.periodEmpty} />}
      {vm.periodRows.slice(0,listDisplayLimit(false,c?.p?.periodListSize)).map((r: Any, k: number) => vm.periodIsArtists
        ? <ArtistListRow key={k} r={r} timeFirst={c.p.periodSort !== "Lượt" && c.p.periodSort !== "Điểm All time"} />
        : r.risingRank != null ? <RisingRow key={k} r={r} showListRank/> : <SongListRow key={k} r={r} showListRank={!vm.periodListOnly} twoLine={vm.periodListOnly} />)}
    </div></ListSectionScope>}
    {!vm.periodIsArtists&&!!lastfmRows(vm.periodRows.slice(0,listDisplayLimit(false,c?.p?.periodListSize))).length&&<LastfmScrobbleRefreshButton notify={c.ptoast} tracks={lastfmQueries(vm.periodRows.slice(0,listDisplayLimit(false,c?.p?.periodListSize)))}/>}
    {vm.periodIsArtists && !vm.periodRisingNote && <div className="note">* đang nghe nhiều · !!! top 10 từ 04/2024 nhưng gần đây ít nghe</div>}
    </>}
  </>;
}
