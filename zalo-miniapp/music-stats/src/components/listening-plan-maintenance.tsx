import {listeningPlanDigest} from '@/lib/listening-plan-digest';
import {publishListeningPlanDigest} from '@/lib/notifications';
import {useEffect,useSyncExternalStore} from 'react';
import {listeningPlanSnapshot,subscribeListeningPlan,listeningPlanKey,removeListeningPlanKeys} from '@/lib/listening-plan';
import {savedReleaseAlbums,subscribeSavedReleases,setReleaseSaved} from '@/lib/discovery';
import {loadPlaylistSnapshot,PLAYLIST_SNAPSHOT_EVENT} from '@/lib/playlists';
import {latestPlanPlayback,planWasPlayed,autoClearSavedAlbum} from '@/lib/listening-plan-played';
export function useListeningPlanMaintenance(library:any[]|undefined){
 const plans=useSyncExternalStore(subscribeListeningPlan,listeningPlanSnapshot,listeningPlanSnapshot);
 const albums=useSyncExternalStore(subscribeSavedReleases,savedReleaseAlbums,savedReleaseAlbums);
 useEffect(()=>{
  if(!library?.length)return;
  let active=true;
  const reconcile=()=>void loadPlaylistSnapshot().then(snapshot=>{
   if(!active)return;
   const now=Date.now();
   const completed=new Set(plans.filter(item=>planWasPlayed(item.addedAt,latestPlanPlayback(item,library,snapshot.playlists),now)).map(listeningPlanKey));
   removeListeningPlanKeys(completed);
   for(const album of albums){
    if(autoClearSavedAlbum(album.savedSource)&&planWasPlayed(album.savedAt,latestPlanPlayback({kind:'album',title:album.title,artist:album.artist},library,[]),now))setReleaseSaved(album,false);
   }
   const digest=listeningPlanDigest(listeningPlanSnapshot(),savedReleaseAlbums(),new Date());
   if(digest)publishListeningPlanDigest(digest);
  }).catch(()=>{});
  const timer=window.setInterval(reconcile,60000);
  reconcile();window.addEventListener(PLAYLIST_SNAPSHOT_EVENT,reconcile);
  return()=>{active=false;window.clearInterval(timer);window.removeEventListener(PLAYLIST_SNAPSHOT_EVENT,reconcile);};
 },[library,plans,albums]);
}
