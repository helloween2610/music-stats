import type { Env } from './index';
import { requestDependencies, revisionQuery, STATISTICS_CACHE_SCHEMA } from './cacheDependencies';

/** Same dependency set as the history + All time chart used by the native player. */
export async function nativePlayerVersion(env: Env, day: string) {
  const plan = requestDependencies(new URL('https://stats/history/songs?asOf=' + day), day)!;
  // Native uses rank/best/plays/minutes, not history lastPlayedAt.
  delete plan.dependencies.libraryActivity;
  const q = revisionQuery(plan.dependencies);
  const row = await env.DB.prepare(`SELECT ${q.sql} AS ranks,
    COALESCE((SELECT revision FROM cache_revisions WHERE domain='library-identity' AND period='*'),0) AS identity`)
    .bind(...q.args).first<{ranks: string; identity: number}>();
  return {
    day,
    ranks: `native-v1:${STATISTICS_CACHE_SCHEMA}${env.LASTFM_FROM}:${row?.ranks ?? '0'}`,
    identity: `identity-v1:${row?.identity ?? 0}`,
  };
}

/** One small snapshot. No play aggregation, metadata JSON, pagination or counters. */
export async function nativeLibraryIdentity(env: Env, expected: string) {
  const revision = async () => {
    const row = await env.DB.prepare("SELECT revision FROM cache_revisions WHERE domain='library-identity' AND period='*'").first<{revision:number}>();
    return `identity-v1:${row?.revision ?? 0}`;
  };
  const before = await revision();
  if (expected !== before) return null;
  const {results: rows} = await env.DB.prepare('SELECT id,title,artist,album,apple_pid FROM tracks ORDER BY id').all();
  if (await revision() !== before) return null;
  return {revision: before, rows};
}
