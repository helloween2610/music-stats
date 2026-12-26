export interface SongMergeRow {
  id:string; kind:'transfer'|'alias'; sourceId:string|null; sourceTitle:string; sourceArtist:string; sourceAlbum:string;
  targetId:string; targetTitle:string; targetArtist:string; targetAlbum:string; updatedAt:string|null;
}
export async function listSongMerges(db:D1Database):Promise<SongMergeRow[]> {
  const transfers=(await db.prepare(`SELECT s.key id,'transfer' kind,
    a.id sourceId,a.title sourceTitle,a.artist sourceArtist,COALESCE(a.album,'') sourceAlbum,
    b.id targetId,b.title targetTitle,b.artist targetArtist,COALESCE(b.album,'') targetAlbum,s.updated_at updatedAt
    FROM sync_state s
    JOIN tracks a ON a.id=json_extract(CASE WHEN json_valid(s.value) THEN s.value ELSE '{}' END,'$.source')
    JOIN tracks b ON b.id=json_extract(CASE WHEN json_valid(s.value) THEN s.value ELSE '{}' END,'$.target')
    WHERE (s.key LIKE 'manual-merge:%' OR s.key LIKE 'manual-transfer:%') AND a.id<>b.id
    ORDER BY s.updated_at DESC,s.key`).all<SongMergeRow>()).results;
  const aliases=(await db.prepare(`SELECT 'alias:'||a.key_artist||char(31)||a.key_title||char(31)||a.key_album id,'alias' kind,
    NULL sourceId,a.key_title sourceTitle,a.key_artist sourceArtist,a.key_album sourceAlbum,
    t.id targetId,t.title targetTitle,t.artist targetArtist,COALESCE(t.album,'') targetAlbum,NULL updatedAt
    FROM aliases a JOIN tracks t ON t.id=a.track_id
    WHERE a.origin IN ('manual','rule')
    ORDER BY t.artist,a.key_title,a.key_album`).all<SongMergeRow>()).results;
  return [...transfers,...aliases];
}
