import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/throne-and-races.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    alias: { '@': path.join(root, 'src') },
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('buildSongThroneTimeline merges contiguous reigns and orders newest first', async () => {
  const { buildSongThroneTimeline } = await loadModule();
  const reigns = buildSongThroneTimeline([
    {
      trackId: 'S1',
      title: 'Old King',
      artist: 'Band A',
      currentRank: 2,
      periods: ['T04/24', 'T05/24', 'T06/24'],
    },
    {
      trackId: 'S2',
      title: 'New King',
      artist: 'Band B',
      currentRank: 1,
      periods: ['T07/24', 'T08/24', 'Hiện tại'],
    },
  ]);

  assert.equal(reigns.length, 2);
  assert.equal(reigns[0].id, 'S2');
  assert.equal(reigns[0].isCurrent, true);
  assert.equal(reigns[0].startPeriod, 'T07/24');
  assert.equal(reigns[0].endPeriod, 'Hiện tại');
  assert.equal(reigns[0].periodCount, 3);

  assert.equal(reigns[1].id, 'S1');
  assert.equal(reigns[1].isCurrent, false);
  assert.equal(reigns[1].startPeriod, 'T04/24');
  assert.equal(reigns[1].endPeriod, 'T06/24');
  assert.equal(reigns[1].periodCount, 3);
});

test('buildArtistThroneTimeline tracks artist #1 handover including current reign', async () => {
  const { buildArtistThroneTimeline } = await loadModule();
  const reigns = buildArtistThroneTimeline([
    {
      artist: 'MONO',
      rank: 2,
      history: [
        { period: '2024-04', rank: 1 },
        { period: '2024-05', rank: 1 },
        { period: '2024-06', rank: 2 },
      ],
    },
    {
      artist: 'In Flames',
      rank: 1,
      history: [
        { period: '2024-04', rank: 2 },
        { period: '2024-05', rank: 2 },
        { period: '2024-06', rank: 1 },
      ],
    },
  ]);

  assert.equal(reigns.length, 2);
  assert.equal(reigns[0].title, 'In Flames');
  assert.equal(reigns[0].isCurrent, true);
  assert.equal(reigns[0].startPeriod, 'T06/24');
  assert.equal(reigns[0].endPeriod, 'Hiện tại');
  assert.equal(reigns[1].title, 'MONO');
  assert.equal(reigns[1].startPeriod, 'T04/24');
  assert.equal(reigns[1].endPeriod, 'T05/24');
});

test('computeCloseRaces finds tightest adjacent song, artist, and track-weighted album battles', async () => {
  const { computeCloseRaces } = await loadModule();

  const songs = [
    { rank: 1, track_id: 'T1', title: 'Top 1', artist: 'A', plays: 200, hours: 15.0 },
    { rank: 2, track_id: 'T2', title: 'Top 2', artist: 'B', plays: 150, hours: 11.0 },
    { rank: 3, track_id: 'T3', title: 'Top 3', artist: 'C', plays: 149, hours: 10.9 }, // 6m behind
    { rank: 4, track_id: 'T4', title: 'Top 4', artist: 'D', plays: 147, hours: 10.7 }, // 12m behind
  ];
  const songRaces = computeCloseRaces('song', songs);
  assert.equal(songRaces.length, 2);
  assert.equal(songRaces[0].challengerId, 'T3');
  assert.equal(songRaces[0].gapLabel, '−6 phút');
  assert.equal(songRaces[1].challengerId, 'T4');
  assert.equal(songRaces[1].gapLabel, '−12 phút');

  const artists = [
    { rank: 1, artist: 'A', hours: 100.0 },
    { rank: 2, artist: 'B', hours: 90.0 },
    { rank: 3, artist: 'C', hours: 89.8 }, // 12m behind
    { rank: 4, artist: 'D', hours: 89.75 }, // 3m behind
  ];
  const artistRaces = computeCloseRaces('artist', artists);
  assert.equal(artistRaces.length, 2);
  assert.equal(artistRaces[0].challengerName, 'D');
  assert.equal(artistRaces[0].gapLabel, '−3 phút');
  assert.equal(artistRaces[1].challengerName, 'C');
  assert.equal(artistRaces[1].gapLabel, '−12 phút');

  // Album weighted by sqrt(min(tracks,12)/12): 8-track album needs real minutes to catch 12-track album
  const albums = [
    { rank: 1, album_artist: 'X', album: 'Full 12', hours: 10.0, tracks: 12 }, // score 10.0
    { rank: 2, album_artist: 'Y', album: 'Short 8', hours: 12.0, tracks: 8 },  // score 12 * sqrt(8/12) = 9.798 -> needs ~15m
  ];
  const albumRaces = computeCloseRaces('album', albums);
  assert.equal(albumRaces.length, 1);
  assert.equal(albumRaces[0].challengerName, 'Short 8');
  assert.equal(albumRaces[0].gapLabel, '−15 phút');
});
