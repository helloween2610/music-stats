import {attachSleepPlay,normalizeSleepContext} from './sleepListening';
import {appleCountWindow,reconcileAppleCounts} from './appleMusicCounts';
import type { Env } from "./index";
import { matchKey } from "./match";

const VN_OFFSET = 7 * 3600;
const MAX_EVENTS = 100;
const RECONCILE_WINDOW_SECONDS = 180;

export interface NativePlayEvent {
  sleepContext?: unknown;
  eventId?: unknown;
  persistentId?: unknown;
  trackId?: unknown;
  title?: unknown;
  artist?: unknown;
  album?: unknown;
  startedAt?: unknown;
  completedAt?: unknown;
  duration?: unknown;
  device?: unknown;
  startReason?: unknown;
  startIntentId?: unknown;
  sourcePosition?: unknown;
  inLibrary?: unknown;
}

interface PlayCandidate {
  id: number;
  source: "lastfm"|"native";
  played_at: number;
  title: string;
  artist: string;
  album: string | null;
  track_id: string | null;
}

interface TrackIdentity {
  id: string;
  apple_pid: string | null;
  key_title: string | null;
  key_artist: string | null;
  key_album_artist: string | null;
  key_album: string | null;
}

interface NativeTwinCandidate {
  id:number;
  source:"native";
  played_at:number;
  title:string;
  artist:string;
  album:string|null;
  track_id:string|null;
  native_event_id: string;
  native_started_at: number | null;
  completed_at: number | null;
  native_device: string | null;
}

function text(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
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

function normalizedIdentity(value: unknown) {
  return matchKey(typeof value === "string" ? value : "");
}

/** Apple Music can expose the same cloud recording through two local library
 * rows whose only metadata difference is Vietnamese diacritics. Keep this
 * looser identity private to the strict cross-device capture check; the
 * normal Last.fm/native matcher must continue to respect canonical track IDs
 * and album editions. */
function crossDeviceTextIdentity(value: unknown) {
  return normalizedIdentity(value)
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[đĐ]/g, (letter) => letter === "Đ" ? "D" : "d");
}

function sameCrossDeviceRecording(
  event: { title: string; artist: string; album: string; resolvedTrackId: string | null },
  candidate: PlayCandidate,
) {
  if (identityTier(event, candidate) != null) return true;
  const eventAlbum = crossDeviceTextIdentity(event.album);
  const candidateAlbum = crossDeviceTextIdentity(candidate.album);
  return !!eventAlbum && !!candidateAlbum
    && crossDeviceTextIdentity(event.title) === crossDeviceTextIdentity(candidate.title)
    && crossDeviceTextIdentity(event.artist) === crossDeviceTextIdentity(candidate.artist)
    && eventAlbum === candidateAlbum;
}

/** A known-but-different canonical track is never eligible. Text fallback is
 * deliberately album-bounded; a missing album cannot silently join editions
 * that share title and artist. */
function identityTier(
  event: { title: string; artist: string; album: string; resolvedTrackId: string | null },
  candidate: PlayCandidate,
) {
  if (event.resolvedTrackId && candidate.track_id) {
    return event.resolvedTrackId === candidate.track_id ? 0 : null;
  }
  if (normalizedIdentity(event.title) !== normalizedIdentity(candidate.title)
    || normalizedIdentity(event.artist) !== normalizedIdentity(candidate.artist)) return null;
  const eventAlbum = normalizedIdentity(event.album);
  const candidateAlbum = normalizedIdentity(candidate.album);
  return eventAlbum && candidateAlbum && eventAlbum === candidateAlbum ? 1 : null;
}

function sameScore(a: { tier: number; distance: number }, b: { tier: number; distance: number }) {
  return a.tier === b.tier && a.distance === b.distance;
}

/** Last.fm clients differ on whether their scrobble timestamp represents the
 * start or completion of a play. Native events retain both boundaries, so use
 * the nearer one without changing the canonical completed-at history time. */
function nativeEndpointDistance(lastfmAt: number, startedAt: number, completedAt: number) {
  return Math.min(Math.abs(lastfmAt - startedAt), Math.abs(lastfmAt - completedAt));
}

function nativeLibraryEventMilliseconds(eventId: string) {
  const match=/^native-library:[A-Za-z0-9._-]+:(\d{13})$/.exec(eventId);
  return match ? Number(match[1]) : null;
}

