function CurrentPlayAdjustment({milli}:{milli?:number}) { return typeof milli==='number'&&Number.isFinite(milli)&&milli!==0?<small className={`current-play-adjustment ${milli>0?'tone-primary':'tone-red'}`} title="Thưởng/trừ dự kiến khi nghe hết lượt này" aria-label={`Thưởng/trừ dự kiến: ${milli>0?'+':''}${milli/1000} lượt`}>{'\u00a0'}{milli>0?'+':''}{Number((milli/1000).toFixed(3))}x</small>:null; }
import {MeterDesignIcon} from '@/components/meter-design-icon';
import {publishPlayerVisualState,readLyricsStyle,saveLyricsStyle,VISUAL_STYLE_EVENT} from '@/lib/player-visual-controls';
import {MiniPlayerModes} from './mini-player-modes';
import { SavedQueuesSection } from './saved-queues-section';
import {playerCoverCandidates,type PlayerCovers} from '@/lib/player-cover-candidates';
import {keepCurrentAboveMidpoint,reserveCurrentScrollSpace} from '@/lib/player-current-position';
import {PLAY_PRESENTATION_EVENT,consumePlayPresentation} from '@/lib/play-presentation';
import { createLyricHold } from "../lib/lyric-hold";
import { createLyricTap } from "../lib/lyric-tap";
import {parseSyncedLyrics, activeLyricIndex, lyricWaitingIndex} from '@/lib/synced-lyrics';
import {AmbientArtwork} from './ambient-artwork';
import {SavedQueueStreams} from './album-streams';
import {waveformHeightColor} from '@/lib/waveform-color';
import {playerDiagnostic,readActiveMeterSession,saveActiveMeterSession,clearActiveMeterSession} from '@/lib/player-diagnostics';
import {SongFileIndicator} from '@/components/song-file-indicator';
import {isUpcomingQueueItem} from '@/lib/shuffle-queue';
import { VUNeedle } from "./vu-needle";
import {resolveIOSMeterReading, type MeterReading} from '@/lib/ios-meter-reading';
import {MacMeterSession} from '@/lib/mac-meter-session';
import {MeterSensitivityKnob} from './meter-sensitivity-knob';
import {MeterDelayControl} from './meter-delay-control';
import {readMeterSensitivity,subscribeMeterSensitivity} from '@/lib/meter-sensitivity';
import type {MeterDesign} from '@/lib/meter-design';
import {nextMeterSelection,spectrumDesignsForPlatform,readMeterDesign,saveMeterDesign,readLastMeterKind,rememberMeterKind} from "@/lib/meter-design";
import {VisualFrameBudget} from "@/lib/visual-frame-budget";
import { continuousProgressElapsed, waveformPointPercent } from "../lib/audio-meter-clock";
// AudioSpectrumView & AudioVU lazy-loaded below
import type {AudioMeter,AudioSpectrum} from "@/lib/ios-bridge";
import { lazy, memo, Suspense, useMemo, useCallback, useId, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type HTMLAttributes, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
const LazyAudioSpectrumView = lazy(() => import("./audio-spectrum").then(m => ({ default: m.AudioSpectrumView })));
const LazyAudioVU = lazy(() => import("./audio-vu").then(m => ({ default: m.AudioVU })));
import {
  clearNativeQueueUpcomingItems,
  controlNativePlayer,
  generateNASWaveform,
  setNativeVUPresentation,
  loadNASWaveformStatus,
  loadNativePlayerArtwork,
  moveNativeQueueItem,
  nativePlayerArtworkUrl,
  playNativeQueueItem,
  removeNativeQueueItem,
  seekNativePlayer,
  type NativePlayerQueueItem,
  type NASWaveformStatus,
} from "@/lib/ios-bridge";
import { nativeMeterElapsed, nativePlayerSnapshot, refreshNativePlayer, setNativePlayerInteractionActive, subscribeNativePlayer } from "@/lib/native-player";
import { isArchivedSong } from "@/lib/song-visibility";
import { DiscoveryError, loadLyrics, type Lyrics } from "@/lib/discovery";
import { ShortcutTarget, albumShortcut, artistShortcut, shortcutKey, useShortcutMenu, useShortcutSelection, type ShortcutEntity } from "@/components/shortcuts";
import { SongListeningMetrics } from "@/components/song-listening-metrics";
import { LastfmMetricValues } from "@/components/lastfm-track-metrics";
import { ArtworkRank } from "@/components/artwork-rank";
import {nativeArtworkRank} from '@/lib/native-artwork-rank';
import {IOS_APP, IPAD_CONTENT_LAYOUT, MAC_DESKTOP} from '@/config';
import { fmtMin, fmtWhen } from "@/lib/fmt";
import { addedAgeLabel, addedTone, elapsedAgeLabel, lastPlayedColor } from "@/lib/metadata";
import { playedWithinRecentThreshold } from "@/lib/recent-play";
import { useCurrentNativeSong } from "@/lib/current-native-song";
import { ambientFlatPalette } from "@/lib/ambient-palette";
import { fetchJson, refreshMissingLibraryArtwork, useApiRefresh } from "@/lib/api";
import {
  findNativePlayerSemanticTrack,
  nativeMiniQueuePosition,
  nativePlayerSemanticSnapshot,
  nativePlayerTones,
  subscribeNativePlayerSemantics,
  type NativePlayerSemanticTrack,
} from "@/lib/native-player-presentation";
import type { MetaItem } from "@/lib/metadata";
import type { Ctx } from "@/vm";
import { albumId } from "@/lib/albums";
import { shouldReduceMotion } from "@/lib/motion-preference";
import { LastPlayedText } from "@/components/music-metadata";
import { latestLastPlayed } from "@/lib/last-played";
import { MAC_PLAYER_EXPAND_EVENT } from "@/components/mac-trackpad-handler";
import { readInterfacePreferences, subscribeInterfacePreferences, type NowPlayingSectionId, type SongMetadataZone, type SongMetadataZones } from "@/lib/interface-preferences";

const hasTrack = (title?: string) => !!title && title !== "Nothing playing";
const time = (seconds: number) => {
  const value = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
};
const queueDuration = (minutes: number) => minutes >= 60
  ? `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ""}`
  : `${minutes}m`;

type PlayerIconName = "play" | "pause" | "next" | "previous" | "up" | "down" | "back" | "history" | "trash" | "close" | "queue" | "repeat" | "shuffle" | "waveform" | "vu" | "lyrics";

const macOSMajor=(window as Window & {statsMacOSMajor?:number}).statsMacOSMajor;
const macOS13=MAC_DESKTOP && macOSMajor===13;
const SPECTRUM_DESIGNS=spectrumDesignsForPlatform(MAC_DESKTOP,macOSMajor);

function PlayerIcon({ name }: { name: PlayerIconName }) {
  const paths: Record<PlayerIconName, ReactNode> = {
    play: <path d="M8 5v14l11-7z" fill="currentColor" stroke="none" />,
    pause: <path d="M7 5h4v14H7zM14 5h4v14h-4z" fill="currentColor" stroke="none" />,
    next: <><path d="M6 5v14l9-7z" fill="currentColor" stroke="none" /><path d="M17 5v14" /></>,
    previous: <><path d="M18 5v14l-9-7z" fill="currentColor" stroke="none" /><path d="M7 5v14" /></>,
    up: <path d="m7 14 5-5 5 5" />,
    down: <path d="m7 10 5 5 5-5" />,
    back: <path d="m15 5-7 7 7 7" />,
    history: <><path d="M4 12a8 8 0 1 0 2.3-5.7L4 8" /><path d="M4 4v4h4M12 8v5l3 2" /></>,
    trash: <><path d="M5 7h14M9 7V4h6v3M8 10v8M12 10v8M16 10v8M7 7l1 14h8l1-14" /></>,
    close: <path d="M6 6l12 12M18 6 6 18" />,
    queue: <><path d="M4 6h12M4 11h12M4 16h8" /><path d="M18 13v7M18 13l3 1M18 20a2 2 0 1 1-2-2" /></>,
    repeat: <><path d="M17 2l4 4-4 4" /><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4" /><path d="M21 13v2a3 3 0 0 1-3 3H3" /></>,
    shuffle: <><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" /></>,
    waveform: <path d="M2 12h2M5 9v6M8 5v14M11 8v8M14 4v16M17 7v10M20 10v4M22 12h-1" />,
    vu: <VUNeedle />,
    lyrics: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" /></>,
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>;
}


function usePlayerArtwork(id: string, enabled = true, size = 360) {
  const [source, setSource] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) { setSource(""); return; }
    let active = true;
    let idleListener: (() => void) | undefined;
    setSource("");
    void loadNativePlayerArtwork(id, attempt > 0, size).then(value => {
      if (!active) return;
      const apply = () => {
        idleListener = undefined;
        if (active) setSource(value);
      };
      if (document.querySelector('body[data-app-scrolling="true"],.native-player-scroll[data-scrolling="true"]')) {
        idleListener = apply;
        window.addEventListener("native-player-scroll-idle", apply, { once: true });
      } else apply();
    });
    return () => {
      active = false;
      if (idleListener) window.removeEventListener("native-player-scroll-idle", idleListener);
    };
  }, [id, attempt, enabled, size]);
  return { source, attempt, retry: () => setAttempt(value => value + 1) };
}


function PlayerArtwork({ id, title, className, statsLine, rankComparison, detail, lazy = false, artworkSize = 360, coverCandidates, ...props }: {
  id: string; title: string; className: string; statsLine?: string; rankComparison?: string; detail?: any; lazy?: boolean; artworkSize?: number; coverCandidates?: string[];
} & HTMLAttributes<HTMLDivElement>) {
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(!lazy);
  useEffect(() => {
    if (!lazy) { setVisible(true); return; }
    const node = root.current;
    if (!node || typeof IntersectionObserver === "undefined") { setVisible(true); return; }
    let idleListener: (() => void) | undefined;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      const reveal = () => {
        idleListener = undefined;
        setVisible(true);
      };
      if (document.querySelector('.native-player-scroll[data-scrolling="true"]')) {
        idleListener = reveal;
        window.addEventListener("native-player-scroll-idle", reveal, { once: true });
      } else reveal();
    }, { rootMargin: "320px 0px" });
    observer.observe(node);
    return () => {
      observer.disconnect();
      if (idleListener) window.removeEventListener("native-player-scroll-idle", idleListener);
    };
  }, [id, lazy]);
  const [failed, setFailed] = useState(false);
  const [rejected,setRejected]=useState<{id:string;urls:string[]}>({id:'',urls:[]});
  const cover=coverCandidates?.find(url=>rejected.id!==id||!rejected.urls.includes(url));
  useEffect(()=>{
    if(visible&&coverCandidates&&!cover)void refreshMissingLibraryArtwork();
  },[visible,id,!!coverCandidates,cover]);
  const artwork = usePlayerArtwork(id, visible && !cover, artworkSize);
  const source=visible && (cover || (!failed && artwork.source));
  const attempt = artwork.attempt;
  useEffect(() => {
    setFailed(false);
  }, [id]);
  const initials = title.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toUpperCase();
  const badge = nativeArtworkRank(statsLine, detail, rankComparison);
  return <div {...props} ref={root} className={`${className}${source ? " has-image" : ""}`} aria-hidden={props.tabIndex == null ? true : undefined}>
    <span className="native-art-initials">{initials || "♪"}</span>
    {source && <img key={`${id}:${source}`} src={source} alt="" draggable={false} loading={lazy ? "lazy" : "eager"} decoding="async" onError={() => {
      if (cover) { setRejected(previous=>({id,urls:[...(previous.id===id?previous.urls:[]),cover]})); return; }
      if (attempt >= 5) setFailed(true);
      else window.setTimeout(() => artwork.retry(), 350 * (attempt + 1));
    }} />}
    {badge && <ArtworkRank rank={badge.rank} change={badge.change} comparison={badge.comparison} className="native-art-rank" />}
  </div>;
}

function semanticRankLine(track?: NativePlayerSemanticTrack) {
  const rank=Number(track?.allTimeRank);
  if(!Number.isInteger(rank)||rank<=0)return undefined;
  const change=Number(track?.allTimeChange);
  return Number.isInteger(change)&&change!==0
    ? `${rank} ${change>0?'▲':'▼'}${Math.abs(change)}`
    : String(rank);
}

function playerShortcut(track: {
  id: string; trackID?: string; title: string; artist: string; album: string; year?: string; duration: number;
  inLibrary?: boolean; storeId?: string; catalogUrl?: string; titleTone?: string; bulkSelectable?: boolean; historySelectable?: boolean;
}, queueContext?: ShortcutEntity["queueContext"]): ShortcutEntity {
  const metadata: MetaItem[] = [
    { text: time(track.duration), title: "Độ dài bài hát", tone: "gray" },
    track.year ? { text: track.year, title: "Năm phát hành", tone: "green" } : null,
  ].filter(Boolean) as MetaItem[];
  return {
    kind: "song", primaryPlay: true, id: track.trackID, title: track.title, artist: track.artist, album: track.album,
    applePid: track.inLibrary === false ? undefined : track.id,
    storeId:track.storeId,catalogUrl:track.catalogUrl,outsideLibrary:track.inLibrary === false,
    titleTone:track.titleTone,bulkSelectable:track.bulkSelectable,historySelectable:track.historySelectable,
    addToLibrary:track.inLibrary === false?{kind:'song',artist:track.artist,title:track.title,album:track.album,trackId:track.trackID}:undefined,
    image: nativePlayerArtworkUrl(track.id), metadata, queueContext,
  };
}

