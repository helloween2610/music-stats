import {parseAlbumId} from './albums';

type Data=Record<string,any>;
let albumCache:{artist:string;tracks:any[];stats:any;value:{tracks:any[];stats:any}}|undefined;
const artistKey=(value:unknown)=>String(value||'').normalize('NFC').trim().toLowerCase();

// Album aliases point at the complete catalog in the live VM. Persisting those
// aliases duplicates thousands of tracks in each saved screen and serializes
// them repeatedly as independent chart replies arrive. Keep the artist's rows:
// album totals, artist tone and cross-edition play borrowing still have all of
// their inputs, while unrelated artists remain in the authoritative catalog.
export function cacheableViewData(data:Data,screen:string,id:string|null) {
  const result=Object.fromEntries(Object.entries(data).filter(([key])=>!key.startsWith('metadata')&&key!=='localMetadataRows'));
  const identity=screen==='album'?parseAlbumId(id):null;
  if(!identity||!Array.isArray(data.albumTracks))return result;
  const artist=artistKey(identity.artist),tracks=data.albumTracks,stats=data.albumStats;
  if(!albumCache||albumCache.artist!==artist||albumCache.tracks!==tracks||albumCache.stats!==stats){
    const selected=tracks.filter(row=>artistKey(row.album_artist||row.artist)===artist);
    const ids=new Set(selected.map(row=>row.id));
    albumCache={artist,tracks,stats,value:{tracks:selected,stats:stats?{...stats,rows:(stats.rows||[]).filter((row:any)=>ids.has(row.track_id))}:stats}};
  }
  return {...result,albumTracks:albumCache.value.tracks,albumStats:albumCache.value.stats};
}
