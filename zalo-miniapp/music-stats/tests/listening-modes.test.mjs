import test from 'node:test';
import assert from 'node:assert/strict';
import { buildListeningModes } from '../../../shared/listening-modes.ts';

function vnTs(isoLocal) {
  return Math.floor(Date.parse(`${isoLocal}+07:00`) / 1000);
}

test('F76: 5-mode sum equals total plays, multi-mode session counts 1 session / 3 plays, no ranking coeff on duration', () => {
  const plays = [
    { id: 1, trackId: 'T1', title: 'Focus Song', artist: 'Artist A', durationSeconds: 300, playedAt: vnTs('2026-12-20T10:00:00'), playDate: '2026-12-20', context: 'work' },
    { id: 2, trackId: 'T2', title: 'Book Song', artist: 'Artist B', durationSeconds: 240, playedAt: vnTs('2026-12-20T10:06:00'), playDate: '2026-12-20', context: 'read' },
    { id: 3, trackId: 'T3', title: 'Legacy Song', artist: 'Artist C', durationSeconds: 180, playedAt: vnTs('2026-12-20T10:12:00'), playDate: '2026-12-20', context: null },
  ];
  const res = buildListeningModes(plays, { from: '2026-12-20', to: '2026-12-20' });

  const sumPlays = res.buckets.reduce((s, b) => s + b.playCount, 0);
  assert.equal(sumPlays, 3);
  assert.equal(res.totalPlays, 3);
  assert.equal(res.totalSessions, 1);
  // Full nominal duration (300 + 240 + 180 = 720s), not reduced by Work/Read coefficients
  assert.equal(res.totalNominalDurationSeconds, 720);

  const byMode = Object.fromEntries(res.buckets.map(b => [b.mode, b]));
  assert.equal(byMode.work.playCount, 1);
  assert.equal(byMode.work.nominalDurationSeconds, 300);
  assert.equal(byMode.work.sessionCount, 1);
  assert.equal(byMode.read.playCount, 1);
  assert.equal(byMode.read.sessionCount, 1);
  assert.equal(byMode.unknown.playCount, 1);
  assert.equal(byMode.unknown.sessionCount, 1);
});

test('F76: behavioral groups (readOnly, multiMode, backgroundToIntentional)', () => {
  const plays = [
    // Track R1: 3 Read plays, 0 Unknown -> qualifies for readOnly
    { id: 1, trackId: 'R1', title: 'Read Pure', artist: 'Mono', durationSeconds: 200, playedAt: vnTs('2026-12-10T20:00:00'), playDate: '2026-12-10', context: 'read' },
    { id: 2, trackId: 'R1', title: 'Read Pure', artist: 'Mono', durationSeconds: 200, playedAt: vnTs('2026-12-11T20:00:00'), playDate: '2026-12-11', context: 'read' },
    { id: 3, trackId: 'R1', title: 'Read Pure', artist: 'Mono', durationSeconds: 200, playedAt: vnTs('2026-12-12T20:00:00'), playDate: '2026-12-12', context: 'read' },

    // Track R2: 3 Read + 1 Unknown -> rejected from readOnly, rejected from multiMode (only 1 confirmed mode)
    { id: 4, trackId: 'R2', title: 'Read Mixed Unknown', artist: 'Mono', durationSeconds: 200, playedAt: vnTs('2026-12-10T21:00:00'), playDate: '2026-12-10', context: 'read' },
    { id: 5, trackId: 'R2', title: 'Read Mixed Unknown', artist: 'Mono', durationSeconds: 200, playedAt: vnTs('2026-12-11T21:00:00'), playDate: '2026-12-11', context: 'read' },
    { id: 6, trackId: 'R2', title: 'Read Mixed Unknown', artist: 'Mono', durationSeconds: 200, playedAt: vnTs('2026-12-12T21:00:00'), playDate: '2026-12-12', context: 'read' },
    { id: 7, trackId: 'R2', title: 'Read Mixed Unknown', artist: 'Mono', durationSeconds: 200, playedAt: vnTs('2026-12-13T21:00:00'), playDate: '2026-12-13', context: 'unknown' },

    // Track B1: 2 background plays (sleep + work) BEFORE 2 intentional normal plays on 2 distinct days -> qualifies for multiMode + backgroundToIntentional
    { id: 8, trackId: 'B1', title: 'Rising Gem', artist: 'Xandria', durationSeconds: 250, playedAt: vnTs('2026-12-10T23:00:00'), playDate: '2026-12-10', context: 'sleep' },
    { id: 9, trackId: 'B1', title: 'Rising Gem', artist: 'Xandria', durationSeconds: 250, playedAt: vnTs('2026-12-11T10:00:00'), playDate: '2026-12-11', context: 'work' },
    { id: 10, trackId: 'B1', title: 'Rising Gem', artist: 'Xandria', durationSeconds: 250, playedAt: vnTs('2026-12-12T15:00:00'), playDate: '2026-12-12', context: 'normal', hasIntent: true },
    { id: 11, trackId: 'B1', title: 'Rising Gem', artist: 'Xandria', durationSeconds: 250, playedAt: vnTs('2026-12-14T15:00:00'), playDate: '2026-12-14', context: 'normal', hasIntent: true },

    // Track B2: 2 background plays BEFORE 2 normal plays on SAME day -> qualifies for multiMode, rejected from backgroundToIntentional
    { id: 12, trackId: 'B2', title: 'Same Day Normal', artist: 'Epica', durationSeconds: 250, playedAt: vnTs('2026-12-10T10:00:00'), playDate: '2026-12-10', context: 'work' },
    { id: 13, trackId: 'B2', title: 'Same Day Normal', artist: 'Epica', durationSeconds: 250, playedAt: vnTs('2026-12-11T10:00:00'), playDate: '2026-12-11', context: 'work' },
    { id: 14, trackId: 'B2', title: 'Same Day Normal', artist: 'Epica', durationSeconds: 250, playedAt: vnTs('2026-12-12T10:00:00'), playDate: '2026-12-12', context: 'normal', hasIntent: true },
    { id: 15, trackId: 'B2', title: 'Same Day Normal', artist: 'Epica', durationSeconds: 250, playedAt: vnTs('2026-12-12T16:00:00'), playDate: '2026-12-12', context: 'normal', hasIntent: true },
  ];

  const res = buildListeningModes(plays, { from: '2026-12-10', to: '2026-12-15' });
  assert.deepEqual(res.behaviors.readOnly.map(x => x.trackId), ['R1']);
  assert.deepEqual(res.behaviors.multiMode.map(x => x.trackId).sort(), ['B1', 'B2']);
  assert.deepEqual(res.behaviors.backgroundToIntentional.map(x => x.trackId), ['B1']);
});