function nativeCaptureKind(eventId: string) {
  if (eventId.startsWith("native-library:")) return "library";
  if (eventId.startsWith("native-recovered:")) return "recovered";
  return "direct";
}

function sameCrossDeviceCapture(
  event: {
    eventId:string;device:string;title:string;artist:string;album:string;resolvedTrackId:string|null;
    startedAt:number;completedAt:number;
  },
  candidate: NativeTwinCandidate,
) {
  if(!candidate.native_device||candidate.native_device===event.device)return false;
  if(!sameCrossDeviceRecording(event,candidate))return false;

  const eventMs=nativeLibraryEventMilliseconds(event.eventId);
  const candidateMs=nativeLibraryEventMilliseconds(candidate.native_event_id);
  if(eventMs!=null&&candidateMs!=null&&Math.abs(eventMs-candidateMs)<=2_000)return true;

  // A suspended iPhone session can be recovered from the local playback
  // checkpoint while the Mac later observes the same completed Apple Music
  // library play. They use different event-id families, so the shared native
  // start/completion boundaries are the only stable cross-device identity.
  const kinds=new Set([nativeCaptureKind(event.eventId),nativeCaptureKind(candidate.native_event_id)]);
  const completionDistance=candidate.completed_at==null
    ? Number.POSITIVE_INFINITY
    : Math.abs(event.completedAt-candidate.completed_at);
  // A normal iPhone native completion has a UUID event id, while a Mac that
  // later receives the same Apple Music Cloud lastPlayedDate emits a
  // native-library observation. Their inferred starts can differ because the
  // library side reconstructs start = completion - catalog duration. Exact
  // cross-device completion is therefore the stable identity for this pair.
  // Require the library event's encoded capture time to corroborate that same
  // completion boundary; direct/direct events remain distinct.
  if(kinds.has("library")&&(kinds.has("direct")||kinds.has("recovered"))&&completionDistance<=1){
    const libraryMs=eventMs??candidateMs;
    const libraryCompleted=eventMs!=null?event.completedAt:candidate.completed_at;
    if(libraryMs!=null&&libraryCompleted!=null&&Math.abs(libraryMs/1000-libraryCompleted)<=2)return true;
  }
  return kinds.has("library")&&kinds.has("recovered")
    &&candidate.native_started_at!=null&&candidate.completed_at!=null
    &&Math.abs(event.startedAt-candidate.native_started_at)<=2
    &&Math.abs(event.completedAt-candidate.completed_at)<=3;
}

