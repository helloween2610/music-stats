/** Library changes are independent of ranking refresh windows. Coalesce bursts,
 * but replay a change arriving during a read so it cannot be lost. */
export function playlistChangeRefresh(read:()=>Promise<unknown>) {
  let running:Promise<void>|undefined;
  let pending=false;
  return function refresh():Promise<void> {
    pending=true;
    if(running)return running;
    running=(async()=>{
      let failure:unknown;
      do {
        pending=false;
        try { await read(); failure=undefined; }
        catch(error) { failure=error; }
      } while(pending);
      if(failure)throw failure;
    })().finally(()=>{running=undefined;});
    return running;
  };
}
