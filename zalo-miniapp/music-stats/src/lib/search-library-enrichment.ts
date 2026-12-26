const textKey=(value:unknown)=>String(value || '').normalize('NFC').trim().toLocaleLowerCase('vi').replace(/\s+/g,' ');
const pidKey=(value:unknown)=>String(value || '').trim().replace(/^0x/i,'').replace(/^0+/,'').toUpperCase();

export type SearchLibraryTrack={
  track_id?:string; id?:string; title?:string; artist?:string; album?:string;
  apple_pid?:string; persistentId?:string; in_library?:number|boolean; inLibrary?:boolean;
  rank_weight?:number; rankWeight?:number; no_rating?:number|boolean; stop_rating_at?:string|null; comments?:string;
  [key:string]:unknown;
};

const identity=(row:SearchLibraryTrack)=>[row.title,row.artist,row.album].map(textKey).join('\u001f');
const verifiedInLibrary=(row:SearchLibraryTrack)=>row.in_library===1||row.in_library===true||row.inLibrary===true;
const matchesQuery=(row:SearchLibraryTrack,query:string)=>{
  const needle=textKey(query);
  return !!needle&&needle.split(/\s+/).every(token=>textKey(`${row.title || ''} ${row.artist || ''} ${row.album || ''}`).includes(token));
};

/**
 * Join the small canonical SQLite search response with the current native
 * Music-library positives. Native rows prove membership; canonical rows keep
 * Stats identity and ranking settings. Absence or an ambiguous text match is
 * never interpreted as membership.
 */
export function verifiedSearchLibraryTracks(
  query:string,
  canonical:readonly SearchLibraryTrack[],
  native:readonly SearchLibraryTrack[],
):SearchLibraryTrack[]{
  const candidates=[...canonical,...native.filter(row=>matchesQuery(row,query))];
  const groups=new Map<string,SearchLibraryTrack[]>();
  for(const row of candidates){
    const key=pidKey(row.apple_pid||row.persistentId) || identity(row);
    if(!key)continue;
    groups.set(key,[...(groups.get(key)||[]),row]);
  }
  const result:SearchLibraryTrack[]=[];
  for(const rows of groups.values()){
    const canonicalRow=rows.find(row=>!!row.track_id || /^TR/i.test(String(row.id||'')));
    const nativeRows=rows.filter(row=>verifiedInLibrary(row)&&!row.track_id&&!/^TR/i.test(String(row.id||'')));
    const nativeRow=nativeRows.length===1?nativeRows[0]:undefined;
    const verified=canonicalRow&&verifiedInLibrary(canonicalRow)?canonicalRow:nativeRow;
    if(!verified)continue;
    const merged={...(canonicalRow||{}),...(nativeRow||{}),in_library:1,inLibrary:true};
    if(canonicalRow){
      merged.track_id=String(canonicalRow.track_id||canonicalRow.id||'');
      merged.id=merged.track_id;
      merged.rank_weight=Number(canonicalRow.rank_weight??canonicalRow.rankWeight) || 1;
      merged.no_rating=canonicalRow.no_rating;
      merged.stop_rating_at=canonicalRow.stop_rating_at;
      merged.comments=canonicalRow.comments;
    }
    result.push(merged);
  }
  return result;
}