function useNativeSongDetail(track?: { trackID?: string; title: string; subtitle: string }) {
  const readView = useApiRefresh();
  return readView(() => {
    if (!track?.title || !track.subtitle) return null;
    let trackID = track.trackID || "";
    if (!trackID) {
      const search = fetchJson(`/library/search?q=${encodeURIComponent(track.title)}&limit=15`);
      const fold = (value: unknown) => String(value || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("vi").trim();
      const hit = (search.data?.songs || []).find((song: any) => fold(song.title) === fold(track.title) && fold(song.artist) === fold(track.subtitle));
      trackID = hit?.track_id || "";
    }
    if (!trackID) return null;
    const detail = fetchJson(`/song/${encodeURIComponent(trackID)}?history=v2`);
    return detail.data ? { trackID, detail: detail.data } : null;
  });
}

type NativeListeningTrack = Pick<NativePlayerQueueItem, "inLibrary" | "scrobbles" | "listeners" | "plays" | "minutes" | "duration">;

function NativeListeningMetrics({ track, inline = false }: { track: NativeListeningTrack; inline?: boolean }) {
  if (track.inLibrary === false) {
    return <div className="song-metrics num native-lastfm-listening">
      <LastfmMetricValues scrobbles={track.scrobbles} listeners={track.listeners} />
    </div>;
  }
  return <SongListeningMetrics plays={`${Number(track.plays) || 0} lượt`} listening={fmtMin(Number(track.minutes) || 0)} duration={track.duration} timeFirst forceTimeFirst={inline} inline={inline} />;
}

function NativeQueueListeningStatus({ track, semantic }: { track: NativePlayerQueueItem; semantic?: NativePlayerSemanticTrack }) {
  if (track.inLibrary !== false) {
    const lastPlayed = latestLastPlayed(track.lastPlayed, semantic?.lastPlayed);
    const age = lastPlayed ? elapsedAgeLabel(lastPlayed) : "—";
    return <span className="native-queue-last-played" style={lastPlayed ? { color: lastPlayedColor(lastPlayed) || "var(--meta-gray)" } : undefined}
      aria-description={lastPlayed ? `Lần nghe cuối: ${fmtWhen(lastPlayed)}` : "Chưa có lần nghe"}>{lastPlayed ? <LastPlayedText text={`▷${age}`}/> : "—"}</span>;
  }
  return <NativeListeningMetrics track={track} inline />;
}

async function runPlayerAction(action: () => Promise<unknown>, notify: (message: string) => void) {
  try {
    await action();
    await refreshNativePlayer();
    return true;
  } catch (error) {
    notify(error instanceof Error ? error.message : "Chưa điều khiển được trình phát.");
    return false;
  }
}

const PlayerWaveform=memo(function PlayerWaveform({bars,gradient=false,columns=false,columnDesign='original',playedColor,baseColor}:{bars:number[];gradient?:boolean;columns?:boolean;columnDesign?:MeterDesign;playedColor?:string;baseColor?:string}) {
  const gradientId=useId();
  const amplitudes=bars.map(value=>Math.max(0,Math.min(48,value*.48)));
  const top=amplitudes.map((amplitude,index)=>`${waveformPointPercent(index,bars.length)},${50-amplitude}`).join(' L');
  const bottom=[...amplitudes].reverse().map((amplitude,reverseIndex)=>`${waveformPointPercent(amplitudes.length-1-reverseIndex,bars.length)},${50+amplitude}`).join(' L');
  const sourceColumnCount=Math.min(240,bars.length);
  const columnCount=columnDesign==='neon'?Math.ceil(sourceColumnCount/2):sourceColumnCount;
  const columnLevels:number[]=[];
  const columnPaths=Array.from({length:columnCount},(_,i)=>{
    const start=Math.floor(i*bars.length/columnCount),end=Math.max(start+1,Math.floor((i+1)*bars.length/columnCount));
    const segment=amplitudes.slice(start,end);
    const amplitude=Math.sqrt(segment.reduce((sum,value)=>sum+value*value,0)/segment.length);
    columnLevels.push(amplitude/48);
    const x=(i+.1)*100/columnCount,w=.8*100/columnCount;
    if(columnDesign==='vintage-led'||columnDesign==='phosphor'||columnDesign==='disco'){
      // A shared, symmetric LED grid keeps the cells aligned across every column.
      return Array.from({length:13},(_,row)=>{
        const center=50+(row-6)*8;
        const y=Math.max(50-amplitude,center-3),bottom=Math.min(50+amplitude,center+3);
        return bottom>y?`M${x},${y}h${w}v${bottom-y}h${-w}Z`:'';
      }).join(' ');
    }
    if(columnDesign==='original'||columnDesign==='neon')return `M${x},${50-amplitude}h${w}v${amplitude*2}h${-w}Z`;
    const rx=w*.5,ry=Math.min(amplitude,columnDesign==='classic'?6:3),y=50-amplitude,h=amplitude*2;
    return `M${x+rx},${y}h${w-2*rx}q${rx},0 ${rx},${ry}v${h-2*ry}q0,${ry} ${-rx},${ry}h${2*rx-w}q${-rx},0 ${-rx},${-ry}v${2*ry-h}q0,${-ry} ${rx},${-ry}Z`;
  });
  const columnPath=columnPaths.join(' ');
  const spectrumWaveformStops=columnDesign==='neon'
    ? [[10,'#d6d6dc'],[90,'color-mix(in srgb,var(--accent) 88%,#000)']] as const
    : columnDesign==='golden-silk'
    ? [[0,'#ffe496'],[100,'#a9bd90']] as const
    : columnDesign==='stereo-wave'
    ? [[0,'var(--meta-cyan)'],[100,'var(--meta-sage)']] as const
    : columnDesign==='phosphor'
    ? [[0,'color-mix(in srgb,var(--vu-artwork-color,#78bed1) 65%,white)'],[100,'var(--vu-artwork-color,#78bed1)']] as const
    : columnDesign==='disco'||columnDesign==='classic'
      ? [[0,'var(--meta-gray)'],[25,'var(--meta-cyan)'],[50,'var(--meta-sage)'],[75,'var(--meta-gold)'],[100,'var(--meta-outside-library)']] as const
      : [[0,'var(--meta-gray)'],[20,'var(--meta-white)'],[40,'var(--meta-cyan)'],[60,'var(--meta-sage)'],[80,'var(--meta-gold)'],[100,'var(--meta-gold)']] as const;
  const smoothWaveform=()=>{
    // Keep all source bins; gently widen peak shoulders by at most one bin.
    const points=[{x:0,a:0},...amplitudes.map((a,i)=>({
      x:Number(waveformPointPercent(i,bars.length)),
      a:a+.2*(Math.max(a,amplitudes[i-1]??a,amplitudes[i+1]??a)-a),
    })),{x:100,a:0}];
    // Midpoint quadratic joins share a tangent instead of flattening every sample.
    // Mirroring the same control points keeps both contours exactly symmetric.
    const edge=(reverse:boolean)=>{
      const ordered=reverse?[...points].reverse():points;
      return ordered.slice(1,-1).map((p,i)=>{
        const next=ordered[i+2];
        const y=50+(reverse?p.a:-p.a);
        const endA=(p.a+next.a)/2;
        return `Q${p.x},${y} ${(p.x+next.x)/2},${50+(reverse?endA:-endA)}`;
      }).join(' ');
    };
    const first=points[1],last=points[points.length-2];
    return `M0,50 L${first.x/2},${50-first.a/2} ${edge(false)} L100,50 L${(100+last.x)/2},${50+last.a/2} ${edge(true)} Z`;
  };
  const path=columns&&(columnDesign==='stereo-wave'||columnDesign==='golden-silk'||columnDesign==='layered-waves')?smoothWaveform():columns?columnPath:`M0,50 L${top} L100,50 L${bottom} Z`;
  const ribbonWaveform=columns&&(columnDesign==='stereo-wave'||columnDesign==='golden-silk'||columnDesign==='layered-waves');
  const ribbonLayer=(className:string)=>{
    const warm=columnDesign==='stereo-wave';
    const played=className==='native-player-waveform-played';
    const upperTone=!played&&baseColor?baseColor:warm?'#c4a15e':'var(--meta-cyan)',lowerTone=!played&&baseColor?baseColor:warm?'#929e70':'var(--meta-sage)';
    const fillId=`${gradientId}-${played?'played':'base'}-ribbon-fill`;
    const outlineId=`${fillId}-outline`;
    return <svg className={className} viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
      <defs>
        <linearGradient id={fillId} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">
          <stop offset="0%" stopColor={upperTone} stopOpacity=".75"/>
          <stop offset="50%" stopColor={upperTone} stopOpacity=".3"/>
          <stop offset="100%" stopColor={lowerTone} stopOpacity=".75"/>
        </linearGradient>
        <linearGradient id={outlineId} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">
          <stop offset="0%" stopColor={upperTone}/>
          <stop offset="50%" stopColor={upperTone}/>
          <stop offset="50%" stopColor={lowerTone}/>
          <stop offset="100%" stopColor={lowerTone}/>
        </linearGradient>
      </defs>
      <g opacity={played?1:.3}>
        <path d={path} vectorEffect="non-scaling-stroke" strokeWidth="1.2" strokeLinejoin="round" style={{fill:`url(#${fillId})`,stroke:`url(#${outlineId})`}}/>
      </g>
    </svg>;
  };
  const layer=(className:string)=>ribbonWaveform?ribbonLayer(className):<svg className={className} viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">{gradient&&!baseColor&&className==='native-player-waveform-base'?<><defs><linearGradient id={gradientId}><stop offset="0%" stopColor="var(--mini-waveform-tone-0,#25252b)"/><stop offset="50%" stopColor="var(--mini-waveform-tone-1,#24313b)"/><stop offset="100%" stopColor="var(--mini-waveform-tone-2,#362a30)"/></linearGradient></defs><path d={path} style={{fill:`url(#${gradientId})`}}/></>:columns&&className==='native-player-waveform-played'&&columnDesign==='original'?<><defs>{columnPaths.map((_,i)=><linearGradient key={i} id={`${gradientId}-column-${i}`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor={waveformHeightColor(columnLevels[Math.max(0,i-1)])}/><stop offset="1" stopColor={waveformHeightColor(columnLevels[i])}/></linearGradient>)}</defs>{columnPaths.map((d,i)=><path key={i} d={d} style={{fill:`url(#${gradientId}-column-${i})`}}/>)}</>:columns&&className==='native-player-waveform-played'?<><defs><linearGradient id={`${gradientId}-played`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={columnDesign==='neon'?100/Math.max(1,columnCount):100} y2="0" spreadMethod={columnDesign==='neon'?'repeat':'pad'}>{spectrumWaveformStops.map(([offset,color])=><stop key={offset} offset={`${offset}%`} stopColor={color}/>)}</linearGradient></defs><path d={path} style={{fill:`url(#${gradientId}-played)`}}/></>:<path d={path} style={className==='native-player-waveform-played'&&playedColor?{fill:playedColor}:className==='native-player-waveform-base'&&baseColor?{fill:baseColor}:undefined}/>}</svg>;
  return <span className="native-player-waveform" aria-hidden="true">{layer('native-player-waveform-base')}{layer('native-player-waveform-played')}</span>;
});

function useSeekPreview(duration: number, elapsed = 0, playing = false, visible = true, meterActive = false, lowPowerProgress = false) {
  const [, setSeekRevision] = useState(0);
  const seekRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const frame = useRef<number>();
  const pendingPaint = useRef<number | null>(null);
  const elapsedRef = useRef<HTMLSpanElement>(null);
  const remainingRef = useRef<HTMLSpanElement>(null);
  const paint = (value: number) => {
    const progress = duration > 0 ? Math.min(100, Math.max(0, value / duration * 100)) : 0;
    inputRef.current?.style.setProperty("--player-progress", `${progress}%`);
    hostRef.current?.style.setProperty("--seek-progress", `${progress}%`);
    if (inputRef.current) inputRef.current.value = String(value);
    if (elapsedRef.current && elapsedRef.current.textContent !== time(value)) elapsedRef.current.textContent = time(value);
    const remainingText = `-${time(Math.max(0, duration - value))}`;
    if (remainingRef.current && remainingRef.current.textContent !== remainingText) remainingRef.current.textContent = remainingText;
  };
  const animationState = useRef({elapsed, at: performance.now(), paint});
  useLayoutEffect(() => {
    animationState.current = {elapsed, at: performance.now(), paint};
  });
  useEffect(() => {
    if (!playing || !visible || duration <= 0) return;
    let animation: number | undefined;
    const budget=new VisualFrameBudget();
    let timer: number | undefined;
    const paintClock = (at: number) => {
      if (seekRef.current == null && inputRef.current) {
        const anchor = animationState.current;
        anchor.paint(continuousProgressElapsed(anchor.elapsed, anchor.at, at, duration, nativeMeterElapsed()));
      }
    };
    const tick = (at: number) => {
      if (budget.take(at)) paintClock(at);
      animation = requestAnimationFrame(tick);
    };
    const resume = () => {
      if (animation !== undefined) cancelAnimationFrame(animation);
      window.clearInterval(timer);
      if (document.hidden) return;
      budget.reset();
      if (meterActive || lowPowerProgress) {
        paintClock(performance.now());
        timer = window.setInterval(() => paintClock(performance.now()), lowPowerProgress ? 100 : 250);
      } else {
        animation = requestAnimationFrame(tick);
      }
    };
    resume();
    document.addEventListener('visibilitychange', resume);
    return () => {
      if (animation !== undefined) cancelAnimationFrame(animation);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [playing, visible, duration, meterActive, lowPowerProgress]);
  const updateSeek = (value: number) => {
    seekRef.current = value;
    pendingPaint.current = value;
    if (frame.current !== undefined) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      const next = pendingPaint.current;
      pendingPaint.current = null;
      if (next != null) paint(next);
    });
  };
  const clearSeek = () => {
    seekRef.current = null;
    pendingPaint.current = null;
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    setSeekRevision(value => value + 1);
  };
  useEffect(() => () => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
  }, []);
  return { seekRef, inputRef, hostRef, elapsedRef, remainingRef, updateSeek, clearSeek };
}

// Idle faces retain the selected layout while the next track's analysis is loading.
const idleMeter:AudioMeter={interval:.05,rms:[[],[]],peak:[[],[]]};
const idleSpectrum:AudioSpectrum={interval:.02,duration:0,frequencies:Array.from({length:32},(_,i)=>30*(20000/30)**(i/31)),levels:[[],[]]};

const MINI_PLAYER_VU_REQUEST_KEY='stats:mini-player-open-vu';
const playerMeterTrackKey=(track:{persistentID?:string;trackID?:string;title?:string;subtitle?:string;album?:string}|null|undefined)=>
  [track?.persistentID,track?.trackID,track?.title,track?.subtitle,track?.album].map(value=>String(value||'')).join('\u001f');

export function NativeMiniPlayer({ hidden, notify, onOpenPlayer }: { hidden?: boolean; notify: (message: string) => void; onOpenPlayer?: () => void }) {
  const { state } = useSyncExternalStore(subscribeNativePlayer, nativePlayerSnapshot, nativePlayerSnapshot);
  const readArtwork=useApiRefresh();
  const covers=readArtwork(()=>fetchJson('/artwork',true).data);
  const semantics = useSyncExternalStore(subscribeNativePlayerSemantics, nativePlayerSemanticSnapshot, nativePlayerSemanticSnapshot);
  const now = state?.nowPlaying;
  const [miniWaveform,setMiniWaveform]=useState<number[]|null>(null);
  const [miniVUAvailable,setMiniVUAvailable]=useState(false);
  const iphoneMini=!MAC_DESKTOP&&!IPAD_CONTENT_LAYOUT;
  useEffect(()=>{
    let live=true;
    setMiniWaveform(null);
    setMiniVUAvailable(false);
    if(!now?.title)return()=>{live=false;};
    const track={title:now.title,artist:now.subtitle,album:now.album};
    void (async()=>{
      const status=await loadNASWaveformStatus(track);
      if(!live)return;
      setMiniVUAvailable(status.available);
      if(!status.available||iphoneMini)return;
      if(!MAC_DESKTOP&&!status.bars?.length)return;
      const bars=status.bars?.length?status.bars:(await generateNASWaveform(track)).bars;
      if(live)setMiniWaveform(bars);
    })().catch(()=>{});
    return()=>{live=false;};
  },[now?.persistentID,now?.trackID,now?.title,now?.subtitle,now?.album]);
  const songDetail = useNativeSongDetail(now);
  const seekPreview = useSeekPreview(now?.duration || 0, now?.elapsed || 0, !!now?.playing, !hidden, false, iphoneMini);
  const { seekRef } = seekPreview;
  const seekPending = useRef(false);
  const seekTimeout = useRef<number | null>(null);
  const miniRef = useRef<HTMLDivElement>(null);
  const holdScrub = useRef<{pointerId:number;startX:number;startY:number;startElapsed:number;active:boolean;changed:boolean;timer?:number}|null>(null);
  const suppressScrubClick = useRef(false);
  const suppressScrubTimeout = useRef<number>();
  const visible = !hidden && hasTrack(now?.title);
  const finishSeek = () => {
    seekPending.current = false;
    seekPreview.clearSeek();
    if (seekTimeout.current != null) window.clearTimeout(seekTimeout.current);
    seekTimeout.current = null;
  };
  useEffect(() => {
    finishSeek();
  }, [now?.persistentID]);
  useEffect(() => () => {
    if (seekTimeout.current != null) window.clearTimeout(seekTimeout.current);
    if (holdScrub.current?.timer != null) window.clearTimeout(holdScrub.current.timer);
    if (suppressScrubTimeout.current != null) window.clearTimeout(suppressScrubTimeout.current);
  }, []);
  useEffect(() => {
    const seek = seekRef.current;
    if (seekPending.current && seek != null && now?.elapsed != null && Math.abs(now.elapsed - seek) <= 1) finishSeek();
  }, [now?.elapsed]);
  useEffect(() => {
    const height = visible ? "90px" : "0px";
    document.documentElement.style.setProperty("--mini-player-h", height);
    document.body.style.setProperty("--mini-player-h", height);
    return () => {
      document.documentElement.style.setProperty("--mini-player-h", "0px");
      document.body.style.setProperty("--mini-player-h", "0px");
    };
  }, [visible]);
  if (!visible || !now) return null;
  const elapsed = seekRef.current ?? now.elapsed;
  const progress = now.duration > 0 ? Math.min(100, elapsed / now.duration * 100) : 0;
  const remaining = Math.max(0, now.duration - elapsed);
  const total = state?.queue.length ?? 0;
  const currentIndex = state?.currentIndex ?? -1;
  const queuePosition = nativeMiniQueuePosition(total, state?.shuffleMode === "songs" ? total - state.queue.filter((item,index)=>isUpcomingQueueItem(item,index,currentIndex)).length - 1 : currentIndex);
  const queueRemainingSeconds = remaining + (state?.queue || [])
    .filter((item, index) => isUpcomingQueueItem(item, index, currentIndex) && !isArchivedSong(item))
    .reduce((sum, item) => sum + Math.max(0, Number(item.duration) || 0), 0);
  const queueRemainingMinutes = Math.ceil(queueRemainingSeconds / 60);
  const semanticTrack = findNativePlayerSemanticTrack(now, semantics.tracks);
  const tones = nativePlayerTones(now, songDetail?.detail, semanticTrack);
  const shortcut = playerShortcut({ id: now.persistentID, trackID: now.trackID, title: now.title, artist: now.subtitle, album: now.album, year: now.year, duration: now.duration, inLibrary:now.inLibrary, storeId:now.storeId, catalogUrl:now.catalogUrl, titleTone:tones.song });
  const updateSeek = seekPreview.updateSeek;
  const commitSeek = () => {
    const position = seekRef.current;
    if (position === null || seekPending.current) return;
    seekPending.current = true;
    void runPlayerAction(() => seekNativePlayer(position), notify).then(() => {
      const actual = nativePlayerSnapshot().state?.nowPlaying?.elapsed;
      if (actual != null && Math.abs(actual - position) <= 1) finishSeek();
      else seekTimeout.current = window.setTimeout(finishSeek, 1800);
    });
  };
  const clearHoldScrub = () => {
    const current=holdScrub.current;
    if(current?.timer!=null)window.clearTimeout(current.timer);
    if(current?.active)miniRef.current?.classList.remove('is-hold-scrubbing');
    if(current&&miniRef.current?.hasPointerCapture?.(current.pointerId))miniRef.current.releasePointerCapture(current.pointerId);
    if(current?.active){
      if(suppressScrubTimeout.current!=null)window.clearTimeout(suppressScrubTimeout.current);
      suppressScrubTimeout.current=window.setTimeout(()=>{suppressScrubClick.current=false;},700);
    }
    holdScrub.current=null;
  };
  const beginHoldScrub = (event:ReactPointerEvent<HTMLDivElement>) => {
    const target=event.target as Element|null;
    if(!event.isPrimary||event.button!==0||target?.closest('.native-mini-control,.native-mini-art-button'))return;
    // The compact iPhone player no longer has a waveform above it, so the
    // visible progress strip must remain a long-press scrub surface. Prevent
    // the native range control from starting its own drag; this gesture owns
    // the pointer after the hold threshold instead.
    if(target?.closest('.native-mini-seek'))event.preventDefault();
    clearHoldScrub();
    const current={pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,startElapsed:seekRef.current??now.elapsed,active:false,changed:false,timer:undefined as number|undefined};
    holdScrub.current=current;
    current.timer=window.setTimeout(()=>{
      if(holdScrub.current!==current)return;
      current.timer=undefined;
      current.active=true;
      suppressScrubClick.current=true;
      miniRef.current?.setPointerCapture?.(current.pointerId);
      miniRef.current?.classList.add('is-hold-scrubbing');
      window.dispatchEvent(new CustomEvent('mini-player-scrub-start',{detail:{key:shortcutKey(shortcut)}}));
    },360);
  };
  const moveHoldScrub = (event:ReactPointerEvent<HTMLDivElement>) => {
    const current=holdScrub.current;
    if(!current||current.pointerId!==event.pointerId)return;
    const dx=event.clientX-current.startX,dy=event.clientY-current.startY;
    if(!current.active){
      if(Math.hypot(dx,dy)>14)clearHoldScrub();
      return;
    }
    event.preventDefault();event.stopPropagation();
    const width=Math.max(1,miniRef.current?.clientWidth||window.innerWidth);
    const next=Math.max(0,Math.min(now.duration,current.startElapsed+dx/width*now.duration));
    current.changed=current.changed||Math.abs(next-current.startElapsed)>=.25;
    updateSeek(next);
  };
  const endHoldScrub = (event:ReactPointerEvent<HTMLDivElement>) => {
    const current=holdScrub.current;
    if(!current||current.pointerId!==event.pointerId)return;
    if(current.active){
      event.preventDefault();event.stopPropagation();
      if(current.changed)commitSeek();
    }
    clearHoldScrub();
  };
  const cancelHoldScrub = (event:ReactPointerEvent<HTMLDivElement>) => {
    const current=holdScrub.current;
    if(!current||current.pointerId!==event.pointerId)return;
    if(current.active&&current.changed)commitSeek();
    clearHoldScrub();
  };
  const openMiniVU=()=>{
    try{window.sessionStorage.setItem(MINI_PLAYER_VU_REQUEST_KEY,playerMeterTrackKey(now));}catch{}
    onOpenPlayer?.();
  };
  return <div ref={miniRef} className={`native-mini-player${miniWaveform?' has-waveform':''}${iphoneMini?' has-vu-shortcut':''}`} role="group" aria-label="Bài đang phát"
    onPointerDownCapture={beginHoldScrub} onPointerMoveCapture={moveHoldScrub} onPointerUpCapture={endHoldScrub} onPointerCancelCapture={cancelHoldScrub}
    onClickCapture={event=>{if(!suppressScrubClick.current)return;suppressScrubClick.current=false;if(suppressScrubTimeout.current!=null)window.clearTimeout(suppressScrubTimeout.current);event.preventDefault();event.stopPropagation();}}>
    <div ref={seekPreview.hostRef} className="native-mini-waveform" style={{'--seek-progress':`${progress}%`} as CSSProperties}>{miniWaveform&&<PlayerWaveform bars={miniWaveform} gradient/>}</div>
    <input ref={seekPreview.inputRef} className="native-mini-seek" type="range" min="0" max={Math.max(now.duration, 1)} step="any"
      value={Math.min(elapsed, Math.max(now.duration, 1))} aria-label="Vị trí phát"
      style={{ "--player-progress": `${progress}%` } as CSSProperties}
      onInput={event => updateSeek(Number(event.currentTarget.value))}
      onChange={event => updateSeek(Number(event.currentTarget.value))}
      onPointerDown={event => event.stopPropagation()}
      onPointerMove={event => event.stopPropagation()}
      onPointerUp={event => { event.stopPropagation(); commitSeek(); }}
      onPointerCancel={event => { event.stopPropagation(); commitSeek(); }}
      onKeyUp={event => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") commitSeek(); }} />
    <div className="native-mini-main">
      <ShortcutTarget entity={shortcut} tapMenu><button type="button" className="native-mini-art-button" aria-label={`Mở menu bài hát: ${now.title}`}>
        <PlayerArtwork coverCandidates={playerCoverCandidates(covers,now,semanticTrack)} id={now.persistentID} title={now.title} statsLine={now.inLibrary === false ? undefined : now.statsLine || semanticRankLine(semanticTrack)} rankComparison={now.rankComparison || semanticTrack?.allTimeComparison} detail={songDetail?.detail} className="native-mini-art" />
      </button></ShortcutTarget>
      <button type="button" className="native-mini-copy" aria-label={`Mở Now Playing: ${now.title}`} onClick={onOpenPlayer}>
          <strong><span className={`native-mini-title tone-${tones.song}`}>{now.title}</span><span className="native-mini-duration-group"><small className={`tone-${tones.duration}`}>{time(now.duration)}</small><CurrentPlayAdjustment milli={now.adjustmentMilli}/></span></strong>
          <span className="native-mini-bottom">
            <span className="native-mini-album-line">
              {now.subtitle && <span className={`native-mini-album ell tone-${tones.artist}`}>{now.subtitle}</span>}
              {now.year && <span className={`native-mini-year tone-${tones.year}`}>{now.year}</span>}
              {queuePosition && <span className="native-mini-queue-count" aria-label={`Bài ${queuePosition.current} trong tổng số ${queuePosition.total} bài trong queue`}>{queuePosition.current}/{queuePosition.total}<b aria-hidden="true">♪</b></span>}
              <span className="native-mini-remaining" aria-label={`Tổng thời gian queue còn lại: ${queueDuration(queueRemainingMinutes)}`}>-{queueDuration(queueRemainingMinutes)}</span>
            </span>
          </span>
      </button>
    </div>
    {MAC_DESKTOP&&<button type="button" className="native-mini-control" aria-label="Bài trước"
      onClick={() => void runPlayerAction(() => controlNativePlayer("previous"), notify)}><PlayerIcon name="previous" /></button>}
    {iphoneMini&&state&&<MiniPlayerModes state={state} vuAvailable={miniVUAvailable} onOpenPlayer={onOpenPlayer} onOpenVU={openMiniVU} notify={notify}/>}
    <button type="button" className="native-mini-control" aria-label={now.playing ? "Tạm dừng" : "Phát"}
      onClick={() => void runPlayerAction(() => controlNativePlayer("playpause"), notify)}><PlayerIcon name={now.playing ? "pause" : "play"} /></button>
    <button type="button" className="native-mini-control" aria-label="Bài tiếp theo"
      onClick={() => void runPlayerAction(() => controlNativePlayer("next"), notify)}><PlayerIcon name="next" /></button>
  </div>;
}

type AmbientNowPlaying = NonNullable<ReturnType<typeof nativePlayerSnapshot>['state']>['nowPlaying'];
let cachedAmbientNow: AmbientNowPlaying | undefined;
let cachedAmbientKey = '';
function ambientNowPlayingSnapshot(): AmbientNowPlaying | undefined {
  const now = nativePlayerSnapshot().state?.nowPlaying;
  const key = now && hasTrack(now.title)
    ? `${now.persistentID || ''}\u001f${now.trackID || ''}\u001f${now.title}\u001f${now.subtitle || ''}\u001f${now.album || ''}`
    : '';
  if (key === cachedAmbientKey) return cachedAmbientNow;
  cachedAmbientKey = key;
  cachedAmbientNow = key ? now : undefined;
  return cachedAmbientNow;
}

function PlayerAmbientArtwork({size=128}:{size?:number}) {
  const now=useSyncExternalStore(subscribeNativePlayer,ambientNowPlayingSnapshot,ambientNowPlayingSnapshot);
  const id=now&&hasTrack(now.title)?now.persistentID:'';
  const readArtwork=useApiRefresh();
  const covers=readArtwork(()=>fetchJson('/artwork',true).data);
  const semantics=useSyncExternalStore(subscribeNativePlayerSemantics,nativePlayerSemanticSnapshot,nativePlayerSemanticSnapshot);
  const semantic=now?findNativePlayerSemanticTrack(now,semantics.tracks):undefined;
  const [rejected,setRejected]=useState<{id:string;urls:string[]}>({id:'',urls:[]});
  const cover=now?playerCoverCandidates(covers,now,semantic).find(url=>rejected.id!==id||!rejected.urls.includes(url)):undefined;
  const artwork=usePlayerArtwork(id,!!id&&!cover,size);
  const source=cover||artwork.source;
  useLayoutEffect(()=>prepareWaveformPalette(id),[id]);
  if(!id||!source)return null;
  return <AmbientArtwork key={`${id}:${source}`} src={source} crossOrigin="anonymous" alt="" decoding="async"
    onError={()=>{if(cover)setRejected(previous=>({id,urls:[...(previous.id===id?previous.urls:[]),cover]}));}}
    onArtworkLoad={image=>applyAmbientPlaylistPalette(image,id)}/>;
}

export function NativeAppBackdrop({className=''}:{className?:string}={}) {
  return <div className={`native-app-backdrop${className?` ${className}`:''}`} aria-hidden="true"><PlayerAmbientArtwork/></div>;
}

const WAVEFORM_PALETTE_STORAGE='stats:waveform-palettes:v1';
const WAVEFORM_PALETTE_FALLBACK=['hsl(220 12% 18%)','hsl(210 18% 22%)','hsl(340 13% 24%)'];
const waveformPaletteCache=new Map<string,string[]>();
const vuDominantColorCache=new Map<string,string>();
let waveformPaletteCacheReady=false;
function hydrateWaveformPaletteCache(){
  if(waveformPaletteCacheReady)return;
  waveformPaletteCacheReady=true;
  try {
    const stored=JSON.parse(localStorage.getItem(WAVEFORM_PALETTE_STORAGE)||'{}');
    Object.entries(stored).slice(-80).forEach(([key,value])=>{
      if(Array.isArray(value)&&value.length===3&&value.every(color=>typeof color==='string'))waveformPaletteCache.set(key,value);
    });
  } catch {}
}
function writeWaveformPalette(colors:string[]){
  colors.slice(0,3).forEach((color,index)=>document.documentElement.style.setProperty(`--mini-waveform-tone-${index}`,color));

}
function prepareWaveformPalette(artworkID:string){
  hydrateWaveformPaletteCache();
  writeWaveformPalette(waveformPaletteCache.get(artworkID)||WAVEFORM_PALETTE_FALLBACK);
  document.documentElement.style.setProperty('--vu-artwork-color',vuDominantColorCache.get(artworkID)||'#78bed1');
}
function rememberWaveformPalette(artworkID:string,colors:string[]){
  waveformPaletteCache.delete(artworkID);
  waveformPaletteCache.set(artworkID,colors);
  while(waveformPaletteCache.size>80)waveformPaletteCache.delete(waveformPaletteCache.keys().next().value!);
  try {
    const recent=Array.from(waveformPaletteCache.entries()).slice(-80);
    localStorage.setItem(WAVEFORM_PALETTE_STORAGE,JSON.stringify(Object.fromEntries(recent)));
  } catch {}
}
export function applyAmbientPlaylistPalette(image:HTMLImageElement,waveformArtworkID='') {
  try {
    const canvas=document.createElement('canvas');
    canvas.width=24; canvas.height=24;
    const context=canvas.getContext('2d',{willReadFrequently:true});
    if(!context)return;
    context.drawImage(image,0,0,canvas.width,canvas.height);
    const palette=ambientFlatPalette(context.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height);
    palette.forEach((color,index)=>document.documentElement.style.setProperty(`--playlist-tone-${index}`,color));
    // Only the current Now Playing artwork owns waveform colors. Detail-page
    // artwork may finish loading later, but it must never recolor this track.
    if(waveformArtworkID&&waveformArtworkID===nativePlayerSnapshot().state?.nowPlaying?.persistentID){
      const rawPalette=ambientFlatPalette(context.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height,false,true);
      const dominant=rawPalette[0]?.match(/^hsl\(([\d.]+) ([\d.]+)% ([\d.]+)%\)$/);
      if(dominant){
        // Keep the most populous cluster's hue/saturation; lift only lightness for legibility.
        const color=`hsl(${dominant[1]} ${dominant[2]}% 58%)`;
        vuDominantColorCache.delete(waveformArtworkID);
        vuDominantColorCache.set(waveformArtworkID,color);
        if(vuDominantColorCache.size>80)vuDominantColorCache.delete(vuDominantColorCache.keys().next().value!);
        document.documentElement.style.setProperty('--vu-artwork-color',color);
      }
      const candidates=[...rawPalette]
        .sort((a,b)=>Number(a.match(/ (\d+)%\)$/)?.[1]??50)-Number(b.match(/ (\d+)%\)$/)?.[1]??50))
        .slice(0,5);
      const colors=[candidates[0],candidates[2]||candidates[1],candidates[4]||candidates[candidates.length-1]].filter((color):color is string=>!!color);
      if(colors.length===3){writeWaveformPalette(colors);rememberWaveformPalette(waveformArtworkID,colors);}
    }
  } catch {}
}


