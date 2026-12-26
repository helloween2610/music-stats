import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
const load = async file => {
 const built=await build({entryPoints:[file],bundle:true,write:false,platform:'node',format:'esm'});
 return import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
};
const {cachedByDependencies,requestDependencies,revisionQuery,memoDependencies}=await load('src/cacheDependencies.ts');
const {memo,bumpVersion,meter}=await load('src/cache.ts');
const {overview}=await load('src/overview.ts');
const worker=(await load('src/index.ts')).default;
function fixture(){
 const db=new DatabaseSync(':memory:');
 for(const f of fs.readdirSync('migrations').filter(f=>f.endsWith('.sql')).sort()) db.exec(fs.readFileSync('migrations/'+f,'utf8'));
 db.exec("INSERT INTO tracks(id,title,artist,album_artist,album,album_id,duration_s,plays_to_12_2024,genre,date_added) VALUES('TR1','Song','A','A','Album','AB1',180,5,'Rock','2024-01-01'),('TR2','Song 2','B','B','Album 2','AB2',240,4,'Rock','2024-01-01')");
 const prepare=(sql,values=[])=>{
  const args=[];const q=sql.replace(/\?(\d+)/g,(_,n)=>{args.push(values[Number(n)-1]);return '?';});
  return {bind(...vs){return prepare(sql,vs);},async first(){return db.prepare(q).get(...args)||null;},async all(){return {results:db.prepare(q).all(...args),meta:{rows_read:0,rows_written:0}};},async run(){return {meta:db.prepare(q).run(...args)};}};
 };
 const DB={prepare,async batch(stmts){return Promise.all(stmts.map(s=>s.all()));}};
 const env={DB,LASTFM_FROM:'2024-12-02',APP_TOKEN:'test'};
 const play=(day,track='TR1')=>db.prepare("INSERT INTO plays(source,play_date,title,artist,track_id) VALUES('lastfm',?,'Song','A',?)").run(day,track).lastInsertRowid;
 const plan=(path,today='2026-10-25')=>requestDependencies(new URL('https://test'+path),today);
 const revision=async d=>{const q=revisionQuery(d);return (await DB.prepare(`SELECT ${q.sql} AS revision`).bind(...q.args).first()).revision;};
 return {db,env,play,plan,revision};
}

test('daily and summary schema changes produce fresh dependency-cache keys',()=>{
 const f=fixture();try{
  assert.match(f.plan('/daily').key,/_cacheSchema=weekday-average-effective-v2/);
  assert.match(f.plan('/summary').key,/_cacheSchema=progress-peak-effective-v2/);
 }finally{f.db.close();}
});

test('album grouping invalidates only album chart and history dependency keys',async()=>{
 const f=fixture();try{
  const album=f.plan('/charts/albums?asOf=2026-10-25').dependencies;
  const songs=f.plan('/charts/songs?window=at&asOf=2026-10-25').dependencies;
  assert.equal(album.albumGroups,true);
  const beforeAlbum=await f.revision(album),beforeSongs=await f.revision(songs);
  f.db.exec(`INSERT INTO settings(key,value) VALUES('album_groups_v1','{"version":1,"groups":[]}')`);
  assert.notEqual(await f.revision(album),beforeAlbum);
  assert.equal(await f.revision(songs),beforeSongs);
 }finally{f.db.close();}
});

