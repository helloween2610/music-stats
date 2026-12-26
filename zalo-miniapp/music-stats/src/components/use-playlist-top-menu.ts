import {useEffect,useState} from 'react';
import {buildPlaylistRankRows,loadPlaylistSnapshot,readPlaylistRankExcludes,PLAYLIST_SNAPSHOT_EVENT,PLAYLIST_RANK_EXCLUDES_EVENT,PLAYLIST_RANK_HISTORY_EVENT} from '@/lib/playlists';

// Use the same All time ranking as the playlist overview; never save history here.
export function usePlaylistTopMenu(id:string,library:any[]|undefined) {
  const [eligible,setEligible]=useState(false);
  useEffect(()=>{
    let active=true;
    const refresh=()=>void loadPlaylistSnapshot().then(snapshot=>{
      if(active)setEligible(buildPlaylistRankRows(snapshot,library,20,readPlaylistRankExcludes(),false).some(row=>row.id===id));
    }).catch(()=>{if(active)setEligible(false);});
    setEligible(false);refresh();
    const events=[PLAYLIST_SNAPSHOT_EVENT,PLAYLIST_RANK_EXCLUDES_EVENT,PLAYLIST_RANK_HISTORY_EVENT];
    events.forEach(event=>window.addEventListener(event,refresh));
    return()=>{active=false;events.forEach(event=>window.removeEventListener(event,refresh));};
  },[id,library]);
  return eligible;
}
