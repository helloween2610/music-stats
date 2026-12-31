import {sectionQueueOrder} from './section-queue-order';
import {ConditionalNativeReadCache} from './conditional-native-read';
import {registerMemoryProbe} from './memory-diagnostics';
import {sleepCreditMilli,type SleepListeningContext} from '../../../../shared/sleep-listening';
import {coalescedRead} from './coalesced-read';
import { BROWSER_PREVIEW, IOS_APP, MAC_APP, MAC_NATIVE_BRIDGE, NATIVE_LOOPBACK_ORIGIN } from "@/config";
import { appleMusicNativeUrl } from "@/lib/apple-music-opening";
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export async function shareUrlInNativeApp(url: string, title = "Sổ Nghe Nhạc"): Promise<boolean> {
  if (!IOS_APP) return false;
  const { Share } = await import("@capacitor/share");
  await Share.share({ title, url });
  return true;
}

export async function openAppleMusicInNativeApp(url: string): Promise<boolean> {
  if (!IOS_APP) return false;
  const { AppLauncher } = await import("@capacitor/app-launcher");
  await AppLauncher.openUrl({ url: appleMusicNativeUrl(url) });
  return true;
}

export type NativeTrackAction = "play" | "playpause" | "next" | "after" | "last";
export type NativeTrackLookup = { artist?: string; title?: string; album?: string; storeId?: string; catalogUrl?: string; persistentId?:string; sourcePlaylistId?:string };
export type BonusIntentPayload = {
  intentId: string;
  createdAt: number;
  action: 'play' | 'play-from-here' | 'era-journey';
  trackId?: string;
  persistentId?: string;
  queuePersistentIds?: string[];
  source: {
    kind: 'song' | 'playlist' | 'album' | 'section';
    id?: string;
    generation?: string;
    sourceIndex: number;
    occurrenceKey: string;
  };
};
// Opening the app is separate from playback: never enqueue or play the selected song.
export async function openLocalLibraryMusicInNativeApp(track: NativeTrackLookup, offlineOnly = true): Promise<boolean> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return false;
  try {
    const result = await nativePlayerRequest('/open-library-music', {
      pid: track.persistentId || '', artist: track.artist || '',
      title: track.title || '', album: track.album || '', offlineOnly: offlineOnly ? 1 : 0,
    });
    return result?.opened === true;
  } catch {
    return false; // Older bridges or a missing Music app retain the normal URL/error path.
  }
}

export type NativeNowPlaying = {
  adjustmentMilli?: number;
  title: string; subtitle: string; album: string; persistentID: string; trackID?: string; year: string; statsLine: string; rankComparison?: string;
  storeId?: string; catalogUrl?: string;
  inLibrary?: boolean; scrobbles?: number; listeners?: number;
  plays?: number; minutes?: number; duration: number; elapsed: number; playing: boolean;
  durationPrecise?: number; elapsedPrecise?: number; sampledAt?: number;
};
export type NativePlayerQueueItem = {
  id: string; trackID?: string; title: string; artist: string; albumArtist?: string; album: string; year: string; statsLine: string; rankComparison?: string;
  storeId?: string; catalogUrl?: string;
  lastPlayed?: string; dateAdded?: string;
  inLibrary?: boolean; scrobbles?: number; listeners?: number;
  plays?: number; minutes?: number; duration: number; current: boolean; preservedOnClear?: boolean; upcoming?: boolean;
};
export type NativePlayerState = {
  nowPlaying: NativeNowPlaying;
  queue: NativePlayerQueueItem[];
  history: NativePlayerQueueItem[];
  systemHistory: NativePlayerQueueItem[];
  currentIndex: number;
  queueTitle: string;
  queueEditable: boolean;
  repeatMode: "none" | "all" | "one";
  shuffleMode: "off" | "songs";
  recentPlayStarts?: Record<string, string>;
};
export type NativeCompletedPlayEvent = {
  sleepContext?: SleepListeningContext;
  eventId: string; persistentId?: string; trackId?: string;
  title: string; artist: string; album?: string;
  startedAt: number; completedAt: number; duration: number; device: 'ios' | 'mac';
};
export type NativeWidgetPlaylist = {
  id: string; name: string; path: string; rank: number; plays: number; trackCount: number; hue: number;
};
export type NativePlaylistTrackSummary = {
  id: string; persistentID?: string; title: string; subtitle: string; year: string; lastPlayed?: string;
  inLibrary?: boolean; disliked?: boolean; auditionState?: 'unplayed'|'played'|'skipped';
};
const NATIVE_APP = IOS_APP || MAC_APP;
const PREVIEW_PLAYER = BROWSER_PREVIEW && !MAC_NATIVE_BRIDGE;
export const NATIVE_PLAYBACK_CHANGED_EVENT = 'stats:native-playback-changed';
export const NATIVE_QUEUE_PLANNED_EVENT = 'stats:native-queue-planned';
export const NATIVE_QUEUE_PLANNED_STORAGE_KEY = 'stats:native-queue-planned:v1';
const PREVIEW_LAST_PLAYED_STORAGE_KEY = 'stats:preview-last-played';

function previewTrackKey(value: unknown) {
  const raw = String(value || '').trim().replace(/^0x/i, '');
  if (!raw) return '';
  if (/^\d+$/.test(raw)) {
    try { return BigInt(raw).toString(16).toUpperCase(); } catch {}
  }
  return raw.toUpperCase();
}

export function loadPreviewNativePlaybackStarts(): Record<string, string> {
  if (typeof window === 'undefined' || !BROWSER_PREVIEW) return {};
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PREVIEW_LAST_PLAYED_STORAGE_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.entries(parsed).reduce<Record<string, string>>((result, [key, value]) => {
      if (typeof value === 'string' && value) result[previewTrackKey(key)] = value;
      return result;
    }, {});
  } catch { return {}; }
}

function notifyNativePlaybackChanged(action: string, track: NativeTrackLookup = {}, playedAt?: string) {
  if (typeof window === 'undefined' || (!NATIVE_APP && !BROWSER_PREVIEW)) return;
  const persistentId = previewTrackKey(track.persistentId);
  const timestamp = action === 'completed' ? (playedAt || new Date().toISOString()) : '';
  if (PREVIEW_PLAYER && persistentId && timestamp) {
    const starts = loadPreviewNativePlaybackStarts();
    starts[persistentId] = timestamp;
    window.localStorage.setItem(PREVIEW_LAST_PLAYED_STORAGE_KEY, JSON.stringify(starts));
  }
  window.dispatchEvent(new CustomEvent(NATIVE_PLAYBACK_CHANGED_EVENT, {
    detail: {
      action,
      persistentId: track.persistentId || '',
      playedAt: timestamp,
    },
  }));
}

export function notifyNativePlaybackCompleted(track: NativeTrackLookup = {}, playedAt = new Date().toISOString()) {
  notifyNativePlaybackChanged('completed', track, playedAt);
}

function notifyNativeQueuePlanned(items: NativeQueueItem[] = []) {
  if (typeof window === 'undefined' || !NATIVE_APP) return;
  try {
    if(items.length)window.sessionStorage.setItem(NATIVE_QUEUE_PLANNED_STORAGE_KEY,JSON.stringify({items,createdAt:Date.now()}));
    else window.sessionStorage.removeItem(NATIVE_QUEUE_PLANNED_STORAGE_KEY);
  } catch {}
  window.dispatchEvent(new CustomEvent(NATIVE_QUEUE_PLANNED_EVENT, {
    detail: { items: items.map(item => ({ ...item })) },
  }));
}

function previewPlaybackTimestamp(_action: string) {
  return undefined;
}

const NATIVE_PLAYER_ORIGIN = NATIVE_LOOPBACK_ORIGIN;
const StatsMusic = registerPlugin<{
  request(options: {path: string; params: Record<string, string>}): Promise<{status: number; body: string; bodyBase64?: string; contentType?: string}>;
  setVUPresentation(options:{enabled:boolean}): Promise<void>;
  setLandscapePresentation(options:{enabled:boolean}): Promise<void>;
  setCyclingPresentation(options:{enabled:boolean;dimmed?:boolean}): Promise<void>;
  selectWaveformFolder(): Promise<{configured:boolean;fileCount:number;linkedCount?:number;folder?:string}>;
  reindexWaveformFolder(): Promise<{configured:boolean;fileCount:number;linkedCount?:number;folder?:string}>;
  waveformStatus(options:{title:string;artist:string;album:string}): Promise<NASWaveformStatus>;
  waveformLinks(options?:{cachedOnly?:boolean}): Promise<{count:number;links:NASWaveformLink[];unmatched?:NASWaveformFile[]}>;
  waveformEnergies(): Promise<{count:number;energies:Record<string,number>}>;
  generateWaveform(options:{title:string;artist:string;album:string;includeMeter?:boolean;includeSpectrum?:boolean;spectrumAt?:number}): Promise<{bars:number[];file:string;cached:boolean;meter?:AudioMeter;spectrum?:AudioSpectrum}>;
  addListener(eventName: "libraryChange", listener: (data: {revision?: string}) => void): Promise<PluginListenerHandle>;
}>("StatsMusic");
export const PREVIEW_PLAYER_COMMAND_EVENT = "stats:preview-player-command";

let vuPresentationRequest: Promise<void> = Promise.resolve();
export function setNativeVUPresentation(enabled:boolean):Promise<void> {
  if((!IOS_APP&&!MAC_APP)||PREVIEW_PLAYER)return Promise.resolve();
  if(MAC_APP){vuPresentationRequest=vuPresentationRequest.catch(()=>{}).then(()=>nativePlayerRequest("/vu-presentation",{enabled:enabled?1:0}).then(()=>{}));return vuPresentationRequest;}
  // Serialize open/close so an unmount cannot leave a delayed open request active.
  vuPresentationRequest=vuPresentationRequest.catch(()=>{}).then(()=>StatsMusic.setVUPresentation({enabled}));
  return vuPresentationRequest;
}

let landscapePresentationRequest: Promise<void> = Promise.resolve();
export function setNativeLandscapePresentation(enabled:boolean):Promise<void> {
  if(typeof window!=='undefined'&&window.parent&&window.parent!==window){
    try{window.parent.postMessage({type:'stats:preview-landscape',enabled},'*');}catch{}
  }
  if(!IOS_APP||MAC_APP||PREVIEW_PLAYER)return Promise.resolve();
  landscapePresentationRequest=landscapePresentationRequest.catch(()=>{}).then(()=>StatsMusic.setLandscapePresentation({enabled}));
  return landscapePresentationRequest;
}

