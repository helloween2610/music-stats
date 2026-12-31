import {CurrentStreakBadge} from '@/components/current-streak-badge';
import {ListeningMilestonesSection} from '@/components/listening-milestones';
import {MemoryAnchorEditorModal} from '@/components/memory-anchors-view';
import {useAlbumEraMilestones} from '@/components/era-milestone-footer';
import {EntityRelatedPlaylists} from './playlists';
import {MAC_DESKTOP} from '@/config';
import {DetailSongScroll} from '@/components/detail-song-scroll';
import {useAlbumStreams} from '@/components/album-streams';
import {NativeArtworkThumb} from '@/components/native-artwork-thumb';
import { LASTFM_ENABLED } from "@/lib/lastfm-policy";
import { LastfmScrobbleRefreshButton, LastfmTrackMetrics } from '@/components/lastfm-track-metrics';
import { isArchivedSong, isDislikedSong, nativeDislikeState } from '@/lib/song-visibility';
import { ShortcutTarget, albumShortcut, artistShortcut } from '@/components/shortcuts';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { DiscoveryError, loadAlbumTracks, loadAppleAlbumTracks, loadSimilarAlbums, vnDate, type AlbumCatalog, type SimilarAlbum } from '@/lib/discovery';
import { albumId, mergeAlbumTracks, unreleasedTrack } from '@/lib/albums';
import { durationLabel, durationTone, releaseTone, trackMetadata } from '@/lib/metadata';
import { ini } from '@/lib/fmt';
import { Ctx, VM } from '@/vm';
import { AppleMusicArtwork } from '@/components/apple-music-artwork';
import { compactPlays, LastPlayedText, MusicMetadata } from '@/components/music-metadata';
import { EmptyState, SampleChip, Thumb } from '@/components/ui';
import { SongListRow } from './main';
import { ArtworkRank } from '@/components/artwork-rank';
import { useRankAttribution } from '@/components/rank-attribution-sheet';
import { exactNativeLibraryTrack, getLocalLibrary, localLibraryMembershipReady, nativeLibraryTrackMatcher, ensureLocalLibrary, subscribeLocalLibrary, trackCloudItemState, type LocalLibraryTrack } from '@/lib/local-library';
import { readInterfacePreferences, subscribeInterfacePreferences, type AlbumDetailSectionId } from '@/lib/interface-preferences';
import { ListSectionScope, sortSectionRows } from '@/lib/list-display';
import { AlbumGrid } from '@/components/album-grid';
import { latestLastPlayed } from '@/lib/last-played';
import { latestNativeCompletedPlayAt, nativeCompletedPlayRevision, subscribeNativeCompletedPlays } from '@/lib/native-play-sync';
import { albumHeroArtworkUrl } from '@/lib/artwork-resolution';

export const ALBUM_ARTWORK_RECENT_WINDOW_MS=3*24*60*60*1000;

function SimilarAlbumsSection(props: Parameters<typeof EnabledSimilarAlbumsSection>[0]) {
  return LASTFM_ENABLED ? <EnabledSimilarAlbumsSection {...props}/> : null;
}
function EnabledSimilarAlbumsSection({ album, c }: { album: any; c: Ctx }) {
  const [albums, setAlbums] = useState<SimilarAlbum[] | null>(null), [error, setError] = useState<DiscoveryError | null>(null), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!album?.artist || !album?.title) return;
    const controller = new AbortController();
    setError(null); setAlbums(null);
    loadSimilarAlbums(album.artist, album.title, controller.signal)
      .then(result => { if (!controller.signal.aborted) setAlbums(result); })
      .catch(e => { if (!controller.signal.aborted) setError(e instanceof DiscoveryError ? e : new DiscoveryError('Chưa tải được album tương tự.')); });
    return () => controller.abort();
  }, [album?.artist, album?.title, attempt]);
  const openLocal = (r: SimilarAlbum) => c.go('album', albumId(r.artist, r.title));
  return <section className="similar-section" aria-label="Album tương tự">
    <div className="sec">Album tương tự <span className="t3" style={{fontSize:'var(--type-caption, 11px)',fontWeight:400}}>· Last.fm</span></div>
    <div className="card">
      {error ? <div className="pad discovery-error" role="status"><p>{error.message}</p><button type="button" className="discovery-action" onClick={() => setAttempt(n => n + 1)}>Thử lại</button></div>
        : !albums ? <p className="pad t3" role="status">Đang tìm album tương tự…</p>
        : !albums.length ? <p className="pad t2">Last.fm chưa có gợi ý album tương tự.</p>
        : albums.slice(0, 8).map(r => <AppleMusicArtwork key={r.url} className="row song-row similar-track" query={{kind:'album',artist:r.artist,title:r.title}} notify={c.ptoast} lazy onTap={() => openLocal(r)}>
          <div className="song-artwork"><Thumb ini={ini(r.title)} img={r.image} size={46}/></div>
          <div className="song-copy">
            <div className="sub13 ell tone-gray">{r.artist}</div>
            <div className="song-title-line"><span className="album-name-link acc ell">{r.title}</span></div>
          </div>
          <div className="song-metrics num"><strong>{Math.round(r.match * 100)}%</strong><span className="t3">match</span></div>
        </AppleMusicArtwork>)}
    </div>
  </section>;
}

