import {vuPlaneLayout} from '@/lib/vu-plane-layout';
import {delayedMeterSeconds} from '@/lib/meter-visual-delay';
import {IOS_APP, MAC_DESKTOP} from '@/config';
import {meterRenderProfile} from '@/lib/meter-render-profile';
import {BLUE_VU_LIGHTS,readBlueVULight,genreVULight} from '@/lib/blue-vu-light';
import {playDeviceVUNeedles,updateVUReadout} from '@/lib/device-vu-motion';
import {colorVUNeedle} from '@/lib/color-vu-scale';
import {ColorVUFace} from './color-vu-face';
import {vuPosition,vuResponse,classicVUAngle,classicDeviceAngle} from '@/lib/vu-response';
import {spectrumOnset} from '@/lib/audio-spectrum';
import type {MeterDesign} from "@/lib/meter-design";
import {VisualFrameBudget} from "@/lib/visual-frame-budget";
import {useEffect,useLayoutEffect,useRef,useId,useMemo,useState,type ReactNode,type CSSProperties} from 'react';
import {vuCalibrationDb} from '@/lib/vu-calibration';
import {nativeMeterElapsed} from '@/lib/native-player';
import type {AudioMeter} from '@/lib/ios-bridge';

export function AudioVU({data,elapsed,playing,design="classic",sensitivityDb=0,onTogglePlayback,waveform,trackKey="",genre=""}:{data:AudioMeter;elapsed:number;playing:boolean;design?:MeterDesign;sensitivityDb?:number;onTogglePlayback?:()=>void;waveform?:ReactNode;trackKey?:string;genre?:string}){
  const faceId=useId();
  const device=design==='blue-glass'||design==='classic-device';
  const dialAngle=design==='classic-device'?classicDeviceAngle:classicVUAngle;
  const classic=design==='classic'||design==='classic-device';
  const randomByTrack=useRef(new Map<string,number>());
  if(!randomByTrack.current.has(trackKey)){
    if(randomByTrack.current.size>=128)randomByTrack.current.delete(randomByTrack.current.keys().next().value!);
    randomByTrack.current.set(trackKey,Math.random());
  }
  const [lightId,setLightId]=useState(readBlueVULight);
  const effectiveLight=design==='classic-device'?'yellow':lightId==='random'?genreVULight(genre,randomByTrack.current.get(trackKey)!):lightId;
  const light=BLUE_VU_LIGHTS.find(value=>value.id===effectiveLight)||BLUE_VU_LIGHTS[1];
  const lightStyle={'--blue-light':light.light,'--blue-mid':light.mid,'--blue-dark':light.dark,'--blue-edge':light.edge,'--blue-shade':light.shade,'--blue-ink':light.ink,'--blue-reflection':`color-mix(in srgb,${light.mid} 48%,#53595c)`,'--blue-reflection-edge':`color-mix(in srgb,${light.light} 45%,#666e72)`} as CSSProperties;
  const [compactBlue,setCompactBlue]=useState(()=>window.matchMedia('(orientation: landscape) and (max-height: 500px) and (max-width: 1000px)').matches);
  useEffect(()=>{
    const media=window.matchMedia('(orientation: landscape) and (max-height: 500px) and (max-width: 1000px)');
    const update=()=>setCompactBlue(media.matches);
    media.addEventListener('change',update);update();
    return()=>media.removeEventListener('change',update);
  },[]);
  const [blueExtraHeight,setBlueExtraHeight]=useState(0);
  // Share spare height between the upper steel rim (20%), waveform (40%) and footer (40%).
  const extraHeight=compactBlue?blueExtraHeight:0;
  const footerExtension=extraHeight*(waveform ? .4 : 1);
  const faceHeight=compactBlue?170+footerExtension:195;
  const waveformHeight=compactBlue?40+extraHeight*.6:60;
  const pairHeight=faceHeight+(waveform?waveformHeight:0);
  const enclosure=useRef<HTMLElement|null>(null);
  const pair=useRef<HTMLDivElement|null>(null);
  useLayoutEffect(()=>{
    const node=enclosure.current;
    if(!device||!node)return;
    const observer=new ResizeObserver(([entry])=>{
      const {width,height}=entry.contentRect;
      if(compactBlue){
        const baseHeight=170+(waveform?40:0);
        const availableExtra=width>0?Math.max(0,height*521.74/width-baseHeight):0;
        setBlueExtraHeight(previous=>Math.abs(previous-availableExtra)<.1?previous:availableExtra);
      }
      // One fitted rectangle owns the enclosure, both faces and both needles.
      const pairWidth=Math.min(width,height*521.74/pairHeight);
      if(pair.current){
        pair.current.style.width=`${pairWidth}px`;
        pair.current.style.height=`${pairWidth*pairHeight/521.74}px`;
      }
    });
    observer.observe(node);
    return()=>observer.disconnect();
  },[design,pairHeight,compactBlue,!!waveform]);
  const colored=design==='blue-glass'||design==='midnight';
  const readouts=useRef<Array<SVGTextElement|null>>([]);
  const sensitivityRef=useRef(sensitivityDb);sensitivityRef.current=sensitivityDb;
  const calibrationDb=useMemo(()=>vuCalibrationDb(data.rms),[data]);
  const clock=useRef({elapsed,at:performance.now(),playing});
  useEffect(()=>{clock.current={elapsed,at:performance.now(),playing};},[elapsed,playing]);
  const lamps=useRef<Array<Array<SVGPathElement|null>>>([[],[]]);
  const needles=useRef<Array<HTMLDivElement|null>>([]);
  const levelsRef=useRef([0,0]);
  const planes=useRef<Array<HTMLDivElement|null>>([]);
  useLayoutEffect(()=>{
    // Resize only on layout changes, never read layout in the animation loop.
    const observers=planes.current.flatMap(plane=>{
      const host=plane?.parentElement;
      if(!plane||!host)return [];
      const observer=new ResizeObserver(entries=>{
        const {width,height}=entries[0].contentRect;
        const bounds=host.getBoundingClientRect();
        const fitted=vuPlaneLayout(width,height,device?faceHeight:147.826,bounds.left,bounds.top,window.devicePixelRatio);
        plane.style.left='0';plane.style.top='0';plane.style.transformOrigin='0 0';
        plane.style.transform=`translate(${fitted.x}px,${fitted.y}px) scale(${fitted.scale})`;
      });
      observer.observe(host);return [observer];
    });
    return()=>observers.forEach(observer=>observer.disconnect());
  },[design,faceHeight]);
  useEffect(()=>{
    const budget=new VisualFrameBudget(meterRenderProfile(IOS_APP || MAC_DESKTOP).vuFps);
    let frame=0,last=performance.now();
    const levels=levelsRef.current;
    lamps.current.flat().forEach(lamp=>lamp?.classList.remove('is-lit'));
    const pair=needles.current.filter((node):node is HTMLDivElement=>node!==null);
    if((IOS_APP || MAC_DESKTOP)&&device&&playing&&pair.length===2&&pair.every(node=>typeof node.animate==='function')){
      const blue=design==='blue-glass';
      for(const node of pair){
        node.style.transition='none';
        node.style.top=blue?'38.326px':'23.826px';
        node.style.height=blue?'101px':'121px';
        node.style.transformOrigin=blue?'8px 101px':'8px 113px';
      }
      return playDeviceVUNeedles(pair,readouts.current,data.rms,data.interval,levels,
        ()=>delayedMeterSeconds(nativeMeterElapsed()??clock.current.elapsed+(performance.now()-clock.current.at)/1000),
        ()=>12+calibrationDb+sensitivityRef.current,blue,meterRenderProfile(IOS_APP || MAC_DESKTOP).vuFps);
    }
    const activeLamps=[-1,-1];
    let lastReadoutAt=0;
    const previousTargets=[0,0],pulses=[0,0];
    let previousSeconds:number|null=null;
    const tick=(stamp:number)=>{
      if(!budget.take(stamp)){frame=requestAnimationFrame(tick);return;}
      const dt=Math.min(100,stamp-last);last=stamp;
      const updateReadout=stamp-lastReadoutAt>=100;
      if(updateReadout)lastReadoutAt=stamp;
      const c=clock.current;
      // RMS bins describe the interval midpoint. Align interpolation there;
      // needle smoothing already supplies the visual attack/release response.
      const seconds=delayedMeterSeconds(nativeMeterElapsed() ?? (c.elapsed+(c.playing?(stamp-c.at)/1000:0)));
      const reset=previousSeconds===null||Math.abs(seconds-previousSeconds)>.2||!c.playing;
      previousSeconds=seconds;
      const position=seconds/data.interval-0.5;
      const i=Math.floor(position),fraction=position-i;
      for(let ch=0;ch<2;ch++){
        const samples=data.rms[ch]||[];
        const a=samples[i]||0,b=samples[i+1]??a;
        const target=c.playing?a+(b-a)*fraction:0;
        const offset=12+calibrationDb+sensitivityRef.current;
        if(design==='original'){
          const targetPosition=vuPosition(target,offset);
          pulses[ch]=reset?0:spectrumOnset(targetPosition,previousTargets[ch],pulses[ch],dt/1000);
          previousTargets[ch]=targetPosition;
        }
        levels[ch]=vuResponse(target,levels[ch],dt/1000*(design==='neon'?1.5:1),offset);
        const db=20*Math.log10(Math.max(.00001,levels[ch]))+offset;
        const geometry=colored?colorVUNeedle(db,design==='blue-glass'):null;
        const angle=geometry?.angle??(classic?dialAngle(db):(-55+vuPosition(levels[ch],offset)*110));
        if(design==='neon'){
          // Intersect the actual needle with the centre of the printed LED row.
          const x=150+Math.tan(angle*Math.PI/180)*80;
          const cell=levels[ch]>.0001?Math.max(0,Math.min(27,Math.floor((x-38)/(222/28)))):-1;
          if(cell!==activeLamps[ch]){
            const previous=activeLamps[ch];
            for(let index=Math.min(previous,cell)+1;index<=Math.max(previous,cell);index++){
              lamps.current[ch][index]?.classList.toggle('is-lit',index<=cell);
            }
            activeLamps[ch]=cell;
          }
        }
        const readout=readouts.current[ch];
        if(readout&&updateReadout)updateVUReadout(readout,db,design==='classic-device');
        const needle=needles.current[ch];
        if(needle){
          // Bridge the alternating one- and two-refresh gaps of 45 Hz on a 60 Hz panel.
          const transition=(IOS_APP || MAC_DESKTOP)&&!reset?'transform 23ms linear':'none';
          if(needle.style.transition!==transition)needle.style.transition=transition;
          needle.style.transform=`translateZ(0) rotate(${angle}deg)`;
          if(geometry&&needle.dataset.radius!==String(geometry.radius)){needle.dataset.radius=String(geometry.radius);needle.style.top=`${132.826+(design==='blue-glass'?6.5:0)-geometry.radius}px`;needle.style.height=`${geometry.radius+(design==='blue-glass'?0:8)}px`;needle.style.transformOrigin=`${device?8:.65}px ${geometry.radius}px`;}
          else if(!geometry&&needle.dataset.layout!==design){needle.dataset.layout=design;needle.style.top=design==='neon'?'28.826px':classic?'23.826px':'19.826px';needle.style.height=design==='neon'?'112px':'121px';needle.style.transformOrigin=design==='neon'?'.65px 104px':device?'8px 113px':'.65px 113px';}
          if(design==='original')needle.style.setProperty('--vu-onset',String(pulses[ch]));
        }
      }
      // Stop once both needles have settled below the visible scale.
      if(c.playing||levels.some(level=>level>.0001))frame=requestAnimationFrame(tick);
    };
    const visibility=()=>{
      cancelAnimationFrame(frame);budget.reset();
      if(!document.hidden){last=performance.now();frame=requestAnimationFrame(tick);}
    };
    visibility();document.addEventListener('visibilitychange',visibility);
    return()=>{cancelAnimationFrame(frame);document.removeEventListener('visibilitychange',visibility);};
  },[data,playing,calibrationDb,design,faceHeight]);
  const point=(angle:number,r=105)=>[150+Math.sin(angle*Math.PI/180)*r,155-Math.cos(angle*Math.PI/180)*r];
  const cycleInteraction=onTogglePlayback?{
    role:'button' as const,tabIndex:0,
    onClick:(event:React.MouseEvent)=>{if((event.target as Element).closest('button,input,select,[role=slider],.native-player-scrubber'))return;onTogglePlayback();},
    onKeyDown:(event:React.KeyboardEvent)=>{if(event.target===event.currentTarget&&(event.key==='Enter'||event.key===' ')){event.preventDefault();onTogglePlayback();}},
  }:{};
  // Reuse the detailed static face tree across elapsed-clock renders.
  const channels=useMemo(()=>[0,1].map(ch=>{
      return <div className="audio-vu-channel" key={ch}>
        <div className="audio-vu-layers">
        <svg viewBox={device?`19.565 22.174 260.87 ${faceHeight}`:"19.565 22.174 260.87 147.826"} aria-label={`Đồng hồ VU ${ch?'R':'L'}`}>
          {colored?<ColorVUFace blue={design==='blue-glass'} id={`${faceId}-color-${ch}`} readout={node=>{readouts.current[ch]=node;}}/>:<>
          <defs>
            <linearGradient id={`${faceId}-neon-face-${ch}`} x1="0" y1="0" x2="1" y2="1"><stop stopColor="color-mix(in srgb,var(--vu-theme) 38%,#080c12)"/><stop offset=".55" stopColor="var(--vu-face)"/><stop offset="1" stopColor="color-mix(in srgb,var(--vu-theme) 12%,#06090c)"/></linearGradient>
            <linearGradient id={`${faceId}-neon-scale-${ch}`} gradientUnits="userSpaceOnUse" x1="37" y1="0" x2="231" y2="0"><stop stopColor="var(--vu-theme)"/><stop offset="1" stopColor="color-mix(in srgb,var(--vu-theme) 65%,white)"/></linearGradient>
            <linearGradient id={`${faceId}-metal-${ch}`} x2="0" y2="1"><stop stopColor="var(--vu-ink)"/><stop offset=".08" stopColor="var(--vu-rim)"/><stop offset=".48" stopColor="var(--vu-face)"/><stop offset=".92" stopColor="var(--vu-rim)"/><stop offset="1" stopColor="var(--vu-face)"/></linearGradient>
            <pattern id={`${faceId}-grain-${ch}`} width="19" height="13" patternUnits="userSpaceOnUse"><path d="M1 2h3 M11 8h2 M5 12h1" stroke="var(--vu-ink)" strokeWidth=".25" opacity=".16"/><path d="M7 5h5 M16 11h2" stroke="#000" strokeWidth=".35" opacity=".25"/></pattern>
            <radialGradient id={`${faceId}-paper-${ch}`} cx=".5" cy=".72" r=".85"><stop stopColor="#f1e4b6"/><stop offset=".55" stopColor="#d6be87"/><stop offset=".85" stopColor="#b99a62"/><stop offset="1" stopColor="#695033"/></radialGradient>
            <radialGradient id={`${faceId}-patina-${ch}`}><stop stopColor="#775122" stopOpacity=".26"/><stop offset=".55" stopColor="#95733d" stopOpacity=".12"/><stop offset="1" stopColor="#95733d" stopOpacity="0"/></radialGradient>
            <linearGradient id={`${faceId}-rim-${ch}`} x2="0" y2="1"><stop stopColor="#b9ad92"/><stop offset=".18" stopColor="#443d30"/><stop offset=".5" stopColor="#c9bc99"/><stop offset="1" stopColor="#4e4434"/></linearGradient>
            <linearGradient id={`${faceId}-glass-${ch}`} x1="0" y1="0" x2=".35" y2="1"><stop stopColor="white" stopOpacity=".3"/><stop offset=".4" stopColor="white" stopOpacity=".015"/><stop offset=".8" stopColor="white" stopOpacity="0"/><stop offset="1" stopColor="#fff3bf" stopOpacity=".13"/></linearGradient>
            <linearGradient id={`${faceId}-inset-${ch}`} x2="0" y2="1"><stop stopColor="#261a0d" stopOpacity=".7"/><stop offset=".16" stopColor="#372715" stopOpacity="0"/><stop offset=".9" stopColor="#372715" stopOpacity="0"/><stop offset="1" stopColor="#261a0d" stopOpacity=".4"/></linearGradient>
            <radialGradient id={`${faceId}-screw-${ch}`} cx=".35" cy=".25"><stop stopColor="#aaa58c"/><stop offset=".35" stopColor="#4b4d40"/><stop offset="1" stopColor="#141811"/></radialGradient>
            <filter id={`${faceId}-frame-shadow-${ch}`} x="-15%" y="-20%" width="130%" height="145%"><feDropShadow dx="0" dy="3" stdDeviation="2.3" floodColor="#000" floodOpacity=".6"/></filter>
          </defs>
          {design!=='original'&&<>
            <rect filter={`url(#${faceId}-frame-shadow-${ch})`} x="21" y="24" width="258" height="144" rx="5" fill={classic?`url(#${faceId}-rim-${ch})`:`url(#${faceId}-metal-${ch})`} stroke={classic?'#73664e':'var(--vu-rim)'} strokeWidth="2"/>
            <rect x="25" y="28" width="250" height="136" rx="3" fill={classic?`url(#${faceId}-paper-${ch})`:`url(#${faceId}-neon-face-${ch})`} stroke={classic?'#d5c4a1':'var(--vu-rim)'}/>
            
            {classic&&<g pointerEvents="none">
              <ellipse cx="46" cy="137" rx="46" ry="26" fill={`url(#${faceId}-patina-${ch})`}/>
              <ellipse cx="248" cy="61" rx="26" ry="32" fill={`url(#${faceId}-patina-${ch})`}/>
              <ellipse cx="188" cy="148" rx="57" ry="15" fill={`url(#${faceId}-patina-${ch})`}/>
              <path d={Array.from({length:180},(_,i)=>{const x=28+(i*73.371%243),y=31+(i*i*17.137%128);return `M${x.toFixed(2)} ${y.toFixed(2)}h${(.1+i%4*.09).toFixed(2)}`;}).join(' ')} stroke="#654d2d" strokeWidth=".25" opacity=".23"/>
              <path d="M26 38v29 M27 89v51 M274 111v42 M33 165h48 M210 25h36 M23 31v24 M121 167h23" stroke="#302a1d" strokeWidth=".8" opacity=".45"/>
              <path d="M23 70v25 M34 26h38 M95 26h22 M267 166h-30 M277 49v39" stroke="#e6d8b5" strokeWidth=".45" opacity=".65"/>
            </g>}
            <text x="263" y="48" textAnchor="end" fill={classic?'#51452e':'var(--vu-ink)'} fontSize="7">{ch?'R':'L'}</text>

            {classic&&<path transform={design==='classic-device'?'translate(0 8)':'translate(0 5)'} d={`M${point(dialAngle(0))} A105 105 0 0 1 ${point(dialAngle(3))}`} stroke="#b63835" strokeWidth="5" fill="none"/>}
            {classic?(design==='classic-device'?<g className="classic-vu-digital-readout">
              <rect x="128" y="119" width="44" height="18" rx="2" fill="#514a35" stroke="#9b8b65" strokeWidth=".5"/>
              <rect x="130" y="121" width="40" height="14" rx="1" fill="#1b2018" stroke="#353829" strokeWidth=".7"/>
              <path d="M131 134V122H169" fill="none" stroke="#070b08" strokeWidth="1.2"/>
              <rect x="132" y="122" width="36" height="4" rx=".5" fill="#c4d6b8" opacity=".025"/>
              
            </g>:<text x="150" y="130" textAnchor="middle" fill="#78633d" fontSize="7" letterSpacing="2">LEVEL</text>):<>
              <rect x="126" y="116" width="48" height="20" rx="2" fill="#091319" stroke="var(--vu-rim)" strokeWidth=".8"/>
              <path d="M128 134V118H172" fill="none" stroke="#000" strokeOpacity=".7" strokeWidth="1"/>
              <path d="M128 135H172" stroke="var(--vu-ink)" strokeOpacity=".22" strokeWidth=".5"/>
              <rect x="129" y="119" width="42" height="6" rx="1" fill="var(--vu-ink)" opacity=".045"/>

            </>}
          </>}
          <g transform={classic?(design==='classic-device'?'translate(0 8)':'translate(0 5)'):undefined}>
          {classic&&<g stroke="#30291b" fill="#30291b">
            {Array.from({length:47},(_,i)=>-20+i*.5).filter(v=>![-20,-10,-7,-5,-3,-2,-1,0,1,2,3].includes(v)).map(v=>{const a=dialAngle(v),p=point(a),q=point(a,Number.isInteger(v)?109:107);return <line key={v} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke={v>0?'#a9322b':'#30291b'} strokeWidth=".55"/>;})}
            <path d={`M${point(dialAngle(-20),99)} A99 99 0 0 1 ${point(dialAngle(0),99)}`} fill="none" strokeWidth=".55"/>
            {[20,40,60,80,100].map(v=>{const a=dialAngle(20*Math.log10(v/100)),p=point(a,99),q=point(a,96),t=point(a,87);return <g key={v}><line x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} strokeWidth=".65"/><text x={t[0]} y={t[1]} transform={`rotate(${a} ${t[0]} ${t[1]})`} textAnchor="middle" stroke="none" fontSize="6" fontFamily="Arial Narrow, Helvetica Neue, sans-serif">{v}</text></g>;})}
          </g>}
          {design!=='neon'&&<path d={classic?`M${point(dialAngle(-20))} A105 105 0 0 1 ${point(dialAngle(3))}`:"M64 95 A105 105 0 0 1 236 95"} fill="none" stroke="currentColor"/>}
          {[-20,-10,-7,-5,-3,-2,-1,0,1,2,3].map(v=>{const a=classic?dialAngle(v):-55+(v+20)/23*110,p=design==='neon'?[150+Math.tan(a*Math.PI/180)*78,66]:point(a),q=design==='neon'?[p[0],64]:point(a,112),t=design==='neon'?[p[0],60]:point(a,design==='original'?125:118);return <g key={v} color={v>0?(classic?'#b63835':design==='neon'?'#ff4f63':'var(--down,#cf7379)'):(classic?'#30291b':design==='neon'?'var(--vu-ink)':'var(--meta-gray)')}><line x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke="currentColor" strokeWidth={classic?1.25:1}/><text x={t[0]} y={t[1]} textAnchor="middle" fill="currentColor" fontSize={design==='neon'?6.5:classic?9:8} fontFamily={classic?'Arial Narrow, Helvetica Neue, sans-serif':undefined} fontWeight={classic?600:undefined} transform={classic?`rotate(${a} ${t[0]} ${t[1]})`:undefined}>{classic?Math.abs(v):v}</text></g>;})}
          </g>
          {classic&&<>
            <rect x="25" y="28" width="250" height="136" rx="3" fill={`url(#${faceId}-inset-${ch})`} pointerEvents="none"/>
            {[32,268].map(x=><g key={x}><circle cx={x} cy="35" r="3.2" fill={`url(#${faceId}-screw-${ch})`}/><path d={`M${x-1.3} 35 h2.6`} stroke="#171b15" strokeWidth=".6"/></g>)}
            <path d="M27 159 Q150 155 273 159" fill="none" stroke="#fff0bc" opacity=".45"/>
          </>}
          {design==='neon'&&<g pointerEvents="none">
            <rect x="25" y="28" width="250" height="136" rx="3" fill={`url(#${faceId}-grain-${ch})`}/>
            <path d="M27 29 H273 M22 28 V79 M278 109 V162 M26 166 H88 M204 25 H264" fill="none" stroke="var(--vu-ink)" strokeWidth=".45" opacity=".3"/>
            <path d="M29 32 H69 M243 162 h26 M24 116 v23 M275 38 v31" stroke="#050908" strokeWidth=".7" opacity=".6"/>
            {[32,268].map(x=><g key={x}><circle cx={x} cy="35" r="2.5" fill={`url(#${faceId}-screw-${ch})`}/><path d={`M${x-1.2} 35 h2.4`} stroke="#111b16" strokeWidth=".65"/></g>)}
            <rect x="25" y="28" width="250" height="136" rx="3" fill={`url(#${faceId}-glass-${ch})`} opacity=".2"/>
          </g>}
        </>}
        </svg>
        {design==='neon'&&<svg className="audio-vu-neon-live" viewBox="19.565 22.174 260.87 147.826" aria-hidden="true">
            {design==='neon'&&Array.from({length:28},(_,i)=>{const x=39+i*222/28;return <path key={i} ref={node=>{lamps.current[ch][i]=node;}} className={`vu-scale-lamp${i>=24?' is-red':''}`} d={`M${x} 69 h6.5 l-2 12 h-6.5 Z`} fill={i<24?`url(#${faceId}-neon-scale-${ch})`:'#ff4f63'}/>;})}
              <text ref={node=>{readouts.current[ch]=node;}} x="150" y="130" textAnchor="middle" fill="var(--vu-ink)" fontSize="9" fontFamily="monospace">−∞</text>
        </svg>}
        <div className="audio-vu-needle-host" aria-hidden="true">
          <div className="audio-vu-needle-plane" style={{height:device?faceHeight:147.826}} ref={node=>{planes.current[ch]=node;}}>
            {design==='blue-glass'&&<svg viewBox="121 123 58 18" aria-hidden="true" style={{position:'absolute',left:101.435,top:100.826,width:58,height:18,overflow:'hidden',transform:'translateZ(0)'}}>
              <text ref={node=>{readouts.current[ch]=node;}} x="150" y="136" textAnchor="middle" fontSize="10" fontFamily="monospace" fill="#041c28" opacity=".5">−∞</text>
            </svg>}
            {design==='classic-device'&&<svg className="classic-vu-readout-live" viewBox="128 119 44 18" aria-hidden="true" style={{position:'absolute',left:108.435,top:96.826,width:44,height:18,overflow:'hidden',transform:'translateZ(0)'}}>
              <text ref={node=>{readouts.current[ch]=node;}} x="150" y="131.6" textAnchor="middle" fill="#929b77" fontSize="8.5" fontFamily="monospace" letterSpacing=".4">−∞</text>
            </svg>}
            <div className="audio-vu-needle" ref={node=>{needles.current[ch]=node;}} style={{
              left:device?122.435:129.785,width:device?16:undefined,top:design==='neon'?28.826:classic?23.826:design==='blue-glass'?38.326:19.826,
              height:design==='neon'?112:design==='blue-glass'?101:121,
              transformOrigin:`${device?8:.65}px ${design==='neon'?104:design==='blue-glass'?101:113}px`,
              background:device?'transparent':design==='midnight'?'#42baff':classic?'#241f16':design==='neon'?'#fff':'var(--accent)',
              boxShadow:device?'none':classic?'1.2px 1.5px 0 rgba(36,31,22,.18)':undefined,
            }}>
              {device&&<svg className="audio-vu-needle-vector" viewBox={`0 0 16 ${design==='blue-glass'?101:121}`} aria-hidden="true" style={{display:'block',width:16,height:'100%',overflow:'visible',maxHeight:'none',transform:'none'}}>
                <path d={`M${design==='blue-glass'?10:9.2} ${design==='blue-glass'?3:1.5}v${design==='blue-glass'?101:121}`} fill="none" stroke={design==='blue-glass'?'rgba(0,15,24,.32)':'rgba(36,31,22,.18)'} strokeWidth="1.3"/>
                <path d={`M8 0v${design==='blue-glass'?101:121}`} fill="none" stroke={design==='blue-glass'?'#101a24':'#241f16'} strokeWidth="1.3"/>
              </svg>}
            </div>
            {(IOS_APP || MAC_DESKTOP)&&device&&<svg aria-hidden="true" viewBox={classic?'144 153 12 12':'140 161 20 2'} style={{position:'absolute',left:classic?124.435:120.435,top:classic?130.826:138.826,width:classic?12:20,height:classic?12:2,pointerEvents:'none'}}>
              {classic?<circle cx="150" cy="159" r="5" fill={`url(#${faceId}-screw-${ch})`}/>:<path d="M141 162H159" stroke="var(--blue-reflection-edge,#819ca7)" strokeWidth=".6"/>}
            </svg>}
          </div>
        </div>
        {!((IOS_APP || MAC_DESKTOP)&&device)&&<svg className="audio-vu-motion" viewBox={device?`19.565 22.174 260.87 ${faceHeight}`:"19.565 22.174 260.87 147.826"} aria-hidden="true">
          {design==='blue-glass'&&<path d="M141 162H159" stroke="var(--blue-reflection-edge,#819ca7)" strokeWidth=".6"/>}
          {classic&&<>
            <circle cx="150" cy="159" r="5" fill={`url(#${faceId}-screw-${ch})`}/>
            <rect x="25" y="28" width="250" height="136" rx="3" fill={`url(#${faceId}-glass-${ch})`} stroke="#fff3cd" strokeOpacity=".28" strokeWidth=".5" pointerEvents="none"/>
            <path d="M42 143l17-3 M229 48l12-2 M73 153l8-1 M256 119l8-3" stroke="#fff5d7" strokeWidth=".3" opacity=".24"/>
            <path d="M29 31 H271" stroke="#fff9e6" strokeOpacity=".6" strokeWidth=".5"/>
          </>}
        </svg>}
        </div>
      </div>;
    }),[design,device,classic,colored,faceHeight,faceId]);
  const content=<>
    {device&&<svg className="audio-vu-shared-frame" viewBox={`0 0 521.74 ${pairHeight}`} aria-hidden="true">
      <defs><linearGradient id={`${faceId}-shared-metal`} x2="0" y2="1"><stop stopColor={classic?"#303438":"#747575"}/><stop offset=".28" stopColor={classic?"#141719":"#353637"}/><stop offset=".7" stopColor={classic?"#080a0b":"#111213"}/><stop offset="1" stopColor={classic?"#24282b":"#717274"}/></linearGradient></defs>
      <rect y=".826" width="521.74" height={pairHeight-7} fill={`url(#${faceId}-shared-metal)`}/>
      <path d={`M0 .826H521.74L517.305 4.826H4.435V${pairHeight-10.174}L0 ${pairHeight-6.174}Z`} fill={classic?"#4b5053":"#a2a4a5"}/>
      <path d={`M0 ${pairHeight-6.174}H521.74V.826L517.305 4.826V${pairHeight-10.174}H4.435Z`} fill="#08090a"/>
      <path d={`M4.435 ${pairHeight-10.174}V4.826H517.305`} fill="none" stroke={classic?"#6b7175":"#e1e2e3"} strokeWidth=".55"/>
    </svg>}
    {device&&waveform&&<div className="audio-vu-waveform-screen" style={compactBlue?{marginTop:`${1.5+extraHeight*.2/521.74*100}%`}:undefined} onClick={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()}>{waveform}</div>}
    {channels}
  </>;
  return <section ref={enclosure} {...cycleInteraction} className={`audio-vu meter-vu-${design}`} aria-label="Đồng hồ VU từ file âm thanh">
    {device?<div ref={pair} className={`audio-vu-blue-pair${waveform?' has-waveform-screen':''}${compactBlue?' is-compact-blue':''}`} style={{...lightStyle,transform:compactBlue?`translateY(${6.174/pairHeight*100}%)`:undefined,gridTemplateRows:waveform?`${waveformHeight}fr ${faceHeight}fr`:undefined}}>{content}{!classic&&<div className="blue-vu-light-controls" role="group" aria-label="Màu đèn đồng hồ" style={{bottom:`${6.174/pairHeight*100}%`,height:`${(faceHeight-148)/pairHeight*100}%`}} onClick={event=>event.stopPropagation()} onKeyDown={event=>event.stopPropagation()}>
      {[...BLUE_VU_LIGHTS.slice(0,4),{id:'random' as const,label:'Random theo genre',mid:'#e0dfcc'}].map(option=><button key={option.id} type="button" aria-label={`Đèn ${option.label}`} aria-pressed={lightId===option.id} aria-description={option.label} style={{'--button-light':option.mid} as CSSProperties} onClick={()=>{setLightId(option.id);try{localStorage.setItem('stats:blue-vu-light',option.id);}catch{/* Keep the session choice. */}}}><span className="blue-vu-light-indicator"/><span className="blue-vu-light-cap">{option.id==='random'?'⤨':null}</span></button>)}
    </div>}</div>:content}
  </section>;
}
