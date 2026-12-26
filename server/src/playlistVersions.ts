import type { Env } from "./index";

export interface PlaylistVersionItemDTO {
  position: number;
  sourceTrackId: string;
  occurrenceKey?: string;
  titleAtCapture: string;
  artistAtCapture: string;
  albumAtCapture?: string;
  durationS?: number;
}

export interface PlaylistVersionDTO {
  versionId: string;
  playlistKey: string;
  parentId: string | null;
  deviceId: string;
  observedAt: number;
  sourceKind: "snapshot" | "edit" | "backup";
  nameAtCapture: string;
  itemCount: number;
  orderedDigest: string;
  status: "committed";
  schemaVersion: 1;
  items: PlaylistVersionItemDTO[];
}

function normalizeNameKey(name: string): string {
  return String(name || "").normalize("NFC").trim().toLocaleLowerCase("en");
}

/**
 * List committed playlist versions for a playlist across Mac and iPhone.
 * Matches exact `playlist_key` first; if no rows exist for that key and `nameKey`
 * uniquely identifies a single remote `playlist_key`, returns that shared history.
 */
export async function listPlaylistVersions(
  env: Env,
  playlistKey: string,
  nameKeyRaw?: string,
): Promise<{ playlistKey: string; versions: PlaylistVersionDTO[] }> {
  const pk = playlistKey.trim();
  const nk = normalizeNameKey(nameKeyRaw || "");
  let effectiveKeys = [pk];

  const direct = await env.DB.prepare(
    `SELECT version_id, playlist_key, parent_id, device_id, observed_at, source_kind,
            name_at_capture, item_count, ordered_digest, status, schema_version
     FROM playlist_versions
     WHERE playlist_key = ?1 AND status = 'committed'
     ORDER BY observed_at ASC, version_id ASC`,
  ).bind(pk).all<any>();

  let versionRows = direct.results || [];

  // Cross-device fallback: if Mac & iPhone have different local persistent IDs for the same
  // uniquely-named iCloud playlist, resolve only when name_key maps to a single playlist_key.
  if (nk) {
    const byName = await env.DB.prepare(
      `SELECT DISTINCT playlist_key FROM playlist_versions WHERE name_key = ?1 AND status = 'committed'`,
    ).bind(nk).all<{ playlist_key: string }>();
    const distinctKeys = (byName.results || []).map(r => r.playlist_key).filter(Boolean);
    if (distinctKeys.length === 1 && distinctKeys[0] !== pk && versionRows.length === 0) {
      effectiveKeys = distinctKeys;
      const fallbackRes = await env.DB.prepare(
        `SELECT version_id, playlist_key, parent_id, device_id, observed_at, source_kind,
                name_at_capture, item_count, ordered_digest, status, schema_version
         FROM playlist_versions
         WHERE playlist_key = ?1 AND status = 'committed'
         ORDER BY observed_at ASC, version_id ASC`,
      ).bind(distinctKeys[0]).all<any>();
      versionRows = fallbackRes.results || [];
    }
  }

  if (!versionRows.length) {
    return { playlistKey: effectiveKeys[0], versions: [] };
  }

  const versionIds = versionRows.map((r: any) => String(r.version_id));
  const itemsByVersion = new Map<string, PlaylistVersionItemDTO[]>();

  // Fetch items in chunks of 40 versions to stay well within D1 bind parameter limits
  for (let i = 0; i < versionIds.length; i += 40) {
    const chunk = versionIds.slice(i, i + 40);
    const placeholders = chunk.map((_, idx) => `?${idx + 1}`).join(",");
    const itemRes = await env.DB.prepare(
      `SELECT version_id, position, source_track_id, occurrence_key,
              title_at_capture, artist_at_capture, album_at_capture, duration_s
       FROM playlist_version_items
       WHERE version_id IN (${placeholders})
       ORDER BY version_id ASC, position ASC`,
    ).bind(...chunk).all<any>();

    for (const row of itemRes.results || []) {
      const vid = String(row.version_id);
      const list = itemsByVersion.get(vid) || [];
      list.push({
        position: Number(row.position),
        sourceTrackId: String(row.source_track_id),
        occurrenceKey: row.occurrence_key ? String(row.occurrence_key) : undefined,
        titleAtCapture: String(row.title_at_capture),
        artistAtCapture: String(row.artist_at_capture || ""),
        albumAtCapture: row.album_at_capture ? String(row.album_at_capture) : undefined,
        durationS: row.duration_s != null ? Number(row.duration_s) : undefined,
      });
      itemsByVersion.set(vid, list);
    }
  }

  const versions: PlaylistVersionDTO[] = versionRows.map((r: any) => ({
    versionId: String(r.version_id),
    playlistKey: String(r.playlist_key),
    parentId: r.parent_id ? String(r.parent_id) : null,
    deviceId: String(r.device_id || "local"),
    observedAt: Number(r.observed_at),
    sourceKind: r.source_kind === "edit" || r.source_kind === "backup" ? r.source_kind : "snapshot",
    nameAtCapture: String(r.name_at_capture),
    itemCount: Number(r.item_count),
    orderedDigest: String(r.ordered_digest),
    status: "committed",
    schemaVersion: 1,
    items: itemsByVersion.get(String(r.version_id)) || [],
  }));

  return { playlistKey: effectiveKeys[0], versions };
}

