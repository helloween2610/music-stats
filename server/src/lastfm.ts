import { LASTFM_ENABLED } from "./lastfm-policy";
// Incremental Last.fm sync. Runs from the cron trigger, so each run stays small:
// free Workers allow ~50 subrequests and 10 ms CPU per invocation.
import type { Env } from "./index";

const API = "https://ws.audioscrobbler.com/2.0/";
const PAGE_SIZE = 200;
const MAX_PAGES_PER_RUN = 5; // free plan: ~10 ms CPU per run
// Regular runs re-read yesterday and today (Vietnam time). Once per day and on a manual sync the
// caller requests seven days, catching scrobbles submitted several days late after offline listening.
// Scrobbles deleted or edited on Last.fm in the complete window are reconciled too. If the last stored
// scrobble is older than the selected window (server stopped for days), start from it so nothing skips.
const VN_OFFSET = 7 * 3600;

export type LastfmSyncOptions = { lookbackDays?: number; nowMs?: number };

/** 00:00 Vietnam time at the start of a calendar-day window, as Unix seconds. */
export function startOfLastfmWindowVN(lookbackDays = 2, nowMs = Date.now()) {
  const days = Math.max(2, Math.min(7, Math.trunc(lookbackDays) || 2));
  const vnNow = nowMs / 1000 + VN_OFFSET;
  return Math.floor(vnNow / 86400) * 86400 - (days - 1) * 86400 - VN_OFFSET;
}

export function lastfmLookbackDays(manual: boolean, lastSevenDay: string | null | undefined, today: string) {
  return manual || lastSevenDay !== today ? 7 : 2;
}

interface Scrobble {
  uts: number;
  artist: string;
  title: string;
  album: string;
}

interface NativeCandidate {
  id: number;
  played_at: number;
  lastfm_uts: number | null;
  reconciliation_start: number;
  reconciliation_end: number;
  artist: string;
  title: string;
  album: string | null;
  track_id: string | null;
  key_title: string | null;
  key_artist: string | null;
  key_album_artist: string | null;
  key_album: string | null;
}

function reconcileKey(value: string) {
  return value.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
}

function nativeIdentityTier(candidate: NativeCandidate, scrobble: Scrobble) {
  const title = reconcileKey(scrobble.title);
  const artist = reconcileKey(scrobble.artist);
  const album = reconcileKey(scrobble.album);
  // Canonical track keys are stronger than the event labels. Album is always
  // required: otherwise two editions with the same title/artist are unsafe.
  const canonical = !!candidate.track_id
    && candidate.key_title === title
    && (candidate.key_artist === artist || candidate.key_album_artist === artist)
    && !!album && candidate.key_album === album;
  if (canonical) return 0;
  const raw = reconcileKey(candidate.title) === title
    && reconcileKey(candidate.artist) === artist
    && !!album && reconcileKey(candidate.album ?? "") === album;
  return raw ? 1 : null;
}

function sameScore(a: { owned: boolean; tier: number; distance: number }, b: { owned: boolean; tier: number; distance: number }) {
  return a.owned === b.owned && a.tier === b.tier && a.distance === b.distance;
}

function nativeEndpointDistance(lastfmAt: number, candidate: NativeCandidate) {
  return Math.min(
    Math.abs(candidate.reconciliation_start - lastfmAt),
    Math.abs(candidate.reconciliation_end - lastfmAt),
  );
}

async function fetchPage(env: Env, from: number, page: number) {
  const qs = new URLSearchParams({
    method: "user.getrecenttracks",
    user: env.LASTFM_USER,
    api_key: env.LASTFM_API_KEY,
    format: "json",
    limit: String(PAGE_SIZE),
    from: String(from),
    page: String(page),
  });
  const res = await fetch(`${API}?${qs}`);
  if (!res.ok) throw new Error(`Last.fm HTTP ${res.status}`);
  const body: any = await res.json();
  if (body.error) throw new Error(`Last.fm error ${body.error}: ${body.message}`);
  const list = body.recenttracks?.track ?? [];
  const tracks: Scrobble[] = (Array.isArray(list) ? list : [list])
    .filter((t: any) => t.date?.uts) // skip "now playing"
    .map((t: any) => ({
      uts: Number(t.date.uts),
      artist: t.artist["#text"],
      title: t.name,
      album: t.album?.["#text"] ?? "",
    }));
  return { tracks, totalPages: Number(body.recenttracks?.["@attr"]?.totalPages ?? 1) || 1 };
}

