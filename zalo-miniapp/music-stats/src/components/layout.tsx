import {PlaylistManagementHost} from './playlist-management';
import {RandomFavoritePlay} from './random-favorite-play';
import {useListeningPlanMaintenance} from '@/components/listening-plan-maintenance';
import {memoryDiagnosticSnapshot} from '@/lib/memory-diagnostics';
import {AmbientArtwork} from './ambient-artwork';
import {readActiveMeterSession,playerDiagnostic} from '@/lib/player-diagnostics';
import {observeSongColumns,APP_SCROLL_OWNER_SELECTOR} from '@/lib/mac-song-columns';
import {screenView, rememberView, saveViews} from '@/lib/view-preferences';
import {sameViewModelInput} from '@/lib/view-model-input';
import {MetadataHelpProvider} from './metadata-help';
import {RankAttributionProvider} from './rank-attribution-sheet';
import {PanelErrorBoundary} from './panel-error-boundary';
import { ShortcutProvider } from './shortcuts';
import { useSheetMotion, useSheetSwipeDismiss } from './shortcut-sheet-controls';
import {PanePortalProvider, usePanePortalTarget} from './pane-portal';
import {useViewMotion,viewMotionKey} from './view-motion';
import { Fragment, Suspense, cloneElement, createRef, lazy, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { NavigationType, Routes as ReactRoutes, useNavigationType } from "react-router-dom";
import { CSSTransition, TransitionGroup } from "react-transition-group";
import { dow, vnToday, ymd } from '@/lib/fmt';
import { useAtom } from "jotai";
import { AnimationRoutes, App, Header, Icon, Page, Route, SnackbarProvider, ZMPRouter, useLocation, useNavigate, useParams } from "zmp-ui";
import { periodTopTitle, topPeriod } from "@/lib/period-top";
import { listDisplayLimit } from "@/lib/list-preferences";
import { BROWSER_PREVIEW, DESKTOP_SHELL, DESKTOP_WEB, IOS_APP, IPAD_CONTENT_LAYOUT, IPAD_LAYOUT, MAC_DESKTOP } from "@/config";
import { backDestinationLabel, backVisit, NAVIGATION_STORAGE_KEY, parsePersistedNavigation, parentPage, persistedNavigation, rememberParent, rememberVisit, type PageTarget, type VisitEntry } from "@/lib/navigation";
import { albumId, parseAlbumId } from '@/lib/albums';
import { longPress } from "@/lib/long-press";
import { lockTextSelection } from "@/lib/selection-lock";
import { subscribeSongVisibility } from '@/lib/song-visibility';
import { localLibraryRevision, ensureLocalLibrary, watchLocalLibraryChanges, refreshLocalLibraryOnForeground, subscribeLocalLibrary } from '@/lib/local-library';
import { subscribeAppForeground } from '@/lib/foreground';
import monoLogo from '@/assets/mono-logo-transparent.png';

import { ScreenApiScope, invalidate, refreshServerData, useApiRefresh, useServerUpdates } from "@/lib/api";
import { LIBREQ, startNativeLibraryChangeSync } from "@/lib/sync";
import { pathOf, Screen, TAB_ICONS, TAB_LABELS, TABS, tabOf, TITLE, uiAtom, UI, WEB_OVERVIEW_SCOPES } from "@/state";
import { buildVM, Ctx } from "@/vm";
import { EmptyState, LoadingView, ToastBanner } from "./ui";
import { FindSheet, ShareSheet } from "./sheets";
import { ArtistsAllScreen, BestAlbumsScreen, LovedPlaylistsScreen, NativeWidgetPlaylistPublisher, RecentScreen, PeriodTopScreen, OverviewScreen, RisingScreen, Top100Screen, TodayScreen, TrendScreen, TopPlaylistsAllTimeScreen, TopGenresScreen, GenreArtistsScreen } from "@/screens/main";
import { formatGenreTitle } from '@/lib/genre-covers';
import { ArtistScreen, ArtistSongsScreen, LibraryScreen, RulesScreen, SongScreen, UnmatchedScreen } from "@/screens/detail";

import { PlaylistsScreen, PlaylistScreen, SearchScreen, WidgetPlaylistDeepLink } from "@/screens/playlists";
import { NotificationsPopup, NotificationsScreen } from "@/screens/notifications";
import { loadNotifications, notificationDisplaySnapshot, subscribeNotifications } from "@/lib/notifications";

import { DesktopTodayScreen, DesktopOverviewScreen, DesktopTrendScreen, DesktopReleaseYearsScreen } from "@/screens/desktop";
import { DesktopNavigation, DesktopHeader, desktopPeriodTitle } from "./desktop-shell";
import { applyAmbientPlaylistPalette, NativeAppBackdrop, NativeMiniPlayer, NowPlayingScreen } from "./native-player";
import { CyclingModeHost, CyclingModeIcon, openCyclingMode } from "./cycling-mode";
import {DETAIL_AMBIENT_PREPARE_EVENT,detailAmbientSource} from '@/lib/detail-ambient';
import { publishNativePlayerSemanticTracks } from '@/lib/native-player-presentation';
import { nativePlayerSnapshot, setNativePlayerInteractionActive, subscribeNativePlayer } from '@/lib/native-player';
import { flushNativeCompletedPlays, nativeCompletedPlayRevision, subscribeNativeCompletedPlays } from '@/lib/native-play-sync';
import { WidgetPreviewScreen } from "@/screens/widget-preview";
import { subscribeAppearancePreferences } from '@/lib/appearance-preferences';
import { MAC_PLAYER_COLLAPSE_EVENT, MAC_PLAYER_EXPAND_EVENT } from './mac-trackpad-handler';
import { loadNativePlayerArtwork, refreshNativeCompletedPlaysInNativeApp } from '@/lib/ios-bridge';

import { useSwipeBack } from './swipe-back';
import { readInterfacePreferences, subscribeInterfacePreferences } from '@/lib/interface-preferences';
import { readFeatureFlags, subscribeFeatureFlags } from '@/lib/feature-flags';
import { startLocalStatsSync } from '@/lib/local-stats-sync';

const LazyAlbumScreen = lazy(() => import('@/screens/album').then(m => ({ default: m.AlbumScreen })));
function AlbumRouteScreen(props: any) {
  return (
    <PanelErrorBoundary label="Album" resetKey={props?.c?.id || 'album'}>
      <Suspense fallback={<LoadingView />}>
        <LazyAlbumScreen {...props} />
      </Suspense>
    </PanelErrorBoundary>
  );
}
const LazyDayReplayScreen = lazy(() => import('@/screens/day-replay').then(m => ({ default: m.DayReplayScreen })));
function DayReplayRouteScreen(props: any) {
  return (
    <PanelErrorBoundary label="Phiên nghe" resetKey={props?.c?.id || 'dayReplay'}>
      <Suspense fallback={<LoadingView />}>
        <LazyDayReplayScreen {...props} />
      </Suspense>
    </PanelErrorBoundary>
  );
}
const LazyReleasesScreen = lazy(() => import('@/screens/discovery').then(m => ({ default: m.ReleasesScreen })));
function ReleasesRouteScreen(props: any) {
  return (
    <PanelErrorBoundary label="Phát hành" resetKey={props?.c?.screen || 'releases'}>
      <Suspense fallback={<LoadingView />}>
        <LazyReleasesScreen {...props} />
      </Suspense>
    </PanelErrorBoundary>
  );
}
const LazyInsightsScreen = lazy(() => import('@/screens/insights'));
function InsightsRouteScreen(props: any) {
  return (
    <PanelErrorBoundary label="Insights" resetKey={props?.c?.id || 'insights'}>
      <Suspense fallback={<LoadingView />}>
        <LazyInsightsScreen {...props} />
      </Suspense>
    </PanelErrorBoundary>
  );
}
const LazyMemoriesScreen = lazy(() => import('@/screens/memories'));
function MemoriesRouteScreen(props: any) {
  return (
    <PanelErrorBoundary label="Ký ức" resetKey={props?.c?.id || 'memories'}>
      <Suspense fallback={<LoadingView />}>
        <LazyMemoriesScreen {...props} />
      </Suspense>
    </PanelErrorBoundary>
  );
}

const SCREENS: Record<Screen, (x: any) => JSX.Element> = {
  album: AlbumRouteScreen, recent: RecentScreen, reconciliation: RecentScreen, dayReplay: DayReplayRouteScreen, insights: InsightsRouteScreen, memories: MemoriesRouteScreen, playlists: PlaylistsScreen, playlist: PlaylistScreen, search: SearchScreen, topPlaylistsAllTime: TopPlaylistsAllTimeScreen, topGenres: TopGenresScreen, genreArtists: GenreArtistsScreen,
  periodTop: PeriodTopScreen, today: TodayScreen, bestAlbums: BestAlbumsScreen, lovedPlaylists: LovedPlaylistsScreen, top100: Top100Screen, artistsAll: ArtistsAllScreen, trend: TrendScreen,
  overview: OverviewScreen, releases: ReleasesRouteScreen, settings: LibraryScreen, library: LibraryScreen, unmatched: UnmatchedScreen, rules: RulesScreen, rising: RisingScreen, song: SongScreen, artist: ArtistScreen, artistSongs: ArtistSongsScreen,
  notifications: NotificationsScreen, releaseYears: DesktopReleaseYearsScreen,
  trendMonth: TrendScreen, trendYear: TrendScreen, savedReleases: ReleasesRouteScreen,
  player: NowPlayingScreen,
  widgetPreview: WidgetPreviewScreen,
  overviewLastMonth: DesktopOverviewScreen, overviewThisMonth: DesktopOverviewScreen,
  overviewThisYear: DesktopOverviewScreen, overviewAllTime: DesktopOverviewScreen,
};

const ROUTES: [string, Screen][] = [
  ["/trend", "trend"], ["/trend-month", "trendMonth"], ["/trend-year", "trendYear"], ["/overview", "overview"], ["/releases", "releases"], ["/saved-releases", "savedReleases"], ["/settings", "settings"], ["/library", "settings"],
  ["/notifications", "notifications"], ["/search", "search"],
  ["/recent", "recent"], ["/reconciliation", "recent"], ["/day-replay", "dayReplay"], ["/day-replay/:id", "dayReplay"], ["/insights", "insights"], ["/insights/:id", "insights"], ["/memories", "memories"], ["/best-albums", "bestAlbums"], ["/loved-playlists", "lovedPlaylists"], ["/playlists", "playlists"], ["/playlists/:id", "playlists"], ["/playlist/:id", "playlist"], ["/top-playlists", "topPlaylistsAllTime"], ["/top-playlists-all-time", "topPlaylistsAllTime"], ["/top-genres", "topGenres"], ["/genre/:id", "genreArtists"], ["/genre/*", "genreArtists"],
  ["/period-top/:id", "periodTop"], ["/top100", "top100"], ["/artists", "artistsAll"], ["/unmatched", "unmatched"], ["/rules", "rules"], ["/rising", "rising"], ["/album/:id", "album"], ["/song/:id", "song"], ["/artist/:id", "artist"], ["/artist-songs/:id", "artistSongs"],
  ["/", "today"],
];

if (IOS_APP || BROWSER_PREVIEW) ROUTES.push(["/player", "player"]);
if (BROWSER_PREVIEW) ROUTES.push(["/widget-preview", "widgetPreview"]);
if (MAC_DESKTOP) ROUTES.push(["/mac.html", "today"], ["/mac", "today"]);

if (DESKTOP_SHELL) ROUTES.push(["/release-years", "releaseYears"],
  ["/last-month", "overviewLastMonth"], ["/this-month", "overviewThisMonth"],
  ["/this-year", "overviewThisYear"], ["/all-time", "overviewAllTime"]);

const screenOf = (pathname: string): Screen => {
  const seg = pathname.split("/")[1] || "";
  const hit = ROUTES.find(([path]) => path.split("/")[1] === seg);
  return hit ? hit[1] : "today";
};
const SHORT_WEEKDAYS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const WEB_TOP_LIMITS={songs:100,albums:24,artists:32,playlists:24};
const MAC_TOP_PLAYLIST_LIMIT=18;
const MOBILE_TOP_PLAYLIST_LIMIT=20;
let iosBackwardRouteTimer:ReturnType<typeof setTimeout>|undefined;
function markIOSBackwardRoute() {
  if(!IOS_APP)return;
  document.body.dataset.routeDirection='backward';
  clearTimeout(iosBackwardRouteTimer);
  iosBackwardRouteTimer=setTimeout(()=>{
    delete document.body.dataset.routeDirection;
    iosBackwardRouteTimer=undefined;
  },520);
}

function MacBalancedSongColumns() {
  useEffect(()=>{
    if(!MAC_DESKTOP)return;
    const root=document.querySelector<HTMLElement>('.mac-ipad-content');
    if(!root)return;
    return observeSongColumns(root);
  },[]);
  return null;
}

type DetailArtworkSnapshot={routeKey:string;source:string};
let macDetailArtworkSnapshot:DetailArtworkSnapshot={routeKey:'',source:''};
let pendingDetailArtwork:{source:string;at:number}|undefined;
const macDetailArtworkSubscribers=new Set<()=>void>();
const publishMacDetailArtwork=(routeKey:string,source:string)=>{
  if(macDetailArtworkSnapshot.routeKey===routeKey&&macDetailArtworkSnapshot.source===source)return;
  macDetailArtworkSnapshot={routeKey,source};
  macDetailArtworkSubscribers.forEach(notify=>notify());
};
const subscribeMacDetailArtwork=(notify:()=>void)=>{
  macDetailArtworkSubscribers.add(notify);
  return()=>{macDetailArtworkSubscribers.delete(notify);};
};
const rememberPendingDetailArtwork=(source:string)=>{
  if(source)pendingDetailArtwork={source,at:Date.now()};
};
const consumePendingDetailArtwork=()=>{
  const pending=pendingDetailArtwork;
  pendingDetailArtwork=undefined;
  return pending&&Date.now()-pending.at<1800?pending.source:'';
};
const nativeNowPlayingAlbumId=()=>{
  const nowPlaying=nativePlayerSnapshot().state?.nowPlaying;
  return nowPlaying?.album?albumId(nowPlaying.subtitle,nowPlaying.album):'';
};
const isNowPlayingAlbumRoute=(id:string|null)=>{
  const album=parseAlbumId(id);
  return !!album&&!!nativeNowPlayingAlbumId()&&albumId(album.artist,album.title)===nativeNowPlayingAlbumId();
};

function DetailArtworkNavigationPreloader() {
  useEffect(()=>{
    if(!IOS_APP&&!MAC_DESKTOP&&!BROWSER_PREVIEW)return;
    const remember=(event:globalThis.PointerEvent)=>{
      const target=event.target instanceof Element?event.target:null;
      const trigger=target?.closest<HTMLElement>('[aria-label^="Mở album:"]');
      const image=trigger?.querySelector<HTMLImageElement>('img');
      if(image?.currentSrc||image?.src)rememberPendingDetailArtwork(image.currentSrc||image.src);
    };
    const prepare=(event:Event)=>{
      const detail=(event as CustomEvent<{routeKey?:string;source?:string}>).detail;
      const routeKey=String(detail?.routeKey || '');
      const source=String(detail?.source || '');
      if(!routeKey||!source)return;
      rememberPendingDetailArtwork(source);
      publishMacDetailArtwork(routeKey,source);
    };
    document.addEventListener('pointerdown',remember,true);
    window.addEventListener(DETAIL_AMBIENT_PREPARE_EVENT,prepare);
    return()=>{
      document.removeEventListener('pointerdown',remember,true);
      window.removeEventListener(DETAIL_AMBIENT_PREPARE_EVENT,prepare);
    };
  },[]);
  return null;
}

function MacDetailArtworkSource({screen,vm,routeKey}:{screen:Screen;vm:any;routeKey:string}) {
  const activePath=useLocation().pathname;
  const isActiveRoute=activePath===routeKey;
  const nowPlayingAlbumId=useSyncExternalStore(subscribeNativePlayer,nativeNowPlayingAlbumId,nativeNowPlayingAlbumId);
  const openedAlbumId=screen==='album'&&vm?.album?albumId(vm.album.artist,vm.album.title):'';
  // iPhone deliberately reuses the persistent player theme for the album that
  // owns the current track. On Mac every album/artist detail owns its backdrop:
  // the native player snapshot can arrive after navigation and must not erase
  // an already-painted detail backdrop.
  const usesPlayerTheme=IOS_APP&&!!openedAlbumId&&openedAlbumId===nowPlayingAlbumId;
  const source=usesPlayerTheme?'':detailAmbientSource(screen,vm);
  useLayoutEffect(()=>{
    if(!IOS_APP&&!MAC_DESKTOP)return;
    if(screen!=='album'&&screen!=='artist')return;
    // TransitionGroup keeps the outgoing page mounted briefly. Only the page
    // matching the current location may mutate the shared detail backdrop.
    if(!isActiveRoute)return;
    // Opening the album that owns the current track must keep the persistent
    // player theme untouched. A second copy of the same artwork would also
    // stack another dimming layer and make the page visibly darker.
    if(usesPlayerTheme){
      publishMacDetailArtwork(routeKey,'');
      return;
    }
    // Route identity changes before the detail payload is ready. Clear the
    // previous route synchronously so Album B can never paint Album A's image.
    // Keep a matching image prepared from the tapped album tile: it is already
    // decoded and lets the background transition start on the first route frame.
    if(macDetailArtworkSnapshot.routeKey!==routeKey)publishMacDetailArtwork(routeKey,'');
  },[isActiveRoute,routeKey,screen,usesPlayerTheme]);
  useEffect(()=>{
    if(!IOS_APP&&!MAC_DESKTOP)return;
    if(!isActiveRoute||usesPlayerTheme||(screen!=='album'&&screen!=='artist')||vm?.isLoading||!source)return;
    const commit=()=>{
      if(window.location.pathname===routeKey)publishMacDetailArtwork(routeKey,source);
    };
    // The cover may come from a cache or a server that does not permit an
    // anonymous CORS preload. The visible cover can still render normally, so
    // publish it immediately and let the backdrop image own its loading.
    commit();
  },[isActiveRoute,routeKey,screen,source,usesPlayerTheme,vm?.isLoading]);
  return null;
}

function MacDetailArtworkBackdrop({active,detailKey='',className=''}:{active:boolean;detailKey?:string;className?:string}) {
  const snapshot=useSyncExternalStore(subscribeMacDetailArtwork,()=>macDetailArtworkSnapshot,()=>macDetailArtworkSnapshot);
  const source=active&&snapshot.routeKey===detailKey?snapshot.source:'';
  const [layers,setLayers]=useState<{current:string;previous:string}>(()=>({current:active?source:'',previous:''}));
  useLayoutEffect(()=>{
    if(!MAC_DESKTOP&&!IOS_APP&&!BROWSER_PREVIEW)return;
    if(active&&!source){
      // A detail route without its decoded image uses the persistent player
      // theme. Never retain artwork belonging to a different route.
      setLayers(value=>!value.current&&!value.previous?value:{current:'',previous:''});
      return;
    }
    const next=active?source:'';
    setLayers(value=>value.current===next?value:{current:next,previous:value.current || value.previous});
  },[active,detailKey,source]);
  useEffect(()=>{
    if(!layers.previous)return;
    const timer=window.setTimeout(()=>setLayers(value=>value.previous?{...value,previous:''}:value),2300);
    return()=>window.clearTimeout(timer);
  },[layers.previous]);
  if(!MAC_DESKTOP&&!IOS_APP&&!BROWSER_PREVIEW)return null;
  if(!layers.current&&!layers.previous)return null;
  const showingCurrent=active&&!!source&&layers.current===source;
  return <div className={`mac-detail-artwork-backdrop${showingCurrent?' is-active':' is-leaving'}${className?` ${className}`:''}`} aria-hidden="true">
    {layers.previous&&<AmbientArtwork key={`previous:${layers.previous}`} className="is-exiting" src={layers.previous} alt="" decoding="async"/>}
    {layers.current&&<AmbientArtwork key={`current:${layers.current}`} className={showingCurrent?'is-entering':'is-exiting'} src={layers.current} alt="" decoding="async" onArtworkLoad={image=>applyAmbientPlaylistPalette(image)}/>}
  </div>;
}

function MacWindowBackdrops({screen,id}:{screen:Screen;id:string|null}) {
  const detail=screen==='album'||screen==='artist'||screen==='playlist';
  return <><NativeAppBackdrop className="mac-window-ambient-backdrop"/>
    <MacDetailArtworkBackdrop active={detail} detailKey={detail?pathOf(screen,id):''} className="mac-window-detail-backdrop"/></>;
}
function routeScrollPage(screen:Screen,path=window.location.pathname):HTMLElement|null {
  const pages=document.querySelectorAll<HTMLElement>(`.screen-${screen}.sc.zaui-page`);
  return Array.from(pages).find(page=>page.dataset.routeKey===path) || null;
}
const topLimit = (kind:keyof typeof WEB_TOP_LIMITS, preference:unknown) => kind==='playlists'
  ? MAC_DESKTOP ? MAC_TOP_PLAYLIST_LIMIT : DESKTOP_WEB ? WEB_TOP_LIMITS.playlists : MOBILE_TOP_PLAYLIST_LIMIT
  : kind==='songs' || DESKTOP_WEB ? WEB_TOP_LIMITS[kind] : listDisplayLimit(false,preference);
const topShortcuts = (preference:unknown):QuickShortcut[] => [
  {label:`Top ${topLimit('songs',preference)} bài`,sub:'All time',screen:'top100',icon:'♪'},
  {label:`Top ${topLimit('albums',preference)} Albums`,sub:'All time',screen:'periodTop',id:'albums~all',icon:'□'},
  {label:`Top ${topLimit('artists',preference)} nghệ sĩ`,sub:'All time',screen:'artistsAll',icon:'◉'},
  {label:`Top ${topLimit('playlists',preference)} Playlist`,sub:'All time',screen:'topPlaylistsAllTime',icon:'▦'},
  {label:'Top 12 Genre',sub:'All time',screen:'topGenres',icon:'◈'},
];
const TREND_SHORTCUTS: QuickShortcut[] = [
  {label:'Đang lên hạng',sub:'Diễn biến',screen:'trend',view:{trendMode:'rising'},icon:'↗'},
  {label:'Tháng trước',sub:'Tổng quan',screen:'trend',view:{trendMode:'Tháng trước'},icon:'T-1'},
  {label:'Tháng này',sub:'Tổng quan',screen:'trend',view:{trendMode:'Tháng'},icon:'T'},
  {label:'Năm nay',sub:'Tổng quan',screen:'trend',view:{trendMode:'Năm'},icon:'Y'},
];
const RELEASE_SHORTCUTS: QuickShortcut[] = [
  {label:'Mới phát hành',sub:'90 ngày gần đây',screen:'releases',view:{releaseMode:'recent'},icon:'↺'},
  {label:'Sắp ra mắt',sub:'12 tháng tới',screen:'releases',view:{releaseMode:'upcoming'},icon:'○'},
  {label:'Cài đặt',sub:'Nguồn phát hành',screen:'releases',view:{releaseMode:'settings'},icon:'⚙'},
];
type QuickShortcut = {label:string;sub:string;screen:Screen;id?:string;icon:string;view?:Partial<UI>};

function AppScrollPerformanceGuard() {
  useEffect(() => {
    if (!IOS_APP && !BROWSER_PREVIEW && !MAC_DESKTOP) return;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      delete document.body.dataset.appScrolling;
      setNativePlayerInteractionActive(false);
      window.dispatchEvent(new Event('native-player-scroll-idle'));
    };
    const markActive = () => {
      if (document.body.dataset.appScrolling !== 'true') document.body.dataset.appScrolling = 'true';
      setNativePlayerInteractionActive(true);
      clearTimeout(idleTimer);
      idleTimer = setTimeout(finish, 300);
    };
    const onScroll = (event: Event) => {
      if (event.target instanceof Element && event.target.matches(APP_SCROLL_OWNER_SELECTOR)) markActive();
    };
    const onTouch = (event: TouchEvent) => {
      // Give the tap's feedback and the first drag frame time to paint, even
      // before WebKit dispatches the first scroll notification.
      if (event.target instanceof Element && event.target.closest(APP_SCROLL_OWNER_SELECTOR)) markActive();
    };
    document.addEventListener('scroll', onScroll, true);
    if(IOS_APP)for(const type of ['touchstart','touchmove'] as const)
      document.addEventListener(type,onTouch,{capture:true,passive:true});
    return () => {
      document.removeEventListener('scroll', onScroll, true);
      if(IOS_APP)for(const type of ['touchstart','touchmove'] as const)
        document.removeEventListener(type,onTouch,true);
      clearTimeout(idleTimer);
      finish();
    };
  }, []);
  return null;
}

