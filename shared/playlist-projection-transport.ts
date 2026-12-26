export const PLAYLIST_PROJECTION_INDEX_KEY = "playlist_local_projection_v1";
export const PLAYLIST_PROJECTION_PART_PREFIX = `${PLAYLIST_PROJECTION_INDEX_KEY}:part:`;
export const PLAYLIST_PROJECTION_TRANSPORT_VERSION = 1;
export const PLAYLIST_PROJECTION_MAX_ENCODED_BYTES = 12_000;
export const PLAYLIST_PROJECTION_HARD_ENCODED_BYTES = 65_536;

export type PlaylistProjectionSettingRow = { key: string; value: string };

export type PlaylistProjectionIndex = {
  kind: "playlist-local-projection-chunks";
  version: 1;
  encoding: "canonical-json-utf8";
  parts: number;
  bytes: number;
  sha256: string;
};

export type PlaylistProjectionSettingsBundle = {
  index: PlaylistProjectionIndex;
  /** Part rows first and the index last, so non-transactional diagnostics never advertise incomplete parts. */
  rows: PlaylistProjectionSettingRow[];
  partKeys: string[];
};

const PART_KEY_DIGITS = 6;
const MAX_PARTS = 999_999;

export function playlistProjectionPartKey(index: number) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= MAX_PARTS) throw new Error("invalid playlist projection part index");
  return `${PLAYLIST_PROJECTION_PART_PREFIX}${String(index).padStart(PART_KEY_DIGITS, "0")}`;
}

function canonicalReplacer(_key: string, value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((key) => [key, (value as Record<string, unknown>)[key]]));
}

export function canonicalPlaylistProjectionJSON(value: unknown) {
  const json = JSON.stringify(value, canonicalReplacer);
  if (json === undefined) throw new Error("playlist projection is not JSON serializable");
  return json;
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function encodedBytes(value: unknown) {
  return new TextEncoder().encode(encodeURIComponent(JSON.stringify(value))).length;
}

/**
 * Match the existing bridge's conservative `chunks()` accounting. Snapshot
 * rows and delta changes are duplicated under `rows` and `changes` while the
 * batch is sized, so both real wire shapes must fit the old 12 KB heuristic.
 */
export function playlistProjectionSettingEnvelopeBytes(row: PlaylistProjectionSettingRow) {
  const change = {
    seq: Number.MAX_SAFE_INTEGER,
    entity: "settings",
    key: row.key,
    operation: "upsert",
    row,
  };
  const snapshot = encodedBytes({
    schemaVersion: 1,
    snapshotId: "f".repeat(64),
    entity: "settings",
    rows: [row],
    changes: [row],
  });
  const delta = encodedBytes({
    schemaVersion: 1,
    after: Number.MAX_SAFE_INTEGER - 1,
    next: Number.MAX_SAFE_INTEGER,
    hasMore: true,
    rows: [change],
    changes: [change],
  });
  return Math.max(snapshot, delta);
}

function assertWireSafe(row: PlaylistProjectionSettingRow, maximum: number) {
  const size = playlistProjectionSettingEnvelopeBytes(row);
  if (size > maximum || size >= PLAYLIST_PROJECTION_HARD_ENCODED_BYTES) {
    throw new Error(`playlist projection setting exceeds bridge limit: ${row.key} (${size} bytes)`);
  }
}

function splitForSettings(json: string, maximum: number) {
  const symbols = [...json];
  const values: string[] = [];
  let offset = 0;
  while (offset < symbols.length) {
    if (values.length >= MAX_PARTS) throw new Error("playlist projection has too many parts");
    const key = playlistProjectionPartKey(values.length);
    let low = offset + 1;
    let high = symbols.length;
    let accepted = offset;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const value = JSON.stringify(symbols.slice(offset, middle).join(""));
      const size = playlistProjectionSettingEnvelopeBytes({ key, value });
      if (size <= maximum && size < PLAYLIST_PROJECTION_HARD_ENCODED_BYTES) {
        accepted = middle;
        low = middle + 1;
      } else high = middle - 1;
    }
    if (accepted === offset) throw new Error("playlist projection character cannot fit bridge envelope");
    values.push(symbols.slice(offset, accepted).join(""));
    offset = accepted;
  }
  return values;
}

