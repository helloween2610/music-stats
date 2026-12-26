// Active screens and in-flight reads must survive eviction. The limit applies to
// inactive responses; a screen with more dependencies can temporarily exceed it.
export class BoundedReadCache<T extends {st:string}> extends Map<string,T>{
  constructor(private limit:number,private pinned:(key:string)=>boolean=()=>false){super();}
  get(key:string):T|undefined{
    const value=super.get(key);
    if(value!==undefined){super.delete(key);super.set(key,value);}
    return value;
  }
  set(key:string,value:T):this{super.delete(key);super.set(key,value);this.trim();return this;}
  trim(){
    if(this.size<=this.limit)return;
    for(const [key,value] of this){
      if(this.size<=this.limit)break;
      if(value.st==='loading'||this.pinned(key))continue;
      super.delete(key);
    }
  }
}