// Điều hướng + trạng thái dùng chung cho mọi màn.
function useCtx(screen: Screen, id: string | null): Ctx {
  const [stored, setP] = useAtom(uiAtom);
  const key=pathOf(screen,id);
  const p=screenView(stored,key);
  if(p.rankFocus && ((screen==='top100' && p.rankFocus.kind==='song') || (screen==='artistsAll' && p.rankFocus.kind==='artist')))Object.assign(p,{filter:"Tất cả",artistFilter:"Tất cả",songView:"Danh sách",sort:"Giờ nghe"});
  const navigate = useNavigate();
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  return {
    p, screen, id,
    set: (fn) => setP((q: UI) => {
      const patch=fn(screenView(q,key));
      const views=rememberView(q.views,key,patch);
      if(views!==q.views)saveViews(views);
      const changedView=Object.keys(patch).some(k=>["sort","filter","artistFilter","songView"].includes(k));
      return {...q,...patch,views,...(changedView?{rankFocus:undefined}:{})};
    }),
    go: (s, sid = null, view) => {
      if (s === screen && sid === id && !view) return;
      const targetKey=pathOf(s,sid);
      const leaving=routeScrollPage(screen,pathOf(screen,id));
      if(leaving)window.dispatchEvent(new CustomEvent('stats-route-leaving',{detail:{path:pathOf(screen,id),top:leaving.scrollTop}}));
      if(IOS_APP&&s==='album'){
        const prepared=consumePendingDetailArtwork();
        if(IOS_APP&&isNowPlayingAlbumRoute(sid))publishMacDetailArtwork(targetKey,'');
        else if(prepared)publishMacDetailArtwork(targetKey,prepared);
      }else pendingDetailArtwork=undefined;
      setP(q => {
        const views=view ? rememberView(q.views,targetKey,view) : q.views;
        if(view)saveViews(views);
        return { ...q, ...(s==='song'?{songDetailOrigin:undefined}:{}), ...(s==='playlists'?{playlistMode:null}:{}), ...view, albumFullId: s==='album' ? view?.albumFullId : undefined, artistAppleAutoOpen: view?.artistAppleAutoOpen || "", views, pageParents: rememberParent({ screen, id }, { screen: s, id: sid }, q.tab, q.pageParents) };
      });
      navigate(pathOf(s, sid));
    },
    goTab: (screen) => {
      const k = TABS.indexOf(screen);
      setP((q) => ({ ...q, tab: k }));
      navigate(pathOf(TABS[k]), { replace: true, animate: screen === 'today', direction: 'backward' });
    },
    back: () => {
      const parent=parentPage({screen,id},stored.tab,stored.pageParents);
      markIOSBackwardRoute();
      navigate(pathOf(parent.screen,parent.id), { replace: true, direction: 'backward' });
    },
    later: (ms, fn) => { timers.current.push(setTimeout(fn, ms)); },
    ptoast: (msg) => {
      setP((q) => ({ ...q, ptoast: msg }));
      setTimeout(() => setP((q) => (q.ptoast === msg ? { ...q, ptoast: "" } : q)), 2600);
    },
  };
}

