import {playerDiagnostic} from '@/lib/player-diagnostics';
import {delayedMeterSeconds} from '@/lib/meter-visual-delay';
import {columnSurface} from '@/lib/column-surface';
import {discoSurface} from '@/lib/disco-surface';
import {ribbonSurface} from '@/lib/ribbon-surface';
import {neonSurface} from '@/lib/neon-surface';
import {meterRenderProfile,smoothSpectrumBands} from '@/lib/meter-render-profile';
import {segmentedSpectrumCanvas} from '@/lib/segmented-spectrum-canvas';
import type {MeterDesign} from "@/lib/meter-design";
import {VisualFrameBudget} from "@/lib/visual-frame-budget";
import {useEffect,useLayoutEffect,useRef,useId,useMemo,useState} from 'react';
import {nativeMeterElapsed} from '@/lib/native-player';
import type {AudioSpectrum} from '@/lib/ios-bridge';
import {spectrumFrame,spectrumRelease,spectrumOnset,spectrumBeatLevel,spectrumRibbonLevel} from '@/lib/audio-spectrum';
import {IOS_APP,MAC_DESKTOP} from '@/config';

const renderProfile=meterRenderProfile(IOS_APP || MAC_DESKTOP);
const DISCO_ROWS=6;
const DISCO_IDLE_OPACITY=.08;
const DISCO_ROW_STEP=170/DISCO_ROWS;
const DISCO_ROW_GAP=3;

function discoColors(count:number){
    const palette=['var(--meta-gray)','color-mix(in srgb, var(--meta-cyan) 65%, #00bde9)','color-mix(in srgb, var(--meta-sage) 65%, #65b86b)','color-mix(in srgb, var(--meta-gold) 65%, #edbc35)','color-mix(in srgb, var(--meta-outside-library) 65%, #d95b60)'];
    return Array.from({length:count},(_,b)=>{
      const position=b/(count-1)*4,left=Math.min(3,Math.floor(position)),mix=(position-left)*100;
      return `color-mix(in srgb, ${palette[left]} ${100-mix}%, ${palette[left+1]} ${mix}%)`;
    });
}

function resample(values:number[],count:number) {
  if(values.length===count)return values;
  if(values.length<2)return Array.from({length:count},()=>values[0]||0);
  return Array.from({length:count},(_,index)=>{
    const position=index*(values.length-1)/Math.max(1,count-1);
    const left=Math.floor(position), right=Math.min(values.length-1,left+1);
    const mix=position-left;
    return values[left]*(1-mix)+values[right]*mix;
  });
}

