// Keep only weak references: this transport index must not keep an evicted
// response alive. Older engines transparently use ordinary full replies.
type Ref={deref():object|undefined};
type Response={status:number;body:string;etag?:string;notModified?:boolean};
const actions=new Set(['library-metadata','artist-history','song-history','ratings','alltime','artists-alltime','albums-alltime','overview','album-history-summary','song-rank-history','album-history']);
export class ConditionalNativeReadCache {
  private entries=new Map<string,{etag:string;value:Ref}>();
  requests=0;unchanged=0;full=0;
  constructor(private makeRef:((value:object)=>Ref)|undefined=typeof (globalThis as any).WeakRef==='function'?value=>new (globalThis as any).WeakRef(value):undefined){}
  get size(){return this.entries.size;}
  async read(path:string,params:Record<string,string>,send:(params:Record<string,string>)=>Promise<Response>):Promise<any>{
    if(path!=='/local-stats'||!actions.has(params.action)||!this.makeRef)return this.decode(await send(params));
    const key=JSON.stringify(Object.entries(params).sort(([a],[b])=>a.localeCompare(b)));
    const old=this.entries.get(key),value=old?.value.deref();
    if(old&&!value)this.entries.delete(key);
    this.requests++;
    const response=await send({...params,__conditional:'1',...(value&&old?{__ifNoneMatch:old.etag}:{})});
    if(response.status===200&&response.notModified&&value&&old&&response.etag===old.etag){
      this.entries.delete(key);this.entries.set(key,old);this.unchanged++;return value;
    }
    if(response.notModified)throw new Error('Native conditional response has no matching snapshot');
    const data=this.decode(response);this.full++;
    if(response.etag&&data&&typeof data==='object'){
      this.entries.delete(key);this.entries.set(key,{etag:response.etag,value:this.makeRef(data)});
      while(this.entries.size>48)this.entries.delete(this.entries.keys().next().value!);
    }
    return data;
  }
  private decode(response:Response){
    const data=JSON.parse(response.body||'{}');
    if(response.status<200||response.status>=300)throw new Error(data?.error||'Chưa đọc được dữ liệu native.');
    return data;
  }
}