let cyclingPresentationRequest: Promise<void> = Promise.resolve();
export function setNativeCyclingPresentation(enabled:boolean, dimmed=false):Promise<void> {
  if(!IOS_APP||MAC_APP||PREVIEW_PLAYER)return Promise.resolve();
  cyclingPresentationRequest=cyclingPresentationRequest.catch(()=>{}).then(()=>StatsMusic.setCyclingPresentation({enabled, dimmed}));
  return cyclingPresentationRequest;
}

export type AudioSpectrum={startFrame?:number;frameCount?:number;demo?:boolean;interval:number;windowDuration?:number;duration:number;frequencies:number[];levels:(ArrayLike<number>[])[]};
export type AudioMeter={demo?:boolean;interval:number;rms:number[][];peak:number[][]};
export type NASWaveformStatus={configured:boolean;available:boolean;fileCount?:number;file?:string;key?:string;bars?:number[]};
export type NASWaveformFile={file:string;path:string};
export type NASWaveformLink={title:string;artist:string;album:string;file:string;path:string;matchedAt:number;generated:boolean};
export async function selectNASWaveformFolder() {
  if(MAC_NATIVE_BRIDGE)return nativePlayerRequest('/waveform-folder',{},300000);
  if(!IOS_APP||PREVIEW_PLAYER)throw new Error('Chọn thư mục nhạc trong app iPhone hoặc Mac.');
  return StatsMusic.selectWaveformFolder();
}
export async function reindexNASWaveformFolder() {
  if(MAC_NATIVE_BRIDGE)return nativePlayerRequest('/waveform-reindex',{},300000);
  if(!IOS_APP||PREVIEW_PLAYER)throw new Error('Quét lại thư mục trong app iPhone hoặc Mac.');
  return StatsMusic.reindexWaveformFolder();
}
export async function loadNASWaveformStatus(track:{title?:string;artist?:string;album?:string}):Promise<NASWaveformStatus> {
  // Browser preview always offers the visual demo; native apps still require a real file.
  let waveformDemo=false;
  if(PREVIEW_PLAYER&&typeof window!=='undefined'){
    waveformDemo=new URLSearchParams(window.location.search).get('waveformPreview')!=='0';
    try {
      if(waveformDemo)sessionStorage.setItem('stats:waveform-preview','1');
      waveformDemo=waveformDemo||sessionStorage.getItem('stats:waveform-preview')==='1';
    } catch {}
  }
  if(waveformDemo) {
    const bars=Array.from({length:384},(_,i)=>Math.round(100*Math.abs(Math.sin(i*2.31)*Math.sin(i*.47))*(.12+.88*Math.pow(Math.sin(Math.PI*i/383),2))));
    return {configured:true,available:true,file:'Waveform minh họa preview',bars};
  }
  if(MAC_NATIVE_BRIDGE)return nativePlayerRequest('/waveform-status',{title:track.title||'',artist:track.artist||'',album:track.album||''},30000);
  if(!IOS_APP||PREVIEW_PLAYER)return {configured:false,available:false};
  try{return await StatsMusic.waveformStatus({title:track.title||'',artist:track.artist||'',album:track.album||''});}
  catch{return {configured:false,available:false};}
}
export async function loadNASWaveformInventory(cachedOnly=false):Promise<{links:NASWaveformLink[];unmatched:NASWaveformFile[]}> {
  if(PREVIEW_PLAYER)return {links:[
    {title:'Moonshield',artist:'In Flames',album:'The Jester Race'},
    {title:'Darkness Inside',artist:'Visions of Atlantis',album:'Pirates'},
    {title:'Pirates Will Return',artist:'Visions of Atlantis',album:'Pirates'},
    {title:'Stand Ablaze',artist:'In Flames',album:'Subterranean'},
  ].map(track=>({...track,file:'File VU giả lập preview',path:'',matchedAt:0,generated:true})),unmatched:[]};
  if(MAC_NATIVE_BRIDGE)return nativePlayerRequest('/waveform-links',{},30000);
  if(!IOS_APP||PREVIEW_PLAYER)return {links:[],unmatched:[]};
  const result=await StatsMusic.waveformLinks({cachedOnly});
  return {links:result.links||[],unmatched:result.unmatched||[]};
}
export async function loadNASWaveformLinks():Promise<NASWaveformLink[]> {
  if(!IOS_APP||PREVIEW_PLAYER)return [];
  try{return (await StatsMusic.waveformLinks()).links||[];}
  catch{return [];}
}
let cachedNasEnergies:{at:number;energies:Record<string,number>}|null=null;
export async function loadNasWaveformEnergies():Promise<Record<string,number>> {
  if(cachedNasEnergies&&Date.now()-cachedNasEnergies.at<60_000)return cachedNasEnergies.energies;
  try{
    const res=MAC_NATIVE_BRIDGE
      ? await nativePlayerRequest('/waveform-energies',{},4000)
      : (IOS_APP&&!PREVIEW_PLAYER) ? await StatsMusic.waveformEnergies() : null;
    const energies=(res&&typeof res.energies==='object'&&res.energies)?res.energies as Record<string,number>:{};
    cachedNasEnergies={at:Date.now(),energies};
    return energies;
  }catch{
    return cachedNasEnergies?.energies||{};
  }
}
const waveformRequests=new Map<string,Promise<{bars:number[];file:string;cached:boolean;meter?:AudioMeter;spectrum?:AudioSpectrum}>>();
export async function generateNASWaveform(track:{title?:string;artist?:string;album?:string},includeMeter=false,includeSpectrum=false,spectrumAt?:number) {
  if(PREVIEW_PLAYER&&(includeMeter||includeSpectrum)){
    const status=await loadNASWaveformStatus(track);
    if(status.bars){
      const rms=[0,1].map(ch=>Array.from({length:12000},(_,i)=>Math.max(0.0001,0.12+0.09*Math.sin(i*.11+ch*.7)+0.025*Math.sin(i*.47))));
      const spectrum:AudioSpectrum|undefined=includeSpectrum?{demo:true,interval:.02,windowDuration:.046,duration:300,frequencies:Array.from({length:32},(_,b)=>30*Math.pow(20000/30,b/31)),levels:[0,1].map(ch=>Array.from({length:15000},(_,i)=>Array.from({length:32},(_,b)=>Math.round(Math.max(0,Math.min(255,150-b*1.2+50*Math.sin(i*.14-b*.2+ch)+25*Math.sin(i*.31+b*.63)))))))}:undefined;
      return {bars:status.bars,file:'VU minh họa',cached:false,spectrum,meter:{demo:true,interval:.05,rms,peak:rms.map(row=>row.map(value=>Math.min(1,value*1.8)))}};
    }
  }
  if((!IOS_APP&&!MAC_APP)||PREVIEW_PLAYER)throw new Error('Waveform từ file nhạc chỉ khả dụng trong app iPhone hoặc Mac.');
  const args={title:track.title||'',artist:track.artist||'',album:track.album||'',includeMeter,includeSpectrum,...(spectrumAt===undefined?{}:{spectrumAt})};
  const key=JSON.stringify(args);
  const existing=waveformRequests.get(key);
  if(existing)return existing;
  const pending=(MAC_APP?nativePlayerRequest("/waveform-generate",{...args,includeMeter:includeMeter?1:0,includeSpectrum:includeSpectrum?1:0},300000):StatsMusic.generateWaveform(args)).then(result=>{
    const packet=result.spectrum;
    if(packet && Array.isArray(packet.packed)){
      const bands=packet.frequencies.length;
      if(!bands || packet.packed.length!==2)throw new Error('Spectrum không hợp lệ.');
      packet.levels=packet.packed.map((channel:string)=>{
        const bytes=atob(channel);
        if(!bytes.length || bytes.length%bands)throw new Error('Spectrum thiếu dữ liệu.');
        if(packet.startFrame===undefined && packet.frameCount!==bytes.length/bands)throw new Error('Spectrum thiếu khung dữ liệu.');
        const samples=Uint8Array.from(bytes,char=>char.charCodeAt(0));
        return Array.from({length:samples.length/bands},(_,frame)=>
          samples.subarray(frame*bands,(frame+1)*bands));
      });
      delete packet.packed;
    }
    return result;
  }).finally(()=>waveformRequests.delete(key));
  waveformRequests.set(key,pending);
  return pending;
}

function previewPlayerCommand(detail: Record<string, unknown>) {
  window.dispatchEvent(new CustomEvent(PREVIEW_PLAYER_COMMAND_EVENT, { detail }));
}

type NativeHTTPResponse = { status: number; body: string; etag?:string; notModified?:boolean };
const conditionalReads=new ConditionalNativeReadCache();
registerMemoryProbe('native-conditional',()=>({entries:conditionalReads.size,requests:conditionalReads.requests,unchanged:conditionalReads.unchanged,full:conditionalReads.full}));
type NativePluginResponse = NativeHTTPResponse & { bodyBase64?: string; contentType?: string };

function nativePlayerParams(params: Record<string, string | number>) {
  return Object.fromEntries(Object.entries(params).map(([key, value]) => [key, String(value)]));
}

