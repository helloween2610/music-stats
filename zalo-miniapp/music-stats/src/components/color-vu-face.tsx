import type {Ref} from 'react';
import {BLUE_VU_TICKS,DARK_VU_TICKS,colorVUPoint} from '@/lib/color-vu-scale';
export function ColorVUFace({blue,id,readout}:{blue:boolean;id:string;readout:Ref<SVGTextElement>}){
 const ticks=blue?BLUE_VU_TICKS:DARK_VU_TICKS;
 const curve=(start:number,end:number,offset=0)=>Array.from({length:61},(_,i)=>{const x=start+(end-start)*i/60;return `${i?'L':'M'}${x},${colorVUPoint(x,blue)[1]+offset}`;}).join(' ');
 const mark=(x:number,length:number)=>{const [,y]=colorVUPoint(x,blue),dx=x-150,dy=y-155,r=Math.hypot(dx,dy);return {x,y,tx:x+dx/r*length,ty:y+dy/r*length};};
 return <>
 <defs>
  <filter id={`${id}-reflection-soft`} x="-15%" y="-15%" width="130%" height="130%"><feGaussianBlur stdDeviation="2.5"/></filter>
  <clipPath id={`${id}-glass-clip`}><rect x="40" y="45" width="220" height="108"/></clipPath>
  <linearGradient id={`${id}-metal`} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#747575"/><stop offset=".28" stopColor="#353637"/><stop offset=".7" stopColor="#111213"/><stop offset="1" stopColor="#717274"/></linearGradient>
  <radialGradient id={`${id}-blue`} cx=".48" cy=".78" r=".85"><stop stopColor="var(--blue-light,#b9f4ff)"/><stop offset=".48" stopColor="var(--blue-mid,#55bbdc)"/><stop offset="1" stopColor="var(--blue-dark,#00507b)"/></radialGradient>
  <linearGradient id={`${id}-readout`} x2="0" y2="1"><stop stopColor="#20263e"/><stop offset="1" stopColor="#091c27"/></linearGradient>
 </defs>
 {blue&&<>
  <path d="M31 35H269V164H31Z" fill="#050d12"/>
  <path d="M37 42H265V157H37Z" fill={`url(#${id}-blue)`}/>
  <path d="M37 42H265L261 45H40V153L37 157Z" fill="var(--blue-edge,#13a6d8)"/>
  <path d="M37 157H265V42L261 45V153H40Z" fill="var(--blue-shade,#003656)"/>
  <path d="M31 164L37 157H265L269 164Z" fill="var(--blue-reflection,#487990)" stroke="var(--blue-reflection-edge,#819ca7)" strokeWidth=".5"/>
  <g clipPath={`url(#${id}-glass-clip)`}>
   <path d="M35 40H144L105 158H35Z" fill="var(--blue-light,white)" opacity=".14" filter={`url(#${id}-reflection-soft)`}/>
  </g>
 </>}
 <g>
 <path d={curve(49,255)} fill="none" stroke={blue?'var(--blue-ink,#345b82)':'#000'} opacity={blue?1:.5} strokeWidth={blue?2.5:6}/>
 {blue?<path d={curve(60,181,7)} fill="none" stroke="var(--blue-ink,#366184)" strokeWidth="2"/>:<path d={curve(190,255)} fill="none" stroke="#b53541" strokeWidth="7"/>}
 {ticks.map(([v,x],i)=>{
  const p=mark(x,blue?13:17),t=mark(x,blue?22:26);
  return <g key={v}>
   <path d={`M${p.x},${p.y-3}L${p.tx},${p.ty}`} stroke={blue?'var(--blue-ink,#345780)':v>=0?'#93404b':'#6e8195'} strokeWidth={blue?1.2:1.3}/>
   <text x={blue?Math.max(50,Math.min(250,t.tx)):t.tx} y={blue?Math.max(56,t.ty):t.ty} textAnchor="middle" fontSize={blue?8.5:9} opacity={blue&&v>0?.5:1} fill={blue?(v>0?'#d6f5ff':'var(--blue-ink,#315477)'):v>=0?'#c04d58':'#a0bbc2'}>{blue?(v===-20?'-20':v===5?'+5':Math.abs(v)):v===3?'+':v}</text>
   {i<ticks.length-1&&Array.from({length:blue?1:2},(_,j)=>{const mx=x+(ticks[i+1][1]-x)*(j+1)/(blue?2:3),m=mark(mx,blue?8:11);return <path key={j} d={`M${m.x},${m.y-3}L${m.tx},${m.ty}`} stroke={blue?'var(--blue-ink,#345780)':v>=0?'#75313b':'#55697c'} strokeWidth=".8"/>;})}
  </g>;
 })}
 </g>
 {blue?<>
  {[['0',76],['50',121],['100%',174]].map(([label,x])=><text key={label} x={Number(x)} y={colorVUPoint(Number(x),true)[1]+20} textAnchor="middle" fontSize="7.5" fill="var(--blue-ink,#315477)">{label}</text>)}
  <g className="blue-vu-recessed-slot">
   <path d="M142 158H158L160 162H140Z" fill="#071116"/>
   <path d="M142 158H158L159 160H141Z" fill="#02070a"/>
   <path d="M140 162L142 158H158" fill="none" stroke="#18313d" strokeWidth=".65"/>
   <path d="M140 162H160" stroke="var(--blue-reflection-edge,#819ca7)" strokeWidth=".65"/>
  </g>


 </>:<>
  <text ref={readout} x="141" y="149" textAnchor="middle" fontFamily="monospace" fontSize="13" fill="#b7d4df">−∞</text>
 </>}
 </>;
}