const ScreenPage=memo(function ScreenPage({ screen }: { screen: Screen }) {
  const params = useParams();
  const readView=useApiRefresh(IOS_APP && screen === "today",screen);
  const [appearanceRevision,setAppearanceRevision]=useState(0);
  useEffect(()=>subscribeAppearancePreferences(()=>setAppearanceRevision(value=>value+1)),[]);
  const [songVisibilityRevision,setSongVisibilityRevision]=useState(0);
  useEffect(()=>{
    const closeMenus=(event:Event)=>{
      if((event.target as Element|null)?.closest?.('.playlist-sort-menu'))return;
      document.querySelectorAll<HTMLElement>('.playlist-sort-menu[open]').forEach(menu=>menu.removeAttribute('open'));
    };
    document.addEventListener('pointerdown',closeMenus,true);
    return()=>document.removeEventListener('pointerdown',closeMenus,true);
  },[]);
  useEffect(()=>subscribeSongVisibility(()=>setSongVisibilityRevision(value=>value+1)),[]);
  const [localLibraryVersion,setLocalLibraryVersion]=useState(localLibraryRevision);
  useEffect(()=>{
    const unsubscribe=subscribeLocalLibrary(()=>setLocalLibraryVersion(localLibraryRevision()));
    return ()=>{unsubscribe();};
  },[]);
  const nativePlayRevision=useSyncExternalStore(
    subscribeNativeCompletedPlays,
    nativeCompletedPlayRevision,
    nativeCompletedPlayRevision,
  );
  const c = useCtx(screen, params.id ?? null);
  const latestContext=useRef(c);latestContext.current=c;
  const modelInput=useRef(c.p);
  if(!sameViewModelInput(modelInput.current,c.p))modelInput.current=c.p;
  // Cached view callbacks must still act on the current navigation/UI context.
  const actions=useMemo<Pick<Ctx,'set'|'go'|'goTab'|'back'|'later'|'ptoast'>>(()=>({
    set:fn=>latestContext.current.set(fn),
    go:(screen,id,view)=>latestContext.current.go(screen,id,view),
    goTab:screen=>latestContext.current.goTab(screen),
    back:()=>latestContext.current.back(),
    later:(ms,fn)=>latestContext.current.later(ms,fn),
    ptoast:message=>latestContext.current.ptoast(message),
  }),[]);
  const fixedScope=DESKTOP_SHELL ? WEB_OVERVIEW_SCOPES[screen] : undefined;
  const trendMode = screen === "trendMonth" ? "Tháng" : screen === "trendYear" ? "Năm" : c.p.trendMode;
  const trendScope = !DESKTOP_WEB && (screen === "trend" || screen === "trendMonth" || screen === "trendYear") && trendMode !== "rising" ? trendMode : "";
  const mobileOverviewScope = !DESKTOP_WEB && screen === "overview" ? "All time" : "";
  const standalone = screen === 'notifications' || screen === 'player' || screen === 'widgetPreview' || screen === 'search';
  const vm=useMemo(()=>screen==='search' ? null : readView(()=>{
    const modelContext={...c,...actions,p:modelInput.current};
    const dataScreen = screen === "trendMonth" || screen === "trendYear" ? "trend"
      : screen === "savedReleases" ? "releases"
      : screen === "bestAlbums" || screen === "lovedPlaylists" ? "today"
      : screen;
    const dataContext = {...modelContext, screen: dataScreen as Screen, p: {
      ...modelContext.p,
      ...(screen === "trendMonth" ? { scope: "Tháng", trendMode: "Tháng" as const } : {}),
      ...(screen === "trendYear" ? { scope: "Năm", trendMode: "Năm" as const } : {}),
    }};
    return screen==='widgetPreview'?buildVM({...modelContext,screen:'today'})
      : screen==='artistSongs'?buildVM({...modelContext,screen:'artist'})
      : standalone?null:buildVM(fixedScope?{...modelContext,screen:'overview',p:{...modelContext.p,scope:fixedScope}}
        :trendScope?{...dataContext,screen:'overview',id:`trend~${dataContext.p.trendAsOf}`,p:{...dataContext.p,scope:trendScope}}
        :mobileOverviewScope?{...dataContext,p:{...dataContext.p,scope:mobileOverviewScope}}:dataContext);
  }),[screen,c.id,modelInput.current,readView.revision,songVisibilityRevision,localLibraryVersion,nativePlayRevision,appearanceRevision]);
  const View = DESKTOP_WEB ? ({today: DesktopTodayScreen, overview: DesktopOverviewScreen, trend: DesktopTrendScreen, trendMonth: DesktopTrendScreen, trendYear: DesktopTrendScreen}[screen] || SCREENS[screen]) : SCREENS[screen];
  useEffect(() => {
    if (screen !== "settings") return;
    LIBREQ.screenOpen = true;
    return () => { LIBREQ.screenOpen = false; };
  }, [screen]);
  const cachedVm=useRef<{key:string;vm:any}>();
  const viewKey=pathOf(screen,c.id);
  if(vm && !vm.isLoading && !vm.unavailable)cachedVm.current={key:viewKey,vm};
  const shownVm=vm?.isLoading && cachedVm.current?.key===viewKey ? cachedVm.current.vm : vm;
  useListeningPlanMaintenance(shownVm?.nowPlayingLibrary?.length?shownVm.nowPlayingLibrary:shownVm?.playlistLibrary);
  useEffect(()=>publishNativePlayerSemanticTracks(shownVm?.nowPlayingLibrary, true),[shownVm?.nowPlayingLibrary]);
  const content=useViewMotion(viewMotionKey(c.p,!!shownVm?.isLoading),!standalone);
  const ambientScreen=screen!=='player'&&screen!=='widgetPreview';
  return (
    <ScreenApiScope.Provider value={screen}><MetadataHelpProvider screenKey={viewKey}><RankAttributionProvider screenKey={viewKey} c={c}><ShortcutProvider c={c} vm={shownVm}><Page key={viewKey} data-route-key={viewKey} className={`sc screen-${screen}`} hideScrollbar name={viewKey} restoreScroll={false}>
      {(IOS_APP||MAC_DESKTOP)&&<MacDetailArtworkSource screen={screen} vm={shownVm} routeKey={viewKey}/>}
      <div ref={content} className="screen-foreground">
      {!MAC_DESKTOP&&BROWSER_PREVIEW&&ambientScreen&&<><NativeAppBackdrop/><MacDetailArtworkBackdrop active={screen==='album'||screen==='artist'||screen==='playlist'} detailKey={screen==='album'||screen==='artist'||screen==='playlist'?pathOf(screen,c.id):''} className="ios-content-detail-backdrop"/></>}
      {standalone ? <View c={c} vm={shownVm || {}} /> : <>
      {shownVm!.isLoading ? <LoadingView /> : shownVm!.unavailable ? (
        <EmptyState title="Chưa có dữ liệu" note={shownVm!.unavailable}
          action={{ label: "Thử lại", onTap: () => invalidate(() => true) }} />
      ) : <View vm={shownVm!} c={c} />}
      {!shownVm!.isLoading && !shownVm!.unavailable && (screen === "song" || screen === "artist") && <ShareSheet vm={shownVm!} c={c} />}
      {!shownVm!.isLoading && !shownVm!.unavailable && (screen === "settings" || screen === "library" || screen === "unmatched") && <FindSheet vm={shownVm!} c={c} />}
      </>}
      </div>
    </Page></ShortcutProvider></RankAttributionProvider></MetadataHelpProvider></ScreenApiScope.Provider>
  );
});

