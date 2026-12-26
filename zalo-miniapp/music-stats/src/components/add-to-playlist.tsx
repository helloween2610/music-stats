import {longPress} from '@/lib/long-press';
import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BROWSER_PREVIEW, IOS_APP, MAC_APP, MAC_DESKTOP } from '@/config';
import { loadPlaylistSnapshot, peekPlaylistSnapshot, playlistAddTargets, PLAYLIST_SNAPSHOT_EVENT, type Playlist, type PlaylistSnapshot } from '@/lib/playlists';
import { addTrackToPlaylistInNativeApp, type NativeTrackLookup } from '@/lib/ios-bridge';
import { loadAppleDetail } from '@/lib/discovery';
import { appleMusicStoreId } from '@/lib/apple-music-opening';
import { toMs } from '@/lib/fmt';
import { ShortcutSheetNav, useSheetSwipeDismiss } from './shortcut-sheet-controls';
import { ShortcutActionIcon, ShortcutIconLabel } from './shortcut-action-icon';
import { PlaylistName } from './playlist-name';
import { suggestPlaylistsForSongs } from '@/lib/playlist-suggestions';

const PLAYLIST_EDIT_RECENCY_KEY='music-stats:playlist-edit-recency:v1';
function readPlaylistEditRecency() {
  try {
    const value=JSON.parse(window.localStorage.getItem(PLAYLIST_EDIT_RECENCY_KEY) || '{}');
    return value && typeof value==='object' ? value as Record<string,number> : {};
  } catch { return {}; }
}
function rememberPlaylistEdit(id:string) {
  try {
    const value=readPlaylistEditRecency();
    value[id]=Date.now();
    window.localStorage.setItem(PLAYLIST_EDIT_RECENCY_KEY,JSON.stringify(value));
  } catch {}
}

function normalizedPersistentId(value:unknown) {
  const raw=String(value || '').trim().replace(/^0x/i,'');
  if(!raw)return '';
  try { return /^\d+$/.test(raw) ? BigInt(raw).toString(16).toUpperCase() : raw.toUpperCase(); }
  catch { return raw.toUpperCase(); }
}

function normalizedTrackText(value:unknown) {
  return String(value || '').normalize('NFC').trim().toLocaleLowerCase().replace(/\s+/g,' ');
}

const EMPTY_LIBRARY:any[]=[];

function pickerMetrics(rows:Playlist[],snapshot:PlaylistSnapshot,library:any[],songs:NativeTrackLookup[]) {
  const nameKey=(artist:unknown,title:unknown,album:unknown)=>
    JSON.stringify([artist,title,album].map(value=>String(value||'').toLocaleLowerCase()));
  const byPid=new Map(library.map(row=>[String(row.apple_pid||row.applePid||row.persistentId||'').replace(/^0x/i,'').toUpperCase(),row]));
  const byName=new Map(library.map(row=>[nameKey(row.artist,row.title,row.album),row]));
  const selectedKeys=new Map<string,number[]>();
  function indexSong(key:string,index:number){
    const matches=selectedKeys.get(key);
    if(matches)matches.push(index);else selectedKeys.set(key,[index]);
  }
  songs.forEach((song,index)=>{
    if(song.persistentId)indexSong(normalizedPersistentId(song.persistentId),index);
    if(song.title)indexSong(JSON.stringify([song.title,song.artist,song.album].map(normalizedTrackText)),index);
  });
  const tracks=new Map<string,{played:number;added:number;matches:Set<number>}>();
  function trackInfo(id:string){
    const cached=tracks.get(id);
    if(cached)return cached;
    const t=snapshot.tracks[id],pid=t?.persistentId||id,artist=t?.artist||t?.albumArtist;
    const row=byPid.get(String(pid).replace(/^0x/i,'').toUpperCase())||byName.get(nameKey(artist,t?.title,t?.album));
    const title=normalizedTrackText(t?.title),album=normalizedTrackText(t?.album),a=normalizedTrackText(artist);
    const matches=new Set(selectedKeys.get(normalizedPersistentId(pid)));
    if(title)for(const who of new Set([a,'']))for(const release of new Set([album,''])){
      for(const index of selectedKeys.get(JSON.stringify([title,who,release]))||[])matches.add(index);
    }
    const info={played:row?toMs(row.last_played||row.lastPlayed||0)||0:0,added:row?toMs(row.date_added||row.dateAdded||0)||0:0,matches};
    tracks.set(id,info);
    return info;
  }
  return new Map(rows.map(playlist=>{
    let played=0,added=0;
    const found=new Set<number>();
    for(const id of playlist.items){
      const track=trackInfo(id);
      played=Math.max(played,track.played);added=Math.max(added,track.added);
      for(const index of track.matches)found.add(index);
    }
    return [playlist.id,{recency:[Math.max(played,added),played,added],existing:songs.length>0&&found.size===songs.length}];
  }));
}
// Apple Music smart playlists are not writable through the native bridge.
// The current export identifies the user's smart collections by their name.
function isSmartPlaylist(playlist:Playlist) {
  return /(?:^|[\s._-])(?:collect|smart)(?:$|[\s._-])/i.test(`${playlist.name} ${playlist.path}`);
}

