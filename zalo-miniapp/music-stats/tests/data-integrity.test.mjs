import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/data-integrity.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('F28: native play counted once, back-to-back replays not flagged duplicate, pending separated from review', async () => {
  const mod = await loadModule();

  const report = mod.evaluateIntegrityReport({
    window: '30',
    range: { from: '2026-11-22', to: '2026-12-21' },
    computedAt: '2026-12-21T12:00:00Z',
    reconciliationCutoff: 1700000000,
    baselineTotal: 1500,
    undatedPlays: 4,
    plays: [
      // Same canonical ID repeated in input is counted once
      { id: 101, source: 'native', played_at: 1700001000, play_date: '2026-12-20', hour: 10, title: 'Moonshield', artist: 'In Flames', track_id: 't1', native_event_id: 'ev_1', apple_music_event_id: 'ap_1' },
      { id: 101, source: 'native', played_at: 1700001000, play_date: '2026-12-20', hour: 10, title: 'Moonshield', artist: 'In Flames', track_id: 't1', native_event_id: 'ev_1', apple_music_event_id: 'ap_1' },
      // Back-to-back replay with distinct native_event_id must NOT be DUP_SOURCE
      { id: 102, source: 'native', played_at: 1700001300, play_date: '2026-12-20', hour: 10, title: 'Moonshield', artist: 'In Flames', track_id: 't1', native_event_id: 'ev_2', apple_music_event_id: 'ap_2' },
      // Pending native play (not yet reconciled) -> pending group, NOT review
      { id: 103, source: 'native', played_at: 1700002000, play_date: '2026-12-21', hour: 11, title: 'Colony', artist: 'In Flames', track_id: 't2', native_event_id: 'ev_3' },
      // Missing hour -> missing group
      { id: 104, source: 'lark', played_at: null, play_date: '2026-12-19', hour: null, title: 'Jester', artist: 'In Flames', track_id: 't3' },
    ],
    bonusEvidence: [
      { rule_type: 'intentional_start', track_id: 't1', award_local_date: '2026-12-20', award_completed_at: 1700001000 },
    ],
  });

  assert.equal(report.canonicalPlays, 4);
  assert.equal(report.baselineTotal, 1500);
  assert.equal(report.undatedPlays, 4);
  assert.equal(report.ratios.verifiedHour.num, 3);
  assert.equal(report.ratios.verifiedHour.den, 4);
  assert.equal(report.ratios.knownIntent.num, 1);
  assert.equal(report.ratios.knownContext.num, 3);
  assert.equal(report.groups.pending.length, 1);
  assert.equal(report.groups.pending[0].code, 'SYNC_PENDING');
  assert.equal(report.groups.review.length, 0);
  assert.equal(report.groups.missing.length, 1);
  assert.equal(report.groups.missing[0].code, 'MISSING_EVIDENCE');
});

test('F28: detects DUP_SOURCE, TIME_CONFLICT, ALIAS_CONFLICT with deterministic stable keys', async () => {
  const mod = await loadModule();

  const input = {
    window: '30',
    range: { from: '2026-11-22', to: '2026-12-21' },
    computedAt: '2026-12-21T12:00:00Z',
    plays: [
      { id: 201, source: 'native', played_at: 1700001000, play_date: '2026-12-20', hour: 10, title: 'Song', artist: 'Artist', track_id: 't1', native_event_id: 'dup_ev', apple_music_event_id: 'ap_a' },
      { id: 202, source: 'native', played_at: 1700001005, play_date: '2026-12-20', hour: 10, title: 'Song', artist: 'Artist', track_id: 't1', native_event_id: 'dup_ev', apple_music_event_id: 'ap_b', lastfm_uts: 1700002000 },
    ],
    danglingAliases: [{ key_artist: 'band', key_title: 'old song', track_id: 'missing_tid', origin: 'manual' }],
  };

  const r1 = mod.evaluateIntegrityReport(input);
  const r2 = mod.evaluateIntegrityReport(input);

  assert.deepEqual(r1.groups.review.map(i => i.key), r2.groups.review.map(i => i.key));
  assert.ok(r1.groups.review.some(i => i.code === 'DUP_SOURCE'));
  assert.ok(r1.groups.review.some(i => i.code === 'TIME_CONFLICT'));
  assert.ok(r1.groups.review.some(i => i.code === 'ALIAS_CONFLICT'));
  assert.equal(r1.uncheckableRules[0].code, 'COUNT_GAP');
});