function IOSScreenRoute({screen}:{screen:Screen}) {
  // Page scroll is keyed by the full route. A new detail still starts at zero,
  // while a section resume can return to the exact child and position.
  return <ScreenPage screen={screen}/>;
}

// zmp-ui's AnimationRoutes intentionally disables animation as soon as it
// detects an iOS edge swipe. The app owns that gesture, so retain the same CSS
// transition contract without the library's competing touch listener.
function IOSAnimationRoutes({children}:{children:ReactNode}) {
  const location=useLocation();
  const navigationType=useNavigationType();
  const direction=document.body.dataset.routeDirection==='backward'||navigationType===NavigationType.Pop?'backward':'forward';
  const nodeRefs=useRef<Record<string,RefObject<HTMLDivElement>>>({});
  const routeKey=location.pathname;
  if(!nodeRefs.current[routeKey])nodeRefs.current[routeKey]=createRef<HTMLDivElement>();
  const nodeRef=nodeRefs.current[routeKey];
  return <TransitionGroup className="zaui-routes" childFactory={child=>cloneElement(child,{classNames:`zaui-routes-${direction}`,timeout:400})}>
    <CSSTransition key={routeKey} nodeRef={nodeRef} timeout={400} classNames={`zaui-routes-${direction}`} unmountOnExit>
      <div ref={nodeRef} className="zaui-routes-item"><ReactRoutes location={location}>{children}</ReactRoutes></div>
    </CSSTransition>
  </TransitionGroup>;
}

const NativeWidgetPlaylistData=memo(function NativeWidgetPlaylistData({getContext}:{getContext:()=>Ctx}) {
  const readView=useApiRefresh();
  const vm=readView(()=>buildVM({...getContext(),screen:'today',id:null}));
  return <NativeWidgetPlaylistPublisher vm={vm}/>;
});

type IPadLeftScreen = 'playlists' | 'playlist' | 'player';
type IPadLeftTarget = {screen:IPadLeftScreen;id:string|null};
const IPAD_LEFT_SCREENS = new Set<Screen>(['playlists','playlist','player']);
const IPAD_LEFT_ROUTE_SCREENS = new Set<Screen>(['playlists','player']);
const isIPadLeftScreen = (screen:Screen):screen is IPadLeftScreen => IPAD_LEFT_SCREENS.has(screen);
const openIPadLeft = (screen:IPadLeftScreen,id:string|null=null) => {
  window.dispatchEvent(new CustomEvent<IPadLeftTarget>('ipad-left-open',{detail:{screen,id}}));
};

function IPadLeftPane({notify}:{notify:(message:string)=>void}) {
  const initialLocation=useLocation();
  const initialScreen=screenOf(initialLocation.pathname);
  const initialId=decodeURIComponent(initialLocation.pathname.split('/').slice(2).join('/')) || null;
  const [stack,setStack]=useState<IPadLeftTarget[]>(()=>initialScreen==='playlists'
    ? [{screen:'playlists',id:initialId}]
    : [{screen:'playlists',id:null},{screen:'player',id:null}]);
  const [portalTarget,setPortalTarget]=useState<HTMLDivElement|null>(null);
  const target=stack[stack.length-1];
  const base=useCtx(target.screen,target.id);
  const readView=useApiRefresh();
  const open=useCallback((next:IPadLeftTarget,replace=false)=>{
    setStack(current=>{
      if(next.screen==='playlists'&&!next.id)return [{screen:'playlists',id:null}];
      if(replace)return [...current.slice(0,-1),next];
      const previous=current[current.length-1];
      if(previous.screen===next.screen&&previous.id===next.id)return current;
      return [...current,next];
    });
  },[]);
  useEffect(()=>{
    const handle=(event:Event)=>{
      const detail=(event as CustomEvent<IPadLeftTarget>).detail;
      if(detail&&isIPadLeftScreen(detail.screen))open({screen:detail.screen,id:detail.id??null});
    };
    window.addEventListener('ipad-left-open',handle);
    return()=>window.removeEventListener('ipad-left-open',handle);
  },[open]);
  const c:Ctx={...base,screen:target.screen,id:target.id,
    go:(screen,id,view)=>{
      if(isIPadLeftScreen(screen))return open({screen,id:id??null});
      base.go(screen,id,view);
    },
    goTab:screen=>isIPadLeftScreen(screen)?open({screen,id:null}):base.goTab(screen),
    back:()=>setStack(current=>current.length>1?current.slice(0,-1):current),
  };
  const vm=readView(()=>target.screen==='playlists'||target.screen==='playlist'?buildVM(c):null);
  const paneVm=(vm||{}) as ReturnType<typeof buildVM>;
  const title=target.screen==='playlist'?'Playlist':TITLE[target.screen];
  const content=target.screen==='player'
    ? <NowPlayingScreen c={c} onClose={()=>open({screen:'playlists',id:null})}/>
    : vm?.isLoading
        ? <LoadingView/>
        : vm?.unavailable
          ? <EmptyState title="Chưa có dữ liệu" note={vm.unavailable} action={{label:'Thử lại',onTap:()=>invalidate(()=>true)}}/>
          : target.screen==='playlist'
            ? <PlaylistScreen c={c} vm={paneVm}/>
            : <PlaylistsScreen c={c} vm={paneVm}/>;
  return <aside className={'ipad-left-pane mode-'+target.screen} aria-label="Playlist và trình phát">
    <PanePortalProvider target={portalTarget}>
    {target.screen!=='player'&&<header className="ipad-pane-header">
      <div className="ipad-pane-leading">
        {stack.length>1&&<button type="button" className="ipad-pane-back" onClick={c.back} aria-label="Quay lại">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>
        </button>}
      </div>
      <strong className="ell">{title}</strong>
    </header>}
    <MetadataHelpProvider screenKey={`ipad:${pathOf(target.screen,target.id)}`}><RankAttributionProvider screenKey={`ipad:${pathOf(target.screen,target.id)}`} c={c}><ShortcutProvider c={c} vm={vm||undefined}>
      <div className="ipad-pane-scroll">{content}</div>
      <NativeMiniPlayer hidden={target.screen==='player'} notify={notify} onOpenPlayer={()=>open({screen:'player',id:null})}/>
    </ShortcutProvider></RankAttributionProvider></MetadataHelpProvider>
    </PanePortalProvider>
    <div ref={setPortalTarget} className="ipad-pane-portals"/>
  </aside>;
}

const MAC_PLAYER_COLLAPSED_KEY='music-stats:mac-player-collapsed';

