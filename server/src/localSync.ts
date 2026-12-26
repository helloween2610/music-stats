import type { Env } from "./index";

export const LOCAL_SYNC_SCHEMA_VERSION = 2;

type SyncEntity =
  | "tracks"
  | "plays"
  | "aliases"
  | "rank_snapshots"
  | "board_periods"
  | "board"
  | "settings"
  | "notification_events"
  | "bonus_events"
  | "bonus_rule_settings";

type TableConfig = {
  entity: SyncEntity;
  table: string;
  keyExpression: string;
  compositeColumns?: readonly string[];
  minSchema?: number;
};

const TABLES: readonly TableConfig[] = [
  { entity: "tracks", table: "tracks", keyExpression: "id" },
  { entity: "plays", table: "plays", keyExpression: "CAST(id AS TEXT)" },
  { entity: "aliases", table: "aliases", keyExpression: "json_array(key_artist,key_title,key_album)", compositeColumns: ["key_artist", "key_title", "key_album"] },
  { entity: "rank_snapshots", table: "rank_snapshots", keyExpression: "json_array(kind,period,rank,source)", compositeColumns: ["kind", "period", "rank", "source"] },
  { entity: "board_periods", table: "board_periods", keyExpression: "period" },
  { entity: "board", table: "board", keyExpression: "json_array(period,slot,pos,entity)", compositeColumns: ["period", "slot", "pos", "entity"] },
  { entity: "settings", table: "settings", keyExpression: "key" },
  { entity: "notification_events", table: "notification_events", keyExpression: "id" },
  { entity: "bonus_events", table: "bonus_events", keyExpression: "event_id", minSchema: 2 },
  { entity: "bonus_rule_settings", table: "bonus_rule_settings", keyExpression: "rule_type", minSchema: 2 },
] as const;

const TABLE_BY_ENTITY = new Map<SyncEntity, TableConfig>(TABLES.map((config) => [config.entity, config]));
const D1_MAX_BOUND_PARAMETERS = 100;

type Row = Record<string, unknown>;

