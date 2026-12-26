export type MeterDesign = 'original' | 'neon' | 'classic' | 'vintage-led' | 'disco' | 'phosphor' | 'stereo-overlay' | 'stereo-wave' | 'golden-silk' | 'color-streams' | 'layered-waves' | 'blue-glass' | 'midnight' | 'classic-device';
export type MeterKind = 'vu' | 'spectrum';
export const METER_DESIGNS: readonly MeterDesign[] = ['blue-glass','classic-device'];
export const SPECTRUM_DESIGNS: readonly MeterDesign[] = ['original','stereo-wave'];
export function spectrumDesignsForPlatform(_mac:boolean, _osMajor?:number): readonly MeterDesign[] {
  return SPECTRUM_DESIGNS;
}
export function readMeterDesign(kind: MeterKind, spectrumDesigns:readonly MeterDesign[]=SPECTRUM_DESIGNS): MeterDesign {
  const fallback=kind==='vu'?METER_DESIGNS[0]:'original';
  try { const value=localStorage.getItem(`stats:meter-design:${kind}`); if(kind==='spectrum'&&value==='golden-silk')return spectrumDesigns.includes('stereo-wave') ? 'stereo-wave' : fallback; if(kind==='vu'&&value==='classic')return 'classic-device'; return (kind==='spectrum'?spectrumDesigns:METER_DESIGNS).includes(value as MeterDesign) ? value as MeterDesign : fallback; } catch { return fallback; }
}
export function saveMeterDesign(kind: MeterKind, design: MeterDesign) {
  try { localStorage.setItem(`stats:meter-design:${kind}`,design); } catch { /* Session selection still works. */ }
}

let sessionKind:MeterKind='vu';
export function readLastMeterKind():MeterKind {
  try { const kind=localStorage.getItem('stats:meter-kind'); return kind==='vu'||kind==='spectrum'?kind:sessionKind; }
  catch { return sessionKind; }
}
export function rememberMeterKind(kind:MeterKind) {
  sessionKind=kind;
  try { localStorage.setItem('stats:meter-kind',kind); } catch { /* Keep the session choice. */ }
}

export function nextMeterSelection(kind: MeterKind, design: MeterDesign, direction=1, spectrumDesigns: readonly MeterDesign[]=SPECTRUM_DESIGNS): {kind:MeterKind;design:MeterDesign} {
  const sequence = [...METER_DESIGNS.map(design=>({kind:'vu' as const,design})), ...spectrumDesigns.map(design=>({kind:'spectrum' as const,design}))];
  const index = sequence.findIndex(item=>item.kind===kind&&item.design===design);
  return sequence[((index<0?0:index)+direction%sequence.length+sequence.length)%sequence.length];
}
