import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {readMeterVisualDelay,saveMeterVisualDelay,subscribeMeterVisualDelay} from '@/lib/meter-visual-delay';

const delayPresets = [
  {label: 'Speaker / Airpod', ms: 0},
  {label: 'iPhone + Dunu', ms: 50},
  {label: 'BT-W6 + Dunu', ms: 250},
];

export function MeterDelayControl(){
  const value=useSyncExternalStore(subscribeMeterVisualDelay,readMeterVisualDelay,()=>250);
  const [open,setOpen]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!open)return;
    const outside=(event:Event)=>{
      if(root.current?.contains(event.target as Node))return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      // Keep the capture guard until click so the closing tap cannot play/seek.
      if(event.type==='click')setOpen(false);
    };
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();setOpen(false);}};
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('pointerup',outside,true);
    document.addEventListener('click',outside,true);
    document.addEventListener('keydown',escape,true);
    return ()=>{
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('pointerup',outside,true);
      document.removeEventListener('click',outside,true);
      document.removeEventListener('keydown',escape,true);
    };
  },[open]);
  return <div ref={root} className="meter-delay-control" onClick={event=>event.stopPropagation()} onKeyDown={event=>{event.stopPropagation();if(event.key==='Escape')setOpen(false);}} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setOpen(false);}}>
    <button type="button" className="meter-delay-toggle" aria-label="Chỉnh độ trễ VU và Spectrum" aria-expanded={open} onClick={()=>setOpen(!open)}>{value}<small>ms</small></button>
    {open&&<div className="meter-delay-popover" role="group" aria-label="Độ trễ hiển thị">
      <label>Độ trễ hình ảnh <strong>{value} ms</strong>
        <input type="range" min={0} max={1000} step={25} value={value} aria-label="Độ trễ hiển thị VU và Spectrum" aria-valuetext={value+' mili giây'} onChange={event=>saveMeterVisualDelay(Number(event.target.value))}/>
      </label>
      <div className="meter-delay-actions"><button type="button" aria-label="Giảm 25 ms" disabled={value===0} onClick={()=>saveMeterVisualDelay(value-25)}>−25</button><button type="button" onClick={()=>saveMeterVisualDelay(250)}>250 ms</button><button type="button" aria-label="Tăng 25 ms" disabled={value===1000} onClick={()=>saveMeterVisualDelay(value+25)}>+25</button></div>
      <div className="meter-delay-presets" role="group" aria-label="Preset độ trễ">
        {delayPresets.map(preset=><button key={preset.label} type="button" aria-pressed={value===preset.ms} onClick={()=>saveMeterVisualDelay(preset.ms)}><span>{preset.label}</span><strong>{preset.ms} ms</strong></button>)}
      </div>
      <small>Tăng nếu hình đi trước nhạc. Giảm nếu hình đi sau nhạc.</small>
    </div>}
  </div>;
}
