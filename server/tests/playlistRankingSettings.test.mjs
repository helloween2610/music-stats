import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';

const built=await build({
  stdin:{contents:`export {cleanPlaylistRankHistory,getPlaylistRankingSettings,savePlaylistPreferenceCommand,savePlaylistRankingSettings} from './src/playlistRankingSettings';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,platform:'node',format:'esm',
});
const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

function fixture(){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE local_sync_changes(seq INTEGER PRIMARY KEY AUTOINCREMENT,entity TEXT,entity_key TEXT,operation TEXT);
    CREATE TRIGGER settings_sync_insert AFTER INSERT ON settings BEGIN
      INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES('settings',NEW.key,'upsert');
    END;
    CREATE TRIGGER settings_sync_update AFTER UPDATE ON settings BEGIN
      INSERT INTO local_sync_changes(entity,entity_key,operation) VALUES('settings',NEW.key,'upsert');
    END;`);
  const db={prepare:(sql)=>({bind:(...values)=>{
    const args=[];
    const query=sql.replace(/\?(\d+)/g,(_,index)=>{args.push(values[Number(index)-1]);return '?';});
    return {
      async first(){return sqlite.prepare(query).get(...args) ?? null;},
      async run(){const result=sqlite.prepare(query).run(...args);return {success:true,meta:{changes:Number(result.changes)}};},
    };
  }})};
  return {sqlite,db};
}

test('playlist ranking settings preserve and sanitize cross-device rank history',async()=>{
  const {sqlite,db}=fixture();
  try{
    await api.savePlaylistRankingSettings(db,{keywords:[{keyword:'metal',enabled:true}],excludes:['hidden']});
    const saved=await api.savePlaylistRankingSettings(db,{history:[
      {period:'T10/26',rows:[{id:'p1',name:'One',rank:2},{id:'',name:'Bad',rank:1}]},
      {period:'T11/26',rows:[{id:'p1',name:'One',rank:1},{id:'p2',name:'Two',rank:-1}]},
    ]});
    assert.deepEqual(saved.keywords,[{keyword:'metal',enabled:true,match:undefined}]);
    assert.deepEqual(saved.excludes,['hidden']);
    assert.deepEqual(saved.history,[
      {period:'T10/26',rows:[{id:'p1',name:'One',rank:2}]},
      {period:'T11/26',rows:[{id:'p1',name:'One',rank:1}]},
    ]);
    assert.deepEqual((await api.getPlaylistRankingSettings(db)).history,saved.history);
  }finally{sqlite.close();}
});

const command=(overrides={})=>({
  commandId:'cmd-a',playlist:{id:'PID-A',name:'Shared Mix'},field:'rankExcluded',value:true,
  updatedAt:1000,deviceId:'iphone',...overrides,
});

test('per-playlist commands merge independent fields across devices and replay idempotently',async()=>{
  const {sqlite,db}=fixture();
  try{
    const a=await api.savePlaylistPreferenceCommand(db,command());
    assert.equal(a.ok,true);assert.equal(a.syncCursor,1);
    assert.deepEqual(a.settings.excludes,['pid-a','PID-A','shared mix'],'new and old clients receive normalized plus caller-case ID aliases');
    const b=await api.savePlaylistPreferenceCommand(db,command({commandId:'cmd-b',deviceId:'mac',updatedAt:1001,field:'hidden',value:true,playlist:{id:'PID-MAC',name:'Shared Mix'}}));
    assert.equal(b.ok,true);assert.equal(b.settings.preferences.length,1,'unique folded name joins cross-device IDs');
    assert.deepEqual(b.settings.preferences[0].ids,['pid-a','pid-mac']);
    assert.equal('legacyIds' in b.settings.preferences[0],false,'raw aliases stay outside the normalized preference contract');
    assert.ok(b.settings.excludes.includes('PID-A')&&b.settings.excludes.includes('PID-MAC'),'old case-sensitive clients retain both device ID aliases');
    assert.equal(b.settings.preferences[0].rankExcluded.value,true);
    assert.equal(b.settings.preferences[0].hidden.value,true);
    const favorite=await api.savePlaylistPreferenceCommand(db,command({commandId:'cmd-favorite',deviceId:'iphone',updatedAt:1002,field:'favorite',value:true}));
    assert.equal(favorite.ok,true);
    assert.equal(favorite.settings.preferences[0].favorite.value,true);
    assert.ok(favorite.settings.excludes.includes('PID-A'),'favorite state never changes rank exclusion projection');
    const changes=sqlite.prepare('SELECT total_changes() n').get().n;
    const replay=await api.savePlaylistPreferenceCommand(db,command({commandId:'cmd-b',deviceId:'mac',updatedAt:1001,field:'hidden',value:true,playlist:{id:'PID-MAC',name:'Shared Mix'}}));
    assert.equal(replay.syncCursor,favorite.syncCursor);
    assert.equal(sqlite.prepare('SELECT total_changes() n').get().n,changes,'exact replay does not rewrite settings or cursor');
  }finally{sqlite.close();}
});

test('concurrent devices retry compare-and-swap instead of losing an independent field',async()=>{
  const {sqlite,db}=fixture();
  try{
    const [rank,hidden]=await Promise.all([
      api.savePlaylistPreferenceCommand(db,command({commandId:'parallel-rank',field:'rankExcluded',value:true,updatedAt:1100,deviceId:'iphone'})),
      api.savePlaylistPreferenceCommand(db,command({commandId:'parallel-hidden',field:'hidden',value:true,updatedAt:1101,deviceId:'mac'})),
    ]);
    assert.equal(rank.ok,true);assert.equal(hidden.ok,true);
    const settings=await api.getPlaylistRankingSettings(db);
    assert.equal(settings.preferences.length,1);
    assert.equal(settings.preferences[0].rankExcluded.value,true);
    assert.equal(settings.preferences[0].hidden.value,true);
  }finally{sqlite.close();}
});

test('newer per-field false restores hidden/ranking state and stale offline commands cannot win',async()=>{
  const {sqlite,db}=fixture();
  try{
    await api.savePlaylistPreferenceCommand(db,command({field:'hidden',value:true,updatedAt:2000}));
    await api.savePlaylistPreferenceCommand(db,command({commandId:'cmd-unhide',field:'hidden',value:false,updatedAt:3000,deviceId:'mac'}));
    await api.savePlaylistPreferenceCommand(db,command({commandId:'cmd-stale',field:'hidden',value:true,updatedAt:2500,deviceId:'offline-iphone'}));
    const settings=await api.getPlaylistRankingSettings(db);
    assert.equal(settings.preferences[0].hidden.value,false);
    assert.equal(settings.preferences[0].hidden.commandId,'cmd-unhide');
    assert.deepEqual(settings.excludes,[],'hidden never leaks into the legacy rank-exclude projection');
  }finally{sqlite.close();}
});

test('favorite is an independent reversible field and never leaks into rank exclusions',async()=>{
  const {sqlite,db}=fixture();
  try{
    await api.savePlaylistPreferenceCommand(db,command({commandId:'favorite-on',field:'favorite',value:true,updatedAt:2100}));
    await api.savePlaylistPreferenceCommand(db,command({commandId:'favorite-off',field:'favorite',value:false,updatedAt:2200,deviceId:'mac'}));
    const settings=await api.getPlaylistRankingSettings(db);
    assert.equal(settings.preferences[0].favorite.value,false);
    assert.equal(settings.preferences[0].favorite.commandId,'favorite-off');
    assert.deepEqual(settings.excludes,[]);
  }finally{sqlite.close();}
});

test('first reversible command adopts and can clear a legacy rank exclusion',async()=>{
  const {sqlite,db}=fixture();
  try{
    await api.savePlaylistRankingSettings(db,{excludes:['PID-A','unrelated']});
    const result=await api.savePlaylistPreferenceCommand(db,command({commandId:'cmd-include',value:false,updatedAt:4000}));
    assert.equal(result.ok,true);
    assert.equal(result.settings.preferences[0].rankExcluded.value,false);
    assert.deepEqual(result.settings.legacyExcludes,['unrelated']);
    assert.deepEqual(result.settings.excludes,['unrelated']);
  }finally{sqlite.close();}
});

test('same timestamp conflicts are deterministic and ambiguous names never cross playlist IDs',async()=>{
  const {sqlite,db}=fixture();
  try{
    await api.savePlaylistPreferenceCommand(db,command({commandId:'cmd-z',deviceId:'z-device',updatedAt:5000,value:true}));
    await api.savePlaylistPreferenceCommand(db,command({commandId:'cmd-a',deviceId:'a-device',updatedAt:5000,value:false}));
    let settings=await api.getPlaylistRankingSettings(db);
    assert.equal(settings.preferences[0].rankExcluded.value,true,'device/command tie-break does not depend on arrival order');
    await api.savePlaylistPreferenceCommand(db,command({commandId:'other-1',playlist:{id:'OTHER-1',name:'Duplicate'},field:'hidden',updatedAt:1}));
    await api.savePlaylistPreferenceCommand(db,command({commandId:'other-2',playlist:{id:'OTHER-2',name:'Duplicate'},field:'hidden',updatedAt:2}));
    // The second command uniquely matches by name and learns the second ID. Seed
    // an intentionally ambiguous legacy payload to prove a third ID is isolated.
    const raw=JSON.parse(sqlite.prepare("SELECT value FROM settings WHERE key='playlist_ranking_settings'").get().value);
    const duplicateSeed=raw.preferences.find(row=>row.nameKey==='duplicate');
    raw.preferences.push({...duplicateSeed,ids:['other-separate']});
    sqlite.prepare("UPDATE settings SET value=? WHERE key='playlist_ranking_settings'").run(JSON.stringify(raw));
    await api.savePlaylistPreferenceCommand(db,command({commandId:'other-3',playlist:{id:'OTHER-3',name:'Duplicate'},field:'rankExcluded',updatedAt:3}));
    settings=await api.getPlaylistRankingSettings(db);
    const duplicate=settings.preferences.filter(row=>row.nameKey==='duplicate');
    assert.equal(duplicate.length,3);
    assert.deepEqual(duplicate.find(row=>row.ids.includes('other-3')).ids,['other-3']);
  }finally{sqlite.close();}
});

test('invalid preference commands are rejected without changing settings',async()=>{
  const {sqlite,db}=fixture();
  try{
    const before=sqlite.prepare('SELECT total_changes() n').get().n;
    assert.deepEqual(await api.savePlaylistPreferenceCommand(db,{commandId:'x'}),{ok:false,error:'invalid_playlist_preference_command'});
    assert.equal(sqlite.prepare('SELECT total_changes() n').get().n,before);
  }finally{sqlite.close();}
});

test('identical saves retain timestamp and perform no SQLite changes; real edits still persist',async()=>{
  const {sqlite,db}=fixture();
  try {
    const input={keywords:[{keyword:'metal',enabled:true}],history:[{period:'T11/26',rows:[{id:'p1',name:'One',rank:2}]}]};
    const first=await api.savePlaylistRankingSettings(db,input);
    const before=sqlite.prepare('SELECT total_changes() AS n').get().n;
    for(let i=0;i<5;i++)assert.equal((await api.savePlaylistRankingSettings(db,input)).updatedAt,first.updatedAt);
    assert.equal(sqlite.prepare('SELECT total_changes() AS n').get().n,before);
    await api.savePlaylistRankingSettings(db,{history:[{period:'T11/26',rows:[{id:'p1',name:'One',rank:1}]}]});
    assert.equal((await api.getPlaylistRankingSettings(db)).history[0].rows[0].rank,1);
    assert.ok(sqlite.prepare('SELECT total_changes() AS n').get().n>before);
  } finally {sqlite.close();}
});

test('POST acknowledges settings without feeding history back; GET still returns saved history',async()=>{
  const {readFile}=await import('node:fs/promises');
  const source=await readFile('src/index.ts','utf8');
  const block=source.slice(source.indexOf('  if (url.pathname === "/settings/playlist-ranking")'),source.indexOf('  if (url.pathname === "/settings/song-ranking")'));
  const handle=new (Object.getPrototypeOf(async()=>{}).constructor)('url','req','env','savePlaylistRankingSettings','getPlaylistRankingSettings','json',block);
  const {sqlite,db}=fixture();
  try {
    const input={history:[{period:'T11/26',rows:[{id:'p1',name:'One',rank:2}]}]};
    const run=method=>handle(new URL('https://test/settings/playlist-ranking'),{method,json:async()=>input},{DB:db},api.savePlaylistRankingSettings,api.getPlaylistRankingSettings,x=>x);
    const ack=await run('POST');assert.equal('history' in ack.settings,false);
    assert.deepEqual((await run('GET')).settings.history,input.history);
  } finally {sqlite.close();}
});

test('preference command route is user-only/no-cache and retries exhausted CAS as uncertain',async()=>{
  const {readFile}=await import('node:fs/promises');
  const source=await readFile('src/index.ts','utf8');
  assert.match(source,/USER_POSTS[^\n]+"\/settings\/playlist-ranking\/preference"/);
  assert.match(source,/NO_CACHE[^\n]+"\/settings\/playlist-ranking\/preference"/);
  assert.match(source,/result\.error==='playlist_ranking_settings_conflict'\?503:400/);
});
