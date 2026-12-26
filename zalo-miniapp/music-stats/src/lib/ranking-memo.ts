// Memoize derived album ranks without retaining old library arrays after sync.
export function memoRankingPair<T>(calculate:(a:any[],b:any[])=>T, revision:()=>string=()=> '') {
  const cache=new WeakMap<any[],WeakMap<any[],{revision:string;value:T}>>();
  return (a:any[],b:any[]):T=>{
    const key=revision();
    let bySecond=cache.get(a);if(!bySecond){bySecond=new WeakMap();cache.set(a,bySecond);}
    const saved=bySecond.get(b);if(saved?.revision===key)return saved.value;
    const value=calculate(a,b);bySecond.set(b,{revision:key,value});return value;
  };
}