export async function importNativePlays(env: Env, body: unknown) {
  const raw = Array.isArray(body) ? body : Array.isArray((body as any)?.events) ? (body as any).events : [];
  if (!raw.length) return { error: "events_required" } as const;
  if (raw.length > MAX_EVENTS) return { error: "too_many_events" } as const;

  const now = Math.floor(Date.now() / 1000);
  const events = (raw as NativePlayEvent[]).map((event) => {
    const eventId = text(event.eventId, 80);
    const title = text(event.title, 500);
    const artist = text(event.artist, 500);
    const album = text(event.album, 500);
    const persistentId = text(event.persistentId, 80);
    const explicitTrackId = text(event.trackId, 80);
    const startedAt = Math.trunc(Number(event.startedAt));
    const completedAt = Math.trunc(Number(event.completedAt));
    const duration = Math.max(0, Math.trunc(Number(event.duration) || 0));
    const device = text(event.device, 40) || "app";
    const candidateReason = text(event.startReason, 40);
    const startReason = ["selected_play", "selected_play_from_here", "era_journey", "queue_tail", "external"].includes(candidateReason)
      ? candidateReason : "";
    const startIntentId = text(event.startIntentId, 128);
    const rawPosition = Number(event.sourcePosition);
    const sourcePosition = Number.isSafeInteger(rawPosition) && rawPosition >= 0 ? rawPosition : null;
    const inLibrary = typeof event.inLibrary === "boolean" ? event.inLibrary : null;
    // iPhone recovers context only from its durable frozen Sleep queue, exact
    // member and single-count completion. Keep generic AP/count recovery excluded.
    const apCompletion = /^apple-music:([a-f0-9]{16}):(\d+):c:1:(\d+)$/i.exec(eventId);
    const qualifiedSleepRecovery = device === 'ios' && apCompletion !== null
      && apCompletion[1].toLowerCase() === persistentId.toLowerCase()
      && Math.abs(Number(apCompletion[2])/1000-completedAt) <= 1
      && Number(apCompletion[3]) < Number(apCompletion[2]);
    const sleepContext = eventId.startsWith('native-recovered:')
      || (eventId.startsWith('apple-music:') && !qualifiedSleepRecovery)
      ? null : normalizeSleepContext(event.sleepContext);
    return { sleepEvidenceId:eventId, sleepContext: sleepContext && sleepContext.activatedAt <= completedAt ? sleepContext : null, eventId, title, artist, album, persistentId, explicitTrackId, startedAt, completedAt, duration, device,
      startReason, startIntentId, sourcePosition, inLibrary };
  });
  const invalidEvent = (event: typeof events[number]) => !/^[A-Za-z0-9._:-]{8,80}$/.test(event.eventId)
    || !event.title || !event.artist || !Number.isFinite(event.startedAt) || !Number.isFinite(event.completedAt)
    || event.completedAt < now - 180 * 86400 || event.completedAt > now + 600
    || event.startedAt > event.completedAt;
  const isLegacyRecovery = (event: typeof events[number]) => event.eventId.startsWith("native-recovered:");
  const held = events.filter(event => !invalidEvent(event) && isLegacyRecovery(event));
  for (const event of held) {
    await env.DB.prepare("INSERT OR IGNORE INTO native_recovery_evidence(event_id,payload_json,reason) VALUES(?1,?2,?3)")
      .bind(event.eventId,JSON.stringify(event),"checkpoint_is_not_completion_evidence").run();
  }
  const rejected = events.filter(event => invalidEvent(event) || isLegacyRecovery(event));
  const valid = events.filter(event => !invalidEvent(event) && !isLegacyRecovery(event));
  const rejectedEvents = rejected.map(event => ({eventId:event.eventId || null,
    error:invalidEvent(event) ? "invalid_event" : "recovery_evidence_only"}));
  if (!valid.length) {
    return {
      error: "all_events_rejected", received: events.length, valid: 0, inserted: 0,
      reconciled: 0, duplicates: 0, rejected: rejected.length,
      acceptedEventIds: [] as string[], acceptedStartIntentIds: [] as string[], rejectedEvents,
    } as const;
  }

  const resolveTrack = env.DB.prepare(
    `SELECT id, apple_pid, key_title, key_artist, key_album_artist, key_album
     FROM tracks
     WHERE in_library = 1
       AND (id = NULLIF(?1, '') OR apple_pid = NULLIF(?2, '')
         OR (key_title = ?3 AND (key_artist = ?4 OR key_album_artist = ?4)))
     ORDER BY id`,
  );
  const resolvedEvents = [] as Array<typeof valid[number] & { resolvedTrackId: string | null }>;
  for (const event of valid) {
    if (event.inLibrary === false) {
      rejectedEvents.push({ eventId: event.eventId || null, error: "not_in_library" });
      continue;
    }
    const titleKey = matchKey(event.title);
    const artistKey = matchKey(event.artist);
    const albumKey = matchKey(event.album);
    const rows = (await resolveTrack.bind(event.explicitTrackId, event.persistentId, titleKey, artistKey)
      .all<TrackIdentity>()).results;
    const explicit = event.explicitTrackId
      ? rows.find((row) => row.id === event.explicitTrackId)
      : undefined;
    const persistent = !explicit && event.persistentId
      ? rows.find((row) => normalizedIdentity(row.apple_pid) === normalizedIdentity(event.persistentId))
      : undefined;
    const textual = !explicit && !persistent ? rows.filter((row) => {
      if (row.key_title !== titleKey || (row.key_artist !== artistKey && row.key_album_artist !== artistKey)) return false;
      return albumKey ? row.key_album === albumKey : true;
    }) : [];
    const resolvedTrackId = explicit?.id ?? persistent?.id ?? (textual.length === 1 ? textual[0].id : null);
    if (!resolvedTrackId && event.inLibrary !== true) {
      rejectedEvents.push({ eventId: event.eventId || null, error: "not_in_library" });
      continue;
    }
    resolvedEvents.push({
      ...event,
      resolvedTrackId,
    });
  }
  if (!resolvedEvents.length) {
    return {
      received: events.length, valid: valid.length, inserted: 0,
      reconciled: 0, duplicates: 0, rejected: rejectedEvents.length,
      acceptedEventIds: [] as string[], acceptedStartIntentIds: [] as string[], rejectedEvents,
    } as const;
  }

  // Save evidence before acknowledging any retry/alias. Count-only late updates
  // remain meaningful even when their latest play was already imported.
  for(const event of resolvedEvents){
    const window=appleCountWindow(event.eventId);
    if(window&&event.resolvedTrackId){
      await env.DB.prepare('INSERT OR IGNORE INTO apple_music_count_windows VALUES(?1,?2,?3,?4,?5)')
        .bind(event.eventId,event.resolvedTrackId,window.after,window.through,window.count).run();
    }
  }

  const insert = env.DB.prepare(
    `INSERT OR IGNORE INTO plays (
       source, played_at, play_date, hour, minute, title, artist, album, track_id,
       lastfm_uts, match_tried, native_event_id, native_started_at, completed_at, native_device,
       start_reason, start_intent_id, source_position
     ) VALUES (
       'native', ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
       NULL, 0, ?9, ?10, ?11, ?12, NULLIF(?13,''), NULLIF(?14,''), ?15
     )`,
  );
  const findDuplicate = env.DB.prepare(
    "SELECT id FROM plays WHERE source = 'native' AND (native_event_id = ?1 OR apple_music_event_id = ?1) LIMIT 1",
  );
  const updateDuplicate = env.DB.prepare(
    `UPDATE plays SET played_at = ?2, play_date = ?3, hour = ?4, minute = ?5,
       native_started_at = ?6, completed_at = ?2, native_device = ?7,
       start_reason = COALESCE(NULLIF(?8,''),start_reason),
       start_intent_id = COALESCE(NULLIF(?9,''),start_intent_id),
       source_position = COALESCE(?10,source_position)
     WHERE id = ?1 AND source = 'native' AND
       (played_at IS NOT ?2 OR completed_at IS NOT ?2 OR play_date IS NOT ?3 OR hour IS NOT ?4 OR minute IS NOT ?5
        OR native_started_at IS NOT ?6 OR native_device IS NOT ?7
        OR (NULLIF(?8,'') IS NOT NULL AND start_reason IS NOT NULLIF(?8,''))
        OR (NULLIF(?9,'') IS NOT NULL AND start_intent_id IS NOT NULLIF(?9,''))
        OR (?10 IS NOT NULL AND source_position IS NOT ?10))`,
  );
  const findCandidates = env.DB.prepare(
    `SELECT id, source, played_at, title, artist, album, track_id FROM plays
     WHERE source = 'lastfm' AND played_at BETWEEN ?1 AND ?2
     ORDER BY played_at, id`,
  );
  const findNativeTwins = env.DB.prepare(
    `SELECT id,source,played_at,title,artist,album,track_id,native_event_id,native_started_at,completed_at,native_device
     FROM plays
     WHERE source='native' AND COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%' AND (native_started_at BETWEEN ?1 AND ?2 OR completed_at BETWEEN ?3 AND ?4)
     ORDER BY id`,
  );
  const reconcile = env.DB.prepare(
    `UPDATE plays SET
       source = 'native', played_at = ?2, play_date = ?3, hour = ?4, minute = ?5,
       title = ?6, artist = ?7, album = ?8,
       track_id = COALESCE(?9, track_id),
       lastfm_uts = COALESCE(lastfm_uts, played_at), match_tried = 0,
       native_event_id = ?10, native_started_at = ?11, completed_at = ?12, native_device = ?13,
       start_reason = NULLIF(?14,''), start_intent_id = NULLIF(?15,''), source_position = ?16
     WHERE id = ?1 AND source = 'lastfm'`,
  );

  let inserted = 0;
  let reconciled = 0;
  let duplicates = 0;
  const acceptedEventIds: string[] = [];
  const pending: Array<typeof resolvedEvents[number]> = [];
  for (const event of resolvedEvents) {
    // completedAt remains the canonical moment for native history. startedAt
    // is an additional reconciliation endpoint only; neither changes ordering.
    const vn = vnParts(event.completedAt);
    if(event.eventId.startsWith('apple-music:')) {
      if(await env.DB.prepare('SELECT event_id FROM apple_music_deleted_events WHERE event_id=?1').bind(event.eventId).first()) {
        duplicates+=1;acceptedEventIds.push(event.eventId);continue;
      }
      const alias=await env.DB.prepare('SELECT play_id FROM apple_music_capture_aliases WHERE event_id=?1').bind(event.eventId).first<{play_id:number}>();
      if(alias){
        await attachSleepPlay(env,alias.play_id,event.sleepContext,event.sleepEvidenceId);
        duplicates+=1;acceptedEventIds.push(event.eventId);continue;
      }
    }
    const duplicate = await findDuplicate.bind(event.eventId).first<{ id: number }>();
    if (duplicate) {
      await attachSleepPlay(env,duplicate.id,event.sleepContext,event.sleepEvidenceId);
      if (!event.eventId.startsWith('apple-music:')) await updateDuplicate.bind(duplicate.id, event.completedAt, vn.date, vn.hour, vn.minute,
        event.startedAt, event.device, event.startReason, event.startIntentId, event.sourcePosition).run();
      duplicates += 1;
      acceptedEventIds.push(event.eventId);
      continue;
    }
    const databaseTwins=(await findNativeTwins.bind(
      event.startedAt-3,event.startedAt+3,event.completedAt-1,event.completedAt+1,
    ).all<NativeTwinCandidate>()).results
      .filter(candidate=>sameCrossDeviceCapture(event,candidate));
    const batchTwin=pending.find(candidate=>sameCrossDeviceCapture(event,{
      id:-1,source:'native',played_at:candidate.completedAt,title:candidate.title,artist:candidate.artist,
      album:candidate.album||null,track_id:candidate.resolvedTrackId,native_event_id:candidate.eventId,
      native_started_at:candidate.startedAt,completed_at:candidate.completedAt,native_device:candidate.device,
    }));
    if(databaseTwins.length===1||batchTwin){
      if(databaseTwins.length===1)await attachSleepPlay(env,databaseTwins[0].id,event.sleepContext,event.sleepEvidenceId);
      else if(batchTwin && !batchTwin.sleepContext){batchTwin.sleepContext=event.sleepContext;batchTwin.sleepEvidenceId=event.sleepEvidenceId;}
      duplicates+=1;
      acceptedEventIds.push(event.eventId);
      continue;
    }
    pending.push(event);
  }

  const candidateMatches = new Map<string, PlayCandidate>();
  if (pending.length) {
    const minEndpoint = Math.min(...pending.flatMap((event) => [event.startedAt, event.completedAt]));
    const maxEndpoint = Math.max(...pending.flatMap((event) => [event.startedAt, event.completedAt]));
    const candidates = (await findCandidates
      .bind(minEndpoint - RECONCILE_WINDOW_SECONDS, maxEndpoint + RECONCILE_WINDOW_SECONDS)
      .all<PlayCandidate>()).results;
    const edges = pending.flatMap((event) => candidates.flatMap((candidate) => {
      const tier = identityTier(event, candidate);
      const distance = nativeEndpointDistance(candidate.played_at, event.startedAt, event.completedAt);
      return tier == null || distance > RECONCILE_WINDOW_SECONDS
        ? [] : [{ event, candidate, tier, distance }];
    }));
    // Require a mutual unique best edge. Equal candidates/events are left in
    // the reconciliation queue rather than being joined by arbitrary order.
    const bestForEvent = new Map<string, typeof edges>();
    const bestForCandidate = new Map<number, typeof edges>();
    for (const edge of edges) {
      const eventRows = bestForEvent.get(edge.event.eventId) ?? [];
      const candidateRows = bestForCandidate.get(edge.candidate.id) ?? [];
      bestForEvent.set(edge.event.eventId, [...eventRows, edge]);
      bestForCandidate.set(edge.candidate.id, [...candidateRows, edge]);
    }
    for (const event of pending) {
      const eventEdges = (bestForEvent.get(event.eventId) ?? [])
        .sort((a, b) => a.tier - b.tier || a.distance - b.distance || a.candidate.id - b.candidate.id);
      const edge = eventEdges[0];
      if (!edge || (eventEdges[1] && sameScore(edge, eventEdges[1]))) continue;
      const candidateEdges = (bestForCandidate.get(edge.candidate.id) ?? [])
        .sort((a, b) => a.tier - b.tier || a.distance - b.distance || a.event.eventId.localeCompare(b.event.eventId));
      if (candidateEdges[0] !== edge || (candidateEdges[1] && sameScore(edge, candidateEdges[1]))) continue;
      candidateMatches.set(event.eventId, edge.candidate);
    }
  }

  for (const event of pending) {
    const vn = vnParts(event.completedAt);
    // AP is account-wide evidence, not proof of playback on the observing device.
    // Resolve through the canonical recording; local persistent IDs differ by device.
    if(event.resolvedTrackId){
      const isAP=event.eventId.startsWith('apple-music:');
      const twins=(await env.DB.prepare(`SELECT id,native_event_id,apple_music_event_id FROM plays
        WHERE source='native' AND COALESCE(native_event_id,'') NOT LIKE 'apple-music:count:%' AND track_id=?1 AND completed_at BETWEEN ?2 AND ?3
          AND ABS(completed_at-?5)<=120
          AND (?4=1 OR native_event_id LIKE 'apple-music:%') ORDER BY id`)
        .bind(event.resolvedTrackId,event.completedAt-120,event.completedAt+120,isAP?1:0,event.completedAt)
        .all<{id:number;native_event_id:string;apple_music_event_id:string|null}>()).results;
      if(twins.length===1){
        const twin=twins[0];
        await attachSleepPlay(env,twin.id,event.sleepContext,event.sleepEvidenceId);
        if(isAP){
          await env.DB.batch([
            env.DB.prepare('INSERT OR IGNORE INTO apple_music_capture_aliases VALUES(?1,?2)').bind(event.eventId,twin.id),
            env.DB.prepare("UPDATE plays SET apple_music_event_id=COALESCE(apple_music_event_id,?2) WHERE id=?1 AND native_event_id NOT LIKE 'apple-music:%'").bind(twin.id,event.eventId),
          ]);
        }else{
          // Native arrival replaces inferred provenance but retains AP evidence.
          await env.DB.prepare(`UPDATE plays SET apple_music_event_id=native_event_id,native_event_id=?2,
            native_device=?3,native_started_at=?4,completed_at=?5,played_at=?5,play_date=?6,hour=?7,minute=?8,
            start_reason=NULLIF(?9,''),start_intent_id=NULLIF(?10,''),source_position=?11 WHERE id=?1`)
            .bind(twin.id,event.eventId,event.device,event.startedAt,event.completedAt,vn.date,vn.hour,vn.minute,
              event.startReason,event.startIntentId,event.sourcePosition).run();
        }
        reconciled+=1;acceptedEventIds.push(event.eventId);continue;
      }
    }
    const candidate = candidateMatches.get(event.eventId);
    let didReconcile = false;
    if (candidate) {
      const result = await reconcile.bind(candidate.id, event.completedAt, vn.date, vn.hour, vn.minute,
        event.title, event.artist, event.album || null, event.resolvedTrackId, event.eventId,
        event.startedAt, event.completedAt, event.device, event.startReason, event.startIntentId,
        event.sourcePosition).run();
      didReconcile = (result.meta.changes ?? 0) > 0;
      if (didReconcile) reconciled += 1;
    }
    if (!didReconcile) {
      const result = await insert.bind(event.completedAt, vn.date, vn.hour, vn.minute,
        event.title, event.artist, event.album || null, event.resolvedTrackId, event.eventId,
        event.startedAt, event.completedAt, event.device, event.startReason, event.startIntentId,
        event.sourcePosition).run();
      if ((result.meta.changes ?? 0) > 0) inserted += 1;
      else duplicates += 1;
    }
    if(event.sleepContext){
      const canonical=await findDuplicate.bind(event.eventId).first<{id:number}>();
      if(canonical)await attachSleepPlay(env,canonical.id,event.sleepContext,event.sleepEvidenceId);
      else {
        // INSERT triggers may merge an AP/native race. Reuse the same unique
        // capture predicate, never a playlist/time-window guess.
        const matches=(await findNativeTwins.bind(event.startedAt-3,event.startedAt+3,event.completedAt-1,event.completedAt+1).all<NativeTwinCandidate>()).results.filter(row=>sameCrossDeviceCapture(event,row));
        if(matches.length===1)await attachSleepPlay(env,matches[0].id,event.sleepContext,event.sleepEvidenceId);
        else throw new Error('sleep_play_canonical_unresolved');
      }
    }
    acceptedEventIds.push(event.eventId);
  }

  const estimatedCount=await reconcileAppleCounts(env,resolvedEvents.map(e=>e.resolvedTrackId).filter((id):id is string=>!!id));
  return {
    estimatedCount,
    ok: true, received: events.length, valid: valid.length, inserted, reconciled, duplicates,
    rejected: rejectedEvents.length, acceptedEventIds,
    acceptedStartIntentIds: [...new Set(resolvedEvents.filter(event=>acceptedEventIds.includes(event.eventId)).map(event=>event.startIntentId).filter(Boolean))],
    rejectedEvents,
  };
}
