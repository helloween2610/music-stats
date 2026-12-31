import {curatedCoverTitleTone,coverTitleColor,cachedCoverTitleTone,sampleCoverTitleTone,type CoverTitleTone} from '@/lib/cover-title-tone';
import {lastPlayedSeconds} from '@/lib/last-played';
import {AlbumMotionCover} from '@/components/album-motion-cover';
import {fixedAlbumCover} from '@/lib/album-cover-artwork';
import { MAC_DESKTOP } from '@/config';
import {RandomShuffleMark} from '@/components/random-shuffle-mark';
import {OldestFirstMark} from '@/components/oldest-first-mark';
import {isRandomShuffle,randomPlaybackSnapshot,subscribeRandomPlayback} from '@/lib/random-playback';
import {deleteSavedQueue,savedQueuesSnapshot,subscribeSavedQueues,toNativeQueueItems} from '@/lib/saved-queues';
import {playSectionFromHereInNativeApp} from '@/lib/ios-bridge';
import {nativePlayerSnapshot} from '@/lib/native-player';
import {runQueueReplacement} from '@/lib/queue-replacement';
import {albumFavoritesSnapshot,subscribeAlbumFavorites,syncAlbumFavorites,isAlbumFavorite} from '@/lib/album-favorites';
import {isPlaylistFavorite,PLAYLIST_PREFERENCES_EVENT} from '@/lib/playlists';
import {ListeningPlanPanel} from '@/components/listening-plan-panel';
import {listeningPlanSnapshot,subscribeListeningPlan,listeningPlanKey} from '@/lib/listening-plan';
import {PlaylistMenuTarget} from '@/components/playlist-menu-target';
import {longPress} from '@/lib/long-press';
import {dislikedPersistentIds} from '@/lib/song-visibility';
import {SongFileIndicator} from '@/components/song-file-indicator';
import {rememberAlbumArtwork} from '@/lib/api';
import { LASTFM_ENABLED } from "@/lib/lastfm-policy";
import { LastfmMetricValues } from '@/components/lastfm-track-metrics';
import { isArchivedSong } from '@/lib/song-visibility';
import { PlaylistShortcutSheet, ShortcutTarget, songShortcut, artistShortcut, albumShortcut } from '@/components/shortcuts';
import { ArtworkRank } from '@/components/artwork-rank';
import { AppleMusicArtwork } from '@/components/apple-music-artwork';
import { Chips, Thumb } from '@/components/ui';
import { LastPlayedText, MusicMetadata, SongTitle } from '@/components/music-metadata';
import { ReleaseExclusionSettings } from '@/components/release-exclusion-settings';
import { canonicalAlbum } from '@/lib/album-groups';
import { collectionMetadata, durationLabel, releaseTone, type MetaItem } from '@/lib/metadata';
import { fmtH, ini, vn, vnToday } from '@/lib/fmt';
import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import type { Ctx, VM } from '@/vm';
import { albumId } from '@/lib/albums';
import { loadAppleAlbumTracks, DiscoveryError, isReleaseSaved, rememberReleaseAlbum, loadAlbumRecommendations, loadLyrics, loadSimilarTracks, openReleases, loadReleases, releaseDate, releaseGroup, releasePhase, releaseInWindow, releaseScanLabel, releaseSnapshot, savedReleaseAlbums, savedReleaseExclusions, setSavedReleaseExcluded, subscribeReleases, subscribeSavedReleases, vnDate, type AlbumRecommendation, type Lyrics, type Release, type SavedReleaseSource, type SimilarTrack } from '@/lib/discovery';
import { PLAYLIST_SNAPSHOT_EVENT, readPlaylistRankExcludes, buildPlaylistRankRows, buildPlaylistMetaRows, loadPlaylistSnapshot, playlistLibraryIndex, playlistTileToneStyle, type Playlist, type PlaylistSnapshot } from '@/lib/playlists';
import { nativePlayerArtworkUrl } from '@/lib/ios-bridge';
import { PlaylistModeMarks, PlaylistName } from '@/components/playlist-name';
import { fixedPlaylistCover, subscribePlaylistCovers, playlistCoverSnapshot } from '@/lib/playlist-cover-artwork';

function Retry({ error, onRetry, compact = false }: { error: DiscoveryError; onRetry: () => void; compact?: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(()=>setNow(Date.now()), 1000); return ()=>clearInterval(timer); }, []);
  const seconds = Math.max(0, Math.ceil((error.retryAt - now)/1000));
  const button = <button type="button" className="discovery-action" disabled={seconds>0} onClick={onRetry}>{seconds ? `Thử lại sau ${seconds}s` : 'Thử lại'}</button>;
  return compact ? button : <div className="discovery-error" role="status"><p>{error.message}</p>{button}</div>;
}
export function LyricsSection({ trackId }: { trackId: string }) {
  const [expanded, setExpanded] = useState(false), [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<Lyrics | null>(null), [error, setError] = useState<DiscoveryError | null>(null);
  useEffect(() => {
    if (!expanded || data) return;
    setError(null);
    if (!/^TR\d+$/.test(trackId || '')) { setData({status:'not_found',source:'LRCLIB'}); return; }
    const controller = new AbortController();
    loadLyrics(trackId, controller.signal).then(result=>{if(!controller.signal.aborted)setData(result);}).catch(e=>{
      if(!controller.signal.aborted)setError(e instanceof DiscoveryError ? e : new DiscoveryError('Chưa tải được lyrics. Hãy thử lại sau.'));
    });
    return ()=>controller.abort();
  }, [expanded, trackId, attempt]);
  const sources = error || data?.source === 'LRCLIB + lyrics.ovh'
    ? <><a href="https://lrclib.net" target="_blank" rel="noreferrer">LRCLIB</a> · <a href="https://lyrics.ovh" target="_blank" rel="noreferrer">lyrics.ovh ↗</a></>
    : data?.source === 'lyrics.ovh'
      ? <a href="https://lyrics.ovh" target="_blank" rel="noreferrer">lyrics.ovh ↗</a>
      : <a href="https://lrclib.net" target="_blank" rel="noreferrer">LRCLIB ↗</a>;
  return <section className="lyrics-section" aria-label="Lyrics">
    <button type="button" className="lyrics-toggle" aria-expanded={expanded} aria-controls={'lyrics-' + trackId} onClick={()=>setExpanded(value=>!value)}>
      <span className="sec">Lyrics</span><span aria-hidden="true">{expanded ? '−' : '+'}</span>
    </button>
    {expanded && <div id={'lyrics-' + trackId} className="card pad">
      {error ? <Retry error={error} onRetry={()=>setAttempt(n=>n+1)} /> : !data ? <p className="t3" role="status">Đang tìm lời bài hát…</p>
        : data.status === 'found' ? <div className="lyrics-text">{data.text}</div>
        : <p className="t2">{data.status === 'instrumental' ? 'Bài nhạc không lời.' : 'Chưa tìm thấy lời phù hợp cho bài này.'}</p>}
      <div className="discovery-source">Nguồn: {sources}</div>
    </div>}
  </section>;
}

const similarAlbumKey=(artist?:string,album?:string)=>`${artist || ''}\u0000${canonicalAlbum(artist || '',album || '')}`.trim().toLocaleLowerCase();
export function SimilarTracksSection(props: Parameters<typeof EnabledSimilarTracksSection>[0]) {
  return LASTFM_ENABLED ? <EnabledSimilarTracksSection {...props}/> : null;
}
function EnabledSimilarTracksSection({ trackId, c, ranks = {}, changes = {}, comparisons = {}, tones = {}, years = {}, fallbackRelease }: { trackId: string; c: Ctx; ranks?:Record<string,number>;changes?:Record<string,number>;comparisons?:Record<string,string>;tones?:Record<string,{titleTone?:string;artistTone?:string;year?:number}>;years?:Record<string,number>;fallbackRelease?:{artist?:string;album?:string;year?:number} }) {
  const section = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false), [attempt, setAttempt] = useState(0);
  const [tracks, setTracks] = useState<SimilarTrack[] | null>(null), [error, setError] = useState<DiscoveryError | null>(null);
  useEffect(() => {
    if (!section.current || !('IntersectionObserver' in window)) { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e=>e.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, {rootMargin:'180px'});
    observer.observe(section.current); return ()=>observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    setError(null);
    if (!/^TR\d+$/.test(trackId || '')) { setTracks([]); return; }
    const controller = new AbortController();
    loadSimilarTracks(trackId, controller.signal).then(result=>{if(!controller.signal.aborted)setTracks(result);}).catch(e=>{
      if(!controller.signal.aborted)setError(e instanceof DiscoveryError ? e : new DiscoveryError('Chưa tải được bài hát tương tự. Hãy thử lại sau.'));
    });
    return ()=>controller.abort();
  }, [visible, trackId, attempt]);
  return <section ref={section} aria-label="Bài hát tương tự" className="similar-section">
    <div className="sec">Bài hát tương tự <span className="t3" style={{fontSize: "var(--type-caption, 11px)",fontWeight:400}}>· Last.fm</span></div>
    <div className="similar-metrics-note t3">Scrobbles · lượt nghe trung bình mỗi người trên Last.fm</div>
    <div className="card">
      {error ? <div className="pad"><Retry error={error} onRetry={()=>setAttempt(n=>n+1)} /></div>
        : !tracks ? <p className="pad t3" role="status">Đang tìm bài hát tương tự…</p>
        : !tracks.length ? <p className="pad t2">Last.fm chưa có gợi ý cho bài này.</p>
        : tracks.map(track=>{
          const fallbackYear=fallbackRelease?.year && track.artist.toLocaleLowerCase()===fallbackRelease.artist?.toLocaleLowerCase()
            && (!track.album || canonicalAlbum(track.artist,track.album)===canonicalAlbum(fallbackRelease.artist || '',fallbackRelease.album || '')) ? fallbackRelease.year : undefined;
          return <SimilarTrackRow key={track.url} track={{...track,...(track.libraryTrackId ? tones[track.libraryTrackId] : {}),year:track.year || (track.album ? years[similarAlbumKey(track.artist,track.album)] : undefined) || fallbackYear}} rank={track.libraryTrackId ? ranks[track.libraryTrackId] : undefined} c={c} change={track.libraryTrackId ? changes[track.libraryTrackId] : undefined} comparison={track.libraryTrackId ? comparisons[track.libraryTrackId] : undefined} />;
        })}
    </div>
  </section>;
}
function SimilarTrackRow({track,rank,c,change,comparison}: {track:SimilarTrack; rank?:number; c:Ctx;change?:number;comparison?:string}) {
  if(isArchivedSong(track))return null;
  const content = <>
          <div className="song-artwork"><Thumb ini={ini(track.title)} img={track.image} size={46} /><ArtworkRank rank={rank} change={change} comparison={comparison} /></div>
          <div className="song-copy song-copy-two-line">
            <SongTitle trackId={track.libraryTrackId ? String(track.libraryTrackId) : undefined} title={track.title} tone={track.libraryTrackId ? (track.titleTone || 'gray') : 'outside-library'} items={track.duration_s ? [{text:durationLabel(track.duration_s), title:'Độ dài bài hát', tone:'gray'}] : []} />
            <div className="song-album-line">
              <div className={`song-album song-inline-artist ell tone-${track.artistTone || 'gray'}`} aria-description={track.artist}>{track.artist}</div>
              {track.year && <MusicMetadata items={[{text:String(track.year),title:'Năm phát hành',tone:releaseTone(track.year)}]} />}<SongFileIndicator track={track}/>
            </div>
          </div>
          <div className="song-metrics num">
            <LastfmMetricValues scrobbles={track.scrobbles} listeners={track.listeners} outsideLibrary={!track.libraryTrackId}/>

          </div>
  </>;
  return track.libraryTrackId
    ? <ShortcutTarget entity={songShortcut({...track,tid:track.libraryTrackId})}><button type="button" className="row song-row similar-track" onClick={()=>c.go('song',track.libraryTrackId!)} aria-label={`Mở bài hát trong thư viện: ${track.title}`}>{content}</button></ShortcutTarget>
    : <AppleMusicArtwork className="row song-row similar-track" query={{kind:'song',artist:track.artist,title:track.title,album:track.album}} notify={c.ptoast} lazy>{content}</AppleMusicArtwork>;
}

