import {overdueArtistMetrics,overdueDaysTone,type OverdueArtist} from './overdue-artists';
import type {NativePlayerState} from './ios-bridge';
import {saveQueueFromPlayerState} from './saved-queues';
export function hasUnfinishedQueue(state:NativePlayerState|null|undefined){
 if(!state||!state.queue.length)return false;
 const current=state.queue.findIndex(row=>row.current);
 const index=current>=0?current:state.currentIndex;
 if(state.queue.some(row=>row.upcoming)||index>=0&&index<state.queue.length-1)return true;
 const song=state.nowPlaying;
 return !!song?.title&&(song.playing||song.duration>0&&song.elapsed<song.duration-0.5||state.repeatMode!=='none');
}
let pending=false;
function choose<T>(heading:string,options:[string,T][],fallback:T,artistOptions?:OverdueArtist[]):Promise<T>{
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
  for(const [label,value] of options){
   const button=document.createElement('button');button.type='button';button.textContent=label;
   button.className=value===fallback?'cancel':'confirm';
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
  if(artistOptions)actions.className='artist-options';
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
export async function confirmQueueReplacement(state?:NativePlayerState|null){
 const accepted=await choose<boolean>('Thay danh sách đang nghe?',[['Huỷ',false],['Xác nhận',true]],false);
 if(accepted&&state&&state.queue.length>=1){
  saveQueueFromPlayerState(state);
 }
 return accepted;
}
export function chooseSessionLength(mode:'sleep'|'read'){
 const sleep=mode==='sleep';
 const options=(sleep?[3,5]:[15,30,45,60]).map((n):[string,number]=>[n+(sleep?' bài':' phút'),n]);
 return choose<number>(sleep?'Sleep · Phát bao nhiêu bài?':'Read · Nghe bao lâu?',[...options,['Huỷ',0]],0);
}
export async function runQueueReplacement(state:NativePlayerState|null|undefined,action:()=>void){
 if(hasUnfinishedQueue(state)&&!await confirmQueueReplacement(state))return;
 action();
}

export function chooseOverdueArtist(artists:OverdueArtist[]){
 return artists.length===1?Promise.resolve(artists[0].name):choose<string>('Nhắc nghe · Chọn nghệ sĩ',[...artists.map(({name}):[string,string]=>[name,name]),['Huỷ','']], '',artists);
}
