// Native timestamps retain sub-second position and bridge transit time.
export function meterSampleElapsed(sample: {elapsed:number; elapsedPrecise?:number; sampledAt?:number; playing:boolean}, receivedAt=Date.now()/1000):number {
  const elapsed=Number.isFinite(sample.elapsedPrecise)?sample.elapsedPrecise!:sample.elapsed;
  const age=Number.isFinite(sample.sampledAt)?Math.max(0,receivedAt-sample.sampledAt!):0;
  return Math.max(0,elapsed)+(sample.playing?age:0);
}

export function playerSampleDuration(sample: {duration:number; durationPrecise?:number}):number {
  return Number.isFinite(sample.durationPrecise) && sample.durationPrecise! > 0 ? sample.durationPrecise! : sample.duration;
}

// A peak summarizes an interval, so render it at that interval's midpoint.
export function waveformPointPercent(index:number, count:number):number {
  return (index + 0.5) / Math.max(1, count) * 100;
}

// Native clock is authoritative; preview alone extrapolates from its latest sample.
export function continuousProgressElapsed(elapsed:number, sampledAt:number, now:number, duration:number, nativeElapsed:number|null):number {
  const value = nativeElapsed ?? elapsed + Math.max(0, now - sampledAt) / 1000;
  return Math.min(Math.max(0, duration), Math.max(0, value));
}