test('Star Up invalidates on baseline, library rating and in-range plays, not passive Apple counters',async()=>{
 const f=fixture();try{
  const plan=f.plan('/star-up?asOf=2026-10-30');
  assert.match(plan.key,/_cacheSchema=marvis-bounded-v2/);
  assert.equal(plan.dependencies.library,'core');
  assert.equal(plan.dependencies.libraryRatings,true);
  assert.equal(plan.dependencies.playlists,true);
  assert.deepEqual(plan.dependencies.plays,{from:'2024-12-02',to:'2026-10-30'});
  let computes=0;
  const get=()=>cachedByDependencies(f.env,plan.key,plan.dependencies,async()=>Response.json({calculation:++computes}));
  assert.equal((await get()).headers.get('x-cache'),'miss');
  assert.equal((await get()).headers.get('x-cache'),'hit');
  f.db.exec("UPDATE tracks SET apple_plays=999 WHERE id='TR1'");
  assert.equal((await get()).headers.get('x-cache'),'hit');
  f.db.exec("UPDATE tracks SET plays_to_12_2024=7 WHERE id='TR1'");
  assert.equal((await get()).headers.get('x-cache'),'miss');
  f.db.exec("UPDATE tracks SET my_rating=60 WHERE id='TR1'");
  assert.equal((await get()).headers.get('x-cache'),'miss');
  f.play('2026-10-30');assert.equal((await get()).headers.get('x-cache'),'miss');
  f.play('2026-10-31');assert.equal((await get()).headers.get('x-cache'),'hit');
  await bumpVersion(f.env,'playlist import',true);
  assert.equal((await get()).headers.get('x-cache'),'miss');
  assert.equal(computes,5);
 }finally{f.db.close();}
});

test('closed September payload persists past 24 hours and October syncs, while September edits recompute',async()=>{
 const f=fixture();try{
  f.play('2026-09-01');const p=f.plan('/overview?scope=2026-09');let computes=0;
  const get=()=>cachedByDependencies(f.env,p.key,p.dependencies,async()=>{computes++;return Response.json(await overview(f.env,'2026-09','2026-10-25',25));});
  const original=await (await get()).json();f.db.exec("UPDATE dependency_cache SET created_at='2020-01-01 00:00:00'");
  f.play('2026-10-25');await bumpVersion(f.env,'sync new play');
  assert.equal((await get()).headers.get('x-cache'),'hit');assert.equal(computes,1);
  assert.equal(f.plan('/overview?scope=2026-09','2026-11-04').key,p.key);
  const id=f.play('2026-09-29');let r=await get();assert.equal(r.headers.get('x-cache'),'miss');
  const changed=await r.json();assert.equal(changed.totals.plays,original.totals.plays+1);
  f.db.prepare('DELETE FROM plays WHERE id=?').run(id);r=await get();assert.equal(r.headers.get('x-cache'),'miss');assert.deepEqual(await r.json(),original);
 }finally{f.db.close();}
});

test('mutation ranges are exact, include both old/new dates and ignore no-op matching bookkeeping',async()=>{
 const f=fixture();try{
  const sep={plays:{from:'2026-09-01',to:'2026-09-30'}},oct={plays:{from:'2026-10-01',to:'2026-10-25'}};
  const id=f.play('2026-09-30');const a=await f.revision(sep),b=await f.revision(oct);
  f.db.prepare('UPDATE plays SET play_date=? WHERE id=?').run('2026-10-01',id);
  assert.notEqual(await f.revision(sep),a);assert.notEqual(await f.revision(oct),b);
  const c=await f.revision(oct);f.db.prepare('UPDATE plays SET track_id=? WHERE id=?').run('TR2',id);assert.notEqual(await f.revision(oct),c);
  const d=await f.revision(oct);f.db.prepare('UPDATE plays SET match_tried=1 WHERE id=?').run(id);assert.equal(await f.revision(oct),d);
  f.play('2026-10-26');assert.equal(await f.revision(oct),d);
  const r={plays:{from:'2026-08-16',to:'2026-10-15'}};
  for(const [date,changes] of [['2026-08-15',false],['2026-08-16',true],['2026-09-20',true],['2026-10-15',true],['2026-10-16',false]]){
   const before=await f.revision(r);f.play(date);assert.equal((await f.revision(r))!==before,changes,date);
  }
 }finally{f.db.close();}
});

