import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLibraryXml, planLibraryImport } from '../src/libraryXml.ts';

const xml = tracks => `<?xml version="1.0"?><plist><dict><key>Date</key><date>2026-10-01T20:00:00Z</date><key>Tracks</key><dict>${tracks}</dict><key>Playlists</key><array><dict><key>Name</key><string>Ignored</string></dict></array></dict></plist>`;
const track = (id, fields) => `<key>${id}</key><dict><key>Name</key><string>A &amp; B</string><key>Artist</key><string>Artist</string><key>Album</key><string>Album</string>${fields}</dict>`;
const stream = text => new ReadableStream({ start(c) { const bytes = new TextEncoder().encode(text); for (let i=0;i<bytes.length;i+=17) c.enqueue(bytes.slice(i,i+17)); c.close(); } });

test('streaming XML excludes Playlist Only, deduplicates, decodes entities and UTC dates', async () => {
  const parsed = await parseLibraryXml(stream(xml(track(1,'<key>Play Count</key><integer>2</integer>') + track(2,'<key>Play Count</key><integer>8</integer><key>Date Added</key><date>2024-03-10T20:30:00Z</date><key>Loved</key><true/>') + track(3,'<key>Playlist Only</key><true/>'))));
  assert.equal(parsed.rows.length,1); assert.equal(parsed.total,2); assert.equal(parsed.playlistOnly,1);
  assert.equal(parsed.rows[0].title,'A & B'); assert.equal(parsed.rows[0].apple_plays,8);
  assert.equal(parsed.rows[0].date_added,'2024-03-11T03:30'); assert.equal(parsed.exportedAt,'2026-10-02T03:00');
  assert.equal(JSON.parse(parsed.rows[0].library_metadata).loved,true);
});
test('invalid or empty XML cannot produce a destructive import plan', async () => {
  await assert.rejects(parseLibraryXml(stream(xml(''))));
  await assert.rejects(parseLibraryXml(stream(xml(track(1,'')).slice(0,-8))));
});
test('persistent ID rename keeps ID, added date and historical baseline; replay is idempotent', () => {
  const old = {id:'TR00001',title:'Old',artist:'Artist',album:'Album',apple_pid:'PID',in_library:1,date_added:'2020-01-01',plays_to_12_2024:62,logged:8};
  const row = {title:'New',artist:'Artist',album:'Album',apple_pid:'PID',date_added:'2026-01-01',apple_plays:69};
  const plan = planLibraryImport([row],[old]);
  assert.equal(plan.added,0); assert.equal(plan.missing,0); assert.equal(plan.changed,1);
  assert.equal(plan.upserts[0].id,old.id); assert.equal(plan.upserts[0].date_added,undefined); assert.equal(plan.upserts[0].plays_to_12_2024,undefined);
  assert.equal(planLibraryImport([row],[{...old,...plan.upserts[0]}]).upserts.length,0);
});
test('new tracks start with zero historical baseline and missing tracks retain their row', () => {
  const old = {id:'TR00003',title:'Old',artist:'A',album:'B',in_library:1};
  const plan = planLibraryImport([{title:'New',artist:'C',album:'D',apple_plays:100}],[old]);
  assert.equal(plan.added,1); assert.equal(plan.upserts[0].id,'TR00004'); assert.equal(plan.upserts[0].plays_to_12_2024,0);
  assert.deepEqual(plan.upserts.at(-1),{id:'TR00003',in_library:0});
});


test('metadata property order and JSON whitespace do not rewrite a full native library', () => {
  const tracks=Array.from({length:3060},(_,i)=>({id:'TR'+String(i+1).padStart(5,'0'),title:'Song '+i,artist:'Artist',album:'Album',apple_pid:'PID'+i,in_library:1,
    library_metadata:JSON.stringify({persistentId:'PID'+i,nested:{disc:1,loved:false},items:[{a:1,b:2},null]})}));
  const rows=tracks.map(t=>({...t,library_metadata:JSON.stringify({items:[{b:2,a:1},null],nested:{loved:false,disc:1},persistentId:t.apple_pid},null,2)}));
  const plan=planLibraryImport(rows,tracks);
  assert.equal(plan.upserts.length,0);assert.equal(plan.metadataChanged,0);assert.equal(plan.changed,0);assert.equal(plan.matched,3060);
});

test('real metadata changes retain update and deletion/type/array semantics',()=>{
 const old={id:'TR00001',title:'Song',artist:'Artist',album:'Album',apple_pid:'PID',in_library:1,library_metadata:'{"nested":{"a":1,"b":null},"items":[1,2]}'};
 for(const value of ['{"nested":{"a":2,"b":null},"items":[1,2]}','{"nested":{"a":1},"items":[1,2]}','{"nested":{"a":"1","b":null},"items":[1,2]}','{"nested":{"a":1,"b":null},"items":[2,1]}','{}','not json']){
  const plan=planLibraryImport([{...old,library_metadata:value}],[old]);assert.equal(plan.metadataChanged,1);assert.equal(plan.upserts[0].library_metadata,value);
 }
 const plan=planLibraryImport([{...old,apple_plays:4,library_metadata:' {"items":[1,2],"nested":{"b":null,"a":1}} '}],[{...old,apple_plays:3}]);
 assert.equal(plan.changed,1);assert.equal(plan.upserts[0].apple_plays,4);assert.equal('library_metadata' in plan.upserts[0],false);
});