/**
 * Idempotently store one or more playlist versions in D1.
 * Deduplicates retries by `version_id` and skips duplicate identical `(playlist_key, parent_id, ordered_digest, name_at_capture)`
 * from two devices racing on the same change.
 */
export async function savePlaylistVersions(env: Env, body: unknown): Promise<{ ok: boolean; saved: number; skipped: number }> {
  const rawList = Array.isArray((body as any)?.versions)
    ? (body as any).versions
    : (body && typeof body === "object" && "versionId" in body ? [body] : []);

  let saved = 0;
  let skipped = 0;

  for (const v of rawList.slice(0, 20)) {
    const versionId = String(v?.versionId || "").trim();
    const playlistKey = String(v?.playlistKey || "").trim();
    const orderedDigest = String(v?.orderedDigest || "").trim();
    const nameAtCapture = String(v?.nameAtCapture || "Playlist").trim();
    const items: PlaylistVersionItemDTO[] = Array.isArray(v?.items) ? v.items : [];
    if (!versionId || !playlistKey || !orderedDigest) {
      skipped++;
      continue;
    }

    // Check existing by version_id or identical latest digest+name for same playlist_key
    const existing = await env.DB.prepare(
      `SELECT version_id FROM playlist_versions
       WHERE version_id = ?1
          OR (playlist_key = ?2 AND COALESCE(parent_id, '') = COALESCE(?3, '') AND ordered_digest = ?4 AND name_at_capture = ?5)
       LIMIT 1`,
    ).bind(versionId, playlistKey, v?.parentId ?? null, orderedDigest, nameAtCapture).first<{ version_id: string }>();

    if (existing) {
      skipped++;
      continue;
    }

    const nameKey = normalizeNameKey(nameAtCapture);
    const statements: D1PreparedStatement[] = [
      env.DB.prepare(
        `INSERT OR IGNORE INTO playlist_versions (
           version_id, playlist_key, name_key, parent_id, device_id,
           observed_at, source_kind, name_at_capture, item_count, ordered_digest, status, schema_version
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'committed', 1)`,
      ).bind(
        versionId,
        playlistKey,
        nameKey,
        v?.parentId ?? null,
        String(v?.deviceId || "local"),
        Number(v?.observedAt) || Date.now(),
        v?.sourceKind === "edit" || v?.sourceKind === "backup" ? v.sourceKind : "snapshot",
        nameAtCapture,
        items.length,
        orderedDigest,
      ),
    ];

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const sid = String(item?.sourceTrackId || "").trim();
      if (!sid) continue;
      statements.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO playlist_version_items (
             version_id, position, source_track_id, occurrence_key,
             title_at_capture, artist_at_capture, album_at_capture, duration_s
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
        ).bind(
          versionId,
          Number.isFinite(Number(item.position)) ? Number(item.position) : idx,
          sid,
          item.occurrenceKey ? String(item.occurrenceKey) : null,
          String(item.titleAtCapture || sid).trim(),
          String(item.artistAtCapture || "").trim(),
          item.albumAtCapture ? String(item.albumAtCapture).trim() : null,
          Number(item.durationS) > 0 ? Math.round(Number(item.durationS)) : null,
        ),
      );
    }

    // D1 batch limit safety: commit in batches of 80 statements
    for (let i = 0; i < statements.length; i += 80) {
      await env.DB.batch(statements.slice(i, i + 80));
    }
    saved++;
  }

  return { ok: true, saved, skipped };
}
