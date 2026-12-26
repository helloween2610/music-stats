import {createLatestModeUpdate} from '@/lib/latest-mode-update';
import {nextRepeatChoice,repeatChoiceLabel} from '@/lib/repeat-choice';
import {MeterDesignIcon} from '@/components/meter-design-icon';
import {useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {controlNativePlayer,sleepModeInNativeApp,repeatModeInNativeApp,type RepeatModeState,type NativePlayerState,type SleepModeState} from '@/lib/ios-bridge';
import {nativePlayerSnapshot,refreshNativePlayer} from '@/lib/native-player';
import {NATIVE_PLAY_OUTBOX_EVENT} from '@/lib/native-play-sync';
import {createLyricHold} from '@/lib/lyric-hold';
import {requestPlayPresentation} from '@/lib/play-presentation';

import {nextMeterSelection,readMeterDesign,readLastMeterKind,saveMeterDesign,rememberMeterKind} from '@/lib/meter-design';
import {readPlayerVisualState,VISUAL_CONTROLS_EVENT,VISUAL_STYLE_EVENT,readLyricsStyle,saveLyricsStyle} from '@/lib/player-visual-controls';

type Mode='sleep'|'shuffle'|'repeat'|'vu'|'lyrics'|'controls';
type SleepChoice='sleep'|'read'|'work';
const SLEEP_CHOICE_KEY='stats:sleep-mode-choice:v1';
function readSleepChoice():SleepChoice {
 try{const v=window.localStorage.getItem(SLEEP_CHOICE_KEY);return v==='read'?'read':v==='work'?'work':'sleep';}catch{return 'sleep';}
}
function saveSleepChoice(choice:SleepChoice) {
 try{window.localStorage.setItem(SLEEP_CHOICE_KEY,choice);}catch{}
}
export function miniModePriority(sleep:boolean,shuffle:boolean,repeat:boolean,vu:boolean):Mode {
 return sleep?'sleep':shuffle?'shuffle':repeat?'repeat':vu?'vu':'controls';
}
function ModeIcon({mode,sleepChoice='sleep'}:{mode:Mode;sleepChoice?:SleepChoice}){
 if(mode==='vu')return <MeterDesignIcon design={readMeterDesign(readLastMeterKind())}/>;
 if(mode==='lyrics'&&readLyricsStyle()==='synced')return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h11 M3 12h8 M3 18h6 M18 16V5l3 2"/><ellipse cx="15.5" cy="17.5" rx="2.5" ry="2"/></svg>;
 if(mode==='sleep'&&sleepChoice==='read')return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14"/></svg>;
 if(mode==='sleep'&&sleepChoice==='work')return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/></svg>;
 const paths:Record<Mode,string>={sleep:'M20.5 14A8.8 8.8 0 0 1 10 3.5 8.8 8.8 0 1 0 20.5 14Z',shuffle:'M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5',repeat:'m17 2 4 4-4 4 M3 11V8a2 2 0 0 1 2-2h16 M7 22l-4-4 4-4 M21 13v3a2 2 0 0 1-2 2H3',vu:'M5 18V10 M12 18V4 M19 18V7',lyrics:'M4 6h16 M4 12h16 M4 18h11',controls:'M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6'};
 return <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[mode]}/></svg>;
}
function ModeButton({onTap,onHold,children,...props}:React.ButtonHTMLAttributes<HTMLButtonElement>&{onTap:()=>void;onHold:()=>void}){
 const latest=useRef(onHold);latest.current=onHold;
 const suppress=useRef(false),origin=useRef<{x:number;y:number}|null>(null);
 const hold=useMemo(()=>createLyricHold(()=>{suppress.current=true;latest.current();}),[]);
 useEffect(()=>{const cancel=()=>hold.cancel();window.addEventListener('blur',cancel);return()=>{cancel();window.removeEventListener('blur',cancel);};},[hold]);
 return <button {...props} onPointerDown={e=>{if(!e.isPrimary||e.button!==0)return;suppress.current=false;origin.current={x:e.clientX,y:e.clientY};e.currentTarget.setPointerCapture(e.pointerId);hold.start(e.pointerId,e.clientX,e.clientY,0);}}
 onPointerMove={e=>{if(origin.current&&Math.hypot(e.clientX-origin.current.x,e.clientY-origin.current.y)>8)suppress.current=true;hold.move(e.pointerId,e.clientX,e.clientY);}}
 onPointerUp={()=>hold.cancel()} onPointerCancel={()=>{suppress.current=true;hold.cancel();}} onLostPointerCapture={()=>hold.cancel()} onContextMenu={e=>e.preventDefault()}
 onClick={()=>{if(suppress.current){suppress.current=false;return;}onTap();}}>{children}</button>;
}
export function MiniPlayerModes({state,vuAvailable,onOpenPlayer,onOpenVU,notify,inline=false,showSleep=true}:{state:NativePlayerState;inline?:boolean;showSleep?:boolean;vuAvailable:boolean;onOpenPlayer?:()=>void;onOpenVU:()=>void;notify:(message:string)=>void}){
 const [sleepState,setSleepState]=useState<SleepModeState>({enabled:false}),[sleepChoice,setSleepChoice]=useState<SleepChoice>(readSleepChoice),[visual,setVisual]=useState(readPlayerVisualState),[styleRevision,setStyleRevision]=useState(0),[open,setOpen]=useState(false),[busy,setBusy]=useState(false);
 const [repeat,setRepeat]=useState<RepeatModeState>({mode:'all',enabled:state.repeatMode!=='none',held:false,supportsStop:false});
 const pending=useRef(false),trigger=useRef<HTMLButtonElement>(null),bar=useRef<HTMLDivElement>(null),suppress=useRef(false);
 const repeatRef=useRef(repeat),repeatRevision=useRef(0),notifyRef=useRef(notify);notifyRef.current=notify;
 const repeatUpdates=useMemo(()=>createLatestModeUpdate<RepeatModeState>(repeatRef.current,
  value=>repeatModeInNativeApp(value.mode,value.enabled),
  value=>{repeatRef.current=value;setRepeat(value);},
  error=>notifyRef.current(error instanceof Error?error.message:'Chưa đổi được chế độ phát.'),
  ()=>{window.dispatchEvent(new Event('stats:repeat-mode-changed'));void refreshNativePlayer();}),[]);
 useEffect(()=>{let alive=true;const refresh=()=>{if(repeatUpdates.pending)return;const revision=repeatRevision.current;void repeatModeInNativeApp().then(value=>{if(alive&&revision===repeatRevision.current)repeatUpdates.confirm(value);}).catch(()=>{});};refresh();window.addEventListener('stats:repeat-mode-changed',refresh);return()=>{alive=false;window.removeEventListener('stats:repeat-mode-changed',refresh);};},[state.repeatMode,state.nowPlaying?.playing,state.nowPlaying?.persistentID,repeatUpdates]);
 const [position,setPosition]=useState({bottom:100,right:16});
 useEffect(()=>{
  let active=true;
  const refresh=()=>{void sleepModeInNativeApp().then(s=>{if(!active)return;setSleepState(s);if(s.enabled&&s.mode){setSleepChoice(s.mode);saveSleepChoice(s.mode);}}).catch(()=>{});};
  refresh();window.addEventListener('focus',refresh);window.addEventListener(NATIVE_PLAY_OUTBOX_EVENT,refresh);window.addEventListener('stats:sleep-mode-changed',refresh);
  return()=>{active=false;window.removeEventListener('focus',refresh);window.removeEventListener(NATIVE_PLAY_OUTBOX_EVENT,refresh);window.removeEventListener('stats:sleep-mode-changed',refresh);};
 },[state.nowPlaying?.persistentID,state.currentIndex]);
 const sleep=sleepState.enabled;
 const shownSleepChoice:SleepChoice=sleep&&sleepState.mode?sleepState.mode:sleepChoice;
 useEffect(()=>{const update=()=>setVisual(readPlayerVisualState());window.addEventListener(VISUAL_CONTROLS_EVENT,update);return()=>window.removeEventListener(VISUAL_CONTROLS_EVENT,update);},[]);
 const close=()=>{setOpen(false);trigger.current?.focus();};
 const show=()=>{const rect=trigger.current?.getBoundingClientRect();if(rect)setPosition({bottom:window.innerHeight-rect.top+10,right:Math.max(12,window.innerWidth-rect.right)});setOpen(true);};
 const toggleRef=useRef<()=>void>(()=>{});
 const origin=useRef<{x:number;y:number}|null>(null);
 const hold=useMemo(()=>createLyricHold(()=>{suppress.current=true;toggleRef.current();}),[]);
 useEffect(()=>{const cancel=()=>{hold.cancel();origin.current=null;};window.addEventListener('blur',cancel);return()=>{cancel();window.removeEventListener('blur',cancel);};},[hold]);
 useEffect(()=>{
  if(!open)return;
  bar.current?.querySelector<HTMLButtonElement>('button')?.focus();
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();close();}};
  const resize=()=>setOpen(false);
  window.addEventListener('keydown',key);window.addEventListener('resize',resize);
  return()=>{window.removeEventListener('keydown',key);window.removeEventListener('resize',resize);};
 },[open]);
 const mode=miniModePriority(sleep,state.shuffleMode==='songs',repeat.enabled,visual.vu);
 const active=(m:Mode)=>m==='sleep'?sleep:m==='shuffle'?state.shuffleMode==='songs':m==='repeat'?repeat.enabled:m==='vu'?visual.vu:m==='lyrics'?visual.lyrics:false;
 const sleepActiveCredit = sleep && typeof sleepState.creditMilli === 'number'
  ? `${(sleepState.creditMilli / 1000).toFixed(1)}x` : null;
 const sleepChoiceLabel = shownSleepChoice === 'read' ? 'Read' : shownSleepChoice === 'work' ? 'Work' : 'Sleep';
 const sleepLabel = sleep && sleepActiveCredit
  ? `${sleepChoiceLabel}${sleepState.sessionPosition ? ` · Bài ${sleepState.sessionPosition}` : ''} · ${sleepActiveCredit}`
  : (shownSleepChoice === 'read' ? 'Read (0.7→0.5x)' : shownSleepChoice === 'work' ? 'Work (0.5→0.3x)' : 'Sleep');
 const labels:Record<Mode,string>={sleep:sleepLabel,shuffle:'Shuffle',repeat:repeatChoiceLabel(repeat.mode),vu:'VU / Spectrum',lyrics:'Lyrics',controls:'Điều khiển phát'};
 const act=async(m:Mode,toggle=true)=>{
  if(m==='controls'){show();return;}
  if(m==='repeat'){if(pending.current)return;repeatRevision.current++;repeatUpdates.update({...repeatRef.current,enabled:!repeatRef.current.enabled});return;}
  if(pending.current||repeatUpdates.pending)return;pending.current=true;setBusy(true);
  try{
   if(m==='sleep'){
    const current=await sleepModeInNativeApp();
    const next=await sleepModeInNativeApp(!current.enabled,state.queue.length,sleepChoice);
    setSleepState(next);
    window.dispatchEvent(new Event('stats:sleep-mode-changed'));
   }
   else if(m==='shuffle')await controlNativePlayer('shuffle');
   else if(m==='vu'){if(visual.vu)requestPlayPresentation('normal',state.nowPlaying?.title||'',state.nowPlaying?.subtitle||'');else {close();onOpenVU();}}
   else if(m==='lyrics'){close();requestPlayPresentation(visual.lyrics?'normal':'lyrics',state.nowPlaying?.title||'',state.nowPlaying?.subtitle||'');onOpenPlayer?.();}
   if(m==='shuffle')await refreshNativePlayer();
  }catch(error){notify(error instanceof Error?error.message:'Chưa đổi được chế độ phát.');}
  finally{pending.current=false;setBusy(false);}
 };
 const tapMode=(m:Mode)=>{
  if(m==='lyrics'){saveLyricsStyle(readLyricsStyle()==='static'?'synced':'static');setStyleRevision(v=>v+1);return;}
  if(m==='vu'){const kind=readLastMeterKind(),next=nextMeterSelection(kind,readMeterDesign(kind));saveMeterDesign(next.kind,next.design);rememberMeterKind(next.kind);window.dispatchEvent(new CustomEvent(VISUAL_STYLE_EVENT,{detail:'meter'}));setStyleRevision(v=>v+1);return;}
  if(m==='sleep'){
   const nextChoice:SleepChoice=shownSleepChoice==='sleep'?'read':shownSleepChoice==='read'?'work':'sleep';
   setSleepChoice(nextChoice);saveSleepChoice(nextChoice);
   if(sleep&&!pending.current){
    pending.current=true;setBusy(true);
    void sleepModeInNativeApp(true,state.queue.length,nextChoice)
     .then(updated=>{setSleepState(updated);window.dispatchEvent(new Event('stats:sleep-mode-changed'));})
     .catch(error=>notify(error instanceof Error?error.message:'Chưa đổi được chế độ phát.'))
     .finally(()=>{pending.current=false;setBusy(false);});
   }
   return;
  }
  if(m==='repeat'){
   if(pending.current)return;
   repeatRevision.current++;
   const current=repeatRef.current;
   repeatUpdates.update({...current,mode:nextRepeatChoice(current.mode,current.supportsStop)});
  }
 };
 toggleRef.current=()=>void act(mode);
 const badge=(m:Mode)=>m==='sleep'&&sleep?<small className="mini-sleep-credit">{((sleepState.creditMilli||(shownSleepChoice==='read'?600:shownSleepChoice==='work'?400:100))/1000).toFixed(1)}x</small>:m==='repeat'?(repeat.mode==='one'?<small className="mini-repeat-one-badge">1</small>:repeat.mode==='stop-after-current'?<small className="mini-stop-badge">■</small>:null):null;
 if(inline)return <>{(['repeat','shuffle',...(showSleep?['sleep']:[])] as Mode[]).map(m=><ModeButton key={m} type="button" className={`native-player-mode${active(m)?' active':''}`} aria-label={labels[m]} aria-description="Chạm chọn chế độ; giữ bật/tắt" aria-pressed={active(m)} disabled={busy} onTap={()=>tapMode(m)} onHold={()=>void act(m)}><ModeIcon mode={m} sleepChoice={shownSleepChoice}/>{badge(m)}</ModeButton>)}</>;
 return <>
  <button ref={trigger} type="button" className={`native-mini-control mini-mode-trigger${active(mode)?' active':''}`} disabled={busy} aria-label={`${labels[mode]} · nhấn mở thanh điều khiển, giữ để bật/tắt`} aria-haspopup="dialog" aria-expanded={open}
   onPointerDown={e=>{if(!e.isPrimary||e.button!==0)return;suppress.current=false;origin.current={x:e.clientX,y:e.clientY};e.currentTarget.setPointerCapture(e.pointerId);hold.start(e.pointerId,e.clientX,e.clientY,0);}}
   onPointerMove={e=>{if(origin.current&&Math.hypot(e.clientX-origin.current.x,e.clientY-origin.current.y)>8)suppress.current=true;hold.move(e.pointerId,e.clientX,e.clientY);}} onPointerUp={()=>hold.cancel()} onPointerCancel={()=>{hold.cancel();suppress.current=true;}} onLostPointerCapture={()=>hold.cancel()} onContextMenu={e=>e.preventDefault()}
   onClick={()=>{if(suppress.current){suppress.current=false;return;}show();}}><ModeIcon mode={mode} sleepChoice={shownSleepChoice}/>{badge(mode)}</button>
  {open&&createPortal(<div className="mini-modes-backdrop" onClick={close}><div ref={bar} className="mini-modes-bar" style={position} role="dialog" aria-label="Điều khiển phát" onClick={e=>e.stopPropagation()} onKeyDown={e=>{
   if(e.key!=='Tab')return;const buttons=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));const first=buttons[0],last=buttons[buttons.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
  }}>{(['repeat','shuffle','sleep','lyrics','vu'] as Mode[]).map(m=><ModeButton key={m} type="button" data-mode={m} aria-description={m==='repeat'||m==='sleep'?'Chạm chọn chế độ; giữ bật/tắt':'Giữ để bật/tắt'} className={active(m)?'active':''} aria-label={m==='vu'?`${labels[m]} · ${readMeterDesign(readLastMeterKind())}`:m==='lyrics'?`${labels[m]} · ${readLyricsStyle()}`:labels[m]} data-style-revision={styleRevision} aria-pressed={active(m)} disabled={busy||(m==='vu'&&!vuAvailable)} onTap={()=>tapMode(m)} onHold={()=>void act(m)}><ModeIcon mode={m} sleepChoice={shownSleepChoice}/>{badge(m)}</ModeButton>)}</div></div>,document.body)}
 </>;
}
