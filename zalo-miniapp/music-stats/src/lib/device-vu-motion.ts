import {colorVUNeedle} from './color-vu-scale';
import {classicDeviceAngle,vuResponse} from './vu-response';

export function updateVUReadout(node:SVGTextElement,db:number,classicDevice:boolean){
  const text=db<=-60?'−∞':db.toFixed(1);
  if(node.textContent!==text)node.textContent=text;
  if(classicDevice)node.classList.toggle('is-over-zero',Number(text)>0);
}

// Advance the measured RMS envelope at the same cadence as the needle targets.
export function deviceVUFrames(samples:number[],interval:number,start:number,level:number,offset:number,blue:boolean,fps:number){
  const frames:Keyframe[]=[];
  const levels:number[]=[];
  for(let step=0;step<=fps;step++){
    if(step){
      const position=(start+(step-1)/fps)/interval-.5;
      const i=Math.floor(position),a=samples[i]??0,b=samples[i+1]??a;
      level=vuResponse(a+(b-a)*(position-i),level,1/fps,offset);
    }
    const db=20*Math.log10(Math.max(.00001,level))+offset;
    const angle=blue?colorVUNeedle(db,true).angle:classicDeviceAngle(db);
    frames.push({transform:`translateZ(0) rotate(${angle}deg)`});
    levels.push(level);
  }
  return {frames,levels};
}

export function playDeviceVUNeedles(nodes:HTMLDivElement[],readouts:(SVGTextElement|null)[],rms:number[][],interval:number,
  levels:number[],elapsed:()=>number,offsetDb:()=>number,blue:boolean,fps:number){
  let animations:Animation[]=[];
  let batches:ReturnType<typeof deviceVUFrames>[]=[];
  let start=0,startSeconds=0,offset=0,timer:number|undefined;
  function stop(){
    window.clearTimeout(timer);
    animations.forEach(a=>a.cancel());
    batches=[];
  }
  function update(){
    const now=performance.now(),seconds=elapsed(),nextOffset=offsetDb();
    const age=(now-start)/1000;
    if(batches.length){
      const index=Math.min(fps,Math.max(0,Math.round(age*fps)));
      batches.forEach((batch,ch)=>{levels[ch]=batch.levels[index];});
    }
    if(!batches.length||age>=.75||Math.abs(seconds-startSeconds-age)>.06||offset!==nextOffset){
      offset=nextOffset;start=now;startSeconds=seconds;
      batches=nodes.map((_,ch)=>deviceVUFrames(rms[ch]||[],interval,seconds,levels[ch],offset,blue,fps));
      nodes.forEach((node,ch)=>{
        const animation=animations[ch];
        if(animation){
          (animation.effect as KeyframeEffect).setKeyframes(batches[ch].frames);
          animation.currentTime=0;
          animation.play();
        }else animations[ch]=node.animate(batches[ch].frames,{duration:1000,fill:'forwards',easing:'linear'});
      });
    }
    readouts.forEach((node,ch)=>{
      const db=20*Math.log10(Math.max(.00001,levels[ch]))+offset;
      if(node)updateVUReadout(node,db,!blue);
    });
    timer=window.setTimeout(update,100);
  }
  function resume(){stop();if(!document.hidden)update();}
  resume();document.addEventListener('visibilitychange',resume);
  return ()=>{document.removeEventListener('visibilitychange',resume);stop();animations=[];};
}