function AlbumTrackLastPlayed({ items }: { items?: any[] }) {
  const lastPlayed=items?.find(item=>item.title==='Lần nghe cuối');
  return <div className="song-metrics num artist-last-played"><span style={lastPlayed?.color?{color:lastPlayed.color}:undefined}>{lastPlayed?.text ? <LastPlayedText text={lastPlayed.text}/> : '—'}</span></div>;
}

export function albumHeroMetadata(items:any[]=[]):any[] {
  const priority=(item:any)=>/^Số bài\b/.test(String(item?.title||''))?0:/^(?:Năm|Ngày) phát hành$/.test(String(item?.title||''))?1:2;
  return items.map((item,index)=>({item,index})).sort((left,right)=>priority(left.item)-priority(right.item)||left.index-right.index).map(entry=>entry.item);
}

function ArtistAlbumsSection({albums,artist,placement}:{albums?:any[];artist?:string;placement:'desktop'|'mobile'}) {
  if(!albums?.length)return null;
  return <ListSectionScope sectionKey="details.artist.albums"><section className={`album-artist-albums album-artist-albums-${placement}`} aria-label={`Album của ${artist || 'cùng nghệ sĩ'}`}>
    <div className="sec">Albums khác của {artist || 'Artist'}</div>
    <AlbumGrid albums={albums} hideArtist variant="standard"/>
  </section></ListSectionScope>;
}

export function albumNativeMembership(track:any,native:LocalLibraryTrack|undefined,membershipReady:boolean) {
  const persistentId=native?.apple_pid || native?.persistentId;
  const isCloudItem=trackCloudItemState(native) ?? trackCloudItemState(track);
  const positivelyLocal=!!native || track.in_library===1 || track.inLibrary===true || track.gone===false;
  return {
    ...track,
    applePid:persistentId || track.applePid,
    apple_pid:persistentId || track.apple_pid,
    persistentId:persistentId || track.persistentId,
    disliked:native ? nativeDislikeState(native,track) : track.disliked,
    ...(isCloudItem===undefined?{}:{isCloudItem}),
    library_metadata:native?.library_metadata ?? track.library_metadata,
    gone:positivelyLocal ? false : membershipReady ? track.gone : undefined,
    in_library:native ? 1 : track.in_library,
    inLibrary:native ? true : track.inLibrary,
  };
}

export function albumTrackCanPlay(local:any,item:{persistentId?:string;storeId?:string;artist?:string;title?:string}) {
  return local?.gone!==true && !!(item.persistentId || item.storeId || item.artist&&item.title);
}

