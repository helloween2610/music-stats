/** Keep the 20-track anchor while reducing the advantage of longer playlists. */
export function playlistRawContentScore(sum:number,trackCount:number):number {
  if(!Number.isFinite(sum)||sum<=0||!Number.isFinite(trackCount)||trackCount<0)return 0;
  return Math.pow(30,0.25)*sum/Math.pow(trackCount+10,0.75);
}

/** Absolute Content scale: no peer normalization and no hard ceiling. */
export function playlistAbsoluteContentScore(raw:number):number {
  return Number.isFinite(raw)&&raw>0 ? 20*Math.log1p(raw/10) : 0;
}

/** Best takes precedence over Plt when both occur in the name. */
export function playlistContentWeight(name:string):number { return /best/i.test(name)?0.3:/plt/i.test(name)?0.4:0.5; }
