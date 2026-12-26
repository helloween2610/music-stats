import type {Env} from './index';
import {canonicalAlbumFromGroups,effectiveAlbumGroups,getAlbumGroupSettings} from './albumGroups';
// Today or yesterday keeps a run alive until a full Vietnam calendar day is missed.
export const CURRENT_STREAKS_SQL = `WITH mapped AS (
  SELECT json_extract(value,'$.id') id,json_extract(value,'$.kind') kind,json_extract(value,'$.entity') entity_key FROM json_each(?2)
), days AS (
  SELECT m.kind,m.entity_key,p.play_date day
  FROM plays p JOIN mapped m ON m.id=p.track_id
  WHERE p.play_date<=?1 AND length(p.play_date)=10 AND date(p.play_date,'+0 days')=p.play_date
    /* live plays only */
  GROUP BY m.kind,m.entity_key,p.play_date
), islands AS (
  SELECT *,julianday(day)-ROW_NUMBER() OVER(PARTITION BY kind,entity_key ORDER BY day) island FROM days
), runs AS (
  SELECT kind,entity_key,COUNT(*) streakDays,MIN(day) streakStart,MAX(day) streakEnd FROM islands GROUP BY kind,entity_key,island
)
SELECT kind,entity_key,streakDays,streakStart,streakEnd FROM runs
WHERE streakEnd>=date(?1,'-1 day') AND streakDays>=CASE WHEN kind='song' THEN 2 ELSE 3 END`;
export async function currentStreaks(env:Env,asOf:string) {
  const groups=effectiveAlbumGroups(await getAlbumGroupSettings(env.DB));
  const {results:tracks}=await env.DB.prepare("SELECT id,COALESCE(NULLIF(album_artist,''),artist) artist,album FROM tracks").all<{id:string;artist:string|null;album:string|null}>();
  const mapping=tracks.flatMap(t=>{
    const rows=[{id:t.id,kind:'song',entity:t.id}];
    if(t.artist){
      rows.push({id:t.id,kind:'artist',entity:t.artist});
      if(t.album)rows.push({id:t.id,kind:'album',entity:t.artist+'\u001f'+canonicalAlbumFromGroups(groups,t.artist,t.album)});
    }
    return rows;
  });
  const {results}=await env.DB.prepare(CURRENT_STREAKS_SQL).bind(asOf,JSON.stringify(mapping)).all();
  return {asOf,rows:results};
}
