import {useEffect,useState} from 'react';
import {NATIVE_PLAY_OUTBOX_EVENT} from '@/lib/native-play-sync';
import {sleepModeInNativeApp,type SleepModeState} from '@/lib/ios-bridge';

export function SleepModeButton({queueCount}:{queueCount:number}) {
  const [state,setState]=useState<SleepModeState>({enabled:false});
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    const refresh=()=>{void sleepModeInNativeApp().then(value=>{if(active)setState(value);}).catch(()=>{});};
    refresh();window.addEventListener('focus',refresh);
    window.addEventListener(NATIVE_PLAY_OUTBOX_EVENT,refresh);
    return()=>{active=false;window.removeEventListener('focus',refresh);window.removeEventListener(NATIVE_PLAY_OUTBOX_EVENT,refresh);};
  },[]);
  const detail=state.enabled?`Chế độ ngủ: ${state.queueCount} bài đã chốt · +${((state.creditMilli||100)/1000).toFixed(1)}x mỗi lượt. Nhấn để tắt.`:'Bật chế độ ngủ · chốt số bài trong queue';
  const toggle=async()=>{
    setBusy(true);setError('');
    try{setState(await sleepModeInNativeApp(!state.enabled,queueCount));}
    catch(reason){setError(reason instanceof Error?reason.message:'Không bật được chế độ ngủ.');}
    finally{setBusy(false);}
  };
  return <div className="native-player-sleep-control">
    <button type="button" className={`native-player-mode native-player-mode-sleep${state.enabled?' active':''}`}
      onClick={()=>void toggle()} disabled={busy} aria-pressed={state.enabled} aria-label={detail} title={detail}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M20.5 14A8.8 8.8 0 0 1 10 3.5 8.8 8.8 0 1 0 20.5 14Z"/></svg>
      {state.enabled&&<small>{((state.creditMilli||100)/1000).toFixed(1)}x</small>}
    </button>
    {error&&<span className="native-player-sleep-error" role="alert">{error}</span>}
  </div>;
}
