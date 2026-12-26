import {publishPlaylistTitleAverages} from '@/lib/playlist-title-averages';
import {useContext,useEffect,useMemo,useState,type ReactNode} from 'react';
import {buildPlaylistMetaRows,buildPlaylistRankRows,loadPlaylistSnapshot,peekPlaylistSnapshot,PLAYLIST_SNAPSHOT_EVENT} from '@/lib/playlists';
import {PlaylistNameAverages} from './playlist-name-context';

// One shared calculation per screen/provider, never one request per title.
export function PlaylistNameProvider({library,children}:{library?:any[];children:ReactNode}) {
  const inherited=useContext(PlaylistNameAverages);
  const [snapshot,setSnapshot]=useState(peekPlaylistSnapshot);
  useEffect(()=>{
    if(!library)return;
    let active=true;
    const refresh=()=>{void loadPlaylistSnapshot().then(value=>{if(active)setSnapshot(value);}).catch(()=>{});};
    refresh();window.addEventListener(PLAYLIST_SNAPSHOT_EVENT,refresh);
    return()=>{active=false;window.removeEventListener(PLAYLIST_SNAPSHOT_EVENT,refresh);};
  },[!!library]);
  const averages=useMemo(()=>{
    if(!snapshot||!library)return inherited;
    const rows=buildPlaylistMetaRows(snapshot,library);
    const map=new Map(rows.map(row=>[row.id,row.avg]));
    // Match canonical all-time averages used by rank tiles where available.
    for(const row of buildPlaylistRankRows(snapshot,library,snapshot.playlists.length,undefined,false))map.set(row.id,row.avg);
    return map;
  },[snapshot,library,inherited]);
  useEffect(()=>{if(snapshot&&library)publishPlaylistTitleAverages(averages);},[averages,snapshot,library]);
  return <PlaylistNameAverages.Provider value={averages}>{children}</PlaylistNameAverages.Provider>;
}
