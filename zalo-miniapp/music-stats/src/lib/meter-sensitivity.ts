const KEY='stats:meter-sensitivity-db';
const listeners=new Set<()=>void>();
let sessionValue:number|undefined;
export function clampMeterSensitivity(value:number){return Number.isFinite(value)?Math.max(-12,Math.min(12,Math.round(value))):0;}
export function readMeterSensitivity():number {
  if(sessionValue!==undefined)return sessionValue;
  try{return clampMeterSensitivity(Number(localStorage.getItem(KEY)??0));}catch{return 0;}
}
export function saveMeterSensitivity(value:number){
  sessionValue=clampMeterSensitivity(value);
  try{localStorage.setItem(KEY,String(sessionValue));}catch{/* Keep the session control usable. */}
  listeners.forEach(listener=>listener());
}
export function subscribeMeterSensitivity(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener);};}
