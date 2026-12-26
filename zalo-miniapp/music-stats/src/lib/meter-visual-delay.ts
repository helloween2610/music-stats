// Visual lookup only: never change playback, seek, or listening-count clocks.
export const METER_VISUAL_DELAY_SECONDS = 0.25;
const KEY='stats:meter-visual-delay-ms';
const listeners=new Set<()=>void>();
let cached:number|undefined;
export function clampMeterVisualDelay(value:number):number{
  return Number.isFinite(value)?Math.max(0,Math.min(1000,Math.round(value/25)*25)):250;
}
export function readMeterVisualDelay():number{
  if(cached!==undefined)return cached;
  try{const saved=localStorage.getItem(KEY);cached=saved===null?250:clampMeterVisualDelay(Number(saved));}catch{cached=250;}
  return cached;
}
export function saveMeterVisualDelay(value:number){
  cached=clampMeterVisualDelay(value);
  try{localStorage.setItem(KEY,String(cached));}catch{/* Session value still works. */}
  listeners.forEach(listener=>listener());
}
export function subscribeMeterVisualDelay(listener:()=>void){
  listeners.add(listener);return()=>{listeners.delete(listener);};
}
export function delayedMeterSeconds(seconds:number):number{
  return Math.max(0,seconds-readMeterVisualDelay()/1000);
}
