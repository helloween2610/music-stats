import {subscribeAppForeground} from '@/lib/foreground';
import {loadCurrentOverdueArtists,overdueArtistMetrics,type OverdueArtist} from '@/lib/overdue-artists';
import {Icon} from 'zmp-ui';
import type {Ctx} from '@/vm';
import {longPress} from '@/lib/long-press';
import {MusicMetadata,SongTitle} from './music-metadata';
import {trackMetadata} from '@/lib/metadata';
import {vnToday} from '@/lib/fmt';
import {RandomShuffleMark} from './random-shuffle-mark';
import {OldestFirstMark} from './oldest-first-mark';
import type {ListeningPlanItem} from '@/lib/listening-plan';
import {artistShortcut,catalogQueueItems,playPlaylistOneSongPerArtistInNativeApp,playPlaylistWithShuffleStrategyInNativeApp} from './shortcuts';
import {eraJourneyBonusIntent} from '@/lib/bonus';
import {loadSharedMusicalEras} from '@/lib/eras-index-store';
import {readLegacyEditorState,resolveEffectiveLegacyEras} from '@/lib/era-personal-store';
import {buildMusicalJourneyPreview,buildShuffledJourneyPlaybackQueue} from '@/lib/era-journey';
import {readFormation} from '@/lib/artist-formation';
import {releaseTone} from '@/lib/metadata';
import {artworkStore,getSavedData,lastGood} from '@/lib/api';
import {PlaylistMenuCover} from './playlist-menu-cover';
import {PlaylistMenuMetadata} from './playlist-menu-metadata';
import {fixedPlaylistCover} from '@/lib/playlist-cover-artwork';
import type {Playlist,PlaylistSnapshot} from '@/lib/playlists';
import {matchesPlaylistMode} from '@/lib/playlist-mode';
import {dayPickLabel,matchesBasePlaylistModeRules} from '@/lib/day-picks';
import {currentPlaylistMood,PLAYLIST_MOOD_LABELS,playlistMatchesMood} from '@/lib/playlist-mood';
import {chooseOverdueArtist,chooseSessionLength,confirmQueueReplacement,hasUnfinishedQueue,runQueueReplacement} from '@/lib/queue-replacement';
import {listeningPlanSnapshot} from '@/lib/listening-plan';
import {chooseListeningPlanGroup,shuffleListeningPlanSongs} from '@/lib/listening-plan-random';
import {getLocalLibrary} from '@/lib/local-library';
import {createPortal} from 'react-dom';
import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {deleteSavedQueue,savedQueuesSnapshot,subscribeSavedQueues,toNativeQueueItems} from '@/lib/saved-queues';
import {nativePlayerSnapshot} from '@/lib/native-player';
import {albumFavoritesSnapshot} from '@/lib/album-favorites';
import {isOldestFirst,isOneSongPerArtist,isRandomShuffle} from '@/lib/random-playback';
import {isPlaylistFavorite,loadPlaylistSnapshot,filterHiddenPlaylistsForDisplay} from '@/lib/playlists';
import {dislikedPersistentIds,isDislikedSong,songVisibilityRules} from '@/lib/song-visibility';
import {readSession} from '@/lib/read-session';
import {loadMacModeTags,playReadSession,playAlbumInNativeApp,playPlaylistInNativeApp,playSectionFromHereInNativeApp} from '@/lib/ios-bridge';
import {chooseRandomCollection,randomCollectionKey,type RandomCollection} from '../../../../shared/random-playback';
let randomPlayPending=false;
type PlaybackReview={group:PlayGroup;length?:number;sources?:Playlist[];playlist?:Playlist;items?:ListeningPlanItem[];collection?:RandomCollection;snapshot:PlaylistSnapshot};
type PlayGroup='favorites'|'sleep'|'work'|'planned'|'day'|'read'|'mood';
const shortcuts=[
 ['playlists','All playlists','M3 5h13 M3 10h13 M3 15h8 M19 10v8a3 3 0 1 1-3-3h3'],
 ['added','Mới thêm','M12 4v16 M4 12h16'],
 ['later','Nghe sau','M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 6v6l4 2'],
 ['releases','Mới ra mắt','M4 5h16v16H4Z M8 3v4 M16 3v4 M4 10h16 M8 15h8']
] as const;
type Destination=PlayGroup|typeof shortcuts[number][0];

