import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMusicStory,
  mergeSavedStoriesState,
} from '../../../shared/music-story.ts';

test('F84 acceptance: 36/120 vs 20/100 produces exact percentage-point Vietnamese sentence with fact IDs', () => {
  const input = {
    periodKind: 'month',
    periodKey: '2026-11',
    from: '2026-11-01',
    to: '2026-11-30',
    naturalEnd: '2026-11-30',
    compareFrom: '2026-10-01',
    compareTo: '2026-10-31',
    revision: 'rev-1',
    totalPlays: 120,
    totalDurationSeconds: 36000,
    activeDays: 20,
    distinctTracks: 45,
    distinctArtists: 12,
    compareTotalPlays: 100,
    artists: [{ artist: 'Nghệ sĩ A', plays: 36 }],
    compareArtists: [{ artist: 'Nghệ sĩ A', plays: 20 }],
    topTracks: [{ trackId: 't1', title: 'Track 1', artist: 'Nghệ sĩ A', plays: 12 }],
    peakDay: { date: '2026-11-15', plays: 18 },
    topComeback: null,
  };

  const s1 = buildMusicStory(input);
  const s2 = buildMusicStory(input);

  assert.equal(
    s1.paragraphs[0].text,
    'Tháng này bạn nghe 120 lượt. Nghệ sĩ A chiếm 36 lượt (30%), tăng 10 điểm phần trăm so với tháng trước.',
  );
  // Deterministic
  assert.deepEqual(s1, s2);
  // Every paragraph has fact IDs
  for (const p of s1.paragraphs) {
    assert.ok(p.factIds.length > 0);
  }
});

test('F84 acceptance: missing comparison period omits comparison clause; saved copy remains immutable', () => {
  const noCompare = buildMusicStory({
    periodKind: 'month',
    periodKey: '2024-04',
    from: '2024-04-01',
    to: '2024-04-30',
    naturalEnd: '2024-04-30',
    compareFrom: null,
    compareTo: null,
    revision: 'rev-0',
    totalPlays: 50,
    totalDurationSeconds: 12000,
    activeDays: 10,
    distinctTracks: 20,
    distinctArtists: 5,
    compareTotalPlays: 0,
    artists: [{ artist: 'Epica', plays: 25 }],
    compareArtists: [],
    topTracks: [],
    peakDay: null,
    topComeback: null,
  });

  assert.equal(noCompare.paragraphs[0].text, 'Tháng này bạn nghe 50 lượt. Epica chiếm 25 lượt (50%).');
  assert.equal(noCompare.compareFrom, null);

  const saved = {
    version: 1,
    byId: {
      'story-1': { ...noCompare, id: 'story-1', savedAt: '2026-12-25T10:00:00Z', note: 'Tháng đầu tiên', deletedAt: null },
    },
  };
  const merged = mergeSavedStoriesState(saved, { version: 1, byId: {} });
  assert.equal(merged.byId['story-1'].note, 'Tháng đầu tiên');
  assert.equal(merged.byId['story-1'].paragraphs[0].text, noCompare.paragraphs[0].text);
});