test('rules, library metadata, snapshots and board invalidate only their dependent groups',async()=>{
 const f=fixture();try{
  const sep=f.plan('/overview?scope=2026-09').dependencies;
  let before=await f.revision(sep);
  f.db.exec("INSERT INTO settings VALUES('rules','{}')");assert.notEqual(await f.revision(sep),before);
  before=await f.revision(sep);f.db.exec("UPDATE settings SET value='{}' WHERE key='rules'");assert.equal(await f.revision(sep),before);
  f.db.exec("UPDATE tracks SET rank_weight_custom=0.8 WHERE id='TR1'");assert.notEqual(await f.revision(sep),before);
  const history=f.plan('/history/songs?asOf=2026-09-30').dependencies;
  before=await f.revision(sep);const h=await f.revision(history);
  f.db.exec("INSERT INTO rank_snapshots(kind,period,rank,entity_id,source) VALUES('song','T09/26',1,'TR1','computed')");
  assert.equal(await f.revision(sep),before);assert.notEqual(await f.revision(history),h);
  const pts=memoDependencies('points|2026-09-30');let pt=await f.revision(pts);
  f.db.exec("INSERT INTO board_periods VALUES('T10/26','mm','2026-10-01','2026-10-31','computed'); INSERT INTO board VALUES('T10/26','artist',1,'A')");
  assert.equal(await f.revision(pts),pt);assert.equal(await f.revision(sep),before);
  f.db.exec("INSERT INTO board_periods VALUES('T09/26','mm','2026-09-01','2026-09-30','computed'); INSERT INTO board VALUES('T09/26','artist',1,'A')");assert.notEqual(await f.revision(pts),pt);
  pt=await f.revision(pts);f.db.exec("UPDATE board SET entity='B' WHERE period='T09/26'");assert.notEqual(await f.revision(pts),pt);
 }finally{f.db.close();}
});

test('passive native counters keep statistics warm while activity and ratings invalidate only their consumers',async()=>{
 const f=fixture();try{
  const overview=f.plan('/overview?scope=2026-09').dependencies;
  const history=f.plan('/history/songs?asOf=2026-09-30').dependencies;
  const artistHistory=f.plan('/history/artists?asOf=2026-09-30').dependencies;
  const rating=f.plan('/ratings?asOf=2026-09-30').dependencies;
  const library=f.plan('/library/tracks').dependencies;
  const initial={overview:await f.revision(overview),history:await f.revision(history),rating:await f.revision(rating),library:await f.revision(library)};

  f.db.exec("UPDATE tracks SET apple_plays=99,apple_skips=4,apple_pid='P1',library_metadata='{\"a\":1}' WHERE id='TR1'");
  assert.equal(await f.revision(overview),initial.overview);
  assert.equal(await f.revision(history),initial.history);
  assert.equal(await f.revision(rating),initial.rating);
  assert.notEqual(await f.revision(library),initial.library);

  const afterPassive={overview:await f.revision(overview),history:await f.revision(history),artistHistory:await f.revision(artistHistory),rating:await f.revision(rating)};
  f.db.exec("UPDATE tracks SET last_played='2026-09-20T10:00' WHERE id='TR1'");
  assert.equal(await f.revision(overview),afterPassive.overview);
  assert.equal(await f.revision(history),afterPassive.history);
  assert.equal(await f.revision(artistHistory),afterPassive.artistHistory);
  assert.equal(await f.revision(rating),afterPassive.rating);

  const afterActivity={overview:await f.revision(overview),history:await f.revision(history),rating:await f.revision(rating)};
  f.db.exec("UPDATE tracks SET my_rating=80 WHERE id='TR1'");
  assert.equal(await f.revision(overview),afterActivity.overview);
  assert.equal(await f.revision(history),afterActivity.history);
  assert.notEqual(await f.revision(rating),afterActivity.rating);

  const beforeCore={overview:await f.revision(overview),history:await f.revision(history),rating:await f.revision(rating)};
  f.db.exec("UPDATE tracks SET rank_weight_custom=0.8 WHERE id='TR1'");
  assert.notEqual(await f.revision(overview),beforeCore.overview);
  assert.notEqual(await f.revision(history),beforeCore.history);
  assert.notEqual(await f.revision(rating),beforeCore.rating);
 }finally{f.db.close();}
});

