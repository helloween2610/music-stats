// Numeric summaries only: never retain response bodies, DOM nodes or image URLs.
type Counters=Record<string,number>;
const counters=new Map<string,Counters>();
const probes=new Map<string,()=>Counters>();
let serial=0;
export function memoryCounters(name:string):Counters {
  const value:Counters={};counters.set(`${name}:${++serial}`,value);
  while(counters.size>32)counters.delete(counters.keys().next().value!);
  return value;
}
export function registerMemoryProbe(name:string,probe:()=>Counters){
  if(probes.size<16||probes.has(name))probes.set(name,probe);
}
export function memoryDiagnosticSnapshot(){
  const safe=(value:Counters)=>Object.fromEntries(Object.entries(value).filter(([,v])=>Number.isFinite(v)).slice(0,16));
  const result:Record<string,Counters>={};
  for(const [key,value] of counters)result[key]=safe(value);
  for(const [key,probe] of probes)try{result[key]=safe(probe());}catch{}
  return result;
}
