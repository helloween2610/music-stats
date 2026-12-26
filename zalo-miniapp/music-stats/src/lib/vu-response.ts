export function vuPosition(rms:number,offsetDb:number):number {
  return Math.max(0,Math.min(1,(20*Math.log10(Math.max(.00001,rms))+offsetDb+20)/23));
}
// Integrate measured RMS, varying only the response speed, never the target.
export function vuResponse(target:number,previous:number,dt:number,offsetDb:number):number {
  let value=previous,remaining=Math.max(0,dt);
  while(remaining>0){
    const step=Math.min(remaining,1/240);
    const intensity=vuPosition(Math.max(target,value),offsetDb);
    const fast=intensity*intensity*(3-2*intensity);
    const tau=target>value?.18-.145*fast:.36-.27*fast;
    value+=(target-value)*(1-Math.exp(-step/tau));
    remaining-=step;
  }
  return value;
}

// Compress the quiet interval by 60%, then center the complete dial around its pivot.
export function classicVUAngle(db:number):number {
  const value=Math.max(-20,Math.min(3,db));
  const ten=-55+10/23*110;
  const quietStart=ten-(10/23*110)*.4;
  const angle=value<=-10 ? quietStart+(value+20)/10*(ten-quietStart) : -55+(value+20)/23*110;
  return angle-(quietStart+55)/2;
}

export function classicDeviceAngle(db:number):number {
  return classicVUAngle(db)*1.36;
}
