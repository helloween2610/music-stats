import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
const b=await build({stdin:{contents:"export {artistSql} from './src/artistRank';export {albumAtSQL} from './src/albumRank';export {effectiveAlbumGroups} from './src/albumGroups';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
const api=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
test('artist thirty and album fifteen raw plays qualify inclusively; bonuses cannot bypass entry',()=>{
 const db=new DatabaseSync(':memory:');
 try{
 db.exec(`CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT); CREATE TABLE tracks(id TEXT,title TEXT,artist TEXT,album_artist TEXT,album TEXT,genre TEXT,duration_s INTEGER,plays_to_12_2024 INTEGER);
 CREATE TABLE effective_plays(track_id TEXT,play_milli INTEGER,source TEXT,audit_bonus_milli INTEGER,contribution_duration_ms INTEGER,audit_bonus_duration_ms INTEGER,play_date TEXT);`);
 for(const n of [14,15,29,30]){
 db.prepare('INSERT INTO tracks VALUES(?,?,?,?,?,?,?,?)').run('t'+n,'Song','Artist'+n,'Artist'+n,'Album'+n,'Metal',180,n);
 db.prepare('INSERT INTO effective_plays VALUES(?,?,?,?,?,?,?)').run('t'+n,100000,'bonus',100000,18000000,18000000,'2026-12-10');
 }
 const run=(sql)=>{const values=['2026-12-10','2025-01-01','2026-12-10',5000],args=[];const q=sql.replace(/\?(\d+)/g,(_,i)=>{args.push(values[Number(i)-1]);return '?';});return db.prepare(q).all(...args);};
 assert.deepEqual(run(api.artistSql('at')).map(r=>r.artist),['Artist30']);
 assert.deepEqual(run(api.albumAtSQL(api.effectiveAlbumGroups({version:1,groups:[]}))).map(r=>r.album).sort(),['Album15','Album29','Album30']);
 }finally{db.close();}
});

test('album chart uses track-weighted score rather than level/hour precedence',()=>{
 const db=new DatabaseSync(':memory:');
 try {
 db.exec(`CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT); CREATE TABLE tracks(id TEXT,title TEXT,artist TEXT,album_artist TEXT,album TEXT,genre TEXT,duration_s INTEGER,plays_to_12_2024 INTEGER);
 CREATE TABLE effective_plays(track_id TEXT,play_milli INTEGER,source TEXT,audit_bonus_milli INTEGER,contribution_duration_ms INTEGER,audit_bonus_duration_ms INTEGER,play_date TEXT);`);
 const insert=db.prepare('INSERT INTO tracks VALUES(?,?,?,?,?,?,?,?)');
 insert.run('one','Song','A','A','Single track','Metal',3600,48);
 for(let i=0;i<12;i++)insert.run('full'+i,'Song'+i,'B','B','Full album','Metal',180,60);
 const sql=api.albumAtSQL(api.effectiveAlbumGroups({version:1,groups:[]}));
 const args=[];const q=sql.replace(/\?(\d+)/g,(_,i)=>{args.push(i==='1'?'2026-12-10':'2025-01-01');return '?';});
 assert.deepEqual(db.prepare(q).all(...args).map(r=>[r.album,r.rank]),[['Full album',1],['Single track',2]]);
 }finally {db.close();}
});
