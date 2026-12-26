import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';

const built=await build({
  stdin:{contents:`
    export * from '../shared/playlist-projection-transport';
    export {localSyncDelta,localSyncManifest} from './src/localSync';
  `,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,platform:'node',format:'esm',
});
const app=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

function projection(trackCount=400) {
  const ids=Array.from({length:trackCount},(_,index)=>`bài-${index}`);
  return {
    exportedAt:'2026-11-26T12:34:56Z',folders:['Quy tắc & “ẩn”'],source:'Playlist local projection',localProjectionVersion:1,
    playlists:[{id:'ẩn\\playlist',name:'__Best albums',folder:'Quy tắc & “ẩn”',path:'Quy tắc / __Best albums',items:ids}],
    tracks:Object.fromEntries(ids.map((id,index)=>[id,{
      title:`Bài hát “${index}” \\ đường dẫn 🎵`,artist:'Nghệ sĩ Đặng',album:'Tuyển tập & thử nghiệm',
      persistentId:`PID-${index}`,inLibrary:index%3!==0,missing:index%17===0,
    }])),
  };
}

function fixture() {
  const db=new DatabaseSync(':memory:');
  for(const file of fs.readdirSync('migrations').filter(file=>file.endsWith('.sql')).sort())db.exec(fs.readFileSync('migrations/'+file,'utf8'));
  const execute=(sql,values=[])=>{
    const statement=db.prepare(sql);
    return {
      async all(){return {results:statement.all(...values)}},
      async first(){return statement.get(...values)??null},
      async run(){const result=statement.run(...values);return {success:true,meta:{changes:result.changes}}},
    };
  };
  const DB={prepare(sql){return {...execute(sql),bind(...values){return execute(sql,values)}}}};
  return {db,env:{DB,LASTFM_FROM:'2024-12-02'}};
}

function upsert(db,rows) {
  const statement=db.prepare(`INSERT INTO settings(key,value) VALUES(?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE value IS NOT excluded.value`);
  db.exec('BEGIN');
  try { for(const row of rows)statement.run(row.key,row.value);db.exec('COMMIT'); }
  catch(error){db.exec('ROLLBACK');throw error;}
}

test('large multibyte projections round-trip deterministically inside old bridge envelopes',async()=>{
  const value=projection();
  const raw=app.canonicalPlaylistProjectionJSON(value);
  assert.ok(Buffer.byteLength(raw)>70_000,'fixture must exercise the production-sized projection');
  const first=await app.encodePlaylistProjectionSettings(value);
  const second=await app.encodePlaylistProjectionSettings(value);
  assert.deepEqual(second.rows,first.rows);
  assert.ok(first.partKeys.length>1);
  for(const row of first.rows){
    const bytes=app.playlistProjectionSettingEnvelopeBytes(row);
    assert.ok(bytes<=app.PLAYLIST_PROJECTION_MAX_ENCODED_BYTES,`${row.key} uses ${bytes} encoded bytes`);
    assert.ok(bytes<app.PLAYLIST_PROJECTION_HARD_ENCODED_BYTES);
  }
  assert.deepEqual(await app.decodePlaylistProjectionSettings(first.rows),JSON.parse(raw));
  assert.deepEqual(app.stalePlaylistProjectionPartKeys(
    [...first.partKeys,app.playlistProjectionPartKey(first.partKeys.length),'unrelated'],first,
  ),[app.playlistProjectionPartKey(first.partKeys.length)]);
});

test('missing, mixed-generation, duplicate and extra parts are rejected',async()=>{
  const bundle=await app.encodePlaylistProjectionSettings(projection());
  await assert.rejects(()=>app.decodePlaylistProjectionSettings(bundle.rows.filter(row=>row.key!==bundle.partKeys[1])),/part count mismatch/);
  const mixed=bundle.rows.map(row=>({...row}));
  const first=mixed.find(row=>row.key===bundle.partKeys[0]);
  const second=mixed.find(row=>row.key===bundle.partKeys[1]);
  [first.value,second.value]=[second.value,first.value];
  await assert.rejects(()=>app.decodePlaylistProjectionSettings(mixed),/(byte count|checksum) mismatch/);
  await assert.rejects(()=>app.decodePlaylistProjectionSettings([...bundle.rows,bundle.rows[0]]),/duplicate/);
  await assert.rejects(()=>app.decodePlaylistProjectionSettings([
    ...bundle.rows,{key:app.playlistProjectionPartKey(bundle.partKeys.length),value:'"stale"'},
  ]),/part count mismatch/);
});

test('reserved setting parts use the existing manifest and delta idempotently',async()=>{
  const {db,env}=fixture();
  try{
    const bundle=await app.encodePlaylistProjectionSettings(projection());
    const before=await app.localSyncManifest(env);
    const settingsBefore=before.tables.find(row=>row.entity==='settings').rows;
    upsert(db,bundle.rows);
    const inserted=await app.localSyncManifest(env);
    assert.equal(inserted.tables.find(row=>row.entity==='settings').rows,settingsBefore+bundle.rows.length);
    assert.equal(inserted.tables.find(row=>row.entity==='settings').rows,db.prepare('SELECT COUNT(*) n FROM settings').get().n);
    const delta=await app.localSyncDelta(env,new URL(`https://example.test/local-sync/delta?after=${before.cursor}&limit=500`));
    const settingRows=delta.changes.filter(change=>change.entity==='settings'&&(
      change.key===app.PLAYLIST_PROJECTION_INDEX_KEY||change.key.startsWith(app.PLAYLIST_PROJECTION_PART_PREFIX)
    )).map(change=>change.row);
    assert.equal(settingRows.length,bundle.rows.length);
    for(const row of settingRows)assert.ok(app.playlistProjectionSettingEnvelopeBytes(row)<=app.PLAYLIST_PROJECTION_MAX_ENCODED_BYTES);
    assert.deepEqual(await app.decodePlaylistProjectionSettings(settingRows),JSON.parse(app.canonicalPlaylistProjectionJSON(projection())));

    const cursor=inserted.cursor;
    upsert(db,bundle.rows);
    const repeated=await app.localSyncManifest(env);
    assert.equal(repeated.cursor,cursor,'identical seed/save must not append delta changes');
    assert.equal(repeated.tables.find(row=>row.entity==='settings').rows,settingsBefore+bundle.rows.length);
  }finally{db.close()}
});
