import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {longPress} from '@/lib/long-press';
import {isOldestFirst,isOneSongPerArtist,isRandomShuffle,randomPlaybackSnapshot,subscribeRandomPlayback,syncRandomPlayback,toggleOldestFirst,toggleOneSongPerArtist,toggleRandomShuffle} from '@/lib/random-playback';
import type {RandomCollection} from '../../../../shared/random-playback';
import {ShortcutIconLabel} from './shortcut-action-icon';
export function FavoriteAction({item,favorite,onToggle,disabled=false,onError}:{item:RandomCollection;favorite:boolean;onToggle:()=>void;disabled?:boolean;onError:(message:string)=>void}){
 const [editShuffle,setEditShuffle]=useState(false);
 useSyncExternalStore(subscribeRandomPlayback,randomPlaybackSnapshot,randomPlaybackSnapshot);
 const shuffle=isRandomShuffle(item),oldestFirst=isOldestFirst(item),oneSongPerArtist=isOneSongPerArtist(item),gesture=useRef<ReturnType<typeof longPress>>();
 if(!gesture.current)gesture.current=longPress(()=>setEditShuffle(value=>!value));
 useEffect(()=>{void syncRandomPlayback();const cancel=()=>gesture.current?.cancel();window.addEventListener('scroll',cancel,true);return()=>{cancel();window.removeEventListener('scroll',cancel,true);};},[]);
 const label=editShuffle?(shuffle?'Tắt Shuffle khi phát random':'Bật Shuffle khi phát random'):(favorite?'Bỏ yêu thích':'Yêu thích');
 const toggleShuffle=()=>{try{toggleRandomShuffle(item);}catch{onError('Chưa lưu được lựa chọn. Hãy thử lại.');}};
 const toggleOldest=()=>{try{toggleOldestFirst(item);}catch{onError('Chưa lưu được lựa chọn. Hãy thử lại.');}};
 const toggleArtistShuffle=()=>{try{toggleOneSongPerArtist(item);}catch{onError('Chưa lưu được lựa chọn. Hãy thử lại.');}};
 return <>
 <button type="button" className={`shortcut-icon-action playlist-favorite-action${(editShuffle?shuffle:favorite)?' is-active':''}${editShuffle?' is-editing':''}`} disabled={disabled} aria-label={label} aria-pressed={editShuffle?shuffle:favorite} title={label+' · Giữ để chọn cách phát random'}
 onPointerDown={e=>{if(e.isPrimary&&e.button===0)gesture.current?.start(e.clientX,e.clientY);}}
 onPointerMove={e=>gesture.current?.move(e.clientX,e.clientY)} onPointerUp={()=>gesture.current?.end()} onPointerCancel={()=>gesture.current?.cancel()} onPointerLeave={()=>gesture.current?.cancel()}
 onContextMenu={e=>{e.preventDefault();gesture.current?.blockClick();setEditShuffle(v=>!v);}}
 onKeyDown={e=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){e.preventDefault();setEditShuffle(v=>!v);}}}
 onClick={()=>{if(gesture.current?.consumeClick())return;if(editShuffle)toggleShuffle();else onToggle();}}>
 <ShortcutIconLabel label={label} kind={editShuffle?'shuffle':'favorite'}/>
 </button>
 {editShuffle&&<button type="button" className={`shortcut-icon-action oldest-first-action${oldestFirst?' is-active':''}`} disabled={disabled} aria-label={oldestFirst?'Tắt ưu tiên bài lâu chưa nghe':'Phát các bài lâu chưa nghe trước'} aria-pressed={oldestFirst} title="Chọn cách phát random: bài lâu chưa nghe trước" onClick={toggleOldest}><ShortcutIconLabel label={oldestFirst?'Tắt ưu tiên bài lâu chưa nghe':'Bài lâu chưa nghe trước'} kind="oldestFirst"/></button>}
 {editShuffle&&item.kind==='playlist'&&<button type="button" className={`shortcut-icon-action artist-shuffle-mode-action${oneSongPerArtist?' is-active':''}`} disabled={disabled} aria-label={oneSongPerArtist?'Tắt Shuffle mỗi nghệ sĩ một bài':'Shuffle mỗi nghệ sĩ một bài'} aria-pressed={oneSongPerArtist} title="Shuffle · mỗi nghệ sĩ 1 bài" onClick={toggleArtistShuffle}><ShortcutIconLabel label={oneSongPerArtist?'Tắt mỗi nghệ sĩ 1 bài':'Mỗi nghệ sĩ 1 bài'} kind="artistShuffle"/></button>}
 </>;
}
