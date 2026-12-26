/** Immediate feedback, serial native writes, and newest-choice wins while busy. */
export function createLatestModeUpdate<T>(initial:T, send:(value:T)=>Promise<T>, show:(value:T)=>void, failed:(error:unknown)=>void, settled:()=>void){
 let confirmed=initial, desired:T|undefined, running=false;
 return {
  get pending(){return running;},
  update(value:T){
   desired=value;show(value);
   if(running)return;
   running=true;
   void (async()=>{
    try{
     while(desired!==undefined){
      const next=desired;desired=undefined;
      try{confirmed=await send(next);if(desired===undefined)show(confirmed);}
      catch(error){if(desired===undefined)show(confirmed);failed(error);}
     }
    }finally{running=false;settled();}
   })();
  },
  confirm(value:T){if(!running){confirmed=value;show(value);}}
 };
}