async function nativeLoopbackRequest(path: string, params: Record<string, string>, timeoutMs: number): Promise<NativeHTTPResponse> {
  const query = new URLSearchParams(params).toString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${NATIVE_PLAYER_ORIGIN}${path}${query ? `?${query}` : ""}`, { signal: controller.signal });
    return { status: response.status, body: await response.text() };
  } finally {
    clearTimeout(timer);
  }
}

async function nativePluginRequest(path: string, params: Record<string, string>, timeoutMs: number): Promise<NativePluginResponse> {
  let timeout: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([
      StatsMusic.request({path, params}),
      new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error("Apple Music chưa phản hồi. Hãy kiểm tra trạng thái trước khi thử lại.")), timeoutMs); }),
    ]);
  } finally { clearTimeout(timeout!); }
}

const READ_ONLY_LOCAL_STATS_ACTIONS = new Set([
  'recent-api', 'artists-week', 'library-metadata', 'library-generation',
  'summary', 'daily', 'overview', 'current-streaks', 'artist-detail',
  'song-detail', 'song-rank-history', 'artists-alltime', 'artists-alltime-detail',
  'playlist-projection-settings', 'recent', 'status', 'album-history',
  'album-history-summary', 'artist-history', 'song-chart', 'setting',
]);
const LOCAL_STATS_SHORT_TTL_MS = 4_000;
const localStatsShortCache = new Map<string, { at: number; value: any }>();
const localStatsInFlight = new Map<string, Promise<any>>();

function clearLocalStatsShortCache() {
  localStatsShortCache.clear();
}

async function nativePlayerRequest(path: string, params: Record<string, string | number> = {}, timeoutMs = 5000): Promise<any> {
  if (!NATIVE_APP) throw new Error("Trình phát chỉ khả dụng trong app Stats native.");
  const requestParams = nativePlayerParams(params);
  const isLocalStats = path === '/local-stats';
  const action = isLocalStats ? String(requestParams.action || '') : '';
  const isReadOnlyLocalStats = isLocalStats && READ_ONLY_LOCAL_STATS_ACTIONS.has(action);
  if (isLocalStats && !isReadOnlyLocalStats) {
    clearLocalStatsShortCache();
  }
  const cacheKey = isReadOnlyLocalStats
    ? `${action}:${Object.keys(requestParams).sort().map(k => `${k}=${requestParams[k]}`).join('&')}`
    : '';
  if (cacheKey) {
    const hit = localStatsShortCache.get(cacheKey);
    if (hit && Date.now() - hit.at < LOCAL_STATS_SHORT_TTL_MS) return hit.value;
    const inflight = localStatsInFlight.get(cacheKey);
    if (inflight) return inflight;
  }

  const execute = async (): Promise<any> => {
    let response: NativeHTTPResponse;
    try {
      if (MAC_APP) response = await nativeLoopbackRequest(path, requestParams, timeoutMs);
      else try {
          const value=await conditionalReads.read(path,requestParams,params=>nativePluginRequest(path,params,timeoutMs));
          if(path==='/library-sync'){favoriteIdsRead.invalidate();iosRosterRead.invalidate();iosLocalLibraryRead.invalidate();clearLocalStatsShortCache();}
          return value;
        } catch (error) {
          const message = String(error instanceof Error ? error.message : error);
          if (!/not implemented|plugin|timeout|chưa phản hồi|lệnh trình phát không hợp lệ/i.test(message)) throw error;
          // Older installed builds can miss the Capacitor plugin registration;
          // the same request is also served by the loopback bridge.
          response = await nativeLoopbackRequest(path, requestParams, timeoutMs);
        }
      const data = JSON.parse(response.body || "{}");
      if (response.status < 200 || response.status >= 300) throw new Error(data?.error || "Chưa điều khiển được trình phát.");
      if(path==='/library-sync'){favoriteIdsRead.invalidate();iosRosterRead.invalidate();iosLocalLibraryRead.invalidate();clearLocalStatsShortCache();}
      return data;
    } catch (error) {
      throw error instanceof Error ? error : new Error("Chưa điều khiển được trình phát.");
    }
  };

  if (!cacheKey) return execute();
  const promise = execute().then(value => {
    if (localStatsShortCache.size >= 80) {
      const oldestKey = localStatsShortCache.keys().next().value;
      if (oldestKey) localStatsShortCache.delete(oldestKey);
    }
    localStatsShortCache.set(cacheKey, { at: Date.now(), value });
    return value;
  }).finally(() => {
    localStatsInFlight.delete(cacheKey);
  });
  localStatsInFlight.set(cacheKey, promise);
  return promise;
}

export async function loadAppleArtistInNativeApp(artist: string): Promise<unknown | null> {
  if (!IOS_APP || BROWSER_PREVIEW || !artist.trim()) return null;
  try {
    return await nativePlayerRequest('/apple-artist', { artist: artist.trim() }, 25000);
  } catch {
    return null;
  }
}

export async function searchAppleMusicInNativeApp(query: string): Promise<unknown | null> {
  if (!IOS_APP || BROWSER_PREVIEW || !query.trim()) return null;
  try {
    return await nativePlayerRequest('/apple-search', { q: query.trim() }, 25000);
  } catch {
    return null;
  }
}

export async function loadAppleAlbumTracksInNativeApp(artist: string, title: string, releaseId: string): Promise<unknown | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER || !artist.trim() || !title.trim() || (!releaseId.trim() && !MAC_APP)) return null;
  try {
    return await nativePlayerRequest('/apple-album-tracks', { artist: artist.trim(), title: title.trim(), id: releaseId.trim() }, 25000);
  } catch {
    return null;
  }
}

export async function loadNativePlayerState(includeQueue = true): Promise<NativePlayerState | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest("/player-state", { queue: includeQueue ? 1 : 0 }, includeQueue ? 7000 : 2200);
}

export async function loadNativeCompletedPlayOutbox(): Promise<{events: NativeCompletedPlayEvent[]; pending: number; dropped: number}> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return { events: [], pending: 0, dropped: 0 };
  const result = await nativePlayerRequest('/native-play-outbox', {}, 5000);
  return {
    events: Array.isArray(result?.events) ? result.events : [],
    pending: Math.max(0, Number(result?.pending) || 0),
    dropped: Math.max(0, Number(result?.dropped) || 0),
  };
}

export async function refreshNativeCompletedPlaysInNativeApp(): Promise<boolean> {
  if (!IOS_APP || PREVIEW_PLAYER) return false;
  const result = await nativePlayerRequest('/native-play-refresh', {}, 5000);
  return result?.ok === true;
}

export async function acknowledgeNativeCompletedPlayOutbox(eventIds: string[], intentIds: string[] = []): Promise<number> {
  if (!NATIVE_APP || PREVIEW_PLAYER || (!eventIds.length && !intentIds.length)) return 0;
  const result = await nativePlayerRequest('/native-play-outbox', {
    action: 'ack', ids: eventIds.slice(0, 100).join(','),
    intentIds: intentIds.slice(0,100).join(','),
  }, 5000);
  return Math.max(0, Number(result?.removed) || 0);
}

export async function saveCloudCompletedPlayInNativeApp(event: NativeCompletedPlayEvent): Promise<boolean> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return false;
  const result = await nativePlayerRequest('/cloud-play', {
    sleepContext: event.sleepContext ? JSON.stringify(event.sleepContext) : '',
    eventId: event.eventId,
    persistentId: event.persistentId || '',
    trackId: event.trackId || '',
    title: event.title,
    artist: event.artist,
    album: event.album || '',
    startedAt: event.startedAt,
    completedAt: event.completedAt,
    duration: event.duration,
    device: event.device,
  }, 5000);
  return result?.ok === true;
}

export async function syncCloudPlaysInNativeApp(): Promise<void> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return;
  await nativePlayerRequest('/cloud-play', { action: 'sync' }, 5000);
}

export type NativeLocalStatsStatus = {
  tracks: number;
  plays: number;
  observations: number;
  syncCursor: number;
  schemaVersion: string;
  manifestChecksum: string;
  lastfmFrom?: string;
  rankingEngineVersion?: string;
  mirrorReady?: boolean;
  rankReady?: boolean;
  requiresSnapshot?: boolean;
};

export async function localStatsStatusInNativeApp(): Promise<NativeLocalStatsStatus | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', { action: 'status' }, 10_000);
}

export async function applyLocalStatsInNativeApp(action: 'snapshot-begin'|'snapshot-page'|'snapshot-finalize'|'delta'|'readiness', payload: unknown): Promise<any> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', { action, payload: JSON.stringify(payload) }, 30_000);
}

export async function fetchLocalSyncJSONInNativeApp(path: string, token: string): Promise<any> {
  if (!MAC_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-sync-fetch', {path, token}, 45_000);
}

export async function loadLocalRecentInNativeApp(limit = 100): Promise<{rows: any[]} | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', { action: 'recent', limit: Math.max(1, Math.min(500, limit)) }, 10_000);
}

export async function loadLocalRecentAPIInNativeApp(limit = 100): Promise<{ready: boolean; rows: any[]; syncCursor?:number} | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', { action: 'recent-api', limit: Math.max(1, Math.min(500, limit)) }, 10_000);
}

export async function loadLocalReconciliationInNativeApp(limit = 0): Promise<{ready: boolean; rows: any[]; syncCursor?:number} | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', { action: 'reconciliation', ...(limit > 0 ? {limit: Math.min(500, limit)} : {}) }, 10_000);
}

export async function loadNativePlayExportStatusInNativeApp(eventIds:string[]): Promise<{ready:boolean;rows:any[];syncCursor?:number} | null> {
  if(!NATIVE_APP||PREVIEW_PLAYER||!eventIds.length)return null;
  return nativePlayerRequest('/local-stats',{
    action:'native-play-export-status',ids:eventIds.slice(0,100).join(','),
  },10_000);
}

export async function reconcileAcknowledgedNativeExportsInNativeApp(manifestCursor:number): Promise<{ready:boolean;pruned:number;eventIds?:string[];syncCursor?:number} | null> {
  if(!NATIVE_APP||PREVIEW_PLAYER||!Number.isSafeInteger(manifestCursor)||manifestCursor<0)return null;
  return nativePlayerRequest('/local-stats',{
    action:'native-play-export-reconcile',manifestCursor,
  },10_000);
}

export async function loadLocalNotificationsInNativeApp(limit = 100, before = ''): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'notifications', limit: Math.max(1, Math.min(100, limit)), ...(before ? {before} : {}),
  }, 10_000);
}

export async function loadLocalSummaryInNativeApp(options: {asOf: string; lastfmFrom: string}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'summary', asOf: options.asOf, lastfmFrom: options.lastfmFrom,
  }, 10_000);
}

export async function loadLocalDailyInNativeApp(asOf: string): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {action: 'daily', asOf}, 10_000);
}

export async function loadLocalOverviewInNativeApp(options: {scope: string; asOf: string; lastfmFrom: string; limit?: number}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'overview', scope: options.scope, asOf: options.asOf, lastfmFrom: options.lastfmFrom,
    limit: Math.max(1, Math.min(5_000, options.limit || 25)),
  }, 30_000);
}

export async function loadLocalSongChartInNativeApp(options: {window: string; asOf: string; limit?: number}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'song-chart', window: options.window, asOf: options.asOf,
    limit: Math.max(1, Math.min(5000, options.limit || 50)),
  }, 30_000);
}

export async function loadLocalArtistChartInNativeApp(options: {window: string; asOf: string; lastfmFrom: string; limit?: number}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'artist-chart', window: options.window, asOf: options.asOf, lastfmFrom: options.lastfmFrom,
    limit: Math.max(1, Math.min(5000, options.limit || 50)),
  }, 30_000);
}

export async function loadLocalPeriodHistoryInNativeApp(options: {scope: string; asOf: string; lastfmFrom: string; kind: string; sort: string; limit: number}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {action: 'period-history', ...options}, 30_000);
}

export async function loadLocalScopedSongHistoryInNativeApp(options: {ids: string[]; months?: number; asOf: string; lastfmFrom: string}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER || !options.ids.length) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'song-rank-history', ids: options.ids.slice(0, 80).join(','),
    months: Math.max(1, Math.min(60, options.months || 60)), asOf: options.asOf,
    lastfmFrom: options.lastfmFrom,
  }, 30_000);
}

export async function loadLocalCollectionStreaksInNativeApp(asOf:string,kind:"artists"|"albums"):Promise<any|null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {action:'collection-streaks',asOf,kind},30_000);
}

export async function loadLocalSongStreaksInNativeApp(asOf: string): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {action: 'song-streaks', asOf}, 30_000);
}

export async function loadLocalSongHistoryInNativeApp(options: {top?: number; months?: number; asOf: string; lastfmFrom: string}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'song-history', top: Math.max(1, Math.min(10_000, options.top || 100)),
    months: Math.max(1, Math.min(120, options.months || 36)), asOf: options.asOf,
    lastfmFrom: options.lastfmFrom,
  }, 45_000);
}

export async function loadLocalSongDetailInNativeApp(options: {id: string; asOf: string; lastfmFrom: string}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER || !options.id) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'song-detail', id: options.id, asOf: options.asOf, lastfmFrom: options.lastfmFrom,
  }, 30_000);
}

export async function loadLocalCurrentAffinityInNativeApp(options: {asOf: string}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'affinity-current', asOf: options.asOf,
  }, 30_000);
}

export async function loadLocalAllTimeAffinityInNativeApp(options: {asOf: string; lastfmFrom: string; erasJson?: string}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  const query: Record<string, string | number> = {
    action: 'affinity-alltime', asOf: options.asOf, lastfmFrom: options.lastfmFrom,
  };
  if (options.erasJson) query.eras = options.erasJson;
  return nativePlayerRequest('/local-stats', query, 30_000);
}

export async function loadLocalAffinityHistoryInNativeApp(options: {trackId: string; asOf: string; lastfmFrom: string; erasJson?: string}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER || !options.trackId) return null;
  const query: Record<string, string | number> = {
    action: 'affinity-history', trackId: options.trackId, asOf: options.asOf, lastfmFrom: options.lastfmFrom,
  };
  if (options.erasJson) query.eras = options.erasJson;
  return nativePlayerRequest('/local-stats', query, 30_000);
}

export async function loadLocalStatsActionInNativeApp(action: string, params: Record<string, string | number | undefined> = {}, timeoutMs = 30_000): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER || !action) return null;
  const query: Record<string, string | number> = { action };
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') query[k] = v;
  }
  return nativePlayerRequest('/local-stats', query, timeoutMs);
}

export async function loadLocalArtistHistoryInNativeApp(options: {top?: number; months?: number; asOf: string; lastfmFrom: string}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'artist-history', top: Math.max(1, Math.min(300, options.top || 50)),
    months: Math.max(1, Math.min(60, options.months || 12)), asOf: options.asOf,
    lastfmFrom: options.lastfmFrom,
  }, 45_000);
}

export async function loadLocalArtistDetailInNativeApp(options: {artist: string; asOf: string; lastfmFrom: string}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER || !options.artist) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'artist-detail', artist: options.artist, asOf: options.asOf, lastfmFrom: options.lastfmFrom,
  }, 45_000);
}

export async function loadLocalAlbumHistoryInNativeApp(options: {artist: string; album: string; months?: number; asOf: string; lastfmFrom: string}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER || !options.artist || !options.album) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'album-history', artist: options.artist, album: options.album,
    months: Math.max(1, Math.min(60, options.months || 36)), asOf: options.asOf,
    lastfmFrom: options.lastfmFrom,
  }, 45_000);
}

export async function loadLocalAlbumHistorySummaryInNativeApp(options: {asOf: string; lastfmFrom: string; limit?: number}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'album-history-summary', asOf: options.asOf, lastfmFrom: options.lastfmFrom,
    limit: Math.max(1, Math.min(500, options.limit || 500)),
  }, 45_000);
}

export async function loadLocalLibraryGenerationInNativeApp(): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {action: 'library-generation'}, 10_000);
}

export async function loadLocalLibraryMetadataInNativeApp(options: {offset?: number; limit?: number}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'library-metadata', offset: Math.max(0, options.offset || 0),
    limit: Math.max(1, Math.min(1_000, options.limit || 1_000)),
  }, 20_000);
}

export async function loadLocalLibrarySummaryInNativeApp(): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {action: 'library-summary'}, 10_000);
}

export async function loadLocalUnmatchedInNativeApp(options: {limit?: number; offset?: number} = {}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'library-unmatched', limit: Math.max(1, Math.min(100, options.limit || 30)),
    offset: Math.max(0, options.offset || 0),
  }, 20_000);
}

export async function loadLocalSongRankingSettingInNativeApp(trackId: string): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER || !trackId) return null;
  return nativePlayerRequest('/local-stats', {action: 'song-ranking-setting', trackId}, 10_000);
}

const bonusDateEpoch=(value:string|undefined,end=false)=>{
  if(!value)return '';
  if(/^\d{4}-\d{2}-\d{2}$/.test(value))return String(Math.floor(Date.parse(`${value}T${end?'23:59:59':'00:00:00'}+07:00`)/1000));
  const numeric=Number(value);return Number.isFinite(numeric)?String(Math.floor(numeric)):'';
};

export async function loadLocalBonusEventsInNativeApp(options: {from?: string; to?: string; limit?: number} = {}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'bonus-list', from: bonusDateEpoch(options.from), to: bonusDateEpoch(options.to,true),
    limit: Math.max(1, Math.min(500, options.limit || 100)),
  }, 10_000);
}

export async function loadLocalBonusTrackInNativeApp(trackId: string, options: {from?: string; to?: string} = {}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER || !trackId) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'bonus-song', trackId, from: bonusDateEpoch(options.from), to: bonusDateEpoch(options.to,true),
  }, 10_000);
}

export async function loadLocalBonusSettingsInNativeApp(): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {action: 'bonus-settings'}, 10_000);
}

export async function saveBonusSettingInNativeApp(input: {rule: string; enabled: boolean; commandId: string}): Promise<any> {
  if (!NATIVE_APP || PREVIEW_PLAYER) throw new Error('Chỉ lưu cài đặt thưởng được trong app native.');
  return nativePlayerRequest('/local-stats', {
    action: 'bonus-setting-save', rule: input.rule, enabled: input.enabled ? 1 : 0, commandId: input.commandId,
  }, 10_000);
}

export async function revokeBonusInNativeApp(input: {eventId: string; commandId: string}): Promise<any> {
  if (!NATIVE_APP || PREVIEW_PLAYER) throw new Error('Chỉ thu hồi thưởng được trong app native.');
  return nativePlayerRequest('/local-stats', {
    action: 'bonus-revoke', eventId: input.eventId, commandId: input.commandId,
  }, 10_000);
}

export async function syncBonusCommandsInNativeApp(api: string, token: string): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action:'bonus-command-sync', api, token,
  }, 30_000);
}

export type NativePlaylistPreferenceField = 'rankExcluded'|'hidden'|'favorite';
export type NativePlaylistPreferenceInput = {
  commandId:string;
  playlist:{id?:string;name:string};
  field:NativePlaylistPreferenceField;
  value:boolean;
  updatedAt:number;
  deviceId:string;
};

export async function loadPlaylistPreferencesInNativeApp(): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {action:'playlist-preferences'}, 10_000);
}

export async function savePlaylistPreferenceInNativeApp(input: NativePlaylistPreferenceInput): Promise<any> {
  if (!NATIVE_APP || PREVIEW_PLAYER) throw new Error('Chỉ lưu tuỳ chọn playlist được trong app native.');
  return nativePlayerRequest('/local-stats', {
    action:'playlist-preference-save', commandId:input.commandId,
    playlistId:input.playlist.id || '', playlistName:input.playlist.name,
    field:input.field, value:input.value ? 1:0,
    updatedAt:Math.trunc(input.updatedAt), deviceId:input.deviceId,
  }, 10_000);
}

export async function syncPlaylistPreferenceCommandsInNativeApp(api:string,token:string):Promise<any|null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action:'playlist-preference-command-sync',api,token,
  },30_000);
}

export async function loadLocalRatingsInNativeApp(options: {asOf: string; lastfmFrom: string}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'ratings', asOf: options.asOf, lastfmFrom: options.lastfmFrom,
  }, 30_000);
}

export async function loadLocalStarUpInputsInNativeApp(options: {asOf: string; lastfmFrom: string}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'star-up-inputs', asOf: options.asOf, lastfmFrom: options.lastfmFrom,
  }, 30_000);
}

export async function loadLocalSettingInNativeApp(key: string): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER || !key) return null;
  const result = await nativePlayerRequest('/local-stats', {action: 'setting', key}, 10_000);
  return result?.value ?? null;
}

export type LocalRawSettingRow = {key: string; value: string};
let projectionCache:{revision:string;rows:LocalRawSettingRow[]}|undefined;
let projectionRead:Promise<LocalRawSettingRow[]|null>|undefined;
export function loadLocalPlaylistProjectionSettingsInNativeApp(): Promise<LocalRawSettingRow[] | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return Promise.resolve(null);
  if (projectionRead) return projectionRead;
  projectionRead=(async()=>{
    const result=await nativePlayerRequest('/local-stats', {action: 'playlist-projection-settings', knownRevision:projectionCache?.revision ?? ''}, 10_000);
    if(result?.unchanged && projectionCache && result.revision===projectionCache.revision)return projectionCache.rows;
    if(!Array.isArray(result?.rows))return null;
    const rows=result.rows.filter((row:any):row is LocalRawSettingRow=>
      !!row && typeof row.key === 'string' && typeof row.value === 'string');
    projectionCache=typeof result.revision==='string'?{revision:result.revision,rows}:undefined;
    return rows;
  })().finally(()=>{projectionRead=undefined;});
  return projectionRead;
}

// The Mac bridge accumulates one complete loopback HTTP header with a strict
// 64 KiB cap. A 15 KiB binary chunk stays below that cap even if every base64
// byte requiring URL escaping expands to three bytes, while still avoiding the
// previous hundreds of 4 KiB requests for a full roster.
// Capacitor on iOS can use the native store's full 36 KiB chunk size.
const PLAYLIST_ROSTER_CHUNK_BYTES = MAC_APP ? 15 * 1024 : 36 * 1024;
function bytesToBase64(bytes: Uint8Array) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8_192) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + 8_192)));
  }
  return btoa(binary);
}
function base64ToBytes(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function sha256Hex(bytes: Uint8Array) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map(value=>value.toString(16).padStart(2,'0')).join('');
}

export async function readPlaylistRosterFileInNativeApp(): Promise<string | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  const chunks: Uint8Array[] = [];
  let offset = 0;
  let expected = -1;
  let signature = '';
  let expectedChecksum = '';
  for (let part = 0; part < 256; part++) {
    const result = await nativePlayerRequest('/local-stats', {action: 'playlist-roster-read', offset}, 15_000);
    if (!result?.found) return null;
    if (!Number.isSafeInteger(result.totalBytes) || result.totalBytes <= 0 || result.totalBytes > 8 * 1024 * 1024
      || typeof result.dataBase64 !== 'string' || !/^[0-9a-f]{64}$/i.test(result.checksum)
      || typeof result.generation !== 'string' || !result.generation
      || !Number.isSafeInteger(result.playlistCount) || result.playlistCount < 0
      || !Number.isSafeInteger(result.itemCount) || result.itemCount < 0
      || !Number.isSafeInteger(result.savedAt) || result.savedAt <= 0) throw new Error('Dữ liệu playlist local không hợp lệ.');
    const currentSignature = [result.totalBytes,result.checksum,result.generation,result.playlistCount,result.itemCount,result.savedAt].join(':');
    if (expected < 0) {
      expected = result.totalBytes;
      expectedChecksum = result.checksum.toLowerCase();
      signature = currentSignature;
    }
    if (expected !== result.totalBytes || signature !== currentSignature || result.offset !== offset) {
      throw new Error('Dữ liệu playlist local thay đổi khi đang đọc.');
    }
    const chunk = base64ToBytes(result.dataBase64);
    chunks.push(chunk);
    offset += chunk.length;
    if (result.done) break;
  }
  if (offset !== expected) throw new Error('Dữ liệu playlist local chưa đầy đủ.');
  const joined = new Uint8Array(expected);
  let cursor = 0;
  for (const chunk of chunks) { joined.set(chunk, cursor); cursor += chunk.length; }
  if (await sha256Hex(joined) !== expectedChecksum) throw new Error('Checksum playlist local không khớp.');
  return new TextDecoder('utf-8',{fatal:true}).decode(joined);
}

export async function readPlaylistRosterStatusInNativeApp(): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  const result = await nativePlayerRequest('/local-stats', {action: 'playlist-roster-status'}, 5_000);
  if (!result?.found) return null;
  return Number.isSafeInteger(result.totalBytes) && result.totalBytes > 0 && result.totalBytes <= 8 * 1024 * 1024
    && /^[0-9a-f]{64}$/i.test(String(result.checksum || ''))
    && typeof result.generation === 'string' && !!result.generation
    && Number.isSafeInteger(result.playlistCount) && result.playlistCount >= 0
    && Number.isSafeInteger(result.itemCount) && result.itemCount >= 0
    && Number.isSafeInteger(result.savedAt) && result.savedAt > 0
    ? result : null;
}

export async function writePlaylistRosterFileInNativeApp(text: string): Promise<boolean> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return false;
  const bytes = new TextEncoder().encode(text);
  if (!bytes.length || bytes.length > 8 * 1024 * 1024) return false;
  const started = await nativePlayerRequest('/local-stats', {action: 'playlist-roster-write-begin', bytes: bytes.length}, 10_000);
  const uploadId = typeof started?.uploadId === 'string' ? started.uploadId : '';
  if (!uploadId) return false;
  try {
    let index = 0;
    for (let offset = 0; offset < bytes.length; offset += PLAYLIST_ROSTER_CHUNK_BYTES) {
      await nativePlayerRequest('/local-stats', {
        action: 'playlist-roster-write-chunk', uploadId, index,
        dataBase64: bytesToBase64(bytes.subarray(offset, Math.min(bytes.length, offset + PLAYLIST_ROSTER_CHUNK_BYTES))),
      }, 15_000);
      index++;
    }
    const result = await nativePlayerRequest('/local-stats', {action: 'playlist-roster-write-commit', uploadId}, 30_000);
    return result?.ok === true && result?.bytes === bytes.length;
  } catch (error) {
    await nativePlayerRequest('/local-stats', {action: 'playlist-roster-write-abort', uploadId}, 5_000).catch(()=>{});
    throw error;
  }
}

export async function readPlaylistRosterDiagnosticInNativeApp(): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  const result = await nativePlayerRequest('/local-stats', {action: 'playlist-roster-diagnostic-read'}, 5_000);
  return result?.found && result.value && typeof result.value === 'object' ? result.value : null;
}

export async function writePlaylistRosterDiagnosticInNativeApp(value: Record<string, unknown>): Promise<boolean> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return false;
  const dataBase64 = bytesToBase64(new TextEncoder().encode(JSON.stringify(value)));
  const result = await nativePlayerRequest('/local-stats', {action: 'playlist-roster-diagnostic-write', dataBase64}, 5_000);
  return result?.ok === true;
}

export async function loadLocalBoardInNativeApp(options: {kind?: string; limit?: number} = {}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'board', ...(options.kind ? {kind: options.kind} : {}),
    limit: Math.max(1, Math.min(200, options.limit || 20)),
  }, 20_000);
}

export async function loadLocalArtistPointsInNativeApp(options: {asOf: string; lastfmFrom: string}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'artist-points', asOf: options.asOf, lastfmFrom: options.lastfmFrom,
  }, 45_000);
}

export async function loadLocalArtistsAllTimeInNativeApp(options: {asOf: string; lastfmFrom: string; sort?: string; limit?: number}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'artists-alltime-detail', asOf: options.asOf, lastfmFrom: options.lastfmFrom,
    sort: options.sort || 'hours', limit: Math.max(1, Math.min(5_000, options.limit || 100)),
  }, 60_000);
}

export async function loadLocalArtistsWeekInNativeApp(options: {asOf: string; lastfmFrom: string; limit?: number}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'artists-week', asOf: options.asOf, lastfmFrom: options.lastfmFrom,
    limit: Math.max(1, Math.min(50, options.limit || 10)),
  }, 30_000);
}

export async function loadLocalNewAdditionsInNativeApp(options: {scope: string; asOf: string; limit?: number}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER || !/^\d{4}(-\d{2})?$/.test(options.scope)) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'new-additions', scope: options.scope, asOf: options.asOf,
    limit: Math.max(1, Math.min(5_000, options.limit || 25)),
  }, 30_000);
}

export async function searchLocalLibraryInNativeApp(options: {q: string; lastfmFrom: string; limit?: number}): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER || options.q.trim().length < 2) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'library-search', q: options.q.trim(), lastfmFrom: options.lastfmFrom,
    limit: Math.max(1, Math.min(50, options.limit || 15)),
  }, 20_000);
}

export async function loadLocalTitleRulesInNativeApp(): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {action: 'title-rules'}, 10_000);
}

export async function loadLocalAllTimeInNativeApp(options: {asOf: string; lastfmFrom: string; mode?: 'at'|'ft0424'; limit?: number}): Promise<{rows: any[]} | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'alltime', asOf: options.asOf, lastfmFrom: options.lastfmFrom,
    mode: options.mode || 'at', limit: options.limit || 5000,
  }, 30_000);
}

export async function loadLocalArtistAllTimeInNativeApp(options: {asOf: string; lastfmFrom: string; limit?: number}): Promise<{rows: any[]} | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'artists-alltime', asOf: options.asOf, lastfmFrom: options.lastfmFrom, limit: options.limit || 5000,
  }, 30_000);
}

export async function loadLocalAlbumAllTimeInNativeApp(options: {asOf: string; lastfmFrom: string; limit?: number}): Promise<{rows: any[]} | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {
    action: 'albums-alltime', asOf: options.asOf, lastfmFrom: options.lastfmFrom, limit: options.limit || 5000,
  }, 30_000);
}

export async function loadLocalReleaseYearsInNativeApp(): Promise<{rows: any[]} | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats', {action: 'release-years'}, 10_000);
}

export function nativePlayerArtworkUrl(persistentId: string): string {
  if (PREVIEW_PLAYER) return ({
    "32179B07F18FDDA3": "https://lastfm-img.freetls.fastly.net/i/u/300x300/9be9eee88ca6c86cdad2c2cfa79898a5.jpg",
    "077656E6388A953B": "/preview-artwork/stand-ablaze.jpg",
    "B1F7E02DABD4FA9E": "https://lastfm-img.freetls.fastly.net/i/u/300x300/83f551dae7f9d07225237d4fb70f98e1.png",
  } as Record<string, string>)[persistentId] || "";
  return persistentId ? `${NATIVE_PLAYER_ORIGIN}/artwork?pid=${encodeURIComponent(persistentId)}` : "";
}

// Data URLs retain their base64 payload and can keep the decoded WebKit image
// alive after a queue row leaves the DOM. An unbounded cache eventually grew
// WebContent beyond 750 MB on device and triggered jetsam/reloads. Keep only a
// small working set; Map insertion order gives us a compact LRU.
const NATIVE_ARTWORK_CACHE_LIMIT = 32;
const nativeArtworkCache = new Map<string, Promise<string>>();
registerMemoryProbe('native-artwork',()=>({entries:nativeArtworkCache.size,waveformRequests:waveformRequests.size}));
function rememberNativeArtwork(cacheKey:string,request:Promise<string>) {
  nativeArtworkCache.delete(cacheKey);
  nativeArtworkCache.set(cacheKey,request);
  while(nativeArtworkCache.size>NATIVE_ARTWORK_CACHE_LIMIT){
    const oldest=nativeArtworkCache.keys().next().value;
    if(typeof oldest!=='string')break;
    nativeArtworkCache.delete(oldest);
  }
}
export function loadNativePlayerArtwork(persistentId: string, retry = false, size = 360): Promise<string> {
  if (PREVIEW_PLAYER || !NATIVE_APP) return Promise.resolve(nativePlayerArtworkUrl(persistentId));
  if (MAC_APP) {
    const source=nativePlayerArtworkUrl(persistentId);
    return Promise.resolve(source&&retry?`${source}&retry=${Date.now()}`:source);
  }
  if (!persistentId) return Promise.resolve("");
  const safeSize = Math.max(64, Math.min(720, Math.round(size)));
  const cacheKey = `${persistentId}:${safeSize}`;
  const cached = nativeArtworkCache.get(cacheKey);
  if (cached && !retry) {
    rememberNativeArtwork(cacheKey,cached);
    return cached;
  }
  const request = nativePluginRequest("/artwork", { pid: persistentId, size: String(safeSize) }, 10000).then(response => {
    if (response.status < 200 || response.status >= 300 || !response.bodyBase64) return "";
    return `data:${response.contentType || "image/jpeg"};base64,${response.bodyBase64}`;
  }).catch(() => "");
  rememberNativeArtwork(cacheKey,request);
  void request.then(source => { if (!source && nativeArtworkCache.get(cacheKey) === request) nativeArtworkCache.delete(cacheKey); });
  return request;
}

export type SleepModeState = {enabled:boolean;mode?:'sleep'|'read'|'work';sessionId?:string;queueCount?:number;activatedAt?:number;creditMilli?:number;sessionPosition?:number};
let previewSleepMode:SleepModeState={enabled:false};
export async function sleepModeInNativeApp(enabled?:boolean,previewCount=0,mode:'sleep'|'read'|'work'='sleep'):Promise<SleepModeState> {
  if(PREVIEW_PLAYER){
    if(enabled===false)previewSleepMode={enabled:false};
    if(enabled===true&&(!previewSleepMode.enabled||previewSleepMode.mode!==mode)){
      if(previewCount<1)throw new Error('Queue đang trống.');
      previewSleepMode={enabled:true,mode,queueCount:previewCount,sessionPosition:1,creditMilli:sleepCreditMilli(previewCount,mode,1)};
    }
    if(enabled!==undefined)window.dispatchEvent(new Event('stats:sleep-mode-changed'));
    return previewSleepMode;
  }
  const value=await nativePlayerRequest('/sleep-mode',enabled===undefined?{}:{enabled:enabled?1:0,mode},15000);
  if(value?.error)throw new Error(value.error);
  if(typeof value?.enabled!=='boolean')throw new Error('Bản Stats đang mở chưa hỗ trợ chế độ ngủ.');
  if(enabled!==undefined)window.dispatchEvent(new Event('stats:sleep-mode-changed'));
  return value;
}

export type RepeatModeState = {mode:'all'|'one'|'stop-after-current';enabled:boolean;held:boolean;supportsStop:boolean};
let previewRepeatState:RepeatModeState={mode:'all',enabled:false,held:false,supportsStop:true};
export async function repeatModeInNativeApp(mode?:RepeatModeState['mode'],enabled?:boolean):Promise<RepeatModeState>{
  if(PREVIEW_PLAYER){
    if(mode)previewRepeatState={mode,enabled:!!enabled,held:mode==='stop-after-current'&&!!enabled,supportsStop:true};
    return {...previewRepeatState};
  }
  return nativePlayerRequest('/repeat-mode',mode?{mode,enabled:enabled?1:0}:{},30000);
}

export async function controlNativePlayer(action: "playpause" | "next" | "previous" | "play" | "pause" | "repeat" | "shuffle"): Promise<void> {
  if (PREVIEW_PLAYER) return previewPlayerCommand({ type: "control", action });
  await nativePlayerRequest("/control", { action });
}

export async function seekNativePlayer(position: number): Promise<void> {
  if (PREVIEW_PLAYER) return previewPlayerCommand({ type: "seek", position: Math.max(0, position) });
  await nativePlayerRequest("/seek", { position: Math.max(0, position) });
}

export async function playNativeQueueItem(index: number): Promise<void> {
  if (PREVIEW_PLAYER) return previewPlayerCommand({ type: "queue-play", index });
  await nativePlayerRequest("/queue-play", { index });
}

export async function publishWidgetTopPlaylistsInNativeApp(playlists: NativeWidgetPlaylist[]): Promise<boolean> {
  if (!IOS_APP || BROWSER_PREVIEW) return false;
  const payload = JSON.stringify(playlists.slice(0, 4));
  const params = new URLSearchParams({ payload });
  const url = `${NATIVE_PLAYER_ORIGIN}/widget-playlists?${params.toString()}`;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      const response = await fetch(url, { method: "POST" });
      if (response.ok) return true;
    } catch {
      // The native loopback server can become ready just after the webview.
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(250 * 2 ** attempt, 1200)));
  }
  return false;
}

export async function consumeWidgetPlaylistSelectionInNativeApp(): Promise<string> {
  if (!IOS_APP || BROWSER_PREVIEW) return "";
  const response = await fetch(`${NATIVE_PLAYER_ORIGIN}/widget-playlist-selection`);
  const data = await response.json().catch(() => null);
  return response.ok ? String(data?.playlist || "") : "";
}

export async function moveNativeQueueItem(from: number, to: number): Promise<void> {
  if (PREVIEW_PLAYER) return previewPlayerCommand({ type: "queue-move", from, to });
  await nativePlayerRequest("/queue-move", { from, to });
}

export async function removeNativeQueueItem(index: number): Promise<void> {
  if (PREVIEW_PLAYER) return previewPlayerCommand({ type: "queue-remove", index });
  await nativePlayerRequest("/queue-remove", { index });
}

export async function removeNativeQueueItems(indexes: number[]): Promise<void> {
  const ordered=Array.from(new Set(indexes.filter(index=>Number.isInteger(index)&&index>=0))).sort((a,b)=>b-a);
  if(!ordered.length)return;
  if(PREVIEW_PLAYER){
    for(const index of ordered)previewPlayerCommand({type:"queue-remove",index});
    return;
  }
  if(IOS_APP&&!MAC_APP){
    for(const index of ordered)await nativePlayerRequest("/queue-remove",{index});
    return;
  }
  await nativePlayerRequest("/queue-remove-many",{indexes:ordered.join(",")});
}

export async function clearNativeQueueUpcomingItems(): Promise<void> {
  if (PREVIEW_PLAYER) return previewPlayerCommand({ type: "queue-clear-upcoming" });
  await nativePlayerRequest("/queue-clear-upcoming");
}

export async function playTrackInNativeApp(persistentId: string, action: NativeTrackAction, track: NativeTrackLookup = {}, bonus?: BonusIntentPayload): Promise<boolean> {
  if (PREVIEW_PLAYER) {
    if (!persistentId && !track.storeId) return false;
    previewPlayerCommand({ type: 'track-action', action, persistentId: persistentId || track.persistentId || '', title: track.title || '', artist: track.artist || '' });
    notifyNativePlaybackChanged(action, {...track, persistentId: persistentId || track.persistentId}, previewPlaybackTimestamp(action));
    return true;
  }
  if (!NATIVE_APP || (!persistentId && !track.storeId && !(track.artist && track.title))) return false;
  const params = new URLSearchParams({ pid: persistentId, action });
  if (track.artist) params.set("artist", track.artist);
  if (track.title) params.set("title", track.title);
  if (track.album) params.set("album", track.album);
  if (track.storeId) params.set("sid", track.storeId);
  if (track.catalogUrl) params.set("url", track.catalogUrl);
  if (track.sourcePlaylistId) params.set("sourcePlaylist", track.sourcePlaylistId);
  if (bonus) params.set('bonusIntent', JSON.stringify(bonus));
  const response=await nativePlayerRequest("/track-action", Object.fromEntries(params), MAC_APP ? 45000 : 15000);
  const resolvedPersistentId=typeof response?.persistentID==='string'&&response.persistentID
    ? response.persistentID
    : persistentId || track.persistentId;
  notifyNativePlaybackChanged(action, {...track, persistentId: resolvedPersistentId}, typeof response?.lastPlayed === 'string' ? response.lastPlayed : undefined);
  if(action==='play')notifyNativeQueuePlanned();
  return true;
}

export async function setPlaylistFavoriteInNativeApp(playlistId: string, enabled: boolean): Promise<boolean> {
  if (!IOS_APP || !playlistId) return false;
  if (BROWSER_PREVIEW) throw new Error("Preview web chưa đổi được playlist yêu thích; hãy thử trên iPhone.");
  const params = new URLSearchParams({ playlist: playlistId, enabled: enabled ? "1" : "0" });
  const response = await fetch(`${NATIVE_PLAYER_ORIGIN}/favorite?${params.toString()}`);
  const data = await response.json().catch(() => null);
  favoriteIdsRead.invalidate();
  if (!response.ok) throw new Error(data?.error || (enabled ? "Chưa thêm được playlist yêu thích." : "Chưa bỏ được playlist yêu thích."));
  return true;
}

const favoriteIdsRead=coalescedRead(readPlaylistFavoriteIdsInNativeApp,30_000);
export function loadPlaylistFavoriteIdsInNativeApp():Promise<Set<string>|null>{return favoriteIdsRead.load();}
async function readPlaylistFavoriteIdsInNativeApp(): Promise<Set<string> | null> {
  if (!IOS_APP || BROWSER_PREVIEW) return null;
  const data = await nativePlayerRequest('/all-playlists');
  if (!Array.isArray(data)) return null;
  const keys = new Set<string>();
  data.filter((playlist: any) => playlist?.favorite || playlist?.favourite).forEach((playlist: any) => {
    const id = String(playlist?.id || "");
    const name = String(playlist?.name || "").normalize("NFC").trim().toLocaleLowerCase("vi");
    if (id) keys.add(id);
    if (name) keys.add(`name:${name}`);
  });
  return keys;
}

const iosRosterRead=coalescedRead(()=>nativePlayerRequest('/playlist-snapshot',{},60000),60_000);
let iosRosterErrorCooldownUntil = 0;
let pendingIosFreshRoster:Promise<any>|undefined;
let pendingRosterSnapshot:Promise<any>|undefined;
export async function loadNativePlaylistSnapshotInNativeApp(forceFresh=false,playlistId?:string,completeRefresh=false): Promise<any | null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  if(IOS_APP&&playlistId)return nativePlayerRequest('/playlist-snapshot',{playlist:playlistId,fresh:'1',...(completeRefresh?{complete:'1'}:{})},completeRefresh?150000:60000);
  if(IOS_APP){
    if(!forceFresh && !completeRefresh) {
      if (Date.now() < iosRosterErrorCooldownUntil) return null;
      if (pendingIosFreshRoster) return pendingIosFreshRoster;
      try {
        const res = await iosRosterRead.load();
        iosRosterErrorCooldownUntil = 0;
        return res;
      } catch (err) {
        iosRosterErrorCooldownUntil = Date.now() + 60_000;
        throw err;
      }
    }
    if (!completeRefresh && Date.now() < iosRosterErrorCooldownUntil) return null;
    iosRosterRead.invalidate();
    if(pendingIosFreshRoster) return pendingIosFreshRoster;
    const req = nativePlayerRequest('/playlist-snapshot',{...(forceFresh?{fresh:'1'}:{}),...(completeRefresh?{complete:'1'}:{})},completeRefresh?150000:60000);
    pendingIosFreshRoster = req;
    try {
      const res = await req;
      iosRosterErrorCooldownUntil = 0;
      return res;
    } catch (err) {
      iosRosterErrorCooldownUntil = Date.now() + 60_000;
      throw err;
    } finally {
      if (pendingIosFreshRoster === req) pendingIosFreshRoster = undefined;
    }
  }
  // ITLibrary can take a while to warm on large Mac libraries. Do not fall
  // back to a persisted iPhone playlist snapshot just because the first native
  // read is slower than the generic iOS request timeout.
  if(!forceFresh && pendingRosterSnapshot)return pendingRosterSnapshot;
  const request=nativePlayerRequest('/playlist-snapshot', MAC_APP&&forceFresh?{fresh:'1'}:{}, MAC_APP ? 60000 : 25000);
  pendingRosterSnapshot=request;
  try{return await request;}finally{if(pendingRosterSnapshot===request)pendingRosterSnapshot=undefined;}
}

export async function loadNativePlaylistLastPlayedInNativeApp(playlistId: string): Promise<Record<string, string>> {
  const rows = await loadNativePlaylistTracksInNativeApp(playlistId);
  return rows.reduce<Record<string, string>>((result, row) => {
    const persistentId = String(row?.persistentID || "").replace(/^0x/i, "").toUpperCase();
    if (persistentId && row?.lastPlayed) result[persistentId] = row.lastPlayed;
    return result;
  }, {});
}

export async function loadNativePlaylistTracksInNativeApp(playlistId: string): Promise<NativePlaylistTrackSummary[]> {
  if (!NATIVE_APP || PREVIEW_PLAYER || !playlistId) return [];
  const rows = await nativePlayerRequest("/tracks", { playlist: playlistId }) as NativePlaylistTrackSummary[];
  return Array.isArray(rows) ? rows : [];
}

export async function openPlaylistInMusicNativeApp(playlistId: string): Promise<boolean> {
  if (!NATIVE_APP || !playlistId) return false;
  if (PREVIEW_PLAYER) throw new Error("Preview web chưa mở được Apple Music; hãy thử trong app native.");
  const params = new URLSearchParams({ playlist: playlistId });
  const response = await fetch(`${NATIVE_PLAYER_ORIGIN}/open-playlist?${params.toString()}`);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "Chưa mở được playlist trong Apple Music.");
  return true;
}

export type NativePlaylistAction = "play" | "shuffle" | "next" | "after" | "last";
import { readShufflePreferences } from "./smart-shuffle";
export type NativeQueueStart = { oldestFirst?: boolean; minutes?: number; persistentId?: string; artist?: string; title?: string };
export type NativeQueueItem = { persistentId?: string; storeId?: string; catalogUrl?: string; artist?: string; title?: string; album?: string; year?: string; duration?: number };
export const retryBonusIntent=(value?:BonusIntentPayload):BonusIntentPayload|undefined=>value?{...value,intentId:`bonus-intent:${globalThis.crypto?.randomUUID?.() || `${Date.now()}:${Math.random().toString(36).slice(2)}`}`} : undefined;

export async function playPlaylistInNativeApp(playlistId: string, action: NativePlaylistAction, start: NativeQueueStart = {}, excludedPersistentIds: string[] = [], bonus?: BonusIntentPayload, fullList=false, randomStart=action==='shuffle'&&!start.persistentId&&!start.title, sessionMode:''|'sleep'|'work'='', sleepCount=3): Promise<boolean> {
  if (PREVIEW_PLAYER) {
    if (!playlistId) return false;
    if(sessionMode==='sleep'||sessionMode==='work'){
      await sleepModeInNativeApp(false);
      await sleepModeInNativeApp(true,sessionMode==='work'?8:sleepCount,sessionMode);
    }
    previewPlayerCommand({ type: "sample-play", action, randomStart, sessionMode, ...start, queueTitle: "Danh sách mẫu" });
    notifyNativePlaybackChanged(action === "shuffle" ? "play" : action, start, previewPlaybackTimestamp(action === "shuffle" ? "play" : action));
    return true;
  }
  if (!NATIVE_APP || !playlistId) return false;
  const params = new URLSearchParams({ playlist: playlistId, action });
  if(start.minutes!==undefined)params.set("minutes",String(start.minutes));
  if(start.oldestFirst)params.set("oldestFirst","1");
  if(action==="shuffle"&&!start.oldestFirst)params.set("groupByGrouping",readShufflePreferences().groupByGrouping?"1":"0");
  if (sessionMode) params.set("sessionMode",sessionMode);
  if (sessionMode==='sleep') params.set('sleepCount',sleepCount===5?'5':'3');
  if (fullList) params.set("fullList","1");
  if (randomStart && action === "shuffle") params.set("randomStart","1");
  if (start.persistentId) params.set("track", start.persistentId);
  if (start.artist) params.set("artist", start.artist);
  if (start.title) params.set("title", start.title);
  if (excludedPersistentIds.length) params.set("exclude", excludedPersistentIds.join(","));
  if (bonus) params.set('bonusIntent', JSON.stringify(bonus));
  const response=await nativePlayerRequest("/play", Object.fromEntries(params), 15000);
  if(sessionMode)window.dispatchEvent(new Event('stats:sleep-mode-changed'));
  notifyNativePlaybackChanged(action === "shuffle" ? "play" : action, {...(start.oldestFirst?{}:start),persistentId:typeof response?.persistentID==='string'?response.persistentID:start.persistentId}, typeof response?.lastPlayed === 'string' ? response.lastPlayed : undefined);
  if(action==='play'||action==='shuffle')notifyNativeQueuePlanned();
  return true;
}

export async function playAlbumInNativeApp(artist: string, album: string, action: NativePlaylistAction, start: NativeQueueStart = {}, excludedPersistentIds: string[] = [], bonus?: BonusIntentPayload, fullList=false, randomStart=action==='shuffle'&&!start.persistentId&&!start.title): Promise<boolean> {
  if (PREVIEW_PLAYER) {
    if (!artist || !album) return false;
    previewPlayerCommand({ type: "sample-play", action, randomStart, ...start, artist: start.artist || artist, album, queueTitle: album });
    notifyNativePlaybackChanged(action === "shuffle" ? "play" : action, start, previewPlaybackTimestamp(action === "shuffle" ? "play" : action));
    return true;
  }
  if (!NATIVE_APP || !artist || !album) return false;
  const params = new URLSearchParams({ artist, album, action });
  if(start.minutes!==undefined)params.set("minutes",String(start.minutes));
  if(start.oldestFirst)params.set("oldestFirst","1");
  if(action==="shuffle"&&!start.oldestFirst)params.set("groupByGrouping",readShufflePreferences().groupByGrouping?"1":"0");
  if (fullList) params.set("fullList","1");
  if (randomStart && action === "shuffle") params.set("randomStart","1");
  if (start.persistentId) params.set("track", start.persistentId);
  if (start.title) params.set("title", start.title);
  if (excludedPersistentIds.length) params.set("exclude", excludedPersistentIds.join(","));
  if (bonus) params.set('bonusIntent', JSON.stringify(bonus));
  const response=await nativePlayerRequest("/album-action", Object.fromEntries(params), 15000);
  notifyNativePlaybackChanged(action === "shuffle" ? "play" : action, {...(start.oldestFirst?{}:start),persistentId:typeof response?.persistentID==='string'?response.persistentID:start.persistentId}, typeof response?.lastPlayed === 'string' ? response.lastPlayed : undefined);
  if(action==='play'||action==='shuffle')notifyNativeQueuePlanned();
  return true;
}

let pendingModeTags:Promise<Record<string,string>>|undefined;
export function loadMacModeTags():Promise<Record<string,string>|undefined>{
  if(!MAC_APP)return Promise.resolve(undefined);
  return pendingModeTags??=nativePlayerRequest('/playlist-mode-tags',{},12000)
    .then(result=>result.tags).finally(()=>{pendingModeTags=undefined;});
}

// Read is already ordered by playlist. Global shuffle would mix the separate blocks.
export async function playReadSession(ids:string[]){
  if(!ids.length||ids.length>200)return false;
  if(PREVIEW_PLAYER){
    previewPlayerCommand({type:'sample-play',action:'play',sessionMode:'read',queueTitle:'Read',persistentId:ids[0]});
    await sleepModeInNativeApp(false);
    await sleepModeInNativeApp(true,ids.length,'read');
  }else{
    await nativePlayerRequest('/queue-action',{ids:ids.join(','),action:'play',sessionMode:'read'},30000);
    window.dispatchEvent(new Event('stats:sleep-mode-changed'));
  }
  notifyNativePlaybackChanged('play',{persistentId:ids[0]});
  notifyNativeQueuePlanned();
  return true;
}

export async function playSectionFromHereInNativeApp(items: NativeQueueItem[], index: number, action: "play" | "shuffle" = "play", bonus?: BonusIntentPayload, fullList=false, minutes?:number, oldestFirst=false, displayOrderIds?: string[], queueTitle?: string, playlistId?: string, excludedPersistentIds?: string[]): Promise<boolean> {
  const selectedItem=items[index];
  if(!selectedItem || !(selectedItem.persistentId?.trim() || selectedItem.storeId?.trim() || (selectedItem.artist?.trim() && selectedItem.title?.trim())))return false;
  if (PREVIEW_PLAYER) {
    if (!items.length) return false;
    const selected = items[Math.max(0,index)] || {};
    previewPlayerCommand({ type: "sample-play", action, ...selected, queueTitle: "Danh sách mẫu" });
    notifyNativePlaybackChanged('play', selected, previewPlaybackTimestamp('play'));
    return true;
  }
  if (!NATIVE_APP) return false;
  const queuedItems=sectionQueueOrder(items,index,action==='shuffle'||fullList).filter(item=>item.persistentId?.trim() || item.storeId?.trim() || (item.artist?.trim() && item.title?.trim()));
  const ids=queuedItems.map(item=>item.persistentId?.trim() || '').filter(Boolean);
  if(!queuedItems.length)return false;
  if((minutes!==undefined||oldestFirst)&&queuedItems.some(item=>!item.persistentId?.trim()))throw new Error('Tùy chọn này cần các bài trong thư viện thiết bị; hàng chờ chưa được thay đổi.');
  if(minutes===undefined&&!oldestFirst&&queuedItems.some(item=>item.storeId?.trim() || !item.persistentId?.trim())){
    const [selected,...tail]=queuedItems;
    const play=(item:NativeQueueItem,queueAction:NativeTrackAction)=>playTrackInNativeApp(item.persistentId || '',queueAction,item);
    try {
      if(!await playTrackInNativeApp(selected.persistentId || '','play',selected,bonus))return false;
    } catch (error) {
      // A stale exported persistent id can fail even though the selected song
      // is still present in the on-device album. Resolve that first song via
      // the native album collection, then replace its generated tail with the
      // exact mixed library/catalog queue requested by this screen.
      if(!selected.persistentId?.trim() || !selected.artist?.trim() || !selected.album?.trim() || !selected.title?.trim())throw error;
      await playAlbumInNativeApp(selected.artist,selected.album,'play',selected,[],retryBonusIntent(bonus));
      await clearNativeQueueUpcomingItems();
    }
    // Opening an Apple Music catalog row on macOS already gives Music.app the
    // correct catalog queue beginning at that row. Appending a local-library
    // item through the AppleScript bridge would replace that queue with our
    // temporary local playlist and immediately jump playback to the first
    // local item. Keep Music's catalog queue intact and mirror the complete
    // requested order in the app instead.
    if(MAC_APP&&selected.storeId?.trim()&&!selected.persistentId?.trim()){
      if(((await loadNativePlayerState(false))?.shuffleMode==='songs') !== (action==='shuffle'))await controlNativePlayer('shuffle');
      notifyNativeQueuePlanned(queuedItems);
      return true;
    }
    const queuedTail:NativeQueueItem[]=[];
    for(const item of tail){
      try {
        if(await play(item,'last'))queuedTail.push(item);
      } catch {
        // A single unmatched catalog row must not turn an otherwise valid
        // Play From Here operation into a failure after Apple Music has
        // already accepted the selected song and the preceding queue rows.
      }
    }
    // Music.app on macOS only exposes local-library rows through ITLibrary,
    // so catalog-only rows can be rejected even though they remain part of
    // the user's Play From Here list. Keep the complete requested queue in
    // the app UI; iOS continues to show only rows accepted by MusicKit.
    if(((await loadNativePlayerState(false))?.shuffleMode==='songs') !== (action==='shuffle'))await controlNativePlayer('shuffle');
    notifyNativeQueuePlanned(MAC_APP ? queuedItems : [selected,...queuedTail]);
    return true;
  }
  const params=new URLSearchParams({ids:ids.join(','),action});
  if(minutes!==undefined)params.set('minutes',String(minutes));
  if(oldestFirst)params.set('oldestFirst','1');
  if(displayOrderIds?.length)params.set('displayOrder',displayOrderIds.slice(0,200).join(','));
  if(queueTitle)params.set('title',queueTitle);
  if(playlistId)params.set('playlist',playlistId);
  if(excludedPersistentIds?.length)params.set('exclude',excludedPersistentIds.join(','));
  if(MAC_APP)params.set('items',JSON.stringify(queuedItems));
  if(bonus)params.set('bonusIntent',JSON.stringify(bonus));
  const response=await nativePlayerRequest("/queue-action", Object.fromEntries(params), 15000);
  notifyNativePlaybackChanged('play', oldestFirst?{persistentId:response?.persistentID}:items[Math.max(0,index)] || {});
  notifyNativeQueuePlanned();
  return true;
}

export async function addTrackToPlaylistInNativeApp(playlistId:string, track:NativeTrackLookup):Promise<{alreadyInPlaylist:boolean}> {
  if (BROWSER_PREVIEW && !MAC_APP) throw new Error('Preview web chưa sửa được playlist Apple Music; hãy thử trong app.');
  if (!NATIVE_APP || !playlistId) throw new Error('Chỉ thêm bài vào playlist được trong app iPhone hoặc Mac.');
  const params=new URLSearchParams({playlist:playlistId});
  if(track.persistentId)params.set('pid',track.persistentId);
  if(track.storeId)params.set('sid',track.storeId);
  if(track.artist)params.set('artist',track.artist);
  if(track.title)params.set('title',track.title);
  if(track.album)params.set('album',track.album);
  const data=await nativePlayerRequest('/playlist-add-track',Object.fromEntries(params),20000);
  return {alreadyInPlaylist:!!data?.alreadyInPlaylist};
}

export async function addTrackToLibraryInNativeApp(track: NativeTrackLookup = {}): Promise<boolean> {
  if (!NATIVE_APP || !track.storeId) return false;
  if (BROWSER_PREVIEW && !MAC_APP) throw new Error("Preview web chưa thêm được vào Apple Music; hãy thử trong app native.");
  const params = new URLSearchParams({ sid: track.storeId });
  if (track.artist) params.set("artist", track.artist);
  if (track.title) params.set("title", track.title);
  if (track.album) params.set("album", track.album);
  if (track.catalogUrl) params.set("url", track.catalogUrl);
  const response = await fetch(`${NATIVE_PLAYER_ORIGIN}/library-add?${params.toString()}`, { method: "POST" });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "Chưa thêm được vào Apple Music Library.");
  return true;
}

export async function loadNativeLibraryChangeState(): Promise<{revision: string; needsSync: boolean; settling: boolean; syncing: boolean} | null> {
  if (!IOS_APP || BROWSER_PREVIEW) return null;
  return nativePlayerRequest("/library-change-state", {}, 3000);
}

export async function watchNativeLibraryChanges(listener: (state: {revision?: string}) => void): Promise<() => void> {
  if (!IOS_APP || BROWSER_PREVIEW) return () => {};
  const handle = await StatsMusic.addListener("libraryChange", listener);
  return () => { void handle.remove(); };
}

const iosLocalLibraryRead = coalescedRead(async () => {
  const value = await nativePlayerRequest('/library-local', {}, 25000);
  return Array.isArray(value) ? value : [];
}, 30_000);

export async function loadNativeLibrarySnapshotInNativeApp(): Promise<any[]> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return [];
  if (IOS_APP) return iosLocalLibraryRead.load();
  // A cold Music library load can exceed the generic native lookup timeout on
  // large Mac libraries. Keep iOS unchanged and allow the Mac bridge to finish
  // its one-time snapshot instead of silently retaining stale rows.
  const value = await nativePlayerRequest('/library-local', {}, MAC_APP ? 60000 : 25000);
  return Array.isArray(value) ? value : [];
}

export async function syncLibraryInNativeApp(apiBase: string, apiToken: string): Promise<any | null> {
  if (!IOS_APP || BROWSER_PREVIEW) return null;
  // A full MediaPlayer enumeration/upload can outlive the loopback server's
  // foreground socket. Route it through the process-owned Capacitor bridge so
  // a transient WebKit/loopback disconnect cannot surface as Safari's generic
  // "Could not connect to server" error halfway through a manual sync.
  return nativePlayerRequest('/library-sync', { api: apiBase, token: apiToken }, 150000);
}

export async function shareImageDataUrlInNativeApp(dataUrl: string, fileName = "so-nghe-nhac.png"): Promise<boolean> {
  if (!IOS_APP) return false;
  const match = /^data:image\/png;base64,(.+)$/i.exec(dataUrl);
  if (!match) return false;
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import("@capacitor/filesystem"),
    import("@capacitor/share"),
  ]);
  const path = `${Date.now()}-${fileName}`;
  await Filesystem.writeFile({ path, data: match[1], directory: Directory.Cache });
  const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache });
  await Share.share({ title: "Sổ Nghe Nhạc", files: [uri] });
  return true;
}

export async function refreshNativeRankingBadgesInNativeApp() {
  if(!IOS_APP||PREVIEW_PLAYER)return;
  await nativePlayerRequest("/ranking-refresh",{},5000);
}

export async function loadPlaylistActivityInNativeApp():Promise<{rows:{localId:string;lastPlayedAt:number}[]}|null>{
  if(!NATIVE_APP||PREVIEW_PLAYER)return null;
  return nativePlayerRequest('/local-stats',{action:'playlist-activity'},10000);
}

export async function reorderPlaylistInMac(playlist:string, expected:string[], from:number, to:number, selected:number[]=[from]):Promise<void> {
  if(!MAC_APP)throw new Error('Đổi thứ tự Apple Music cần app Mac, preview chưa ghi được.');
  await nativePlayerRequest('/playlist-reorder',{playlist,expected:JSON.stringify(expected),from:String(from),to:String(to),selected:JSON.stringify(selected)},250000);
}

export async function macPlaylistFolders():Promise<{id:string;name:string}[]> {
  if(!MAC_APP)throw new Error('Thao tác Apple Music cần mở app Mac.');
  return (await nativePlayerRequest('/playlist-folders',{},30000)).folders;
}
export async function managePlaylistInMac(params:Record<string,string>):Promise<void> {
  if(!MAC_APP)throw new Error('Thao tác Apple Music cần mở app Mac; preview không ghi dữ liệu.');
  await nativePlayerRequest('/playlist-manage',params,250000);
}

export async function macPlaylistMetadata(playlist:string):Promise<{name:string;description:string}> {
  return nativePlayerRequest('/playlist-metadata',{playlist},30000);
}

export async function loadLocalCurrentStreaksInNativeApp(asOf:string):Promise<any|null> {
  if (!NATIVE_APP || PREVIEW_PLAYER) return null;
  return nativePlayerRequest('/local-stats',{action:'current-streaks',asOf},30_000);
}