function MacPlayerToggleCover({id,title}:{id:string;title:string}) {
  const [source,setSource]=useState('');
  useEffect(()=>{
    let active=true;
    setSource('');
    void loadNativePlayerArtwork(id,false,96).then(value=>{if(active)setSource(value);});
    return()=>{active=false;};
  },[id]);
  const initials=title.split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join('').toUpperCase();
  return <span className="mac-player-toggle-cover" aria-hidden="true">
    <span>{initials||'♪'}</span>
    {source&&<img src={source} alt="" draggable={false} onError={()=>setSource('')}/>}
  </span>;
}

let cachedMacPaneTrack: { persistentID: string; title: string } = { persistentID: '', title: '' };
function macPaneTrackSnapshot() {
  const now = nativePlayerSnapshot().state?.nowPlaying;
  const persistentID = String(now?.persistentID || '');
  const title = String(now?.title || '');
  if (cachedMacPaneTrack.persistentID === persistentID && cachedMacPaneTrack.title === title) return cachedMacPaneTrack;
  cachedMacPaneTrack = { persistentID, title };
  return cachedMacPaneTrack;
}

function MacNowPlayingPane({navigation}:{navigation:Ctx}) {
  const [portalTarget,setPortalTarget]=useState<HTMLDivElement|null>(null);
  const [collapsed,setCollapsed]=useState(()=>typeof window!=='undefined'&&window.localStorage.getItem(MAC_PLAYER_COLLAPSED_KEY)==='1');
  const [expanded,setExpanded]=useState(false);
  const nowPlaying=useSyncExternalStore(subscribeNativePlayer,macPaneTrackSnapshot,macPaneTrackSnapshot);
  const player=useCtx('player',null);
  const c:Ctx=useMemo(()=>({...player,go:navigation.go,goTab:navigation.goTab,back:navigation.back}),[player,navigation.go,navigation.goTab,navigation.back]);
  useEffect(()=>{
    document.body.classList.toggle('mac-player-collapsed',collapsed);
    document.body.classList.toggle('mac-player-expanded',expanded&&!collapsed);
    if(!collapsed)window.dispatchEvent(new Event(MAC_PLAYER_EXPAND_EVENT));
    window.localStorage.setItem(MAC_PLAYER_COLLAPSED_KEY,collapsed?'1':'0');
  },[collapsed,expanded]);
  useEffect(()=>{
    if(collapsed||expanded)return;
    let firstFrame=0;
    let secondFrame=0;
    let settleTimer=0;
    const alignCompactPlayer=()=>{
      const container=document.querySelector<HTMLElement>('.mac-now-playing-pane .native-player-scroll');
      if(!container)return;
      const currentHistoryHeading=container.querySelector<HTMLElement>('.mac-expanded-current-queue-history .mac-expanded-history-heading');
      const anchor=currentHistoryHeading||container.querySelector<HTMLElement>('.native-now-playing');
      if(!anchor)return;
      const topInset=Number.parseFloat(getComputedStyle(container).scrollPaddingTop)||0;
      const targetTop=anchor.getBoundingClientRect().top-container.getBoundingClientRect().top+container.scrollTop;
      container.scrollTop=Math.max(0,targetTop-topInset);
    };
    firstFrame=requestAnimationFrame(()=>{
      secondFrame=requestAnimationFrame(alignCompactPlayer);
    });
    settleTimer=window.setTimeout(alignCompactPlayer,320);
    return()=>{
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(secondFrame);
      window.clearTimeout(settleTimer);
    };
  },[collapsed,expanded]);
  useEffect(()=>{
    const collapse=()=>{setExpanded(false);setCollapsed(true);};
    const expand=(event:Event)=>{setCollapsed(false);const fullscreen=(event as CustomEvent).detail?.fullscreen;if(typeof fullscreen==='boolean'){setExpanded(fullscreen);}};
    const keydown=(event:globalThis.KeyboardEvent)=>{
      if(event.key==='Escape'&&expanded)setExpanded(false);
    };
    window.addEventListener(MAC_PLAYER_COLLAPSE_EVENT,collapse);
    window.addEventListener(MAC_PLAYER_EXPAND_EVENT,expand);
    window.addEventListener('keydown',keydown);
    return()=>{
      window.removeEventListener(MAC_PLAYER_COLLAPSE_EVENT,collapse);
      window.removeEventListener(MAC_PLAYER_EXPAND_EVENT,expand);
      window.removeEventListener('keydown',keydown);
    };
  },[expanded]);
  useEffect(()=>()=>{
    document.body.classList.remove('mac-player-collapsed','mac-player-expanded');
  },[]);
  return <>
    <aside className="ipad-left-pane mac-now-playing-pane mode-player" aria-label="Đang phát" aria-hidden={collapsed||undefined}>
      <PanePortalProvider target={portalTarget}>
        <MetadataHelpProvider screenKey="mac:/player"><RankAttributionProvider screenKey="mac:/player" c={c}><ShortcutProvider c={c}>
          <div className="ipad-pane-scroll"><NowPlayingScreen c={c} persistent/></div>
        </ShortcutProvider></RankAttributionProvider></MetadataHelpProvider>
      </PanePortalProvider>
      <div ref={setPortalTarget} className="ipad-pane-portals"/>
    </aside>
    <div className="mac-player-divider">
      {!collapsed&&<button type="button" className="mac-player-toggle mac-player-fullscreen"
        aria-label={expanded?'Thu nhỏ Now Playing':'Mở Now Playing toàn màn'}
        aria-description={expanded?'Thu nhỏ Now Playing':'Mở Now Playing toàn màn'} aria-pressed={expanded}
        onClick={()=>setExpanded(!expanded)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={expanded?'M3 9h6V3m12 12h-6v6':'M9 3H3v6m12 12h6v-6'}/></svg>
      </button>}
      <button type="button" className="mac-player-toggle" aria-label={collapsed?'Mở Đang phát':'Ẩn Now Playing'}
        aria-description={collapsed?'Mở Đang phát':'Ẩn Now Playing'} aria-expanded={!collapsed}
        onClick={()=>{setExpanded(false);setCollapsed(!collapsed);}}>
        {collapsed&&nowPlaying?.persistentID
          ?<MacPlayerToggleCover id={nowPlaying.persistentID} title={nowPlaying.title}/>
          :<svg viewBox="0 0 24 24" aria-hidden="true"><path d={collapsed?'m15 6-6 6 6 6':'m9 6 6 6-6 6'}/></svg>}
      </button>
    </div>
  </>;
}


function Shell() {
  useServerUpdates();
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(()=>{
    document.documentElement.dataset.statsRoute=location.pathname;
    playerDiagnostic('ui-route',{path:location.pathname});
    if(!IOS_APP)return;
    (window as any).__statsMemoryDiagnostics=memoryDiagnosticSnapshot;
    const timer=setTimeout(()=>playerDiagnostic('memory-route',{
      screen:location.pathname.split('/')[1]||'home',
      nodes:document.getElementsByTagName('*').length,images:document.images.length,
      caches:memoryDiagnosticSnapshot(),
    }),1500);
    return ()=>clearTimeout(timer);
  },[location.pathname]);
  useEffect(()=>{
    if(IOS_APP){
      const saved=readActiveMeterSession();
      playerDiagnostic('web-ui-mount',{path:location.pathname,recoverMeter:!!saved});
      if(saved&&location.pathname!=='/player')navigate('/player',{replace:true});
    }
  },[]);
  const navigationType=useNavigationType();
  const [p, setP] = useAtom(uiAtom);
  useEffect(() => startNativeLibraryChangeSync(patch => setP(q => ({...q, ...patch}))), [setP]);
  useEffect(() => startLocalStatsSync(), []);
  useEffect(() => {
    void ensureLocalLibrary();
    const stopLibraryChanges=watchLocalLibraryChanges();
    const refresh = () => refreshLocalLibraryOnForeground();
    const stopForeground=subscribeAppForeground(refresh,{deferMs:IOS_APP?1400:0,lane:'maintenance'});
    return ()=>{stopForeground();stopLibraryChanges();};
  }, []);
  const [quickMenu,setQuickMenu] = useState<Screen|null>(null);
  const [rightPortalTarget,setRightPortalTarget]=useState<HTMLDivElement|null>(null);
  const notifications=useSyncExternalStore(subscribeNotifications,notificationDisplaySnapshot,notificationDisplaySnapshot);
  const screen = screenOf(location.pathname);
  const immersive = (!IPAD_LAYOUT && !MAC_DESKTOP && screen === 'player') || screen === 'widgetPreview';
  const tabIdx = tabOf(screen);
  const isTab = tabIdx >= 0;
  const activeTab = isTab ? tabIdx : p.tab;
  const restoredNavigation=useRef(IOS_APP?(()=>{try{return parsePersistedNavigation(localStorage.getItem(NAVIGATION_STORAGE_KEY));}catch{return null;}})():null);
  const restoringPath=useRef(restoredNavigation.current&&restoredNavigation.current.current.page.screen!=='today'
    ?pathOf(restoredNavigation.current.current.page.screen,restoredNavigation.current.current.page.id):null);
  const visitHistory=useRef<VisitEntry[]>(restoredNavigation.current?.history || []);
  const previousRoute=useRef<PageTarget|null>(null);
  const leavingScroll=useRef<{path:string;top:number}|null>(null);
  const pendingHistoryBack=useRef<string|null>(null);
  const routeScroll=useRef<Record<string,number>>(restoredNavigation.current?{
    [pathOf(restoredNavigation.current.current.page.screen,restoredNavigation.current.current.page.id)]:restoredNavigation.current.current.scroll,
    ...Object.fromEntries(restoredNavigation.current.history.map(entry=>[pathOf(entry.page.screen,entry.page.id),entry.scroll])),
  }:{});
  const pendingSectionScroll=useRef<{path:string;top:number}|null>(null);
  const [historyDepth,setHistoryDepth]=useState(restoredNavigation.current?.history.length || 0);
  const [today,setToday] = useState(vnToday);
  const [notificationsOpen,setNotificationsOpen] = useState(false);
  useEffect(()=>{
    const refresh=()=>setToday(vnToday());
    const timer=setInterval(refresh,60000);
    window.addEventListener('focus',refresh);
    return()=>{clearInterval(timer);window.removeEventListener('focus',refresh);};
  },[]);
  useEffect(() => {
    if (BROWSER_PREVIEW && new URLSearchParams(window.location.search).get('widget') === '1' && location.pathname !== '/widget-preview') {
      navigate('/widget-preview', { replace: true, animate: false });
    }
  }, [location.pathname, navigate]);
  useEffect(()=>{
    let lastNotifRefresh = Date.now();
    void loadNotifications();
    const refresh=()=>{
      if(Date.now()-lastNotifRefresh<60_000)return;
      lastNotifRefresh=Date.now();
      void loadNotifications(true);
    };
    window.addEventListener('focus',refresh);
    return()=>window.removeEventListener('focus',refresh);
  },[]);
  useEffect(()=>{
    const capture=(event:Event)=>{leavingScroll.current=(event as CustomEvent<{path:string;top:number}>).detail;};
    window.addEventListener('stats-route-leaving',capture);
    return()=>window.removeEventListener('stats-route-leaving',capture);
  },[]);
  const currentDate=ymd(today);
  const id = decodeURIComponent(location.pathname.split("/").slice(2).join("/")) || null;
  const persistNavigation=useCallback((current:PageTarget={screen,id})=>{
    if(!IOS_APP)return;
    const page=routeScrollPage(current.screen);
    const scroll=page&&pathOf(current.screen,current.id)===location.pathname?page.scrollTop:(routeScroll.current[pathOf(current.screen,current.id)] || 0);
    const snapshot=persistedNavigation(visitHistory.current,current,scroll);
    try{
      if(snapshot)localStorage.setItem(NAVIGATION_STORAGE_KEY,JSON.stringify(snapshot));
      else localStorage.removeItem(NAVIGATION_STORAGE_KEY);
    }catch{}
  },[screen,id,location.pathname]);
  useLayoutEffect(()=>{
    const restored=restoredNavigation.current;
    restoredNavigation.current=null;
    if(!restored||location.pathname!=='/'||restored.current.page.screen==='today')return;
    const target=restored.current.page,targetPath=pathOf(target.screen,target.id);
    pendingHistoryBack.current=targetPath;
    pendingSectionScroll.current={path:targetPath,top:restored.current.scroll};
    previousRoute.current=target;
    navigate(targetPath,{replace:true,animate:false});
  },[]);
  useLayoutEffect(()=>{
    const current={screen,id};
    if(restoringPath.current){
      if(location.pathname==='/')return;
      if(location.pathname===restoringPath.current){
        restoringPath.current=null;
        previousRoute.current=current;
        setHistoryDepth(visitHistory.current.length);
        return;
      }
      restoringPath.current=null;
    }
    const previous=previousRoute.current;
    if(previous&&pathOf(previous.screen,previous.id)!==location.pathname){
      if(pendingHistoryBack.current===location.pathname)pendingHistoryBack.current=null;
      else if(navigationType===NavigationType.Pop){
        let index=-1;
        for(let cursor=visitHistory.current.length-1;cursor>=0;cursor-=1){
          const entry=visitHistory.current[cursor];
          if(pathOf(entry.page.screen,entry.page.id)===location.pathname){index=cursor;break;}
        }
        if(index>=0){
          const target=visitHistory.current[index];
          visitHistory.current=visitHistory.current.slice(0,index);
          pendingSectionScroll.current={path:location.pathname,top:target.scroll};
        }
      }else {
        const previousPath=pathOf(previous.screen,previous.id);
        const saved=leavingScroll.current;
        visitHistory.current=rememberVisit(visitHistory.current,previous,saved?.path===previousPath?saved.top:routeScroll.current[previousPath] || 0);
        leavingScroll.current=null;
        pendingSectionScroll.current={path:location.pathname,top:0};
      }
      setHistoryDepth(visitHistory.current.length);
      persistNavigation(current);
    }
    previousRoute.current=current;
  },[screen,id,navigationType,location.pathname,persistNavigation]);
  useEffect(()=>{
    const capture=(event:Event)=>{
      const page=routeScrollPage(screen);
      if(page&&event.target===page)routeScroll.current[location.pathname]=page.scrollTop;
    };
    document.addEventListener('scroll',capture,true);
    return()=>document.removeEventListener('scroll',capture,true);
  },[location.pathname,screen,persistNavigation]);
  useEffect(()=>{
    const save=()=>persistNavigation();
    window.addEventListener('pagehide',save);
    document.addEventListener('visibilitychange',save);
    return()=>{window.removeEventListener('pagehide',save);document.removeEventListener('visibilitychange',save);};
  },[persistNavigation]);
  const lastRightPath=useRef('/');
  useEffect(()=>{
    if(!IPAD_LAYOUT)return;
    if(IPAD_LEFT_ROUTE_SCREENS.has(screen)){
      openIPadLeft(screen as IPadLeftScreen,id);
      navigate(lastRightPath.current,{replace:true,animate:false});
      return;
    }
    lastRightPath.current=location.pathname;
  },[screen,id,location.pathname,navigate]);
  const notificationContext = useCtx(screen,id);
  const widgetContext = useCtx('today',null);
  const widgetContextRef=useRef(widgetContext);widgetContextRef.current=widgetContext;
  const getWidgetContext=useCallback(()=>widgetContextRef.current,[]);
  const headerTitle=screen==='today' ? `${SHORT_WEEKDAYS[dow(today)]} ${currentDate.d}/${currentDate.m}`
    : screen==='top100' ? `Top ${topLimit('songs',p.periodListSize)} bài All time`
    : screen==='artistsAll' ? `Top ${MAC_DESKTOP?24:topLimit('artists',p.periodListSize)} nghệ sĩ All time`
    : screen==='topPlaylistsAllTime' ? `Top ${topLimit('playlists',p.periodListSize)} Playlist All time`
    : screen==='topGenres' ? 'Top 12 Genre All time'
    : screen==='genreArtists' ? (formatGenreTitle(id) || TITLE.genreArtists)
    : screen==='periodTop' && topPeriod(id).kind==='albums' && topPeriod(id).scope==='all' ? `Top ${MAC_DESKTOP?21:topLimit('albums',p.periodListSize)} Albums All time`
    : screen==='trendMonth' ? `Tháng ${currentDate.m}`
    : screen==='trendYear' ? `Năm ${currentDate.y}`
    : screen==='periodTop' ? periodTopTitle(id,screenView(p,pathOf(screen,id)).periodFilter) : (DESKTOP_SHELL ? desktopPeriodTitle(screen,today) : undefined) || TITLE[screen];
  useEffect(()=>{
    if(screen!=='top100'&&screen!=='artistsAll'&&screen!=='topPlaylistsAllTime')setP(q=>q.rankFocus?{...q,rankFocus:undefined}:q);
  },[location.key]);
  useLayoutEffect(()=>{
    const pending=pendingSectionScroll.current;
    if(!pending||pending.path!==location.pathname)return;
    pendingSectionScroll.current=null;
    let page:HTMLElement|null=null,applied=-1;
    const restore=()=>{
      page=routeScrollPage(screen);
      if(!page)return;
      const max=Math.max(0,page.scrollHeight-page.clientHeight);
      applied=Math.min(pending.top,max);
      page.scrollTo(0,applied);
    };
    const frame=requestAnimationFrame(restore);
    // Local data can finish laying out just after mount. Reapply once only when
    // the user has not moved from the first restored position.
    const settle=setTimeout(()=>{
      if(!page||Math.abs(page.scrollTop-applied)>2)return;
      restore();
    },350);
    return()=>{cancelAnimationFrame(frame);clearTimeout(settle);};
  },[location.key,location.pathname,screen]);
  // Chuyển màn: đóng sheet / toast; lựa chọn biểu đồ được giữ riêng theo màn.
  useEffect(() => {
    setP((q) => {
      if(!q.sheet && !q.toast && q.findK===null && !q.fq && !q.fqd && (!isTab || q.tab===tabIdx))return q;
      return { ...q, sheet: false, toast: "", findK: null, fq: "", fqd: "", ...(isTab ? { tab: tabIdx } : {}) };
    });
  }, [location.key]);

  const back = () => {
    const currentPage=routeScrollPage(screen);
    if(currentPage)routeScroll.current[location.pathname]=currentPage.scrollTop;
    const previous=backVisit(visitHistory.current,{screen,id},!isTab?parentPage({screen,id},p.tab,p.pageParents):null);
    visitHistory.current=previous.history;
    setHistoryDepth(previous.history.length);
    const parent = previous.target?.page || {screen:'today' as const};
    const targetPath=pathOf(DESKTOP_SHELL && parent.screen === "overview" ? "overviewThisMonth" : parent.screen, parent.id);
    pendingHistoryBack.current=targetPath;
    pendingSectionScroll.current={path:targetPath,top:previous.target?.scroll || 0};
    markIOSBackwardRoute();
    navigate(targetPath, { replace: true, direction: 'backward' });
  };
  // The iOS left-edge back gesture is navigation, not one of the configurable
  // Settings > Gesture assignments. Keep it available on child routes even
  // while those custom gestures are disabled.
  const canBack=historyDepth>0||!isTab;
  const backTarget=backVisit(visitHistory.current,{screen,id},!isTab?parentPage({screen,id},p.tab,p.pageParents):null).target?.page || null;
  const backLabel=backDestinationLabel(backTarget);
  useSwipeBack(location.key, back, IOS_APP && !IPAD_LAYOUT && !MAC_DESKTOP && canBack);

  const notify = (message: string) => {
    setP(q=>({...q,ptoast:message}));
    setTimeout(()=>setP(q=>q.ptoast===message?{...q,ptoast:""}:q),2600);
  };
  const openTab = (k: number, forceRoot=false) => {
    const target=TABS[k];
    if(IPAD_LAYOUT&&target==='playlists')return openIPadLeft('playlists');
    const currentPath=pathOf(screen,id);
    const currentPage=routeScrollPage(screen);
    if(currentPage)routeScroll.current[currentPath]=currentPage.scrollTop;
    const targetPath=pathOf(target);
    pendingSectionScroll.current={path:targetPath,top:0};
    setP(q=>{
      if(target!=='trend'||(!forceRoot&&k!==activeTab))return {...q,tab:k};
      const trendView={trendMode:'rising' as const,trendAsOf:'',sel:{}};
      return {...q,tab:k,...trendView,views:rememberView(q.views,pathOf('trend'),trendView)};
    });
    if (screen !== target || id !== null) navigate(targetPath, { replace: true, animate: target === 'today', direction: 'backward' });
    else {
      pendingSectionScroll.current=null;
      routeScroll.current[targetPath]=0;
      currentPage?.scrollTo(0,0);
    }
  };
  const openPlayer = () => {
    if(IPAD_LAYOUT)return openIPadLeft('player');
    if(MAC_DESKTOP)return;
    setP(q=>({...q,pageParents:rememberParent({screen,id},{screen:'player',id:null},q.tab,q.pageParents)}));
    navigate('/player');
  };
  const openShortcut = (target: QuickShortcut) => {
    const targetId=target.id ? `${target.id}~${today}` : null;
    setQuickMenu(null);
    setP(q=>{
      const targetKey=pathOf(target.screen,targetId);
      const views=target.view ? rememberView(q.views,targetKey,target.view) : q.views;
      if(target.view)saveViews(views);
      return {...q,...target.view,views,pageParents:rememberParent({screen,id},{screen:target.screen,id:targetId},q.tab,q.pageParents)};
    });
    navigate(pathOf(target.screen,targetId));
  };
  const openPage = (target: PageTarget, parent: Screen) => {
    setP(q=>({...q,tab:TABS.indexOf(parent),pageParents:rememberParent({screen,id},target,q.tab,q.pageParents)}));
    navigate(pathOf(target.screen,target.id));
  };
  
  const shortcutItems = quickMenu==='overview' ? topShortcuts(p.periodListSize) : quickMenu==='trend' ? TREND_SHORTCUTS : quickMenu==='releases' ? RELEASE_SHORTCUTS : [];
  const searchActive=screen==='search';
  const searchButton=<button type="button" className={`playlist-search-toggle${searchActive?' is-active':''}`} aria-label="Tìm kiếm" aria-description="Tìm kiếm" aria-current={searchActive?'page':undefined} onClick={()=>{
    if(screen==='search')window.dispatchEvent(new Event('global-search-focus'));
    else navigate('/search');
  }}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.3"/><path d="m16 16 5 5"/></svg>
  </button>;
  const notificationsActive=DESKTOP_SHELL?notificationsOpen:screen==='notifications';
  const notificationButton=<button type="button" className={`notification-bell${notificationsActive?' is-active':''}`} aria-label={notifications.unread?`Thông báo, ${notifications.unread} chưa đọc`:'Thông báo'} aria-haspopup={DESKTOP_SHELL?"dialog":undefined} aria-expanded={DESKTOP_SHELL?notificationsOpen:undefined} aria-current={!DESKTOP_SHELL&&notificationsActive?'page':undefined} onClick={()=>{
    if(DESKTOP_SHELL)setNotificationsOpen(open=>!open);
    else if(screen!=='notifications')navigate('/notifications');
  }}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>
    {notifications.unread>0&&<span>{notifications.unread>99?'99+':notifications.unread}</span>}
  </button>;

  return (
    <>
      <AppScrollPerformanceGuard/>
      <DetailArtworkNavigationPreloader/>
      <div className={`app-foreground${(IOS_APP || BROWSER_PREVIEW || MAC_DESKTOP) && !immersive?' has-ambient-backdrop':''}${IPAD_LAYOUT?' ipad-split-shell':''}${MAC_DESKTOP?' mac-player-split-shell':''}`}>
      {IOS_APP&&!immersive&&<div className="ios-route-ambient-underlay" aria-hidden="true"/>}
      {MAC_DESKTOP&&!immersive&&<MacWindowBackdrops screen={screen} id={id}/>}
      {IPAD_LAYOUT&&<IPadLeftPane notify={notify}/>}
      {MAC_DESKTOP&&!immersive&&<DesktopHeader
        title={screen==='today'?`${SHORT_WEEKDAYS[dow(today)]}. ${currentDate.d}/${currentDate.m}/${String(currentDate.y).slice(-2)}`:headerTitle}
        back={canBack?back:undefined}
        backLabel={backLabel}
        showTitle={false}
        actions={<>{searchButton}{notificationButton}</>}
      />}
      <div className={`app-content${IPAD_CONTENT_LAYOUT?' ipad-right-pane':''}${MAC_DESKTOP?' mac-ipad-content':''}`}>
      {MAC_DESKTOP&&<MacBalancedSongColumns/>}
      {IOS_APP&&!immersive&&screen!=='player'&&<>
        <NativeAppBackdrop className="ios-content-ambient-backdrop"/>
        <MacDetailArtworkBackdrop active={screen==='album'||screen==='artist'||screen==='playlist'} detailKey={screen==='album'||screen==='artist'||screen==='playlist'?pathOf(screen,id):''} className="ios-content-detail-backdrop"/>
      </>}
      <PanePortalProvider target={IPAD_LAYOUT?rightPortalTarget:null}>
      {!immersive && (DESKTOP_SHELL ? <><DesktopNavigation playbackLinks={MAC_DESKTOP?<RandomFavoritePlay sidebar notify={notify} navigation={notificationContext}/>:undefined} back={canBack?back:undefined} footerAction={MAC_DESKTOP?<MacServerSync notify={notify}/>:undefined} today={today} screen={screen} id={id} open={(s,targetId)=>{const k=TABS.indexOf(s);if(k>=0)openTab(k);else navigate(pathOf(s,targetId));}}/>{!MAC_DESKTOP&&<DesktopHeader title={screen==='today'?`${SHORT_WEEKDAYS[dow(today)]}. ${currentDate.d}/${currentDate.m}/${String(currentDate.y).slice(-2)}`:headerTitle} back={canBack?back:undefined} backLabel={backLabel} showTitle={false}/>}</> : <Header className={`app-header app-header-current-title-hidden${p.ptoast?' has-toast':''}${screen==='periodTop'?' period-header':''}`} title={headerTitle} showBackIcon={canBack} backIcon={canBack?<span className="app-header-back-content"><Icon icon="zi-chevron-left"/><span className="app-header-back-a11y">Quay lại </span><span className="app-header-back-label">{backLabel}</span></span>:undefined} onBackClick={back} />)}
      {!MAC_DESKTOP&&!immersive&&searchButton}
      {!MAC_DESKTOP&&!immersive&&<>{notificationButton}<RandomFavoritePlay notify={notify} navigation={notificationContext}/>{IOS_APP && !IPAD_LAYOUT && <button type="button" className="notification-bell cycling-header-trigger" aria-label="Chế độ Tối giản" title="Chế độ Tối giản" onClick={openCyclingMode}><CyclingModeIcon/></button>}</>}
      {DESKTOP_SHELL && notificationsOpen && <NotificationsPopup c={notificationContext} close={()=>setNotificationsOpen(false)}/>}
      {MAC_DESKTOP ? <ReactRoutes>
          {ROUTES.map(([path, s]) => (
            <Route key={path} path={path} element={<ScreenPage screen={s} />} />
          ))}
        </ReactRoutes> : IOS_APP ? <div className="ios-direct-routes"><IOSAnimationRoutes>
          {ROUTES.map(([path, s]) => (
            <Route key={path} path={path} element={<IOSScreenRoute screen={s} />} />
          ))}
        </IOSAnimationRoutes></div> : <AnimationRoutes>
          {ROUTES.map(([path, s]) => (
            <Route key={path} path={path} element={<ScreenPage screen={s} />} />
          ))}
        </AnimationRoutes>}
      <WidgetPlaylistDeepLink c={notificationContext}/>
      {IOS_APP&&screen!=='today'&&<NativeWidgetPlaylistData getContext={getWidgetContext}/>}
      <PlaylistManagementHost notify={notify}/>
      {(IOS_APP || BROWSER_PREVIEW) && !IPAD_LAYOUT && !MAC_DESKTOP && <ShortcutProvider c={notificationContext}><NativeMiniPlayer hidden={immersive} notify={notify} onOpenPlayer={openPlayer}/></ShortcutProvider>}
      {IOS_APP && !IPAD_LAYOUT && !MAC_DESKTOP && <CyclingModeHost notify={notify}/>}
      {!DESKTOP_SHELL && (!immersive || screen==='player') && <PageSwitcher activeTab={activeTab} screen={screen} today={today} periodListSize={p.periodListSize} openTab={openTab} openPage={openPage} notify={notify}/>}
      {quickMenu&&<QuickShortcutMenu title={quickMenu==='overview'?'Trang Top':quickMenu==='trend'?'Diễn biến':'Sắp ra mắt'} subtitle={quickMenu==='overview'?'Mở nhanh từ Tổng quan':quickMenu==='trend'?'Mở nhanh các tab Diễn biến':'Mở nhanh các tab phát hành'} items={shortcutItems} close={()=>setQuickMenu(null)} open={openShortcut}/>}
      {p.ptoast && <ToastBanner message={p.ptoast} onDismiss={() => setP(q => ({ ...q, ptoast: "" }))} />}
      </PanePortalProvider>
      {IPAD_LAYOUT&&<div ref={setRightPortalTarget} className="ipad-pane-portals"/>}
      </div>
      {MAC_DESKTOP&&<MacNowPlayingPane navigation={notificationContext}/>}
      </div>
    </>
  );
}

function refreshFromServer(notify:(message:string)=>void) {
    notify('Đang cập nhật dữ liệu…');
    return (async()=>{
      const nativeStarted=IOS_APP ? await refreshNativeCompletedPlaysInNativeApp().catch(()=>false) : false;
      let ok=await refreshServerData();
      if(nativeStarted){
        // The manual native pass includes one settled MediaPlayer retry at
        // 2.5 seconds. Drain only after it has had time to publish recovered
        // rows, then pull the server delta once more into the current view.
        await new Promise(resolve=>setTimeout(resolve,4000));
        await flushNativeCompletedPlays(true);
        ok=(await refreshServerData())&&ok;
      }
      notify(ok?'Đã cập nhật server và lượt nghe trên máy':'Chưa tải được đầy đủ dữ liệu, đang giữ bản đã lưu');
    })();
}

function MacServerSync({notify}:{notify:(message:string)=>void}) {
  const [busy,setBusy]=useState(false);
  const running=useRef(false);
  return <button className="mac-server-sync" aria-label="Đồng bộ server" aria-description="Đồng bộ server" disabled={busy} onClick={()=>{
    if(running.current)return;
    running.current=true;setBusy(true);
    void refreshFromServer(notify).catch(()=>notify('Chưa đồng bộ được, vui lòng thử lại')).finally(()=>{running.current=false;setBusy(false);});
  }}><span aria-hidden="true">↻</span></button>;
}

const PAGE_SWITCHER_COLUMNS=[[0,1],[2,5]] as const;

function PageSwitcher({activeTab,screen,today,periodListSize,openTab,openPage,notify}:{activeTab:number;screen:Screen;today:string;periodListSize:UI['periodListSize'];openTab:(index:number,forceRoot?:boolean)=>void;openPage:(target:PageTarget,parent:Screen)=>void;notify:(message:string)=>void}) {
  const [expanded,setExpanded]=useState(false);
  const interfacePreferences=useSyncExternalStore(subscribeInterfacePreferences,readInterfacePreferences,readInterfacePreferences);
  const featureFlags=useSyncExternalStore(subscribeFeatureFlags,readFeatureFlags,readFeatureFlags);
  const orderedTabs=interfacePreferences.version===3
    ? interfacePreferences.navigation.filter(item=>item.visible||item.id==='settings').map(item=>TABS.indexOf(item.id as Screen)).filter(index=>index>=0)
    : TABS.map((_,index)=>index);
  const visibleTabs=new Set(orderedTabs);
  const pageSwitcherColumns=PAGE_SWITCHER_COLUMNS.map(column=>column.filter(index=>visibleTabs.has(index)));
  const pageDate=ymd(today);
  const longPressTriggered=useRef(false);
  const refreshing=useRef(false);
  const latestRefresh=useRef(()=>{});
  latestRefresh.current=()=>{
    if(refreshing.current)return;
    refreshing.current=true;
    setExpanded(false);
    void refreshFromServer(notify).catch(()=>notify('Chưa đồng bộ được, vui lòng thử lại'))
      .finally(()=>{refreshing.current=false;});
  };
  const pointerOrigin=useRef<{x:number;y:number} | null>(null);
  const pointerMoved=useRef(false);
  const gesture=useRef<ReturnType<typeof longPress>>();
  if(!gesture.current)gesture.current=longPress(()=>{longPressTriggered.current=true;latestRefresh.current();});
  useEffect(()=>{
    if(!expanded)return;
    const onKeyDown=(event:globalThis.KeyboardEvent)=>{if(event.key==='Escape')setExpanded(false);};
    document.addEventListener('keydown',onKeyDown);
    return()=>document.removeEventListener('keydown',onKeyDown);
  },[expanded]);
  useEffect(()=>{
    const open=()=>setExpanded(true);
    window.addEventListener('page-switcher-open',open);
    return()=>window.removeEventListener('page-switcher-open',open);
  },[]);
  useEffect(()=>()=>{
    gesture.current?.cancel();
  },[]);
  const activateToggle=()=>{
    if(expanded){
      setExpanded(false);
      openTab(0,true);
      return;
    }
    setExpanded(true);
  };
  return <>
    {expanded&&<div className={'page-switcher-backdrop'+(screen==='player'?' is-player':'')} onClick={()=>setExpanded(false)}>
      <div className="page-switcher-panel" role="menu" aria-label="Danh sách trang" onClick={event=>event.stopPropagation()}>
        <strong>Danh sách trang</strong>
        {pageSwitcherColumns.map((column,columnIndex)=><div className="page-switcher-column" key={columnIndex}>
        {column.map(index=>{
          const tab=TABS[index];
          const standalonePage=screen==='trendMonth'||screen==='trendYear'||screen==='savedReleases'||screen==='insights'||screen==='memories';
          const activeGroup=(screen===tab || (tab==='overview' && (screen==='top100'||screen==='artistsAll'||screen==='periodTop'||screen==='topPlaylistsAllTime'||screen==='topGenres'||screen==='genreArtists')));
          const beforePages=tab==='trend' && featureFlags.insights
            ? [
                {screen:'insights' as Screen,label:'Insights',icon:'zi-star' as const},
                {screen:'memories' as Screen,label:'Memories',icon:'zi-heart' as const},
              ]
            : [];
          const standalonePages=tab==='trend'
            ? [
                {screen:'trendMonth' as Screen,label:`Tháng ${pageDate.m}`,icon:TAB_ICONS[0]},
                {screen:'trendYear' as Screen,label:`Năm ${pageDate.y}`,icon:TAB_ICONS[1]},
              ]
            : [];
          const children=tab==='overview'
              ? [{screen:'top100' as Screen,label:`Top ${topLimit('songs',periodListSize)} Song`},{screen:'artistsAll' as Screen,label:`Top ${topLimit('artists',periodListSize)} Artist`},{screen:'periodTop' as Screen,id:`albums~all~${today}`,label:`Top ${topLimit('albums',periodListSize)} Album`},{screen:'topPlaylistsAllTime' as Screen,label:`Top ${topLimit('playlists',periodListSize)} Playlist`},{screen:'topGenres' as Screen,label:'Top 12 Genre'}]
              : [];
          const beforeButtons=beforePages.map(page=><button key={page.screen} type="button" role="menuitem" data-switch-key={`page:${page.screen}`} data-switch-kind="page" data-switch-screen={page.screen} data-switch-parent={tab} className={'page-switcher-main'+(screen===page.screen?' on':'')} onClick={()=>{setExpanded(false);openPage({screen:page.screen},tab);}}>
              <Icon icon={page.icon}/><span>{page.label}</span>
            </button>);
          const standaloneButtons=standalonePages.map(page=><button key={page.screen} type="button" role="menuitem" data-switch-key={`page:${page.screen}`} data-switch-kind="page" data-switch-screen={page.screen} data-switch-parent={tab} className={'page-switcher-main'+(screen===page.screen?' on':'')} onClick={()=>{setExpanded(false);openPage({screen:page.screen},tab);}}>
              <Icon icon={page.icon}/><span>{page.label}</span>
            </button>);
          return <Fragment key={tab}>
            {beforeButtons}
            <button type="button" role="menuitem" data-switch-key={`tab:${index}`} data-switch-kind="tab" data-switch-index={index} className={(!standalonePage&&(index===activeTab||activeGroup))?'on ':''} onClick={()=>{setExpanded(false);openTab(index);}}>
              <Icon icon={TAB_ICONS[index]}/><span>{TAB_LABELS[index]}</span>
            </button>
            {standaloneButtons}
            {children.map(child=><button key={child.screen} type="button" role="menuitem" data-switch-key={`page:${child.screen}`} data-switch-kind="page" data-switch-screen={child.screen} data-switch-parent={tab} data-switch-id={child.id} className={'page-switcher-child'+(screen===child.screen?' on':'')} onClick={()=>{setExpanded(false);openPage({screen:child.screen,id:child.id},tab);}}>
              <span className="page-switcher-child-mark" aria-hidden="true">↳</span><span>{child.label}</span>
            </button>)}
          </Fragment>;
        })}
        </div>)}
      </div>
    </div>}
    <button type="button" className={'page-switcher-toggle'+(screen==='player'?' is-player':'')} aria-label={expanded?'Về Hôm nay và đóng menu trang; nhấn giữ để cập nhật dữ liệu':'Menu trang; nhấn giữ để cập nhật dữ liệu'} aria-description={expanded?'Về Hôm nay':'Menu trang'} aria-expanded={expanded}
      onPointerDown={(event)=>{
        if(!event.isPrimary||event.button!==0){gesture.current!.cancel();return;}
        pointerOrigin.current={x:event.clientX,y:event.clientY};
        pointerMoved.current=false;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        gesture.current!.start(event.clientX,event.clientY);
      }}
      onPointerMove={(event)=>{
        const origin=pointerOrigin.current;
        if(origin&&Math.hypot(event.clientX-origin.x,event.clientY-origin.y)>10) pointerMoved.current=true;
        gesture.current!.move(event.clientX,event.clientY);
      }}
      onPointerUp={(event)=>{
        const moved=pointerMoved.current;
        pointerOrigin.current=null;
        pointerMoved.current=false;
        const triggered=longPressTriggered.current||gesture.current!.consumeClick();
        gesture.current!.end();
        event.preventDefault(); event.stopPropagation();
        if(moved){
          longPressTriggered.current=false;
          return;
        }
        if(triggered){
          longPressTriggered.current=false;
          return;
        }
        activateToggle();
      }}
      onPointerCancel={()=>{pointerOrigin.current=null;pointerMoved.current=false;gesture.current!.cancel();longPressTriggered.current=false;}}
      onDragStart={event=>{pointerMoved.current=true;event.preventDefault();}}
      onPointerLeave={()=>{if(!longPressTriggered.current)gesture.current!.cancel();}}
      onClickCapture={(event)=>{
        if(gesture.current!.consumeClick()){
          event.preventDefault(); event.stopPropagation();
        }
      }}
      onContextMenu={(event)=>{event.preventDefault();gesture.current!.blockClick();}}
      onClick={(event)=>{if(event.detail===0)activateToggle();}}>
      <img className="page-switcher-mono-logo" src={monoLogo} alt="" aria-hidden="true"/>
    </button>
  </>;
}

function QuickShortcutMenu({title,subtitle,items,close:onDismiss,open}:{title:string;subtitle:string;items:QuickShortcut[];close:()=>void;open:(target:QuickShortcut)=>void}) {
  const portalTarget=usePanePortalTarget();
  const {close,exit,motionProps}=useSheetMotion(onDismiss);
  const swipeDismiss=useSheetSwipeDismiss(close);
  const panel=useRef<HTMLDivElement>(null);
  const ignoreClicksUntil=useRef(0);
  const actionIntent=useRef(false);
  useEffect(()=>{
    const previous=document.activeElement as HTMLElement|null;
    const overflow=document.body.style.overflow;document.body.style.overflow='hidden';
    const unlockSelection=lockTextSelection();
    ignoreClicksUntil.current=Date.now()+650;
    panel.current?.focus({preventScroll:true});
    return()=>{unlockSelection();document.body.style.overflow=overflow;if(previous?.isConnected)previous.focus({preventScroll:true});};
  },[]);
  const actionEvents={
    onPointerDown:(event:PointerEvent)=>{if(event.isPrimary && event.button===0)actionIntent.current=true;},
    onKeyDown:(event:KeyboardEvent)=>{if(event.key==='Enter'||event.key===' ')actionIntent.current=true;},
  };
  const choose=(target:QuickShortcut)=>{
    const intended=actionIntent.current;actionIntent.current=false;
    if(!intended || Date.now()<ignoreClicksUntil.current)return;
    exit(()=>open(target));
  };
  return createPortal(<div {...motionProps} className="shortcut-backdrop" onClick={event=>{if(event.target===event.currentTarget)close();}}>
    <div {...swipeDismiss} ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="shortcut-sheet" onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();close();}}}>
      <div className="shortcut-handle"/>
      <div className="shortcut-heading shortcut-heading-with-close">
        <div><strong>{title}</strong><span className="t3">{subtitle}</span></div>
        <button type="button" className="shortcut-icon-close" aria-label="Đóng" onClick={close}>×</button>
      </div>
      {items.map(item=><button key={item.label} type="button" {...actionEvents} onClick={()=>choose(item)}>{item.label}<span>{item.icon}</span></button>)}
    </div>
  </div>,portalTarget);
}

const Layout = () => {
  return (
    <App theme="dark">
      <SnackbarProvider>
        <ZMPRouter memoryRouter={IOS_APP}>
          <Shell />
        </ZMPRouter>
      </SnackbarProvider>
    </App>
  );
};
export default Layout;
