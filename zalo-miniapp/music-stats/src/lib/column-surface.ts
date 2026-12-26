import {spectrumBeatLevel,spectrumRelease,spectrumOnset} from './audio-spectrum';

const FPS=30, STEPS=60;
const durationMs=1000*STEPS/FPS;
export type BandState={level:number;pulse:number;target:number};

// The iPhone / macOS 13 SVG OG contract: identical beat envelope and onset at 30 Hz.
// Compositor interpolation changes rendering, not these sampled values.
export function ogBeatFrames(targets:readonly number[],initial:BandState):BandState[]{
  let state=initial;
  return targets.map((target,step)=>{
    if(step)state={level:spectrumBeatLevel(target,state.level,1/FPS),pulse:spectrumOnset(target,state.target,state.pulse,1/FPS),target};
    return state;
  });
}

// Queue two seconds of measured motion on the compositor. Refresh early and
// continue from the envelope already displayed, including after a delayed tick.
export function columnSurface(host:HTMLElement,count:number,neonChannel?:number,ogBeat=false){
  host.classList.toggle("og-live-beat",ogBeat);
  const bars=Array.from({length:count},(_,b)=>{
    const bar=document.createElement('span'),cover=document.createElement('i');
    const left=neonChannel===undefined ? .08:.14+.36*neonChannel;
    bar.style.left=`${(b+left)*100/count}%`;
    bar.style.width=`${(neonChannel===undefined?84:36)/count}%`;
    bar.append(cover);
    return {bar,cover};
  });
  host.replaceChildren(...bars.map(b=>b.bar));
  let startAt=-Infinity,startSeconds=0,offset=NaN;
  let last:BandState[][]=[],animations:Animation[]=[];
  // WebKit retains substantial backing storage when OG repeatedly creates
  // replacement animations. Keep at most three effects per band and retime them.
  const ogEffects=new Map<HTMLElement,Map<string,Animation>>();
  function animate(node:HTMLElement,key:string,frames:Keyframe[]|PropertyIndexedKeyframes,timing:KeyframeAnimationOptions){
    if(!ogBeat&&neonChannel!==undefined)return node.animate(frames,timing);
    let effects=ogEffects.get(node);
    if(!effects){effects=new Map();ogEffects.set(node,effects);}
    let animation=effects.get(key);
    if(animation){
      (animation.effect as KeyframeEffect).setKeyframes(frames);
      animation.currentTime=0;
      animation.play();
    }else{animation=node.animate(frames,timing);effects.set(key,animation);}
    return animation;
  }
  return {
    update(at:number,seconds:number,playing:boolean,sensitivity:number,reset:boolean,frameAt:(seconds:number)=>number[]){
      const age=(at-startAt)/1000;
      if(!reset&&age<(durationMs-250)/1000&&Math.abs(seconds-startSeconds-age)<.06&&offset===sensitivity)return;
      const previous=animations;animations=[];
      const targets=Array.from({length:playing?STEPS+1:1},(_,step)=>frameAt(seconds+step/FPS));
      const priorStep=Math.min(STEPS,Math.max(0,Math.round(age*FPS)));
      last=bars.map(({bar,cover},b)=>{
        let state=(!reset&&last[b]?.[priorStep])||{level:last.length?targets[0][b]:0,pulse:0,target:targets[0][b]};
        const states=ogBeat ? ogBeatFrames(targets.map(target=>target[b]),state) : targets.map((target,step)=>{
          if(step)state={level:neonChannel===undefined?spectrumRelease(target[b],state.level,1/FPS):spectrumBeatLevel(target[b],state.level,1/FPS),pulse:neonChannel===undefined?spectrumOnset(target[b],state.target,state.pulse,1/FPS):0,target:target[b]};
          return state;
        });
        if(playing){
          const timing:KeyframeAnimationOptions={duration:durationMs,fill:'forwards',easing:'linear'};
          if(ogBeat){
            // Translate a clipping window and counter-translate its gradient.
            // This preserves the fixed-height gradient on transparent backgrounds.
            const shifts=states.map(s=>100*(1-Math.round(s.level*17000)/17000));
            animations.push(animate(bar,"position",{transform:shifts.map(y=>`translate3d(0,${y}%,0)`)},timing));
            animations.push(animate(cover,"position",{transform:shifts.map(y=>`translate3d(0,${-y}%,0)`)},timing));
          }else animations.push(animate(cover,"position",{transform:states.map(s=>`translate3d(0,${(-100*s.level).toFixed(3)}%,0)`)},timing));
          if(neonChannel===undefined){
            const alpha=states.map(s=>ogBeat ? .72+.28*s.pulse : Math.round(255*(.72+.28*s.pulse))/255);
            // Keep both ends of a brightness plateau; constant bands need no animation.
            const changes=alpha.flatMap((v,i)=>i===0||i===STEPS||v!==alpha[i-1]||v!==alpha[i+1]?[{offset:i/STEPS,opacity:v}]:[]);
            if(changes.length>2||alpha[0]!==alpha[STEPS])animations.push(animate(bar,"brightness",changes,timing));
            else bar.style.opacity=String(alpha[0]);
          }
        }else{
          if(ogBeat){bar.style.transform='translate3d(0,100%,0)';cover.style.transform='translate3d(0,-100%,0)';}
          else cover.style.transform='translate3d(0,0%,0)';if(neonChannel===undefined)bar.style.opacity='.72';
        }
        return states;
      });
      const retained=new Set(animations);
      previous.forEach(a=>{if(!retained.has(a))a.cancel();});
      startSeconds=seconds;startAt=at;offset=sensitivity;
    },
    stop(){animations.forEach(a=>a.cancel());animations=[];startAt=-Infinity;},
    dispose(){animations.forEach(a=>a.cancel());ogEffects.clear();host.replaceChildren();host.classList.remove("og-live-beat");}
  };
}