type QueueDragPreview = { from: number; target: number; mode: "move" } | null;
const QUEUE_ROW_HEIGHT = 50;

type QueueRowProps = {
  item: NativePlayerQueueItem; queue: NativePlayerQueueItem[]; index: number; busy: boolean;
  editable: boolean; horizontalGrid?: boolean; history?: boolean; shiftY: number; covers?: PlayerCovers; semantic?: NativePlayerSemanticTrack;
  rowRef?: (node: HTMLDivElement | null) => void;
  onPreview: (preview: QueueDragPreview) => void;
  onMove: (to: number) => void;
  onPlayFromHere?: (index: number) => void;
  onDelete?: (index: number) => void;
  onClear?: () => void;
  zones?:SongMetadataZones;
};

function QueueRow({ item, queue, index, busy, editable, horizontalGrid = false, history = false, shiftY, semantic, covers, rowRef, onPreview, onMove, onPlayFromHere, onDelete, onClear, zones }: QueueRowProps) {
  const coverCandidates=playerCoverCandidates(covers,item,semantic);
  const matchesCurrentNativeSong=useCurrentNativeSong(item,true);
  const tones = nativePlayerTones(item, { allTime: { minutes: item.minutes } }, semantic);
  const added = item.inLibrary !== false && item.dateAdded ? {
    label: addedAgeLabel(item.dateAdded),
    tone: addedTone(item.dateAdded, new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)),
  } : null;
  const resolvedLastPlayed=latestLastPlayed(item.lastPlayed,semantic?.lastPlayed);
  const count = queue.length;
  const currentIndex = queue.findIndex(track => track.current);
  const firstMovableIndex = currentIndex >= 0 ? currentIndex + 1 : 0;
  const openShortcut = useShortcutMenu();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const dismissTimer = useRef<ReturnType<typeof setTimeout>>();
  const recoveryTimer = useRef<ReturnType<typeof setTimeout>>();
  const frame = useRef<number>();
  const skipClick = useRef(false);
  const longPressDrag = useRef(false);
  const lastTapAt = useRef(0);
  const tapTimer = useRef<ReturnType<typeof setTimeout>>();
  const tapAnchor = useRef<{ x: number; y: number }>();
  const settling = useRef(false);
  const gesture = useRef({ tracking: false, active: false, mode: "none" as "none" | "move" | "remove", x: 0, y: 0, dx: 0, dy: 0, target: index });
  const pointerMoveHandler = useRef<(event: globalThis.PointerEvent) => void>(() => {});
  const pointerUpHandler = useRef<() => void>(() => {});
  const resetHandler = useRef<() => void>(() => {});
  const globalPointerMove = useRef((event: globalThis.PointerEvent) => pointerMoveHandler.current(event));
  const globalPointerUp = useRef(() => pointerUpHandler.current());
  const globalPointerCancel = useRef(() => resetHandler.current());
  const globalTouchMove = useRef((event: globalThis.TouchEvent) => { if (gesture.current.active) event.preventDefault(); });
  const [drag, setDrag] = useState({ active: false, mode: "none" as "none" | "move" | "remove", dx: 0, dy: 0, target: index });
  const detachGestureListeners = () => {
    window.removeEventListener("pointermove", globalPointerMove.current);
    window.removeEventListener("pointerup", globalPointerUp.current);
    window.removeEventListener("pointercancel", globalPointerCancel.current);
    window.removeEventListener("touchmove", globalTouchMove.current);
  };
  const attachGestureListeners = () => {
    detachGestureListeners();
    window.addEventListener("pointermove", globalPointerMove.current, { passive: false });
    window.addEventListener("pointerup", globalPointerUp.current);
    window.addEventListener("pointercancel", globalPointerCancel.current);
  };
  const blockTouchScroll = () => {
    window.removeEventListener("touchmove", globalTouchMove.current);
    window.addEventListener("touchmove", globalTouchMove.current, { passive: false });
  };
  useEffect(() => () => {
    clearTimeout(timer.current);
    clearTimeout(tapTimer.current);
    clearTimeout(dismissTimer.current);
    clearTimeout(recoveryTimer.current);
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    detachGestureListeners();
  }, []);
  const reset = () => {
    clearTimeout(timer.current);
    clearTimeout(dismissTimer.current);
    clearTimeout(recoveryTimer.current);
    longPressDrag.current = false;
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    gesture.current.tracking = false;
    gesture.current.active = false;
    gesture.current.mode = "none";
    settling.current = false;
    detachGestureListeners();
    onPreview(null);
    setDrag({ active: false, mode: "none", dx: 0, dy: 0, target: index });
  };
  const paintDrag = (next: { active: boolean; mode: "none" | "move" | "remove"; dx: number; dy: number; target: number }) => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      setDrag(next);
    });
  };
  const shortcut = () => playerShortcut({ ...item, trackID: item.trackID, titleTone:tones.song, bulkSelectable:history?undefined:editable, historySelectable:!!history }, history ? undefined : {
      kind: "nativeQueue",
      items: queue.map(track => ({ persistentId:track.inLibrary===false?undefined:track.id,storeId:track.storeId,catalogUrl:track.catalogUrl,artist: track.artist, title: track.title, album: track.album, year: track.year, duration: track.duration })),
      index,
      label: "Queue",
    });
  const shortcutEntity = shortcut();
  const shortcutSelection = useShortcutSelection(shortcutEntity);
  const shortcutKeyValue = shortcutKey(shortcutEntity);
  const menu = (anchor?: { x: number; y: number }) => openShortcut?.(shortcutEntity, anchor);
  useEffect(() => {
    const matches = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string }>).detail;
      return !detail?.key || detail.key === shortcutKeyValue;
    };
    const onItemGesture = (event: Event) => {
      const detail = (event as CustomEvent<{ action?: string; key?: string }>).detail;
      if (!matches(event) || detail?.key !== shortcutKeyValue || !editable) return;
      if (detail.action === 'item-delete-queue') onDelete?.(index);
      else if (detail.action === 'item-clear-queue') onClear?.();
    };
    window.addEventListener('gesture-item-action', onItemGesture);
    return () => {
      window.removeEventListener('gesture-item-action', onItemGesture);
    };
  }, [editable, index, onClear, onDelete, shortcutKeyValue]);
  const pointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (busy || settling.current || !event.isPrimary || event.button !== 0) return;
    if(MAC_DESKTOP&&(event.metaKey||event.shiftKey)){
      event.preventDefault();clearTimeout(tapTimer.current);lastTapAt.current=0;skipClick.current=false;
      return;
    }
    tapAnchor.current = { x: event.clientX, y: event.clientY };
    // The native click path is more reliable than a window-level pointerup on
    // macOS (especially for non-editable Apple Music queues).
    if (MAC_DESKTOP && !editable) return;
    const secondTap = Date.now() - lastTapAt.current < 360;
    if (!MAC_DESKTOP && secondTap) {
      clearTimeout(tapTimer.current);
      lastTapAt.current = 0;
      skipClick.current = true;
      gesture.current.tracking = false;
      detachGestureListeners();
      onPlayFromHere?.(index);
      return;
    }
    if (!editable && !MAC_DESKTOP) return;
    attachGestureListeners();
    gesture.current = { tracking: true, active: false, mode: "none", x: event.clientX, y: event.clientY, dx: 0, dy: 0, target: index };
    clearTimeout(timer.current);
    if (!editable) return;
    timer.current = setTimeout(() => {
      longPressDrag.current = true;
      gesture.current.active = true;
      gesture.current.mode = "none";
      skipClick.current = true;
      blockTouchScroll();
      setDrag({ active: true, mode: "none", dx: 0, dy: 0, target: index });
    }, 520);
  };
  const pointerMove = (event: globalThis.PointerEvent) => {
    const current = gesture.current;
    if (!current.tracking) return;
    const dx = event.clientX - current.x, dy = event.clientY - current.y;
    if (!current.active) {
      if (!horizontalGrid && editable && dx < -12 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        clearTimeout(timer.current);
        longPressDrag.current = false;
        current.active = true;
        current.mode = "remove";
        skipClick.current = true;
        blockTouchScroll();
        setDrag({ active: true, mode: "remove", dx: 0, dy: 0, target: index });
      } else if (Math.hypot(dx, dy) > 10) {
        clearTimeout(timer.current);
        longPressDrag.current = false;
        current.tracking = false;
        detachGestureListeners();
        return;
      } else {
        return;
      }
    }
    event.preventDefault();
    current.dx = dx; current.dy = dy;
    if (!editable) return;
    if (current.mode === "none") {
      if (!horizontalGrid && dx < -18 && Math.abs(dx) > Math.abs(dy)) {
        current.mode = "remove";
      } else if ((horizontalGrid ? Math.hypot(dx,dy) : Math.abs(dy)) > 18 && editable) {
        current.mode = "move";
        blockTouchScroll();
        if(!horizontalGrid)onPreview({ from: index, target: index, mode: "move" });
      }
    }
    if (current.mode === "remove") {
      const offset = Math.max(-Math.min(320, window.innerWidth * .72), Math.min(0, dx));
      paintDrag({ active: true, mode: "remove", dx: offset, dy: 0, target: index });
    } else if (current.mode === "move") {
      if(horizontalGrid){
        const rows=Array.from(document.querySelectorAll<HTMLElement>('.is-vu-mode .native-queue-upcoming [data-queue-index]'));
        const hit=rows.find(row=>{
          if(Number(row.dataset.queueIndex)===index)return false;
          const rect=row.getBoundingClientRect();
          return event.clientX>=rect.left&&event.clientX<=rect.right&&event.clientY>=rect.top&&event.clientY<=rect.bottom;
        });
        if(hit)current.target=Number(hit.dataset.queueIndex);
        paintDrag({active:true,mode:"move",dx,dy,target:current.target});
        return;
      }
      const distance = Math.abs(dy);
      const rowOffset = distance < 46 ? 0 : 1 + Math.floor((distance - 46) / QUEUE_ROW_HEIGHT);
      const target = Math.max(firstMovableIndex, Math.min(count - 1, index + Math.sign(dy) * rowOffset));
      if (target !== current.target) {
        current.target = target;
        onPreview({ from: index, target, mode: "move" });
      }
      paintDrag({ active: true, mode: "move", dx: 0, dy, target: current.target });
    }
  };
  const pointerUp = () => {
    if (!gesture.current.tracking) return;
    clearTimeout(timer.current);
    const current = gesture.current;
    if (!current.active) {
      current.tracking = false;
      detachGestureListeners();
      return;
    }
    skipClick.current = true;
    if (current.mode === "remove" && current.dx <= -Math.min(96, window.innerWidth * .24) && onDelete) {
      settling.current = true;
      gesture.current.tracking = false;
      gesture.current.active = false;
      detachGestureListeners();
      onPreview(null);
      setDrag({ active: false, mode: "remove", dx: -window.innerWidth, dy: 0, target: index });
      dismissTimer.current = setTimeout(() => onDelete(index), 150);
      recoveryTimer.current = setTimeout(reset, 900);
      return;
    }
    if (current.mode === "move" && current.target !== index) {
      const target = current.target;
      settling.current = true;
      gesture.current.tracking = false;
      gesture.current.active = false;
      onMove(target);
      reset();
      return;
    }
    reset();
  };
  pointerMoveHandler.current = pointerMove;
  pointerUpHandler.current = pointerUp;
  resetHandler.current = reset;
  const macPointerTap = () => {
    if (busy || gesture.current.active || skipClick.current) return;
    // The browser dispatches click immediately after pointerup. Let the click
    // path toggle selection exactly once instead of selecting and deselecting
    // the same row in one physical click.
    if (shortcutSelection.selectionMode) return;
    const now = Date.now();
    if (now - lastTapAt.current < 360) {
      clearTimeout(tapTimer.current);
      lastTapAt.current = 0;
      onPlayFromHere?.(index);
      return;
    }
    lastTapAt.current = now;
    clearTimeout(tapTimer.current);
    tapTimer.current = setTimeout(() => {
      if (lastTapAt.current !== now) return;
      lastTapAt.current = 0;
      menu(tapAnchor.current);
    }, 320);
  };
  const rowStyle = { "--queue-drag-x": `${drag.dx}px`, "--queue-drag-y": `${drag.mode === "move" ? drag.dy : 0}px`, "--queue-shift-y": `${shiftY}px` } as CSSProperties;
  const queueZones=zones||{row1:['title','duration'],row2:['artist','year','added'],row3:[],right:['lastPlayed']};
  const renderMetadataZone=(zone:SongMetadataZone)=>{
    let metrics=false;
    const nodes=queueZones[zone].flatMap(key=>{
      if(key==='index')return [<span key="index" className="native-queue-index num">{index+1}.</span>];
      if(key==='title')return [<span key="title" className={`native-queue-title tone-${tones.song}`} style={{color:`var(--meta-${tones.song})`}}>{item.title}</span>];
      if(key==='duration')return [<small key="duration" className={`native-queue-duration tone-${tones.duration}`} style={{color:`var(--meta-${tones.duration})`}}>{time(item.duration)}</small>];
      if(key==='artist')return item.artist?[<span key="artist" className={`native-queue-artist tone-${tones.artist}`} style={{color:`var(--meta-${tones.artist})`}}>{item.artist}</span>]:[];
      if(key==='album')return item.album?[<span key="album" className={`native-queue-album tone-${tones.album}`} style={{color:`var(--meta-${tones.album})`}}>{item.album}</span>]:[];
      if(key==='year')return item.year?[<span key="year" className={`native-queue-year tone-${tones.year}`} style={{color:`var(--meta-${tones.year})`}}>{item.year}</span>]:[];
      if(key==='added')return added?[<span key="added" className={`native-queue-added tone-${added.tone}`} style={{color:`var(--meta-${added.tone})`}} aria-description={`Thêm vào thư viện: ${fmtWhen(item.dateAdded)}`}>{added.label}</span>]:[];
      if(key==='lastPlayed')return resolvedLastPlayed?[<span key="lastPlayed" className="native-queue-last-played" style={{color:lastPlayedColor(resolvedLastPlayed)||'var(--meta-gray)'}} aria-description={`Lần nghe cuối: ${fmtWhen(resolvedLastPlayed)}`}><LastPlayedText text={`▷${elapsedAgeLabel(resolvedLastPlayed)}`}/></span>]:[];
      if(key==='rank')return semantic?.allTimeRank?[<span key="rank" className="native-queue-rank num">#{semantic.allTimeRank}</span>]:[];
      if((key==='plays'||key==='listening')&&!metrics){metrics=true;return [<NativeQueueListeningStatus key="metrics" track={item} semantic={semantic}/>];}
      return [];
    });
    if(zone==='row2')nodes.push(<SongFileIndicator key="fileStatus" track={item}/>);
    return nodes.length?<span className={`native-queue-config-row native-queue-config-${zone}`}>{nodes}</span>:null;
  };
  const recentlyPlayed=playedWithinRecentThreshold(resolvedLastPlayed);
  return <div ref={rowRef} className={`native-queue-row${item.current ? " current" : ""}${matchesCurrentNativeSong ? " is-current-native-song" : ""}${recentlyPlayed ? " recently-played" : ""}${shiftY ? " shifting" : ""}${drag.active ? " gesture-active" : ""}${drag.mode === "remove" ? " swiping" : ""}${drag.mode === "move" ? " moving" : ""}${shortcutSelection.selectionMode&&(editable||history) ? " bulk-selection-target" : ""}${shortcutSelection.selected ? " is-bulk-selected" : ""}`}
    data-player-item-id={item.id} data-queue-index={index} data-queue-zone={history ? "history" : "upcoming"}
    aria-selected={shortcutSelection.selectionMode&&(editable||history)?shortcutSelection.selected:undefined}
    style={rowStyle}>
    {editable && <span className="native-queue-delete-cue" aria-hidden="true"><PlayerIcon name="trash" /></span>}
    <button type="button" className="native-queue-play" data-shortcut-key={shortcutKeyValue} onClick={event => {
      event.preventDefault();
      event.stopPropagation();
      if (skipClick.current) { skipClick.current = false; return; }
      if(MAC_DESKTOP&&(event.metaKey||event.shiftKey)&&(editable||history)){
        clearTimeout(tapTimer.current);lastTapAt.current=0;
        if(event.shiftKey)shortcutSelection.range();else shortcutSelection.toggle();
        return;
      }
      if (shortcutSelection.selectionMode&&(editable||history)) { shortcutSelection.toggle(); return; }
      if (MAC_DESKTOP) {
        if (event.detail === 0) menu(tapAnchor.current);
        return;
      }
      const now = Date.now();
      if (now - lastTapAt.current < 360) {
        clearTimeout(tapTimer.current);
        lastTapAt.current = 0;
        return;
      }
      lastTapAt.current = now;
      clearTimeout(tapTimer.current);
      tapTimer.current = setTimeout(() => {
        if (lastTapAt.current !== now) return;
        lastTapAt.current = 0;
        menu(MAC_DESKTOP ? tapAnchor.current : undefined);
      }, 320);
    }} onPointerDown={pointerDown} onPointerUp={event => {
      if (!MAC_DESKTOP || event.pointerType !== "mouse" || !event.isPrimary || event.button !== 0) return;
      if(event.metaKey||event.shiftKey)return;
      macPointerTap();
    }}
    onContextMenu={event => {
      event.preventDefault();event.stopPropagation();
      if (gesture.current.tracking) return;
      skipClick.current = true;
      menu({ x: event.clientX, y: event.clientY });
    }}
    disabled={busy} aria-label={`Mở menu bài hát: ${item.title}`}>
      <PlayerArtwork coverCandidates={coverCandidates} id={item.id} title={item.title} statsLine={item.statsLine || semanticRankLine(semantic)} rankComparison={item.rankComparison || semantic?.allTimeComparison} className="native-queue-art" lazy artworkSize={96} />
      <span className="native-queue-copy">
        {renderMetadataZone('row1')}{renderMetadataZone('row2')}{renderMetadataZone('row3')}
      </span>
      <span className="native-queue-status">{item.inLibrary===false ? <SavedQueueStreams track={{title:item.title,artist:item.artist,album:item.album || '',durationSeconds:item.duration || 0}} fallback={renderMetadataZone('right')}/> : renderMetadataZone('right')}</span>
    </button>
  </div>;
}

