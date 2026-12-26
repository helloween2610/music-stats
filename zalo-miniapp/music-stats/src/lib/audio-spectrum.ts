import type {AudioSpectrum} from './ios-bridge';

// Stored values retain the original -90..0 dB scale. Only the visual floor changes.
export function spectrumDisplayLevel(encoded:number,sensitivityDb=0):number {
  if(encoded<=0)return 0;
  const db = Math.max(0, Math.min(255, encoded)) / 255 * 90 - 90 + sensitivityDb;
  return Math.pow(Math.max(0, Math.min(1, (db + 60) / 60)), 1.15);
}

export function spectrumFrame(data:AudioSpectrum,channel:number,seconds:number,playing:boolean,sensitivityDb=0):number[] {
  if(!playing||seconds<0||seconds>=data.duration||data.interval<=0)return data.frequencies.map(()=>0);
  // The native FFT is centered at index * interval. A frame is available only
  // once its entire window has played. Never interpolate toward a future frame.
  // Legacy packets have no window metadata; .1s conservatively covers the old FFT.
  const completedCenter = seconds - (data.windowDuration ?? .1) / 2;
  const index = Math.floor((completedCenter + 1e-9) / data.interval);
  const frame = index >= 0 ? data.levels[channel]?.[index-(data.startFrame??0)] : undefined;
  return data.frequencies.map((_,band)=>spectrumDisplayLevel(frame?.[band]||0,sensitivityDb));
}

// Tall columns retain 60/120 ms. Quiet columns ease down to 180/360 ms.
// Use the higher endpoint so a strong incoming transient responds immediately,
// while a falling column slows only after its displayed height drops below 70%.
export function spectrumRelease(target:number, previous:number, deltaSeconds:number,responsive=false):number {
  if(responsive){
    const tau=target>previous?.018:.085;
    return previous+(target-previous)*(1-Math.exp(-Math.max(0,deltaSeconds)/tau));
  }
  // Small fixed integration steps keep the height-dependent envelope consistent
  // across display refresh rates, including frames that cross the threshold.
  let remaining=Math.max(0,deltaSeconds), value=previous;
  // On attack the higher endpoint is always the target, so its time constant
  // is constant: one exponential is exactly equivalent to all substeps.
  if(target>=previous) {
    const slow=1-Math.max(0,Math.min(1,target/.7));
    const tau=.06*(1+2*slow*slow*(3-2*slow));
    return previous+(target-previous)*(1-Math.exp(-remaining/tau));
  }
  while(remaining>0) {
    const step=Math.min(remaining,1/240);
    const height=Math.max(0,Math.min(1,Math.max(target,value)/.7));
    const slow=1-height;
    const multiplier=1+2*slow*slow*(3-2*slow);
    const timeConstant=(target>value?.06:.12)*multiplier;
    value+=(target-value)*(1-Math.exp(-step/timeConstant));
    remaining-=step;
  }
  return value;
}

// A short onset envelope highlights real band increases, never a clock oscillator.
export function spectrumOnset(target:number, previousTarget:number, pulse:number, dt:number):number {
  return Math.max(Math.min(1,Math.max(0,target-previousTarget)*12),pulse*Math.exp(-Math.max(0,dt)/.13));
}
export function spectrumBeatLevel(target:number, previous:number, dt:number):number {
  // Low bands ease gently; strong attacks use the incoming height immediately.
  // On release, easing returns gradually as the displayed band gets lower.
  let value=previous, remaining=Math.max(0,dt);
  while(remaining>0){
    const step=Math.min(remaining,1/240);
    // Shift the response curve down one 10%-height step; cap at the old 60% speed.
    const height=Math.max(0,Math.min(.6,Math.max(target,value)-.1))/.7;
    const fast=height*height*(3-2*height);
    const tau=target>value?.18+(.012-.18)*fast:.36+(.045-.36)*fast;
    value+=(target-value)*(1-Math.exp(-step/tau));
    remaining-=step;
  }
  return value;
}

// Ribbon geometry floats toward measured levels instead of snapping to each FFT bin.
export function spectrumRibbonLevel(target:number,previous:number,dt:number):number {
 const tau=target>previous?.32:.48;
 return previous+(target-previous)*(1-Math.exp(-Math.max(0,dt)/tau));
}
