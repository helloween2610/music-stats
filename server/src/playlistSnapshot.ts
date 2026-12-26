import { SaxesParser } from "saxes";
import {
  PLAYLIST_PROJECTION_INDEX_KEY,
  PLAYLIST_PROJECTION_PART_PREFIX,
  encodePlaylistProjectionSettings,
  stalePlaylistProjectionPartKeys,
} from "../../shared/playlist-projection-transport";

const FOLDERS = ["_New Music", "00_COLLECTION"] as const;
type Row = Record<string, any>;
export type PlaylistTrack = {
  title: string; artist?: string; album?: string; albumArtist?: string; duration?: number;
  year?: number; persistentId?: string; inLibrary?: boolean; missing?: boolean;
};
export type Playlist = { id: string; name: string; folder: string; favourite?: boolean; path: string; items: string[] };
export type PlaylistSnapshot = { exportedAt: string | null; folders: string[]; playlists: Playlist[]; tracks: Record<string, PlaylistTrack>; source?: string; bestAlbumPlaylist?: Playlist; localProjectionVersion?: number };

export const PLAYLIST_LOCAL_PROJECTION_SETTING = PLAYLIST_PROJECTION_INDEX_KEY;

const projectionName = (value: unknown) => String(value ?? "").normalize("NFC").trim().toLocaleLowerCase("en");
const LOCAL_PROJECTION_PLAYLIST_NAMES = new Set([
  "_best album",
  "__best albums",
  "rating: stop rating",
  "rating: best songs",
  "rating: downgrade lv1",
  "rating: downgrade lv2",
  "archive",
]);

/**
 * Keep only server-owned playlist metadata that MediaPlayer can omit. Current
 * membership/order for ordinary playlists remains device-local; this compact
 * projection is mirrored through the existing settings snapshot/delta feed so
 * a reinstalled app can restore Star Up and Best album rules without fetching
 * the multi-megabyte playlist endpoint.
 */
export function localPlaylistProjection(snapshot: PlaylistSnapshot): PlaylistSnapshot {
  const playlists = snapshot.playlists.filter((playlist) => LOCAL_PROJECTION_PLAYLIST_NAMES.has(projectionName(playlist.name)));
  if (snapshot.bestAlbumPlaylist
      && LOCAL_PROJECTION_PLAYLIST_NAMES.has(projectionName(snapshot.bestAlbumPlaylist.name))
      && !playlists.some((playlist) => playlist.id === snapshot.bestAlbumPlaylist!.id)) {
    playlists.push(snapshot.bestAlbumPlaylist);
  }
  const ids = new Set(playlists.flatMap((playlist) => playlist.items));
  const tracks = Object.fromEntries([...ids].flatMap((id) => snapshot.tracks[id] ? [[id, snapshot.tracks[id]]] : []));
  return {
    exportedAt: snapshot.exportedAt,
    folders: [...new Set(playlists.map((playlist) => playlist.folder).filter(Boolean))],
    playlists,
    tracks,
    source: "Playlist local projection",
    bestAlbumPlaylist: snapshot.bestAlbumPlaylist,
    localProjectionVersion: 1,
  };
}

export async function localPlaylistProjectionRows(snapshot: PlaylistSnapshot) {
  return encodePlaylistProjectionSettings(localPlaylistProjection(snapshot));
}

type DictFrame = { type: "dict"; value: Row; key: string };
type ArrayFrame = { type: "array"; value: any[] };
type Frame = DictFrame | ArrayFrame;

function attach(parent: Frame | undefined, value: any) {
  if (!parent) return;
  if (parent.type === "array") parent.value.push(value);
  else if (parent.key) { parent.value[parent.key] = value; parent.key = ""; }
}

function primitive(tag: string, value: string) {
  if (tag === "true") return true;
  if (tag === "false") return false;
  if (tag === "integer" || tag === "real") return Number(value) || 0;
  return value;
}

function parsePlist(bytes: Uint8Array): Row {
  const stack: Frame[] = [];
  let root: any = null, value = "", valueTag = "";
  const parser = new SaxesParser();
  parser.on("opentag", node => {
    if (node.name === "dict") stack.push({ type: "dict", value: {}, key: "" });
    else if (node.name === "array") stack.push({ type: "array", value: [] });
    else if (["key", "string", "date", "integer", "real", "true", "false"].includes(node.name)) { value = ""; valueTag = node.name; }
  });
  parser.on("text", s => { if (valueTag) value += s; });
  parser.on("cdata", s => { if (valueTag) value += s; });
  parser.on("closetag", node => {
    if (node.name === "dict" || node.name === "array") {
      const frame = stack.pop();
      if (!frame) return;
      if (stack.length) attach(stack[stack.length - 1], frame.value);
      else root = frame.value;
      return;
    }
    if (node.name === "key") {
      const frame = stack[stack.length - 1];
      if (frame?.type === "dict") frame.key = value;
      valueTag = "";
      return;
    }
    if (["string", "date", "integer", "real", "true", "false"].includes(node.name)) {
      attach(stack[stack.length - 1], primitive(node.name, value));
      valueTag = "";
    }
  });
  parser.write(new TextDecoder().decode(bytes)).close();
  if (!root || typeof root !== "object" || Array.isArray(root)) throw new Error("Library.xml không đọc được playlist");
  return root;
}

function folderPath(p: Row, byId: Map<string, Row>) {
  const names: string[] = [], seen = new Set<string>();
  while (p) {
    const pid = String(p["Playlist Persistent ID"] || "");
    if (!pid || seen.has(pid)) return null;
    seen.add(pid);
    if (p.Folder) {
      if (!p["Parent Persistent ID"]) return [String(p.Name || ""), ...names.reverse()];
      names.push(String(p.Name || ""));
    }
    p = byId.get(String(p["Parent Persistent ID"] || "")) as Row;
  }
  return null;
}

