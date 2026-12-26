import type {Playlist,PlaylistTrack} from './playlists';
import {lastPlayedSeconds} from './last-played';

function shuffled<T>(rows:readonly T[],random:()=>number){
 const copy=[...rows];
 for(let i=copy.length-1;i>0;i--){
  const j=Math.floor(random()*(i+1));
  [copy[i],copy[j]]=[copy[j],copy[i]];
 }
 return copy;
}

// Keep whole songs and stop at the first track that reaches the requested time.
export function readSession(playlists:Playlist[],tracks:Record<string,PlaylistTrack>,minutes:number,
 excluded:(track:PlaylistTrack)=>boolean,shuffle:(p:Playlist)=>boolean,random=Math.random,oldestFirst:(p:Playlist)=>boolean=()=>false,oneSongPerArtist:(p:Playlist)=>boolean=()=>false){
 const seen=new Set<string>();
 const ids:string[]=[],sources:Playlist[]=[];
 let seconds=0;
 for(const playlist of shuffled(playlists,random)){
  const order=oneSongPerArtist(playlist)
   ?(()=>{
     const byArtist=new Map<string,string>();
     const counts=new Map<string,number>();
     for(const id of playlist.items){
      const track=tracks[id];
      if(!track||track.missing||excluded(track))continue;
      const artist=String(track.artist||track.albumArtist||'').normalize('NFC').trim().toLocaleLowerCase('vi');
      if(!artist)continue;
      const count=(counts.get(artist)||0)+1;counts.set(artist,count);
      if(random()<1/count)byArtist.set(artist,id);
     }
     return shuffled([...byArtist.values()],random);
    })()
   :shuffle(playlist)?shuffled(playlist.items,random):oldestFirst(playlist)
   ?playlist.items.map((id,index)=>({id,index,played:lastPlayedSeconds(tracks[id]?.lastPlayed)})).sort((a,b)=>{
    const left=Number.isFinite(a.played)?a.played:-Infinity,right=Number.isFinite(b.played)?b.played:-Infinity;
    return left-right||a.index-b.index;
   }).map(row=>row.id)
   :playlist.items;
  const start=ids.length;
  for(const key of order){
   const track=tracks[key],id=track?.persistentId?.trim().toUpperCase();
   const duration=track?.duration??0;
   if(!id||seen.has(id)||track.missing||excluded(track)||!Number.isFinite(duration)||duration<=0)continue;
   if(start===ids.length)sources.push(playlist);
   seen.add(id);ids.push(id);seconds+=duration;
   if(seconds>=minutes*60||ids.length===200)return {ids,sources,seconds};
  }
 }
 return {ids,sources,seconds};
}
