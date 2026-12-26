export interface ExactFitOptions {
  /** Keep index 0 fixed in the resulting queue (e.g. pinned selected track). */
  pinFirst?: boolean;
  /** Maximum acceptable overshoot in seconds when a closer exact fit exists (default 30s). */
  maxOvershootSeconds?: number;
}

/**
 * Selects a subset of whole tracks whose total duration fits as closely as possible
 * to `budgetSeconds` (preferring within ±30s, never dropping the pinned first track).
 * Preserves the original relative ordering of selected items.
 */
export function selectExactFitDuration<T>(
  items: readonly T[],
  budgetSeconds: number,
  getDuration: (item: T) => number,
  options: ExactFitOptions = {},
): T[] {
  if (!items.length || !Number.isFinite(budgetSeconds) || budgetSeconds <= 0) return [...items];
  const pinFirst = options.pinFirst ?? false;
  const maxOvershoot = Math.max(0, options.maxOvershootSeconds ?? 30);

  const durations = items.map(item => {
    const d = Number(getDuration(item));
    return Number.isFinite(d) && d > 0 ? Math.round(d) : 0;
  });

  const startIdx = pinFirst ? 1 : 0;
  const pinnedDuration = pinFirst ? durations[0] : 0;
  if (pinFirst && pinnedDuration > budgetSeconds + maxOvershoot) {
    return [items[0]];
  }
  const target = Math.max(0, Math.round(budgetSeconds) - pinnedDuration);

  // Fast greedy pass first: if already within ±30s, return immediately in O(N).
  const greedyIndices: number[] = pinFirst ? [0] : [];
  let greedyUsed = 0;
  for (let i = startIdx; i < items.length; i++) {
    const d = durations[i];
    if (d > 0 && greedyUsed + d <= target) {
      greedyIndices.push(i);
      greedyUsed += d;
    } else if (d <= 0 && greedyIndices.length === 0) {
      greedyIndices.push(i);
    }
  }
  if (target - greedyUsed <= 30) {
    return greedyIndices.map(i => items[i]);
  }

  // Bounded 5-second bucket DP on up to 64 candidate tail tracks (always < 1ms).
  const poolIndices: number[] = [];
  for (let i = startIdx; i < items.length && poolIndices.length < 64; i++) {
    if (durations[i] > 0 && durations[i] <= target + maxOvershoot) {
      poolIndices.push(i);
    }
  }
  if (!poolIndices.length) {
    return greedyIndices.length ? greedyIndices.map(i => items[i]) : [items[0]];
  }

  const STEP = 5;
  const maxAllowed = target + maxOvershoot;
  const maxBucket = Math.min(2000, Math.ceil(maxAllowed / STEP));
  const targetBucket = Math.round(target / STEP);

  // dp[b] stores the bit-independent parent link (index into poolIndices + prev bucket)
  const reachable = new Uint8Array(maxBucket + 1);
  const pickedPoolIdx = new Int16Array(maxBucket + 1).fill(-1);
  const prevBucket = new Int16Array(maxBucket + 1).fill(-1);
  const exactSec = new Int32Array(maxBucket + 1);
  reachable[0] = 1;

  for (let p = 0; p < poolIndices.length; p++) {
    const dur = durations[poolIndices[p]];
    const w = Math.max(1, Math.round(dur / STEP));
    if (w > maxBucket) continue;
    for (let b = maxBucket; b >= w; b--) {
      if (!reachable[b] && reachable[b - w]) {
        const nextSec = exactSec[b - w] + dur;
        if (nextSec <= maxAllowed) {
          reachable[b] = 1;
          pickedPoolIdx[b] = p;
          prevBucket[b] = b - w;
          exactSec[b] = nextSec;
        }
      }
    }
  }

  // Pick best reachable bucket: minimize |exactSec - target|, breaking ties in favor of <= target.
  let bestBucket = 0;
  let bestErr = target;
  let bestOver = false;
  for (let b = 1; b <= maxBucket; b++) {
    if (!reachable[b]) continue;
    const sec = exactSec[b];
    const over = sec > target;
    const err = Math.abs(sec - target);
    // Only accept slight overshoot (<= maxOvershoot) if it strictly beats under-budget fit
    if (err < bestErr || (err === bestErr && !over && bestOver)) {
      bestErr = err;
      bestBucket = b;
      bestOver = over;
    }
  }

  const dpChosen: number[] = [];
  let cur = bestBucket;
  while (cur > 0 && pickedPoolIdx[cur] >= 0) {
    dpChosen.push(poolIndices[pickedPoolIdx[cur]]);
    cur = prevBucket[cur];
  }
  dpChosen.sort((a, b) => a - b);

  // Compare DP vs greedy by actual error
  const dpTotal = dpChosen.reduce((s, idx) => s + durations[idx], 0);
  const greedyErr = Math.abs(target - greedyUsed);
  const dpErr = Math.abs(target - dpTotal);
  if (dpChosen.length > 0 && (dpErr < greedyErr || (dpErr === greedyErr && dpTotal <= target && greedyUsed > target))) {
    const finalIndices = pinFirst ? [0, ...dpChosen] : dpChosen;
    return finalIndices.map(i => items[i]);
  }
  return greedyIndices.length ? greedyIndices.map(i => items[i]) : [items[0]];
}
