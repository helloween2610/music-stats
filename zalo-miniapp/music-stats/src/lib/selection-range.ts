/** Inclusive visible order; missing/stale anchor starts a new selection. */
export function selectionRange(order: readonly string[], anchor: string | undefined, target: string): string[] {
  const keys=[...new Set(order)], end=keys.indexOf(target), start=anchor?keys.indexOf(anchor):-1;
  if(end<0)return [];
  if(start<0)return [target];
  return keys.slice(Math.min(start,end),Math.max(start,end)+1);
}