test('unplayed library additions keep history warm while represented tracks still invalidate it',async()=>{
 const f=fixture();try{
  const history=f.plan('/history/songs?asOf=2026-09-30').dependencies;
  const overview=f.plan('/overview?scope=2026-09').dependencies;
  assert.equal(history.library,'history');
  assert.equal(overview.library,'core');
  const initialHistory=await f.revision(history),initialOverview=await f.revision(overview);
  f.db.exec("INSERT INTO tracks(id,title,artist,album,plays_to_12_2024) VALUES('TR3','New','C','New Album',0)");
  assert.equal(await f.revision(history),initialHistory);
  assert.notEqual(await f.revision(overview),initialOverview);

  let before=await f.revision(history);
  f.db.exec("UPDATE tracks SET title='New title' WHERE id='TR3'");
  assert.equal(await f.revision(history),before);
  f.play('2026-09-20','TR3');
  before=await f.revision(history);
  f.db.exec("UPDATE tracks SET duration_s=200 WHERE id='TR3'");
  assert.notEqual(await f.revision(history),before);

  f.db.exec("INSERT INTO tracks(id,title,artist,album,plays_to_12_2024) VALUES('TR4','Baseline','D','Old Album',0)");
  before=await f.revision(history);
  f.db.exec("UPDATE tracks SET plays_to_12_2024=3 WHERE id='TR4'");
  assert.notEqual(await f.revision(history),before);
 }finally{f.db.close();}
});

test('historical shared memos survive later plays and cannot hide a relevant correction',async()=>{
 const f=fixture();try{
  f.play('2026-09-25');let runs=0;
  const get=()=>memo(f.env,'songs-at|2026-09-30',async()=>({runs:++runs}));
  await get();f.play('2026-10-25');await bumpVersion(f.env,'new play');assert.equal((await get()).runs,1);
  f.play('2026-09-26');assert.equal((await get()).runs,2);
 }finally{f.db.close();}
});

test('formula-keyed song-rank memos survive legacy purges and invalidate on relevant changes',async()=>{
 const f=fixture();try{
  f.play('2026-09-25');let runs=0;
  const get=(formula='1:2')=>memo(f.env,`songs-at-v2|2026-09-30|${formula}`,async()=>({runs:++runs}));
  assert.equal((await get()).runs,1);
  f.play('2026-10-01');await bumpVersion(f.env,'legacy hard reset',true);
  assert.equal((await get()).runs,1);
  assert.equal((await get('1:3')).runs,2);
  assert.equal((await get()).runs,1);
  f.play('2026-09-30');assert.equal((await get()).runs,3);
  f.db.exec("UPDATE tracks SET rank_weight_override=0.75 WHERE id='TR1'");
  assert.equal((await get()).runs,4);
  f.db.exec("UPDATE tracks SET stop_rating_at='2026-09-29T10:00:00' WHERE id='TR1'");
  assert.equal((await get()).runs,5);
  f.db.exec("UPDATE tracks SET last_played='2026-10-01T12:00:00' WHERE id='TR1'");
  assert.equal((await get()).runs,5);
  assert.equal(memoDependencies('songs-at-v2|2026-09-99|1:2'),null);
 }finally{f.db.close();}
});

test('a mutation during computation cannot publish stale output under the new revision',async()=>{
 const f=fixture();try{
  const p=f.plan('/overview?scope=2026-09');let release;const gate=new Promise(r=>release=r);
  const first=cachedByDependencies(f.env,p.key,p.dependencies,async()=>{await gate;return Response.json({old:true});});
  await new Promise(r=>setTimeout(r,0));f.play('2026-09-25');release();await first;
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM dependency_cache').get().n,0);
  const next=await cachedByDependencies(f.env,p.key,p.dependencies,async()=>Response.json({old:false}));assert.equal(next.headers.get('x-cache'),'miss');assert.deepEqual(await next.json(),{old:false});
 }finally{f.db.close();}
});

