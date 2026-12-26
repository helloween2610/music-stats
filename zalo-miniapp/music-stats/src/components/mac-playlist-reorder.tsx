import {playlistMoveOrder} from '@/lib/playlist-move';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {MAC_DESKTOP} from '@/config';
import {reorderPlaylistInMac} from '@/lib/ios-bridge';
import {refreshPlaylistSnapshotNow} from '@/lib/playlists';

/** Only manual playlist order is editable; all original occurrences are submitted. */
export function MacPlaylistReorder({playlist,ids,enabled,notify,children}:{playlist:string;ids:string[];enabled:boolean;notify:(message:string)=>void;children:ReactNode}) {
 const host=useRef<HTMLDivElement>(null),pending=useRef(false),blocked=useRef(0);
 const [busy,setBusy]=useState(false),[drag,setDrag]=useState<{from:number;to:number;selected:number[]}|null>(null);
 const latest=useRef({playlist,ids,enabled,notify});latest.current={playlist,ids,enabled,notify};
 useEffect(()=>{
  const root=host.current;if(!root||!MAC_DESKTOP)return;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let state:{pointer:number;x:number;y:number;from:number;to:number;selected:number[];active:boolean;ids:string[];playlist:string}|null=null;
  const cleanup=()=>{clearTimeout(timer);state=null;setDrag(null);document.body.classList.remove('playlist-reordering');};
  const down=(e:PointerEvent)=>{
   if(!latest.current.enabled||pending.current||e.button!==0||!e.isPrimary||e.metaKey||e.shiftKey||e.ctrlKey||e.altKey)return;
   const row=(e.target as Element)?.closest<HTMLElement>('[data-playlist-order-index]');
   if(!row||!root.contains(row)||(e.target as Element).closest('[data-shortcut-action]'))return;
   const selected=Array.from(root.querySelectorAll<HTMLElement>('[data-playlist-order-index]'))
     .filter(node=>node.querySelector('.is-bulk-selected')).map(node=>Number(node.dataset.playlistOrderIndex));
   const pressed=Number(row.dataset.playlistOrderIndex);
   const moving=selected.length?selected:[pressed], from=moving.includes(pressed)?pressed:moving[0];
   state={pointer:e.pointerId,x:e.clientX,y:e.clientY,from,to:from,selected:moving,active:false,ids:[...latest.current.ids],playlist:latest.current.playlist};
   timer=setTimeout(()=>{if(!state)return;state.active=true;blocked.current=Date.now()+1500;document.body.classList.add('playlist-reordering');setDrag({from:state.from,to:state.to,selected:state.selected});},520);
  };
  const move=(e:PointerEvent)=>{
   if(!state||state.pointer!==e.pointerId)return;
   if(!state.active){if(Math.hypot(e.clientX-state.x,e.clientY-state.y)>10)cleanup();return;}
   e.preventDefault();blocked.current=Date.now()+1500;
   const row=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-playlist-order-index]');
   if(row&&root.contains(row)){state.to=Number(row.dataset.playlistOrderIndex);setDrag({from:state.from,to:state.to,selected:state.selected});}
  };
  const up=(e:PointerEvent)=>{
   if(!state||state.pointer!==e.pointerId)return;
   const finished=state;cleanup();if(!finished.active)return;
   e.preventDefault();blocked.current=Date.now()+1500;
   const order=playlistMoveOrder(finished.ids.length,finished.selected,finished.from,finished.to);
   if(order.every((value,index)=>value===index))return;
   if(finished.playlist!==latest.current.playlist||JSON.stringify(finished.ids)!==JSON.stringify(latest.current.ids)){latest.current.notify('Playlist vừa thay đổi. Hãy kéo lại.');return;}
   pending.current=true;setBusy(true);
   void reorderPlaylistInMac(finished.playlist,finished.ids,finished.from,finished.to,finished.selected)
    .then(async()=>{latest.current.notify('Đã đổi thứ tự trong Apple Music.');await refreshPlaylistSnapshotNow(true,finished.playlist);})
    .catch(error=>latest.current.notify(error instanceof Error?error.message:'Chưa đổi được thứ tự playlist.'))
    .finally(()=>{pending.current=false;setBusy(false);});
  };
  const cancel=()=>cleanup();
  root.addEventListener('pointerdown',down,true);window.addEventListener('pointermove',move,{passive:false});window.addEventListener('pointerup',up);window.addEventListener('pointercancel',cancel);window.addEventListener('blur',cancel);
  return()=>{cleanup();root.removeEventListener('pointerdown',down,true);window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',cancel);window.removeEventListener('blur',cancel);};
 },[]);
 if(!MAC_DESKTOP)return <>{children}</>;
 return <div ref={host} className="mac-playlist-reorder" aria-busy={busy} onClickCapture={e=>{if(busy||Date.now()<blocked.current){e.preventDefault();e.stopPropagation();}}}>
  {busy&&<div className="playlist-reorder-status" role="status">Đang lưu thứ tự vào Apple Music…</div>}
  <div data-drag-from={drag?.from} data-drag-to={drag?.to}>{children}</div>
  {drag&&<style>{`${drag.selected.map(index=>`.mac-playlist-reorder [data-playlist-order-index="${index}"]`).join(',')}{opacity:.5}.mac-playlist-reorder [data-playlist-order-index="${drag.to}"]{box-shadow:inset 0 ${drag.to>drag.from?'-2':'2'}px var(--meta-gray)}`}</style>}
 </div>;
}
