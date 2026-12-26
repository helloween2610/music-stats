export const ARTIST_RANK_EXCLUDES_KEY='artist_rank_excludes_v1';
// Exact library identity, case-insensitive like the artist lookup. Never match substrings.
export const artistRankEligibleSql=(expression:string)=>`NOT EXISTS (SELECT 1 FROM json_each(COALESCE((SELECT value FROM settings WHERE key='${ARTIST_RANK_EXCLUDES_KEY}'),'[]')) arx WHERE arx.value = ${expression} COLLATE NOCASE)`;
export async function artistRankExcludes(db:D1Database):Promise<string[]> {
  const row=await db.prepare('SELECT value FROM settings WHERE key=?').bind(ARTIST_RANK_EXCLUDES_KEY).first<{value:string}>();
  try {const value=JSON.parse(row?.value||'[]');return Array.isArray(value)?value.filter(x=>typeof x==='string'):[];}catch{return [];}
}
export async function setArtistRankExcluded(db:D1Database,artist:string,excluded:boolean) {
  // One SQL statement prevents concurrent edits to different artists losing each other.
  await db.prepare(`INSERT INTO settings(key,value) VALUES(?1,CASE WHEN ?3 THEN json_array(?2) ELSE '[]' END)
    ON CONFLICT(key) DO UPDATE SET value=(SELECT json_group_array(value) FROM (
      SELECT value FROM json_each(settings.value) WHERE value <> ?2 COLLATE NOCASE
      UNION ALL SELECT ?2 WHERE ?3))`).bind(ARTIST_RANK_EXCLUDES_KEY,artist,excluded?1:0).run();
  return {excluded:await artistRankExcludes(db)};
}