const isSyntheticReleaseId=(id:string)=>id.startsWith('playlist-recommend:') || id.startsWith('saved:');
function ReleaseCard({ release: r, c, saved, savedSource = 'other', sourceBadge, actions }: { release: Release; c: Ctx; saved: boolean; savedSource?: SavedReleaseSource; sourceBadge?:string; actions?: {label:string;symbol?:string;onRun:()=>void}[] }) {
  function openAlbum() {
    if(!isSyntheticReleaseId(r.id))rememberReleaseAlbum(r);
    c.go('album',albumId(r.artist,r.title),{albumFullId:c.screen==='releases'?albumId(r.artist,r.title):undefined});
  }
  const releaseId=isSyntheticReleaseId(r.id)?undefined:r.id;
  const entity={...albumShortcut({...r,releaseId,onTap:openAlbum,releaseSavedSource:savedSource}),actions};
  const dateLabel=r.date && sourceBadge && /^\d{4}$/.test(r.date) ? r.date : releaseDate(r.date);
  return <ShortcutTarget entity={entity}><article className={['release-card',saved?'is-saved':''].filter(Boolean).join(' ')}>
    <button type="button" className="release-cover" onClick={openAlbum} aria-label={`Mở album: ${r.title} · ${r.artist}`}>
      <span aria-hidden="true">{r.artist.split(/\s+/).map(s=>s[0]).slice(0,2).join('')}</span>
      <img key={r.cover} src={r.cover} alt={`Bìa ${r.title}`} loading="lazy" onError={e=>{e.currentTarget.style.display='none';}} />
    </button>
    <button type="button" className="release-title" onClick={openAlbum}>{r.title}</button>
    <ShortcutTarget entity={artistShortcut({name:r.artist})}><button className="release-artist" onClick={()=>c.go('artist', r.artist)}>{r.artist}</button></ShortcutTarget>
    <div className="release-badges num">{r.date && <time dateTime={r.date}>{dateLabel}</time>}{sourceBadge ? <span>{sourceBadge}</span> : <span>{r.type}</span>}</div>
    {r.owned && <div className="release-owned">✓ Có trong thư viện</div>}
  </article></ShortcutTarget>;
}
function RecommendedAlbums({c}:{c:Ctx}) {
  const [data,setData]=useState<{seeds:any[];rows:AlbumRecommendation[];source:string}|null>(null),[error,setError]=useState<DiscoveryError|null>(null),[attempt,setAttempt]=useState(0);
  const [force,setForce]=useState(false);
  const [excluded,setExcluded]=useState<Set<string>>(()=>readRecommendationExclusions());
  useEffect(()=>{
    const controller=new AbortController();
    setError(null);
    loadAlbumRecommendations(controller.signal,force).then(result=>{if(!controller.signal.aborted)setData(result);})
      .catch(e=>{if(!controller.signal.aborted)setError(e instanceof DiscoveryError?e:new DiscoveryError('Chưa tải được album gợi ý.'));});
    return()=>controller.abort();
  },[attempt,force]);
  const refresh=()=>{setForce(true);setData(null);setAttempt(n=>n+1);};
  const exclude=(row:AlbumRecommendation)=>{
    const next=new Set(excluded);next.add(recommendationExcludeKey(row.artist,row.title));
    saveRecommendationExclusions(next);setExcluded(next);c.ptoast('Đã loại khỏi gợi ý');
  };
  const rows=data?.rows.filter(row=>!excluded.has(recommendationExcludeKey(row.artist,row.title))) || [];
  return <>
    <div className="release-tools">
      <div className="release-status t3" role="status">Top 5 Albums trong 30 ngày · chỉ lấy album nghe trên 1 giờ · nguồn {data?.source || 'MusicBrainz'}</div>
      {data?.seeds?.length ? <div className="release-status t3">Seed: {data.seeds.map(seed=>`${seed.title} (${fmtH(seed.hours)})`).join(' · ')}</div> : null}
      <div className="release-actions">
        <button type="button" className="discovery-action compact-action" disabled={!data && !error} onClick={refresh}>Quét lại</button>
        {error && <Retry compact error={error} onRetry={()=>setAttempt(n=>n+1)} />}
      </div>
    </div>
    {!data && !error ? <p className="pad t3" role="status">Đang tìm album tương tự…</p>
      : data && !data.seeds.length ? <div className="card pad release-empty"><strong>Chưa đủ album seed</strong><p className="t2">Cần ít nhất một album trong top 5 của 30 ngày gần đây có tổng thời lượng nghe trên 1 giờ.</p></div>
      : data && !rows.length ? <div className="card pad release-empty"><strong>Chưa có gợi ý phù hợp</strong><p className="t2">MusicBrainz/Last.fm chưa có thêm album phù hợp, hoặc các album hiện có đã bị loại khỏi gợi ý.</p></div>
      : data ? <div className="release-grid recommendation-grid">{rows.map(row=><RecommendationCard key={row.id} row={row} c={c} onExclude={()=>exclude(row)}/>)}</div> : null}
  </>;
}
const RECOMMENDATION_EXCLUDES='music-stats:album-recommendation-exclusions:v1';
const recommendationExcludeKey=(artist:string,title:string)=>JSON.stringify([artist,title].map(value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')));
function readRecommendationExclusions(){
  try { const value=JSON.parse(localStorage.getItem(RECOMMENDATION_EXCLUDES)||'[]'); return new Set(Array.isArray(value)?value.filter(item=>typeof item==='string'):[]); }
  catch { return new Set<string>(); }
}
function saveRecommendationExclusions(value:Set<string>){
  try { localStorage.setItem(RECOMMENDATION_EXCLUDES,JSON.stringify([...value].slice(-500))); } catch {}
}
function RecommendationCard({row,c,onExclude}:{row:AlbumRecommendation;c:Ctx;onExclude:()=>void}) {
  function openAlbum() {
    rememberReleaseAlbum({
      id: row.id,
      title: row.title,
      artist: row.artist,
      date: row.date || '',
      type: row.type || 'Album',
      owned: false,
      url: row.url,
      cover: row.cover,
      sources: row.source === 'MusicBrainz' ? ['MusicBrainz'] : undefined,
    });
    c.go('album',albumId(row.artist,row.title));
  }
  const shortcut={...albumShortcut({...row,releaseId:row.id,onTap:openAlbum,releaseSavedSource:'recommend'}),actions:[{label:'Exclude',symbol:'×',onRun:onExclude}]};
  return <ShortcutTarget entity={shortcut}><article className="release-card recommendation-card">
    <button type="button" className="release-cover" onClick={openAlbum} aria-label={`Mở album: ${row.title} · ${row.artist}`}>
      <span aria-hidden="true">{row.artist.split(/\s+/).map(s=>s[0]).slice(0,2).join('')}</span>
      {row.cover && <img key={row.cover} src={row.cover} alt={`Bìa ${row.title}`} loading="lazy" onError={e=>{e.currentTarget.style.display='none';}} />}
    </button>
    <button type="button" className="release-title" onClick={openAlbum}>{row.title}</button>
    <ShortcutTarget entity={artistShortcut({name:row.artist})}><button className="release-artist" onClick={()=>c.go('artist', row.artist)}>{row.artist}</button></ShortcutTarget>
    <div className="release-badges num">{row.date && <time dateTime={row.date}>{releaseDate(row.date)}</time>}<span>{row.source}</span><span>{row.source==='Last.fm'?'100%':`${vn(row.score)} điểm`}</span></div>
    <div className="release-reason">Tương tự <strong>{row.similarTo.title}</strong></div>
  </article></ShortcutTarget>;
}
const releaseIdentity=(release:Pick<Release,'artist'|'title'>)=>JSON.stringify([release.artist,release.title].map(value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')));
const savedSourceName=(source:'all'|SavedReleaseSource)=>source==='all'?'Tất cả':source==='other'?'Muốn nghe':source==='recommend'?'Gợi ý':source==='playlistRecommend'?'Đề xuất':source==='recent'?'Mới phát hành':'Sắp ra mắt';
function uniqueReleases(rows:Release[]) {
  const seen=new Set<string>(), out:Release[]=[];
  rows.forEach(row=>{const key=releaseIdentity(row);if(!seen.has(key)){seen.add(key);out.push(row);}});
  return out;
}
function recommendedPlaylistAlbums(snapshot:PlaylistSnapshot|null):Release[] {
  const playlist=snapshot?.playlists.find(item=>/^A_Recommend albums?$/i.test(item.name.trim()));
  if(!playlist)return [];
  const rows:Release[]=[];
  const seen=new Set<string>();
  playlist.items.forEach((trackId,index)=>{
    const track=snapshot?.tracks[trackId];
    if(!track?.album)return;
    const artist=track.albumArtist || track.artist || '';
    if(!artist)return;
    const title=canonicalAlbum(artist,track.album);
    const key=releaseIdentity({artist,title});
    if(seen.has(key))return;
    seen.add(key);
    rows.push({
      id:'playlist-recommend:'+trackId+':'+index,
      title,artist,
      date:track.year&&track.year>0?String(track.year):'',
      type:'Album',
      owned:false,
      url:'',
      cover:'',
    });
  });
  return rows;
}
const isNewPlaylistFolder=(playlist:Playlist)=>String(playlist.folder || playlist.path || '').split('/').some(part=>/^_?new(?: music)?$/i.test(part.trim()));
type NewArtwork={artists?:Record<string,string>;albums?:Record<string,string>;tracks?:Record<string,string>};
type NewTrackRow={id:string;track:PlaylistSnapshot['tracks'][string]};
type StripDrag={pointerId:number;x:number;y:number;scrollLeft:number;moved:boolean;mouse:boolean};
function HorizontalStrip({className,children}:{className:string;children:ReactNode}) {
  const drag=useRef<StripDrag|null>(null),suppressUntil=useRef(0);
  const down=(event:ReactPointerEvent<HTMLDivElement>)=>{
    if(!event.isPrimary||event.button!==0)return;
    drag.current={pointerId:event.pointerId,x:event.clientX,y:event.clientY,scrollLeft:event.currentTarget.scrollLeft,moved:false,mouse:event.pointerType==='mouse'};
  };
  const move=(event:ReactPointerEvent<HTMLDivElement>)=>{
    const active=drag.current;
    if(!active||active.pointerId!==event.pointerId)return;
    const dx=event.clientX-active.x,dy=event.clientY-active.y;
    if(!active.moved&&Math.abs(dx)>8&&Math.abs(dx)>Math.abs(dy))active.moved=true;
    if(!active.moved||!active.mouse)return;
    event.preventDefault();
    try{event.currentTarget.setPointerCapture(event.pointerId);}catch{}
    event.currentTarget.scrollLeft=active.scrollLeft-dx;
  };
  const finish=(event:ReactPointerEvent<HTMLDivElement>)=>{
    const active=drag.current;
    if(!active||active.pointerId!==event.pointerId)return;
    if(active.moved)suppressUntil.current=performance.now()+500;
    if(active.mouse)try{event.currentTarget.releasePointerCapture(event.pointerId);}catch{}
    drag.current=null;
  };
  const click=(event:ReactMouseEvent<HTMLDivElement>)=>{
    if(performance.now()>suppressUntil.current)return;
    event.preventDefault();event.stopPropagation();
  };
  return <div className={className} onPointerDownCapture={down} onPointerMoveCapture={move} onPointerUpCapture={finish} onPointerCancelCapture={finish} onClickCapture={click}>{children}</div>;
}
const playlistByName=(rows:Playlist[],name:string)=>rows.find(playlist=>playlist.name===name);
const playlistTrackRows=(snapshot:PlaylistSnapshot,playlist?:Playlist):NewTrackRow[]=>playlist?.items.flatMap(id=>snapshot.tracks[id]?[{id,track:snapshot.tracks[id]}]:[]) || [];
const cleanPlaylistName=(name:string,prefix:RegExp)=>name.replace(prefix,'').replace(/_/g,' ').replace(/\s+\d+$/,'').trim();
const newTrackImage=(row:NewTrackRow,artwork:NewArtwork,playlistArtwork:Record<string,string>)=>{
  const track=row.track,artist=track.albumArtist || track.artist || '',album=track.album ? canonicalAlbum(artist,track.album) : '';
  return playlistArtwork[row.id] || playlistArtwork[track.persistentId || ''] || artwork.tracks?.[row.id] || artwork.tracks?.[track.persistentId || ''] || artwork.albums?.[`${artist}\u001f${album}`] || artwork.albums?.[`${artist}\u001f${track.album || ''}`] || nativePlayerArtworkUrl(track.persistentId || '');
};
function NewSectionHeading({count,title,playlist,c}:{count:number;title:string;playlist?:Playlist;c:Ctx}) {
  const heading=<button type="button" className="new-dashboard-heading" disabled={!playlist} onClick={()=>playlist&&c.go('playlist',playlist.id)}>
    <span className="num">{vn(count)}</span> {title}<span aria-hidden="true">›</span>
  </button>;
  return playlist?<PlaylistMenuTarget playlist={playlist} c={c}>{heading}</PlaylistMenuTarget>:heading;
}
function NewSongSection({title,playlist,rows,artwork,playlistArtwork,c,limit}:{title:string;playlist?:Playlist;rows:NewTrackRow[];artwork:NewArtwork;playlistArtwork:Record<string,string>;library:any[];c:Ctx;limit?:number}) {
  if(!playlist||!rows.length)return null;
  const shownRows=limit?rows.slice(0,limit):rows;
  return <section className="new-dashboard-section">
    <NewSectionHeading count={rows.length} title={title} playlist={playlist} c={c}/>
    <HorizontalStrip className="new-song-strip">
      {shownRows.map(row=>{
        const track=row.track,image=newTrackImage(row,artwork,playlistArtwork);
        const entity=songShortcut({title:track.title,artist:track.artist || track.albumArtist || '',album:track.album,year:track.year,duration_s:track.duration,apple_pid:track.persistentId,img:image});
        const artist=track.artist || track.albumArtist || 'Chưa rõ nghệ sĩ';
        // A non-empty local snapshot is not proof of completeness on iOS.
        // Only an explicit authoritative membership flag may mark a row out;
        // a missing match remains unknown/playable until canonical sync says so.
        const outsideLibrary=track.inLibrary===false;
        const duration:MetaItem[]=Number(track.duration)>0?[{title:'Độ dài bài hát',text:durationLabel(Number(track.duration)),tone:'gray'}]:[];
        const year:MetaItem[]=Number(track.year)>0?[{title:'Năm phát hành',text:String(track.year),tone:releaseTone(Number(track.year))}]:[];
        return <ShortcutTarget key={row.id} tapMenu entity={entity}><button type="button" className="row song-row list-display-song new-song-row" aria-label={`Mở menu bài hát: ${track.title}`}>
          <div className="song-artwork"><Thumb ini={ini(track.title)} label="" img={image} size={46}/></div>
          <div className="song-copy">
            <SongTitle title={track.title} tone={outsideLibrary?'outside-library':'gray'} items={duration}/>
            <div className="song-album-line"><div className="song-album song-inline-artist ell" aria-description={artist}>{artist}</div><MusicMetadata items={year}/><SongFileIndicator track={{...track,artist}}/></div>
          </div>
        </button></ShortcutTarget>;
      })}
    </HorizontalStrip>
  </section>;
}
const moment=(value:unknown)=>{
  const numeric=(typeof value==='number'||typeof value==='string'&&/^\d+(?:\.\d+)?$/.test(value))?Number(value):NaN;
  const parsed=Number.isFinite(numeric)?numeric*(numeric<1e12?1000:1):lastPlayedSeconds(value as string|null|undefined)*1000;
  return Number.isFinite(parsed)?parsed:0;
};
function newAlbumRows(rows:NewTrackRow[],artwork:NewArtwork,playlistArtwork:Record<string,string>) {
  const seen=new Set<string>();
  // Recommend Albums follows additions at the end of its source playlist.
  return [...rows].reverse().flatMap(row=>{
    const track=row.track,artist=track.albumArtist || track.artist || '',title=track.album?canonicalAlbum(artist,track.album):'';
    if(!artist||!title)return [];
    const key=JSON.stringify([artist,title]);
    if(seen.has(key))return [];
    seen.add(key);
    return [{key,artist,title,year:track.year || 0,image:newTrackImage(row,artwork,playlistArtwork)}];
  });
}
function NewAlbumSection({title,playlist,rows,artwork,playlistArtwork,c,library}:{title:string;playlist?:Playlist;rows:NewTrackRow[];artwork:NewArtwork;playlistArtwork:Record<string,string>;c:Ctx;library?:any[]}) {
  const albums=newAlbumRows(rows,artwork,playlistArtwork);
  if(!playlist||!albums.length)return null;
  return <section className="new-dashboard-section">
    <NewSectionHeading count={albums.length} title={title} playlist={playlist} c={c}/>
    <HorizontalStrip className="new-album-strip">
      {albums.map(album=>{
        const open=()=>c.go('album',albumId(album.artist,album.title),{albumFullId:albumId(album.artist,album.title)});
        return <ShortcutTarget key={album.key} entity={albumShortcut({...album,onTap:open})}><button type="button" className="new-album-tile" onClick={open} aria-label={`Mở album: ${album.title} · ${album.artist}`}>
          <span className="new-album-cover" style={playlistTileToneStyle(album.key)}><Thumb ini={ini(album.title)} label="" img={album.image} size={160}/><span className="new-album-cover-copy is-placeholder"><strong>{album.title}</strong></span></span>
        </button></ShortcutTarget>;
      })}
    </HorizontalStrip>
  </section>;
}
function NewSavedAlbumSection({rows,artwork,c,query}:{rows:(Release&{savedAt?:string})[];artwork:NewArtwork;c:Ctx;query:string}) {
  const folded=foldText(query.trim());
  const albums=rows.filter(album=>foldText(`${album.title} ${album.artist}`).includes(folded)).sort((a,b)=>moment(b.date || b.savedAt)-moment(a.date || a.savedAt));
  if(!albums.length)return null;
  return <section className="new-dashboard-section">
    <NewSectionHeading count={albums.length} title="New Albums" c={c}/>
    <HorizontalStrip className="new-album-strip is-single-row">{albums.map(album=>{
      const title=canonicalAlbum(album.artist,album.title),open=()=>c.go('album',albumId(album.artist,title),{albumFullId:albumId(album.artist,title)});
      const image=album.cover || artwork.albums?.[`${album.artist}\u001f${title}`] || artwork.albums?.[`${album.artist}\u001f${album.title}`] || '';
      return <ShortcutTarget key={releaseIdentity(album)} entity={albumShortcut({artist:album.artist,title,year:Number(album.date.slice(0,4))||0,image,onTap:open})}><button type="button" className="new-album-tile" onClick={open} aria-label={`Mở album: ${title} · ${album.artist}`}>
        <span className="new-album-cover" style={playlistTileToneStyle(releaseIdentity(album))}><Thumb ini={ini(title)} label="" img={image} size={160}/><span className="new-album-cover-copy is-placeholder"><strong>{title}</strong></span></span>
      </button></ShortcutTarget>;
    })}</HorizontalStrip>
  </section>;
}
function NewPlaylistSection({title,rows,snapshot,library,c,kind}:{title:string;rows:Playlist[];snapshot:PlaylistSnapshot;library:any[];c:Ctx;kind:'artist'|'playlist'}) {
  if(!rows.length)return null;
  const metadataById=new Map(buildPlaylistMetaRows(snapshot,library).map(row=>[row.id,row]));
  return <section className="new-dashboard-section">
    <NewSectionHeading count={rows.length} title={title} c={c}/>
    <HorizontalStrip className={`new-playlist-strip is-${kind}`}>
      {rows.map(playlist=>{
        const label=cleanPlaylistName(playlist.name,kind==='artist'?/^M_/i:/^N_/i);
        const stats=metadataById.get(playlist.id);
        const trackCount=playlist.items.length;
        const lastPlayed=stats?.metadata.find(item=>item.title==='Lần nghe cuối') || {title:'Lần nghe cuối',text:'-',tone:'gray' as const};
        return <PlaylistMenuTarget key={playlist.id} playlist={playlist} c={c} library={library}><button type="button" className="playlist-tile overview-playlist-tile list-display-playlist new-playlist-tile" style={playlistTileToneStyle(playlist.id)} onClick={()=>c.go('playlist',playlist.id)} aria-label={`Mở playlist: ${playlist.name}`}>
          <PlaylistName className="playlist-tile-name" playlistId={playlist.id} name={playlist.name} label={label}/>
          <span className="new-playlist-meta num"><span>{vn(trackCount)}♪</span><span style={lastPlayed?.color?{color:lastPlayed.color}:undefined}><LastPlayedText text={lastPlayed?.text || '▷—'}/></span></span>
        </button></PlaylistMenuTarget>;
      })}
    </HorizontalStrip>
  </section>;
}
function SavedOldQueueSection({artwork,playlistArtwork,library,c,query}:{artwork:NewArtwork;playlistArtwork:Record<string,string>;library:any[];c:Ctx;query:string}) {
  const queues=useSyncExternalStore(subscribeSavedQueues,savedQueuesSnapshot,savedQueuesSnapshot);
  const active=queues[0];
  if(!active||!active.items.length)return null;
  const match=(value:string)=>!query.trim()||foldText(value).includes(foldText(query.trim()));
  const findTrack=playlistLibraryIndex(library);
  const nativeItems=toNativeQueueItems(active);
  const visibleItems=active.items.map((item,idx)=>({item,idx})).filter(({item})=>match(`${item.title} ${item.artist} ${item.album || ''}`));
  if(!visibleItems.length)return null;
  const playAll=()=>{
    const totalSec=active.items.reduce((sum,it)=>sum+Math.max(0,Number(it.duration||0)),0);
    void runQueueReplacement(nativePlayerSnapshot().state,()=>{
      void playSectionFromHereInNativeApp(nativeItems,0,'play',undefined,false,undefined,false,undefined,active.title).then(ok=>{
        if(ok)deleteSavedQueue(active.id);
        c.ptoast(ok?`Đang phát lại queue cũ (${nativeItems.length} bài).`:'Phát lại queue chỉ hỗ trợ trên ứng dụng Mac / iPhone.');
      });
    },{title:active.title||'Queue cũ',trackCount:nativeItems.length,durationSec:totalSec||undefined});
  };
  return <section className="new-dashboard-section saved-old-queue-section">
    <div className="saved-old-queue-head">
      <div className="new-dashboard-heading">
        <span className="num">{vn(visibleItems.length)}</span> Queue cũ
        {active.title&&active.title!=='Hàng chờ đã lưu'&&<small className="t3 saved-old-queue-name ell">· {active.title}</small>}
      </div>
      <div className="saved-old-queue-actions">
        <button type="button" className="saved-old-queue-btn is-play" onClick={playAll}>▶ Phát</button>
        <button type="button" className="saved-old-queue-btn" aria-label="Xóa queue cũ này" title="Xóa queue cũ này" onClick={()=>deleteSavedQueue(active.id)}>×</button>
      </div>
    </div>
    <HorizontalStrip className="new-song-strip">
      {visibleItems.map(({item,idx})=>{
        const owned=findTrack({title:item.title,artist:item.artist,album:item.album,persistentId:item.persistentId});
        const image=owned?.image || (item.persistentId ? playlistArtwork[item.persistentId] || artwork.tracks?.[item.persistentId] || nativePlayerArtworkUrl(item.persistentId) : undefined) || (owned?.id ? artwork.tracks?.[owned.id] : undefined);
        const yearNum=Number(owned?.year)||0;
        const durationSec=Number(item.duration||owned?.duration_s)||0;
        const entity=songShortcut({
          tid:owned?.id,
          title:owned?.title||item.title,
          artist:owned?.artist||item.artist,
          album:owned?.album||item.album,
          year:yearNum||undefined,
          duration_s:durationSec||undefined,
          apple_pid:item.persistentId||owned?.apple_pid||owned?.persistentId,
          allTimeRank:owned?.allTimeRank,
          img:image,
          queueContext:{kind:'section' as const,items:nativeItems,index:idx,label:active.title||'Queue cũ'},
          onTap:owned?.id?()=>c.go('song',owned.id):undefined,
        });
        const artist=owned?.artist||item.artist||'Chưa rõ nghệ sĩ';
        const duration:MetaItem[]=durationSec>0?[{title:'Độ dài bài hát',text:durationLabel(durationSec),tone:'gray'}]:[];
        const year:MetaItem[]=yearNum>0?[{title:'Năm phát hành',text:String(yearNum),tone:releaseTone(yearNum)}]:[];
        return <ShortcutTarget key={`${active.id}:${idx}:${item.persistentId||item.title}`} tapMenu entity={entity}><button type="button" className="row song-row list-display-song new-song-row" aria-label={`Mở menu bài hát: ${item.title}`}>
          <div className="song-artwork"><Thumb ini={ini(item.title)} label="" img={image} size={46}/></div>
          <div className="song-copy">
            <SongTitle trackId={owned?.id ? String(owned.id) : undefined} title={owned?.title||item.title} tone={owned?.titleTone||'gray'} items={duration}/>
            <div className="song-album-line"><div className="song-album song-inline-artist ell" aria-description={artist}>{artist}</div><MusicMetadata items={year}/></div>
          </div>
        </button></ShortcutTarget>;
      })}
    </HorizontalStrip>
  </section>;
}

function SavedNewDashboard({rows,snapshot,artwork,playlistArtwork,c,query,library,newAlbums}:{rows:Playlist[];snapshot:PlaylistSnapshot;artwork:NewArtwork;playlistArtwork:Record<string,string>;c:Ctx;query:string;library:any[];newAlbums:(Release&{savedAt?:string})[]}) {
  const match=(value:string)=>foldText(value).includes(foldText(query.trim()));
  const source=(name:string)=>playlistByName(rows,name);
  const filterTracks=(playlist?:Playlist)=>playlistTrackRows(snapshot,playlist).filter(row=>match(`${row.track.title} ${row.track.artist} ${row.track.album}`));
  const recommendSongs=source('A_Recommend songs'),recommendAlbums=source('A_Recommend albums');
  const findTrack=playlistLibraryIndex(library);
  const playlistMoment=(playlist:Playlist,kind:'modified'|'played')=>Math.max(moment(playlist.dateModified),...playlist.items.map(id=>{
    const track=snapshot.tracks[id],owned=track&&findTrack(track);
    return kind==='played'?moment(owned?.last_played || track?.lastPlayed):moment(owned?.updated || owned?.date_modified || owned?.date_added || track?.updated || track?.dateAdded);
  }));
  const artistRows=rows.filter(playlist=>/^M_/i.test(playlist.name)&&match(playlist.name)).sort((a,b)=>playlistMoment(b,'modified')-playlistMoment(a,'modified'));
  const playlistRows=rows.filter(playlist=>/^N_/i.test(playlist.name)&&match(playlist.name)).sort((a,b)=>playlistMoment(b,'played')-playlistMoment(a,'played'));
  return <div className="saved-new-dashboard">
    <SavedOldQueueSection artwork={artwork} playlistArtwork={playlistArtwork} library={library} c={c} query={query}/>
    <NewSongSection title="Songs To Play" playlist={recommendSongs} rows={filterTracks(recommendSongs)} artwork={artwork} playlistArtwork={playlistArtwork} library={library} c={c}/>
    <NewAlbumSection title="Recommend Albums" playlist={recommendAlbums} rows={filterTracks(recommendAlbums)} artwork={artwork} playlistArtwork={playlistArtwork} c={c} library={library}/>
    <NewSavedAlbumSection rows={newAlbums} artwork={artwork} c={c} query={query}/>
    <NewPlaylistSection title="Artists To Play" rows={artistRows} snapshot={snapshot} library={library} c={c} kind="artist"/>
    <NewPlaylistSection title="Playlists To Play" rows={playlistRows} snapshot={snapshot} library={library} c={c} kind="playlist"/>
  </div>;
}
export type RecentlyAddedItem={lastPlayed?:number;playlist?:Playlist;rank?:number;change?:number;comparison?:string;kind:'album'|'playlist';key:string;title:string;artist?:string;metadata:MetaItem[];image?:string;added:number;open:()=>void};
type RecentlyAddedAlbum=RecentlyAddedItem&{albumStats:{members:Set<string>;discTracks:Map<number,number>;year:number;addedAt:number;lastPlayed:number}};
function rememberPlaylistFirstSeen(playlists:Playlist[]) {
  // Observation time and name changes are not evidence of playlist creation.
  return Object.fromEntries(playlists.map(playlist=>[playlist.id,
    moment(playlist.dateCreated || playlist.dateAdded) || 0]));
}
// Resolve visible missing covers one at a time; never fan out a whole library.
let recentCoverQueue:Promise<unknown>=Promise.resolve();
export function RecentlyAddedTile({row,c,vm,fullCover=false,coverTitleColors=false}:{row:RecentlyAddedItem;c:Ctx;vm?:VM;fullCover?:boolean;coverTitleColors?:boolean}) {
  useSyncExternalStore(subscribeRandomPlayback,randomPlaybackSnapshot,randomPlaybackSnapshot);
  const [menu,setMenu]=useState(false);
  const gesture=useRef<ReturnType<typeof longPress>>();
  if(!gesture.current)gesture.current=longPress(()=>setMenu(true));
  useEffect(()=>{
    const cancel=()=>gesture.current?.cancel();
    window.addEventListener('scroll',cancel,true);
    return()=>{cancel();window.removeEventListener('scroll',cancel,true);};
  },[]);
  const host=useRef<HTMLButtonElement>(null);
  const [cover,setCover]=useState<{key:string;url:string}|null>(null);
  const [failedImage,setFailedImage]=useState<string>();
  const preferredCover=(row.kind==='album'?fixedAlbumCover(row.artist,row.title):'')||row.image;
  const primaryCover=preferredCover&&preferredCover!==failedImage?preferredCover:undefined;
  useEffect(()=>{
    if(primaryCover||row.kind!=='album'||!row.artist)return;
    let active=true,queued=false;
    const resolve=()=>{
      if(queued)return;queued=true;
      recentCoverQueue=recentCoverQueue.catch(()=>{}).then(async()=>{
        if(!active)return;
        const result=await loadAppleAlbumTracks(row.artist!,row.title);
        if(active&&result?.cover){
          rememberAlbumArtwork(row.artist,[row.title],result.cover);
          setCover({key:row.key,url:result.cover});
        }
      }).catch(()=>{});
    };
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();resolve();}
    },{rootMargin:'100px'});
    if(host.current)observer.observe(host.current);
    return()=>{active=false;observer.disconnect();};
  },[row.key,row.artist,row.title,primaryCover,row.kind]);
  const shownCover=primaryCover||(cover?.key===row.key?cover.url:undefined);
  const [sampledTitle,setSampledTitle]=useState<{url:string;tone:CoverTitleTone}|null>(null);
  const titleTone=curatedCoverTitleTone(row.title)||(shownCover?(cachedCoverTitleTone(shownCover)||(sampledTitle?.url===shownCover?sampledTitle.tone:'gray')):'gray');
  const tile=<button ref={host} type="button" className={fullCover?"playlist-tile overview-playlist-tile list-display-playlist has-generated-artwork loved-album-tile":"recently-added-tile"} onDragStart={event=>event.preventDefault()}
    onPointerDown={event=>{if(!MAC_DESKTOP&&row.playlist&&event.isPrimary&&event.button===0)gesture.current?.start(event.clientX,event.clientY);}}
    onPointerMove={event=>gesture.current?.move(event.clientX,event.clientY)} onPointerUp={()=>gesture.current?.end()}
    onPointerCancel={()=>gesture.current?.cancel()} onPointerLeave={()=>gesture.current?.cancel()}
    onContextMenu={event=>{if(row.playlist){event.preventDefault();gesture.current?.blockClick();setMenu(true);}}}
    onKeyDown={event=>{if(row.playlist&&(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')){event.preventDefault();setMenu(true);}}}
    onClick={event=>{if(gesture.current?.consumeClick()){event.preventDefault();event.stopPropagation();}else row.open();}} aria-label={`Mở ${row.kind==='album'?'album':'playlist'}: ${row.title}`}>
    {fullCover?<>
      {(primaryCover||(cover?.key===row.key?cover.url:undefined))&&<img className="playlist-generated-artwork" src={primaryCover||(cover?.key===row.key?cover.url:undefined)} alt="" loading="lazy" onLoad={coverTitleColors?event=>{const tone=sampleCoverTitleTone(event.currentTarget);setSampledTitle({url:shownCover!,tone});}:undefined} onError={()=>{if(primaryCover)setFailedImage(primaryCover);}}/>}
      {row.kind==='album'&&<AlbumMotionCover artist={row.artist} title={row.title}/>}
      <span className="loved-album-backdrop" aria-hidden="true" style={{backgroundImage:`url(${JSON.stringify(primaryCover||(cover?.key===row.key?cover.url:undefined)||'')})`}}/>
      <ArtworkRank className={row.kind==='playlist'?'playlist-artwork-rank':undefined} rank={row.rank} change={row.change} comparison={row.comparison}/>
      <strong className="playlist-tile-name collection-title-with-shuffle"><span className={coverTitleColors?"playlist-name-color":undefined} style={coverTitleColors?{color:coverTitleColor(titleTone)}:undefined}>{row.kind==='playlist'?<PlaylistName playlistId={row.playlist?.id} name={row.title} showModeMarks={false}/>:row.title}</span>{row.kind==='album'&&<RandomShuffleMark item={{kind:'album',title:row.title,artist:row.artist}}/>}</strong>
      <div className="playlist-rank-meta"><MusicMetadata items={row.metadata.filter(item=>item.title!=='Thêm vào thư viện'&&item.title!=='Nghệ sĩ')} afterTrackCount={row.kind==='playlist'?<PlaylistModeMarks playlistId={row.playlist?.id} name={row.title} className="metadata-mode-marks"/>:undefined}/></div>
    </>:<>    <span className="recently-added-cover" style={playlistTileToneStyle(row.key)}><Thumb ini={ini(row.title)} label="" img={primaryCover||(cover?.key===row.key?cover.url:undefined)} size={160} onImageError={()=>{if(primaryCover)setFailedImage(primaryCover);}}/><ArtworkRank className={row.kind==='playlist'?'playlist-artwork-rank':undefined} rank={row.rank} change={row.change} comparison={row.comparison}/></span>
    <strong className="collection-title-with-shuffle"><span>{row.kind==='playlist'?<PlaylistName playlistId={row.playlist?.id} name={row.title} showModeMarks={false}/>:row.title}</span>{row.kind==='album'&&<RandomShuffleMark item={{kind:row.kind,title:row.title,artist:row.artist,id:row.playlist?.id}}/>}</strong><MusicMetadata items={row.metadata} afterTrackCount={row.kind==='playlist'?<PlaylistModeMarks playlistId={row.playlist?.id} name={row.title} className="metadata-mode-marks"/>:undefined}/></>}

  </button>;
  return row.kind==='album'?<ShortcutTarget entity={albumShortcut({title:row.title,artist:row.artist,img:primaryCover||(cover?.key===row.key?cover.url:undefined),onTap:row.open})}>{tile}</ShortcutTarget>:<>{tile}{menu&&row.playlist&&<PlaylistShortcutSheet library={vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary} canBack={false} playlist={row.playlist} artwork={vm?.playlistArtwork||{}} excludedIds={dislikedPersistentIds(vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary||[])} c={c} back={()=>setMenu(false)} close={()=>setMenu(false)}/>}</>;
}
function collectionTileRows({snapshot,artwork,playlistArtwork,library,c,vm,playlistFirstSeen={}}:{vm?:VM;snapshot:PlaylistSnapshot;artwork:NewArtwork;playlistArtwork:Record<string,string>;library:any[];c:Ctx;playlistFirstSeen?:Record<string,number>}):RecentlyAddedItem[] {
  const albums=new Map<string,RecentlyAddedAlbum>();
  // The verified playlist roster is available before the paged library mirror
  // on both native shells. Its tracks already carry MediaPlayer's dateAdded,
  // so use them for first paint instead of leaving this tab empty for several
  // seconds. The richer library rows that arrive later remain additive.
  const snapshotLibrary=Object.entries(snapshot.tracks).map(([id,track])=>({
    ...track,id,apple_pid:track.persistentId,album_artist:track.albumArtist,
    date_added:track.dateAdded,in_library:track.inLibrary===false?0:1,
  }));
  for(const track of [...snapshotLibrary,...library]){
    if(track.in_library===0||!track.album)continue;
    const artist=String(track.album_artist || track.albumArtist || track.artist || '').trim();
    const title=canonicalAlbum(artist,String(track.album));
    const added=moment(track.date_added || track.dateAdded);
    if(!artist||!title||!added)continue;
    const key=JSON.stringify([artist,title]),ak=`${artist}\u001f${title}`;
    const current=albums.get(key);
    const image=artwork.albums?.[ak] || artwork.tracks?.[track.id || track.tid || ''] || track.image || track.img;
    const member=String(track.apple_pid || track.persistentId || track.id || track.tid || `${track.title || ''}\u001f${track.disc || 1}\u001f${track.trackNumber || track.track_number || ''}`);
    const disc=Math.max(1,Number(track.disc || track.discNumber)||1),trackCount=Math.max(0,Number(track.trackCount || track.track_count)||0);
    const year=Math.max(0,Number(track.year)||Number(String(track.releaseDate || track.release_date || '').slice(0,4))||0);
    const lastPlayed=moment(track.last_played || track.lastPlayed);
    const stats=current?.albumStats || {members:new Set<string>(),discTracks:new Map<number,number>(),year:0,addedAt:0,lastPlayed:0};
    stats.members.add(member);
    if(trackCount)stats.discTracks.set(disc,Math.max(stats.discTracks.get(disc)||0,trackCount));
    stats.year=stats.year?Math.min(stats.year,year||stats.year):year;
    stats.addedAt=stats.addedAt?Math.min(stats.addedAt,added):added;
    stats.lastPlayed=Math.max(stats.lastPlayed,lastPlayed);
    if(!current)albums.set(key,{kind:'album',key,title,artist,metadata:[],image,added,open:()=>c.go('album',albumId(artist,title)),albumStats:stats});
    else {
      if(added>current.added)current.added=added;
      if(!current.image&&image)current.image=image;
    }
  }
  for(const album of albums.values()){
    const stats=album.albumStats,totalTracks=Math.max(stats.members.size,[...stats.discTracks.values()].reduce((sum,value)=>sum+value,0));
    const metadata=collectionMetadata({year:stats.year,added:stats.addedAt/1000,lastPlayed:stats.lastPlayed>0?stats.lastPlayed/1000:undefined,totalTracks},vnToday(),true,stats.members.size);
    const order=new Map([['Số bài đã nghe trong kỳ / tổng số track của album theo thư viện Apple Music',0],['Năm phát hành',1],['Thêm vào thư viện',2],['Lần nghe cuối',3]]);
    album.lastPlayed=stats.lastPlayed;
    album.metadata=metadata.sort((a,b)=>(order.get(a.title)??9)-(order.get(b.title)??9));
  }
  const playlistRanks=new Map(buildPlaylistRankRows(snapshot,library.length?library:snapshotLibrary,Infinity,readPlaylistRankExcludes()).map(row=>[row.id,row]));
  for(const album of albums.values()){const badge=vm?.currentAlbumBadges?.[`${album.artist}\u001f${album.title}`];Object.assign(album,{rank:badge?.allTimeRank,change:badge?.allTimeChange,comparison:badge?.allTimeComparison});}
  const playlistMetadataById=new Map(buildPlaylistMetaRows(snapshot,library.length?library:snapshotLibrary).map(row=>[row.id,row]));
  const playlists=snapshot.playlists.filter(playlist=>!/^_{1,2}best albums?$/i.test(playlist.name.trim())).flatMap(playlist=>{
    const added=playlistFirstSeen[playlist.id] || 0;
    const first=playlist.items.map(id=>snapshot.tracks[id]).find(Boolean);
    const image=fixedPlaylistCover(playlist) || playlistArtwork[playlist.id] || (first?newTrackImage({id:playlist.items[0],track:first},artwork,playlistArtwork):'');
    const stats=playlistMetadataById.get(playlist.id);
    const count=stats?.metadata.find(item=>item.title==='Số bài') || {title:'Số bài',text:`${vn(playlist.items.length)}♪`,tone:'gray' as const};
    const lastPlayed=stats?.metadata.find(item=>item.title==='Lần nghe cuối');
    const badge=playlistRanks.get(playlist.id);
    return [{rank:badge?.allTimeRank,change:badge?.change,comparison:badge?.comparison,playlist,kind:'playlist' as const,key:`playlist:${playlist.id}`,title:playlist.name,metadata:[count,...(lastPlayed?[lastPlayed]:[])],image,added,open:()=>c.go('playlist',playlist.id)}];
  });
  return [...albums.values(),...playlists];
}
function RecentlyAddedDashboard({snapshot,artwork,playlistArtwork,library,c,vm}:{vm?:VM;snapshot:PlaylistSnapshot;artwork:NewArtwork;playlistArtwork:Record<string,string>;library:any[];c:Ctx}) {
  useSyncExternalStore(subscribePlaylistCovers,playlistCoverSnapshot,playlistCoverSnapshot);
  const [playlistFirstSeen,setPlaylistFirstSeen]=useState<Record<string,number>>({});
  useEffect(()=>setPlaylistFirstSeen(rememberPlaylistFirstSeen(snapshot.playlists)),[snapshot]);
  const collectionRows=collectionTileRows({snapshot,artwork,playlistArtwork,library,c,vm,playlistFirstSeen});
  const cutoff=new Date();cutoff.setMonth(cutoff.getMonth()-3);
  const rows=collectionRows.filter(row=>row.added>=cutoff.getTime()).sort((a,b)=>b.added-a.added).slice(0,36);
  return <section className="recently-added-section" aria-label="Mới thêm">
    <h2 className="sec">Đã thêm gần đây</h2>
    <div className="recently-added-grid">{rows.map(row=><RecentlyAddedTile key={row.key} row={row} c={c} vm={vm}/>)}</div>
  </section>;
}
export function useFavoriteAlbumTiles(snapshot:PlaylistSnapshot|null,vm:VM,c:Ctx):RecentlyAddedItem[]{
  const favorites=useSyncExternalStore(subscribeAlbumFavorites,albumFavoritesSnapshot,albumFavoritesSnapshot);
  useEffect(()=>{void syncAlbumFavorites();},[]);
  const collections=snapshot?collectionTileRows({snapshot,artwork:vm.artwork||{},playlistArtwork:vm.playlistArtwork||{},library:vm.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm.playlistLibrary||[],c,vm}):[];
  return favorites.filter(f=>f.value).map(fav=>collections.find(row=>row.kind==='album'&&row.artist?.toLowerCase()===fav.artist.toLowerCase()&&canonicalAlbum(fav.artist,row.title)===canonicalAlbum(fav.artist,fav.title))||{kind:'album',key:JSON.stringify(['fav',fav.artist,fav.title]),title:fav.title,artist:fav.artist,image:fav.image,metadata:[],added:fav.updatedAt,lastPlayed:0,open:()=>c.go('album',albumId(fav.artist,fav.title))});
}
const foldText=(value:string)=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
function SavedSourceTabs({value,items,onChange}:{value:string;items:string[][];onChange:(value:string)=>void}) {
  const [selected,setSelected]=useState(value);
  const pending=useRef<ReturnType<typeof setTimeout>>();
  const frame=useRef<number>();
  useEffect(()=>setSelected(value),[value]);
  useEffect(()=>()=>{clearTimeout(pending.current);if(frame.current!==undefined)cancelAnimationFrame(frame.current);},[]);
  const choose=(id:string)=>{
    setSelected(id);
    clearTimeout(pending.current);if(frame.current!==undefined)cancelAnimationFrame(frame.current);
    // Paint the pressed tab before rebuilding collection metadata and lists.
    frame.current=requestAnimationFrame(()=>{pending.current=setTimeout(()=>onChange(id),0);});
  };
  return <div className="settings-tabs saved-source-tabs" role="tablist" aria-label="Nhóm Saved">{items.map(([id,label])=><button key={id} type="button" role="tab" aria-selected={selected===id} className={selected===id?'on':''} onClick={()=>choose(id)}>{label.replace(/ \d+$/,'')}{/ \d+$/.test(label)&&<> <span className="saved-tab-count num">{label.match(/\d+$/)?.[0]}</span></>}</button>)}</div>;
}

export function ReleasesScreen({ c,vm }: { c: Ctx;vm?:VM }) {
  const feed = useSyncExternalStore(subscribeReleases, releaseSnapshot);
  const listeningPlans=useSyncExternalStore(subscribeListeningPlan,listeningPlanSnapshot,listeningPlanSnapshot);
  const savedRows = useSyncExternalStore(subscribeSavedReleases, savedReleaseAlbums);
  const savedExclusions = useSyncExternalStore(subscribeSavedReleases, savedReleaseExclusions);
  const [playlistSnapshot,setPlaylistSnapshot]=useState<PlaylistSnapshot|null>(null);
  const standaloneSaved=c.screen==='savedReleases';
  const savedSource=c.p.savedReleaseSource==='favorites'?'recentAdded':c.p.savedReleaseSource || (standaloneSaved?'recentAdded':'all');
  const setSavedSource=(savedReleaseSource:typeof savedSource)=>c.set(()=>({savedReleaseSource}));
  const mode=standaloneSaved?'saved':(['recommend','saved'].includes(c.p.releaseMode)?'recent':c.p.releaseMode), query=c.p.q;
  const effectiveQuery=standaloneSaved?'':query;
  const setMode=(releaseMode:string)=>c.set(()=>({releaseMode}));
  const setQuery=(q:string)=>c.set(()=>({q}));
  useEffect(()=>{void openReleases();}, []);
  useEffect(()=>{
    let active=true;
    const refresh=()=>void loadPlaylistSnapshot().then(snapshot=>{if(active)setPlaylistSnapshot(snapshot);}).catch(()=>{if(active)setPlaylistSnapshot(null);});
    refresh();window.addEventListener(PLAYLIST_SNAPSHOT_EVENT,refresh);
    return()=>{active=false;window.removeEventListener(PLAYLIST_SNAPSHOT_EVENT,refresh);};
  },[]);
  const today = vnDate(), fold = foldText;
  const uncertain = feed.rows.filter(r=>releasePhase(r.date,today)==='unknown').length;
  const scanLabel = releaseScanLabel(feed.scan);
  const playlistRecommendRows=recommendedPlaylistAlbums(playlistSnapshot);
  const newPlaylists=(playlistSnapshot?.playlists || []).filter(isNewPlaylistFolder).sort((a,b)=>a.name.localeCompare(b.name,'vi',{numeric:true,sensitivity:'base'}));
  const notExcluded=(release:Release)=>!savedExclusions.includes(releaseIdentity(release));
  const releaseYear=(release:Release)=>Number((release.date || '').slice(0,4)) || Infinity;
  const sortSaved=(items:Release[])=>[...items].sort((a,b)=>releaseYear(a)-releaseYear(b) || a.artist.localeCompare(b.artist,'vi',{numeric:true,sensitivity:'base'}) || a.title.localeCompare(b.title,'vi',{numeric:true,sensitivity:'base'}));
  const visibleSavedRows=savedRows.filter(notExcluded);
  const savedRecentRows=visibleSavedRows.filter(row=>(row.savedSource || 'other')==='recent');
  const visiblePlaylistRecommendRows=playlistRecommendRows.filter(notExcluded);
  const savedPlaylistRecommendRows=uniqueReleases([...visiblePlaylistRecommendRows,...visibleSavedRows.filter(row=>(row.savedSource || 'other')==='playlistRecommend')]);
  const showListeningPlan=mode==='saved'&&savedSource==='other';
  const planCollections=new Map<string,RecentlyAddedItem>();
  for(const release of visibleSavedRows.filter(row=>(row.savedSource||'other')==='other')){
    const key=listeningPlanKey({kind:'album',artist:release.artist,title:release.title});
    planCollections.set(key,{kind:'album',key,title:release.title,artist:release.artist,image:release.cover,
      metadata:[{title:'Nghệ sĩ',text:release.artist,tone:'gray'}],added:moment(release.savedAt),open:()=>c.go('album',albumId(release.artist,release.title))});
  }
  for(const item of listeningPlans.filter(row=>row.kind!=='song')){
    const key=listeningPlanKey(item);if(planCollections.has(key))continue;
    const playlist=item.kind==='playlist'?playlistSnapshot?.playlists.find(row=>row.id===item.id):undefined;
    planCollections.set(key,{kind:item.kind as 'album'|'playlist',key,playlist,title:playlist?.name||item.title,artist:item.artist,
      image:(playlist?fixedPlaylistCover(playlist)||vm?.playlistArtwork?.[playlist.id]:undefined)||item.image,
      metadata:playlist?[{title:'Số bài',text:`${playlist.items.length}♪`,tone:'gray'}]:item.artist?[{title:'Nghệ sĩ',text:item.artist,tone:'gray'}]:[],
      added:moment(item.addedAt),open:()=>{if(item.kind==='playlist'&&item.id)c.go('playlist',item.id);else c.go('album',albumId(item.artist,item.title));}});
  }
  if(showListeningPlan&&playlistSnapshot){
    const collectionRows=collectionTileRows({snapshot:playlistSnapshot,artwork:vm?.artwork||{},playlistArtwork:vm?.playlistArtwork||{},library:vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary||[],c,vm});
    const metadataByKey=new Map(collectionRows.map(row=>[listeningPlanKey({kind:row.kind,id:row.playlist?.id,title:row.title,artist:row.artist}),row]));
    for(const [key,row] of planCollections){
      const match=metadataByKey.get(key);
      if(match)planCollections.set(key,{...row,metadata:match.metadata,image:match.image||row.image,rank:match.rank,change:match.change,comparison:match.comparison});
    }
  }
  const planCount=listeningPlans.filter(row=>row.kind==='song').length+planCollections.size;
  const planCollectionRows=[...planCollections.values()].filter(row=>fold(row.title+' '+(row.artist||'')).includes(fold(effectiveQuery.trim()))).sort((a,b)=>b.added-a.added);
  const savedCounts=visibleSavedRows.reduce<Record<SavedReleaseSource,number>>((acc,row)=>{
    const source=row.savedSource || 'other';
    if(source!=='playlistRecommend')acc[source]=(acc[source]||0)+1;
    return acc;
  },{other:0,recommend:0,playlistRecommend:savedPlaylistRecommendRows.length,recent:0,upcoming:0});
  const savedAllRows=uniqueReleases([...visibleSavedRows,...visiblePlaylistRecommendRows]);
  const showNewPlaylists=mode==='saved'&&savedSource==='newPlaylists';
  const showRecentAdded=mode==='saved'&&savedSource==='recentAdded';
  const savedFilteredRows=sortSaved(savedSource==='all'?savedAllRows:savedSource==='playlistRecommend'?savedPlaylistRecommendRows:savedSource==='newPlaylists'||savedSource==='recentAdded'?[]:visibleSavedRows.filter(row=>savedSource==='upcoming'?['upcoming','recent'].includes(row.savedSource||'other'):(row.savedSource || 'other')===savedSource));
  const savedSourceLabel=savedSource==='recentAdded'?'Mới thêm':savedSource==='newPlaylists'?'Nghe sau':savedSourceName(savedSource);
  const savedSourceOf=(release:Release):SavedReleaseSource=>{
    const stored=(release as typeof savedRows[number]).savedSource;
    if(stored)return stored;
    return playlistRecommendRows.some(row=>releaseIdentity(row)===releaseIdentity(release))?'playlistRecommend':'other';
  };
  const all = mode==='saved' ? savedFilteredRows : feed.rows.filter(r=>releaseInWindow(r.date,mode,today,feed.recentDays));
  const rows = all.filter(r=>fold(r.title+' '+r.artist).includes(fold(effectiveQuery.trim())));
  if(mode!=='saved')rows.sort((a,b)=>(mode==='recent' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)) || a.artist.localeCompare(b.artist));
  const groups = new Map<string, Release[]>();
  rows.forEach(r=>{const group=mode==='saved'?(showListeningPlan?'Album đã Saved':savedSourceLabel):releaseGroup(r.date,mode,today);groups.set(group,[...(groups.get(group)||[]),r]);});
  return <div className="releases-page">
    {!standaloneSaved && <div className="release-tabs" role="tablist" aria-label="Lịch phát hành">
      {[['recent','Mới phát hành'],['upcoming','Sắp ra mắt'],['settings','⚙']].map(([id,label])=><button key={id} role="tab" aria-selected={mode===id} aria-label={id==='settings'?'Cài đặt':undefined} aria-description={id==='settings'?'Cài đặt':undefined} className={['release-tab-button',id==='settings'?'icon-tab':'',mode===id?'on':''].filter(Boolean).join(' ')} onClick={()=>setMode(id)}>{label}</button>)}
    </div>}
    {mode==='settings' ? <div className="release-tools"><ReleaseExclusionSettings embedded /></div> : mode==='recommend' ? <RecommendedAlbums c={c}/> : <>
      <div className={'release-tools'+(standaloneSaved?' saved-release-tools':'')}>
        {!standaloneSaved&&<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder={showNewPlaylists?'Tìm playlist':'Tìm album, nghệ sĩ'} aria-label={showNewPlaylists?'Tìm playlist':'Tìm album, nghệ sĩ'} />}
        {mode==='saved' && (standaloneSaved?<SavedSourceTabs value={savedSource} onChange={id=>setSavedSource(id as typeof savedSource)} items={[
          ['recentAdded','Mới thêm'],
          ['other',`Muốn nghe ${planCount}`],
          ['newPlaylists','Nghe sau'],
          ['upcoming',`Mới ra ${savedCounts.upcoming+savedCounts.recent}`],
        ]}/>:<Chips compact style={{padding:'8px 0 0'}} items={[
          {label:'Mới thêm',active:savedSource==='recentAdded',onTap:()=>setSavedSource('recentAdded')},
          {label:`Muốn nghe ${planCount}`,active:savedSource==='other',onTap:()=>setSavedSource('other')},
          {label:'Nghe sau',active:savedSource==='newPlaylists',onTap:()=>setSavedSource('newPlaylists')},
          {label:`Mới ra ${savedCounts.upcoming+savedCounts.recent}`,active:savedSource==='upcoming',onTap:()=>setSavedSource('upcoming')},
        ]}/>)}
        {!standaloneSaved&&<div className="release-status t3" role="status">{mode==='saved' ? `Saved · ${savedSourceLabel}` : mode==='recent' ? `${feed.recentDays} ngày gần đây` : '12 tháng tới'} · {showNewPlaylists?`${newPlaylists.length} playlist nguồn`:`${all.length} bản phát hành`}
          {mode!=='saved' && feed.total>0 && <span> · Server {feed.checked}/{feed.total} nghệ sĩ</span>}
          {mode!=='saved' && scanLabel && <span> · {scanLabel}</span>}
        </div>}
        {mode!=='saved' && feed.error && <div className="release-actions"><Retry compact error={feed.error} onRetry={()=>void loadReleases()} /></div>}
      </div>
      {showListeningPlan&&<ListeningPlanPanel c={c} vm={vm}>
        {!!planCollectionRows.length&&<section className="recently-added-section" aria-label="Album và playlist muốn nghe"><h2 className="sec">Album và playlist <span className="t3">{planCollectionRows.length}</span></h2><div className="recently-added-grid">{planCollectionRows.map(row=><RecentlyAddedTile key={row.key} row={row} c={c} vm={vm}/>)}</div></section>}
      </ListeningPlanPanel>}
      {showRecentAdded&&playlistSnapshot?<RecentlyAddedDashboard vm={vm} snapshot={playlistSnapshot} artwork={vm?.artwork || {}} playlistArtwork={vm?.playlistArtwork || {}} library={vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary || []} c={c}/>:showNewPlaylists&&playlistSnapshot?<SavedNewDashboard rows={newPlaylists} snapshot={playlistSnapshot} artwork={vm?.artwork || {}} playlistArtwork={vm?.playlistArtwork || {}} c={c} query={effectiveQuery} library={vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary || []} newAlbums={savedRecentRows}/>: showListeningPlan?null:[...groups].map(([label,items])=><section key={label}><h2 className="sec">{label}</h2><div className={'release-grid'+(mode==='saved'?' saved-release-grid':mode==='recent'?' recent-release-grid':'')}>{items.map(r=>{
        const source=mode==='saved'?savedSourceOf(r):mode==='recent'?'recent':'upcoming';
        const shownRelease=source==='playlistRecommend'?{...r,owned:false}:r;
        return <ReleaseCard key={r.id} release={shownRelease} c={c} saved={isReleaseSaved(r)} savedSource={source} sourceBadge={mode==='saved'?savedSourceName(source):undefined} actions={mode==='saved'?[{label:'Exclude',symbol:'×',onRun:()=>{setSavedReleaseExcluded(r,true);c.ptoast('Đã ẩn album khỏi Saved.');}}]:undefined}/>;
      })}</div></section>)}
      {showNewPlaylists&&playlistSnapshot&&!newPlaylists.length&&<div className="card pad release-empty"><div className="release-empty-icon" aria-hidden="true">♫</div><strong>Folder NEW chưa có playlist</strong><p className="t2">Playlist trong folder NEW sẽ xuất hiện tại đây.</p></div>}
      {!showListeningPlan&&!showRecentAdded&&!showNewPlaylists&&!rows.length && <div className="card pad release-empty"><div className="release-empty-icon" aria-hidden="true">♫</div>
        <strong>{mode==='saved' && !query ? 'Chưa có album Saved' : feed.busy ? 'Đang tải dữ liệu đã lưu…' : query ? 'Không có kết quả phù hợp' : 'Chưa tìm thấy bản phát hành'}</strong>
        <p className="t2">{query ? 'Thử tên album hoặc nghệ sĩ khác.' : mode==='saved' ? 'Long press một album ở bất kỳ đâu rồi chọn Saved để giữ lại vĩnh viễn.' : 'Lịch chỉ hiện các bản phát hành có dữ liệu từ nguồn, thuộc nghệ sĩ trong thư viện đã nghe trên 30 phút hoặc có bài Melodeath metal.'}</p>
      </div>}
    </>}
    {!showListeningPlan&&!showRecentAdded&&!showNewPlaylists&&<p className="release-footer t3">Nguồn lịch/gợi ý: <a href="https://musicbrainz.org" target="_blank" rel="noreferrer">MusicBrainz ↗</a> · <a href="https://bandcamp.com" target="_blank" rel="noreferrer">Bandcamp ↗</a> · Ảnh: Bandcamp / Cover Art Archive.<br/>
      Chạm bìa hoặc tên album để xem album. Chạm bìa lớn trong trang album để chia sẻ liên kết Apple Music.<br/>
      Lịch có thể chưa đầy đủ; ngày phát hành có thể thay đổi. Server quét lúc 07:30 mỗi ngày; app chỉ đọc danh sách đã lưu.
      {uncertain>0 && <span> {uncertain} mục mới có tháng/năm, chưa đủ thông tin để xếp lịch.</span>}
      {feed.unverified>0 && <span> Một số kết quả chưa xác minh đúng nghệ sĩ nên chưa hiển thị.</span>}
    </p>}
  </div>;
}
