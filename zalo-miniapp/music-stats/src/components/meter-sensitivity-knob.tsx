import {useRef,type CSSProperties} from 'react';
import {clampMeterSensitivity,saveMeterSensitivity} from '@/lib/meter-sensitivity';
export function MeterSensitivityKnob({value}:{value:number}){
 const drag=useRef<{id:number;x:number;y:number;value:number}|null>(null);
 const label=`${value>0?'+':''}${value} dB`;
 return <div className="meter-sensitivity-control" aria-description={`Độ nhạy VU / Spectrum: ${label} · kéo để chỉnh · nhấp đúp về 0 dB`}>
  <div className="meter-sensitivity-knob" role="slider" tabIndex={0} aria-label="Độ nhạy VU và Spectrum" aria-valuemin={-12} aria-valuemax={12} aria-valuenow={value} aria-valuetext={label} style={{'--knob-angle':`${value*11.25}deg`} as CSSProperties}
   onPointerDown={event=>{if(event.button!==0)return;event.stopPropagation();event.currentTarget.focus();event.currentTarget.setPointerCapture(event.pointerId);drag.current={id:event.pointerId,x:event.clientX,y:event.clientY,value};}}
   onPointerMove={event=>{const start=drag.current;if(!start||start.id!==event.pointerId)return;event.stopPropagation();saveMeterSensitivity(clampMeterSensitivity(start.value+(event.clientX-start.x+start.y-event.clientY)/6));}}
   onPointerUp={event=>{drag.current=null;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);}}
   onPointerCancel={()=>{drag.current=null;}} onLostPointerCapture={()=>{drag.current=null;}}
   onDoubleClick={()=>saveMeterSensitivity(0)}
   onKeyDown={event=>{const next=event.key==='Home'?-12:event.key==='End'?12:['ArrowUp','ArrowRight'].includes(event.key)?value+1:['ArrowDown','ArrowLeft'].includes(event.key)?value-1:null;if(next!==null){event.preventDefault();event.stopPropagation();saveMeterSensitivity(next);}}}>
   <span className="meter-sensitivity-pointer"/>
  </div>
 </div>;
}
