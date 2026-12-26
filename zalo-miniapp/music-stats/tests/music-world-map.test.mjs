import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMusicWorldMap,
  mergeArtistCountriesState,
  normalizeArtistKey,
} from '../../../shared/music-world-map.ts';

test('F92 acceptance: 10 plays (6 FI, 3 SE, 1 unknown) -> 90% coverage, total 10', () => {
  const artists = [
    { artist: 'Nightwish', plays: 6, durationSeconds: 1800, trackCount: 3, fiveStarCount: 2 },
    { artist: 'In Flames', plays: 3, durationSeconds: 900, trackCount: 2, fiveStarCount: 1 },
    { artist: 'Mystery Band', plays: 1, durationSeconds: 300, trackCount: 1, fiveStarCount: 0 },
  ];
  const state = {
    version: 1,
    byArtist: {
      [normalizeArtistKey('Nightwish')]: {
        artist: 'Nightwish',
        countryCode: 'FI',
        source: 'manual',
        updatedAt: '2026-12-25T10:00:00Z',
        isManual: true,
      },
      [normalizeArtistKey('In Flames')]: {
        artist: 'In Flames',
        countryCode: 'SE',
        source: 'manual',
        updatedAt: '2026-12-25T10:00:00Z',
        isManual: true,
      },
    },
  };

  const map = buildMusicWorldMap(artists, state, 'plays');
  assert.equal(map.totalPlays, 10);
  assert.equal(map.knownPlays, 9);
  assert.equal(map.unknownPlays, 1);
  assert.equal(map.coveragePct, 90);
  assert.equal(map.countries.length, 2);
  assert.equal(map.countries[0].code, 'FI');
  assert.equal(map.countries[0].plays, 6);
  assert.equal(map.countries[1].code, 'SE');
  assert.equal(map.countries[1].plays, 3);
  assert.equal(map.unknown.plays, 1);

  // Editing unknown artist country updates coverage to 100% without changing totalPlays
  const nextState = {
    version: 1,
    byArtist: {
      ...state.byArtist,
      [normalizeArtistKey('Mystery Band')]: {
        artist: 'Mystery Band',
        countryCode: 'NO',
        source: 'manual',
        updatedAt: '2026-12-25T10:05:00Z',
        isManual: true,
      },
    },
  };
  const updated = buildMusicWorldMap(artists, nextState, 'plays');
  assert.equal(updated.totalPlays, 10);
  assert.equal(updated.knownPlays, 10);
  assert.equal(updated.coveragePct, 100);
  assert.equal(updated.countries.length, 3);
});

test('F92: manual country overrides metadata and affinity averages cleanly without summing', () => {
  const local = {
    version: 1,
    byArtist: {
      [normalizeArtistKey('Xandria')]: {
        artist: 'Xandria',
        countryCode: 'DE',
        source: 'manual',
        updatedAt: '2026-12-24T10:00:00Z',
        isManual: true,
      },
    },
  };
  const remote = {
    version: 1,
    byArtist: {
      [normalizeArtistKey('Xandria')]: {
        artist: 'Xandria',
        countryCode: 'NL',
        source: 'metadata',
        updatedAt: '2026-12-25T12:00:00Z',
        isManual: false,
      },
    },
  };
  const merged = mergeArtistCountriesState(local, remote);
  assert.equal(merged.byArtist[normalizeArtistKey('Xandria')].countryCode, 'DE');

  const map = buildMusicWorldMap(
    [
      { artist: 'Xandria', plays: 10, durationSeconds: 3000, trackCount: 2, fiveStarCount: 1, affinitySum: 180, affinitySampleCount: 2 },
      { artist: 'Blind Guardian', plays: 5, durationSeconds: 1500, trackCount: 1, fiveStarCount: 1, affinitySum: 60, affinitySampleCount: 1 },
    ],
    {
      version: 1,
      byArtist: {
        ...merged.byArtist,
        [normalizeArtistKey('Blind Guardian')]: {
          artist: 'Blind Guardian',
          countryCode: 'DE',
          source: 'manual',
          updatedAt: '2026-12-25T12:00:00Z',
          isManual: true,
        },
      },
    },
    'affinity',
  );
  // (180 + 60) / (2 + 1) = 80.0 (NOT 180 + 60 = 240)
  assert.equal(map.countries[0].avgAffinity, 80);
  assert.equal(map.countries[0].affinitySampleCount, 3);
});
