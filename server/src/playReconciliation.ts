import {transferSleepPlay} from './sleepListening';
import { invalidateHistoricalMonthsFrom } from "./history";
import type { Env } from "./index";
import { evaluateBonusForPlayIds } from "./bonusPlays";

type ReconciliationAction = "merge" | "delete" | "confirm";

type StoredCommand = {
  action: ReconciliationAction;
  play_ids_json: string;
  result_json: string;
};

function playIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0)))
    .sort((a, b) => a - b).slice(0, 100);
}

function commandId(value: unknown, action: ReconciliationAction, ids: number[]) {
  const supplied = String(value ?? "").trim();
  if (supplied && /^[A-Za-z0-9:_-]{12,128}$/.test(supplied)) return supplied;
  // Older installed clients do not send commandId. Play IDs are immutable, so
  // the deterministic compatibility key is safe and makes their retry
  // idempotent as well.
  return `legacy:${action}:${ids.join(",")}`;
}

async function syncCursor(env: Env) {
  const row = await env.DB.prepare("SELECT cursor FROM local_sync_manifest_state WHERE id=1")
    .first<{ cursor: number }>();
  return Number(row?.cursor ?? 0);
}

async function canonicalPlay(env: Env, id: number) {
  return env.DB.prepare("SELECT * FROM plays WHERE id=?1").bind(id).first<Record<string, unknown>>();
}

async function storedResult(env: Env, id: string, action: ReconciliationAction, idsJSON: string) {
  const stored = await env.DB.prepare(
    "SELECT action,play_ids_json,result_json FROM play_reconciliation_commands WHERE command_id=?1",
  ).bind(id).first<StoredCommand>();
  if (!stored) return null;
  if (stored.action !== action || stored.play_ids_json !== idsJSON) return { error: "command_conflict" } as const;
  try {
    return { ...JSON.parse(stored.result_json), replayed: true, syncCursor: await syncCursor(env) };
  } catch {
    return { error: "command_result_invalid" } as const;
  }
}

async function storedResultForInputs(env: Env, action: ReconciliationAction, idsJSON: string) {
  const stored = await env.DB.prepare(
    `SELECT action,play_ids_json,result_json FROM play_reconciliation_commands
     WHERE action=?1 AND play_ids_json=?2 ORDER BY created_at DESC LIMIT 1`,
  ).bind(action, idsJSON).first<StoredCommand>();
  if (!stored) return null;
  try {
    return { ...JSON.parse(stored.result_json), replayed: true, syncCursor: await syncCursor(env) };
  } catch {
    return { error: "command_result_invalid" } as const;
  }
}

function commandInsert(env: Env, id: string, action: ReconciliationAction, idsJSON: string, result: unknown) {
  return env.DB.prepare(
    `INSERT INTO play_reconciliation_commands(command_id,action,play_ids_json,result_json)
     VALUES(?1,?2,?3,?4)`,
  ).bind(id, action, idsJSON, JSON.stringify(result));
}

