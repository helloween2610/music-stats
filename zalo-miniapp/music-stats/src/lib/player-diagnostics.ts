import {registerPlugin} from '@capacitor/core';
import {IOS_APP} from '@/config';
const plugin=registerPlugin<{recordPlayerDiagnostic(options:{event:string;detail:Record<string,unknown>}):Promise<void>}>('StatsMusic');
export function playerDiagnostic(event:string,detail:Record<string,unknown>={}){
  if(IOS_APP)void plugin.recordPlayerDiagnostic({event,detail}).catch(()=>{});
}
const KEY='stats:active-meter-session-v1';
export type ActiveMeterSession={pid:string;title:string;key:string;at:number};
export function readActiveMeterSession():ActiveMeterSession|null {
  try {const value=JSON.parse(sessionStorage.getItem(KEY)||'null');return value&&typeof value.key==='string'&&Date.now()-value.at<12*3600000?value:null;}catch{return null;}
}
export function saveActiveMeterSession(value:Omit<ActiveMeterSession,'at'>){
  if(IOS_APP)try{sessionStorage.setItem(KEY,JSON.stringify({...value,at:Date.now()}));}catch{}
}
export function clearActiveMeterSession(){if(IOS_APP)try{sessionStorage.removeItem(KEY);}catch{}}
