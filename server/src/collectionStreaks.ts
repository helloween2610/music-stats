import type {Env} from './index';
import {canonicalAlbumFromGroups,effectiveAlbumGroups,getAlbumGroupSettings} from './albumGroups';
export const COLLECTION_STREAKS_SQL = `WITH mapped AS (
  SELECT json_extract(value,'$.id') id,json_extract(value,'$.entity') entity_key,
    json_extract(value,'$.artist') artist,json_extract(value,'$.album') album FROM json_each(?2)
), days AS (
  SELECT m.entity_key,m.artist,m.album,p.play_date day,SUM(MAX(0,COALESCE(t.duration_s,0))) seconds
  FROM plays p JOIN tracks t ON t.id=p.track_id JOIN mapped m ON m.id=t.id
  WHERE p.play_date<=?1 AND length(p.play_date)=10 AND date(p.play_date,'+0 days')=p.play_date
    /* live plays only */
  GROUP BY m.entity_key,p.play_date
), islands AS (
  SELECT *,julianday(day)-ROW_NUMBER() OVER (PARTITION BY entity_key ORDER BY day) island FROM days
), runs AS (
  SELECT entity_key,artist,album,COUNT(*) streakDays,MIN(day) streakStart,MAX(day) streakEnd,SUM(seconds) listeningSeconds
  FROM islands GROUP BY entity_key,island
), best AS (
  SELECT *,ROW_NUMBER() OVER (PARTITION BY entity_key ORDER BY streakDays DESC,streakStart ASC) choice FROM runs
)
SELECT entity_key,artist,album,streakDays,streakStart,streakEnd,listeningSeconds,
  RANK() OVER (ORDER BY streakDays DESC,streakStart ASC,listeningSeconds DESC) rank
FROM best WHERE choice=1 AND streakDays>=7
ORDER BY streakDays DESC,streakStart ASC,listeningSeconds DESC,entity_key LIMIT 100`;
export async function collectionStreaks(env:Env,asOf:string,kind:'artists'|'albums') {
  const groups=effectiveAlbumGroups(await getAlbumGroupSettings(env.DB));
  const {results:tracks}=await env.DB.prepare("SELECT id,COALESCE(NULLIF(album_artist,''),artist) artist,album FROM tracks").all<{id:string;artist:string|null;album:string|null}>();
  const mapping=tracks.flatMap(t=>{
    if(!t.artist || kind==='albums'&&!t.album)return [];
    const album=kind==='albums'?canonicalAlbumFromGroups(groups,t.artist,t.album!):'';
    if(kind==='albums' && /archive/i.test(`${t.album} ${album}`))return [];
    return [{id:t.id,artist:t.artist,album,entity:kind==='artists'?t.artist:`${t.artist}\u001f${album}`}];
  });
  const {results}=await env.DB.prepare(COLLECTION_STREAKS_SQL).bind(asOf,JSON.stringify(mapping)).all();
  return {asOf,rows:results};
}
