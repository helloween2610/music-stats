// Share concurrent readers and briefly reuse successful snapshots. Failed reads
// remain retryable; invalidation cannot let an older request repopulate cache.
export function coalescedRead<T>(read:()=>Promise<T>,ttlMs:number,now=Date.now){
  let cached:{value:T;at:number}|undefined;
  let pending:Promise<T>|undefined;
  let generation=0;
  return {
    invalidate(){generation++;cached=undefined;pending=undefined;},
    load(){
      if(cached&&now()-cached.at<ttlMs)return Promise.resolve(cached.value);
      if(pending)return pending;
      const revision=generation;
      const request=Promise.resolve().then(read).then(value=>{
        if(revision===generation)cached={value,at:now()};
        return value;
      }).finally(()=>{if(pending===request)pending=undefined;});
      pending=request;return request;
    },
  };
}
