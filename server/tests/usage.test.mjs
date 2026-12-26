import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';

const compiled=await build({entryPoints:['src/usage.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const mod=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

function database(){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync('migrations/0008_usage.sql','utf8'));
  sqlite.exec(fs.readFileSync('migrations/0014_usage_routes.sql','utf8'));
  const telemetry=fs.readFileSync('migrations/0021_library_dependency_domains_and_error_telemetry.sql','utf8');
  for(const match of telemetry.matchAll(/ALTER TABLE usage_route_daily ADD COLUMN [^;]+;/g)) sqlite.exec(match[0]);
  const wrap=(sql,args=[])=>({
    bind(...values){return wrap(sql,values);},
    async run(){sqlite.prepare(sql).run(...args);return {meta:{}};},
    async all(){return {results:sqlite.prepare(sql).all(...args),meta:{}};},
    async first(){return sqlite.prepare(sql).get(...args)??null;},
  });
  return {sqlite,DB:{prepare(sql){return wrap(sql);},async batch(items){for(const item of items)await item.run();return items.map(()=>({meta:{}}));}}};
}

test('route usage key groups expensive dimensions without retaining private query text',()=>{
  const url=new URL('https://example.test/overview?scope=2026-10&asOf=2025-01-02&limit=5000&q=Secret%20Song&artist=Private');
  const key=mod.routeUsageKey(url,'GET');
  assert.match(key,/^GET \/overview /);
  assert.match(key,/scope=month/);
  assert.match(key,/asOf=past/);
  assert.match(key,/limit=<=5000/);
  assert.doesNotMatch(key,/Secret|Private|2025-01-02/);
});

test('sync route keys distinguish deliberate, legacy and native delta callers',()=>{
  assert.equal(mod.routeUsageKey(new URL('https://example.test/sync?manual=1'),'POST'),'POST /sync caller=manual');
  assert.equal(mod.routeUsageKey(new URL('https://example.test/sync'),'POST'),'POST /sync caller=legacy');
  assert.equal(mod.routeUsageKey(new URL('https://example.test/library/native-sync'),'POST','delta'),'POST /library/native-sync sync=delta');
});

test('request telemetry aggregates cache hits and misses by normalized route',async()=>{
  const {sqlite,DB}=database();
  const routeKey=mod.routeUsageKey(new URL('https://example.test/new-additions?scope=2026-10&asOf=2026-10-07&limit=5000'),'GET');
  await mod.recordUsage(DB,32369,0,'request',{routeKey,cacheState:'miss',status:200});
  await mod.recordUsage(DB,2,0,'request',{routeKey,cacheState:'hit',status:200});
  await mod.recordUsage(DB,7,0,'request',{routeKey,cacheState:'error',status:503,errorCode:'server_error'});
  const daily=sqlite.prepare('SELECT rows_read,requests FROM usage_daily').get();
  assert.deepEqual({...daily},{rows_read:32378,requests:3});
  const rows=sqlite.prepare('SELECT cache_state,requests,rows_read,max_rows_read,errors FROM usage_route_daily ORDER BY cache_state').all().map(row=>({...row}));
  assert.deepEqual(rows,[
    {cache_state:'error',requests:1,rows_read:7,max_rows_read:7,errors:1},
    {cache_state:'hit',requests:1,rows_read:2,max_rows_read:2,errors:0},
    {cache_state:'miss',requests:1,rows_read:32369,max_rows_read:32369,errors:0},
  ]);
  sqlite.close();
});

test('error telemetry separates metadata conflicts, full-sync fallbacks and server failures',async()=>{
  const {sqlite,DB}=database();
  const metadata='GET /library/metadata offset=first';
  const native='POST /library/native-sync sync=delta';
  await mod.recordUsage(DB,10,0,'request',{routeKey:metadata,cacheState:'error',status:409,errorCode:'library_changed'});
  await mod.recordUsage(DB,11,0,'request',{routeKey:native,cacheState:'error',status:409,errorCode:'full_sync_required'});
  await mod.recordUsage(DB,12,0,'request',{routeKey:metadata,cacheState:'error',status:500,errorCode:'server_error'});
  const total=sqlite.prepare(`SELECT SUM(status_409) AS c409,SUM(errors_4xx) AS c4,SUM(errors_5xx) AS c5,
    SUM(library_changed_errors) AS changed,SUM(full_sync_required_errors) AS full FROM usage_route_daily`).get();
  assert.deepEqual({...total},{c409:2,c4:2,c5:1,changed:1,full:1});
  sqlite.close();
});

test('background attribution reconciles daily reads without inflating HTTP request counts',async()=>{
 const {sqlite,DB}=database();
 await mod.recordUsage(DB,100,0,'cron');await mod.recordUsage(DB,200,0,'library');
 const total=sqlite.prepare('SELECT rows_read,requests,cron_runs FROM usage_daily').get();
 assert.equal(total.rows_read,300);assert.equal(total.requests,0);assert.equal(total.cron_runs,1);
 assert.equal(sqlite.prepare('SELECT SUM(rows_read) AS n FROM usage_route_daily').get().n,300);
 sqlite.close();
});