function PlayMenuItem({children,browse,play,current,sidebar}:{sidebar:boolean;current:boolean;children:React.ReactNode;browse:()=>void;play:()=>void}){
 const action=useRef(play);
 action.current=play;
 const gesture=useRef<ReturnType<typeof longPress>>();
 if(!gesture.current)gesture.current=longPress(()=>action.current());
 const hold=gesture.current;
 useEffect(()=>{
  window.addEventListener('blur',hold.cancel);
  return ()=>{hold.cancel();window.removeEventListener('blur',hold.cancel);};
 },[hold]);
 return <button type="button" role={sidebar?undefined:'menuitem'} className="can-play" aria-current={current?"page":undefined} aria-description="Chạm để xem danh sách, giữ để phát"
  onPointerDown={e=>{if(!e.isPrimary||e.button!==0){hold.cancel();return;}hold.start(e.clientX,e.clientY);}}
  onPointerMove={e=>hold.move(e.clientX,e.clientY)} onPointerUp={hold.end}
  onPointerLeave={hold.cancel} onPointerCancel={hold.cancel} onContextMenu={e=>e.preventDefault()}
  onClick={()=>{if(!hold.consumeClick())browse();}}>{children}</button>;
}

export function RandomFavoritePlay({notify,navigation,sidebar=false}:{sidebar?:boolean;notify:(message:string)=>void;navigation:Pick<Ctx,'go'|'screen'|'set'|'p'>}){
 const savedQueues=useSyncExternalStore(subscribeSavedQueues,savedQueuesSnapshot,savedQueuesSnapshot);
 const savedQueueCount=savedQueues[0]?.items.length||0;
 const [reminderArtists,setReminderArtists]=useState<OverdueArtist[]>([]);
 const [remindersReady,setRemindersReady]=useState(false);
 const reminderLoad=useRef<Promise<OverdueArtist[]>|null>(null);
 const refreshReminders=()=>{
  if(!reminderLoad.current)reminderLoad.current=loadCurrentOverdueArtists(getSavedData,vnToday()).then(rows=>{setReminderArtists(rows);setRemindersReady(true);return rows;}).finally(()=>{reminderLoad.current=null;});
  return reminderLoad.current;
 };
 const singleReminder=reminderArtists.length===1?reminderArtists[0]:undefined;
 const [busy,setBusy]=useState(false),pending=useRef(false);
 const [dayPreview,setDayPreview]=useState<PlaybackReview|null>(null);
 const dismissPreview=()=>{setDayPreview(null);trigger.current?.focus();};
 const [menu,setMenu]=useState<{top:number;right?:number;left?:number}|null>(null);
 const trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
 const close=()=>{setMenu(null);trigger.current?.focus();};
 useEffect(()=>{
  if(!sidebar&&!menu)return;
  const refresh=()=>{void refreshReminders().catch(()=>{});};
  refresh();
  const unsubscribe=subscribeAppForeground(refresh);
  const timer=setInterval(()=>{if(document.visibilityState!=='hidden')refresh();},300000);
  return()=>{unsubscribe();clearInterval(timer);};
 },[sidebar,!!menu]);
 useEffect(()=>{
  if(!menu)return;
  panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();close();}};
  const resize=()=>setMenu(null);
  window.addEventListener('keydown',key);window.addEventListener('resize',resize);
  return()=>{window.removeEventListener('keydown',key);window.removeEventListener('resize',resize);};
 },[menu]);
 const openOverdue=async(shuffle:boolean)=>{
  close();
  if(pending.current||randomPlayPending)return;
  pending.current=true;randomPlayPending=true;setBusy(true);
  try{
   const names=await refreshReminders();
   if(!names.length){notify('Chưa có nghệ sĩ quá hạn nghe.');return;}
   const library=getLocalLibrary();
   const art=artworkStore.get('/artwork')?.data?.artists||{};
   const choices=names.map(row=>{
    const songs=library.filter(track=>track.artist===row.name&&track.in_library!==0);
    // Avoid firing N sequential /local-stats:artist-detail SQLite queries when opening the
    // overdue-artists picker; reuse any warm cached artist detail or derive directly from RAM library.
    const detail=lastGood.get('/artist/'+encodeURIComponent(row.name))?.data;
    const earliestAdded=detail?.library?.first_added ?? songs.map(t=>t.date_added).filter((v):v is string=>!!v).sort()[0];
    const playedDates=songs.map(t=>t.last_played).filter((v):v is string=>!!v).sort();
    const latestPlayed=detail?.logged?.last ?? playedDates[playedDates.length-1];
    const metadata=artistShortcut({name:row.name,trackCount:detail?.library?.tracks??(songs.length||undefined),
     added:earliestAdded,lastPlayedAt:latestPlayed,allSongs:songs}).metadata||[];
    const formation=readFormation({name:row.name,albums:[...new Set(songs.map(track=>track.album).filter((name):name is string=>!!name))]});
    if(formation)metadata.splice(1,0,{text:String(formation.year),title:'Năm thành lập',tone:releaseTone(formation.year)});
    return {...row,image:art[row.name]||artworkStore.get('/artwork')?.data?.artists?.[row.name],metadata};
   });
   const artist=await chooseOverdueArtist(choices);if(!artist)return;
   if(!shuffle){navigation.go('artist',artist);return;}
   const snapshot=await loadPlaylistSnapshot();
   const rules=songVisibilityRules();
   const seen=new Set<string>();
   const tracks=[...getLocalLibrary().filter(track=>track.in_library!==0).map(track=>({...track,missing:false})),...Object.values(snapshot.tracks)].filter(track=>{
    const id=track.persistentId?.trim().toUpperCase();
    if(!id||seen.has(id)||track.missing||track.artist!==artist||isDislikedSong(track,rules))return false;
    seen.add(id);return true;
   }).map(track=>({persistentId:track.persistentId,title:track.title,artist:track.artist,album:track.album}));
   if(!tracks.length){notify('Chưa có bài khả dụng của '+artist+' trên máy.');return;}
   const curState=nativePlayerSnapshot().state;
   if(hasUnfinishedQueue(curState)&&!await confirmQueueReplacement(curState,{title:artist,mode:'Shuffle',trackCount:tracks.length}))return;
   const index=Math.floor(Math.random()*tracks.length);
   if(!await playSectionFromHereInNativeApp(tracks,index,'shuffle',undefined,true))throw Error('Chưa phát được nghệ sĩ.');
   notify('Đang phát '+artist+' · Shuffle');
  }catch(error){notify(error instanceof Error?error.message:'Chưa tải được nghệ sĩ.');}
  finally{pending.current=false;randomPlayPending=false;setBusy(false);}
 };
 const current:Destination|undefined=navigation.screen==='playlists'?navigation.p.playlistMode||'playlists'
  :navigation.screen==='lovedPlaylists'?'favorites'
  :navigation.screen==='releases'?'releases'
  :navigation.screen==='savedReleases'?(navigation.p.savedReleaseSource==='other'?'planned':navigation.p.savedReleaseSource==='newPlaylists'?'later':'added')
  :undefined;
 const browse=(target:Destination)=>{
  close();
  const open:Ctx['go']=(screen,id,view)=>{
   if(screen===navigation.screen){if(view)navigation.set(()=>view);return;}
   navigation.go(screen,id,view);
  };
  switch(target){
   case 'favorites': return open('lovedPlaylists');
   case 'planned': return open('savedReleases',null,{savedReleaseSource:'other'});
   case 'added': return open('savedReleases',null,{savedReleaseSource:'recentAdded'});
   case 'later': return open('savedReleases',null,{savedReleaseSource:'newPlaylists'});
   case 'releases': return open('releases',null,{releaseMode:'recent',q:''});
   case 'playlists': return open('playlists',null,{playlistMode:null,playlistFolder:'Tất cả'});
   default: return open('playlists',null,{playlistMode:target});
  }
 };
 const play=async(group:PlayGroup)=>{
  close();
  if(pending.current||randomPlayPending)return;pending.current=true;randomPlayPending=true;setBusy(true);
  try{
   const length=group==='sleep'||group==='read'?await chooseSessionLength(group):undefined;
   if(length===0)return;
   const snapshot=await loadPlaylistSnapshot();
   if(group==='mood'){
    const mood=currentPlaylistMood(),eligible=filterHiddenPlaylistsForDisplay(snapshot.playlists).filter(playlist=>matchesBasePlaylistModeRules(playlist)&&playlistMatchesMood(playlist,mood));
    const candidates:RandomCollection[]=eligible.map(playlist=>({kind:'playlist',id:playlist.id,title:playlist.name}));
    const selected=chooseRandomCollection(candidates);
    if(!selected){notify(`Chưa có playlist khả dụng cho ${PLAYLIST_MOOD_LABELS[mood]||'Mood'}.`);return;}
    const playlist=eligible.find(row=>row.id===selected.id);
    if(!playlist)return;
    const mode=isRandomShuffle(selected)?'shuffle':'play',oldestFirst=isOldestFirst(selected),oneSongPerArtist=isOneSongPerArtist(selected);
    const modeLabel=oneSongPerArtist?'Mỗi nghệ sĩ 1 bài':oldestFirst?'Lâu chưa nghe':mode==='shuffle'?'Shuffle':'Phát';
    const curState=nativePlayerSnapshot().state;
    const moodPreview=playlist.items.map(id=>snapshot.tracks[id]).filter((t):t is NonNullable<typeof t>=>!!t&&!t.disliked&&!t.missing).slice(0,5).map(t=>({title:t.title,artist:t.artist||t.albumArtist}));
    if(hasUnfinishedQueue(curState)&&!await confirmQueueReplacement(curState,{title:playlist.name,mode:modeLabel,trackCount:playlist.items.length,previewTracks:moodPreview.length>1?moodPreview:undefined}))return;
    const excluded=dislikedPersistentIds(Object.values(snapshot.tracks));
    let played=false;
    if(oneSongPerArtist){
      played=await playPlaylistOneSongPerArtistInNativeApp(playlist.id,excluded);
    }else if(mode==='shuffle'&&!oldestFirst){
      const smartRes=await playPlaylistWithShuffleStrategyInNativeApp(playlist.id,excluded,getLocalLibrary());
      played=smartRes.handled?smartRes.ok:await playPlaylistInNativeApp(playlist.id,mode,{oldestFirst},excluded,undefined,true,true);
    }else{
      played=await playPlaylistInNativeApp(playlist.id,mode,{oldestFirst},excluded,undefined,true,mode==='shuffle');
    }
    if(!played)throw Error('Chưa phát được playlist Mood đã chọn.');
    setDayPreview({group,snapshot,playlist,collection:selected});
    notify(`Mood ${PLAYLIST_MOOD_LABELS[mood]} · Đang phát ${playlist.name}${mode==='shuffle'?' · Shuffle':''}`);
    return;
   }
   if(group==='planned'){
    const library=getLocalLibrary();
    const hidden=new Set(dislikedPersistentIds([...Object.values(snapshot.tracks),...library]).map(id=>id.toUpperCase()));
    const items=listeningPlanSnapshot().filter(item=>item.kind!=='playlist'||filterHiddenPlaylistsForDisplay(snapshot.playlists).some(p=>p.id===item.id&&p.items.length));
    const songs=items.filter(item=>item.kind==='song').map(item=>{
     const track=library.find((row:any)=>(item.applePid&&String(row.persistentId||row.apple_pid||row.applePid).toUpperCase()===item.applePid.toUpperCase())||(item.id&&String(row.id||row.tid||row.track_id)===item.id));
     return {...item,applePid:track?.persistentId||item.applePid};
    }).filter(item=>!item.applePid||!hidden.has(item.applePid.toUpperCase()));
    const selected=chooseListeningPlanGroup([...items.filter(item=>item.kind!=='song'),...songs]);
    if(!selected){notify('Chưa có mục Muốn nghe có thể phát.');return;}
    let ok=false;
    let playedItems=selected.items;
    if(selected.kind==='song'){
     playedItems=shuffleListeningPlanSongs(selected.items);
     const plannedDur=playedItems.reduce((sum,it)=>sum+Math.max(0,Number(it.durationSeconds||0)),0);
     const curState=nativePlayerSnapshot().state;
     const plannedPreview=playedItems.slice(0,5).map(it=>({title:it.title,artist:it.artist}));
     if(hasUnfinishedQueue(curState)&&!await confirmQueueReplacement(curState,{title:'Muốn nghe',mode:'Shuffle',trackCount:playedItems.length,durationSec:plannedDur||undefined,previewTracks:plannedPreview.length>1?plannedPreview:undefined}))return;
     const queue=playedItems.map(item=>({persistentId:item.applePid,storeId:item.storeId,catalogUrl:item.catalogUrl,title:item.title,artist:item.artist,album:item.album,duration:item.durationSeconds}));
     ok=await playSectionFromHereInNativeApp(queue,0,'shuffle',undefined,true);
    }else{
     const item=selected.items[0],collection={...item,kind:selected.kind} as RandomCollection;
     const mode=isRandomShuffle(collection)?'shuffle':'play',oldestFirst=isOldestFirst(collection),oneSongPerArtist=isOneSongPerArtist(collection);
     const modeLabel=oneSongPerArtist?'Mỗi nghệ sĩ 1 bài':oldestFirst?'Lâu chưa nghe':mode==='shuffle'?'Shuffle':'Phát';
     const targetPl=selected.kind==='playlist'?snapshot.playlists.find(p=>p.id===item.id):undefined;
     const targetCount=targetPl?.items.length;
     const targetPreview=targetPl?targetPl.items.map(id=>snapshot.tracks[id]).filter((t):t is NonNullable<typeof t>=>!!t&&!t.disliked&&!t.missing).slice(0,5).map(t=>({title:t.title,artist:t.artist||t.albumArtist})):undefined;
     const curState=nativePlayerSnapshot().state;
     if(hasUnfinishedQueue(curState)&&!await confirmQueueReplacement(curState,{title:item.title,mode:modeLabel,trackCount:targetCount,previewTracks:targetPreview&&targetPreview.length>1?targetPreview:undefined}))return;
     if(selected.kind==='playlist'){
      if(oneSongPerArtist)ok=await playPlaylistOneSongPerArtistInNativeApp(item.id!,[...hidden]);
      else if(mode==='shuffle'&&!oldestFirst){
        const smartRes=await playPlaylistWithShuffleStrategyInNativeApp(item.id!,[...hidden],library);
        ok=smartRes.handled?smartRes.ok:await playPlaylistInNativeApp(item.id!,mode,{oldestFirst},[...hidden],undefined,true,true);
      }else ok=await playPlaylistInNativeApp(item.id!,mode,{oldestFirst},[...hidden],undefined,true,mode==='shuffle');
     }else ok=await playAlbumInNativeApp(item.artist!,item.title,mode,{oldestFirst},[...hidden],undefined,true,mode==='shuffle');
    }
    if(!ok)throw Error('Chưa phát được mục Muốn nghe đã chọn.');
    setDayPreview({group,snapshot,playlist:selected.kind==='playlist'?snapshot.playlists.find(p=>p.id===selected.items[0].id):undefined,items:playedItems,collection:selected.kind==='album'?{kind:'album',artist:selected.items[0].artist,title:selected.items[0].title}:undefined});
    notify(selected.kind==='song'?`Đang phát ${selected.items.length} bài Muốn nghe · Shuffle`:`Đang phát ${selected.items[0].title}`);
    return;
   }
   const tags=group!=='favorites'?await loadMacModeTags():undefined;
   const now=new Date();
   const eligible=filterHiddenPlaylistsForDisplay(snapshot.playlists).filter(p=>group==='favorites'?p.items.length>0&&isPlaylistFavorite(p):matchesPlaylistMode(p,group,now,tags));
   const rules=songVisibilityRules();
   if(group==='read'){
    if(!eligible.length){notify('Chưa có playlist có Read trong mô tả.');return;}
    const minutes=length!;
    const plan=readSession(eligible,snapshot.tracks,minutes,t=>isDislikedSong(t,rules),p=>isRandomShuffle({kind:'playlist',id:p.id,title:p.name}),Math.random,p=>isOldestFirst({kind:'playlist',id:p.id,title:p.name}),p=>isOneSongPerArtist({kind:'playlist',id:p.id,title:p.name}));
    if(plan.seconds<minutes*60){notify(`Các playlist Read chỉ có ${Math.floor(plan.seconds/60)} phút khả dụng. Hãy chọn thời lượng ngắn hơn.`);return;}
    const curState=nativePlayerSnapshot().state;
    const readPreview=plan.ids.map(id=>snapshot.tracks[id]).filter((t):t is NonNullable<typeof t>=>!!t).slice(0,5).map(t=>({title:t.title,artist:t.artist||t.albumArtist}));
    if(hasUnfinishedQueue(curState)&&!await confirmQueueReplacement(curState,{title:'Read',mode:'Phát',trackCount:plan.ids.length,durationSec:plan.seconds,previewTracks:readPreview.length>1?readPreview:undefined}))return;
    if(!await playReadSession(plan.ids))throw Error('Chưa phát được Read.');
    setDayPreview({group,snapshot,sources:plan.sources,length:minutes});
    notify(`Read · ${plan.ids.length} bài · 0.6→0.4x`);
    return;
   }
   const playable=group==='sleep'?eligible.filter(p=>p.items.filter(id=>{
    const track=snapshot.tracks[id];
    return track&&!track.missing&&!isDislikedSong(track,rules);
   }).length>=length!):eligible;
   if(group==='sleep'&&!playable.length){notify(`Chưa có playlist Sleep đủ ${length} bài có thể phát.`);return;}
   const excluded=dislikedPersistentIds(Object.values(snapshot.tracks));
   const candidates:RandomCollection[]=playable.map(p=>({kind:'playlist',id:p.id,title:p.name}));
   if(group==='favorites')candidates.push(...albumFavoritesSnapshot().filter(r=>r.value).map(r=>({kind:'album' as const,artist:r.artist,title:r.title})));
   const unique=[...new Map(candidates.map(row=>[randomCollectionKey(row),row])).values()];
   const selected=chooseRandomCollection(unique);if(!selected){notify(group==='day'?`Chưa có playlist hợp rule ${dayPickLabel()} (ít nhất 3 bài).`:group!=='favorites'?'Chưa có playlist có Work trong mô tả để phát.':'Chưa có album hoặc playlist yêu thích để phát.');return;}
   const mode=isRandomShuffle(selected)?'shuffle':'play',oldestFirst=isOldestFirst(selected),oneSongPerArtist=isOneSongPerArtist(selected);
   const modeLabel=oneSongPerArtist?'Mỗi nghệ sĩ 1 bài':oldestFirst?'Lâu chưa nghe':mode==='shuffle'?'Shuffle':'Phát';
   const selectedPl=selected.kind==='playlist'?snapshot.playlists.find(p=>p.id===selected.id):undefined;
   const targetCount=group==='sleep'&&length?length:selectedPl?.items.length;
   const selectedPreview=selectedPl?selectedPl.items.map(id=>snapshot.tracks[id]).filter((t):t is NonNullable<typeof t>=>!!t&&!t.disliked&&!t.missing).slice(0,5).map(t=>({title:t.title,artist:t.artist||t.albumArtist})):undefined;
   const curState=nativePlayerSnapshot().state;
   if(hasUnfinishedQueue(curState)&&!await confirmQueueReplacement(curState,{title:selected.title,mode:modeLabel,trackCount:targetCount,minutes:group==='work'?45:undefined,previewTracks:selectedPreview&&selectedPreview.length>1?selectedPreview:undefined}))return;
   const sessionMode=group==='sleep'||group==='work'?group:'';
   let ok=false;
   if(selected.kind==='playlist'){
    if(oneSongPerArtist){
      ok=await playPlaylistOneSongPerArtistInNativeApp(selected.id!,excluded,undefined,sessionMode,length);
    }else if(mode==='shuffle'&&!oldestFirst){
      const smartRes=await playPlaylistWithShuffleStrategyInNativeApp(selected.id!,excluded,getLocalLibrary(),{sessionMode,sleepCount:length});
      ok=smartRes.handled?smartRes.ok:await playPlaylistInNativeApp(selected.id!,mode,{oldestFirst},excluded,undefined,true,true,sessionMode,length);
    }else{
      ok=await playPlaylistInNativeApp(selected.id!,mode,{oldestFirst},excluded,undefined,true,mode==='shuffle',sessionMode,length);
    }
   }else{
    ok=await playAlbumInNativeApp(selected.artist!,selected.title,mode,{oldestFirst},excluded,undefined,true,mode==='shuffle');
   }
   if(!ok)throw Error('Chưa phát được mục đã chọn.');
   setDayPreview({group,snapshot,length,playlist:selected.kind==='playlist'?snapshot.playlists.find(p=>p.id===selected.id):undefined,collection:selected});
   notify(`Đang phát ${selected.title}${mode==='shuffle'?' · Shuffle':''}`);
  }catch(e){notify(e instanceof Error?e.message:'Chưa phát random được.');}
  finally{pending.current=false;randomPlayPending=false;setBusy(false);}
 };
 useEffect(()=>{
  if(!dayPreview)return;
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!pending.current)dismissPreview();};
  window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
 },[dayPreview]);
 const openErasJourney=async(playNow:boolean)=>{
  close();
  if(!playNow){
   navigation.go('insights','eras',{focusEraId:''});
   return;
  }
  if(pending.current||randomPlayPending)return;
  pending.current=true;randomPlayPending=true;setBusy(true);
  try{
   const loaded=await loadSharedMusicalEras();
   const weeks=loaded.weeks||[];
   const months=loaded.months||[];
   const hasPre2024=(weeks[0]?.startDate||months[0]?.month||'2024-12')<'2024-06';
   const legacy=resolveEffectiveLegacyEras(readLegacyEditorState(),hasPre2024);
   const library=getLocalLibrary();
   const preview=buildMusicalJourneyPreview(loaded.result,weeks,legacy,library,{
    buckets:['0324_now'],
    songsPerEra:1,
    includeOngoing:true,
    legacyPickSeed:Math.floor(Math.random()*997),
    maxMinutes:60,
   });
   const queue=buildShuffledJourneyPlaybackQueue(preview.orderedQueue,60,Date.now());
   if(!queue.length)throw Error('Không có bài khả dụng cho Hành trình Eras.');
   const totalSec=queue.reduce((s,t)=>s+(Number(t.duration)||0),0);
   const totalMins=Math.max(1,Math.round(totalSec/60));
   const curState=nativePlayerSnapshot().state;
   const eraPreview=queue.map(t=>({title:String(t.title||'').trim(),artist:t.artist})).filter(t=>!!t.title).slice(0,5);
   if(hasUnfinishedQueue(curState)&&!await confirmQueueReplacement(curState,{title:'Hành trình Eras',mode:'Phát',trackCount:queue.length,durationSec:totalSec||undefined,previewTracks:eraPreview.length>1?eraPreview:undefined}))return;
   const resolved=await catalogQueueItems(queue);
   const ok=await playSectionFromHereInNativeApp(resolved,0,'play',eraJourneyBonusIntent(resolved),true,undefined,false,undefined,'Hành trình Eras · 1h');
   if(!ok)throw Error('Chưa phát được Hành trình Eras.');
   notify(`Đang phát Hành trình Eras (${resolved.length} bài · ~${totalMins} phút · +0.5x thưởng)`);
  }catch(e){notify(e instanceof Error?e.message:'Chưa phát được Hành trình Eras.');}
  finally{pending.current=false;randomPlayPending=false;setBusy(false);}
 };
 const paths={savedQueue:'M4 6h16 M4 11h10 M4 16h10 M17 11l5 3-5 3Z',todayReplay:'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2',read:'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14',trigger:'M8 5.5v13l10-6.5-10-6.5Z',planned:'M6 3h12v18l-6-4-6 4Z',favorites:'M12 21 3.6 12.6a5.65 5.65 0 0 1 8-8L12 5l.4-.4a5.65 5.65 0 0 1 8 8Z',sleep:'M20 15.5A8.5 8.5 0 0 1 8.5 4a8.5 8.5 0 1 0 11.5 11.5Z',work:'M4 7h16v13H4Z M8 7V4h8v3 M4 12h16 M10 12v3h4v-3',mood:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM8.5 9.5h.01M15.5 9.5h.01M8 14c1 2 7 2 8 0',eras:'M6 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM8.5 18.5H17a3 3 0 0 0 0-6H7a3 3 0 0 1 0-6h8.5M18 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z'};
 const icon=(group:keyof typeof paths)=><svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[group]} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/></svg>;
 const items=<>
    <PlayMenuItem sidebar={sidebar} current={false} browse={()=>void openOverdue(false)} play={()=>void openOverdue(true)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2" fill="none" stroke="currentColor" strokeWidth="1.7"/></svg><strong className="overdue-artist-name">{singleReminder?.name||(remindersReady?reminderArtists.length+' Artists':'Artists…')}</strong>
      {singleReminder&&<small className="overdue-artist-metrics" title={overdueArtistMetrics(singleReminder).title}>{overdueArtistMetrics(singleReminder).text}</small>}
    </PlayMenuItem>
    {([['mood','Mood'],['day',dayPickLabel()],['eras','Eras'],['favorites','Yêu thích'],['planned','Muốn nghe'],['sleep','Sleep'],['work','Work'],['read','Read']] as const).map(([group,name])=>
      group==='eras'
        ? <PlayMenuItem sidebar={sidebar} key="eras" current={false} browse={()=>void openErasJourney(false)} play={()=>void openErasJourney(true)}>
            {icon('eras')}<strong>Eras</strong>
          </PlayMenuItem>
        : <PlayMenuItem sidebar={sidebar} key={group} current={current===group} browse={()=>browse(group)} play={()=>void play(group)}>
        {group==='day'?<Icon icon="zi-calendar"/>:icon(group)}<strong>{group==='mood'?PLAYLIST_MOOD_LABELS[currentPlaylistMood()]:name}</strong>
        {(group==='sleep'||group==='work')&&<small>
          <svg viewBox="0 0 24 24" role="img" aria-label="Shuffle"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
          {group==='sleep'?<span aria-label="3 hoặc 5 bài">3/5♪</span>:'≤45 phút'}
        </small>}
      </PlayMenuItem>)}
    {savedQueueCount>1&&<PlayMenuItem sidebar={sidebar} current={false} browse={()=>browse('later')} play={()=>{
      const sq=savedQueues[0];if(!sq)return;
      setMenu(null);
      const totalSec=sq.items.reduce((sum,it)=>sum+Math.max(0,Number(it.duration||0)),0);
      void runQueueReplacement(nativePlayerSnapshot().state,()=>{
        const items=toNativeQueueItems(sq);
        void playSectionFromHereInNativeApp(items,0,'play',undefined,false,undefined,false,undefined,sq.title).then(ok=>{
          if(ok)deleteSavedQueue(sq.id);
          notify(ok?`Đang phát lại queue cũ (${items.length} bài).`:'Phát lại queue chỉ hỗ trợ trên ứng dụng Mac / iPhone.');
        });
      },{title:sq.title||'Queue cũ',trackCount:sq.items.length,durationSec:totalSec||undefined});
    }}>
      {icon('savedQueue')}<strong>Queue ({savedQueueCount})</strong>
    </PlayMenuItem>}
    {!sidebar&&<div role="separator" className="random-play-divider"/>}
    {shortcuts.map(([key,label,path])=><button key={key} type="button" role={sidebar?undefined:'menuitem'} aria-current={current===key?"page":undefined} onClick={()=>browse(key)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
      <strong>{label}</strong>
    </button>)}
 </>;
 return <>
  {sidebar?items:<button ref={trigger} type="button" className={`notification-bell random-favorite-play${menu?' is-active':''}`} aria-label="Chọn chế độ phát random" title="Phát random" aria-haspopup="menu" aria-expanded={!!menu} disabled={busy} aria-busy={busy} onClick={()=>{
   if(menu){close();return;}
   const rect=trigger.current!.getBoundingClientRect();
   const mobile=window.innerWidth<768;
   const content=document.querySelector<HTMLElement>('.screen-foreground');
   const padding=content?parseFloat(getComputedStyle(content).paddingLeft):16;
   setMenu(mobile?{top:rect.bottom+8,right:Math.max(12,padding||16)}:{top:rect.bottom+8,right:Math.max(12,window.innerWidth-rect.right)});
  }}>{icon('trigger')}</button>}
  {dayPreview&&createPortal(<div className="shortcut-backdrop" onClick={dismissPreview}>
   <section className="shortcut-sheet day-picks-preview" role="dialog" aria-modal="true" aria-labelledby="day-preview-title" tabIndex={-1} ref={element=>element?.focus()} onKeyDown={e=>{if(e.key==='Tab')e.preventDefault();}} onClick={e=>e.stopPropagation()}>
    <div className="playback-review-header"><h2 id="day-preview-title">{dayPreview.group==='day'?`${dayPickLabel()} · Day Picks`:({favorites:'Yêu thích',planned:'Muốn nghe',sleep:'Sleep',work:'Work',read:'Read',mood:'Mood'} as const)[dayPreview.group]}</h2>{(dayPreview.group==='sleep'||dayPreview.group==='work'||dayPreview.group==='read')&&<span className="playback-review-features">{dayPreview.group==='work'? '≤45 phút':dayPreview.group==='read'?`${dayPreview.length} phút · Sleep`:`${dayPreview.length} bài`}</span>}</div>
    {dayPreview.sources||dayPreview.playlist?<div className="playback-review-items">{(dayPreview.sources??[dayPreview.playlist!]).map(playlist=><div className="day-picks-preview-heading" key={playlist.id}>
     <PlaylistMenuCover name={playlist.name} items={playlist.items} artwork={artworkStore.get('/artwork')?.data?.tracks||{}} cover={fixedPlaylistCover(playlist)}/>
     <PlaylistMenuMetadata playlist={playlist} review forceShuffle={dayPreview.group==='sleep'||dayPreview.group==='work'}/>
    </div>)}    </div>:<div className="playback-review-items">{(dayPreview.collection?[{...dayPreview.collection,kind:'album' as const}]:dayPreview.items||[]).map((item,index)=>{
     const art=artworkStore.get('/artwork')?.data;
     const image=('image' in item?item.image:undefined)||(item.kind==='album'?art?.albums?.[`${item.artist}\u001f${item.title}`]:art?.tracks?.[item.id||'']);
     const tracks=item.kind==='album'?Object.values(dayPreview.snapshot.tracks).filter(t=>t.artist===item.artist&&t.album===item.title):[];
     const duration=item.kind==='album'?tracks.reduce((sum,t)=>sum+(t.duration||0),0):('durationSeconds' in item?item.durationSeconds:0);
     const song=item.kind==='song'?getLocalLibrary().find((row:any)=>(item.applePid&&String(row.persistentId||row.apple_pid||'').toUpperCase()===item.applePid.toUpperCase())||(item.id&&String(row.id||row.tid||row.track_id)===item.id)):undefined;
     const stored=item.kind==='song'&&item.applePid?dayPreview.snapshot.tracks[item.applePid]:undefined;
     const metadata=trackMetadata({...stored,...song,year:song?.year||stored?.year,date_added:song?.date_added||stored?.dateAdded,last_played:song?.last_played||stored?.lastPlayed,duration_s:duration||song?.duration_s||stored?.duration},vnToday());
     if(item.kind==='song')return <div className="playback-review-song" key={index}>
      <span className="playback-review-song-cover">{image?<img src={image} alt=""/>:<span>{item.title.slice(0,2)}</span>}</span>
      <span className="playback-review-song-copy">
       <SongTitle trackId={String((item as any).id || (item as any).tid || '') || undefined} title={item.title} items={metadata}/>
       <span className="playback-review-song-meta"><span className="playback-review-song-artist">{item.artist}</span><MusicMetadata items={metadata.filter(m=>m.title!=='Độ dài bài hát'&&m.title!=='Sao tự tính')}/></span>
      </span>
     </div>;
     return <div className="day-picks-preview-heading" key={index}>
      <span className="playlist-menu-cover has-fixed-cover">{image?<img src={image} alt=""/>:<span>{item.title.slice(0,2)}</span>}</span>
     <span className="playlist-menu-heading-copy"><span className="shortcut-song-label">{item.kind==='album'?'Album':'Bài hát'}</span><strong className="shortcut-song-title">{item.title}{item.kind==='album'&&<><RandomShuffleMark item={{kind:'album',title:item.title,artist:item.artist}}/><OldestFirstMark item={{kind:'album',title:item.title,artist:item.artist}}/></>}</strong><span>{item.artist}</span><small>{tracks.length>0?`${tracks.length}♪ · `:''}{duration?`${Math.floor(duration/60)}:${String(Math.floor(duration%60)).padStart(2,'0')}`:''}</small></span>
     </div>;
    })}</div>}
   </section>
  </div>,document.body)}
  {menu&&createPortal(<div className="random-play-menu-backdrop" onClick={close}>
   <div ref={panel} role="menu" aria-label="Phát random" className="random-play-menu" style={menu} onClick={e=>e.stopPropagation()} onKeyDown={e=>{
    const buttons=Array.from(panel.current?.querySelectorAll('button')||[]);
    const index=buttons.indexOf(document.activeElement as HTMLButtonElement);
    if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
     e.preventDefault();buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+(e.key==='ArrowDown'?1:buttons.length-1))%buttons.length]?.focus();
    }
    if(e.key==='Tab')close();
   }}>
    {items}
   </div>
  </div>,document.body)}
 </>;
}
