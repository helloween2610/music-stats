import {overdueArtistMetrics,overdueDaysTone,type OverdueArtist} from './overdue-artists';
import type {NativePlayerState} from './ios-bridge';
import {saveQueueFromPlayerState} from './saved-queues';

export type QueuePreviewTrack = {
 title: string;
 artist?: string;
};

export type QueueReplacementTarget = {
 title?: string;
 mode?: string;
 trackCount?: number;
 durationSec?: number;
 minutes?: number;
 previewTracks?: QueuePreviewTrack[];
};

function fmtMinutesLabel(totalSec:number){
 const mins=Math.max(1,Math.round(totalSec/60));
 const h=Math.floor(mins/60),m=mins%60;
 return h>0?(m>0?`${h}g ${m}p`:`${h}g`):`${m}p`;
}

function fmtSingleDuration(sec:number){
 const s=Math.max(0,Math.round(sec));
 const m=Math.floor(s/60),r=s%60;
 return `${m}:${String(r).padStart(2,'0')}`;
}

function formatTargetSummary(target?:QueueReplacementTarget){
 if(!target)return '';
 const parts:string[]=[];
 const title=String(target.title||'').trim();
 if(title)parts.push(title);
 if(typeof target.trackCount==='number'&&target.trackCount>0&&!(target.trackCount===1&&title)){
  parts.push(`${target.trackCount}♪`);
 }
 if(typeof target.minutes==='number'&&target.minutes>0){
  parts.push(`≤${fmtMinutesLabel(target.minutes*60)}`);
 }else if(typeof target.durationSec==='number'&&target.durationSec>0){
  parts.push(target.trackCount===1?fmtSingleDuration(target.durationSec):fmtMinutesLabel(target.durationSec));
 }
 return parts.join(' · ');
}

function getRemainingQueueItems(state?:NativePlayerState|null){
 if(!state||!state.queue.length)return [];
 const currentIdx=state.queue.findIndex(row=>row.current);
 const idx=currentIdx>=0?currentIdx:Math.max(0,state.currentIndex??-1);
 const hasUpcoming=state.queue.some(row=>typeof row.upcoming==='boolean');
 const remaining=hasUpcoming
  ? state.queue.filter((row,i)=>i===idx||row.upcoming)
  : state.queue.slice(Math.max(0,idx));
 return remaining.length?remaining:state.queue;
}

function getCurrentQueuePreviewTracks(state?:NativePlayerState|null,limit=5):QueuePreviewTrack[]{
 return getRemainingQueueItems(state)
  .slice(0,limit)
  .map(row=>({title:String(row.title||'').trim(),artist:String(row.artist||'').trim()||undefined}))
  .filter(row=>!!row.title);
}

function formatCurrentQueueSummary(state?:NativePlayerState|null){
 if(!state||!state.queue.length)return '';
 const remainingItems=getRemainingQueueItems(state);
 const count=remainingItems.length||state.queue.length;
 const now=state.nowPlaying;
 const curRem=now&&now.duration>0?Math.max(0,now.duration-Math.max(0,now.elapsed||0)):0;
 const upcomingSec=remainingItems.reduce((sum,row,i)=>{
  if(i===0&&row.current&&curRem>0)return sum+curRem;
  return sum+Math.max(0,Number(row.duration||0));
 },0);
 const dur=upcomingSec>0?` -${fmtMinutesLabel(upcomingSec)}`:'';
 return `${count}♪${dur}`;
}

