// One pending gesture, no timer survives cancellation or component teardown.
export function createLyricHold(fire:(at:number)=>void, schedule:(fn:()=>void)=>ReturnType<typeof setTimeout> = fn=>setTimeout(fn,500), unschedule:(id:ReturnType<typeof setTimeout>)=>void = clearTimeout) {
  let pending:{id:number;x:number;y:number;timer:ReturnType<typeof setTimeout>}|undefined;
  const cancel=()=>{if(pending)unschedule(pending.timer);pending=undefined;};
  return {
    cancel,
    start(id:number,x:number,y:number,at:number){cancel();pending={id,x,y,timer:schedule(()=>{pending=undefined;fire(at);})};},
    move(id:number,x:number,y:number){if(pending&&(pending.id!==id||Math.hypot(x-pending.x,y-pending.y)>8))cancel();},
  };
}