test('single-flight coalesces across metered request wrappers but separates changed dependencies',async()=>{
 const f=fixture();try{
  const p=f.plan('/overview?scope=2026-09');let release,runs=0;const gate=new Promise(r=>release=r);
  const get=()=>cachedByDependencies({...f.env,DB:meter(f.env.DB).db},p.key,p.dependencies,async()=>{runs++;await gate;return Response.json({runs});});
  const a=get();await new Promise(r=>setTimeout(r,0));const b=get();await new Promise(r=>setTimeout(r,0));assert.equal(runs,1);
  f.play('2026-09-02');const c=get();await new Promise(r=>setTimeout(r,0));assert.equal(runs,2);release();
  const out=await Promise.all([a,b,c]);assert.equal(out[1].headers.get('x-cache'),'coalesced');
 }finally{f.db.close();}
});

test('response routing preserves calendar comparisons and independent library/artwork domains',async()=>{
 const f=fixture();try{
  const jobs=[];const get=async path=>{const r=await worker.fetch(new Request('https://test'+path,{headers:{authorization:'Bearer test'}}),f.env,{waitUntil(p){jobs.push(p);}});await Promise.all(jobs.splice(0));return r;};
  const path='/charts/songs?window=month&asOf=2026-09-30';
  f.play('2026-09-02');assert.equal((await get(path)).status,200);assert.equal((await get(path)).headers.get('x-cache'),'hit');
  f.play('2026-10-20');assert.equal((await get(path)).headers.get('x-cache'),'hit');
  f.play('2026-08-20');assert.equal((await get(path)).headers.get('x-cache'),'miss');
  const lib='/release-years';await get(lib);f.play('2026-09-20');assert.equal((await get(lib)).headers.get('x-cache'),'hit');
  f.db.exec("INSERT INTO artwork(kind,key,url,fetched_at) VALUES('artist','A','url',datetime('now'))");assert.equal((await get(path)).headers.get('x-cache'),'miss');
  assert.equal((await get(path)).headers.get('x-cache'),'hit');f.db.exec("UPDATE artwork SET url='url2'");assert.equal((await get(path)).headers.get('x-cache'),'hit');
  const version=await (await get('/data-version')).json();f.play('2026-10-22');assert.notEqual((await (await get('/data-version')).json()).revision,version.revision);
 }finally{f.db.close();}
});


test('cached statistics match fresh computation after in-period and out-of-period mutations',async()=>{
 const f=fixture();try{
  f.play('2026-08-01');f.play('2026-09-15');f.play('2026-09-15');
  const jobs=[];
  const get=async path=>{const r=await worker.fetch(new Request('https://test'+path,{headers:{authorization:'Bearer test'}}),f.env,{waitUntil(p){jobs.push(p);}});await Promise.all(jobs.splice(0));const data=await r.json();assert.equal(r.status,200,JSON.stringify({path,data}));return data;};
  for(const route of ['/summary','/daily','/overview?scope=all','/overview?scope=2026-09','/history/period?scope=2026-09','/new-additions?scope=2026-09','/charts/songs?window=month','/charts/artists?window=month','/charts/albums','/history/albums?artist=A&album=Album','/history/albums-summary','/artists/alltime','/artists/week','/artist/A','/song/TR1','/history/songs','/history/song-ranks?ids=TR1','/history/artists','/points/artists','/ratings']){
   const path=route+(route.includes('?')?'&':'?')+'asOf=2026-09-30';
   await get(path);
   for(const day of ['2026-10-01','2026-09-25']){
    f.play(day);const cached=await get(path);
    f.db.exec('DELETE FROM dependency_cache');
    assert.deepEqual(cached,await get(path),path+' mutation '+day);
   }
  }
  const old=f.plan('/overview?scope=all&asOf=2024-10-01');
  const before=await f.revision(old.dependencies);f.play('2024-11-30');assert.notEqual(await f.revision(old.dependencies),before);
 }finally{f.db.close();}
});

