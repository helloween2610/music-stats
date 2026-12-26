import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/currentStreaks.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const {CURRENT_STREAKS_SQL}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const swift=readFileSync('../zalo-miniapp/music-stats/ios/App/App/CloudPlayStore.swift','utf8');
const native=swift.split('func localCurrentStreaks(')[1].split('queryRows("""')[1].split('"""')[0];
for(const [label,sql] of [['server',CURRENT_STREAKS_SQL],['native',native]])test(label+': current runs, thresholds, expiry and deduplicated collection days',()=>{
 const db=new DatabaseSync(':memory:');
 try{
 db.exec('CREATE TABLE plays(track_id TEXT,play_date TEXT,deleted_at INTEGER)');
 const mapping=[];
 const add=(id,kind,start,end,entity=id)=>{
  mapping.push({id,kind,entity});
  for(let d=start;d<=end;d++)db.prepare('INSERT INTO plays VALUES(?,?,NULL)').run(id,`2026-12-${String(d).padStart(2,'0')}`);
 };
 add('old','song',1,10);add('old','song',17,19);
 add('yesterday','song',16,18);add('expired','song',15,17);add('short','song',19,19);add('two','song',18,19);
 add('album','album',13,19);add('artist','artist',12,18);add('three','artist',17,19);add('artistShort','artist',18,19);add('albumThree','album',17,19);add('albumShort','album',18,19);
 add('partA','album',13,16,'combined');add('partB','album',16,19,'combined');
 db.prepare('INSERT INTO plays VALUES(?,?,NULL)').run('old','2026-12-19');
 for(const invalid of ['2026-12-20','2026-02-30',null])db.prepare('INSERT INTO plays VALUES(?,?,NULL)').run('short',invalid);
 const rows=db.prepare(sql).all('2026-12-19',JSON.stringify(mapping));
 assert.deepEqual(Object.fromEntries(rows.map(r=>[r.entity_key,r.streakDays])),{album:7,albumThree:3,combined:7,artist:7,three:3,old:3,two:2,yesterday:3});
 const tomorrow=db.prepare(sql).all('2026-12-20',JSON.stringify(mapping));assert.ok(!tomorrow.some(r=>r.entity_key==='yesterday'||r.entity_key==='artist'));
 if(label==='native'){
 db.prepare('UPDATE plays SET deleted_at=1 WHERE track_id=? AND play_date=?').run('album','2026-12-16');
 assert.equal(db.prepare(sql).all('2026-12-19',JSON.stringify(mapping)).find(r=>r.entity_key==='album')?.streakDays,3);
 }
 }finally{db.close();}
});
test('current streak SQL parity',()=>{
 const norm=s=>s.replace('/* live plays only */','').replace('AND p.deleted_at IS NULL','').replace(/\s+/g,' ').trim();
 assert.equal(norm(native),norm(CURRENT_STREAKS_SQL));
});