async function sha256(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function boundedInteger(value: string | null, fallback: number, minimum: number, maximum: number) {
  if (value == null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) return fallback;
  return Math.min(Math.max(parsed, minimum), maximum);
}

function requestedSchema(url?:URL){return url?.searchParams.get("schema")==="2"?2:1;}
function configFor(entity: string | null,schema=1) {
  const config=entity ? TABLE_BY_ENTITY.get(entity as SyncEntity) ?? null : null;
  return config&&(config.minSchema??1)<=schema?config:null;
}

export async function localSyncManifest(env: Pick<Env, "DB" | "LASTFM_FROM">,url?:URL) {
  const schema=requestedSchema(url);
  const [cursorRow, countRows] = await Promise.all([
    env.DB.prepare("SELECT cursor FROM local_sync_manifest_state WHERE id=1").first<{ cursor: number }>(),
    env.DB.prepare("SELECT entity,row_count FROM local_sync_manifest_counts").all<{ entity: SyncEntity; row_count: number }>(),
  ]);
  const cursor = Number(cursorRow?.cursor ?? 0);
  const counts = new Map((countRows.results ?? []).map((row) => [row.entity, Number(row.row_count ?? 0)]));
  const tables = TABLES.filter(config=>(config.minSchema??1)<=schema).map((config) => ({
    entity: config.entity,
    rows: counts.get(config.entity) ?? 0,
  }));
  const manifest = { schemaVersion: schema, cursor, lastfmFrom: env.LASTFM_FROM, tables };
  return { ...manifest, checksum: await sha256(manifest) };
}

/**
 * Return one resumable full-snapshot page. rowid is deliberately used only as
 * a transport cursor; the native database always applies rows by domain key.
 */
export async function localSyncSnapshot(env: Pick<Env, "DB">, url: URL) {
  const schema=requestedSchema(url);
  const config = configFor(url.searchParams.get("table"),schema);
  if (!config) return { error: "invalid_table" } as const;
  const after = boundedInteger(url.searchParams.get("after"), 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = boundedInteger(url.searchParams.get("limit"), 500, 1, 1000);
  const result = await env.DB.prepare(
    `SELECT rowid AS __sync_cursor, * FROM ${config.table} WHERE rowid>?1 ORDER BY rowid LIMIT ?2`,
  ).bind(after, limit + 1).all<Row & { __sync_cursor: number }>();
  const fetched = result.results ?? [];
  const hasMore = fetched.length > limit;
  const page = fetched.slice(0, limit);
  const rows = page.map((source) => {
    const { __sync_cursor: _cursor, ...row } = source;
    return row;
  });
  const next = page.length ? Number(page[page.length - 1].__sync_cursor) : after;
  const payload = {
    schemaVersion: schema,
    table: config.entity,
    after,
    next,
    hasMore,
    rows,
  };
  return { ...payload, checksum: await sha256(payload) };
}

type ChangeRow = {
  seq: number;
  entity: SyncEntity;
  entity_key: string;
  operation: "upsert" | "delete";
};

async function currentRows(env: Pick<Env, "DB">, config: TableConfig, keys: string[]) {
  if (!keys.length) return new Map<string, Row>();
  const rows = new Map<string, Row>();
  if (config.compositeColumns?.length) {
    const cols = config.compositeColumns;
    const tuples: unknown[][] = [];
    for (const key of keys) {
      try {
        const parsed = JSON.parse(key);
        if (Array.isArray(parsed) && parsed.length === cols.length) tuples.push(parsed);
      } catch {
        // Ignore malformed composite key.
      }
    }
    const chunkSize = Math.max(1, Math.floor(D1_MAX_BOUND_PARAMETERS / cols.length));
    for (let offset = 0; offset < tuples.length; offset += chunkSize) {
      const chunk = tuples.slice(offset, offset + chunkSize);
      const bindValues: unknown[] = [];
      const rowPlaceholders = chunk.map((tuple) => {
        const marks = tuple.map((val) => {
          bindValues.push(val);
          return `?${bindValues.length}`;
        });
        return `(${marks.join(",")})`;
      }).join(",");
      const result = await env.DB.prepare(
        `SELECT ${config.keyExpression} AS __sync_key, * FROM ${config.table} WHERE (${cols.join(",")}) IN (VALUES ${rowPlaceholders})`,
      ).bind(...bindValues).all<Row & { __sync_key: string }>();
      for (const source of result.results ?? []) {
        const { __sync_key: key, ...row } = source;
        rows.set(String(key), row);
      }
    }
    return rows;
  }
  const useIntegerPrimaryKey = config.entity === "plays";
  for (let offset = 0; offset < keys.length; offset += D1_MAX_BOUND_PARAMETERS) {
    const rawChunk = keys.slice(offset, offset + D1_MAX_BOUND_PARAMETERS);
    const bindValues = useIntegerPrimaryKey
      ? rawChunk.map((key) => Number(key)).filter((id) => Number.isSafeInteger(id))
      : rawChunk;
    if (!bindValues.length) continue;
    const placeholders = bindValues.map((_, index) => `?${index + 1}`).join(",");
    const whereColumn = useIntegerPrimaryKey ? "id" : config.keyExpression;
    const result = await env.DB.prepare(
      `SELECT ${config.keyExpression} AS __sync_key, * FROM ${config.table} WHERE ${whereColumn} IN (${placeholders})`,
    ).bind(...bindValues).all<Row & { __sync_key: string }>();
    for (const source of result.results ?? []) {
      const { __sync_key: key, ...row } = source;
      rows.set(String(key), row);
    }
  }
  return rows;
}

/**
 * Return the ordered changes after a durable cursor. Repeated changes to the
 * same row inside a page are collapsed to its latest state. A row deleted
 * after the change was recorded is returned as a delete, which makes replay
 * safe after retries or app reinstalls.
 */
export async function localSyncDelta(env: Pick<Env, "DB">, url: URL) {
  const schema=requestedSchema(url);
  const after = boundedInteger(url.searchParams.get("after"), 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = boundedInteger(url.searchParams.get("limit"), 200, 1, 500);
  const result = await env.DB.prepare(
    "SELECT seq,entity,entity_key,operation FROM local_sync_changes WHERE seq>?1 ORDER BY seq LIMIT ?2",
  ).bind(after, limit + 1).all<ChangeRow>();
  const fetched = result.results ?? [];
  const hasMore = fetched.length > limit;
  const page = fetched.slice(0, limit);
  const next = page.length ? Number(page[page.length - 1].seq) : after;

  const latest = new Map<string, ChangeRow>();
  for (const change of page) if(configFor(change.entity,schema))latest.set(`${change.entity}\u001f${change.entity_key}`, change);

  const byEntity = new Map<SyncEntity, ChangeRow[]>();
  for (const change of latest.values()) {
    const changes = byEntity.get(change.entity) ?? [];
    changes.push(change);
    byEntity.set(change.entity, changes);
  }

  const rowMaps = new Map<SyncEntity, Map<string, Row>>();
  await Promise.all([...byEntity].map(async ([entity, changes]) => {
    const config = TABLE_BY_ENTITY.get(entity);
    if (!config) return;
    const keys = [...new Set(changes.map((change) => change.entity_key))];
    rowMaps.set(entity, await currentRows(env, config, keys));
  }));

  const changes = [...latest.values()].sort((a, b) => a.seq - b.seq).map((change) => {
    const row = rowMaps.get(change.entity)?.get(change.entity_key) ?? null;
    return {
      seq: Number(change.seq),
      entity: change.entity,
      key: change.entity_key,
      operation: row ? "upsert" as const : "delete" as const,
      row,
    };
  });
  const payload = { schemaVersion: schema, after, next, hasMore, changes };
  return { ...payload, checksum: await sha256(payload) };
}

// Historical export remains the schema-v1 list for old tests/consumers.
export const localSyncTables = TABLES.filter(table=>(table.minSchema??1)===1).map(table=>table.entity);
export const localSyncTablesV2 = TABLES.map(table=>table.entity);
