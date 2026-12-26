import { useEffect, useSyncExternalStore } from 'react';
import type { MetaItem } from './metadata';
import { loadPlaylistSnapshot, peekPlaylistSnapshot, playlistMetadataInclusionCounts, PLAYLIST_SNAPSHOT_EVENT, type PlaylistTrack } from './playlists';

const listeners=new Set<()=>void>();
let revision=0;
let attached=false;
let loadRequested=false;
const notify=()=>{revision++;for(const listener of listeners)listener();};
const subscribe=(listener:()=>void)=>{
  listeners.add(listener);
  if(!attached&&typeof window!=='undefined'){
    window.addEventListener(PLAYLIST_SNAPSHOT_EVENT,notify);
    attached=true;
  }
  return()=>listeners.delete(listener);
};
const currentRevision=()=>revision;

export function playlistCountMetadata(count:number):MetaItem|undefined {
  return count>0?{
    text:`${count}pl`,
    title:'Playlist chứa bài',
    detail:`Có trong ${count} playlist sau khi loại tên chứa Plt hoặc Spl, tên bắt đầu bằng N_ hoặc M_, playlist Test và playlist trùng tên`,
    tone:count===1?'gray':count===2?'white':count===3?'cyan':count===4?'sage':'gold',
  }:undefined;
}

export function mergePlaylistCountMetadata(items:MetaItem[]|undefined,count:number) {
  const metadata=(items||[]).filter(item=>item.title!=='Playlist chứa bài');
  const item=playlistCountMetadata(count);
  if(!item)return metadata;
  const lastPlayedIndex=metadata.findIndex(candidate=>candidate.title==='Lần nghe cuối');
  const addedIndex=metadata.findIndex(candidate=>candidate.title==='Thêm vào thư viện');
  const anchor=lastPlayedIndex>=0?lastPlayedIndex:addedIndex;
  metadata.splice(anchor>=0?anchor+1:metadata.length,0,item);
  return metadata;
}

export function usePlaylistInclusionCount(track:Pick<PlaylistTrack,'title'|'artist'|'album'|'albumArtist'|'persistentId'>,currentPlaylistId?:string) {
  useSyncExternalStore(subscribe,currentRevision,currentRevision);
  useEffect(()=>{
    if(peekPlaylistSnapshot()||loadRequested)return;
    loadRequested=true;
    void loadPlaylistSnapshot().catch(()=>undefined).finally(()=>{loadRequested=false;});
  },[]);
  return playlistMetadataInclusionCounts(peekPlaylistSnapshot(),[track],currentPlaylistId)[0]||0;
}