type PlaylistPickerProps = {onHold?:()=>void;library?:any[];compact?:boolean;disabled?:boolean;showToolbarLabel?:boolean;onComplete?:()=>void;onOpenPlaylist?:(playlist:Playlist)=>void} & (
  {track:NativeTrackLookup;getTracks?:never} | {track?:never;getTracks:()=>NativeTrackLookup[]}
);

export function AddToPlaylist({onHold,track,getTracks,library=EMPTY_LIBRARY,compact=false,disabled=false,showToolbarLabel=false,onComplete,onOpenPlaylist}:PlaylistPickerProps) {
  const holdAction=useRef(onHold);holdAction.current=onHold;
  const hold=useRef<ReturnType<typeof longPress>>();
  if(!hold.current)hold.current=longPress(()=>holdAction.current?.());
  useEffect(()=>()=>hold.current?.cancel(),[]);
  const [songs,setSongs]=useState<NativeTrackLookup[]>([]);
  const completed=useRef(new Map<string,Set<NativeTrackLookup>>());
  const [open,setOpen]=useState(false),[rows,setRows]=useState<Playlist[]|null>(null);
  const [snapshot,setSnapshot]=useState<PlaylistSnapshot|null>(null);
  const [query,setQuery]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState('');
  const [editRecency,setEditRecency]=useState<Record<string,number>>({});
  const [playlistStates,setPlaylistStates]=useState<Record<string,'existing'|'added'>>({});
  const [selected,setSelected]=useState<Set<string>>(new Set());
  const [addedPlaylist,setAddedPlaylist]=useState<Playlist|null>(null);
  const pending=useRef(false);
  const dismiss=()=>{if(!pending.current)setOpen(false);};
  const swipeDismiss=useSheetSwipeDismiss(dismiss);
  const dialog=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    if(!open||!dialog.current)return;
    const element=dialog.current;
    element.showModal();
    return ()=>element.close();
  },[open]);
  const showPicker=()=>{
    const items=getTracks?getTracks():[track!];
    if(!items.length)return;
    setRows(null);setSnapshot(null);
    completed.current.clear();
    setSongs(items);
    setOpen(true);
  };
  useEffect(()=>{
    if(!open)return;
    let active=true;
    setEditRecency(readPlaylistEditRecency());
    setPlaylistStates({});
    setSelected(new Set());
    setAddedPlaylist(null);
    setQuery('');
    setStatus('');
    const applySnapshot=(next:PlaylistSnapshot)=>{if(active){setSnapshot(next);setRows(playlistAddTargets(next).filter(playlist=>!isSmartPlaylist(playlist)));}};
    const immediate=peekPlaylistSnapshot();
    if(immediate)applySnapshot(immediate);
    const refresh=()=>void loadPlaylistSnapshot().then(applySnapshot)
      .catch(()=>{if(active)setStatus('Chưa tải được playlist.');});
    refresh();window.addEventListener(PLAYLIST_SNAPSHOT_EVENT,refresh);
    return()=>{active=false;window.removeEventListener(PLAYLIST_SNAPSHOT_EVENT,refresh);};
  },[open]);
  const toggle= (playlist:Playlist) => {
    if(pending.current || playlistStates[playlist.id] === 'existing' || playlistStates[playlist.id] === 'added')return;
    setSelected(current=>{
      const next=new Set(current);
      if(next.has(playlist.id))next.delete(playlist.id);else next.add(playlist.id);
      return next;
    });
  };
  const done=async()=>{
    if(pending.current)return;
    const targets=(ordered || []).filter(playlist=>selected.has(playlist.id));
    if(!targets.length){dismiss();return;}
    pending.current=true;setBusy('done');setStatus('');
    try {
      const resolved=new Map<NativeTrackLookup,NativeTrackLookup>();
      const retry=new Set<string>();
      let added=0,already=0,failed=0,firstError='';
      const addedPlaylists:Playlist[]=[];
      for(const playlist of targets){
        const accepted=completed.current.get(playlist.id) || new Set<NativeTrackLookup>();
        completed.current.set(playlist.id,accepted);
        let changed=false;
        for(const song of songs){
          if(accepted.has(song))continue;
          try {
            let item=resolved.get(song) || song;
            if(!MAC_APP && !item.persistentId && !item.storeId){
              const detail=await loadAppleDetail({kind:'song',artist:item.artist || '',title:item.title || '',album:item.album});
              item={...item,storeId:appleMusicStoreId(detail.url)};
            }
            resolved.set(song,item);
            const result=await addTrackToPlaylistInNativeApp(playlist.id,item);
            accepted.add(song);
            if(result.alreadyInPlaylist)already++;
            else {added++;changed=true;}
          } catch(error){
            failed++;
            retry.add(playlist.id);
            if(!firstError && error instanceof Error)firstError=error.message;
          }
        }
        if(changed)rememberPlaylistEdit(playlist.id);
        if(changed)addedPlaylists.push(playlist);
        if(!retry.has(playlist.id))setPlaylistStates(value=>({...value,[playlist.id]:changed?'added':'existing'}));
      }
      if(!failed){setOpen(false);onComplete?.();return;}
      setEditRecency(readPlaylistEditRecency());
      setSelected(retry);
      setAddedPlaylist(addedPlaylists[0] || null);
      const unit=targets.length===1?'bài':'lượt thêm bài';
      setStatus([`Đã thêm ${added} ${unit}.`,already?`${already} đã có sẵn.`:'',
        failed?`Chưa thêm được ${failed}. ${firstError} Nhấn Done để thử lại.`:''].filter(Boolean).join(' '));
    }catch(error){setStatus(error instanceof Error?error.message:'Chưa thêm được bài.');}
    finally{pending.current=false;setBusy('');}
  };
  const metrics=useMemo(()=>open&&rows&&snapshot?pickerMetrics(rows,snapshot,library,songs):null,[open,rows,snapshot,library,songs]);
  const ordered=useMemo(()=>rows && metrics ? [...rows].map((playlist,index)=>({playlist,index,editAt:editRecency[playlist.id] || 0,recency:metrics.get(playlist.id)!.recency})).sort((a,b)=>b.editAt-a.editAt||b.recency[0]-a.recency[0]||b.recency[1]-a.recency[1]||b.recency[2]-a.recency[2]||a.index-b.index).map(item=>item.playlist):rows,[rows,metrics,editRecency]);
  const filtered=ordered?.filter(playlist=>playlist.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const suggestions=useMemo(()=>{
    if(!open||!filtered?.length||!snapshot||!songs.length)return [];
    const existingIds=new Set<string>();
    for(const p of filtered){
      const st=playlistStates[p.id] || (metrics?.get(p.id)?.existing?'existing':undefined);
      if(st==='existing'||st==='added')existingIds.add(p.id);
    }
    return suggestPlaylistsForSongs({playlists:filtered,snapshot,songs,existingIds,editRecency,limit:3});
  },[open,filtered,snapshot,songs,playlistStates,metrics,editRecency]);
  const suggestionReasonById=useMemo(()=>new Map(suggestions.map(s=>[s.playlist.id,s.reason])),[suggestions]);
  const groups=useMemo(()=>{
    const suggested=suggestions.map(s=>s.playlist);
    const suggestedIds=new Set(suggested.map(p=>p.id));
    const favorite=filtered?.filter(playlist=>!suggestedIds.has(playlist.id)&&(playlist.favourite || playlist.favorite)) || [];
    const favoriteIds=new Set(favorite.map(playlist=>playlist.id));
    const recent=filtered?.filter(playlist=>!suggestedIds.has(playlist.id)&&!favoriteIds.has(playlist.id)).slice(0,5) || [];
    const recentIds=new Set(recent.map(playlist=>playlist.id));
    const all=filtered?.filter(playlist=>!suggestedIds.has(playlist.id)&&!favoriteIds.has(playlist.id)&&!recentIds.has(playlist.id)) || [];
    return [{label:'Gợi ý',items:suggested},{label:'Recents',items:recent},{label:'Favorites',items:favorite},{label:'All Playlists',items:all}].filter(group=>group.items.length);
  },[filtered,suggestions]);
  const sheet=open&&(<div className="shortcut-backdrop shortcut-add-playlist-backdrop" onClick={event=>{if(event.target===event.currentTarget)dismiss();}}>
      <div {...swipeDismiss} className="shortcut-sheet shortcut-add-playlist-sheet" >
        <div className="shortcut-add-playlist-nav"><ShortcutSheetNav canBack back={dismiss} close={dismiss}/><button type="button" className="shortcut-add-playlist-done" onClick={()=>void done()} disabled={!!busy}>{busy==='done'?'Đang thêm…':'Done'}</button></div>
        <div className="shortcut-add-playlist-title"><strong>Thêm vào playlist</strong></div>
        <input type="search" aria-label="Tìm playlist để thêm bài" placeholder="Tìm playlist" value={query} onChange={event=>setQuery(event.target.value)}/>
        <div className="shortcut-add-playlist-list">
          {groups.map(group=><section className="playlist-add-group" key={group.label}><h3>{group.label}<span>{group.items.length}</span></h3>{group.items.map(playlist=>{
            const state=playlistStates[playlist.id] || (metrics?.get(playlist.id)?.existing?'existing':undefined);
            const hasTrack=state==='existing'||state==='added',isSelected=selected.has(playlist.id);
            const reason=group.label==='Gợi ý'?suggestionReasonById.get(playlist.id):undefined;
            return <button type="button" key={playlist.id} className={(hasTrack?'playlist-add-existing ':'')+(isSelected?'playlist-add-selected ':'')+(reason?'playlist-add-suggested':'')} disabled={(!IOS_APP&&!MAC_APP)||(BROWSER_PREVIEW&&!MAC_APP)||!!busy||hasTrack} aria-label={hasTrack?`${playlist.name}: bài đã có`:isSelected?`${playlist.name}: đã chọn`:`Chọn ${playlist.name}`} aria-pressed={isSelected} onClick={()=>toggle(playlist)}>
              {reason?<span className="playlist-add-copy"><PlaylistName playlistId={playlist.id} name={playlist.name} wrap={false}/><small className="playlist-add-reason t3 ell">{reason}</small></span>:<PlaylistName playlistId={playlist.id} name={playlist.name} wrap={false}/>}<span className="playlist-add-status" aria-hidden="true">{hasTrack?'✓':isSelected?'✓':'+'}</span>
            </button>;
          })}</section>)}
          {rows===null&&!status&&<div role="status">Đang tải playlist…</div>}
          {filtered?.length===0&&<div>Không tìm thấy playlist.</div>}
        </div>
        {addedPlaylist&&onOpenPlaylist&&<div className="playlist-add-success-popover" role="status">
          <span>Đã thêm vào <strong><PlaylistName playlistId={addedPlaylist.id} name={addedPlaylist.name} wrap={false}/></strong></span>
          <button type="button" onClick={()=>{const target=addedPlaylist;setAddedPlaylist(null);dismiss();onOpenPlaylist(target);}}>Mở playlist</button>
          <button type="button" className="playlist-add-success-close" aria-label="Đóng thông báo" onClick={()=>setAddedPlaylist(null)}>×</button>
        </div>}
        {status&&<div role="status">{status}</div>}
      </div>
    </div>);
  return <>
    <button type="button" className={showToolbarLabel?'recent-review-action':compact?'shortcut-icon-action':''} aria-label="Thêm vào playlist" aria-description="Thêm vào playlist" disabled={disabled} aria-expanded={open}
      onPointerDown={e=>{if(MAC_DESKTOP&&onHold&&!disabled&&e.button===0)hold.current!.start(e.clientX,e.clientY);}}
      onPointerMove={e=>hold.current!.move(e.clientX,e.clientY)} onPointerUp={()=>hold.current!.end()} onPointerCancel={()=>hold.current!.cancel()} onPointerLeave={()=>hold.current!.cancel()}
      onClick={e=>{if(hold.current!.consumeClick()){e.preventDefault();return;}showPicker();}}>
      {getTracks?<><ShortcutActionIcon kind="add"/>{showToolbarLabel&&<span>Playlist</span>}</>:compact?<ShortcutIconLabel label="Thêm vào playlist" kind="add"/>:<>Thêm vào playlist <span>＋</span></>}
    </button>
    {open&&createPortal(<dialog ref={dialog} className={MAC_DESKTOP?"mac-playlist-picker":"mobile-playlist-picker"} aria-label="Thêm vào playlist"
      onClick={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()}
      onCancel={event=>{event.preventDefault();dismiss();}}>{sheet}</dialog>,document.body)}
  </>;
}
