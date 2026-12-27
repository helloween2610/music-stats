/** Compact dates, retaining both years when the run crosses a year boundary. */
export function compactStreakRange(start: string, end: string): string {
  const parts = (day: string) => day.split('-').map(Number);
  const [sy, sm, sd] = parts(start), [ey, em, ed] = parts(end);
  if (![sy, sm, sd, ey, em, ed].every(Number.isFinite)) return '';
  const shortYear = (y: number) => String(y).slice(-2);
  return `${sd}/${sm}${sy !== ey ? '/' + shortYear(sy) : ''}-${ed}/${em}/${shortYear(ey)}`;
}

/** Enrich view rows only; current streaks are independent of all-time best runs. */
export type StreakEntityKind = 'song' | 'album' | 'artist';
let currentSongStreaks=new Map<string,number>();
let maxCurrentStreakByKind:Record<StreakEntityKind,number>={song:0,album:0,artist:0};
let maxCurrentAnyStreak=0;
export const currentSongStreakDays=(trackId:string|number|undefined)=>currentSongStreaks.get(String(trackId||''))||0;
export const maxCurrentStreakDays=(kind:StreakEntityKind='song')=>maxCurrentStreakByKind[kind] || maxCurrentAnyStreak;
export function attachCurrentStreaks(view:any, data:any) {
  const counts=new Map<string,number>((data?.rows || []).map((r:any)=>[`${r.kind}:${r.entity_key}`,Number(r.streakDays)]));
  if(Array.isArray(data?.rows)){
    currentSongStreaks=new Map(data.rows.filter((r:any)=>r.kind==='song').map((r:any)=>[String(r.entity_key),Number(r.streakDays)||0]));
    const byKind:Record<StreakEntityKind,number>={song:0,album:0,artist:0};
    let maxAny=0;
    for(const r of data.rows){
      const d=Number(r?.streakDays)||0;
      const rec=Number(r?.recordMaxDays)||0;
      const ref=Math.max(d,rec);
      if(ref>maxAny)maxAny=ref;
      if((r?.kind==='song' || r?.kind==='album' || r?.kind==='artist') && ref>byKind[r.kind as StreakEntityKind]){
        byKind[r.kind as StreakEntityKind]=ref;
      }
    }
    if(data?.recordMaxByKind){
      for(const k of ['song','album','artist'] as const){
        const rec=Number(data.recordMaxByKind[k])||0;
        if(rec>byKind[k])byKind[k]=rec;
        if(rec>maxAny)maxAny=rec;
      }
    }
    maxCurrentStreakByKind=byKind;
    maxCurrentAnyStreak=maxAny;
  }
  const seen=new WeakSet<object>();
  const visit=(row:any)=>{
    if(!row || typeof row!=='object' || row.$$typeof || seen.has(row))return;
    if(!Array.isArray(row) && Object.getPrototypeOf(row)!==Object.prototype)return;
    seen.add(row);
    if(Array.isArray(row)){row.forEach(visit);return;}
    const song=row.tid || row.track_id;
    const album=row.ak || (row.artist && row.title && Array.isArray(row.songs)?`${row.artist}\u001f${row.title}`:undefined);
    const artist=row.an || (!song&&!album?row.name:undefined);
    if(song || album || artist)row.currentStreakDays=counts.get(song?`song:${song}`:album?`album:${album}`:`artist:${artist}`)||0;
    for(const key of ['recent','top5','top15','top100Rows','artistRows','periodRows','hourArtists','albums','results','fRes','weekTable','rising','risingAll','starUpRows','risingArtists','rows','songs','allSongs','song','artist','album','relatedAlbums','otherAlbums','monthSummary','blocks','newArtists','newSongs','risingSongs','bestAlbums','lovedAlbums','favoriteAlbums','savedAlbums','playlist','tracks','related'])visit(row[key]);
  };
  visit(view);
}
