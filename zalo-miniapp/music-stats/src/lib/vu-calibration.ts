/** Attenuate only the visual meter, using one fixed stereo reference per track.
 * Existing RMS data is reused; no decoding, audio gain or dynamics changes.
 */
export function vuCalibrationDb(channels: readonly (readonly number[])[]): number {
  let peak=0;
  for(const channel of channels)for(const value of channel){
    if(Number.isFinite(value)&&value>peak)peak=value;
  }
  if(peak<=0)return 0;
  const peakVU=20*Math.log10(peak)+12;
  return Math.min(0,2-peakVU);
}