export async function reconcilePlays(env: Env, body: unknown) {
  const action = String((body as any)?.action || "") as ReconciliationAction;
  const ids = playIds((body as any)?.playIds);
  if (action !== "merge" && action !== "delete" && action !== "confirm") return { error: "invalid_action" } as const;
  if (!ids.length) return { error: "play_ids_required" } as const;
  const idsJSON = JSON.stringify(ids);
  const id = commandId((body as any)?.commandId, action, ids);
  const replay = await storedResult(env, id, action, idsJSON);
  if (replay) return replay;

  const placeholders = ids.map((_, index) => `?${index + 1}`).join(",");
  const rows = (await env.DB.prepare(
    `SELECT id, source, played_at, lastfm_uts, track_id, title, artist, reconciliation_reviewed_at,bonus_play_key,native_event_id,apple_music_event_id,native_device
     FROM plays WHERE id IN (${placeholders}) ORDER BY id`,
  ).bind(...ids).all<{
    id: number; source: string; played_at: number; lastfm_uts: number | null;
    track_id: string | null; title: string; artist: string;
    reconciliation_reviewed_at: string | null; bonus_play_key:string|null; native_event_id:string|null; apple_music_event_id:string|null; native_device:string|null;
  }>()).results;
  if (rows.length !== ids.length) {
    // The first response may have been lost after commit. A later UI retry can
    // legitimately carry a fresh commandId, so resolve the immutable action +
    // play-ID tuple to its durable acknowledgement before reporting missing.
    return await storedResultForInputs(env, action, idsJSON) ?? { error: "play_not_found" } as const;
  }

  if (action === "confirm") {
    if (rows.some((row) => row.source !== "native" && row.source !== "lastfm")) {
      return { error: "unsupported_play_source" } as const;
    }
    const canonical = { ok: true, action, confirmed: ids.length, playIds: ids, commandId: id } as const;
    const [result] = await env.DB.batch([env.DB.prepare(
      `UPDATE plays SET reconciliation_reviewed_at = COALESCE(reconciliation_reviewed_at, datetime('now'))
       WHERE id IN (${placeholders}) AND source IN ('native', 'lastfm')`,
    ).bind(...ids), commandInsert(env, id, action, idsJSON, canonical)]);
    if ((result.meta.changes ?? 0) < 0) return { error: "confirm_failed" } as const;
    const canonicalRows = await Promise.all(ids.map((playID) => canonicalPlay(env, playID)));
    return { ...canonical, plays: canonicalRows.filter(Boolean), syncCursor: await syncCursor(env) } as const;
  }

  if (action === "delete") {
    if (rows.some((row) => row.source !== "native" && row.source !== "lastfm")) {
      return { error: "unsupported_play_source" } as const;
    }
    const nextRows:number[]=[];
    for(const row of rows){
      const next=(await env.DB.prepare(`SELECT id FROM plays WHERE track_id IS NOT NULL AND
        (COALESCE(completed_at,played_at)>?1 OR (COALESCE(completed_at,played_at)=?1 AND id>?2))
        ORDER BY COALESCE(completed_at,played_at),id LIMIT 4`).bind(row.played_at,row.id).all<{id:number}>()).results;
      nextRows.push(...next.map(value=>Number(value.id)));
    }
    const canonical = { ok: true, action, deleted: ids.length, playIds: ids, commandId: id } as const;
    const apTombstones=rows.flatMap(row=>[row.apple_music_event_id,row.native_event_id?.startsWith('apple-music:')?row.native_event_id:null]).filter((value):value is string=>!!value);
    // Deleted plays still consume the counter evidence, so retries cannot
    // restore a play the user explicitly removed. Merges do NOT tombstone counts.
    const countDeletes=rows.map(row=>env.DB.prepare(`INSERT OR IGNORE INTO apple_music_count_deleted(play_key,track_id,at)
      SELECT COALESCE(native_event_id,'id:'||id||':'||played_at),track_id,COALESCE(completed_at,played_at) FROM plays WHERE id=?1 AND track_id IS NOT NULL`).bind(row.id));
    const results = await env.DB.batch([...countDeletes,env.DB.prepare(
      `DELETE FROM plays WHERE id IN (${placeholders}) AND source IN ('native', 'lastfm')`,
    ).bind(...ids), ...apTombstones.map(eventID=>env.DB.prepare('INSERT OR IGNORE INTO apple_music_deleted_events(event_id) VALUES(?1)').bind(eventID)), commandInsert(env, id, action, idsJSON, canonical)]);
    // D1 includes writes performed by local-sync/cache/bonus triggers in
    // meta.changes. The requested rows were resolved immediately above, so a
    // value larger than the direct delete count is expected and still means
    // the deletion committed successfully.
    if ((results[countDeletes.length].meta.changes ?? 0) < ids.length) return { error: "delete_failed" } as const;
    await evaluateBonusForPlayIds(env,nextRows);
    const earliestDeleteDate = rows.map(r => Number.isFinite(r.played_at) ? new Date((r.played_at + 7 * 3600) * 1000).toISOString().slice(0, 10) : "").filter(Boolean).sort()[0] ?? null;
    if (earliestDeleteDate) await invalidateHistoricalMonthsFrom(env.DB, earliestDeleteDate);
    return { ...canonical, syncCursor: await syncCursor(env) } as const;
  }

  if (rows.length !== 2) return { error: "merge_requires_two_plays" } as const;
  const isAP = (row: typeof rows[number]) => (row.native_device === 'ios' || row.native_device === 'mac') && !!row.native_event_id?.startsWith('apple-music:');
  if(rows.every(isAP)){
    const [keep,remove]=rows.slice().sort((a,b)=>a.id-b.id);
    if(!keep.track_id||keep.track_id!==remove.track_id||Math.abs(keep.played_at-remove.played_at)>2)
      return {error:'merge_requires_same_apple_music_capture'} as const;
    const canonical={ok:true,action,merged:1,keptPlayId:keep.id,removedPlayId:remove.id,commandId:id};
    await env.DB.batch([
      env.DB.prepare('UPDATE apple_music_capture_aliases SET play_id=?1 WHERE play_id=?2').bind(keep.id,remove.id),
      transferSleepPlay(env,remove.id,keep.id),
      env.DB.prepare('DELETE FROM plays WHERE id=?1').bind(remove.id),
      commandInsert(env,id,action,idsJSON,canonical),
    ]);
    await evaluateBonusForPlayIds(env,[keep.id]);
    return {...canonical,play:await canonicalPlay(env,keep.id),syncCursor:await syncCursor(env)} as const;
  }
  const ap = rows.find(isAP);
  if (ap) {
    const direct = rows.find(row => row.source === 'native' && row.native_device === ap.native_device && !isAP(row));
    if (!direct || direct.apple_music_event_id) return {error:'merge_requires_native_and_apple_music'} as const;
    if (!direct.track_id || direct.track_id !== ap.track_id) return {error:'merge_requires_same_track'} as const;
    const canonical = {ok:true,action,merged:1,keptPlayId:direct.id,removedPlayId:ap.id,commandId:id};
    await env.DB.batch([
      env.DB.prepare('UPDATE plays SET apple_music_event_id=?2 WHERE id=?1').bind(direct.id,ap.native_event_id),
      transferSleepPlay(env,ap.id,direct.id),
      env.DB.prepare('DELETE FROM plays WHERE id=?1').bind(ap.id),
      commandInsert(env,id,action,idsJSON,canonical),
    ]);
    await evaluateBonusForPlayIds(env,[direct.id]);
    return {...canonical,play:await canonicalPlay(env,direct.id),syncCursor:await syncCursor(env)} as const;
  }
  const native = rows.find((row) => row.source === "native");
  const lastfm = rows.find((row) => row.source === "lastfm");
  if (!native || !lastfm) return { error: "merge_requires_native_and_lastfm" } as const;

  const lastfmUts = lastfm.lastfm_uts ?? lastfm.played_at;
  const preserveLastfmBonus=!native.bonus_play_key&&!!lastfm.bonus_play_key;
  const keptBonusKey=native.bonus_play_key??lastfm.bonus_play_key??`play:${native.id}`;
  const canonical = {
    ok: true, action, merged: 1, keptPlayId: native.id, removedPlayId: lastfm.id,
    lastfmUts, commandId: id,
  } as const;
  const statements = [
    env.DB.prepare(
      `UPDATE plays SET lastfm_uts = ?2, track_id = COALESCE(track_id, ?3), match_tried = 0,bonus_play_key=?4
       WHERE id = ?1 AND source = 'native'`,
    ).bind(native.id, lastfmUts, lastfm.track_id,keptBonusKey),
    // A Last.fm-first award may already point at the row being promoted.
    // Relink it before DELETE so the trigger does not revoke valid evidence.
    env.DB.prepare(
      `UPDATE bonus_event_triggers SET play_id=?2,trigger_key=?3 WHERE play_id=?1 AND ?4=1`,
    ).bind(lastfm.id, native.id,keptBonusKey,preserveLastfmBonus?1:0),
    transferSleepPlay(env,lastfm.id,native.id),
    env.DB.prepare("DELETE FROM plays WHERE id = ?1 AND source = 'lastfm'").bind(lastfm.id),
    commandInsert(env, id, action, idsJSON, canonical),
  ];
  const [updated, _relinked, _sleep, removed] = await env.DB.batch(statements);
  if ((updated.meta.changes ?? 0) !== 1 || (removed.meta.changes ?? 0) !== 1) {
    return { error: "merge_failed" } as const;
  }
  await evaluateBonusForPlayIds(env,[native.id]);
  const earliestMergeDate = rows.map(r => Number.isFinite(r.played_at) ? new Date((r.played_at + 7 * 3600) * 1000).toISOString().slice(0, 10) : "").filter(Boolean).sort()[0] ?? null;
  if (earliestMergeDate) await invalidateHistoricalMonthsFrom(env.DB, earliestMergeDate);
  return { ...canonical, play: await canonicalPlay(env, native.id), syncCursor: await syncCursor(env) } as const;
}