export function AudioSpectrumView({data,loadWindow,macOS13=false,elapsed,playing,design="original",sensitivityDb=0,onTogglePlayback}:{data:AudioSpectrum;loadWindow?:(seconds:number)=>Promise<AudioSpectrum>;macOS13?:boolean;elapsed:number;playing:boolean;design?:MeterDesign;sensitivityDb?:number;onTogglePlayback?:()=>void}) {
  const gradientId=useId();
  const sensitivityRef=useRef(sensitivityDb);sensitivityRef.current=sensitivityDb;
  const scenic=design==='color-streams'||design==='layered-waves';
  const golden=design==='golden-silk';
  const ribbon=design==='stereo-wave'||golden;
  const retro=design==='vintage-led'||design==='disco'||design==='phosphor';
  const baseCount=MAC_DESKTOP?Math.round(data.frequencies.length*1.5):data.frequencies.length;
  const visualCount=(design==='stereo-overlay'||ribbon)?Math.round(baseCount*1.5):retro?(design==='phosphor'?12:design==='vintage-led'?12:24):MAC_DESKTOP?Math.round(data.frequencies.length*1.5):data.frequencies.length;
  const frequencies=useMemo(()=>retro?Array.from({length:visualCount},(_,b)=>design==='phosphor'?31.25*(20000/31.25)**(b/(visualCount-1)):30*(20000/30)**(b/(visualCount-1))):resample(data.frequencies,visualCount),[data.frequencies,visualCount,retro,design]);
  const bandSources=useMemo(()=>frequencies.map((frequency,b)=>{
    const low=b?Math.sqrt(frequencies[b-1]*frequency):0;
    const high=b<frequencies.length-1?Math.sqrt(frequency*frequencies[b+1]):Infinity;
    const indices=data.frequencies.flatMap((f,index)=>f>=low&&f<high?[index]:[]);
    if(!indices.length){let closest=0;data.frequencies.forEach((f,index)=>{if(Math.abs(Math.log(f/frequency))<Math.abs(Math.log(data.frequencies[closest]/frequency)))closest=index;});indices.push(closest);}
    return indices;
  }),[frequencies,data.frequencies]);
  const clock=useRef({elapsed,at:performance.now(),playing});
  useEffect(()=>{clock.current={elapsed,at:performance.now(),playing};},[elapsed,playing]);
  const halos=useRef<Array<Array<SVGEllipseElement|null>>>([[],[]]);
  const caps=useRef<Array<Array<SVGEllipseElement|null>>>([[],[]]);
  const designRef=useRef(design);designRef.current=design;
  const cells=useRef<Array<Array<Array<SVGRectElement|null>>>>([[],[]]);
  const peaks=useRef<Array<Array<SVGRectElement|null>>>([[],[]]);
  const trails=useRef<Array<Array<SVGRectElement|null>>>([[],[]]);
  const ribbonStrands=useRef<Array<Array<SVGPathElement|null>>>([[],[]]);
  const scenicPaths=useRef<Array<SVGPathElement|null>>([]);
  const wavePaths=useRef<Array<SVGPathElement|null>>([]);
  const overlaps=useRef<Array<SVGRectElement|null>>([]);
  const differences=useRef<Array<SVGRectElement|null>>([]);
  const differenceGlows=useRef<Array<SVGRectElement|null>>([]);
  const bars=useRef<Array<Array<SVGRectElement|null>>>([[],[]]);
  const raster=design==='vintage-led'||design==='phosphor';
  const canvases=useRef<Array<HTMLCanvasElement|null>>([]);
  const [surfaceFailed,setSurfaceFailed]=useState(false);
  const drawRibbon=design==='stereo-wave'&&!surfaceFailed;
  const neonColumns=MAC_DESKTOP&&!macOS13&&design==='neon'&&!surfaceFailed;
  const drawNeon=IOS_APP&&!MAC_DESKTOP&&design==='neon'&&!surfaceFailed;
  const neonCanvas=useRef<HTMLCanvasElement|null>(null);
  const liveNeon=useRef<ReturnType<typeof neonSurface>>(null);
  const drawDisco=IOS_APP&&design==='disco'&&!surfaceFailed;
  const drawColumns=neonColumns||(IOS_APP||MAC_DESKTOP)&&design==='original'&&!surfaceFailed;
  const columnHosts=useRef<Array<HTMLDivElement|null>>([]);
  const liveColumns=useRef<ReturnType<typeof columnSurface>[]>([]);
  useLayoutEffect(()=>{
    if(!drawColumns)return;
    liveColumns.current=columnHosts.current.map((host,ch)=>columnSurface(host!,visualCount,neonColumns?ch:undefined,(IOS_APP||MAC_DESKTOP&&macOS13)&&design==='original'));
    return ()=>{liveColumns.current.forEach(s=>s.dispose());liveColumns.current=[];};
  },[drawColumns,visualCount,neonColumns,macOS13,design]);
  const discoCanvas=useRef<HTMLCanvasElement|null>(null);
  const liveDisco=useRef<ReturnType<typeof discoSurface>>(null);
  const colors=useMemo(()=>design==='disco'?discoColors(visualCount):[],[design,visualCount]);
  useLayoutEffect(()=>{
    const node=discoCanvas.current;
    if(!drawDisco||!node)return;
    const channels=Array.from(node.parentElement!.querySelectorAll<HTMLElement>('.disco-channel-bounds'));
    const surface=discoSurface(node,channels,colors,DISCO_ROWS,DISCO_ROW_GAP,DISCO_IDLE_OPACITY);
    if(!surface){setSurfaceFailed(true);return;}
    const fallback=()=>setSurfaceFailed(true);
    node.addEventListener('webglcontextlost',fallback);
    liveDisco.current=surface;
    return ()=>{node.removeEventListener('webglcontextlost',fallback);liveDisco.current=null;surface.dispose();};
  },[drawDisco,colors]);
  const ribbonCanvas=useRef<HTMLCanvasElement|null>(null);
  const liveRibbon=useRef<ReturnType<typeof ribbonSurface>>(null);
  useLayoutEffect(()=>{
    if(drawRibbon && ribbonCanvas.current){
      const node=ribbonCanvas.current;
      const surface=ribbonSurface(node,renderProfile.ribbonPoints(visualCount),renderProfile.ribbonStrands);
      const fallback=()=>setSurfaceFailed(true);
      if(!surface){fallback();return;}
      liveRibbon.current=surface;
      node.addEventListener('webglcontextlost',fallback);
      return()=>{node.removeEventListener('webglcontextlost',fallback);surface.dispose();liveRibbon.current=null;};
    }
    if(drawNeon&&neonCanvas.current){
      const surface=neonSurface(neonCanvas.current,visualCount);
      if(!surface)setSurfaceFailed(true);
      liveNeon.current=surface;
      return ()=>{surface?.dispose();liveNeon.current=null;};
    }
    return;
  },[drawRibbon,drawColumns,visualCount,drawNeon]);
  const painters=useRef<Array<ReturnType<typeof segmentedSpectrumCanvas>>>([]);
  useLayoutEffect(()=>{
    if(!raster)return;
    painters.current=canvases.current.map((canvas,ch)=>segmentedSpectrumCanvas(canvas!,design==='phosphor',ch,visualCount));
    return()=>{painters.current.forEach(p=>p.dispose());painters.current=[];};
  },[raster,design,visualCount,data]);
  // Compensate for the stretched SVG so the tips stay circular on every screen.
  useLayoutEffect(()=>{
    if(design!=='classic')return;
    const resize=()=>{
      for(let ch=0;ch<2;ch++){
        const svg=caps.current[ch][0]?.ownerSVGElement;
        if(!svg)continue;
        const box=svg.getBoundingClientRect();
        if(!box.height)continue;
        const ratio=(box.width/320)/(box.height/170);
        for(const node of [...caps.current[ch],...halos.current[ch],...bars.current[ch]]){
          if(node)node.setAttribute('ry',String(Number(node.getAttribute('rx'))*ratio));
        }
      }
    };
    const observer=new ResizeObserver(resize);
    for(const channel of caps.current){const svg=channel[0]?.ownerSVGElement;if(svg)observer.observe(svg);}
    resize();return()=>{observer.disconnect();for(const channel of bars.current){for(const bar of channel)bar?.removeAttribute('ry');}};
  },[design,frequencies]);
  useEffect(()=>{
    const budget=new VisualFrameBudget(renderProfile.spectrumFps(raster||ribbon));
    let ogTimer:number|undefined;
    let frame=0, previousAt=0, previousSeconds:number|null=null;
    const levels=data.levels.map(()=>frequencies.map(()=>0));
    const beatResponsive=scenic||design==='original'||design==='neon'||ribbon||design==='disco';
    const previousTargets=data.levels.map(()=>frequencies.map(()=>0));
    const ribbonPulses=[0,0];
    const ribbonTrails:number[][]=[[],[]];
    const pulses=data.levels.map(()=>frequencies.map(()=>0));
    const peakLevels=data.levels.map(()=>frequencies.map(()=>0));
    const ribbonCount=renderProfile.ribbonPoints(visualCount);
    const ribbonCurve=ribbon&&!golden?Array.from({length:ribbonCount},(_,i)=>{
      const pos=i*(visualCount-1)/(ribbonCount-1),band=Math.floor(pos),t=pos-band,u=1-t;
      const weights=[u**3,3*t**3-6*t*t+4,-3*t**3+3*t*t+3*t+1,t**3];
      return weights.map((weight,k)=>({band:Math.max(0,Math.min(visualCount-1,band+k-1)),weight:weight/6}));
    }):[];
    const smoothBands=Array<number>(visualCount).fill(0);
    const ribbonSamples=ribbon?[new Array<number>(ribbonCount),new Array<number>(ribbonCount)]:[];
    const ribbonX=ribbon?Array.from({length:ribbonCount},(_,i)=>(i*320/(ribbonCount-1)).toFixed(2)): [];
    const ribbonTaper=ribbonX.map((_,i)=>Math.sin(Math.PI*i/(ribbonCount-1))**.65);
    const strandGeometry=ribbon?[0,1].map(ch=>Array.from({length:renderProfile.ribbonStrands},(_,n)=>{
      const mix=n/(renderProfile.ribbonStrands-1);
      const fan=ribbonX.map((_,i)=>Math.sin(mix*Math.PI)*Math.sin(i/(ribbonCount-1)*Math.PI*2+ch)*12);
      return {mix,fan};
    })): [];
    const windows=new Map<number,AudioSpectrum>([[data.startFrame??0,data]]);
    const pageSize=750;
    let disposed=false,loading=false,retryAt=0;
    let nextDiagnostic=0;
    let missingColumnPage:number|undefined;
    function requestWindow(first:number){
      if(!loadWindow||loading||windows.has(first)||performance.now()<retryAt)return;
      loading=true;
      void loadWindow(first*data.interval+(data.windowDuration??0)/2).then(packet=>{
        if(disposed || packet.startFrame===undefined)return;
        windows.set(packet.startFrame,packet);
        if(windows.size>3)windows.delete(windows.keys().next().value!);
        targetKey='';
        if(missingColumnPage===packet.startFrame){
          previousSeconds=null;
          missingColumnPage=undefined;
        }
      }).catch(()=>{retryAt=performance.now()+1500;}).finally(()=>{loading=false;});
    }
    let targetKey='';
    let cachedTargets:number[][]=[[],[]];
    const painted=data.levels.map(()=>frequencies.map(()=>-1));
    // Cache the actual 8-bit opacity so idle and fully lit cells do not repaint.
    const discoOpacity=design==='disco'?new Int16Array(2*visualCount*DISCO_ROWS).fill(-1):null;
    let paintedDesign=designRef.current;
    const tick=(at:number)=>{
      if(!budget.take(at)){frame=requestAnimationFrame(tick);return;}
      const c=clock.current;
      const seconds=delayedMeterSeconds(nativeMeterElapsed()??(c.elapsed+(c.playing?(at-c.at)/1000:0)));
      const firstFrame=previousSeconds===null&&previousAt===0;
      const dt=previousAt?Math.min(.05,Math.max(0,(at-previousAt)/1000)):0;
      const reset=!c.playing||seconds>=data.duration||previousSeconds===null||Math.abs(seconds-previousSeconds)>.2;
      previousAt=at;previousSeconds=seconds;
      const valid=c.playing&&seconds>=0&&seconds<data.duration&&data.interval>0;
      if(at>=nextDiagnostic){nextDiagnostic=at+30000;playerDiagnostic('spectrum-clock',{seconds,playing:c.playing,valid,duration:data.duration,renderer:drawColumns?'columns':'svg-or-canvas',design,pages:windows.size});}
      const bin=valid?Math.floor((seconds-(data.windowDuration??.1)/2+1e-9)/data.interval):-1;
      const key=`${bin}:${sensitivityRef.current}`;
      let current=data;
      if(valid && data.startFrame!==undefined && bin>=0){
        const first=Math.floor(bin/pageSize)*pageSize;
        const found=windows.get(first);
        if(!found)requestWindow(first);
        else if((macOS13 || IOS_APP&&drawColumns || bin-first>pageSize-100) && first+pageSize<(data.frameCount??0))requestWindow(first+pageSize);
        current=found??data;
      }
      if(drawColumns){
        for(const [ch,surface] of liveColumns.current.entries()){
          let previousBin=NaN,values:number[]=[];
          surface.update(at,seconds,valid,sensitivityRef.current,reset,(t)=>{
            const sampleBin=Math.floor((t-(data.windowDuration??.1)/2+1e-9)/data.interval);
            if(sampleBin!==previousBin||!values.length){
              const page=Math.floor(sampleBin/pageSize)*pageSize;
              const cached=windows.get(page);
              if((macOS13||IOS_APP) && !cached && sampleBin>=0 && sampleBin<(data.frameCount??0))missingColumnPage=page;
              const packet=cached??current;
              values=resample(spectrumFrame(packet,ch,t,valid,sensitivityRef.current),visualCount);
              previousBin=sampleBin;
            }
            return values;
          });
        }
        if(c.playing)ogTimer=window.setTimeout(()=>tick(performance.now()),100);
        return;
      }
      if(key!==targetKey){
        targetKey=key;
        cachedTargets=[0,1].map(ch=>{
          const source=spectrumFrame(current,ch,seconds,c.playing,sensitivityRef.current);
          return retro?bandSources.map(indices=>Math.max(0,...indices.map(index=>source[index]||0))):resample(source,visualCount);
        });
      }
      const repaint=reset||paintedDesign!==designRef.current;
      paintedDesign=designRef.current;
      for(let ch=0;ch<2;ch++){
        const targets=cachedTargets[ch];
        for(let b=0;b<targets.length;b++){
          const pulse=reset||design==='neon'?0:spectrumOnset(targets[b],previousTargets[ch][b],pulses[ch][b],dt);
          pulses[ch][b]=pulse;previousTargets[ch][b]=targets[b];
          const level=firstFrame&&design==='original'?0:reset?targets[b]:ribbon?spectrumRibbonLevel(targets[b],levels[ch][b],dt):beatResponsive?spectrumBeatLevel(targets[b],levels[ch][b],dt):spectrumRelease(targets[b],levels[ch][b],dt,true);
          const onsetBrightness=.72+.28*pulse;
          if(!drawColumns&&design==='original'){
            bars.current[ch][b]?.setAttribute('opacity',String(onsetBrightness));
          }
          levels[ch][b]=level;
          if(ribbon||scenic||drawColumns||drawNeon||drawDisco)continue;
          if(discoOpacity){
            for(let row=0;row<DISCO_ROWS;row++){
              const brightness=Math.max(0,Math.min(1,level*DISCO_ROWS-row));
              const alpha=Math.round(255*(DISCO_IDLE_OPACITY+(1-DISCO_IDLE_OPACITY)*brightness*brightness*(3-2*brightness)*onsetBrightness));
              const index=(ch*visualCount+b)*DISCO_ROWS+row;
              if(discoOpacity[index]===alpha)continue;
              discoOpacity[index]=alpha;
              cells.current[ch][b]?.[row]?.setAttribute('opacity',String(alpha/255));
            }
            continue;
          }
          // Keep full-precision motion; only skip DOM writes below 0.01 SVG px.
          const height=Math.round(level*17000)/100;
          const peak=reset?level:Math.max(level,peakLevels[ch][b]-dt*.32);
          peakLevels[ch][b]=peak;
          peaks.current[ch][b]?.setAttribute('y',String(169-peak*170));
          peaks.current[ch][b]?.setAttribute('opacity',peak>.001?'1':'0');
          if(!repaint&&painted[ch][b]===height)continue;
          const wasVisible=painted[ch][b]>.17, visible=height>.17;
          painted[ch][b]=height;
          bars.current[ch][b]?.setAttribute('y',String(170-height));
          bars.current[ch][b]?.setAttribute('height',String(height>0?height+(designRef.current==='neon'&&!MAC_DESKTOP?1:0):0));
          const trail=trails.current[ch][b];
          if(trail){trail.setAttribute('y',String(Math.max(0,170-height-38)));trail.setAttribute('opacity',visible?'1':'0');}
          const cap=caps.current[ch][b], halo=halos.current[ch][b];
          if(cap)cap.setAttribute('cy',String(170-height));
          if(halo)halo.setAttribute('cy',String(170-height));
          if(repaint||wasVisible!==visible){
            cap?.setAttribute('opacity',visible?'1':'0');
            halo?.setAttribute('opacity',visible?'1':'0');
          }

        }
      }
      liveDisco.current?.paint(levels,pulses);
      liveNeon.current?.paint(levels);
      painters.current.forEach((p,ch)=>p.paint(levels[ch],peakLevels[ch]));
      if(scenic){
        const layered=design==='layered-waves', total=layered?12:24, points=renderProfile.scenicPoints;
        const smoothedBands=levels.map(smoothSpectrumBands);
        const energies=levels.map(values=>values.reduce((sum,value)=>sum+value,0)/Math.max(1,visualCount));
        // Smooth the stereo envelope before thresholding: raw bin indices create steps.
        const envelope=Array.from({length:visualCount},(_,b)=>{
          let sum=0,weight=0;
          for(let k=-6;k<=6;k++){
            const w=Math.exp(-k*k/12),j=Math.max(0,Math.min(visualCount-1,b+k));
            sum+=w*Math.max(levels[0][j],levels[1][j]);weight+=w;
          }
          return sum/weight;
        });
        // Extend short crests laterally with a soft shoulder, retaining their level.
        const reach=Math.max(2,Math.round(visualCount*.1));
        const broadEnvelope=envelope.map((value,b)=>{
          let crest=value;
          for(let k=-reach;k<=reach;k++){
            const nearby=envelope[Math.max(0,Math.min(visualCount-1,b+k))];
            crest=Math.max(crest,nearby-.16*(Math.abs(k)/reach)**2);
          }
          return crest;
        });
        for(let row=0;row<total;row++){
          const ch=row%2, phase=seconds*.24+row*.43;
          const energy=energies[ch];
          const upper:number[]=[], lower:number[]=[];
          for(let i=0;i<=points;i++){
            const x=i/points, position=x*(visualCount-1), index=Math.floor(position), mix=position-index;
            const average=(b:number)=>smoothedBands[ch][Math.min(visualCount-1,b)];
            const band=average(index)*(1-mix)+average(index+1)*mix;
            const motion=Math.sin(x*Math.PI*3.1+phase)*(layered?7:3)+Math.sin(x*Math.PI*6.3-phase*.6)*(layered?3:1.6);
            const swell=Math.sin(x*Math.PI*2+row*.8+seconds*.15)*(5+energy*17)+band*(layered?10:4);
            const center=(layered?25+row*11:16+row*5.8)+motion+swell;
            const width=.3+(1+Math.sin(x*Math.PI*4+phase))*(.25+energy*.7);
            if(layered){
              const threshold=(11-row)/12;
              const strength=broadEnvelope[index]*(1-mix)+broadEnvelope[Math.min(visualCount-1,index+1)]*mix;
              const reveal=Math.max(0,Math.min(1,(strength-threshold)*6));
              const eased=reveal*reveal*(3-2*reveal);
              upper.push(170-(170-center+width)*eased);
            }else upper.push(center-width);
            lower.push(center+width);
          }
          const path=(ys:number[])=>{
            const smooth=ys.map((_,i)=>[1,4,6,4,1].reduce((sum,w,k)=>sum+w*ys[Math.max(0,Math.min(points,i+k-2))],0)/16);
            let result=`M0,${smooth[0].toFixed(2)}`;
            const step=320/points;
            for(let i=0;i<points;i++){
              const a=smooth[Math.max(0,i-1)],b=smooth[i],c=smooth[i+1],d=smooth[Math.min(points,i+2)];
              result+=` C${((i+1/3)*step).toFixed(2)},${(b+(c-a)/6).toFixed(2)} ${((i+2/3)*step).toFixed(2)},${(c-(d-b)/6).toFixed(2)} ${((i+1)*step).toFixed(2)},${c.toFixed(2)}`;
            }
            return result;
          };
          const bottom=layered?' L320,170 L0,170 Z':lower.map((_,j)=>{const i=points-j;return `L${(i*320/points).toFixed(2)},${lower[i].toFixed(2)}`;}).join(' ')+' Z';
          scenicPaths.current[row]?.setAttribute('d',path(upper)+bottom);
        }
      }

      if((designRef.current==='stereo-wave'||designRef.current==='golden-silk')){
        // Remove small frequency ripples, then interpolate with continuous tangents.
        // Smooth both channels before computing overlap so the colors still meet exactly.
        const count=ribbonCount;
        const samples=!golden?ribbonSamples:[0,1].map(ch=>{
          const smooth=levels[ch].map((_,b)=>[1,4,6,4,1].reduce((sum,weight,k)=>sum+weight*levels[ch][Math.max(0,Math.min(visualCount-1,b+k-2))],0)/16);
          return Array.from({length:count},(_,i)=>{
            const position=i*(visualCount-1)/(count-1),b=Math.floor(position),t=position-b;
            const value=(offset:number)=>smooth[Math.max(0,Math.min(visualCount-1,b+offset))];
            const p0=value(-1),p1=value(0),p2=value(1),p3=value(2);
            const height=.5*((2*p1)+(-p0+p2)*t+(2*p0-5*p1+4*p2-p3)*t*t+(-p0+3*p1-3*p2+p3)*t*t*t);
            return Math.max(0,Math.min(1,height))*170;
          });
        });
        if(!golden)for(let ch=0;ch<2;ch++){
          const bands=levels[ch],last=bands.length-1;
          for(let b=0;b<=last;b++)smoothBands[b]=(bands[Math.max(0,b-2)]+4*bands[Math.max(0,b-1)]+6*bands[b]+4*bands[Math.min(last,b+1)]+bands[Math.min(last,b+2)])/16;
          for(let i=0;i<count;i++){
            let h=0;
            for(const tap of ribbonCurve[i])h+=smoothBands[tap.band]*tap.weight;
            samples[ch][i]=h*170;
          }
        }
        const line=(values:number[])=>values.map((y,i)=>`${i?'L':'M'}${ribbonX[i]},${y.toFixed(2)}`).join(' ');
        for(let ch=0;ch<2;ch++){
          const pulseTarget=Math.max(0,...pulses[ch]);
          ribbonPulses[ch]=reset?0:ribbonPulses[ch]+(pulseTarget-ribbonPulses[ch])*(1-Math.exp(-dt/.3));
          const pulse=ribbonPulses[ch];
          wavePaths.current[ch]?.setAttribute('opacity',String(.5+.18*pulse));
          wavePaths.current[ch+2]?.setAttribute('opacity',String(.35+.2*pulse));
          wavePaths.current[ch+4]?.setAttribute('stroke-width',String(golden?.65+.2*pulse:2.35+.5*pulse));
          const upper:number[]=[],lower:number[]=[];
          for(let i=0;i<count;i++){
            const x=i/(count-1),energy=samples[ch][i]/170;
            const taper=ribbonTaper[i];
            const phase=x*Math.PI*3.2+seconds*.35+ch*1.7;
            const center=105-samples[ch][i]*.68+Math.sin(phase)*18*energy;
            const twist=Math.sin(phase+.9)*(5+energy*28)*taper;
            // Extra vertical travel follows measured energy, with a soft boundary
            // to keep strong passages inside the frame without flat clipping.
            const fit=(y:number)=>85+77*Math.tanh((y-85)/77);
            if(golden){
              // Broad crossing folds, with fine fan-like threads between the edges.
              const drift=seconds*.18+ch*1.8;
              const sweep=85+Math.sin(x*Math.PI*1.8+drift)*35;
              const fold=Math.sin(x*Math.PI*2.5+drift+.7)*(18+energy*38)*taper;
              upper.push(fit(sweep-fold-energy*14));
              lower.push(fit(sweep+fold));
            }else{
              upper.push(fit(102+(center-twist-75)*1.4));
              lower.push(fit(102+(center+twist*.55-75)*1.4));
            }
          }
          ribbonTrails[ch]=upper.map((y,i)=>reset||ribbonTrails[ch][i]===undefined?y:ribbonTrails[ch][i]+(y-ribbonTrails[ch][i])*(1-Math.exp(-dt/.12)));
          if(liveRibbon.current){
            liveRibbon.current.paint(ch,upper,lower,ribbonTrails[ch],pulse);
            continue;
          }
          const reverse=lower.map((_,j)=>{const i=count-1-j;return `L${ribbonX[i]},${lower[i].toFixed(2)}`;}).join(' ');
          wavePaths.current[ch]?.setAttribute('d',line(upper)+' '+reverse+' Z');
          const strands=strandGeometry[ch].map(({mix,fan})=>
            line(upper.map((y,i)=>y*(1-mix)+lower[i]*mix+fan[i])));
          if(golden)wavePaths.current[ch+2]?.setAttribute('d',strands.join(' '));
          else strands.slice(1).forEach((path,n)=>ribbonStrands.current[ch][n]?.setAttribute('d',path));
          const contour=wavePaths.current[ch+4];
          if(contour){
            let path=line(upper);
            if(!golden){
              // Match the cubic tangents used by the WebGL main contour.
              const dx=320/(count-1);
              path=`M0,${upper[0]}`;
              for(let i=0;i<count-1;i++){
                const y=upper[i],next=upper[i+1];
                const slope=i===0?next-y:(next-upper[i-1])/2;
                const nextSlope=i===count-2?next-y:(upper[i+2]-y)/2;
                path+=`C${(i+1/3)*dx},${y+slope/3} ${(i+2/3)*dx},${next-nextSlope/3} ${ribbonX[i+1]},${next}`;
              }
            }
            contour.setAttribute('d',path);
          }

          wavePaths.current[ch+6]?.setAttribute('d',line(ribbonTrails[ch]));
        }
      }
      if(designRef.current==='stereo-overlay'){
        for(let b=0;b<visualCount;b++){
          const left=levels[0][b]*170,right=levels[1][b]*170;
          const shared=Math.min(left,right),top=Math.max(left,right),difference=top-shared;
          const color=left>right?'color-mix(in srgb, var(--meta-cyan) 55%, #00cfff)':'color-mix(in srgb, var(--meta-sage) 55%, #63d45c)';
          overlaps.current[b]?.setAttribute('y',String(170-shared));
          overlaps.current[b]?.setAttribute('height',String(shared));
          for(const node of [differences.current[b],differenceGlows.current[b]]){
            node?.setAttribute('y',String(170-top));
            node?.setAttribute('height',String(difference));
            node?.setAttribute('fill',color);
          }
        }
      }
      if(c.playing)frame=requestAnimationFrame(tick);
    };
    const resume=()=>{window.clearTimeout(ogTimer);if(document.hidden)liveColumns.current.forEach(surface=>surface.stop());budget.reset();previousSeconds=null;previousAt=0;cancelAnimationFrame(frame);if(!document.hidden){frame=requestAnimationFrame(tick);}};
    resume();document.addEventListener('visibilitychange',resume);
    return()=>{disposed=true;window.clearTimeout(ogTimer);cancelAnimationFrame(frame);document.removeEventListener('visibilitychange',resume);};
  },[data,loadWindow,macOS13,drawDisco,drawColumns,drawNeon,drawRibbon,playing,frequencies,visualCount,design,retro,bandSources,ribbon,golden,scenic]);
  const cycleInteraction=onTogglePlayback?{
    role:'button' as const,tabIndex:0,
    onClick:(event:React.MouseEvent)=>{if((event.target as Element).closest('button,input,select,[role=slider],.native-player-scrubber'))return;onTogglePlayback();},
    onKeyDown:(event:React.KeyboardEvent)=>{if(event.target===event.currentTarget&&(event.key==='Enter'||event.key===' ')){event.preventDefault();onTogglePlayback();}},
  }:{};
  if(scenic){
    const layered=design==='layered-waves';
    const palette=layered?['#ed7935','#ed9650','#efb674','#e2c49b','#cbd0bd','#a9c6c5','#88b2bd','#6897ac','#4c7d98','#356482','#244c6d','#163454']:['#19466c','#168ea5','#28beb6','#a3d9c7','#f2d29d','#f4a15a','#ef7544','#e74c36'];
    return <section {...cycleInteraction} className={`audio-vu audio-spectrum meter-spectrum-${design}`} aria-label={data.demo?'Spectrum minh họa preview':'Spectrum tần số từ file âm thanh'}>
      <div className="audio-vu-channel audio-spectrum-channel audio-spectrum-interleaved">
        <svg viewBox="0 0 320 170" preserveAspectRatio="none" role="img" aria-label={layered?'Spectrum các lớp sóng xanh cam':'Spectrum các đường màu uốn lượn'}>
          <defs>{layered&&palette.map((color,i)=><linearGradient key={i} id={`${gradientId}-land-${i}`} x1="0" y1="0" x2="0" y2="1"><stop stopColor={`color-mix(in srgb, ${color} 82%, #fff5e8)`}/><stop offset=".45" stopColor={color}/><stop offset="1" stopColor={`color-mix(in srgb, ${color} 68%, #102b43)`}/></linearGradient>)}</defs>
          {Array.from({length:layered?12:24},(_,i)=><path key={i} ref={node=>{scenicPaths.current[i]=node;}} fill={layered?`url(#${gradientId}-land-${i})`:palette[i%palette.length]} opacity={layered?1:.92}/>)}
        </svg>
      </div>
    </section>;
  }
  if(neonColumns)return <section {...cycleInteraction} className="audio-vu audio-spectrum meter-spectrum-neon" aria-label="Spectrum Neon stereo">
    <div className="audio-vu-channel audio-spectrum-channel audio-spectrum-interleaved">
      <div className="spectrum-surface-frame neon-column-pair">
        {[0,1].map(ch=><div key={ch} ref={node=>{columnHosts.current[ch]=node;}} className="og-column-surface" role="img" aria-label={ch?'Kênh phải':'Kênh trái'}/>)}
      </div>
    </div>
  </section>;
  if(drawColumns)return <section {...cycleInteraction} className="audio-vu audio-spectrum meter-spectrum-original" aria-label="Spectrum tần số từ file âm thanh">
    {[0,1].map(ch=><div className="audio-vu-channel audio-spectrum-channel" key={ch}>
      <div ref={node=>{columnHosts.current[ch]=node;}} className="og-column-surface" role="img" aria-label={`Spectrum ${ch?'phải':'trái'}, 30 Hz đến ${Math.round(data.frequencies[data.frequencies.length-1]||20000)} Hz`}/>
    </div>)}
  </section>;
  if(raster)return <section {...cycleInteraction} className={`audio-vu audio-spectrum meter-spectrum-${design}`} aria-label={data.demo?'Spectrum minh họa preview':'Spectrum tần số từ file âm thanh'}>
    {[0,1].map(ch=><div className="audio-vu-channel audio-spectrum-channel" key={ch}>
      <canvas className="spectrum-led-canvas" ref={node=>{canvases.current[ch]=node;}} role="img" aria-label={`Spectrum ${ch?'phải':'trái'}, 30 Hz đến 20000 Hz`}/>
    </div>)}
  </section>;
  if(ribbon){
    const colors=golden?['#ffd65a','#a9bd90']:['#deb85b','#6eb07f'];
    return <section {...cycleInteraction} className={`audio-vu audio-spectrum meter-spectrum-stereo-wave${golden?' meter-spectrum-golden-silk':''}`} aria-label={data.demo?'Spectrum minh họa preview':'Spectrum tần số từ file âm thanh'}>
      <div className="audio-vu-channel audio-spectrum-channel audio-spectrum-interleaved">
        <div className={drawRibbon?"spectrum-surface-frame ribbon-surface-frame":undefined} style={drawRibbon?undefined:{display:"contents"}}>
        {!drawRibbon&&<svg viewBox="0 0 320 170" preserveAspectRatio="none" role="img" aria-label={golden?"Spectrum hai dải lụa vàng và sage đan sợi":"Spectrum hai dải lụa phosphor cổ, L hổ phách và R olive"}>
          <defs>
            <linearGradient id={`${gradientId}-ribbon-fade`}><stop stopColor="white" stopOpacity="0"/><stop offset=".12" stopColor="white"/><stop offset=".88" stopColor="white"/><stop offset="1" stopColor="white" stopOpacity="0"/></linearGradient>
            <mask id={`${gradientId}-ribbon-mask`}><rect width="320" height="170" fill={`url(#${gradientId}-ribbon-fade)`}/></mask>
            {colors.map((color,ch)=><linearGradient key={ch} id={`${gradientId}-ribbon-${ch}`} x1="0" y1="0" x2="0" y2="1"><stop stopColor={color} stopOpacity=".18"/><stop offset=".5" stopColor={color} stopOpacity=".4"/><stop offset="1" stopColor={color} stopOpacity=".15"/></linearGradient>)}
          </defs>
          {golden&&<g className="retro-ribbon-grid" fill="none" stroke="#ada17c" strokeOpacity=".06" strokeWidth=".35">
            {Array.from({length:15},(_,i)=><path key={`v${i}`} d={`M${(i+1)*20} 0V170`}/>)}
            {Array.from({length:8},(_,i)=><path key={`h${i}`} d={`M0 ${(i+1)*20}H320`}/>)}
          </g>}
          <g mask={`url(#${gradientId}-ribbon-mask)`}>
            {colors.map((color,ch)=><g key={ch}>
              <path ref={node=>{wavePaths.current[ch+6]=node;}} fill="none" stroke={color} strokeWidth="2.5" vectorEffect="non-scaling-stroke" opacity=".12"/>
              <path ref={node=>{wavePaths.current[ch]=node;}} fill={`url(#${gradientId}-ribbon-${ch})`}/>
              {golden?<path ref={node=>{wavePaths.current[ch+2]=node;}} fill="none" stroke={color} strokeWidth=".3" vectorEffect="non-scaling-stroke" opacity=".55"/>:
                Array.from({length:renderProfile.ribbonStrands-1},(_,n)=><path key={n} ref={node=>{ribbonStrands.current[ch][n]=node;}} fill="none" stroke={color} strokeWidth=".65" vectorEffect="non-scaling-stroke" opacity={.55*(1-n/(renderProfile.ribbonStrands-1))**2}/>)}
              <path ref={node=>{wavePaths.current[ch+4]=node;}} fill="none" stroke={color} strokeWidth="2.5" vectorEffect="non-scaling-stroke" opacity="1"/>
            </g>)}
          </g>
        </svg>}
        {drawRibbon&&<canvas ref={ribbonCanvas} aria-hidden="true"/>}</div>
      </div>
    </section>;
  }
  if(design==='stereo-overlay'){
    const step=320/Math.max(1,frequencies.length),width=.58*step;
    return <section {...cycleInteraction} className="audio-vu audio-spectrum meter-spectrum-stereo-overlay" aria-label={data.demo?'Spectrum minh họa preview':'Spectrum tần số từ file âm thanh'}>
      <div className="audio-vu-channel audio-spectrum-channel audio-spectrum-interleaved">
        <svg viewBox="0 0 320 170" preserveAspectRatio="none" role="img" aria-label="Spectrum chồng hai kênh, L cyan, R sage, phần chung màu xám">
          <defs><filter id={`${gradientId}-difference-glow`} x="-100%" y="-20%" width="300%" height="140%"><feGaussianBlur stdDeviation="1.2"/></filter></defs>
          <g opacity=".45" filter={`url(#${gradientId}-difference-glow)`}>
            {frequencies.map((_,b)=><rect key={b} ref={node=>{differenceGlows.current[b]=node;}} x={(b+.21)*step} y="170" width={width} height="0"/>)}
          </g>
          {frequencies.map((_,b)=><g key={b}>
            <rect ref={node=>{overlaps.current[b]=node;}} x={(b+.21)*step} y="170" width={width} height="0" fill="var(--meta-gray)" opacity=".8"/>
            <rect ref={node=>{differences.current[b]=node;}} x={(b+.21)*step} y="170" width={width} height="0"/>
          </g>)}
        </svg>
      </div>
    </section>;
  }
  if(design==='neon'){
    const step=640/Math.max(1,frequencies.length*2);
    return <section {...cycleInteraction} className="audio-vu audio-spectrum meter-spectrum-neon" aria-label={data.demo?'Spectrum minh họa preview':'Spectrum tần số từ file âm thanh'}>
      <div className="audio-vu-channel audio-spectrum-channel audio-spectrum-interleaved">
        {drawNeon?<div className="spectrum-surface-frame"><canvas ref={neonCanvas} role="img" aria-label="Spectrum Neon, các cặp dải tần trái và phải"/></div>:<svg viewBox="0 0 640 170" preserveAspectRatio="none" role="img" aria-label="Spectrum stereo, mỗi cặp L/R dùng chung chuyển sắc từ trắng xám sang vàng primary, 30 Hz đến 20000 Hz">
          <defs>
            <clipPath id={`${gradientId}-stereo-clip`}><rect width="640" height="170"/></clipPath>
            {frequencies.map((_,b)=><linearGradient key={b} id={`${gradientId}-stereo-pair-${b}`} gradientUnits="userSpaceOnUse" x1={(b*2+.28)*step} x2={(b*2+1.72)*step} y1="0" y2="0">
              <stop stopColor="#d6d6dc"/><stop offset="1" stopColor="color-mix(in srgb, var(--accent) 88%, #000)"/>
            </linearGradient>)}
          </defs>
          <g clipPath={`url(#${gradientId}-stereo-clip)`}>
            {frequencies.map((_,b)=><g key={b}>
              {[0,1].map(ch=><rect key={ch} ref={node=>{bars.current[ch][b]=node;}} x={(b*2+.28+ch*.72)*step} y="170" width={.72*step} height="0" fill={`url(#${gradientId}-stereo-pair-${b})`}/>)}
              <rect x={(b*2+.28)*step} y="169" width={1.44*step} height="1" fill="#d6c99f" opacity=".35"/>
            </g>)}
          </g>
        </svg>}
      </div>
    </section>;
  }
  if(design==='disco'){
    const step=296/visualCount,width=step*.68;
    return <section {...cycleInteraction} className="audio-vu audio-spectrum meter-spectrum-disco" aria-label={data.demo?'Spectrum minh họa preview':'Spectrum tần số từ file âm thanh'}>
      {[0,1].map(ch=><div className="audio-vu-channel audio-spectrum-channel" key={ch}>
        {drawDisco?<div className="disco-channel-bounds" role="img" aria-label={`Spectrum ${ch?'phải':'trái'}, 30 Hz đến 20000 Hz`}/>:        <svg viewBox={`${ch?12:0} 0 308 170`} preserveAspectRatio="none" role="img" aria-label={`Spectrum ${ch?'phải':'trái'}, 30 Hz đến 20000 Hz`}>
          <defs>{colors.map((color,n)=><linearGradient key={n} id={`${gradientId}-tube-${ch}-${n}`}><stop stopColor={color} stopOpacity=".8"/><stop offset=".3" stopColor={color}/><stop offset=".7" stopColor={color}/><stop offset="1" stopColor={color} stopOpacity=".8"/></linearGradient>)}</defs>
          {frequencies.map((_,b)=>Array.from({length:DISCO_ROWS},(_,row)=><rect key={`${b}-${row}`} ref={node=>{(cells.current[ch][b]??=[])[row]=node;}} x={12+b*step+(step-width)/2} y={170-(row+1)*DISCO_ROW_STEP+DISCO_ROW_GAP/2} width={width} height={DISCO_ROW_STEP-DISCO_ROW_GAP} rx="1" fill={`url(#${gradientId}-tube-${ch}-${b})`} opacity={DISCO_IDLE_OPACITY}/>))}
        </svg>}
      </div>)}
      {drawDisco&&<canvas ref={discoCanvas} className="disco-surface" aria-hidden="true"/>}
    </section>;
  }

  return <section {...cycleInteraction} className={`audio-vu audio-spectrum meter-spectrum-${design}`} aria-label={data.demo?'Spectrum minh họa preview':'Spectrum tần số từ file âm thanh'}>
    {[0,1].map(ch=><div className="audio-vu-channel audio-spectrum-channel" key={ch}>
      <svg viewBox="0 0 320 170" preserveAspectRatio="none" role="img" aria-label={`Spectrum ${ch?'phải':'trái'}, 30 Hz đến ${Math.round(data.frequencies[data.frequencies.length-1]||20000)} Hz`}>
        <defs>
        <clipPath id={`${gradientId}-column-clip-${ch}`}><rect x="0" y="0" width="320" height="170"/></clipPath>
        <radialGradient id={`${gradientId}-tip-${ch}`}><stop stopColor="#fff" stopOpacity=".7"/><stop offset=".4" stopColor="#fff" stopOpacity=".25"/><stop offset="1" stopColor="#fff" stopOpacity="0"/></radialGradient>
        <linearGradient id={`${gradientId}-neon-${ch}`} gradientUnits="userSpaceOnUse" x1="0" x2="320" y1="0" y2="0"><stop offset="0" stopColor="var(--meta-gray)"/><stop offset={design==='classic'?'.25':'.333'} stopColor="var(--meta-cyan)"/><stop offset={design==='classic'?'.5':'.667'} stopColor="var(--meta-sage)"/><stop offset={design==='classic'?'.75':'1'} stopColor="var(--meta-gold)"/>{design==='classic'&&<stop offset="1" stopColor="var(--meta-outside-library)"/>}</linearGradient>
        <linearGradient id={`${gradientId}-${ch}`} gradientUnits="userSpaceOnUse" x1="0" y1="170" x2="0" y2="0">
          <stop offset="0%" stopColor="var(--meta-white)"/>
          <stop offset="15%" stopColor="var(--meta-cyan)"/>
          <stop offset="30%" stopColor="var(--meta-sage)"/>
          <stop offset="50%" stopColor="var(--meta-gold)"/>
          <stop offset="70%" stopColor="var(--meta-outside-library)"/><stop offset="100%" stopColor="var(--meta-outside-library)"/>
        </linearGradient></defs>
        <g id={`${gradientId}-bars-${ch}`} opacity="1">
        {frequencies.map((_,b)=><rect key={b} ref={node=>{bars.current[ch][b]=node;}} x={(b+(design==='classic'?.21:.08))*320/Math.max(1,frequencies.length)} y="170" width={(design==='classic'?.58:.84)*320/Math.max(1,frequencies.length)} height="0" rx={design==='original'?0:design==='classic'?.29*320/Math.max(1,frequencies.length):1} fill={`url(#${gradientId}${design==='original'?'':'-neon'}-${ch})`}/>) }
        </g>
        {design==='classic'&&<>
          <g fill={`url(#${gradientId}-tip-${ch})`}>
            {frequencies.map((_,b)=><ellipse key={b} ref={node=>{halos.current[ch][b]=node;}} cx={(b+.5)*320/frequencies.length} cy="170" rx={.29*320/frequencies.length+2} ry="3" opacity="0"/>)}
          </g>
          <g fill="#fff">
            {frequencies.map((_,b)=><ellipse key={b} ref={node=>{caps.current[ch][b]=node;}} cx={(b+.5)*320/frequencies.length} cy="170" rx={.29*320/frequencies.length} ry="1" opacity="0"/>)}
          </g>
        </>}
      </svg>
    </div>)}
  </section>;
}
