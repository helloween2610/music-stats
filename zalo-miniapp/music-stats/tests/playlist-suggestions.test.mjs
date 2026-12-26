import test from 'node:test';
import assert from 'node:assert/strict';
import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

async function loadModule() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'src/lib/playlist-suggestions.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    define: { 'import.meta.env': '{}' },
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('F24: ranks artist/album matches into top 1..3, skips already-existing playlists, and dampens mega-playlists', async () => {
  const mod = await loadModule();

  const tracks = {
    t1: { title: 'Moonshield', artist: 'In Flames', album: 'The Jester Race' },
    t2: { title: 'Artifacts', artist: 'In Flames', album: 'The Jester Race' },
    t3: { title: 'Colony', artist: 'In Flames', album: 'Colony' },
    o1: { title: 'Other', artist: 'Other Band', album: 'Other Alb' },
  };
  const megaItems = ['t1', ...Array.from({ length: 400 }, () => 'o1')];

  const playlists = [
    { id: 'pl_existing', name: 'M_In Flames', folder: 'F', path: 'F', items: ['t1', 't2'] },
    { id: 'pl_focused', name: 'Melodeath Gems', folder: 'F', path: 'F', items: ['t1', 't2', 't3', 'o1'] },
    { id: 'pl_mega', name: 'All Metal 400', folder: 'F', path: 'F', items: megaItems },
    { id: 'pl_unrelated', name: 'Jazz Only', folder: 'F', path: 'F', items: ['o1', 'o1'] },
  ];

  const res = mod.suggestPlaylistsForSongs({
    playlists,
    snapshot: { exportedAt: null, folders: [], playlists, tracks },
    songs: [{ title: 'Lord Hypnos', artist: 'In Flames', album: 'The Jester Race' }],
    existingIds: new Set(['pl_existing']),
  });

  // pl_existing excluded; pl_unrelated excluded; pl_focused beats pl_mega
  assert.ok(res.length >= 1 && res.length <= 3);
  assert.equal(res[0].playlist.id, 'pl_focused');
  assert.ok(res[0].reason.includes('cùng album'));
  assert.equal(res.some(r => r.playlist.id === 'pl_existing'), false);
  assert.equal(res.some(r => r.playlist.id === 'pl_unrelated'), false);
});
