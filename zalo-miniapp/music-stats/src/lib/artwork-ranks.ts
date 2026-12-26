import {rankPeriodMonth} from './rank-badge-period';
// Cover badges are independent of a row's period rank or playlist position.
export function applyArtworkRanks(view:any, songs:any[] = [], albums:any[] = [], history?:{periods:string[];rows:any[]}, artists:any[] = [], albumHistory:any[] = [], artistHistory:any[] = []) {
  const songRanks:Record<string,number> = {};
  const albumRanks:Record<string,number> = {};
  const artistRanks:Record<string,number> = {};
  const albumHistoryByKey = new Map<string,any>(albumHistory.filter((row:any)=>row?.key).map((row:any)=>[row.key,row]));
  const artistHistoryByName = new Map<string,any>(artistHistory.filter((row:any)=>row?.artist).map((row:any)=>[String(row.artist).toLocaleLowerCase(),row]));
  for(const row of songs)if(row.track_id && Number.isInteger(row.rank) && row.rank > 0)songRanks[row.track_id]=row.rank;
  for(const row of albums)if(row.album_artist && row.album && Number.isInteger(row.rank) && row.rank > 0)albumRanks[row.album_artist+'\u001f'+row.album]=row.rank;
  for(const row of artists)if(row.artist && Number.isInteger(row.rank) && row.rank > 0)artistRanks[String(row.artist).toLocaleLowerCase()]=row.rank;
  // The history payload also carries the current artist rank. Use it as the
  // fallback so every artist avatar can be decorated, even on screens that do
  // not issue a separate current-artist-ranks request.
  for(const row of artistHistory) {
    const key=row?.artist && String(row.artist).toLocaleLowerCase();
    if(key && !artistRanks[key] && Number.isInteger(row.rank) && row.rank > 0)artistRanks[key]=row.rank;
  }
  const changes:Record<string,number> = {};
  const comparisons:Record<string,string> = {};
  const previous:Record<string,{rank:number;period:string}> = {};
  for(const row of history?.rows || []) {
    const rank=songRanks[row.track_id];
    if(!rank)continue;
    // Lower numbers are better. The server's best covers all saved history,
    // including months older than the returned chart window.
    const candidates=[row.best,...(row.history || [])].filter(point=>
      point && Number.isInteger(point.rank) && point.rank>0 && point.rank !== rank && typeof point.period==='string' && point.period);
    const best=candidates.reduce((best:any,point:any)=>!best || point.rank<best.rank || point.rank===best.rank && (rankPeriodMonth(point.period) ?? -1)>(rankPeriodMonth(best.period) ?? -1) ? point : best,null);
    if(best){
      changes[row.track_id]=best.rank-rank;
      comparisons[row.track_id]=best.period;
    }
    const points=new Map((row.history || []).filter((point:any)=>Number.isInteger(point.rank) && point.rank>0).map((point:any)=>[point.period,point]));
    for(const period of [...(history?.periods || [])].reverse()) {
      const point:any=points.get(period);
      if(point && point.rank!==rank){previous[row.track_id]=point;break;}
    }
  }
  view.currentSongRanks=songRanks;
  view.currentSongChanges=changes;
  view.currentSongComparisons=comparisons;
  const song=(row:any,id:string)=>{
    row.allTimeRank=songRanks[id];row.allTimeChange=changes[id];row.allTimeComparison=comparisons[id];
    row.allTimeBestRank=changes[id]==null?undefined:songRanks[id]+changes[id];
    row.allTimePreviousRank=previous[id]?.rank;row.allTimePreviousPeriod=previous[id]?.period;
  };
  for(const key of ['recent','top5','top15','top100Rows','periodRows','results','fRes','rising','risingAll','starUpRows'])
    for(const row of view[key] || [])song(row,row.tid);
  for(const row of view.album?.songs || [])song(row,row.tid);
  for(const row of view.artist?.songs || [])song(row,row.tid);
  for(const row of view.artist?.allSongs || [])song(row,row.tid);
  for(const row of view.playlistLibrary || [])song(row,row.id);
  for(const row of view.monthSummary?.newSongs || [])song(row,row.tid);
  for(const row of view.monthSummary?.risingSongs || [])song(row,row.tid);
  const album=(row:any)=>{
    if(!row?.ak)return;
    const rank=albumRanks[row.ak];
    row.allTimeRank=rank; row.allTimeChange=undefined; row.allTimeComparison=undefined; row.allTimeBestRank=undefined;
    const point=albumHistoryByKey.get(row.ak), current=rank;
    if(point && Number.isInteger(current) && Number.isInteger(point.bestRank) && point.bestRank > 0 && point.bestRank !== current){
      row.allTimeChange=point.bestRank-current;
      row.allTimeComparison=point.bestPeriod || undefined;
      row.allTimeBestRank=point.bestRank;
    }
  };
  for(const row of view.albums || [])album(row);
  view.currentAlbumBadges=Object.fromEntries(Object.keys(albumRanks).map(ak=>{
    const row:any={ak};album(row);return [ak,row];
  }));
  for(const row of view.monthSummary?.blocks?.flatMap((block:any)=>block.rows || []) || []) {
    if(row.tid) song(row,row.tid);
    if(row.ak)album(row);
  }
  if(view.album) {
    const key=view.album.ak || (view.album.artist && view.album.title ? view.album.artist+'\u001f'+view.album.title : '');
    view.album.ak ||= key;
    album(view.album);
  }
  for(const row of view.album?.artistAlbums || []) album(row);
  for(const row of view.artist?.albums || []) album(row);
  const artist=(row:any)=>{
    if(!row)return;
    const name=row?.an || row?.artist || row?.name;
    const key=name && String(name).toLocaleLowerCase(), rank=key ? artistRanks[key] : undefined;
    row.allTimeRank=rank; row.allTimeChange=undefined; row.allTimeComparison=undefined; row.allTimeBestRank=undefined;
    if(rank == null)return;
    const source=artistHistoryByName.get(key);
    const points=[source?.best,...(source?.history || [])].filter((point:any)=>point && Number.isInteger(point.rank) && point.rank>0 && point.rank!==rank && typeof point.period==='string' && point.period);
    const best=points.reduce((current:any,point:any)=>!current || point.rank<current.rank || point.rank===current.rank && (rankPeriodMonth(point.period) ?? -1)>(rankPeriodMonth(current.period) ?? -1)?point:current,null);
    row.allTimeChange=best ? best.rank-rank : undefined;
    row.allTimeComparison=best?.period ? best.period : undefined;
    row.allTimeBestRank=best?.rank;
  };
  for(const key of ['hourArtists','weekTable','artistRows','risingArtists','newArtists']) for(const row of view[key] || []) {
    if(key==='risingArtists' && row.rows) for(const nested of row.rows) artist(nested); else artist(row);
  }
  artist(view.artist);
  artist(view.monthSummary?.lead);
  for(const block of view.monthSummary?.blocks || []) for(const row of block.rows || []) artist(row);
}
