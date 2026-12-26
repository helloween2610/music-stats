import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';

function nativeStarUpSQL(){
  const source=readFileSync('ios/App/App/CloudPlayStore.swift','utf8');
  const body=source.match(/func localStarUpInputs\([\s\S]*?let rows = queryRows\("""\n([\s\S]*?)\n\s*""", \[asOf, lastfmFrom\]\)/)?.[1];
  assert.ok(body,'native Star Up SQL is present');
  return body.replace(/^\s{16}/gm,'');
}

test('native Star Up counts canonical Last.fm plays once and excludes merged native rows',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE tracks(
      id TEXT,title TEXT,artist TEXT,album_artist TEXT,album TEXT,duration_s INTEGER,date_added TEXT,
      my_rating REAL,plays_to_12_2024 INTEGER,comments TEXT,in_library INTEGER,apple_pid TEXT,library_metadata TEXT
    );
    CREATE TABLE plays(
      play_id TEXT,server_id INTEGER,track_id TEXT,play_date TEXT,deleted_at INTEGER
    );
    CREATE TABLE play_observations(
      observation_id TEXT,play_id TEXT,source TEXT,server_play_id INTEGER,raw_json TEXT,deleted_at INTEGER
    );
    INSERT INTO tracks VALUES
      ('A','A song','Band',NULL,'Album',600,'2025-01-01',40,7,'',1,'PID-A',NULL),
      ('B','B song','Band',NULL,'Album',600,'2025-01-01',20,0,'',1,'PID-B',NULL);
    INSERT INTO plays VALUES
      ('lf',1,'A','2026-10-01',NULL),
      ('native',2,'A','2026-10-02',NULL),
      ('merged',3,'B','2026-10-03',NULL),
      ('bad-json',4,'B','2026-10-04',NULL),
      ('deleted',5,'A','2026-10-05',1);
    INSERT INTO play_observations VALUES
      ('lf:1','lf','lastfm',1,'{"id":1,"source":"lastfm"}',NULL),
      ('lf:1:duplicate','lf','lastfm',1,'{"id":1,"source":"lastfm"}',NULL),
      ('native:2','native','native',2,'{"id":2,"source":"native"}',NULL),
      ('merged:native','merged','native',3,'{"id":3,"source":"native","lastfm_uts":123}',NULL),
      ('merged:lastfm','merged','lastfm',3,'{"id":3,"source":"native","lastfm_uts":123}',NULL),
      ('bad-json:lastfm','bad-json','lastfm',4,'not-json',NULL),
      ('deleted:lastfm','deleted','lastfm',5,'{"id":5,"source":"lastfm"}',NULL);
  `);
  try {
    const rows=db.prepare(nativeStarUpSQL()).all('2026-10-30','2024-12-02');
    assert.deepEqual(rows.map(row=>[row.track_id,row.lastfm_plays,row.lastfm_hours]),[
      ['A',1,1/6],['B',0,0],
    ]);
  } finally { db.close(); }
});

test('both native bridges expose Star Up inputs without a page API',()=>{
  const ios=readFileSync('ios/App/App/LocalMusicServer.swift','utf8');
  const mac=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
  const bridge=readFileSync('src/lib/ios-bridge.ts','utf8');
  for(const source of [ios,mac]) {
    assert.match(source,/action == "star-up-inputs"/);
    assert.match(source,/localStarUpInputs\(/);
  }
  assert.match(bridge,/action: 'star-up-inputs'/);
  assert.match(readFileSync('src/lib/local-stats-read.ts','utf8'),
    /url\.pathname === '\/star-up'[\s\S]*?loadLocalStarUp\(\{asOf, lastfmFrom: ready\.lastfmFrom\}\)/);
});

test('offline Star Up uses the shared engine and local playlist persistent IDs without HTTP',async()=>{
  const built=await build({
    stdin:{contents:`export {loadLocalStarUp} from './src/lib/local-star-up'; export {loadLocalStarUpPlaylistSnapshot} from './src/lib/playlists';`,resolveDir:process.cwd(),loader:'ts'},
    bundle:true,write:false,format:'esm',platform:'browser',
    plugins:[{name:'local-star-up-fixture',setup(build){
      build.onResolve({filter:/ios-bridge$/},()=>({path:'ios-bridge',namespace:'fixture'}));
      build.onLoad({filter:/ios-bridge/,namespace:'fixture'},()=>({contents:`
        export const loadLocalStarUpInputsInNativeApp=async()=>globalThis.localStarInputs;
      `}));
      build.onResolve({filter:/playlists$/},()=>({path:'playlists',namespace:'fixture'}));
      build.onLoad({filter:/playlists/,namespace:'fixture'},()=>({contents:`
        export const loadLocalStarUpPlaylistSnapshot=async()=>globalThis.localStarPlaylist;
      `}));
    }}],
  });
  const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
  const row=(track_id,apple_pid)=>({
    track_id,apple_pid,title:track_id,artist:'Band',album:'Album',duration_s:600,
    date_added:'2025-01-01',current_stars:3,lastfm_plays:46,lastfm_hours:7.6,baseline_plays:0,
  });
  globalThis.localStarInputs={asOf:'2026-10-30',rows:[row('KEEP','PID-K'),row('STOP','PID-S')]};
  globalThis.localStarPlaylist={
    exportedAt:'2026-10-30T00:00:00Z',folders:[],
    playlists:[{id:'stop',name:'Rating: Stop Rating',items:['stop-track']}],
    tracks:{'stop-track':{persistentId:'PID-S'}},
  };
  let requests=0;
  globalThis.fetch=async()=>{requests++;throw new Error('offline');};
  const result=await api.loadLocalStarUp({asOf:'2026-10-30',lastfmFrom:'2024-12-02'});
  assert.equal(requests,0);
  assert.equal(result.source,'Baseline + Last.fm');
  assert.equal(result.playlist_snapshot_at,'2026-10-30T00:00:00Z');
  assert.deepEqual(result.rows.map(row=>[row.track_id,row.current_stars,row.target_stars]),[['KEEP',3,4]]);
});

test('real local playlist projection treats a verified empty inventory as ready and never falls back to HTTP',async()=>{
  const built=await build({
    stdin:{contents:`export {loadLocalStarUp} from './src/lib/local-star-up'; export {loadLocalStarUpPlaylistSnapshot} from './src/lib/playlists';`,resolveDir:process.cwd(),loader:'ts'},
    bundle:true,write:false,format:'esm',platform:'browser',
    plugins:[{name:'real-local-playlist-projection',setup(build){
      build.onResolve({filter:/^@\/config$/},()=>({path:'config',namespace:'fixture'}));
      build.onResolve({filter:/^@\/data\//},args=>({path:resolve('src',args.path.slice(2))}));
      build.onResolve({filter:/^\.\/ios-bridge$/},()=>({path:'ios-bridge',namespace:'fixture'}));
      build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='config'?`
        export const API_BASE='https://offline.invalid'; export const API_TOKEN='token';
        export const CAN_WRITE=false; export const DATA_SOURCE='auto'; export const FETCH_TIMEOUT_MS=10;
        export const IOS_APP=true; export const MAC_APP=false; export const BROWSER_PREVIEW=false;
        export const PREVIEW_PLAYER=false; export const MAC_NATIVE_BRIDGE=false;
        export const NATIVE_LOOPBACK_ORIGIN='http://127.0.0.1:0';
      `:`
        export const loadLocalStarUpInputsInNativeApp=async()=>globalThis.realStarInputs;
        export const loadNativePlaylistSnapshotInNativeApp=async()=>globalThis.realNativePlaylist;
        export const readPlaylistRosterStatusInNativeApp=async()=>null;
        export const loadPlaylistPreferencesInNativeApp=async()=>null;
        export const savePlaylistPreferenceInNativeApp=async()=>null;
        export const syncPlaylistPreferenceCommandsInNativeApp=async()=>null;
        export const loadLocalPlaylistProjectionSettingsInNativeApp=async()=>globalThis.realMirroredPlaylistRows || null;
        export const loadLocalSettingInNativeApp=async()=>null;
        export const readPlaylistRosterFileInNativeApp=async()=>null;
        export const writePlaylistRosterFileInNativeApp=async()=>true;
        export const readPlaylistRosterDiagnosticInNativeApp=async()=>null;
        export const writePlaylistRosterDiagnosticInNativeApp=async()=>true;
      `}));
    }}],
    define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
  });
  const values=new Map();
  globalThis.window={localStorage:{getItem:key=>values.get(key) ?? null,setItem:(key,value)=>values.set(key,value)},dispatchEvent:()=>{}};
  globalThis.realStarInputs={asOf:'2026-10-30',rows:[{
    track_id:'EMPTY-RULES',apple_pid:'PID-E',title:'Empty rules song',artist:'Band',album:'Album',duration_s:600,
    date_added:'2025-01-01',current_stars:3,lastfm_plays:46,lastfm_hours:7.6,baseline_plays:0,
  }]};
  globalThis.realNativePlaylist={exportedAt:'2026-10-30T00:00:00Z',source:'iOS Music Library',folders:[],playlists:[],tracks:{}};
  const transportBuilt=await build({
    stdin:{contents:`export {encodePlaylistProjectionSettings} from '../../../../shared/playlist-projection-transport';`,resolveDir:resolve('src/lib'),loader:'ts'},
    bundle:true,write:false,format:'esm',platform:'browser',
  });
  const transport=await import('data:text/javascript;base64,'+Buffer.from(transportBuilt.outputFiles[0].text).toString('base64'));
  globalThis.realMirroredPlaylistRows=(await transport.encodePlaylistProjectionSettings({
    exportedAt:'2026-10-30T00:00:00Z',source:'Playlist local projection',localProjectionVersion:1,
    folders:[],playlists:[],tracks:{},
  })).rows;
  let requests=0;
  globalThis.fetch=async()=>{requests++;throw new Error('offline');};
  const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
  const result=await api.loadLocalStarUp({asOf:'2026-10-30',lastfmFrom:'2024-12-02'});
  assert.equal(requests,0);
  assert.equal(result.total,1);
  assert.equal(result.rows[0].track_id,'EMPTY-RULES');
  const snapshot=await api.loadLocalStarUpPlaylistSnapshot();
  assert.deepEqual(snapshot.playlists,[],'verified empty projection must not be repopulated from bundled JSON');

  globalThis.realMirroredPlaylistRows=globalThis.realMirroredPlaylistRows.filter(row=>!row.key.includes(':part:'));
  assert.equal(await api.loadLocalStarUpPlaylistSnapshot(),null,'fresh restore must defer while a projected generation is incomplete');
  assert.equal(await api.loadLocalStarUp({asOf:'2026-10-30',lastfmFrom:'2024-12-02'}),null);
});
