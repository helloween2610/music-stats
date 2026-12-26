import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const compiled = await build({
  entryPoints: ['src/playlistSnapshot.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
});
const { localPlaylistProjection, localPlaylistProjectionRows, PLAYLIST_LOCAL_PROJECTION_SETTING } = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64')
);

test('playlist local projection keeps exact rule IDs, item order and Best album metadata', async () => {
  const snapshot = {
    exportedAt: '2026-11-26T12:00:00Z',
    source: 'iOS Music Library',
    folders: ['Apple Music', 'Rules'],
    playlists: [
      {id:'ordinary',name:'Current queue',folder:'Apple Music',path:'Apple Music',items:['ordinary-track']},
      {id:'stop',name:'Rating: STOP RATING',folder:'Rules',path:'Rules',items:['s2','s1']},
      {id:'best',name:'__Best albums',folder:'Rules',path:'Rules',items:['album-track']},
      {id:'archive',name:'Archive',folder:'Rules',path:'Rules',items:['archived']},
    ],
    bestAlbumPlaylist:{id:'best-only',name:'_Best album',folder:'Rules',path:'Rules',items:['best-only-track']},
    tracks: {
      'ordinary-track': {title:'Ordinary',persistentId:'O'},
      s1: {title:'Stop one',persistentId:'STOP-1'},
      s2: {title:'Stop two',persistentId:'STOP-2'},
      'album-track': {title:'Album opener',artist:'Band',album:'Record',persistentId:'BEST'},
      archived: {title:'Archived',persistentId:'ARCHIVE'},
      'best-only-track': {title:'Separate best metadata',persistentId:'BEST-ONLY'},
    },
  };
  const projection = localPlaylistProjection(snapshot);
  assert.equal(PLAYLIST_LOCAL_PROJECTION_SETTING, 'playlist_local_projection_v1');
  assert.equal(projection.localProjectionVersion, 1);
  assert.equal(projection.source, 'Playlist local projection');
  assert.deepEqual(projection.playlists.map(row => row.id), ['stop','best','archive','best-only']);
  assert.deepEqual(projection.playlists[0].items, ['s2','s1']);
  assert.deepEqual(Object.keys(projection.tracks).sort(), ['album-track','archived','best-only-track','s1','s2']);
  assert.equal(projection.tracks.s2.persistentId, 'STOP-2');
  assert.equal(projection.bestAlbumPlaylist.id,'best-only');
  const transport = await localPlaylistProjectionRows(snapshot);
  assert.equal(transport.rows.at(-1).key, PLAYLIST_LOCAL_PROJECTION_SETTING);
  assert.ok(transport.index.parts >= 1);
});

test('an empty verified projection remains a valid restore marker', () => {
  const projection = localPlaylistProjection({exportedAt:null,source:'iOS Music Library',folders:[],playlists:[],tracks:{}});
  assert.deepEqual(projection.playlists, []);
  assert.deepEqual(projection.tracks, {});
  assert.equal(projection.localProjectionVersion, 1);
});

test('projection lookup treats underscores literally and ignores similarly named settings', () => {
  const source=readFileSync('src/playlistSnapshot.ts','utf8');
  assert.match(source,/key=\?1 OR key GLOB \?2/);
  assert.doesNotMatch(source,/key=\?1 OR key LIKE \?2/);
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT)');
    const insert=db.prepare('INSERT INTO settings VALUES(?,?)');
    insert.run('playlist_local_projection_v1','index');
    insert.run('playlist_local_projection_v1:part:000000','part');
    insert.run('playlistXlocalXprojectionXv1:part:000000','unrelated');
    const rows=db.prepare('SELECT key FROM settings WHERE key=?1 OR key GLOB ?2 ORDER BY key')
      .all('playlist_local_projection_v1','playlist_local_projection_v1:part:*');
    assert.deepEqual(rows.map(row=>row.key),[
      'playlist_local_projection_v1',
      'playlist_local_projection_v1:part:000000',
    ]);
  } finally { db.close(); }
});

test('one-time projection seed is restricted to the app token', () => {
  const source=readFileSync('src/index.ts','utf8');
  const userPosts=source.match(/const USER_POSTS = new Set\(\[([\s\S]*?)\]\);/)?.[1] || '';
  assert.doesNotMatch(userPosts,/library\/playlists\/local-projection/);
  assert.match(source,/url\.pathname === "\/library\/playlists\/local-projection" && req\.method === "POST"/);
});
