import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMOTIONAL_TAGS,
  filterTracksByEmotions,
  mergeEmotionalTagsState,
  normalizeTagList,
} from '../../../shared/emotional-tags.ts';

test('F58: 9 Mood tags (01..09), deduplicates & ignores unknown keys', () => {
  assert.equal(EMOTIONAL_TAGS.length, 9);
  assert.deepEqual(normalizeTagList(['mood_01', 'mood_01', 'unknown', 'mood_09']), [
    'mood_01',
    'mood_09',
  ]);
});

test('F58: filters by ANY vs ALL Mood tags and searches by title/artist/album', () => {
  const tracks = [
    { trackId: 't1', title: 'Moonshield', artist: 'In Flames', album: 'The Jester Race', tags: ['mood_02', 'mood_03'] },
    { trackId: 't2', title: 'Stardust', artist: 'Xandria', album: 'Sacrificium', tags: ['mood_02', 'mood_04'] },
    { trackId: 't3', title: 'Time', artist: 'Wintersun', album: 'Time I', tags: ['mood_08'] },
  ];

  assert.deepEqual(
    filterTracksByEmotions(tracks, ['mood_02', 'mood_03'], 'any').map(t => t.trackId),
    ['t1', 't2'],
  );
  assert.deepEqual(
    filterTracksByEmotions(tracks, ['mood_02', 'mood_03'], 'all').map(t => t.trackId),
    ['t1'],
  );
  assert.deepEqual(
    filterTracksByEmotions(tracks, ['mood_02'], 'any', 'sacrificium').map(t => t.trackId),
    ['t2'],
  );
});

test('F58: last-write-wins merge preserves offline updates cleanly without duplication', () => {
  const local = {
    version: 1,
    byTrackId: {
      t1: { trackId: 't1', tags: ['mood_01', 'mood_08'], updatedAt: '2026-12-25T05:00:00Z' },
    },
  };
  const remote = {
    version: 1,
    byTrackId: {
      t1: { trackId: 't1', tags: ['mood_01'], updatedAt: '2026-12-25T04:00:00Z' },
      t2: { trackId: 't2', tags: ['mood_06'], updatedAt: '2026-12-25T03:00:00Z' },
    },
  };
  const merged = mergeEmotionalTagsState(local, remote);
  assert.deepEqual(merged.byTrackId.t1.tags, ['mood_01', 'mood_08']);
  assert.deepEqual(merged.byTrackId.t2.tags, ['mood_06']);
});