const {nativePlayerVersion,nativeLibraryIdentity}=await load('src/nativePlayerCache.ts');
test('native player revisions ignore passive activity, but track identity, plays and ranking changes',async()=>{
 const f=fixture();try{
  const get=()=>nativePlayerVersion(f.env,'2026-11-01');let a=await get();
  f.db.exec("UPDATE tracks SET apple_plays=99,apple_skips=8,my_rating=100,last_played='2026-11-01',library_metadata='{}' WHERE id='TR1'");
  assert.deepEqual(await get(),a);
  f.db.exec("UPDATE tracks SET apple_pid='A123' WHERE id='TR1'");
  let b=await get();assert.notEqual(b.identity,a.identity);assert.equal(b.ranks,a.ranks);
  f.play('2026-11-01');a=await get();assert.equal(a.identity,b.identity);assert.notEqual(a.ranks,b.ranks);
  f.db.exec("UPDATE tracks SET title='Renamed' WHERE id='TR1'");
  b=await get();assert.notEqual(b.identity,a.identity);assert.notEqual(b.ranks,a.ranks);
  for(const domain of ['rules','snapshots']){
   f.db.prepare("INSERT INTO cache_revisions(domain,period,revision) VALUES(?,'*',1) ON CONFLICT(domain,period) DO UPDATE SET revision=revision+1").run(domain);
   a=await get();assert.notEqual(a.ranks,b.ranks);assert.equal(a.identity,b.identity);b=a;
  }
  f.db.exec("UPDATE tracks SET plays_to_12_2024=100 WHERE id='TR1'");
  assert.notEqual((await get()).ranks,b.ranks);
  assert.equal((await nativePlayerVersion(f.env,'2026-11-02')).ranks,(await get()).ranks);
  f.play('2026-11-02');assert.notEqual((await nativePlayerVersion(f.env,'2026-11-02')).ranks,(await get()).ranks);
 }finally{f.db.close();}
});
test('native identity is minimal, handles deletions and rejects old revisions',async()=>{
 const f=fixture();try{
  const v=await nativePlayerVersion(f.env,'2026-11-01');
  const response=await nativeLibraryIdentity(f.env,v.identity);
  assert.equal(response.rows.length,2);
  assert.deepEqual(Object.keys(response.rows[0]).sort(),['album','apple_pid','artist','id','title']);
  f.db.exec("DELETE FROM tracks WHERE id='TR2'");
  assert.equal(await nativeLibraryIdentity(f.env,v.identity),null);
  const fresh=await nativePlayerVersion(f.env,'2026-11-01');
  assert.equal((await nativeLibraryIdentity(f.env,fresh.identity)).rows.length,1);
 }finally{f.db.close();}
});
test('native identity rejects concurrent changes instead of publishing a mixed snapshot',async()=>{
 const f=fixture();try{
  const v=await nativePlayerVersion(f.env,'2026-11-01');
  const DB={...f.env.DB,prepare(sql){
   const stmt=f.env.DB.prepare(sql);
   if(sql.startsWith('SELECT id,title'))return {...stmt,async all(){
    const rows=await stmt.all();f.db.exec("UPDATE tracks SET apple_pid='NEW' WHERE id='TR1'");return rows;
   }};
   return stmt;
  }};
  assert.equal(await nativeLibraryIdentity({...f.env,DB},v.identity),null);
 }finally{f.db.close();}
});


