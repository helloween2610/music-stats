// Ratio is the displayed bar height divided by the maximum possible bar height.
export function waveformHeightColor(ratio:number):string {
  return ratio<.1?'var(--meta-gray)':ratio<.3?'var(--meta-white)':ratio<.5?'var(--meta-cyan)':ratio<.7?'var(--meta-sage)':ratio<.95?'var(--meta-gold)':'var(--meta-outside-library)';
}
