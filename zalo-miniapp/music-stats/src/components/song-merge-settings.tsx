import {useEffect,useState} from 'react';
import {getFresh} from '@/lib/api';
import type {Ctx} from '@/vm';

type Merge={id:string;kind:'transfer'|'alias';sourceTitle:string;sourceArtist:string;sourceAlbum:string;targetId:string;targetTitle:string;targetArtist:string;targetAlbum:string;updatedAt:string|null};
export function SongMergeSettings({c}:{c:Ctx}) {
  const [rows,setRows]=useState<Merge[]|null>(null),[error,setError]=useState(false),[open,setOpen]=useState(false),[query,setQuery]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{
    let active=true;setError(false);
    getFresh('/settings/song-merges').then(result=>{
      if(!Array.isArray(result?.rows))throw new Error('invalid merges');
      if(active)setRows(result.rows);
    }).catch(()=>{if(active)setError(true);});
    return()=>{active=false;};
  },[attempt]);
  const needle=query.trim().normalize('NFC').toLocaleLowerCase('vi');
  const visible=(rows||[]).filter(r=>[r.sourceTitle,r.sourceArtist,r.targetTitle,r.targetArtist,r.sourceAlbum,r.targetAlbum].join(' ').normalize('NFC').toLocaleLowerCase('vi').includes(needle));
  return <>
    <button type="button" className="cap song-merge-heading" aria-expanded={open} onClick={()=>setOpen(!open)}><span>Gộp bài hát</span><b>{rows?.length??'—'}</b><i aria-hidden="true">{open?'⌃':'⌄'}</i></button>
    <div className="group song-merge-settings">
      {error&&<div className="song-merge-status sub13" role="status">Chưa tải được danh sách. <button type="button" className="discovery-action" onClick={()=>setAttempt(n=>n+1)}>Thử lại</button></div>}
      {open&&<>
        {!rows&&!error&&<div className="song-merge-status sub13" role="status">Đang tải…</div>}
        {!!rows?.length&&<input className="song-merge-search" aria-label="Tìm bài đã gộp" placeholder="Tìm bài hát, nghệ sĩ" value={query} onChange={e=>setQuery(e.target.value)}/>}
        {rows&&visible.length===0&&<div className="song-merge-status sub13">{rows.length?'Không tìm thấy bài phù hợp.':'Chưa có bài đã gộp.'}</div>}
        {visible.map(r=><button type="button" key={r.id} className="song-merge-row" onClick={()=>c.go('song',r.targetId)} aria-label={`Mở bài nhận dữ liệu: ${r.targetTitle} · ${r.targetArtist}`}>
          <small className="t3">{r.kind==='transfer'?'Đã chuyển dữ liệu':'Gộp tên bài'}{r.updatedAt?` · ${new Date(r.updatedAt.replace(' ','T')+'Z').toLocaleDateString('vi-VN')}`:''}</small>
          <span className="song-merge-source">{r.sourceTitle}</span>
          <small className="t3">{[r.sourceArtist,r.sourceAlbum].filter(Boolean).join(' · ')}</small>
          <strong className="song-merge-target">↳ {r.targetTitle}</strong>
          <small className="t3">{[r.targetArtist,r.targetAlbum].filter(Boolean).join(' · ')}</small>
        </button>)}
      </>}
    </div>
  </>;
}
