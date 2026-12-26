import {useSyncExternalStore,type ReactNode} from 'react';
import {listeningPlanSnapshot,subscribeListeningPlan,listeningPlanKey} from '@/lib/listening-plan';
import {SongListRow} from '@/screens/main';
import {trackMetadata} from '@/lib/metadata';
import {vnToday} from '@/lib/fmt';
import {persistentIdKey} from '@/lib/song-visibility';
import {SecondListenSection} from './second-listen-section';
import type {Ctx,VM} from '@/vm';
export function ListeningPlanPanel({c,vm,children}:{c:Ctx;vm?:VM;children?:ReactNode}){
 const songs=useSyncExternalStore(subscribeListeningPlan,listeningPlanSnapshot,listeningPlanSnapshot).filter(row=>row.kind==='song');
 const library=vm?.nowPlayingLibrary?.length?vm.nowPlayingLibrary:vm?.playlistLibrary||[];
 return <div className="listening-plan-panel">
  {!!songs.length&&<section><h2 className="sec">Bài hát <span className="t3">{songs.length}</span></h2><div className="card song-list listening-plan-song-list">{songs.map(item=>{
   const track=library.find((row:any)=>(item.applePid&&persistentIdKey(row.apple_pid||row.applePid||row.persistentId)===persistentIdKey(item.applePid))||(item.id&&String(row.id||row.tid||row.track_id)===item.id))||{};
   const id=track.id||track.tid||track.track_id||item.id;
   const row={...track,title:track.title||item.title,artist:track.artist||item.artist,album:track.album||item.album,tid:id,applePid:track.apple_pid||item.applePid,
     storeId:item.storeId,catalogUrl:item.catalogUrl,outsideLibrary:!track.id&&!track.tid&&!track.track_id&&item.outsideLibrary,titleTone:!id&&item.outsideLibrary?"outside-library":track.titleTone,
     allTimeRank:vm?.currentSongRanks?.[id],allTimeChange:vm?.currentSongChanges?.[id],allTimeComparison:vm?.currentSongComparisons?.[id],
     img:vm?.artwork?.tracks?.[id]||item.image,duration_s:track.duration_s||track.duration||item.durationSeconds,
     onTap:id?()=>c.go('song',id):undefined};
   return <SongListRow key={listeningPlanKey(item)} r={{...row,metadata:trackMetadata(row,vnToday())}} twoLine forceTwoLineArtist/>;
  })}</div></section>}
  {children}
  <SecondListenSection c={c} vm={vm}/>
 </div>;
}