export function AlbumScreen({vm,c}:{vm:VM;c:Ctx}) {
  const interfacePreferences=useSyncExternalStore(subscribeInterfacePreferences,readInterfacePreferences,readInterfacePreferences);
  const albumSections=interfacePreferences.details.album;
  const detailStyle=(id:AlbumDetailSectionId)=>({order:albumSections.findIndex(section=>section.id===id),display:interfacePreferences.version===3&&albumSections.find(section=>section.id===id)?.visible===false?'none':undefined});
  const album=vm.album;
  const albumEraMilestones=useAlbumEraMilestones(album?.artist,album?.title,c);
  const streams=useAlbumStreams(album?.artist || '',album?.title || '',c.ptoast);
  useSyncExternalStore(subscribeNativeCompletedPlays,nativeCompletedPlayRevision,nativeCompletedPlayRevision);
  const identity=JSON.stringify([album?.artist,album?.title,album?.releaseId]);
  const nativeLibrary=useSyncExternalStore(subscribeLocalLibrary,getLocalLibrary,getLocalLibrary);
  // Only the terminal paged SQLite mirror is complete enough for negative
  // membership. `/library-local` remains a positive-only metadata overlay.
  const nativeLibraryReady=vm.libraryMembershipReady===true || localLibraryMembershipReady();
  const [catalog,setCatalog]=useState<{identity:string;data:AlbumCatalog|null}|null>(null);
  const [loadRequested,setLoadRequested]=useState(false);
  const [memoryOpen,setMemoryOpen]=useState(false);
  const [error,setError]=useState(''), [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    setCatalog(null);
    setError('');
    setLoadRequested(c.p.albumFullId===c.id);
  },[identity,c.p.albumFullId,c.id]);
  useEffect(()=>{
    void ensureLocalLibrary().catch(()=>{});
  },[identity]);
  useEffect(()=>{
    if(!album || !loadRequested)return;
    const controller=new AbortController();
    setError('');setCatalog(null);
    const appleReleaseId=String(album.releaseId || '').startsWith('itunes:') ? album.releaseId : undefined;
    const request=loadAppleAlbumTracks(album.artist,album.title,appleReleaseId,controller.signal)
      .catch(()=>null)
      .then(data=>data?.status==='found'&&data.tracks.length
        ? {...data,source:'Apple Music',sourceUrl:data.sourceUrl || ''} as AlbumCatalog
        : loadAlbumTracks(album.artist,album.title,album.releaseId,controller.signal));
    request.then(data=>{
      if(!controller.signal.aborted)setCatalog({identity,data});
    }).catch(e=>{if(!controller.signal.aborted)setError(e.message || 'Chưa tải được danh sách bài hát.');});
    return ()=>controller.abort();
  },[identity,attempt,loadRequested]);
  const current=catalog?.identity===identity ? catalog : null;
  const full=current?.data;
  const catalogYear=full?.tracks.map(track=>Number(track.releaseDate?.slice(0,4)) || 0).find(year=>year>=1000&&year<=9999);
  const headerMetadata=album?.metadata?.some((item:any)=>item.title==='Năm phát hành'||item.title==='Ngày phát hành') || !catalogYear
    ? album?.metadata || []
    : [{text:String(catalogYear),title:'Năm phát hành',tone:releaseTone(catalogYear)},...(album?.metadata || [])];
  // The compact hero reads as inventory first, then release context. Keep all
  // values and the remaining metadata order intact; only move the track
  // fraction immediately before the year/date.
  const headerDisplayMetadata=albumHeroMetadata(headerMetadata);
  const libraryCountLabel=String(album?.info?.find((item:any)=>item.k==='Trong thư viện')?.v || '');
  const libraryTrackCount=Number(libraryCountLabel.match(/\d+/)?.[0]) || 0;
  const totalTrackCount=Number(libraryCountLabel.match(/\/\s*(\d+)/)?.[1]) || 0;
  const albumAlreadyFull=!!full || (totalTrackCount>0&&libraryTrackCount>=totalTrackCount);
  const catalogPending=loadRequested&&!current&&!error;
  const today=vnDate();
  const matchNative=nativeLibraryTrackMatcher(nativeLibrary);
  const nativeTrack=(track:any)=>{
    const native=matchNative(track);
    const exactNative=exactNativeLibraryTrack(nativeLibrary,track);
    const merged={
      ...albumNativeMembership(track,native,nativeLibraryReady),
      img:track.img || album?.img,
      // The small bundled export is only a bootstrap. Until the complete
      // native query settles, absence cannot prove removal; an exact native
      // identity, when present, always restores current membership.
    };
    const last_played=latestLastPlayed(
      track.last_played, track.lastPlayed, exactNative?.last_played, (exactNative as any)?.lastPlayed,
      latestNativeCompletedPlayAt(merged),
    );
    return {...merged,last_played,lastPlayed:last_played,metadata:trackMetadata({...merged,last_played},today)};
  };
  const rows=(album ? full ? mergeAlbumTracks(full.tracks,album.songs) : album.songs.map((r:any)=>({...r,local:r})) : [])
    .map((row:any)=>{
      if(row.local)return {...row,local:nativeTrack(row.local)};
      const native=matchNative(row);
      if(!native)return row;
      return {...row,local:nativeTrack({
        ...native,
        tid:native.id,
        title:row.title || native.title,
        artist:native.artist || row.artist,
        album:native.album || album?.title,
        duration_s:native.duration_s || row.duration_s,
        year:native.year || row.year,
      })};
    })
    .filter((row:any)=>!isArchivedSong({title:row.title,album:album?.title})&&!isArchivedSong(row.local))
    .sort((a:any,b:any)=>{
      const discA=Number(a.disc || a.local?.disc) || 1;
      const discB=Number(b.disc || b.local?.disc) || 1;
      const trackA=Number(a.trackNumber || a.track || a.track_number || a.local?.trackNumber || a.local?.track || a.local?.track_number) || Number.MAX_SAFE_INTEGER;
      const trackB=Number(b.trackNumber || b.track || b.track_number || b.local?.trackNumber || b.local?.track || b.local?.track_number) || Number.MAX_SAFE_INTEGER;
      return discA-discB || trackA-trackB;
    });
  const albumCatalogIdentity=(row:any)=>{
    const storeId=full&&/^\d+$/.test(String(row.id || ''))?String(row.id):undefined;
    const release=String(album?.releaseId || '').match(/^itunes:([a-z]{2}):(\d+)$/i);
    const source=!release&&full?.sourceUrl ? String(full.sourceUrl).match(/^https:\/\/music\.apple\.com\/([a-z]{2})\/album\/[^/?#]+\/(\d+)/i) : undefined;
    const country=(release?.[1] || source?.[1])?.toLowerCase(), albumId=release?.[2] || source?.[2];
    return {storeId,catalogUrl:storeId&&country&&albumId
      ? `https://music.apple.com/${country}/album/${albumId}?i=${storeId}` : undefined};
  };
  const albumQueueItem=(row:any)=>({
    persistentId:row.local?.applePid || row.local?.apple_pid || row.local?.persistentId,
    // A numeric local stats track id is not an Apple catalog id. `row.id` is
    // only a store id when this row came from the complete Apple catalog.
    ...albumCatalogIdentity(row),
    artist:row.local?.artist || row.artist,
    title:row.local?.title || row.title,
    album:album?.title,
    year:String(row.local?.year || row.year || album?.year || ''),
    duration:Number(row.local?.duration_s || row.duration_s || row.local?.durationSeconds || row.durationSeconds) || undefined,
  });
  const queueableRow=(row:any)=>{
    const item=albumQueueItem(row);
    return albumTrackCanPlay(row.local,item);
  };
  const playableRows=rows.filter((row:any)=>queueableRow(row)&&!isDislikedSong(row.local));
  const albumQueueContext=(selected:any)=>{
    const selectedDisliked=isDislikedSong(selected.local);
    const queueRows=selectedDisliked
      ? rows.filter((row:any)=>queueableRow(row)&&(!isDislikedSong(row.local)||row===selected))
      : playableRows;
    return {kind:'section' as const,items:queueRows.map(albumQueueItem),index:queueRows.indexOf(selected),label:album?.title || 'Album'};
  };
  const lastfmTracks=rows.map((r:any)=>r.local
    ? {artist:r.local.artist || '',title:r.local.title || '',trackId:r.local.statsTrackId || r.local.tid}
    : {artist:r.artist || '',title:r.title || ''}).filter((r:any)=>r.artist && r.title);
  const displayRows=interfacePreferences.version===3?sortSectionRows(rows,interfacePreferences.sectionOverrides['details.album.tracks']):rows;
  const streamTrack=(r:any)=>({
    title:String(r.local?.title || r.title || '').replace(/\s+\d+\.\d+(?=\s*(?:\(|$))/g,'').trim(),
    artist:r.local?.artist || r.artist || album?.artist || '',album:album?.title || '',
    durationSeconds:Number(r.local?.duration_s || r.duration_s || r.local?.durationSeconds || r.durationSeconds) || 0,
    trackId:r.local?.statsTrackId || r.local?.tid,
    appleCatalogId:albumCatalogIdentity(r).storeId,
  });
  const liveLibraryCount=rows.filter((row:any)=>row.local&&!row.local.gone).length;
  const liveTotalCount=full?.tracks.length || totalTrackCount || rows.length;
  const albumInfo=(album.info || []).map((item:any)=>item.k==='Trong thư viện'
    ? {...item,v:nativeLibraryReady?`${liveLibraryCount}/${liveTotalCount}♪`:'Đang kiểm tra…'}
    : item);
  const albumActions=(<div className="album-heading-actions">
        <button type="button" className="playlist-streams-button" aria-label="Tạo ký ức cho album này" title="Tạo ký ức" onClick={()=>setMemoryOpen(true)}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20.2s-6.8-4.3-8.6-8.2C2.1 9.1 3.8 5.8 7 5.8c1.9 0 3.4 1 5 2.7 1.6-1.7 3.1-2.7 5-2.7 3.2 0 4.9 3.3 3.6 6.2-.5 1.1-1.3 2.2-2.2 3.2"/><path d="M17 15v6M14 18h6"/></svg></button>
        <button type="button" className={'playlist-streams-button'+(displayRows.some((r:any)=>streams.count(streamTrack(r))>=0)?' has-streams':'')} disabled={!displayRows.length} aria-label={streams.visible?'Hiện Last played':'Hiện Streams'} aria-pressed={streams.visible} aria-busy={!!streams.progress} onClick={()=>streams.toggle(displayRows.map(streamTrack))}>{streams.progress||<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M4 19V11M10 19V5M16 19V8M22 19V2"/></svg>}</button>
        <button type="button" className={'album-load-icon'+(albumAlreadyFull?' is-full':'')} disabled={albumAlreadyFull||catalogPending} aria-label="Tải đầy đủ" aria-busy={catalogPending} onClick={()=>{if(loadRequested)setAttempt(n=>n+1);else setLoadRequested(true);}}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M4 5h16M4 10h10M4 15h7M16 13v8m-4-4 4 4 4-4"/></svg></button>
      </div>);
  const openRankAttribution=useRankAttribution();
  const discs=[...new Set<number>(displayRows.map((r:any)=>r.disc))];
  if(!album)return <EmptyState title="Không tìm thấy album" note="Album này chưa có bài hát trong dữ liệu thư viện."/>;
  return <>
    <SampleChip show={vm.sampleChip} text={vm.chipText}/>
    <div className="interface-detail-layout">
    <div className="album-detail-header" style={detailStyle('header')}>
      <AppleMusicArtwork className="apple-music-artwork ranked-artwork" query={{kind:'album',artist:album.artist,title:album.title,releaseId:album.releaseId}} notify={c.ptoast} tapMenu>
        <NativeArtworkThumb ini={album.ini} img={albumHeroArtworkUrl(album.img)} nativeId={rows.map((r:any)=>r.local?.apple_pid || r.local?.persistentId).find(Boolean)} size={112}/>
        <ArtworkRank rank={album.allTimeRank ?? album.rank} change={album.allTimeChange} comparison={album.allTimeComparison} onClick={openRankAttribution && (album.allTimeRank ?? album.rank) ? () => openRankAttribution({ entityType: 'album', entityId: `${album.artist}::${album.title}`, artist: album.artist, album: album.title, title: album.title, subtitle: album.artist, currentRank: album.allTimeRank ?? album.rank, metric: 'hours' }) : undefined}/>
      </AppleMusicArtwork>
      <div className="album-detail-copy">
        {album.artist && <ShortcutTarget entity={artistShortcut({name:album.artist,titleTone:album.artistTone,onTap:album.goArtist})}><button type="button" className={`album-artist-link tone-${album.artistTone || 'gray'}`} onClick={album.goArtist}>{album.artist}</button></ShortcutTarget>}
        <ShortcutTarget entity={albumShortcut(album)}><h1 className={`tone-${album.albumTone || 'gray'}`}>{album.title} <CurrentStreakBadge days={album.currentStreakDays} min={3} kind="album"/></h1></ShortcutTarget>
        <MusicMetadata items={headerDisplayMetadata}/>
      </div>
      <div className="album-header-actions">{albumActions}</div>
    </div>
    {memoryOpen && (
      <MemoryAnchorEditorModal
        vm={vm}
        defaultTitle={album.title || ''}
        presetLinks={[
          {
            kind: 'album',
            targetId: `${album.artist || ''}\u001f${album.title || ''}`,
            labelSnapshot: `${album.title}${album.artist ? ` · ${album.artist}` : ''}`,
          },
          ...(album.artist ? [{ kind: 'artist' as const, targetId: String(album.artist), labelSnapshot: String(album.artist) }] : []),
        ]}
        onSaved={() => c.ptoast('Đã lưu ký ức.')}
        onClose={() => setMemoryOpen(false)}
      />
    )}
    <div className="album-tracks" aria-label="Bài hát trong album" style={detailStyle('tracks')}>
    <ListSectionScope sectionKey="details.album.tracks">
    <div className="album-track-list-column">
    <div className="sec-row artist-song-heading album-track-heading"><div className="sec">{displayRows.length} bài hát</div>{albumActions}</div>
    <DetailSongScroll>
    {error ? <div className="card pad t2" role="status">{error} <button type="button" className="discovery-action" onClick={()=>{setLoadRequested(true);setAttempt(n=>n+1);}}>Thử lại</button></div>
      : !loadRequested ? null
      : !current ? <div className="card pad t3" role="status">Đang tải danh sách đầy đủ…</div>
      : !full && <div className="card pad t2" role="status">Chưa tìm thấy danh sách đầy đủ của phiên bản này. <button type="button" className="discovery-action" onClick={()=>setAttempt(n=>n+1)}>Thử lại</button></div>}
    {discs.map(disc=><section key={disc}>
      {discs.length>1 && <div className="cap">Đĩa {disc}</div>}
      <div className="card song-list">{displayRows.filter((r:any)=>r.disc===disc).map((r:any)=>r.local ? <div key={r.id || r.tid}>
        <SongListRow albumFileIndicator showPlayNext softFocusArtwork artworkRecentWindowMs={ALBUM_ARTWORK_RECENT_WINDOW_MS} r={{...r.local,...albumCatalogIdentity(r),releaseId:album.releaseId,trackNumber:r.trackNumber,applePid:r.local.applePid || r.local.apple_pid || r.local.persistentId,queueContext:albumQueueContext(r),titleTone:unreleasedTrack(r.local.releaseDate || r.releaseDate,today)?'unreleased':r.local.gone?'outside-library':r.local.titleTone,metadata:[
          {text:compactPlays(r.local.metric),title:'Lượt nghe',tone:'gold'},
          {text:r.local.listening,title:'Thời gian nghe',tone:'gray'},
          ...(r.local.metadata?.filter((m:any)=>m.title!=='Năm phát hành') || []),
        ].filter((m:any)=>m.text)}} overrideRight={!!streams.metric(streamTrack(r))} right={streams.metric(streamTrack(r)) || <AlbumTrackLastPlayed items={r.local.metadata}/>} hideAlbum hideArtist hideMetadata/>
        {r.local.gone && <div className="album-removed t3">Không còn trong thư viện</div>}
      </div> : <SongListRow albumFileIndicator key={r.id} showPlayNext softFocusArtwork artworkRecentWindowMs={ALBUM_ARTWORK_RECENT_WINDOW_MS} hideAlbum hideArtist hideMetadata r={{
        // `r.id` is an Apple catalog/store identity, not a local Stats track
        // id. Keeping it out of `tid` prevents the shortcut sheet from asking
        // SQLite for song detail/ranking rows that cannot exist. Playback and
        // Add to Library continue to use the verified storeId/catalogUrl below.
        ...albumCatalogIdentity(r),
        title:r.title,
        artist:r.artist,
        album:album.title,
        originalAlbum:album.title,
        releaseId:album.releaseId,
        trackNumber:r.trackNumber,
        duration_s:r.duration_s,
        img:album.img,
        ini:ini(r.title),
        applePid:r.persistentId,
        outsideLibrary:nativeLibraryReady&&!unreleasedTrack(r.releaseDate,today),
        titleTone:unreleasedTrack(r.releaseDate,today)?'unreleased':nativeLibraryReady?'outside-library':'gray',
        artistTone:album.artistTone,
        albumTone:album.albumTone,
        metadata:r.duration_s?[{text:durationLabel(r.duration_s),title:'Độ dài bài hát',tone:durationTone(r.duration_s,0)}]:[],
        queueContext:albumQueueContext(r),
      }} overrideRight right={streams.metric(streamTrack(r)) || <span className="catalog-queue-indicator" aria-hidden="true"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 4 13 8-13 8Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg></span>} />)}</div>
    </section>)}
    {!!lastfmTracks.length&&<LastfmScrobbleRefreshButton notify={c.ptoast} tracks={lastfmTracks}/>}
    {full && <div className="album-catalog-source t3">{full.tracks.length} bài · <a href={full.sourceUrl} target="_blank" rel="noreferrer">{full.source} ↗</a></div>}
    </DetailSongScroll>
    </div>
    <div className="album-history-library-column">
    {vm.ch?.alh && <div className="album-monthly-history-chart album-monthly-history-chart-desktop"><div className="sec detail-history-heading">Giờ nghe và lịch sử hạng</div>{vm.ch.alh}</div>}
    <ArtistAlbumsSection albums={album.artistAlbums} artist={album.artist} placement="desktop"/>
    {MAC_DESKTOP&&<EntityRelatedPlaylists vm={vm} c={c} artist={album.artist} album={album.title} entityTrackCount={album.tracks?.length}/>}
    </div>
    </ListSectionScope>
    </div>
    <div className="card album-info collection-info" aria-label="Thông tin album" style={detailStyle('info')}>{albumInfo.map((r:any)=><div className="album-info-row" key={r.k} aria-description={r.detail}>
      <span className="t2">{r.k}</span><span className={`num tone-${r.tone || 'gray'}`} style={r.color?{color:r.color}:undefined}>{r.v}</span>
    </div>)}<div className="album-info-actions">{albumActions}</div></div>
    <div className="album-related-sections" style={{order:albumSections.findIndex(section=>section.id==='similar')}}>
      {vm.ch?.alh && <div className="album-monthly-history-chart album-monthly-history-chart-mobile"><div className="sec detail-history-heading">Giờ nghe và lịch sử hạng</div>{vm.ch.alh}</div>}
      {album.artist && album.title && (
        <ListeningMilestonesSection
          entityKind="album"
          entityId={`${album.artist}\u001f${album.title}`}
          entityTitle={album.title}
          onOpenDate={ymd => c.go('dayReplay', ymd)}
          fallbackTotalPlays={Number(album.plays ?? album.allPlays ?? 0)}
          fallbackDurationSec={Number(album.hours || 0) * 3600}
          fallbackCurrentRank={album.allTimeRank ?? album.rank}
          extraMilestones={albumEraMilestones}
        />
      )}
      <div style={{display:detailStyle('similar').display}}><ListSectionScope sectionKey="details.album.similar"><SimilarAlbumsSection album={album} c={c}/></ListSectionScope></div>
      <ArtistAlbumsSection albums={album.artistAlbums} artist={album.artist} placement="mobile"/>
      {!MAC_DESKTOP&&<EntityRelatedPlaylists vm={vm} c={c} artist={album.artist} album={album.title} entityTrackCount={album.tracks?.length}/>}
    </div>
    </div>
  </>;
}