test('full song history keeps its exact payload through native activity, while scoped history refreshes',async()=>{
 const f=fixture();try{
  const {songHistory,scopedSongHistory}=await load('src/history.ts');
  f.play('2026-09-15');
  const full=f.plan('/history/songs?asOf=2026-09-30');
  const scoped=f.plan('/history/song-ranks?ids=TR1&asOf=2026-09-30');
  let computes=0;
  const get=()=>cachedByDependencies(f.env,full.key,full.dependencies,async()=>{computes++;return Response.json(await songHistory(f.env,'2026-09-30',100,36));});
  const original=await (await get()).json();
  const scopedBefore=await scopedSongHistory(f.env,['TR1'],36,'2026-09-30');
  const scopedRevision=await f.revision(scoped.dependencies);
  f.db.exec("UPDATE tracks SET last_played='2026-09-29T10:00:00' WHERE id='TR1'");
  const reused=await get();assert.equal(reused.headers.get('x-cache'),'hit');
  assert.deepEqual(await reused.json(),original);
  assert.deepEqual(await songHistory(f.env,'2026-09-30',100,36),original);
  assert.notEqual(await f.revision(scoped.dependencies),scopedRevision);
  assert.notEqual((await scopedSongHistory(f.env,['TR1'],36,'2026-09-30')).rows[0].lastPlayedAt,scopedBefore.rows[0].lastPlayedAt);
  f.play('2026-10-01');assert.equal((await get()).headers.get('x-cache'),'hit');
  f.play('2026-09-30');assert.equal((await get()).headers.get('x-cache'),'miss');
  assert.equal(computes,2);
  assert.deepEqual(await (await get()).json(),await songHistory(f.env,'2026-09-30',100,36));
  f.db.exec("UPDATE tracks SET duration_s=200 WHERE id='TR1'");
  assert.equal((await get()).headers.get('x-cache'),'miss');
  f.db.exec("INSERT INTO rank_snapshots(kind,period,rank,entity_id,source) VALUES('song','T09/26',1,'TR1','computed')");
  assert.equal((await get()).headers.get('x-cache'),'miss');
 }finally{f.db.close();}
});

test('collection streak routes group albums, merge artist days, and invalidate with new history/group settings',async()=>{
 const f=fixture();try{
  f.db.exec("UPDATE tracks SET artist='A',album_artist='A',album='Deluxe' WHERE id='TR2'");
  for(let d=1;d<=7;d++)f.play(`2025-01-0${d}`,d<4?'TR1':'TR2');
  const jobs=[];const get=async path=>{const r=await worker.fetch(new Request('https://test'+path,{headers:{authorization:'Bearer test'}}),f.env,{waitUntil(p){jobs.push(p);}});await Promise.all(jobs.splice(0));const data=await r.json();assert.equal(r.status,200,JSON.stringify(data));return data;};
  const artist=await get('/history/artist-streaks');assert.equal(artist.rows[0].streakDays,7);assert.equal(artist.rows[0].listeningSeconds,1500);
  assert.equal((await get('/history/album-streaks')).rows.length,0);
  f.db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run('album_groups_v1',JSON.stringify({version:1,groups:[{artist:'A',target:'Album',editions:['Deluxe']}]}));
  const albums=await get('/history/album-streaks');assert.equal(albums.rows.length,1);assert.equal(albums.rows[0].streakDays,7);assert.equal(albums.rows[0].album,'Album');
  f.play('2025-01-08','TR2');assert.equal((await get('/history/album-streaks')).rows[0].streakDays,8);
 }finally{f.db.close();}
});

test('archive albums cannot enter streak ranking while artist history is retained',async()=>{
 const f=fixture();try{
  f.db.exec("UPDATE tracks SET album='Kalmah aRchIvE_' WHERE id='TR1'");for(let d=1;d<=7;d++){f.play(`2025-01-0${d}`);f.play(`2025-01-0${d}`,'TR2');}
  const {collectionStreaks}=await load('src/collectionStreaks.ts');
  const albums=await collectionStreaks(f.env,'2026-12-19','albums');assert.deepEqual(albums.rows.map(r=>[r.album,r.rank]),[['Album 2',1]]);
  const artists=await collectionStreaks(f.env,'2026-12-19','artists');assert.equal(artists.rows.find(row=>row.artist==='A')?.streakDays,7);
 }finally{f.db.close();}
});
