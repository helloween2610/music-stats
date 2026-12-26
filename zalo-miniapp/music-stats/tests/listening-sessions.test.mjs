import test from 'node:test';
import assert from 'node:assert/strict';
import { buildListeningSessions } from '../../../shared/listening-sessions.ts';

// Helper: VN time (UTC+7) YYYY-MM-DD HH:mm:ss -> unix seconds
function vnTs(isoLocal) {
  return Math.floor(Date.parse(`${isoLocal}+07:00`) / 1000);
}

test('F73: 20m track at 10:00 followed by track at 10:50 stays in same session (<= 30m gap)', () => {
  const plays = [
    { id: 1, trackId: 'T1', title: 'Long Epic', artist: 'Wintersun', durationSeconds: 1200, playedAt: vnTs('2026-12-20T10:00:00'), playDate: '2026-12-20', context: 'normal' },
    { id: 2, trackId: 'T2', title: 'Next Track', artist: 'Wintersun', durationSeconds: 240, playedAt: vnTs('2026-12-20T10:50:00'), playDate: '2026-12-20', context: 'normal' },
  ];
  const res = buildListeningSessions(plays, { from: '2026-12-20', to: '2026-12-20' });
  assert.equal(res.sessions.length, 1);
  assert.equal(res.sessions[0].playCount, 2);
  assert.equal(res.sessions[0].nominalDurationSeconds, 1440);
  assert.equal(res.sessions[0].spanDurationSeconds, 54 * 60); // 10:00 -> 10:54
  assert.equal(res.sessions[0].items[1].gapFromPreviousSeconds, 1800);
});

test('F73: 20m track at 10:00 followed by track at 10:50:01 splits into two sessions (> 30m gap)', () => {
  const plays = [
    { id: 1, trackId: 'T1', title: 'Long Epic', artist: 'Wintersun', durationSeconds: 1200, playedAt: vnTs('2026-12-20T10:00:00'), playDate: '2026-12-20', context: 'normal' },
    { id: 2, trackId: 'T2', title: 'Next Track', artist: 'Wintersun', durationSeconds: 240, playedAt: vnTs('2026-12-20T10:50:01'), playDate: '2026-12-20', context: 'normal' },
  ];
  const res = buildListeningSessions(plays, { from: '2026-12-20', to: '2026-12-20' });
  assert.equal(res.sessions.length, 2);
  assert.equal(res.summary.sessionCount, 2);
});

test('F73 (T04): midnight crossing 23:55 -> 00:15 stays one session, belongs to startDate, flags continuedFromPreviousDay on next day', () => {
  const plays = [
    { id: 10, trackId: 'A', title: 'Late Song', artist: 'MONO', durationSeconds: 300, playedAt: vnTs('2026-12-20T23:55:00'), playDate: '2026-12-20', context: 'normal' },
    { id: 11, trackId: 'B', title: 'Midnight Song', artist: 'MONO', durationSeconds: 300, playedAt: vnTs('2026-12-21T00:15:00'), playDate: '2026-12-21', context: 'sleep' },
  ];
  // On 2026-12-20: counted as 1 session crossing midnight
  const day1 = buildListeningSessions(plays, { from: '2026-12-20', to: '2026-12-20' });
  assert.equal(day1.sessions.length, 1);
  assert.equal(day1.sessions[0].crossesMidnight, true);
  assert.equal(day1.sessions[0].startDate, '2026-12-20');
  assert.equal(day1.sessions[0].endDate, '2026-12-21');
  assert.equal(day1.sessions[0].modes.normal, 1);
  assert.equal(day1.sessions[0].modes.sleep, 1);

  // On 2026-12-21 with includeOverlappingRange: visible as continuedFromPreviousDay, NOT double-counted in sessionCount
  const day2 = buildListeningSessions(plays, { from: '2026-12-21', to: '2026-12-21' }, { includeOverlappingRange: true });
  assert.equal(day2.sessions.length, 1);
  assert.equal(day2.sessions[0].continuedFromPreviousDay, true);
  assert.equal(day2.summary.sessionCount, 0);
});

test('F73 (T02 & T03): preserves true repeats (A, A, B), flags overlaps, separates timestamp-less plays to unassigned', () => {
  const plays = [
    { id: 1, trackId: 'A', title: 'Song A', artist: 'Epica', durationSeconds: 300, playedAt: vnTs('2026-12-20T14:00:00'), playDate: '2026-12-20', context: 'work' },
    { id: 2, trackId: 'A', title: 'Song A', artist: 'Epica', durationSeconds: 300, playedAt: vnTs('2026-12-20T14:02:00'), playDate: '2026-12-20', context: 'work' },
    { id: 3, trackId: 'B', title: 'Song B', artist: 'Aephanemer', durationSeconds: 250, playedAt: vnTs('2026-12-20T14:10:00'), playDate: '2026-12-20', context: 'read' },
    { id: 4, trackId: null, title: 'Unmatched Date Only', artist: 'Unknown', durationSeconds: 200, playedAt: null, completedAt: null, playDate: '2026-12-20', context: 'unknown' },
  ];
  const res = buildListeningSessions(plays, { from: '2026-12-20', to: '2026-12-20' });
  assert.equal(res.sessions.length, 1);
  assert.deepEqual(res.sessions[0].items.map(i => i.trackId), ['A', 'A', 'B']);
  assert.equal(res.sessions[0].repeatCount, 1);
  assert.equal(res.sessions[0].hasOverlap, true);
  assert.equal(res.unassigned.length, 1);
  assert.equal(res.summary.totalPlays, 4);
  assert.equal(res.summary.assignedPlays, 3);
  assert.equal(res.summary.unassignedPlays, 1);
});

test('F73: estimates start time when only completedAt + durationSeconds are available', () => {
  const plays = [
    { id: 20, trackId: 'C', title: 'Completed Only', artist: 'Kalmah', durationSeconds: 300, playedAt: null, completedAt: vnTs('2026-12-20T09:05:00'), playDate: '2026-12-20', context: 'normal' },
  ];
  const res = buildListeningSessions(plays, { from: '2026-12-20', to: '2026-12-20' });
  assert.equal(res.sessions.length, 1);
  assert.equal(res.sessions[0].startTimeLabel, '09:00');
  assert.equal(res.sessions[0].endTimeLabel, '09:05');
  assert.equal(res.sessions[0].hasEstimatedTiming, true);
});


test('F73: when playedAt === completedAt (completion timestamp), estimates start from duration', () => {
  const res = buildListeningSessions(
    [
      {
        id: 'eq1',
        trackId: 'TR1',
        title: 'Seven Min Track',
        artist: 'Pain of Salvation',
        durationSeconds: 420,
        playedAt: vnTs('2026-12-19T22:51:00'),
        completedAt: vnTs('2026-12-19T22:51:00'),
        playDate: '2026-12-19',
        context: 'normal',
      },
    ],
    { from: '2026-12-19', to: '2026-12-19' },
  );

  assert.equal(res.sessions.length, 1);
  assert.equal(res.sessions[0].startTimeLabel, '22:44');
  assert.equal(res.sessions[0].endTimeLabel, '22:51');
  assert.equal(res.sessions[0].nominalDurationSeconds, 420);
  assert.equal(res.sessions[0].spanDurationSeconds, 420);
});
