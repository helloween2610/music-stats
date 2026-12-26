export type FormationArtist={name:string;albums:string[]};
export function formationEvidence(value:unknown):FormationArtist|null {
  const a=value as Partial<FormationArtist>|null;
  if(!a || typeof a.name!=='string' || !a.name.trim() || !Array.isArray(a.albums))return null;
  const albums=[...new Set(a.albums.filter((s):s is string=>typeof s==='string'&&!!s.trim()).map(s=>s.trim()))];
  return albums.length?{name:a.name.trim(),albums}:null;
}
export type ArtistFormation={year:number;mbid:string;sourceUrl:string};
export const normal=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const quote=(s:string)=>'"'+s.replace(/["\\]/g,'\\$&')+'"';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function resolveArtistFormation(artist:FormationArtist,json:(url:string)=>Promise<any>):Promise<ArtistFormation|null>{
  const evidence=formationEvidence(artist);
  if(!evidence)return null;
  artist=evidence;
  const known=artist.albums.slice(0,5);
  if(!artist.name.trim()||!known.length)return null;
  const search=await json('https://musicbrainz.org/ws/2/artist/?'+new URLSearchParams({query:'artist:'+quote(artist.name),fmt:'json',limit:'100'}));
  if(!Array.isArray(search.artists)||Number(search.count)>100)return null;
  const candidates=search.artists.filter((r:any)=>uuid.test(r.id||'')&&normal(r.name||'')===normal(artist.name));
  if(candidates.length>5)return null;
  const verified:any[]=[];
  for(const candidate of candidates){
    const groups=await json('https://musicbrainz.org/ws/2/release-group/?'+new URLSearchParams({query:`arid:${candidate.id} AND (${known.map(s=>'releasegroup:'+quote(s)).join(' OR ')})`,fmt:'json',limit:'100'}));
    if((groups['release-groups']||[]).some((g:any)=>known.some(s=>normal(s)===normal(g.title||''))&&(g['artist-credit']||[]).some((c:any)=>c.artist?.id===candidate.id)))verified.push(candidate);
  }
  if(verified.length!==1)return null;
  const match=verified[0];
  if(!['Group','Orchestra','Choir'].includes(match.type))return null;
  const begin=String(match['life-span']?.begin||'');
  const year=/^\d{4}(?:-\d{2}){0,2}$/.test(begin)?Number(begin.slice(0,4)):0;
  return year>0&&year<=new Date().getFullYear()?{year,mbid:match.id,sourceUrl:'https://musicbrainz.org/artist/'+match.id}:null;
}
