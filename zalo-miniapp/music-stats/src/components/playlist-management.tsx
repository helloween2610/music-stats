import {playlistRemovalSelection} from '@/lib/playlist-removal';
import {useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {MAC_APP,MAC_DESKTOP} from '@/config';
import {loadPlaylistSnapshot,refreshPlaylistSnapshotNow,type Playlist} from '@/lib/playlists';
import {macPlaylistFolders,macPlaylistMetadata,managePlaylistInMac} from '@/lib/ios-bridge';

type Action='create'|'folder'|'update'|'duplicate'|'move'|'remove';
type Request={action:Action;playlist?:Playlist;playlistId?:string;pids?:string[];indices?:number[];folderName?:string;complete?:()=>void};
const EVENT='stats:manage-playlist';
export function requestPlaylistManagement(request:Request){window.dispatchEvent(new CustomEvent(EVENT,{detail:request}));}
export function PlaylistManagementActions({playlist,close}:{playlist:Playlist;close:()=>void}){
 if(!MAC_DESKTOP)return null;
 return <><button className="shortcut-icon-action playlist-duplicate-action" aria-label="Duplicate playlist" title="Duplicate playlist" onClick={()=>{close();requestPlaylistManagement({action:'duplicate',playlist});}}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" style={{width:22,height:22}}><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M15 5V4H4v11h1"/></svg></button><button className="shortcut-icon-action playlist-move-action" aria-label="Move playlist" title="Chuyển thư mục" onClick={()=>{close();requestPlaylistManagement({action:'move',playlist});}}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" style={{width:22,height:22}}><path d="M20 10V7H11L9 4H3v16h17v-4M12 13h10m-3-3 3 3-3 3"/></svg></button></>;
}
export function PlaylistCreateActions(){return MAC_DESKTOP?<div className="playlist-create-actions"><button onClick={()=>requestPlaylistManagement({action:'create'})}>＋ Playlist</button><button onClick={()=>requestPlaylistManagement({action:'folder'})}>＋ Thư mục</button></div>:null;}
function PlaylistFolderPicker({value,options,disabled,onChange}:{value:string;options:{id:string;name:string}[];disabled:boolean;onChange:(value:string)=>void}){
 const [open,setOpen]=useState(false),id=useId();
 const rows=[{id:'',name:'Ngoài thư mục'},...options];
 return <div className="playlist-folder-picker" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false);}} onKeyDown={e=>{if(e.key==='Escape'&&open){e.preventDefault();e.stopPropagation();setOpen(false);}}}>
  <span id={`${id}-label`}>Thư mục</span>
  <button type="button" className="playlist-folder-picker-trigger" aria-labelledby={`${id}-label ${id}-value`} aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-list`} disabled={disabled} onClick={()=>setOpen(!open)}><span id={`${id}-value`}>{rows.find(row=>row.id===value)?.name||'Ngoài thư mục'}</span><span aria-hidden="true">⌄</span></button>
  {open&&<div id={`${id}-list`} className="playlist-folder-options" role="listbox" aria-label="Thư mục">{rows.map(row=><button type="button" role="option" aria-selected={row.id===value} key={row.id} onClick={()=>{onChange(row.id);setOpen(false);}}>{row.name}<span aria-hidden="true">{row.id===value?'✓':''}</span></button>)}</div>}
 </div>;
}
export function PlaylistManagementHost({notify}:{notify:(message:string)=>void}){
 const [request,setRequest]=useState<Request|null>(null),[playlist,setPlaylist]=useState<Playlist>();
 const [name,setName]=useState(''),[description,setDescription]=useState(''),[folder,setFolder]=useState('');
 const [folders,setFolders]=useState<{id:string;name:string}[]>([]),[expected,setExpected]=useState<string[]>([]),[selected,setSelected]=useState<number[]>([]);
 const [busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState('');
 const dialog=useRef<HTMLDialogElement>(null),pending=useRef(false),generation=useRef(0);
 useEffect(()=>{const listener=(event:Event)=>{
   if(pending.current)return;
   const r=(event as CustomEvent<Request>).detail,g=++generation.current;
   setRequest(r);setError('');setLoading(true);setFolder('');setFolders([]);setExpected([]);setSelected([]);
   setPlaylist(r.playlist);setName(r.action==='duplicate'?`${r.playlist?.name||''} copy`:r.playlist?.name||'');setDescription(r.playlist?.description||'');
   void (async()=>{try{
     const snapshot=await loadPlaylistSnapshot();
     let p=snapshot?.playlists.find(p=>p.id===(r.playlist?.id||r.playlistId))||r.playlist;
     if(g!==generation.current)return;
     if(p&&MAC_APP&&r.action!=='remove'){p={...p,...await macPlaylistMetadata(p.id)};if(g!==generation.current)return;}
     setPlaylist(p);
     if(p){setName(r.action==='duplicate'?`${p.name} copy`:p.name);setDescription(p.description||'');}
     if(r.action==='remove'){
       if(!p||!r.pids?.length)throw new Error('Chỉ gỡ được bài từ playlist đang xem.');
       const ids=p.items.map(id=>snapshot?.tracks[id]?.persistentId||'');
       if(ids.some(id=>!id))throw new Error('Chưa đọc đủ danh sách bài. Hãy tải lại playlist.');
       const indices=playlistRemovalSelection(ids,r.pids,r.indices||[]);
       if(!indices.length)throw new Error('Không tìm thấy bài được chọn trong playlist.');
       setExpected(ids);setSelected(indices);
     }
     if(['create','folder','duplicate','move'].includes(r.action)){
       const rows=MAC_APP?await macPlaylistFolders():(snapshot?.folders||[]).map(name=>({id:name,name}));
       if(g!==generation.current)return;
       setFolders(rows);
       const target=r.folderName||'01_CREATIVE';
       const matches=[{id:'',name:'Apple Music'},...rows].filter(f=>f.name===target);
       if(matches.length===1){
         setFolder(matches[0].id);
         if(r.folderName&&p&&MAC_APP){
           pending.current=true;setBusy(true);
           try {await managePlaylistInMac({action:'move',playlist:p.id,expectedName:p.name,folder:matches[0].id});try {await refreshPlaylistSnapshotNow(true);notify('Đã chuyển playlist trong Apple Music.');}catch{notify('Đã chuyển trong Music; cần tải lại danh sách Stats.');}setRequest(null);}
           finally {pending.current=false;setBusy(false);}
         }
       }
       else if(r.folderName)throw new Error('Không xác định được đúng thư mục. Hãy chọn bên dưới.');
     }
   }catch(e){if(g===generation.current)setError(e instanceof Error?e.message:'Không đọc được playlist.');}
   finally{if(g===generation.current)setLoading(false);}})();
 };window.addEventListener(EVENT,listener);return()=>{generation.current++;window.removeEventListener(EVENT,listener);};},[]);
 useEffect(()=>{if(request&&!dialog.current?.open)dialog.current?.showModal();},[request]);
 const dismiss=()=>{if(!pending.current){generation.current++;setRequest(null);}};
 if(!request)return null;
 const title={create:'Tạo playlist',folder:'Tạo thư mục',update:'Sửa playlist',duplicate:'Duplicate playlist',move:'Chuyển thư mục',remove:'Gỡ khỏi playlist'}[request.action];
 const submit=async()=>{
   if(pending.current)return;
   pending.current=true;setBusy(true);setError('');
   try{
     await managePlaylistInMac({action:request.action,playlist:playlist?.id||'',expectedName:playlist?.name||'',expectedDescription:playlist?.description||'',name,description,folder,expected:JSON.stringify(expected),selected:JSON.stringify(selected)});
     try {await refreshPlaylistSnapshotNow(true);notify('Đã cập nhật playlist trong Apple Music.');}catch{notify('Đã lưu trong Music; cần tải lại danh sách Stats.');}
     request.complete?.();setRequest(null);
   }catch(e){setError(e instanceof Error?e.message:'Chưa cập nhật được.');await refreshPlaylistSnapshotNow(true).catch(()=>{});}
   finally{pending.current=false;setBusy(false);}
 };
 return createPortal(<dialog ref={dialog} className="playlist-management-dialog" aria-label={title} onCancel={e=>{e.preventDefault();dismiss();}} onClick={e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismiss();}}}>
 <form onSubmit={e=>{e.preventDefault();void submit();}}><h2>{title}</h2>
 {['create','folder','update','duplicate'].includes(request.action)&&<label>Tên<input value={name} required maxLength={1000} disabled={busy||loading} onChange={e=>setName(e.target.value)}/></label>}
 {['create','update','duplicate'].includes(request.action)&&<label>Mô tả<textarea value={description} maxLength={10000} disabled={busy||loading} onChange={e=>setDescription(e.target.value)}/></label>}
 {['create','folder','duplicate','move'].includes(request.action)&&<PlaylistFolderPicker disabled={busy||loading} value={folder} options={folders} onChange={setFolder}/>}
 {request.action==='remove'&&<p>Gỡ {selected.length} mục bài hát khỏi “{playlist?.name}”? Các bài vẫn được giữ trong thư viện.</p>}
 {loading&&<p role="status">Đang đọc playlist…</p>}{error&&<p role="alert">{error}</p>}
 <div className="playlist-management-buttons"><button type="button" disabled={busy} onClick={dismiss}>Huỷ</button><button type="submit" disabled={busy||loading||(request.action==='remove'&&!selected.length)}>{busy?'Đang lưu…':request.action==='remove'?'Gỡ bài':'Lưu'}</button></div>
 </form></dialog>,document.body);
}

// Hold, then drop onto an exact existing folder; ambiguous destinations open the picker.
export function usePlaylistFolderDrag(playlist:Playlist){
 const state=useRef<{timer?:number;x:number;y:number;active:boolean;blocked:boolean}>({x:0,y:0,active:false,blocked:false});
 useEffect(()=>()=>{clearTimeout(state.current.timer);document.body.classList.remove('playlist-folder-dragging');},[]);
 const cancel=()=>{clearTimeout(state.current.timer);state.current.active=false;document.body.classList.remove('playlist-folder-dragging');document.querySelectorAll('.playlist-folder-drop').forEach(n=>n.classList.remove('playlist-folder-drop'));};
 return {
  down:(e:React.PointerEvent)=>{if(!MAC_DESKTOP||e.button!==0)return;cancel();state.current={x:e.clientX,y:e.clientY,active:false,blocked:false,timer:window.setTimeout(()=>{state.current.active=true;state.current.blocked=true;document.body.classList.add('playlist-folder-dragging');},520)};e.currentTarget.setPointerCapture(e.pointerId);},
  move:(e:React.PointerEvent)=>{const s=state.current;if(!s.active){if(Math.hypot(e.clientX-s.x,e.clientY-s.y)>10)clearTimeout(s.timer);return;}document.querySelectorAll('.playlist-folder-drop').forEach(n=>n.classList.remove('playlist-folder-drop'));document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-playlist-folder]')?.classList.add('playlist-folder-drop');},
  up:(e:React.PointerEvent)=>{const active=state.current.active;const target=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-playlist-folder]');cancel();if(active&&target)requestPlaylistManagement({action:'move',playlist,folderName:target.dataset.playlistFolder});},
  cancel,consume:()=>{const value=state.current.blocked;state.current.blocked=false;return value;}
 };
}