export function parsePlaylistSnapshot(bytes: Uint8Array): PlaylistSnapshot {
  const data = parsePlist(bytes);
  const playlists: Row[] = Array.isArray(data.Playlists) ? data.Playlists : [];
  const source: Record<string, Row> = data.Tracks && typeof data.Tracks === "object" ? data.Tracks : {};
  const byId = new Map<string, Row>();
  for (const p of playlists) {
    const id = String(p["Playlist Persistent ID"] || "");
    if (id) byId.set(id, p);
  }
  const selected: Playlist[] = [], tracks: Record<string, PlaylistTrack> = {};
  for (const p of playlists) {
    const path = folderPath(p, byId) || ["Apple Music"];
    const favourite = !!(p.Favorited || p.Loved);
    if (p.Folder || (!FOLDERS.includes(path[0] as any) && !favourite)) continue;
    const items: string[] = [];
    const playlistItems: Row[] = Array.isArray(p["Playlist Items"]) ? p["Playlist Items"] : [];
    for (const item of playlistItems) {
      const tid = String(item["Track ID"] || "");
      if (!tid) continue;
      const row = source[tid];
      items.push(tid);
      if (tracks[tid]) continue;
      if (!row) { tracks[tid] = { title: "Bài chưa có thông tin trong XML", missing: true }; continue; }
      tracks[tid] = {
        title: String(row.Name || ""), artist: String(row.Artist || row["Album Artist"] || ""),
        album: String(row.Album || ""), albumArtist: String(row["Album Artist"] || ""),
        duration: row["Total Time"] ? Math.floor(Number(row["Total Time"]) / 1000) : 0, year: Number(row.Year || 0),
        persistentId: String(row["Persistent ID"] || ""), inLibrary: row["Playlist Only"] !== true,
      };
    }
    selected.push({ id: String(p["Playlist Persistent ID"] || p.Name || selected.length), name: String(p.Name || ""), favourite,
      folder: path[0], path: path.join(" / "), items });
  }
  selected.sort((a, b) => {
    const ia = FOLDERS.includes(a.folder as any) ? FOLDERS.indexOf(a.folder as any) : FOLDERS.length;
    const ib = FOLDERS.includes(b.folder as any) ? FOLDERS.indexOf(b.folder as any) : FOLDERS.length;
    return ia - ib || a.path.localeCompare(b.path, "vi", { sensitivity: "base", numeric: true }) || a.name.localeCompare(b.name, "vi", { sensitivity: "base", numeric: true });
  });
  const exportedAt = data.Date ? String(data.Date) : null;
  return { exportedAt, folders: [...FOLDERS], playlists: selected, tracks, source: "Library.xml" };
}

export async function savePlaylistSnapshot(env: { DB: D1Database }, snapshot: PlaylistSnapshot) {
  if (!snapshot.playlists.length) return false;
  const snapshotValue = JSON.stringify(snapshot);
  const projection = await localPlaylistProjectionRows(snapshot);
  const [savedSnapshot, savedProjectionRows] = await Promise.all([
    env.DB.prepare("SELECT value FROM sync_state WHERE key='playlist_snapshot'").first<{ value: string }>(),
    // GLOB is intentional: the projection key contains underscores, which
    // LIKE would interpret as single-character wildcards and could pull an
    // unrelated setting into the generation comparison.
    env.DB.prepare("SELECT key,value FROM settings WHERE key=?1 OR key GLOB ?2")
      .bind(PLAYLIST_PROJECTION_INDEX_KEY, `${PLAYLIST_PROJECTION_PART_PREFIX}*`).all<{key: string; value: string}>(),
  ]);
  const statements: D1PreparedStatement[] = [];
  if (savedSnapshot?.value !== snapshotValue) statements.push(env.DB.prepare(
    "INSERT INTO sync_state(key,value,updated_at) VALUES ('playlist_snapshot',?1,datetime('now')) " +
    "ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at WHERE value IS NOT excluded.value",
  ).bind(snapshotValue));
  const savedProjection = new Map((savedProjectionRows.results ?? []).map((row) => [row.key, row.value]));
  const projectionChanged = projection.rows.some((row) => savedProjection.get(row.key) !== row.value)
    || savedProjection.size !== projection.rows.length;
  if (projectionChanged) {
    for (const row of projection.rows) statements.push(env.DB.prepare(
      "INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE value IS NOT excluded.value",
    ).bind(row.key, row.value));
    for (const key of stalePlaylistProjectionPartKeys(savedProjection.keys(), projection)) {
      statements.push(env.DB.prepare("DELETE FROM settings WHERE key=?1").bind(key));
    }
  }
  if (statements.length) await env.DB.batch(statements);
  return statements.length > 0;
}

export async function backfillPlaylistLocalProjection(env: { DB: D1Database }) {
  const snapshot = await playlistSnapshot(env);
  if (!snapshot) return {ok: false as const, error: "playlist snapshot not found"};
  const changed = await savePlaylistSnapshot(env, snapshot);
  const projection = await localPlaylistProjectionRows(snapshot);
  return {ok: true as const, changed, sha256: projection.index.sha256, parts: projection.index.parts};
}

export async function playlistSnapshot(env: { DB: D1Database }) {
  const row = await env.DB.prepare("SELECT value FROM sync_state WHERE key='playlist_snapshot'").first<{ value: string }>();
  return row ? JSON.parse(row.value) as PlaylistSnapshot : null;
}