function vnParts(uts: number) {
  const d = new Date((uts + VN_OFFSET) * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}

export async function syncLastfm(env: Env, options: LastfmSyncOptions = {}): Promise<{ fetched: number; inserted: number; reconciled: number; deleted: number; complete: boolean; lookbackDays: number }> {
  const lookbackDays = Math.max(2, Math.min(7, Math.trunc(options.lookbackDays ?? 2) || 2));
  if (!LASTFM_ENABLED) return { fetched: 0, inserted: 0, reconciled: 0, deleted: 0, complete: false, lookbackDays };
  const floor = Date.parse(`${env.LASTFM_FROM}T00:00:00+07:00`) / 1000;
  // Native is the primary source, so an old/missing Last.fm row must never
  // expand this request beyond the explicit reconciliation window.
  const from = Math.max(floor, startOfLastfmWindowVN(lookbackDays, options.nowMs));

  // Last.fm returns newest first, so walk from the last page (oldest) upward:
  // if a run stops early, the next run resumes from what was stored.
  const first = await fetchPage(env, from, 1);
  const pages = Math.min(first.totalPages, MAX_PAGES_PER_RUN);
  const scrobbles: Scrobble[] = [];
  for (let p = first.totalPages; p > first.totalPages - pages; p--) {
    scrobbles.push(...(p === 1 ? first.tracks : (await fetchPage(env, from, p)).tracks));
  }

  const minUts = scrobbles.reduce((value, item) => Math.min(value, item.uts), Number.POSITIVE_INFINITY);
  const maxUts = scrobbles.reduce((value, item) => Math.max(value, item.uts), 0);
  const native = Number.isFinite(minUts) ? (await env.DB.prepare(
    `SELECT p.id, p.played_at,p.lastfm_uts,
       COALESCE(p.native_started_at,p.played_at) reconciliation_start,
       COALESCE(p.completed_at,p.played_at) reconciliation_end,
       p.artist,p.title,p.album,p.track_id,t.key_title,t.key_artist,t.key_album_artist,t.key_album
     FROM plays p LEFT JOIN tracks t ON t.id=p.track_id
     WHERE p.source = 'native' AND (
       COALESCE(p.native_started_at,p.played_at) BETWEEN ?1 AND ?2
       OR COALESCE(p.completed_at,p.played_at) BETWEEN ?1 AND ?2
       OR p.lastfm_uts BETWEEN ?1 AND ?2
     )`,
  ).bind(minUts - 180, maxUts + 180).all<NativeCandidate>()).results : [];
  const matchedNative = new Map<number, Scrobble>();
  const matchedScrobbles = new Set<Scrobble>();
  const edges = scrobbles.flatMap((scrobble) => native.flatMap((candidate) => {
    const tier = nativeIdentityTier(candidate, scrobble);
    // Once a canonical native row owns a Last.fm timestamp, that ownership is
    // durable even when its observed completion was outside the original
    // endpoint window. Otherwise a later cron can recreate the deleted Last.fm
    // fallback. Raw-label identity is deliberately insufficient here so two
    // editions that share a title/artist cannot inherit each other's owner.
    const owned = candidate.lastfm_uts === scrobble.uts && tier === 0;
    const distance = owned ? 0 : nativeEndpointDistance(scrobble.uts, candidate);
    return tier == null || (!owned && distance > 180) ? [] : [{ candidate, scrobble, owned, tier, distance }];
  }));
  const byNative = new Map<number, typeof edges>();
  const byScrobble = new Map<Scrobble, typeof edges>();
  for (const edge of edges) {
    byNative.set(edge.candidate.id, [...(byNative.get(edge.candidate.id) ?? []), edge]);
    byScrobble.set(edge.scrobble, [...(byScrobble.get(edge.scrobble) ?? []), edge]);
  }
  for (const candidate of native) {
    const nativeEdges = (byNative.get(candidate.id) ?? [])
      .sort((a, b) => Number(b.owned) - Number(a.owned) || a.tier - b.tier || a.distance - b.distance || a.scrobble.uts - b.scrobble.uts);
    const edge = nativeEdges[0];
    if (!edge || (nativeEdges[1] && sameScore(edge, nativeEdges[1]))) continue;
    const scrobbleEdges = (byScrobble.get(edge.scrobble) ?? [])
      .sort((a, b) => Number(b.owned) - Number(a.owned) || a.tier - b.tier || a.distance - b.distance || a.candidate.id - b.candidate.id);
    if (scrobbleEdges[0] !== edge || (scrobbleEdges[1] && sameScore(edge, scrobbleEdges[1]))) continue;
    matchedNative.set(candidate.id, edge.scrobble);
    matchedScrobbles.add(edge.scrobble);
  }
  const unmatched = scrobbles.filter((scrobble) => !matchedScrobbles.has(scrobble));

  let reconciled = 0;
  let reconciledDuplicateDeletes = 0;
  if (matchedNative.size) {
    const update = env.DB.prepare("UPDATE plays SET lastfm_uts = ?2 WHERE id = ?1 AND source = 'native' AND lastfm_uts IS NOT ?2");
    const results = await env.DB.batch([...matchedNative].map(([id, scrobble]) => update.bind(id, scrobble.uts)));
    reconciled = results.reduce((n, r) => n + (r.meta.changes ?? 0), 0);

    // A native event can arrive after the same scrobble was already stored.
    // Once the native row owns that Last.fm timestamp, remove the stale fallback row.
    const removeFallback = env.DB.prepare(
      `DELETE FROM plays WHERE source = 'lastfm' AND lastfm_uts = ?1
       AND artist = ?2 AND title = ?3 AND COALESCE(album,'') = COALESCE(?4,'')`,
    );
    const removed = await env.DB.batch([...matchedNative.values()].map((scrobble) =>
      removeFallback.bind(scrobble.uts, scrobble.artist, scrobble.title, scrobble.album || null)));
    reconciledDuplicateDeletes = removed.reduce((n, r) => n + (r.meta.changes ?? 0), 0);
  }

  const insert = env.DB.prepare(
    `INSERT OR IGNORE INTO plays (source, played_at, play_date, hour, minute, title, artist, album, lastfm_uts)
     VALUES ('lastfm', ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?1)`,
  );
  let inserted = 0;
  for (let i = 0; i < unmatched.length; i += 100) {
    const batch = unmatched.slice(i, i + 100).map((s) => {
      const v = vnParts(s.uts);
      return insert.bind(s.uts, v.date, v.hour, v.minute, s.title, s.artist, s.album || null);
    });
    const results = await env.DB.batch(batch);
    inserted += results.reduce((n, r) => n + (r.meta.changes ?? 0), 0);
  }

  // Deleted / edited scrobbles: only when this run saw the whole window, and never when Last.fm
  // suddenly returns nothing or less than half of what is stored (an API hiccup, not deletions).
  const complete = pages === first.totalPages;
  let deleted = reconciledDuplicateDeletes;
  if (complete && scrobbles.length) {
    const { results: stored } = await env.DB.prepare(
      "SELECT id, lastfm_uts AS uts, artist, title FROM plays WHERE source = 'lastfm' AND lastfm_uts > ?1",
    ).bind(from).all<{ id: number; uts: number; artist: string; title: string }>();
    const seen = new Set(scrobbles.map((s) => `${s.uts}|${s.artist}|${s.title}`));
    const gone = stored.filter((r) => !seen.has(`${r.uts}|${r.artist}|${r.title}`));
    if (gone.length && gone.length * 2 <= stored.length) {
      const del = env.DB.prepare("DELETE FROM plays WHERE id = ?1");
      for (let i = 0; i < gone.length; i += 100) {
        const res = await env.DB.batch(gone.slice(i, i + 100).map((r) => del.bind(r.id)));
        deleted += res.reduce((n, r) => n + (r.meta.changes ?? 0), 0);
      }
    }
  }

  await env.DB.prepare(
    "INSERT INTO sync_state (key, value, updated_at) VALUES ('lastfm', ?1, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = ?1, updated_at = datetime('now')",
  )
    .bind(JSON.stringify({ fetched: scrobbles.length, inserted, reconciled, deleted, lookbackDays, at: options.nowMs ?? Date.now() }))
    .run();

  return { fetched: scrobbles.length, inserted, reconciled, deleted, complete, lookbackDays };
}