export async function encodePlaylistProjectionSettings(
  projection: unknown,
  maximumEncodedBytes = PLAYLIST_PROJECTION_MAX_ENCODED_BYTES,
): Promise<PlaylistProjectionSettingsBundle> {
  if (!Number.isSafeInteger(maximumEncodedBytes) || maximumEncodedBytes < 1_024
      || maximumEncodedBytes > PLAYLIST_PROJECTION_MAX_ENCODED_BYTES) {
    throw new Error("invalid playlist projection bridge limit");
  }
  const json = canonicalPlaylistProjectionJSON(projection);
  const bytes = new TextEncoder().encode(json).length;
  const values = splitForSettings(json, maximumEncodedBytes);
  const partRows = values.map((value, index) => ({ key: playlistProjectionPartKey(index), value: JSON.stringify(value) }));
  const index: PlaylistProjectionIndex = {
    kind: "playlist-local-projection-chunks",
    version: PLAYLIST_PROJECTION_TRANSPORT_VERSION,
    encoding: "canonical-json-utf8",
    parts: partRows.length,
    bytes,
    sha256: await sha256(json),
  };
  const indexRow = { key: PLAYLIST_PROJECTION_INDEX_KEY, value: JSON.stringify(index) };
  for (const row of [...partRows, indexRow]) assertWireSafe(row, maximumEncodedBytes);
  return { index, rows: [...partRows, indexRow], partKeys: partRows.map((row) => row.key) };
}

function rowsToMap(rows: Iterable<PlaylistProjectionSettingRow> | ReadonlyMap<string, string>) {
  if (typeof (rows as ReadonlyMap<string, string>).get === "function") {
    return new Map((rows as ReadonlyMap<string, string>).entries());
  }
  const result = new Map<string, string>();
  for (const row of rows as Iterable<PlaylistProjectionSettingRow>) {
    if (result.has(row.key)) throw new Error(`duplicate playlist projection setting: ${row.key}`);
    result.set(row.key, row.value);
  }
  return result;
}

function parseIndex(raw: string | undefined): PlaylistProjectionIndex {
  let value: Partial<PlaylistProjectionIndex> | null = null;
  try { value = JSON.parse(raw || "null"); } catch {}
  if (!value || value.kind !== "playlist-local-projection-chunks"
      || value.version !== PLAYLIST_PROJECTION_TRANSPORT_VERSION
      || value.encoding !== "canonical-json-utf8"
      || !Number.isSafeInteger(value.parts) || Number(value.parts) < 1 || Number(value.parts) > MAX_PARTS
      || !Number.isSafeInteger(value.bytes) || Number(value.bytes) < 0
      || !/^[a-f0-9]{64}$/.test(String(value.sha256 || ""))) {
    throw new Error("invalid playlist projection index");
  }
  return value as PlaylistProjectionIndex;
}

export async function decodePlaylistProjectionSettings(
  rows: Iterable<PlaylistProjectionSettingRow> | ReadonlyMap<string, string>,
): Promise<unknown> {
  const settings = rowsToMap(rows);
  const index = parseIndex(settings.get(PLAYLIST_PROJECTION_INDEX_KEY));
  const presentParts = [...settings.keys()].filter((key) => key.startsWith(PLAYLIST_PROJECTION_PART_PREFIX));
  if (presentParts.length !== index.parts) throw new Error("playlist projection part count mismatch");
  let json = "";
  for (let part = 0; part < index.parts; part += 1) {
    const key = playlistProjectionPartKey(part);
    if (!settings.has(key)) throw new Error(`missing playlist projection part: ${key}`);
    let value: unknown;
    try { value = JSON.parse(settings.get(key)!); } catch { throw new Error(`invalid playlist projection part: ${key}`); }
    if (typeof value !== "string") throw new Error(`invalid playlist projection part: ${key}`);
    json += value;
  }
  if (new TextEncoder().encode(json).length !== index.bytes) throw new Error("playlist projection byte count mismatch");
  if (await sha256(json) !== index.sha256) throw new Error("playlist projection checksum mismatch");
  return JSON.parse(json);
}

/** Keys from an older, larger generation that the integrating DB batch must delete. */
export function stalePlaylistProjectionPartKeys(existingKeys: Iterable<string>, bundle: PlaylistProjectionSettingsBundle) {
  const active = new Set(bundle.partKeys);
  return [...existingKeys]
    .filter((key) => key.startsWith(PLAYLIST_PROJECTION_PART_PREFIX) && !active.has(key))
    .sort();
}
