// Geometry density is a rendering choice, independent of audio sampling/motion.
export function meterRenderProfile(ios: boolean) {
  return {
    vuFps: ios ? 45 : 120,
    spectrumFps: (dense: boolean) => ios ? 30 : dense ? 60 : 30,
    ribbonPoints: (bands: number) => Math.max(2, Math.min(ios ? 97 : Infinity, (bands - 1) * 3 + 1)),
    ribbonStrands: ios ? 24 : 40,
    scenicPoints: ios ? 80 : 160,
  };
}
export function smoothSpectrumBands(values: number[]) {
  return values.map((_, b) => [1, 2, 3, 2, 1].reduce(
    (sum, w, k) => sum + w * values[Math.max(0, Math.min(values.length - 1, b + k - 2))], 0) / 9);
}
