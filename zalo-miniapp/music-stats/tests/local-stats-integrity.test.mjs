import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';

test('server-row identity is released before a Last.fm logical play becomes native',async()=>{
  const source=await readFile('ios/App/App/CloudPlayStore.swift','utf8');
  const method=source.slice(source.indexOf('private func applyServerPlay'),source.indexOf('private func deleteMirrorRow'));
  const release=method.indexOf('UPDATE plays SET server_id=NULL WHERE server_id=? AND play_id<>?');
  const upsert=method.indexOf('INSERT INTO plays(play_id,server_id');
  const cleanup=method.indexOf('UPDATE play_observations SET play_id=? WHERE play_id=?');
  assert.ok(release>=0&&release<upsert,'old server_id owner must be released before the native upsert');
  assert.ok(cleanup>upsert,'remaining observations must move only after the target logical play exists');

  const db=new DatabaseSync(':memory:');
  try{
    db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE plays(play_id TEXT PRIMARY KEY NOT NULL,server_id INTEGER UNIQUE);
      CREATE TABLE play_observations(observation_id TEXT PRIMARY KEY,play_id TEXT NOT NULL,server_play_id INTEGER,
        FOREIGN KEY(play_id) REFERENCES plays(play_id) ON DELETE CASCADE);
      INSERT INTO plays VALUES('server:42',42);
      INSERT INTO play_observations VALUES('lastfm:42','server:42',42);
      BEGIN;
      DELETE FROM play_observations WHERE server_play_id=42;
      UPDATE plays SET server_id=NULL WHERE server_id=42 AND play_id<>'native-event-42';
      INSERT INTO plays(play_id,server_id) VALUES('native-event-42',42)
        ON CONFLICT(play_id) DO UPDATE SET server_id=excluded.server_id;
      DELETE FROM plays WHERE play_id='server:42';
      COMMIT;`);
    assert.deepEqual(db.prepare('SELECT play_id,server_id FROM plays').all().map(row=>({...row})),[
      {play_id:'native-event-42',server_id:42},
    ]);
  }finally{db.close();}
});

test('Mac native transport is restricted to sync and parity reads',async()=>{
  const source=await readFile('src/lib/local-stats-sync.ts','utf8');
  assert.match(source,/const nativeMacRead = path\.startsWith\('\/local-sync\/'\)/);
  assert.match(source,/path\.startsWith\('\/charts\/songs\?window=at'\)/);
  assert.doesNotMatch(source,/if \(MAC_APP\) \{\s*const value = await fetchLocalSyncJSONInNativeApp/);
  assert.doesNotMatch(source,/Promise\.all\(\[\s*api<Manifest>\('\/local-sync\/manifest'\),\s*localStatsStatusInNativeApp\(\)/);
  assert.doesNotMatch(source,/const \[serverSongs, localSongs, serverArtists, localArtists, serverAlbums, localAlbums\] = await Promise\.all/);
  const bridge=await readFile('macos/StatsMac/MusicBridge.swift','utf8');
  for(const route of ['/local-sync/manifest','/local-sync/snapshot','/local-sync/delta','/charts/songs','/charts/artists','/charts/albums']) {
    assert.match(bridge,new RegExp(route.replaceAll('/','\\/')));
  }
  assert.match(bridge,/private let connectionQueue = DispatchQueue\([^\n]+attributes: \.concurrent\)/);
  assert.match(bridge,/path == "\/local-sync-fetch" \|\| path == "\/local-stats"\s*\? self\.dataQueue\s*:\s*self\.musicQueue/);
});

test('clients replace mirrors created before the Mac transport decoding fix exactly once',async()=>{
  const store=await readFile('ios/App/App/CloudPlayStore.swift','utf8');
  assert.match(store,/let requiresSnapshot = stateValue\("snapshot_projection_v4"\) != "1"/);
  assert.match(store,/"requiresSnapshot": requiresSnapshot/);
  const finalize=store.slice(store.indexOf('func finalizeLocalSnapshot'),store.indexOf('func applyLocalDelta'));
  assert.match(finalize,/setLocalSyncState\("snapshot_transport_v3", "1"\)/);
  assert.match(finalize,/setLocalSyncState\("snapshot_projection_v4", "1"\)/);
  const sync=await readFile('src/lib/local-stats-sync.ts','utf8');
  assert.match(sync,/\|\| status\.requiresSnapshot === true/);
  const bridge=await readFile('macos/StatsMac/MusicBridge.swift','utf8');
  assert.ok(bridge.includes('target.replacingOccurrences(of: "+", with: "%20")'));
});

test('native snapshot and delta transactions reject stale cursors while accepting lost-response retries',async()=>{
  const store=await readFile('ios/App/App/CloudPlayStore.swift','utf8');
  const begin=store.slice(store.indexOf('func beginLocalSnapshot'),store.indexOf('func stageLocalSnapshotPage'));
  const stage=store.slice(store.indexOf('func stageLocalSnapshotPage'),store.indexOf('func finalizeLocalSnapshot'));
  const finalize=store.slice(store.indexOf('func finalizeLocalSnapshot'),store.indexOf('func applyLocalDelta'));
  const delta=store.slice(store.indexOf('func applyLocalDelta'),store.indexOf('func localRecent'));
  assert.match(begin,/let entities = mirrorEntities\(schemaVersion: schemaVersion\)/);
  assert.match(begin,/seen == Set\(entities\)/);
  assert.match(stage,/stateValue\("pending_snapshot"\) == snapshotID/);
  assert.match(finalize,/stateValue\("manifest_checksum"\) == snapshotID && currentCursor >= cursor/);
  assert.match(finalize,/"alreadyApplied": true/);
  assert.match(delta,/sequence > lastSequence, sequence <= next/);
  assert.match(delta,/currentCursor >= next/);
  assert.match(delta,/currentCursor == after/);
  assert.match(delta,/"error": "cursor_mismatch", "currentCursor": currentCursor/);

  const db=new DatabaseSync(':memory:');
  try{
    db.exec(`CREATE TABLE state(cursor INTEGER NOT NULL);INSERT INTO state VALUES(12);
      CREATE TABLE mirror(key TEXT PRIMARY KEY,value TEXT);INSERT INTO mirror VALUES('x','current');`);
    const apply=({after,next,changes})=>{
      const current=Number(db.prepare('SELECT cursor FROM state').get().cursor);
      let last=after;
      if(!changes.length||next<=after||changes.some(change=>change.seq<=last||(last=change.seq)>next)||last!==next)
        return {error:'invalid_delta_sequence'};
      if(current>=next)return {ok:true,alreadyApplied:true,cursor:current};
      if(current!==after)return {error:'cursor_mismatch',currentCursor:current};
      db.exec('BEGIN IMMEDIATE');
      try{
        for(const change of changes)db.prepare('INSERT OR REPLACE INTO mirror VALUES(?,?)').run(change.key,change.value);
        db.prepare('UPDATE state SET cursor=?').run(next);db.exec('COMMIT');return {ok:true,cursor:next};
      }catch(error){db.exec('ROLLBACK');throw error;}
    };
    assert.deepEqual(apply({after:11,next:12,changes:[{seq:12,key:'x',value:'stale'}]}),
      {ok:true,alreadyApplied:true,cursor:12});
    assert.equal(db.prepare("SELECT value FROM mirror WHERE key='x'").get().value,'current');
    assert.deepEqual(apply({after:10,next:13,changes:[{seq:13,key:'x',value:'wrong-base'}]}),
      {error:'cursor_mismatch',currentCursor:12});
    assert.deepEqual(apply({after:12,next:13,changes:[{seq:13,key:'x',value:'next'}]}),{ok:true,cursor:13});
    assert.equal(db.prepare("SELECT value FROM mirror WHERE key='x'").get().value,'next');
  }finally{db.close();}
});