export function hasUnfinishedQueue(state:NativePlayerState|null|undefined){
 if(!state||!state.queue.length)return false;
 const current=state.queue.findIndex(row=>row.current);
 const index=current>=0?current:state.currentIndex;
 if(state.queue.some(row=>row.upcoming)||index>=0&&index<state.queue.length-1)return true;
 const song=state.nowPlaying;
 return !!song?.title&&(song.playing||song.duration>0&&song.elapsed<song.duration-0.5||state.repeatMode!=='none');
}
let pending=false;
function modeIconSvg(mode?:string):SVGSVGElement{
 const ns='http://www.w3.org/2000/svg';
 const svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 24 24');
 svg.setAttribute('aria-hidden','true');
 svg.setAttribute('class','qr-btn-icon');
 const m=String(mode||'').toLowerCase();
 const addPath=(d:string,fill='none',sw='1.8')=>{
  const p=document.createElementNS(ns,'path');
  p.setAttribute('d',d);p.setAttribute('fill',fill);
  if(fill==='none'){p.setAttribute('stroke','currentColor');p.setAttribute('stroke-width',sw);p.setAttribute('stroke-linecap','round');p.setAttribute('stroke-linejoin','round');}
  svg.append(p);
 };
 if(m.includes('lưu')){
  addPath('M6 4.5h12v15l-6-3.5-6 3.5z');
 }else if(m.includes('lyrics')){
  addPath('M3 6h11 M3 12h8 M3 18h6 M18 16V5l3 2');
  const e=document.createElementNS(ns,'ellipse');
  e.setAttribute('cx','15.5');e.setAttribute('cy','17.5');e.setAttribute('rx','2.5');e.setAttribute('ry','2');
  e.setAttribute('fill','none');e.setAttribute('stroke','currentColor');e.setAttribute('stroke-width','1.8');
  svg.append(e);
 }else if(m.includes('lâu chưa nghe')){
  addPath('M4 6h9M4 12h7M4 18h5M18 20V5m-4 4 4-4 4 4');
 }else if(m.includes('mỗi nghệ sĩ')){
  const c=document.createElementNS(ns,'circle');
  c.setAttribute('cx','7.5');c.setAttribute('cy','8.2');c.setAttribute('r','3');
  c.setAttribute('fill','none');c.setAttribute('stroke','currentColor');c.setAttribute('stroke-width','1.8');
  svg.append(c);
  addPath('M2 19.4c.6-3.2 2.5-4.9 5.5-4.9s4.9 1.7 5.5 4.9');
  addPath('M17.8 12.1 19.6 10.6V19M17.7 19h3.8');
 }else if(m.includes('phát từ đây')){
  addPath('M4 6h10M4 10.5h8M4 15h6');
  addPath('M14.5 13v8l6-4-6-4Z','currentColor');
 }else if(m.includes('shuffle')||m.includes('xáo trộn')){
  addPath('M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5','none','1.9');
 }else{
  addPath('M8 5.5v13l10-6.5-10-6.5Z','currentColor');
 }
 return svg;
}

