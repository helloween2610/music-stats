type ForegroundListener=()=>void;
type ForegroundOptions={deferMs?:number;lane?:'immediate'|'maintenance'};

const listeners=new Map<ForegroundListener,{delay:number;lane:'immediate'|'maintenance'}>();
const deferred=new Map<ForegroundListener,ReturnType<typeof setTimeout>>();
const MAINTENANCE_GAP_MS=125;
let timer:ReturnType<typeof setTimeout>|undefined;
let lastDispatch=0;
let attached=false;

function visible(){return typeof document==='undefined'||document.visibilityState!=='hidden';}
function cancelDeferred(){
  deferred.forEach(handle=>clearTimeout(handle));
  deferred.clear();
}
function dispatch(){
  timer=undefined;
  if(!visible())return;
  const now=Date.now();
  if(now-lastDispatch<750)return;
  lastDispatch=now;
  cancelDeferred();
  let maintenanceIndex=0;
  [...listeners].forEach(([listener,config])=>{
    const delay=config.delay+(config.lane==='maintenance'?maintenanceIndex++*MAINTENANCE_GAP_MS:0);
    if(!delay){listener();return;}
    deferred.set(listener,setTimeout(()=>{
      deferred.delete(listener);
      if(visible()&&listeners.has(listener))listener();
    },delay));
  });
}
function request(){
  if(!visible())return;
  clearTimeout(timer);
  timer=setTimeout(dispatch,120);
}
function visibility(){
  if(visible())request();
  else {clearTimeout(timer);timer=undefined;cancelDeferred();lastDispatch=0;}
}
function attach(){
  if(attached||typeof window==='undefined')return;
  attached=true;
  window.addEventListener('focus',request);
  window.addEventListener('pageshow',request);
  document.addEventListener('visibilitychange',visibility);
}
function detach(){
  if(!attached||listeners.size)return;
  attached=false;
  clearTimeout(timer);timer=undefined;
  cancelDeferred();
  window.removeEventListener('focus',request);
  window.removeEventListener('pageshow',request);
  document.removeEventListener('visibilitychange',visibility);
}

/** One coalesced callback per real visible activation, despite focus/pageshow/visibility bursts. */
export function subscribeAppForeground(listener:ForegroundListener,options:ForegroundOptions={}){
  listeners.set(listener,{delay:Math.max(0,options.deferMs||0),lane:options.lane||'immediate'});attach();
  return()=>{
    clearTimeout(deferred.get(listener));deferred.delete(listener);
    listeners.delete(listener);detach();
  };
}