const MemoQueueRow = memo(QueueRow, (previous, next) =>
  previous.item === next.item
  && previous.queue === next.queue
  && previous.index === next.index
  && previous.busy === next.busy
  && previous.editable === next.editable
  && previous.history === next.history
  && previous.shiftY === next.shiftY
  && previous.covers === next.covers
  && previous.semantic === next.semantic
  && previous.zones === next.zones
  && !!previous.rowRef === !!next.rowRef
);

function LyricsModeButton({enabled,mode,onToggle,onMode,meterDesign,shuffleIndicator=false,disabled=false,className=''}:{enabled:boolean;mode:'static'|'synced';onToggle:()=>void;onMode:()=>void;meterDesign?:ReturnType<typeof readMeterDesign>;shuffleIndicator?:boolean;disabled?:boolean;className?:string}) {
  const actions=useRef({onToggle,onMode});actions.current={onToggle,onMode};
  const suppress=useRef(false);
  const origin=useRef<{id:number;x:number;y:number}|null>(null);
  const hold=useMemo(()=>createLyricHold(()=>{suppress.current=true;actions.current.onToggle();}),[]);
  useEffect(()=>{
    const cancel=()=>{hold.cancel();origin.current=null;};
    window.addEventListener('pointerup',cancel);window.addEventListener('pointercancel',cancel);window.addEventListener('blur',cancel);
    return ()=>{cancel();window.removeEventListener('pointerup',cancel);window.removeEventListener('pointercancel',cancel);window.removeEventListener('blur',cancel);};
  },[hold]);
  return <button type="button" disabled={disabled} className={`native-player-mode ${meterDesign?"native-player-mode-vu":"native-player-mode-lyrics"}${enabled?' active':''}${shuffleIndicator?' has-shuffle-indicator':''} ${className}`} aria-pressed={enabled} data-lyrics-mode={mode}
    aria-label={shuffleIndicator?'Shuffle đang bật · nhấn để tắt Shuffle':meterDesign?`VU / Spectrum · ${meterDesign} · nhấn đổi mẫu, giữ để bật/tắt`:mode==='static'?'Chuyển sang lời đồng bộ':'Chuyển sang lời tĩnh'}
    aria-description={shuffleIndicator?'Nhấn để tắt Shuffle; giữ 0,5 giây để mở VU / Spectrum.':meterDesign?'Nhấn để đổi mẫu; giữ 0,5 giây để bật/tắt VU / Spectrum.':`${enabled?'Lyrics đang bật':'Lyrics đang tắt'}. Nhấn để đổi tĩnh/động; giữ 0,5 giây để bật/tắt.`}
    onPointerDown={event=>{hold.cancel();suppress.current=false;if(!event.isPrimary||event.button!==0)return;origin.current={id:event.pointerId,x:event.clientX,y:event.clientY};event.currentTarget.setPointerCapture(event.pointerId);hold.start(event.pointerId,event.clientX,event.clientY,0);}}
    onPointerMove={event=>{const o=origin.current;if(o&&(event.pointerId!==o.id||Math.hypot(event.clientX-o.x,event.clientY-o.y)>8)){suppress.current=true;hold.cancel();}}}
    onPointerUp={()=>hold.cancel()} onPointerCancel={()=>{hold.cancel();suppress.current=true;}} onLostPointerCapture={()=>hold.cancel()}
    onContextMenu={event=>event.preventDefault()} onClick={()=>{if(suppress.current){suppress.current=false;return;}actions.current.onMode();}}
    onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();if(enabled)actions.current.onToggle();}}}>
    {shuffleIndicator?<PlayerIcon name="shuffle"/>:meterDesign?<MeterDesignIcon design={meterDesign}/>:<svg viewBox="0 0 24 24" aria-hidden="true" data-lyrics-icon={mode}>
      {mode==='static'?<path d="M4 6h16 M4 12h16 M4 18h11"/>:<><path d="M3 6h11 M3 12h8 M3 18h6 M18 16V5l3 2"/><ellipse cx="15.5" cy="17.5" rx="2.5" ry="2"/></>}
    </svg>}
  </button>;
}