function choose<T>(heading:string,options:[string,T,string?,string?,boolean?,QueuePreviewTrack[]?,number?][],fallback:T,artistOptions?:OverdueArtist[],layoutClass?:string):Promise<T>{
 if(pending)return Promise.resolve(fallback);
 pending=true;
 return new Promise(resolve=>{
  const previous=document.activeElement as HTMLElement|null;
  const dialog=document.createElement('dialog');dialog.className='queue-replacement-confirm'+(artistOptions?' artist-choice-dialog':'');
  dialog.setAttribute('aria-labelledby','queue-replacement-title');dialog.tabIndex=-1;
  const title=document.createElement('strong');title.id='queue-replacement-title';title.textContent=heading;
  const actions=document.createElement('div');
  let settled=false;
  const finish=(accepted:T)=>{if(settled)return;settled=true;pending=false;dialog.close();dialog.remove();previous?.focus();resolve(accepted);};
  for(const [label,value,extraClass,subtitle,iconOnly,previewTracks,moreCount] of options){
   const button=document.createElement('button');button.type='button';
   const hasPreview=!!(previewTracks&&previewTracks.length&&!artistOptions);
   button.className=(value===fallback?'cancel':'confirm')+(extraClass?` ${extraClass}`:'')+(subtitle?' has-sub':'')+(hasPreview?' has-preview':'');
   if(subtitle&&!artistOptions){
    const head=hasPreview?document.createElement('span'):button;
    if(hasPreview)head.className='qr-btn-head';
    if(iconOnly){
     button.setAttribute('aria-label',`${label}: ${subtitle}`);
     head.append(modeIconSvg(label));
    }else{
     const primary=document.createElement('span');primary.className='qr-btn-label';primary.textContent=label;
     head.append(primary);
    }
    const sub=document.createElement('small');sub.className='qr-btn-sub';sub.textContent=subtitle;
    head.append(sub);
    if(hasPreview){
     button.append(head);
     const list=document.createElement('div');list.className='qr-btn-preview';
     for(const tr of previewTracks!){
      const row=document.createElement('div');row.className='qr-btn-preview-row';
      const tSpan=document.createElement('span');tSpan.className='qr-btn-preview-title';tSpan.textContent=tr.title;
      row.append(tSpan);
      if(tr.artist){
       const aSpan=document.createElement('span');aSpan.className='qr-btn-preview-artist';aSpan.textContent=tr.artist;
       row.append(aSpan);
      }
      list.append(row);
     }
     if(typeof moreCount==='number'&&moreCount>0){
      const more=document.createElement('div');more.className='qr-btn-preview-more';more.textContent=`+${moreCount} bài nữa`;
      list.append(more);
     }
     button.append(list);
    }
   }else{
    button.textContent=label;
   }
   const artist=artistOptions?.find(row=>row.name===value);
   if(artist){
    button.textContent='';
    const cover=document.createElement('span');cover.className='overdue-artist-cover';
    cover.textContent=label.split(/\s+/).map(word=>word[0]).slice(0,2).join('');
    if(artist.image){
     const image=document.createElement('img');image.src=artist.image;image.alt='';image.loading='lazy';
     image.onerror=()=>image.remove();cover.append(image);
    }
    const copy=document.createElement('span');copy.className='overdue-artist-copy';
    const name=document.createElement('strong');name.className='overdue-artist-name';name.textContent=label;copy.append(name);
    const metadata=document.createElement('small');metadata.className='overdue-artist-library';
    for(const item of artist.metadata||[]){
     const part=document.createElement('span');part.textContent=item.text;part.title=item.title;
     if(item.tone)part.className='tone-'+item.tone;
     if(item.color)part.style.color=item.color;
     metadata.append(part);
    }
    if(!metadata.children.length)metadata.textContent=artist.trackCount!==undefined?artist.trackCount+'♪':'—';
    copy.append(metadata);
    const metric=document.createElement('span');const info=overdueArtistMetrics(artist);
    metric.className='overdue-artist-metrics';metric.dataset.daysTone=overdueDaysTone(artist);
    for(const [text,title] of [[info.average,'Nhịp nghe trung bình'],[info.days,'Số ngày chưa nghe']]){
     const line=document.createElement('small');line.textContent=text;line.title=title;metric.append(line);
    }
    button.append(cover,copy,metric);
   }
   button.onclick=()=>finish(value);actions.append(button);
  }
  if(layoutClass)actions.className=layoutClass;
  else if(artistOptions)actions.className='artist-options';
  else if(options.length>2)actions.className='session-options';
  if(artistOptions){
   const outside=(event:MouseEvent)=>{
    const bounds=dialog.getBoundingClientRect();
    return event.target===dialog&&(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom);
   };
   let pressedOutside=false;
   dialog.onpointerdown=event=>{pressedOutside=outside(event);};
   dialog.onclick=event=>{if(pressedOutside&&outside(event))finish(fallback);pressedOutside=false;};
  }
  dialog.oncancel=event=>{event.preventDefault();finish(fallback);};
  dialog.onclose=()=>finish(fallback);
  dialog.append(title,actions);document.body.append(dialog);dialog.showModal();dialog.focus();
 });
}
export async function confirmQueueReplacement(state?:NativePlayerState|null,target?:QueueReplacementTarget){
 const canSave=!!(state&&state.queue.length>=1);
 type Choice='cancel'|'replace'|'save-and-replace';
 const playLabel=String(target?.mode||'').trim()||'Phát';
 const playSub=formatTargetSummary(target);
 const saveSub=canSave?formatCurrentQueueSummary(state):'';
 const playPreview=target?.previewTracks?.filter(t=>!!t.title).slice(0,5);
 const playMore=playPreview?.length&&typeof target?.trackCount==='number'?Math.max(0,target.trackCount-playPreview.length):0;
 const remainingCount=canSave?getRemainingQueueItems(state).length:0;
 const savePreview=canSave?getCurrentQueuePreviewTracks(state,5):undefined;
 const saveMore=savePreview?.length?Math.max(0,remainingCount-savePreview.length):0;
 const options:[string,Choice,string?,string?,boolean?,QueuePreviewTrack[]?,number?][]=canSave
  ? [[playLabel,'replace',undefined,playSub||undefined,true,playPreview?.length?playPreview:undefined,playMore||undefined],['Lưu queue','save-and-replace','save-confirm',saveSub||undefined,true,savePreview?.length?savePreview:undefined,saveMore||undefined],['Huỷ','cancel']]
  : [['Huỷ','cancel'],[playLabel,'replace',undefined,playSub||undefined,true,playPreview?.length?playPreview:undefined,playMore||undefined]];
 const choice=await choose<Choice>('Thay danh sách đang nghe?',options,'cancel',undefined,canSave?'replace-options':undefined);
 if(choice==='save-and-replace'&&canSave&&state){
  saveQueueFromPlayerState(state);
 }
 return choice!=='cancel';
}
export function chooseSessionLength(mode:'sleep'|'read'){
 const sleep=mode==='sleep';
 const options=(sleep?[3,5]:[15,30,45,60]).map((n):[string,number]=>[n+(sleep?' bài':' phút'),n]);
 return choose<number>(sleep?'Sleep · Phát bao nhiêu bài?':'Read · Nghe bao lâu?',[...options,['Huỷ',0]],0);
}
export async function runQueueReplacement(state:NativePlayerState|null|undefined,action:()=>void,target?:QueueReplacementTarget){
 if(hasUnfinishedQueue(state)&&!await confirmQueueReplacement(state,target))return;
 action();
}

export function chooseOverdueArtist(artists:OverdueArtist[]){
 return artists.length===1?Promise.resolve(artists[0].name):choose<string>('Nhắc nghe · Chọn nghệ sĩ',[...artists.map(({name}):[string,string]=>[name,name]),['Huỷ','']], '',artists);
}
