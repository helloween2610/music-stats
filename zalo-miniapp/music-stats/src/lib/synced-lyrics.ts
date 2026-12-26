export type LyricLine = { at: number; text: string };

/** LRC timestamps are playback positions, never derived from text length. */
export function parseSyncedLyrics(value?: string): LyricLine[] {
  if (!value || value.length > 100000) return [];
  const offset = Number(/\[offset:([+-]?\d+)\]/i.exec(value)?.[1] || 0) / 1000;
  const lines: LyricLine[] = [];
  for (const raw of value.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g)];
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const stamp of stamps) {
      const at = Number(stamp[1]) * 60 + Number(stamp[2]) + Number(`0.${stamp[3] || 0}`) - offset;
      if (Number.isFinite(at)) lines.push({at: Math.max(0, at), text});
    }
  }
  lines.sort((a,b) => a.at-b.at);
  const grouped: LyricLine[] = [];
  for (const line of lines) {
    const previous = grouped[grouped.length-1];
    if (previous?.at === line.at) {
      if (line.text && previous.text !== line.text) previous.text = [previous.text,line.text].filter(Boolean).join('\n');
    } else grouped.push({...line});
  }
  return grouped.some(line=>line.text) ? grouped : [];
}

export function activeLyricIndex(lines: LyricLine[], elapsed: number): number {
  if (!Number.isFinite(elapsed)) return -1;
  let lo=0, hi=lines.length;
  while(lo<hi){ const middle=(lo+hi)>>>1; if(lines[middle].at<=elapsed)lo=middle+1;else hi=middle; }
  return lo-1;
}

/** Waiting is explicit for blank cues; long gaps use a display-only timeout. */
export function lyricWaitingIndex(lines: LyricLine[], elapsed: number): number {
  const index = activeLyricIndex(lines, elapsed);
  if (index < 0) return -1;
  const line = lines[index], next = lines[index + 1];
  if (!line.text.trim()) return index;
  return next && next.at - line.at > 20 && elapsed - line.at >= 10 ? index : -1;
}