export function NativePlayerLyrics({ trackID, title, artist, album, duration, elapsed, synced, onSeek, autoScrollOnly=false }: { trackID?: string; title: string; artist:string; album?:string; duration:number; elapsed: number; synced:boolean; onSeek:(at:number)=>void; autoScrollOnly?:boolean }) {
  const [data,setData]=useState<Lyrics|null>(null);
  const [error,setError]=useState<DiscoveryError|null>(null);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    setData(null);setError(null);
    if(!trackID&&(!title||!artist))return;
    const controller=new AbortController();
    loadLyrics(trackID,controller.signal,{title,artist,album,duration})
      .then(result=>{if(!controller.signal.aborted)setData(result);})
      .catch(reason=>{if(!controller.signal.aborted)setError(reason instanceof DiscoveryError?reason:new DiscoveryError('Chưa tải được lyrics. Hãy thử lại sau.'));});
    return ()=>controller.abort();
  },[trackID,title,artist,album,duration,attempt]);
  const host = useRef<HTMLElement>(null);
  const manualUntil = useRef(0);
  const seekAction = useRef(onSeek);
  seekAction.current=onSeek;
  const hold = useMemo(()=>createLyricTap(at=>{manualUntil.current=0;seekAction.current(at);}),[]);
  useEffect(()=>{
    const cancel=()=>hold.cancel();
    window.addEventListener('pointerup',cancel);
    window.addEventListener('pointercancel',cancel);
    window.addEventListener('blur',cancel);
    document.addEventListener('visibilitychange',cancel);
    return ()=>{cancel();window.removeEventListener('pointerup',cancel);window.removeEventListener('pointercancel',cancel);window.removeEventListener('blur',cancel);document.removeEventListener('visibilitychange',cancel);};
  },[hold]);
  const lines = useMemo(()=>synced?parseSyncedLyrics(data?.syncedLyrics):[],[data?.syncedLyrics,synced]);
  useEffect(()=>{hold.cancel();manualUntil.current=0;if(host.current){host.current.scrollTop=0;host.current.scrollLeft=0;}},[synced,hold]);
  const active = activeLyricIndex(lines, elapsed);
  const waiting = lyricWaitingIndex(lines, elapsed);
  useEffect(()=>{
    const container=host.current;
    if(!container)return;
    if(!autoScrollOnly && Date.now()<manualUntil.current)return;
    if(active>=0){
      const line=container.querySelector<HTMLElement>(`[data-lyric-index="${active}"]`);
      if(!line)return;
      if(MAC_DESKTOP&&container.closest('.is-vu-mode')){
        const bounds=container.getBoundingClientRect(), item=line.getBoundingClientRect();
        if(item.left<bounds.left+24||item.right>bounds.right-24){
          container.scrollTo({left:Math.max(0,container.scrollLeft+item.left-bounds.left-24),top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
        }
        return;
      }
      const top=container.scrollTop+line.getBoundingClientRect().top-container.getBoundingClientRect().top-container.clientHeight*.3;
      container.scrollTo({top:Math.max(0,top),behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
      return;
    }
    // Plain-lyrics proportional auto-scroll when manual scrolling is disabled.
    if(autoScrollOnly && data?.status==='found' && !lines.length && duration>0){
      const maxScroll=Math.max(0,container.scrollHeight-container.clientHeight);
      if(maxScroll>0){
        const ratio=Math.min(1,Math.max(0,elapsed/duration));
        container.scrollTo({top:maxScroll*ratio,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
      }
    }
  },[active,lines,autoScrollOnly,data?.status,duration,elapsed]);
  const pauseFollow=()=>{if(!autoScrollOnly)manualUntil.current=Date.now()+8000;};
  return <main ref={host} onWheel={()=>{hold.cancel();pauseFollow();}} onScroll={()=>hold.cancel()} onTouchStart={event=>{if(event.touches.length>1)hold.cancel();pauseFollow();}} onPointerDown={pauseFollow} className={`native-player-lyrics${lines.length?' has-synced-lyrics':''}`} aria-label={`Lyrics: ${title}`}>
    {MAC_DESKTOP&&<div className="mac-expanded-lyrics-heading"><span>LYRICS</span><strong>{title}</strong></div>}
    {!trackID&&(!title||!artist)?<p role="status">Thiếu tên bài hoặc nghệ sĩ để tìm lyrics.</p>
      :error?<div className="native-player-lyrics-status" role="status"><p>{error.message}</p><button type="button" onClick={()=>setAttempt(value=>value+1)}>Thử lại</button></div>
      :!data?<p role="status">Đang tìm lời bài hát…</p>
      :data.status==='found'?(lines.length?<div className="native-player-synced-lyrics">{lines.map((line,index)=><p key={`${line.at}:${index}`} data-lyric-index={index} role={line.text.trim()?'button':undefined} tabIndex={line.text.trim()?0:undefined} title={line.text.trim()?'Nhấn để tua đến dòng này':undefined} onKeyDown={event=>{if(line.text.trim()&&!event.repeat&&(event.key==='Enter'||event.key===' ')){event.preventDefault();manualUntil.current=0;seekAction.current(line.at);}}} onPointerDown={event=>{
          hold.cancel();
          if(!event.isPrimary||event.button!==0||!line.text.trim())return;
          event.currentTarget.setPointerCapture(event.pointerId);
          hold.start(event.pointerId,event.clientX,event.clientY,line.at);
        }} onPointerMove={event=>hold.move(event.pointerId,event.clientX,event.clientY)} onPointerUp={event=>hold.end(event.pointerId,event.clientX,event.clientY)} onPointerCancel={()=>hold.cancel()} onLostPointerCapture={()=>hold.cancel()} onContextMenu={event=>event.preventDefault()} className={index===active&&waiting<0?'is-current':''} aria-current={index===active?'true':undefined}>{line.text || '\u00a0'}{(!line.text.trim()||Boolean(lines[index+1]&&lines[index+1].at-line.at>20))&&<span className={`lyric-waiting${line.text.trim()?'':' is-blank-cue'}${index===waiting?' is-waiting':''}`} role={index===waiting?'status':undefined} aria-label={index===waiting?'Đang chờ câu tiếp theo':undefined} aria-hidden={index!==waiting||undefined}><i/><i/><i/></span>}</p>)}</div>:<div className="native-player-lyrics-text">{(data.text||'').split(MAC_DESKTOP?/\r?\n/:/\n\s*\n/).map((verse,index)=><p key={index}>{verse || '\u00a0'}</p>)}</div>)
      :<p>{data.status==='instrumental'?'Bài nhạc không lời.':'Chưa tìm thấy lời phù hợp cho bài này.'}</p>}
  </main>;
}

export function NowPlayingScreen({ c, onClose, persistent=false }: { c: Ctx; onClose?: () => void; persistent?: boolean }) {
  const snapshot = useSyncExternalStore(subscribeNativePlayer, nativePlayerSnapshot, nativePlayerSnapshot);
  const readArtwork=useApiRefresh();
  const covers=readArtwork(()=>fetchJson('/artwork',true).data);
  const semantics = useSyncExternalStore(subscribeNativePlayerSemantics, nativePlayerSemanticSnapshot, nativePlayerSemanticSnapshot);
  const interfacePreferences = useSyncExternalStore(subscribeInterfacePreferences, readInterfacePreferences, readInterfacePreferences);
  const showSection = (id: NowPlayingSectionId) => interfacePreferences.version !== 3 || interfacePreferences.nowPlaying.find(section => section.id === id)?.visible !== false;
  const zonesFor=(id:NowPlayingSectionId)=>interfacePreferences.songVariantZones[interfacePreferences.nowPlayingVariants[id]];
  const [nasWaveform,setNASWaveform]=useState<NASWaveformStatus|null>(null),[nasWaveformBusy,setNASWaveformBusy]=useState(false);
  const [waveformError,setWaveformError]=useState('');
  const waveformRequest = useRef(0);
  const waveformStatusTrack = useRef('');
  const sensitivityDb=useSyncExternalStore(subscribeMeterSensitivity,readMeterSensitivity,()=>0);
  const [vuDesign,setVuDesign]=useState(()=>readMeterDesign('vu'));
  const [spectrumDesign,setSpectrumDesign]=useState(()=>readMeterDesign('spectrum',SPECTRUM_DESIGNS));
  const [spectrum,setSpectrum]=useState<AudioSpectrum|null>(null),[spectrumMode,setSpectrumMode]=useState(false),[spectrumBusy,setSpectrumBusy]=useState(false);
  const spectrumRequest=useRef(0);
  const [vu,setVU]=useState<AudioMeter|null>(null),[vuOpen,setVUOpen]=useState(false),[vuBusy,setVUBusy]=useState(false);
  const lastReading = useRef<MeterReading>({ state: null, key: '' });
  const iosMeterActive = IOS_APP && !MAC_DESKTOP && (vuOpen || vuBusy);
  const missingTrack = iosMeterActive && !hasTrack(snapshot.state?.nowPlaying?.title);
  useEffect(()=>{if(iosMeterActive)playerDiagnostic(missingTrack?'meter-metadata-missing':'meter-metadata-ready');},[iosMeterActive,missingTrack]);
  const rawKey = playerMeterTrackKey(snapshot.state?.nowPlaying);
  // Missing metadata is not a stop command. Hold the face, freeze motion, and
  // wait for a real track identity or an explicit user close.
  const reading = iosMeterActive
    ? resolveIOSMeterReading(lastReading.current, snapshot.state, rawKey)
    : { state: snapshot.state, key: rawKey };
  useLayoutEffect(() => { lastReading.current = reading; });
  const state = reading.state;
  const now = state?.nowPlaying;
  const meterTrackKey = reading.key;
  const macMeterSession=useRef(new MacMeterSession());
  const pendingMiniVU=useRef<string|null>(null);
  if(pendingMiniVU.current===null){
    try{pendingMiniVU.current=window.sessionStorage.getItem(MINI_PLAYER_VU_REQUEST_KEY);}catch{}
  }
  useEffect(()=>{
    if(!vuOpen)return;
    let live=true;
    document.body.classList.add("vu-landscape-open");
    void setNativeVUPresentation(true).catch(error=>{if(live && !MAC_DESKTOP){playerDiagnostic("meter-presentation-error",{error:String(error)});c.ptoast(error instanceof Error?error.message:'Không mở được VU ngang.');}});
    return()=>{
      live=false;
      document.body.classList.remove("vu-landscape-open");
      void setNativeVUPresentation(false).catch(()=>{});
    };
  },[vuOpen]);
  const recovery=useRef(IOS_APP?readActiveMeterSession():null);
  useEffect(()=>{
    if(vuOpen&&IOS_APP){
      saveActiveMeterSession({pid:now?.persistentID||'',title:now?.title||'',key:meterTrackKey});
      playerDiagnostic('meter-open',{key:meterTrackKey,kind:spectrumMode?'spectrum':'vu'});
    }
  },[vuOpen,spectrumMode,meterTrackKey]);
  useEffect(()=>()=>{clearActiveMeterSession();playerDiagnostic('player-unmount');},[]);
  const closeMeterMode=()=>{
    clearActiveMeterSession();playerDiagnostic("meter-close",{reason:"user"});
    macMeterSession.current.stop();
    waveformRequest.current+=1;
    setVUBusy(false);
    spectrumRequest.current+=1;
    setSpectrumBusy(false);
    setSpectrumMode(false);
    setLyricsMode('off');
    setVUOpen(false);
    if(MAC_DESKTOP){
      setMacPlayerExpanded(false);
      window.dispatchEvent(new CustomEvent(MAC_PLAYER_EXPAND_EVENT,{detail:{fullscreen:false}}));
    }
  };
  const cycleMeterDesign=async(direction:number)=>{
    if(vuBusy||spectrumBusy)return;
    const kind=vuOpen?(spectrumMode?'spectrum':'vu'):readLastMeterKind();
    const next=nextMeterSelection(kind,kind==='spectrum'?spectrumDesign:vuDesign,direction,SPECTRUM_DESIGNS);
    if(!vuOpen){saveMeterDesign(next.kind,next.design);rememberMeterKind(next.kind);if(next.kind==='spectrum')setSpectrumDesign(next.design);else setVuDesign(next.design);setSpectrumMode(next.kind==='spectrum');return;}
    if(next.kind==='spectrum')await toggleSpectrum(next.design);
    else await openVU(next.design);
  };
  const openVU=async(design?: ReturnType<typeof readMeterDesign>)=>{
    if(vuBusy||!now)return;
    const kind=design||vuOpen?'vu':readLastMeterKind();
    const wantsSpectrum=kind==='spectrum';
    if(MAC_DESKTOP){
      macMeterSession.current.enter(macPlayerExpanded,playerMeterTrackKey(now));
      macMeterSession.current.mode=kind;
    }
    spectrumRequest.current+=1;
    setSpectrumBusy(false);
    const show=()=>{
      if(wantsSpectrum)setSpectrumDesign(readMeterDesign('spectrum',SPECTRUM_DESIGNS));
      else {const selected=design??readMeterDesign('vu');setVuDesign(selected);saveMeterDesign('vu',selected);}
      setSpectrumMode(wantsSpectrum);
      setVUOpen(true);
      rememberMeterKind(kind);
    };
    const request=waveformRequest.current;
    setVUBusy(true);
    try {
      // Align the first rendered frame with a fresh native clock, not the
      // extrapolated sample held while the mode was closed or decoding.
      await refreshNativePlayer({includeQueue:false});
      if(request!==waveformRequest.current)return;
      if(vu&&(!wantsSpectrum||spectrum)){show();return;}
      const result=await generateNASWaveform({title:now.title,artist:now.subtitle,album:now.album},true,wantsSpectrum,wantsSpectrum?(nativeMeterElapsed()??now.elapsed):undefined);
      if(request!==waveformRequest.current)return;
      if(!result.meter?.rms?.[0]?.length)throw new Error('Chưa có dữ liệu VU. Cần bản iPhone hỗ trợ phân tích L/R.');
      if(result.bars?.length)setNASWaveform(previous=>({...previous,configured:true,available:true,file:result.file,bars:result.bars}));
      if(wantsSpectrum){
        if(!result.spectrum?.levels?.[0]?.length)throw new Error('Không đọc được dữ liệu spectrum.');
        setSpectrum(result.spectrum);
      }
      setVU(result.meter);show();
    }catch(error){if(request===waveformRequest.current)c.ptoast(error instanceof Error?error.message:'Không phân tích được VU.');}
    finally{if(request===waveformRequest.current)setVUBusy(false);}
  };
  const loadSpectrumWindow=useCallback(async(seconds:number)=>{
    const result=await generateNASWaveform({title:now?.title,artist:now?.subtitle,album:now?.album},false,true,seconds);
    if(!result.spectrum?.levels?.[0]?.length)throw new Error('Không đọc được dữ liệu spectrum.');
    return result.spectrum as AudioSpectrum;
  },[now?.title,now?.subtitle,now?.album]);
  const toggleSpectrum=async(design?: ReturnType<typeof readMeterDesign>)=>{
    if(spectrumBusy||!now)return;
    if(spectrumMode&&!design)return;
    const show=()=>{
      if(design){setSpectrumDesign(design);saveMeterDesign('spectrum',design);}
      if(MAC_DESKTOP)macMeterSession.current.mode='spectrum';
      setSpectrumMode(true);
      rememberMeterKind('spectrum');
    };
    if(spectrum){show();return;}
    const request=++spectrumRequest.current;
    setSpectrumBusy(true);
    try {
      const packet=await loadSpectrumWindow(nativeMeterElapsed()??now.elapsed);
      if(request!==spectrumRequest.current)return;
      setSpectrum(packet);show();
    }catch(error){if(request===spectrumRequest.current)c.ptoast(error instanceof Error?error.message:'Không phân tích được spectrum.');}
    finally{if(request===spectrumRequest.current)setSpectrumBusy(false);}
  };
  useEffect(()=>()=>{spectrumRequest.current+=1;waveformRequest.current+=1;macMeterSession.current.stop();},[]);
  useLayoutEffect(()=>{
    waveformRequest.current+=1;
    spectrumRequest.current+=1;
    waveformStatusTrack.current='';
    setWaveformError('');
    const continuing=MAC_DESKTOP && !!macMeterSession.current.origin;
    if(IOS_APP&&vuOpen){clearActiveMeterSession();playerDiagnostic('meter-close',{reason:'track-change',to:meterTrackKey});}
    setVU(null);setSpectrum(null);
    macMeterSession.current.trackChanged();
    if(!continuing)setVUOpen(false);
    const keepSpectrum=continuing && macMeterSession.current.mode==='spectrum';
    setSpectrumMode(keepSpectrum);setVUBusy(continuing);setSpectrumBusy(keepSpectrum);
    setNASWaveform(null);setNASWaveformBusy(false);
  },[meterTrackKey]);
  useEffect(()=>{
    let live=true;
    if(!now?.title)return()=>{live=false;};
    const track={title:now.title,artist:now.subtitle,album:now.album};
    void (async()=>{
      const value=await loadNASWaveformStatus(track).catch(error=>{
        if(live)setWaveformError(error instanceof Error?error.message:'Không đọc được trạng thái file nhạc.');
        return {configured:false,available:false,bars:[]};
      });
      if(!live)return;
      waveformStatusTrack.current=meterTrackKey;
      setNASWaveform(previous=>value.bars?.length?value:previous?.bars?.length?{...value,bars:previous.bars}:value);
      // Analyze only the current matched track when its waveform is missing.
      // Native caching makes subsequent visits read-only on both platforms.
      if(!value.available||value.bars?.length||(MAC_DESKTOP&&macMeterSession.current.origin))return;
      setNASWaveformBusy(true);
      try {
        const result=await generateNASWaveform(track);
        if(live)setNASWaveform({...value,file:result.file,bars:result.bars});
      } catch(error) {
        if(live)setWaveformError(error instanceof Error?error.message:'Chưa tạo được waveform từ file nhạc.');
      } finally {
        if(live)setNASWaveformBusy(false);
      }
    })();
    return()=>{live=false;};
  },[meterTrackKey]);
  useEffect(()=>{
    if(!nasWaveform?.available||!pendingMiniVU.current||pendingMiniVU.current!==meterTrackKey||vuOpen||vuBusy)return;
    pendingMiniVU.current=null;
    try{window.sessionStorage.removeItem(MINI_PLAYER_VU_REQUEST_KEY);}catch{}
    void openVU();
  },[nasWaveform?.available,meterTrackKey,vuOpen,vuBusy]);
  useEffect(()=>{
    if(!MAC_DESKTOP||!now||!nasWaveform||waveformStatusTrack.current!==meterTrackKey)return;
    const action=macMeterSession.current.resolve(meterTrackKey,!!nasWaveform.available);
    if(action==='none')return;
    if(action==='wait'||action==='outside'){
      setVUOpen(false);setSpectrumMode(false);setVUBusy(false);setSpectrumBusy(false);
      if(action==='wait')return;
    }
    if(action==='outside'){
      setMacPlayerExpanded(false);
      window.dispatchEvent(new CustomEvent(MAC_PLAYER_EXPAND_EVENT,{detail:{fullscreen:false}}));
      return;
    }
    const request=waveformRequest.current;
    const spectrumToken=++spectrumRequest.current;
    const wantsSpectrum=action==='spectrum';
    setVUBusy(true);setSpectrumBusy(wantsSpectrum);
    void generateNASWaveform({title:now.title,artist:now.subtitle,album:now.album},true,wantsSpectrum,nativeMeterElapsed()??now.elapsed).then(result=>{
      if(request!==waveformRequest.current||spectrumToken!==spectrumRequest.current||!macMeterSession.current.origin)return;
      if(!result.meter?.rms?.[0]?.length)throw new Error('Không đọc được dữ liệu VU.');
      if(wantsSpectrum&&!result.spectrum?.levels?.[0]?.length)throw new Error('Không đọc được dữ liệu spectrum.');
      if(result.bars?.length)setNASWaveform(previous=>({...previous,configured:true,available:true,file:result.file,bars:result.bars}));
      setVU(result.meter);setSpectrum(result.spectrum??null);setSpectrumMode(wantsSpectrum);setVUOpen(true);
    }).catch(error=>{
      if(request!==waveformRequest.current||spectrumToken!==spectrumRequest.current)return;
      setVUOpen(false);setSpectrumMode(false);
      if(macMeterSession.current.origin==='outside'){
        macMeterSession.current.stop();setMacPlayerExpanded(false);
        window.dispatchEvent(new CustomEvent(MAC_PLAYER_EXPAND_EVENT,{detail:{fullscreen:false}}));
      }
      c.ptoast(error instanceof Error?error.message:'Không phân tích được file nhạc.');
    }).finally(()=>{
      if(request===waveformRequest.current&&spectrumToken===spectrumRequest.current){setVUBusy(false);setSpectrumBusy(false);}
    });
  },[meterTrackKey,nasWaveform?.available]);
  useEffect(()=>{
    const saved=recovery.current;
    if(!saved||!now?.title||!nasWaveform||waveformStatusTrack.current!==meterTrackKey||vuBusy)return;
    recovery.current=null;
    const matches=saved.pid&&now.persistentID?saved.pid===now.persistentID:saved.title===now.title;
    if(matches&&nasWaveform.available){playerDiagnostic('meter-restore',{key:meterTrackKey});void openVU();}
    else {clearActiveMeterSession();playerDiagnostic('meter-restore-skipped',{matches,available:nasWaveform.available});}
  },[meterTrackKey,nasWaveform,vuBusy]);
  const waveform=nasWaveform?.bars?.length?nasWaveform.bars:null;
  const createNASWaveform=async()=>{
    if(!now||nasWaveformBusy)return;
    if(!window.confirm(`Tạo waveform thật từ file ${nasWaveform?.file || 'nhạc trên NAS'}?\n\nApp chỉ truy xuất file này trong lần tạo waveform.`))return;
    setNASWaveformBusy(true);
    setWaveformError('');
    const request = waveformRequest.current;
    try {
      const result=await generateNASWaveform({title:now.title,artist:now.subtitle,album:now.album});
      if(request !== waveformRequest.current)return;
      setNASWaveform(value=>({...value,configured:true,available:true,file:result.file,bars:result.bars}));
      c.ptoast('Đã tạo waveform thật từ file trên NAS.');
    } catch(error) {
      if(request !== waveformRequest.current)return;
      const message=error instanceof Error?error.message:'Chưa tạo được waveform từ file nhạc.';
      setWaveformError(message);c.ptoast(message);
    }
    finally { if(request === waveformRequest.current)setNASWaveformBusy(false); }
  };
  // The iPhone route removes the app-level ambient backdrop while Now Playing
  // is full-screen. Own the waveform palette here as well so a track change
  // cannot retain the previous song's colors until the player is collapsed.
  // Mac keeps its window backdrop mounted, but this also closes the same async
  // artwork-loading race there.
  useLayoutEffect(()=>prepareWaveformPalette(now?.persistentID || ''),[now?.persistentID]);
  const songDetail = useNativeSongDetail(now);
  const [busy, setBusy] = useState(false);
  const meterPlaying = !!now?.playing && !missingTrack && !snapshot.error;
  const seekPreview = useSeekPreview(now?.duration || 0, now?.elapsed || 0, meterPlaying, true, (IOS_APP || MAC_DESKTOP) && vuOpen && (!spectrumMode || spectrumDesign === 'original' || spectrumDesign === 'neon' || spectrumDesign === 'stereo-wave' || spectrumDesign === 'disco'));
  const { seekRef } = seekPreview;
  const [queueDragPreview, setQueueDragPreview] = useState<QueueDragPreview>(null);
  const [optimisticQueue, setOptimisticQueue] = useState<NativePlayerQueueItem[] | null>(null);
  const [dismissOffset, setDismissOffset] = useState(0);
  const [dismissSettling, setDismissSettling] = useState(false);
  const [lyricsMode,setLyricsMode]=useState<'off'|'static'|'synced'>('off');
  const showLyrics=lyricsMode!=='off';
  const [preferredLyrics,setPreferredLyrics]=useState<'static'|'synced'>(readLyricsStyle);
  const preferredLyricsRef=useRef(preferredLyrics);preferredLyricsRef.current=preferredLyrics;
  useEffect(()=>{publishPlayerVisualState(vuOpen,showLyrics);},[vuOpen,showLyrics]);
  useEffect(()=>()=>publishPlayerVisualState(false,false),[]);
  useEffect(()=>{
    const update=(event:Event)=>{
      if((event as CustomEvent).detail==='lyrics'){const next=readLyricsStyle();setPreferredLyrics(next);setLyricsMode(value=>value==='off'?'off':next);}
      else if(vuOpen){void cycleMeterDesign(1);}
      else {const kind=readLastMeterKind();setVuDesign(readMeterDesign('vu'));setSpectrumDesign(readMeterDesign('spectrum'));setSpectrumMode(kind==='spectrum');}
    };
    window.addEventListener(VISUAL_STYLE_EVENT,update);return()=>window.removeEventListener(VISUAL_STYLE_EVENT,update);
  },[vuOpen,spectrumMode,spectrumDesign,vuDesign]);
  const [macPlayerExpanded,setMacPlayerExpanded]=useState(()=>!MAC_DESKTOP||document.body.classList.contains('mac-player-expanded'));
  const optimisticTimer = useRef<ReturnType<typeof setTimeout>>();
  const dismissTimer = useRef<ReturnType<typeof setTimeout>>();
  const scrollIdleTimer = useRef<ReturnType<typeof setTimeout>>();
  const playerScroll = useRef<HTMLDivElement>(null);
  const queueHistoryAnchor = useRef<HTMLDivElement | null>(null);
  const queueHistoryHeading = useRef<HTMLDivElement | null>(null);
  const macQueueScroll = useRef<HTMLElement>(null);
  const macQueueAnchor = useRef<HTMLDivElement>(null);
  const nowPlayingAnchor = useRef<HTMLElement>(null);
  const wasVUOpen = useRef(false);
  useEffect(()=>{
    if(!MAC_DESKTOP)return;
    const sync=()=>setMacPlayerExpanded(document.body.classList.contains('mac-player-expanded'));
    sync();
    const observer=new MutationObserver(sync);
    observer.observe(document.body,{attributes:true,attributeFilter:['class']});
    return()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    if(!MAC_DESKTOP||macPlayerExpanded)return;
    macMeterSession.current.stop();
    waveformRequest.current+=1;
    setVUBusy(false);
    spectrumRequest.current+=1;
    setSpectrumBusy(false);
    setSpectrumMode(false);
    setLyricsMode('off');
    setVUOpen(false);
  },[macPlayerExpanded]);
  useLayoutEffect(()=>{
    const wasOpen=wasVUOpen.current;
    wasVUOpen.current=vuOpen;
    const container=playerScroll.current;
    if(!container)return;
    if(vuOpen){
      let firstFrame=0,secondFrame=0;
      const reset=()=>{
        container.scrollTop=0;
        if(nowPlayingAnchor.current)nowPlayingAnchor.current.scrollTop=0;
      };
      reset();
      firstFrame=requestAnimationFrame(()=>{secondFrame=requestAnimationFrame(reset);});
      return()=>{cancelAnimationFrame(firstFrame);cancelAnimationFrame(secondFrame);};
    }
    if(!wasOpen)return;
    // Align after the normal layout is restored, including the native
    // landscape-to-portrait resize that arrives after this React commit.
    let frame=0;
    const align=()=>{
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        const anchor=nowPlayingAnchor.current;
        if(anchor)container.scrollTop+=anchor.getBoundingClientRect().top-container.getBoundingClientRect().top;
      });
    };
    align();
    const observer=new ResizeObserver(align);
    observer.observe(container);
    if(nowPlayingAnchor.current)observer.observe(nowPlayingAnchor.current);
    window.addEventListener('resize',align);
    const finish=window.setTimeout(()=>{observer.disconnect();window.removeEventListener('resize',align);},1200);
    return()=>{clearTimeout(finish);cancelAnimationFrame(frame);observer.disconnect();window.removeEventListener('resize',align);};
  },[vuOpen]);

  const trackTransition = useRef<{
    nowID:string;
    nextID:string;
    hero:HTMLElement;
    heroRect:DOMRect;
    next:HTMLElement|null;
    nextRect:DOMRect|null;
  }|null>(null);
  const lyricsAnchorTop = useRef<number | null>(null);
  const dismissGesture = useRef({ tracking: false, active: false, x: 0, y: 0, lastY: 0, startedAt: 0 });
  const hasCurrentQueueHistory = MAC_DESKTOP && (state?.history || []).some(item => !isArchivedSong(item));
  const openingQueue = state?.queue || [];
  const openingMarkedCurrentIndex = openingQueue.findIndex(item => item.current);
  const openingCurrentIndex = openingMarkedCurrentIndex >= 0 ? openingMarkedCurrentIndex : (state?.currentIndex ?? -1);
  const hasUpcomingQueue = openingQueue.some((item,index) => isUpcomingQueueItem(item, index, openingCurrentIndex) && !isArchivedSong(item));
  const close = () => {
    clearActiveMeterSession();playerDiagnostic("player-close",{reason:"navigation"});
    if(persistent)return;
    if(onClose)onClose();
    else c.back();
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => { seekPreview.clearSeek(); }, [now?.persistentID]);
  useLayoutEffect(() => {
    const container = playerScroll.current;
    if (!container) return;
    if (MAC_DESKTOP) {
      if (document.body.classList.contains('mac-player-expanded')) {
        container.scrollTop = 0;
        return;
      }
      const currentHistoryHeading = container.querySelector<HTMLElement>('.mac-expanded-current-queue-history .mac-expanded-history-heading');
      const anchor = currentHistoryHeading || nowPlayingAnchor.current;
      if (!anchor) {
        container.scrollTop = 0;
        return;
      }
      const topInset = Number.parseFloat(getComputedStyle(container).scrollPaddingTop) || 0;
      const targetTop = anchor.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
      container.scrollTop = Math.max(0, targetTop - topInset);
      if(container===playerScroll.current)keepCurrentAboveMidpoint(container,nowPlayingAnchor.current);
      return;
    }
    reserveCurrentScrollSpace(container,nowPlayingAnchor.current);
    const anchor = queueHistoryHeading.current || nowPlayingAnchor.current;
    if (!anchor) return;
    const topInset=IPAD_CONTENT_LAYOUT ? Number.parseFloat(getComputedStyle(container).scrollPaddingTop) || 0 : 0;
    const targetTop = anchor.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    container.scrollTop = Math.max(0,targetTop-topInset);
    keepCurrentAboveMidpoint(container,nowPlayingAnchor.current);
  }, [now?.persistentID, state?.history?.length, state?.queue?.length, hasCurrentQueueHistory, hasUpcomingQueue]);
  useLayoutEffect(()=>{
    const container=playerScroll.current,current=nowPlayingAnchor.current;
    if(MAC_DESKTOP||vuOpen||showLyrics||!container||!current)return;
    const resize=new ResizeObserver(()=>{
      reserveCurrentScrollSpace(container,current);
      keepCurrentAboveMidpoint(container,current);
    });
    resize.observe(container);
    resize.observe(current);
    return ()=>resize.disconnect();
  },[vuOpen,showLyrics,now?.persistentID]);
  useEffect(() => {
    if (!MAC_DESKTOP) return;
    let firstFrame = 0;
    let secondFrame = 0;
    let settleTimer = 0;
    const alignForMode = () => {
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(secondFrame);
      firstFrame = requestAnimationFrame(() => {
        secondFrame = requestAnimationFrame(() => {
          const container = playerScroll.current;
          if (!container) return;
          if (document.body.classList.contains('mac-player-expanded')) {
            container.scrollTop = 0;
            return;
          }
          const currentHistoryHeading = container.querySelector<HTMLElement>('.mac-expanded-current-queue-history .mac-expanded-history-heading');
          const anchor = currentHistoryHeading || nowPlayingAnchor.current;
          if (!anchor) {
            container.scrollTop = 0;
            return;
          }
          const topInset = Number.parseFloat(getComputedStyle(container).scrollPaddingTop) || 0;
          const targetTop = anchor.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
          container.scrollTop = Math.max(0, targetTop - topInset);
      if(container===playerScroll.current)keepCurrentAboveMidpoint(container,nowPlayingAnchor.current);
        });
      });
    };
    const alignAfterModeChange = () => {
      alignForMode();
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(alignForMode, 180);
    };
    window.addEventListener(MAC_PLAYER_EXPAND_EVENT, alignAfterModeChange);
    const modeObserver = new MutationObserver(alignAfterModeChange);
    modeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => {
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(secondFrame);
      window.clearTimeout(settleTimer);
      modeObserver.disconnect();
      window.removeEventListener(MAC_PLAYER_EXPAND_EVENT, alignAfterModeChange);
    };
  }, [hasCurrentQueueHistory, state?.history?.length]);
  useLayoutEffect(() => {
    const container=playerScroll.current;
    const hero=nowPlayingAnchor.current;
    const nowID=now?.persistentID || now?.trackID || '';
    if(!container || !hero || !nowID)return;
    const upcoming=container.querySelector<HTMLElement>('.native-queue-row[data-queue-zone="upcoming"]');
    const previous=trackTransition.current;
    if(previous && previous.nowID!==nowID && previous.nextID===nowID && !shouldReduceMotion()){
      const historyRows=Array.from(container.querySelectorAll<HTMLElement>('.native-queue-row[data-queue-zone="history"]'));
      const historyTarget=historyRows.reverse().find(row=>row.dataset.playerItemId===previous.nowID) || null;
      const duration=560;
      const easing='cubic-bezier(.2,.72,.2,1)';
      const fly=(source:HTMLElement,from:DOMRect,to:DOMRect|null,className:string)=>{
        const clone=source.cloneNode(true) as HTMLElement;
        clone.classList.add('native-track-transition-clone',className);
        clone.removeAttribute('aria-label');
        clone.setAttribute('aria-hidden','true');
        clone.inert=true;
        Object.assign(clone.style,{
          position:'fixed',left:`${from.left}px`,top:`${from.top}px`,width:`${from.width}px`,height:`${from.height}px`,
          margin:'0',zIndex:'30',pointerEvents:'none',transformOrigin:'top left',contain:'layout paint style',
        });
        document.body.appendChild(clone);
        const target=to || new DOMRect(from.left,Math.max(-from.height,from.top-from.height*.72),from.width,from.height);
        const animation=clone.animate([
          {transform:'translate3d(0,0,0)',opacity:1},
          {transform:`translate3d(${target.left-from.left}px,${target.top-from.top}px,0)`,opacity:.9,offset:.58},
          {transform:`translate3d(${target.left-from.left}px,${target.top-from.top}px,0)`,opacity:0},
        ],{duration,easing,fill:'both'});
        void animation.finished.catch(()=>{}).finally(()=>clone.remove());
      };
      fly(previous.hero,previous.heroRect,historyTarget?.getBoundingClientRect() || null,'from-now-playing');
      if(previous.next && previous.nextRect)fly(previous.next,previous.nextRect,hero.getBoundingClientRect(),'to-now-playing');
      historyTarget?.animate([{opacity:0},{opacity:0,offset:.5},{opacity:1}],{duration,easing});
      hero.animate([{opacity:0},{opacity:0,offset:.42},{opacity:1}],{duration,easing});
    }
    trackTransition.current={
      nowID,
      nextID:upcoming?.dataset.playerItemId || '',
      hero:hero.cloneNode(true) as HTMLElement,
      heroRect:hero.getBoundingClientRect(),
      next:upcoming ? upcoming.cloneNode(true) as HTMLElement : null,
      nextRect:upcoming?.getBoundingClientRect() || null,
    };
  },[now?.persistentID,now?.trackID,state?.currentIndex]);
  useLayoutEffect(() => {
    const previousTop = lyricsAnchorTop.current;
    const container = playerScroll.current, anchor = nowPlayingAnchor.current;
    if (previousTop == null || !container || !anchor) return;
    container.scrollTop += anchor.getBoundingClientRect().top - previousTop;
    lyricsAnchorTop.current = null;
  }, [showLyrics]);
  const restrictMeterQueue=MAC_DESKTOP && (macOSMajor==null || macOSMajor===13 || macOSMajor===15);
  const spectrumWithQueue=spectrumMode &&
    (spectrumDesign==='original' || spectrumDesign==='neon');
  const hideMeterQueue=vuOpen && (!MAC_DESKTOP || (restrictMeterQueue && !spectrumWithQueue));
  const horizontalQueueVisible=MAC_DESKTOP && macPlayerExpanded && vuOpen && !hideMeterQueue && !showLyrics && showSection('queue') && !!now?.title;
  useLayoutEffect(()=>{
    const container=macQueueScroll.current;
    const upcoming=container?.querySelector<HTMLElement>('.native-queue-upcoming');
    if(!horizontalQueueVisible || !container || !upcoming)return;
    let lastAnchor:number|undefined;
    const align=()=>{
      const inset=parseFloat(getComputedStyle(container).paddingLeft)||0;
      const target=container.scrollLeft+upcoming.getBoundingClientRect().left-container.getBoundingClientRect().left-inset;
      // Follow layout changes only while the listener is still at the start of the queue.
      if(lastAnchor===undefined || Math.abs(container.scrollLeft-lastAnchor)<2)container.scrollLeft=target;
      lastAnchor=target;
    };
    const resize=new ResizeObserver(align);
    const observeSections=()=>{
      resize.disconnect();
      resize.observe(container);
      for(const section of container.children)resize.observe(section);
      align();
    };
    observeSections();
    const sections=new MutationObserver(observeSections);
    sections.observe(container,{childList:true});
    return ()=>{resize.disconnect();sections.disconnect();};
  },[horizontalQueueVisible,now?.persistentID,state?.currentIndex]);
  useLayoutEffect(() => {
    if (!MAC_DESKTOP || showLyrics) return;
    let frame = 0;
    const delayedFrames: number[] = [];
    const alignQueue = () => {
      if (!document.body.classList.contains('mac-player-expanded')) return;
      const playerContainer = playerScroll.current;
      const container = macQueueScroll.current;
      if (playerContainer) playerContainer.scrollTop = 0;
      if (!container) return;
      if(vuOpen){container.scrollTop=0;return;}
      container.scrollLeft=0;
      const currentHistoryHeading = container.querySelector<HTMLElement>('.mac-expanded-current-queue-history .mac-expanded-history-heading');
      const anchor = currentHistoryHeading || macQueueAnchor.current;
      if (!anchor) {
        container.scrollTop = 0;
        return;
      }
      const topInset = Number.parseFloat(getComputedStyle(container).scrollPaddingTop) || 0;
      const targetTop = anchor.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
      container.scrollTop = Math.max(0, targetTop - topInset);
      if(container===playerScroll.current)keepCurrentAboveMidpoint(container,nowPlayingAnchor.current);
    };
    const scheduleAlignQueue = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(alignQueue); });
    };
    const alignExpandedQueue = () => {
      scheduleAlignQueue();
      for (const delay of [80, 240, 600]) delayedFrames.push(window.setTimeout(alignQueue, delay));
    };
    scheduleAlignQueue();
    window.addEventListener(MAC_PLAYER_EXPAND_EVENT, alignExpandedQueue);
    const observer = new MutationObserver(alignExpandedQueue);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => {
      cancelAnimationFrame(frame);
      for (const timer of delayedFrames) window.clearTimeout(timer);
      window.removeEventListener(MAC_PLAYER_EXPAND_EVENT, alignExpandedQueue);
      observer.disconnect();
    };
  }, [vuOpen, showLyrics, now?.persistentID, state?.history?.length, state?.systemHistory?.length]);
  useEffect(() => {
    const timer = setTimeout(() => void refreshNativePlayer(), 550);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => () => {
    clearTimeout(optimisticTimer.current);
    clearTimeout(dismissTimer.current);
    clearTimeout(scrollIdleTimer.current);
    playerScroll.current?.removeAttribute("data-scrolling");
    setNativePlayerInteractionActive(false);
    window.dispatchEvent(new Event("native-player-scroll-idle"));
  }, []);
  const markPlayerScrolling = () => {
    if (!playerScroll.current?.hasAttribute("data-scrolling")) playerScroll.current?.setAttribute("data-scrolling", "true");
    setNativePlayerInteractionActive(true);
    clearTimeout(scrollIdleTimer.current);
    scrollIdleTimer.current = setTimeout(() => {
      playerScroll.current?.removeAttribute("data-scrolling");
      setNativePlayerInteractionActive(false);
      window.dispatchEvent(new Event("native-player-scroll-idle"));
    }, 400);
  };
  const beginDismiss = (x: number, y: number) => {
    if(persistent)return;
    if ((playerScroll.current?.scrollTop || 0) > 1 || dismissSettling) return;
    dismissGesture.current = { tracking: true, active: false, x, y, lastY: y, startedAt: performance.now() };
  };
  const moveDismiss = (x: number, y: number, preventDefault: () => void) => {
    const gesture = dismissGesture.current;
    if (!gesture.tracking) return;
    const dx = x - gesture.x, dy = y - gesture.y;
    gesture.lastY = y;
    if (!gesture.active) {
      if (Math.abs(dx) > Math.max(10, dy)) { gesture.tracking = false; return; }
      if (dy <= 8) return;
      gesture.active = true;
    }
    if (dy <= 0) { gesture.tracking = false; gesture.active = false; setDismissOffset(0); return; }
    preventDefault();
    setDismissOffset(Math.min(window.innerHeight, dy * .86));
  };
  const finishDismiss = () => {
    const gesture = dismissGesture.current;
    if (!gesture.tracking) return;
    const distance = Math.max(0, gesture.lastY - gesture.y);
    const velocity = distance / Math.max(1, performance.now() - gesture.startedAt);
    const shouldClose = gesture.active && (distance >= 110 || (distance >= 52 && velocity > .62));
    gesture.tracking = false;
    gesture.active = false;
    setDismissSettling(true);
    clearTimeout(dismissTimer.current);
    if (shouldClose) {
      setDismissOffset(window.innerHeight);
      dismissTimer.current = setTimeout(() => closeRef.current(), 210);
    } else {
      setDismissOffset(0);
      dismissTimer.current = setTimeout(() => setDismissSettling(false), 220);
    }
  };
  useEffect(() => {
    const element = playerScroll.current;
    if (!element || !state) return;
    const touchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      if ((event.target as Element | null)?.closest?.('.native-player-scrubber,.native-player-lyrics')) return;
      beginDismiss(event.touches[0].clientX, event.touches[0].clientY);
    };
    const touchMove = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      moveDismiss(event.touches[0].clientX, event.touches[0].clientY, () => {});
    };
    const touchEnd = () => finishDismiss();
    const touchCancel = () => {dismissGesture.current.tracking=false;dismissGesture.current.active=false;setDismissOffset(0);};
    element.addEventListener("touchstart", touchStart, { passive: true });
    element.addEventListener("touchmove", touchMove, { passive: true });
    element.addEventListener("touchend", touchEnd);
    element.addEventListener("touchcancel", touchCancel);
    return () => {
      element.removeEventListener("touchstart", touchStart);
      element.removeEventListener("touchmove", touchMove);
      element.removeEventListener("touchend", touchEnd);
      element.removeEventListener("touchcancel", touchCancel);
    };
  }, [!!state, dismissSettling]);
  const queueKey = (queue: NativePlayerQueueItem[]) => queue.map(item => `${item.id}:${item.current ? 1 : 0}`).join("\u001f");
  const queueItemKeysCache = useRef(new WeakMap<NativePlayerQueueItem[], string[]>());
  const queueItemKey = (queue: NativePlayerQueueItem[], index: number) => {
    let keys = queueItemKeysCache.current.get(queue);
    if (!keys) {
      const counts = new Map<string, number>();
      keys = queue.map(item => {
        const id = item?.id || "queue-item";
        const occurrence = (counts.get(id) || 0) + 1;
        counts.set(id, occurrence);
        return `${id}:${occurrence}`;
      });
      queueItemKeysCache.current.set(queue, keys);
    }
    return keys[index] || `queue-item:${index + 1}`;
  };
  useEffect(() => {
    if (!optimisticQueue || !state || queueKey(optimisticQueue) !== queueKey(state.queue)) return;
    clearTimeout(optimisticTimer.current);
    setOptimisticQueue(null);
  }, [optimisticQueue, state]);
  const act = async (action: () => Promise<unknown>) => {
    if (busy) return false;
    setBusy(true);
    const succeeded = await runPlayerAction(action, c.ptoast);
    setBusy(false);
    return succeeded;
  };
  const updateSeek = seekPreview.updateSeek;
  const scrubPointer = useRef<number|null>(null);
  const seekGeneration = useRef(0);
  const seekSettleTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(()=>()=>{clearTimeout(seekSettleTimer.current);seekGeneration.current++;},[]);
  const commitSeek = () => {
    const position = seekRef.current;
    if (position === null) return;
    const generation=++seekGeneration.current;
    clearTimeout(seekSettleTimer.current);
    playerDiagnostic('seek-request',{position,key:meterTrackKey});
    // Seeking must not be dropped by an unrelated pending transport action.
    void seekNativePlayer(position).then(async()=>{
      playerDiagnostic('seek-accepted',{position});
      await refreshNativePlayer();
    }).catch(error=>{playerDiagnostic('seek-error',{position,error:String(error)});c.ptoast(String(error));})
      .finally(()=>{if(generation===seekGeneration.current)seekSettleTimer.current=setTimeout(()=>seekPreview.clearSeek(),500);});
  };
  const scrubAt=(event:ReactPointerEvent<HTMLInputElement>)=>{
    const rect=event.currentTarget.getBoundingClientRect();
    if(rect.width>0)updateSeek(Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width))*(now?.duration||0));
  };
  const beginScrub=(event:ReactPointerEvent<HTMLInputElement>)=>{
    if(!event.isPrimary||event.button!==0)return;
    event.preventDefault();event.stopPropagation();
    clearTimeout(seekSettleTimer.current);
    seekGeneration.current++;
    scrubPointer.current=event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    scrubAt(event);
  };
  const moveScrub=(event:ReactPointerEvent<HTMLInputElement>)=>{
    event.stopPropagation();if(scrubPointer.current===event.pointerId)scrubAt(event);
  };
  const endScrub=(event:ReactPointerEvent<HTMLInputElement>)=>{
    event.preventDefault();event.stopPropagation();
    if(scrubPointer.current!==event.pointerId)return;
    scrubAt(event);scrubPointer.current=null;commitSeek();
  };
  const cancelScrub=(event:ReactPointerEvent<HTMLInputElement>)=>{
    event.stopPropagation();scrubPointer.current=null;seekPreview.clearSeek();
  };
  const toggleLyrics = () => {
    lyricsAnchorTop.current = nowPlayingAnchor.current?.getBoundingClientRect().top ?? null;
    setLyricsMode(value => value==='off'?preferredLyricsRef.current:'off');
  };
  useEffect(() => {
    const toggleFromGesture = () => toggleLyrics();
    window.addEventListener('native-player-toggle-lyrics', toggleFromGesture);
    return () => window.removeEventListener('native-player-toggle-lyrics', toggleFromGesture);
  }, [now?.persistentID]);
  const [presentationRevision,setPresentationRevision]=useState(0);
  useEffect(()=>{const update=()=>setPresentationRevision(value=>value+1);window.addEventListener(PLAY_PRESENTATION_EVENT,update);return()=>window.removeEventListener(PLAY_PRESENTATION_EVENT,update);},[]);
  useEffect(()=>{
    if(!now||(MAC_DESKTOP&&!macPlayerExpanded))return;
    const mode=consumePlayPresentation(now.title||'',now.subtitle||'');
    if(mode==='lyrics'){if(vuOpen)closeMeterMode();setLyricsMode(preferredLyricsRef.current);}
    if(mode==='meter'&&!vuOpen)void openVU();
    if(mode==='normal'){if(vuOpen)closeMeterMode();setLyricsMode('off');}
  },[presentationRevision,now?.title,now?.subtitle,macPlayerExpanded]);
  if (snapshot.loading && !state) return <div className="native-player-empty"><div className="spinner" /><span>Đang đọc trình phát…</span></div>;
  if (!now || !hasTrack(now.title) || !state) return <div className="native-player-empty"><button type="button" className="native-player-empty-close" onClick={close} aria-label="Đóng"><PlayerIcon name="close" /></button><div className="native-player-empty-icon">♪</div><strong>Chưa có bài đang phát</strong><span>Phát một bài, album hoặc playlist để bắt đầu.</span>{snapshot.error && <button type="button" onClick={() => void refreshNativePlayer()}>Thử lại</button>}</div>;
  const lyricsControl=<LyricsModeButton enabled={showLyrics} mode={preferredLyrics} onToggle={toggleLyrics} onMode={()=>{
    const next=preferredLyrics==='static'?'synced':'static';saveLyricsStyle(next);setPreferredLyrics(next);setLyricsMode(value=>value==='off'?'off':next);
  }}/>;
  const elapsed = seekRef.current ?? now.elapsed;
  const progress = now.duration > 0 ? Math.min(100, elapsed / now.duration * 100) : 0;
  const semanticTrack = findNativePlayerSemanticTrack(now, semantics.tracks);
  const tones = nativePlayerTones(now, songDetail?.detail, semanticTrack);
  const shortcut = playerShortcut({ id: now.persistentID, trackID: songDetail?.trackID || now.trackID, title: now.title, artist: now.subtitle, album: now.album, year: now.year, duration: now.duration, inLibrary:now.inLibrary, storeId:now.storeId, catalogUrl:now.catalogUrl, titleTone:tones.song });
  const visibleQueue = optimisticQueue || state.queue;
  const markedCurrentIndex = visibleQueue.findIndex(item => item.current);
  const currentQueueIndex = markedCurrentIndex >= 0 ? markedCurrentIndex : state.currentIndex;
  const currentQueueItem = visibleQueue[currentQueueIndex]
    || visibleQueue.find(item => item.id === now.persistentID)
    || null;
  const currentAdded = currentQueueItem?.inLibrary !== false && currentQueueItem?.dateAdded ? {
    label: addedAgeLabel(currentQueueItem.dateAdded),
    tone: addedTone(currentQueueItem.dateAdded, new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)),
  } : null;
  const queuePosition = nativeMiniQueuePosition(visibleQueue.length, state.shuffleMode === "songs" ? visibleQueue.length - visibleQueue.filter((item,index)=>isUpcomingQueueItem(item,index,currentQueueIndex)).length - 1 : currentQueueIndex);
  const queueHistory = state.history || [];
  const queueHistoryItems = (hideMeterQueue ? [] : queueHistory).map((item, index) => ({ item, index })).filter(({ item }) => !isArchivedSong(item));
  const queueHistoryInitialIndex = Math.max(0, queueHistoryItems.length - 4);
  const systemHistory = (state.systemHistory || []).slice(-30);
  const systemHistoryItems = (hideMeterQueue ? [] : systemHistory).map((item, index) => ({ item, index })).filter(({ item }) => !isArchivedSong(item));
  const queueItems = (hideMeterQueue ? [] : visibleQueue).map((item, index) => ({ item, index })).filter(({ item, index }) => isUpcomingQueueItem(item, index, currentQueueIndex) && !isArchivedSong(item));
  const nextPlayerItem = visibleQueue.find((item, index) => isUpcomingQueueItem(item, index, currentQueueIndex) && !isArchivedSong(item));
  const currentMetadataKeys=new Set((['row1','row2','row3','right'] as SongMetadataZone[]).flatMap(zone=>zonesFor('current')[zone]));
  const remainingQueueMinutes = Math.ceil((Math.max(0, now.duration - elapsed) + queueItems.reduce((total, { item }) => total + Math.max(0, Number(item.duration) || 0), 0)) / 60);
  const originalStart = queueItems.findIndex(({ item }) => !item.preservedOnClear);
  const addedQueueItems = originalStart < 0 ? queueItems : queueItems.slice(0, originalStart);
  const followingQueueItems = queueItems.slice(addedQueueItems.length);
  const removableQueueItems = queueItems.filter(({ item }) => !item.preservedOnClear);
  const keepOptimisticQueue = (next: NativePlayerQueueItem[]) => {
    clearTimeout(optimisticTimer.current);
    setOptimisticQueue(next);
    optimisticTimer.current = setTimeout(() => setOptimisticQueue(null), 4000);
  };
  const moveQueueItem = (from: number, to: number) => {
    const next = [...visibleQueue];
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    setQueueDragPreview(null);
    keepOptimisticQueue(next);
    void act(() => moveNativeQueueItem(from, to)).then(succeeded => {
      if (!succeeded) setOptimisticQueue(null);
      else setTimeout(() => void refreshNativePlayer(), 180);
    });
  };
  const removeQueueItem = (index: number) => {
    if (busy || optimisticQueue) return;
    const next = visibleQueue.filter((_, itemIndex) => itemIndex !== index);
    setQueueDragPreview(null);
    keepOptimisticQueue(next);
    void act(() => removeNativeQueueItem(index)).then(succeeded => {
      if (!succeeded) setOptimisticQueue(null);
      else setTimeout(() => void refreshNativePlayer(), 180);
    });
  };
  const playQueueFrom = (index: number) => {
    void act(() => playNativeQueueItem(index)).then(succeeded => {
      if (succeeded) {
        c.ptoast("Đang phát từ bài này.");
        setTimeout(() => void refreshNativePlayer(), 180);
      }
    });
  };
  const clearUpcomingQueue = () => {
    if (busy || currentQueueIndex < 0 || removableQueueItems.length === 0) return;
    if (!window.confirm(`Xóa ${removableQueueItems.length} bài sắp tới khỏi queue?`)) return;
    setQueueDragPreview(null);
    keepOptimisticQueue(visibleQueue.filter((item, index) => index <= currentQueueIndex || item.preservedOnClear));
    void act(clearNativeQueueUpcomingItems).then(succeeded => {
      if (!succeeded) setOptimisticQueue(null);
      else {
        c.ptoast("Đã xóa tất cả bài sắp tới.");
        setTimeout(() => void refreshNativePlayer(), 180);
      }
    });
  };
  const queueShift = (index: number) => {
    if (!queueDragPreview || queueDragPreview.mode !== "move" || index === queueDragPreview.from) return 0;
    if (queueDragPreview.from < queueDragPreview.target && index > queueDragPreview.from && index <= queueDragPreview.target) return -QUEUE_ROW_HEIGHT;
    if (queueDragPreview.from > queueDragPreview.target && index >= queueDragPreview.target && index < queueDragPreview.from) return QUEUE_ROW_HEIGHT;
    return 0;
  };
  const visibleVU=vu ?? (MAC_DESKTOP&&vuOpen?idleMeter:null);
  const visibleSpectrum=spectrum ?? (MAC_DESKTOP&&vuOpen&&spectrumMode?idleSpectrum:null);
  const blueWaveformPanel=vuOpen&&!spectrumMode&&!!visibleVU&&(vuDesign==='blue-glass'||vuDesign==='classic-device');
  const playerScrubber=(<div ref={seekPreview.hostRef} className={`native-player-scrubber${waveform?' has-waveform':''}`} style={{ "--seek-progress": `${progress}%` } as CSSProperties}>
        {waveform?<div className="native-player-waveform-frame">
          <PlayerWaveform bars={waveform} baseColor={blueWaveformPanel?'var(--blue-ink)':vuOpen&&spectrumMode?'#444448':undefined} gradient columns={vuOpen&&spectrumMode&&!!spectrum} columnDesign={spectrumDesign} playedColor={!vuOpen||spectrumMode?undefined:vuDesign==='neon'?'var(--vu-artwork-color,#78bed1)':blueWaveformPanel?'var(--blue-ink)':vuDesign==='classic'?'#72501e':vuDesign==='midnight'?'#96999f':undefined}/>
          <input ref={seekPreview.inputRef} type="range" min="0" max={Math.max(now.duration, 1)} step="any" value={Math.min(elapsed, Math.max(now.duration, 1))}
            aria-label="Vị trí phát" onInput={event => updateSeek(Number(event.currentTarget.value))}
            onChange={event => updateSeek(Number(event.currentTarget.value))}
            onPointerDown={beginScrub}
            onPointerMove={moveScrub}
            onPointerUp={endScrub}
            onPointerCancel={cancelScrub}
            onKeyUp={event => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") commitSeek(); }} />
        </div>:<input ref={seekPreview.inputRef} type="range" min="0" max={Math.max(now.duration, 1)} step="any" value={Math.min(elapsed, Math.max(now.duration, 1))}
          aria-label="Vị trí phát" onInput={event => updateSeek(Number(event.currentTarget.value))}
          onChange={event => updateSeek(Number(event.currentTarget.value))}
          onPointerDown={beginScrub}
          onPointerMove={moveScrub}
          onPointerUp={endScrub}
          onPointerCancel={cancelScrub}
          onKeyUp={event => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") commitSeek(); }} />}
        {blueWaveformPanel&&<span className="vu-waveform-cursor-rail" aria-hidden="true"><i/></span>}
        <div><span ref={seekPreview.elapsedRef}>{time(elapsed)}</span><span ref={seekPreview.remainingRef} aria-label="Thời gian còn lại">-{time(Math.max(0, now.duration - elapsed))}</span></div>
      </div>);
  const separateQueueHeading=MAC_DESKTOP&&!vuOpen&&addedQueueItems.length>0&&followingQueueItems.length>0;
  const macQueueHeading=MAC_DESKTOP&&queuePosition&&<div ref={macQueueAnchor} className="mac-expanded-queue-heading"><strong>Đang phát tiếp</strong><small><span className="mac-expanded-queue-count" aria-label={`Bài ${queuePosition.current} trong tổng số ${queuePosition.total} bài`}><span>{queuePosition.current}/{queuePosition.total}</span><i aria-hidden="true">♪</i></span><b>-{queueDuration(remainingQueueMinutes)}</b>{removableQueueItems.length > 0 && <button type="button" className="native-queue-clear mac-expanded-queue-clear" onClick={clearUpcomingQueue} disabled={busy || !!optimisticQueue} aria-label={`Xóa ${removableQueueItems.length} bài sắp tới`} aria-description="Xóa các bài gốc sắp tới"><PlayerIcon name="trash" /></button>}</small></div>;
  return <div className={`native-player-page${showLyrics&&!MAC_DESKTOP?" has-fixed-lyrics":""}${vuOpen?" is-vu-mode":""}${MAC_DESKTOP&&vuOpen&&showLyrics?" meter-lyrics-above":""}${vuOpen&&spectrumMode?" is-spectrum-mode":""}${restrictMeterQueue&&vuOpen&&!spectrumMode?" meter-top-aligned":""}${restrictMeterQueue&&hideMeterQueue&&!showLyrics?" meter-full-height":""}${dismissOffset > 0 ? " dismiss-dragging" : ""}${dismissSettling ? " dismiss-settling" : ""}`}
    style={{ "--player-dismiss-y": `${dismissOffset}px` } as CSSProperties}>
    <div className="native-player-backdrop" aria-hidden="true"><PlayerAmbientArtwork size={360}/></div>
    {!MAC_DESKTOP&&<div className="native-player-fixed-controls" role="group" aria-label="Điều khiển phát cố định">
      <button type="button" onClick={() => void act(() => controlNativePlayer("playpause"))} disabled={busy} aria-label={now.playing ? "Tạm dừng" : "Phát"} aria-description={now.playing ? "Tạm dừng" : "Phát"}><PlayerIcon name={now.playing ? "pause" : "play"} /></button>
      <button type="button" onClick={() => void act(() => controlNativePlayer("next"))} disabled={busy} aria-label="Bài tiếp theo" aria-description="Bài tiếp theo"><PlayerIcon name="next" /></button>
    </div>}
    <div ref={playerScroll} className="native-player-scroll" onScroll={markPlayerScrolling}
      onPointerDown={event => {
        if (event.pointerType !== "mouse" || !event.isPrimary || event.button !== 0) return;
        const target = event.target as Element | null;
        if (persistent || target?.closest?.('button,input,[role="button"],.native-player-scrubber,.native-player-lyrics')) return;
        beginDismiss(event.clientX, event.clientY);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        if (event.pointerType === "mouse") moveDismiss(event.clientX, event.clientY, () => event.preventDefault());
      }}
      onPointerUp={event => { if (event.pointerType === "mouse") finishDismiss(); }}
      onPointerCancel={event => { if (event.pointerType === "mouse") finishDismiss(); }}>
      {!MAC_DESKTOP&&!showLyrics&&showSection('systemHistory')&&systemHistoryItems.length > 0 && <>
        <div className="native-history-divider" aria-hidden="true"><span><PlayerIcon name="history" /></span></div>
        <main className="native-queue-section native-queue-history native-system-history" aria-label="Lịch sử hệ thống">
          <div className="native-queue-heading"><p>Lịch sử hệ thống</p></div>
          <div className="native-queue-list">
            {systemHistoryItems.map(({ item, index }) => <MemoQueueRow covers={covers} key={`${queueItemKey(systemHistory, index)}-${item.lastPlayed || index}`} item={item} queue={systemHistory} index={index} busy={busy} editable={false} history
              zones={zonesFor('systemHistory')}
              semantic={findNativePlayerSemanticTrack({ persistentID: item.id, trackID: item.trackID, title: item.title, subtitle: item.artist, album: item.album }, semantics.tracks)}
              shiftY={0} onPreview={() => {}} onMove={() => {}} />)}
          </div>
        </main>
      </>}
      <div className={`native-player-current-flow${MAC_DESKTOP&&queueHistoryItems.length>0?' has-current-queue-history':''}`}>
      {!MAC_DESKTOP&&!showLyrics&&showSection('playlistHistory')&&queueHistoryItems.length > 0 && <main className="native-queue-section native-queue-history native-current-queue-history" aria-label="Đã phát trong danh sách này">
        <div ref={queueHistoryHeading} className="native-queue-heading native-current-history-heading">
          <p>Lịch sử danh sách phát</p>
          <span className="native-current-history-icon" aria-hidden="true"><PlayerIcon name="history" /></span>
        </div>
        <div className="native-queue-list">
          {queueHistoryItems.map(({ item, index }, visibleIndex) => <MemoQueueRow covers={covers} key={queueItemKey(queueHistory, index)} item={item} queue={queueHistory} index={index} busy={busy} editable={false} history
            zones={zonesFor('playlistHistory')}
            rowRef={visibleIndex === queueHistoryInitialIndex ? node => { queueHistoryAnchor.current = node; } : undefined}
            semantic={findNativePlayerSemanticTrack({ persistentID: item.id, trackID: item.trackID, title: item.title, subtitle: item.artist, album: item.album }, semantics.tracks)}
            shiftY={0} onPreview={() => {}} onMove={() => {}} />)}
        </div>
      </main>}
      {(vuOpen||showSection('current'))&&<main ref={nowPlayingAnchor} className={`native-now-playing${vuOpen&&spectrumMode&&visibleSpectrum?' has-spectrum':''}${MAC_DESKTOP&&queueHistoryItems.length>0?' has-current-queue-history':''}`} data-player-item-id={now.persistentID || now.trackID || ''} aria-label="Đang phát">
      <div className="native-player-hero">
        {vuOpen?<PlayerArtwork coverCandidates={playerCoverCandidates(covers,now,semanticTrack)} id={now.persistentID} title={now.title} statsLine={now.inLibrary === false ? undefined : now.statsLine || semanticRankLine(semanticTrack)} rankComparison={now.rankComparison || semanticTrack?.allTimeComparison} detail={songDetail?.detail} className="native-player-cover" role="button" tabIndex={0} aria-label={MAC_DESKTOP?"Quay lại trang đang xem":"Quay lại Now Playing"} onClick={closeMeterMode} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();closeMeterMode();}}} />:<ShortcutTarget entity={shortcut} tapMenu><PlayerArtwork coverCandidates={playerCoverCandidates(covers,now,semanticTrack)} id={now.persistentID} title={now.title} statsLine={now.inLibrary === false ? undefined : now.statsLine || semanticRankLine(semanticTrack)} rankComparison={now.rankComparison || semanticTrack?.allTimeComparison} detail={songDetail?.detail} className="native-player-cover" aria-label={`Mở menu bài hát: ${now.title}`} /></ShortcutTarget>}
        <div className="native-player-meta">
          <div className="native-player-copy">
            {currentMetadataKeys.has('title')&&<button type="button" className={`native-player-title tone-${tones.song}`} style={{ color: `var(--meta-${tones.song})` }} onClick={() => void act(() => controlNativePlayer("playpause"))} disabled={busy} aria-label={now.playing ? "Tạm dừng" : "Phát"}>{now.title}{currentMetadataKeys.has('duration')&&<small className="native-player-title-duration">{'\u00a0\u00a0'}{time(now.duration)}</small>}<CurrentPlayAdjustment milli={now.adjustmentMilli}/></button>}
            {((currentMetadataKeys.has('artist')&&now.subtitle)||(currentMetadataKeys.has('year')&&now.year)||(currentMetadataKeys.has('added')&&currentAdded)) && <div className="native-player-info-line">
              {currentMetadataKeys.has('artist')&&now.subtitle&&<ShortcutTarget entity={artistShortcut({ name: now.subtitle, titleTone: tones.artist, onTap: () => c.go("artist", now.subtitle) })}><button type="button" className={`tone-${tones.artist}`} style={{ color: `var(--meta-${tones.artist})` }} onClick={() => c.go("artist", now.subtitle)}>{now.subtitle}</button></ShortcutTarget>}
              {currentMetadataKeys.has('year')&&now.year && <span className={`tone-${tones.year}`} style={{ color: `var(--meta-${tones.year})` }}>{now.year}</span>}
              {currentMetadataKeys.has('added')&&currentAdded&&<span className={`tone-${currentAdded.tone}`} style={{color:`var(--meta-${currentAdded.tone})`}} aria-description={`Thêm vào thư viện: ${fmtWhen(currentQueueItem?.dateAdded)}`}>{currentAdded.label}</span>}
            </div>}
            {currentMetadataKeys.has('album')&&now.album&&<div className="native-player-album-line"><ShortcutTarget entity={albumShortcut({ title: now.album, artist: now.subtitle, onTap: () => c.go("album", albumId(now.subtitle, now.album)) })}><button type="button" className={`native-player-album ell tone-${tones.album}`} style={{ color: `var(--meta-${tones.album})` }} onClick={() => c.go("album", albumId(now.subtitle, now.album))}>{now.album}</button></ShortcutTarget></div>}
          </div>
          <div className={`native-player-modes${!MAC_DESKTOP?" mobile-player-modes":""}`}>
            {MAC_DESKTOP&&vuOpen&&<div className="mac-player-next-track" aria-label={nextPlayerItem?`Tiếp theo: ${nextPlayerItem.title} — ${nextPlayerItem.artist}`:"Không có bài tiếp theo"} title={nextPlayerItem?`${nextPlayerItem.title} — ${nextPlayerItem.artist}`:undefined}><small>Tiếp theo</small><strong>{nextPlayerItem?.title || "Hết hàng chờ"}</strong>{nextPlayerItem?.artist&&<span>{nextPlayerItem.artist}</span>}</div>}
            <MiniPlayerModes state={state} inline showSleep={!vuOpen} vuAvailable={false} onOpenVU={()=>{}} notify={c.ptoast}/>
            {nasWaveform?.available&&!nasWaveform.bars?.length&&<button type="button" className="native-player-mode native-player-mode-waveform" disabled={nasWaveformBusy} onClick={()=>void createNASWaveform()} aria-label={nasWaveformBusy?'Đang tải file và tạo waveform thật':'Tạo waveform thật từ file trên NAS'} aria-description={nasWaveformBusy?'Đang tải file từ NAS…':'Tạo waveform thật từ file trên NAS'}><PlayerIcon name="waveform" /></button>}
            {(vuOpen||MAC_DESKTOP)&&<>
              <button type="button" className={`native-player-mode native-player-mode-transport${vuOpen?"":" mac-expanded-only"}`} onClick={() => void act(() => controlNativePlayer("playpause"))} disabled={busy} aria-label={now.playing?"Tạm dừng":"Phát"}><PlayerIcon name={now.playing?"pause":"play"}/></button>
              <button type="button" className={`native-player-mode native-player-mode-transport${vuOpen?"":" mac-expanded-only"}`} onClick={() => void act(() => controlNativePlayer("next"))} disabled={busy} aria-label="Bài tiếp theo"><PlayerIcon name="next"/></button>
            </>}
            {MAC_DESKTOP&&!vuOpen&&<div className="native-player-lyrics-sleep">{lyricsControl}</div>}
            {MAC_DESKTOP&&vuOpen&&lyricsControl}
            {!MAC_DESKTOP&&<div className="native-player-lyrics-sleep">{lyricsControl}</div>}
            <div className={`meter-control-panel${vuOpen?" is-open":""}`}>
            <div className={`meter-mode-controls${spectrumMode?" has-six-designs":""}${vuOpen?" is-open":""}`}>
            {(nasWaveform?.available||vuOpen)&&<LyricsModeButton enabled={vuOpen} mode="static" disabled={vuBusy||spectrumBusy}
              meterDesign={(vuOpen?spectrumMode:readLastMeterKind()==='spectrum')?spectrumDesign:vuDesign}
              onMode={()=>void cycleMeterDesign(1)} onToggle={()=>{if(vuOpen){closeMeterMode();return;}if(MAC_DESKTOP&&!macPlayerExpanded){setMacPlayerExpanded(true);window.dispatchEvent(new CustomEvent(MAC_PLAYER_EXPAND_EVENT,{detail:{fullscreen:true}}));}void openVU();}}/>}
            </div>
            {vuOpen&&<><MeterDelayControl/><MeterSensitivityKnob value={sensitivityDb}/></>}
            </div>
          </div>
        </div>
      </div>
      {!blueWaveformPanel&&playerScrubber}
      {vuOpen&&<Suspense fallback={null}>{spectrumMode&&visibleSpectrum?<LazyAudioSpectrumView macOS13={macOS13} loadWindow={loadSpectrumWindow} onTogglePlayback={()=>void act(()=>controlNativePlayer("playpause"))} data={visibleSpectrum} elapsed={elapsed} playing={!!spectrum&&meterPlaying} design={spectrumDesign} sensitivityDb={sensitivityDb}/>:visibleVU?<LazyAudioVU trackKey={now.persistentID||now.trackID||`${now.subtitle}:${now.title}`} genre={String(songDetail?.detail?.track?.genre||songDetail?.detail?.genre||'')} waveform={blueWaveformPanel?playerScrubber:undefined} onTogglePlayback={()=>void act(()=>controlNativePlayer("playpause"))} data={visibleVU} elapsed={elapsed} playing={!!vu&&meterPlaying} design={vuDesign} sensitivityDb={sensitivityDb}/>:null}</Suspense>}
      {vuOpen&&spectrumBusy&&<span className="audio-spectrum-status" role="status">Đang phân tích tần số…</span>}
      {(nasWaveformBusy||waveformError)&&<p role="status" style={{fontSize:12,margin:'6px 0',color:'var(--text2)'}}>{nasWaveformBusy?'Đang đọc file và tạo waveform…':waveformError}</p>}
    </main>}
    {showLyrics?<NativePlayerLyrics key={songDetail?.trackID || now.trackID || now.persistentID || now.title} trackID={songDetail?.trackID || now.trackID} title={now.title} artist={now.subtitle} album={now.album} duration={now.duration} elapsed={elapsed} synced={lyricsMode==='synced'} onSeek={at=>{updateSeek(Math.max(0,Math.min(now.duration,at)));commitSeek();}}/>:!hideMeterQueue&&showSection('queue')&&(MAC_DESKTOP||queueItems.length > 0) && <main ref={macQueueScroll} onScroll={markPlayerScrolling} className={`native-queue-section${MAC_DESKTOP&&addedQueueItems.length>0&&followingQueueItems.length>0?' has-separated-queue':''}${MAC_DESKTOP&&systemHistoryItems.length>0?' has-scrollable-system-history':''}`} aria-label="Hàng chờ">
      {MAC_DESKTOP&&showSection('systemHistory')&&systemHistoryItems.length>0&&<div className="mac-expanded-inline-history" aria-label="Lịch sử hệ thống">
        <section aria-label="Lịch sử hệ thống">
          <div className="mac-expanded-history-heading"><strong>Lịch sử hệ thống</strong></div>
          <div className="native-queue-list">
          {systemHistoryItems.map(({item,index})=><MemoQueueRow covers={covers} key={`expanded-system-${queueItemKey(systemHistory,index)}-${item.lastPlayed||index}`} item={item} queue={systemHistory} index={index} busy={busy} editable={false} history
            zones={zonesFor('systemHistory')}
            semantic={findNativePlayerSemanticTrack({persistentID:item.id,trackID:item.trackID,title:item.title,subtitle:item.artist,album:item.album},semantics.tracks)}
            shiftY={0} onPreview={()=>{}} onMove={()=>{}}/>)}
          </div>
        </section>
      </div>}
      {MAC_DESKTOP&&showSection('playlistHistory')&&queueHistoryItems.length>0&&<div className="mac-expanded-inline-history mac-expanded-current-queue-history" aria-label="Lịch sử danh sách phát">
        <section aria-label="Lịch sử danh sách phát">
          <div className="mac-expanded-history-heading"><strong>Lịch sử danh sách phát</strong><span className="mac-expanded-history-icon" aria-hidden="true"><PlayerIcon name="history" /></span></div>
          <div className="native-queue-list">
          {queueHistoryItems.map(({item,index})=><MemoQueueRow covers={covers} key={`expanded-current-${queueItemKey(queueHistory,index)}`} item={item} queue={queueHistory} index={index} busy={busy} editable={false} history
            zones={zonesFor('playlistHistory')}
            semantic={findNativePlayerSemanticTrack({persistentID:item.id,trackID:item.trackID,title:item.title,subtitle:item.artist,album:item.album},semantics.tracks)}
            shiftY={0} onPreview={()=>{}} onMove={()=>{}}/>)}
          </div>
        </section>
      </div>}
      <div className="native-queue-upcoming">
      {!separateQueueHeading&&macQueueHeading}
      <div className="native-queue-upcoming-rows">
      {addedQueueItems.length > 0 && <div className="native-queue-list native-added-queue-list" aria-label="Các bài đã thêm">
        {addedQueueItems.map(({ item, index }) => <MemoQueueRow covers={covers} key={queueItemKey(visibleQueue, index)} item={item} queue={visibleQueue} index={index} busy={busy || !!optimisticQueue} editable={state.queueEditable} horizontalGrid={MAC_DESKTOP&&vuOpen}
          zones={zonesFor('queue')}
          semantic={findNativePlayerSemanticTrack({ persistentID: item.id, trackID: item.trackID, title: item.title, subtitle: item.artist, album: item.album }, semantics.tracks)}
          shiftY={queueShift(index)} onPreview={setQueueDragPreview}
          onMove={to => moveQueueItem(index, to)} onPlayFromHere={playQueueFrom} onDelete={removeQueueItem} onClear={clearUpcomingQueue} />)}
      </div>}
      {separateQueueHeading&&macQueueHeading}
      <div className="native-queue-tools">
        <button type="button" className="native-queue-back" onClick={close}
          onPointerDown={event=>event.stopPropagation()} onPointerUp={event=>event.stopPropagation()}
          onTouchStart={event=>event.stopPropagation()} onTouchEnd={event=>event.stopPropagation()}
          aria-label="Đóng Đang phát" aria-description="Quay lại"><PlayerIcon name="back" /></button>
        {!MAC_DESKTOP && queuePosition && <span className="native-queue-remaining" aria-label={`Bài ${queuePosition.current} trong tổng số ${queuePosition.total} bài, tổng thời gian queue còn lại ${queueDuration(remainingQueueMinutes)}`}>
          <span>{queuePosition.current}/{queuePosition.total}♪</span> <b>-{queueDuration(remainingQueueMinutes)}</b>
        </span>}
        {!MAC_DESKTOP&&removableQueueItems.length > 0 && <button type="button" className="native-queue-clear" onClick={clearUpcomingQueue} disabled={busy || !!optimisticQueue} aria-label={`Xóa ${removableQueueItems.length} bài sắp tới`} aria-description="Xóa các bài gốc sắp tới"><PlayerIcon name="trash" /></button>}
      </div>
      {followingQueueItems.length > 0 && <div className="native-queue-list native-original-queue-list" aria-label="Queue gốc sắp tới">
        {followingQueueItems.map(({ item, index }) => <MemoQueueRow covers={covers} key={queueItemKey(visibleQueue, index)} item={item} queue={visibleQueue} index={index} busy={busy || !!optimisticQueue} editable={state.queueEditable} horizontalGrid={MAC_DESKTOP&&vuOpen}
          zones={zonesFor('queue')}
          semantic={findNativePlayerSemanticTrack({ persistentID: item.id, trackID: item.trackID, title: item.title, subtitle: item.artist, album: item.album }, semantics.tracks)}
          shiftY={queueShift(index)} onPreview={setQueueDragPreview}
          onMove={to => moveQueueItem(index, to)} onPlayFromHere={playQueueFrom} onDelete={removeQueueItem} onClear={clearUpcomingQueue} />)}
      </div>}
      {MAC_DESKTOP && <SavedQueuesSection />}
      </div></div>
    </main>}
      </div>
      {!MAC_DESKTOP&&!vuOpen&&!showLyrics&&<div className="native-player-scroll-tail" aria-hidden="true" />}
    </div>
  </div>;
}
