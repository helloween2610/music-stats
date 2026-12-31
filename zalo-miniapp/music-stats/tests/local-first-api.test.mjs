import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/lib/api.ts'], bundle: true, write: false, format: 'esm', platform: 'browser',
  plugins: [{
    name: 'local-first-api',
    setup(builder) {
      builder.onLoad({filter:/src\/lib\/api\.ts$/},()=>({loader:'ts',contents:fs.readFileSync('src/lib/api.ts','utf8')+`\nexport function testScreenPaths(paths){currentRankingScreen='top100';SCREEN_READS.set({current:new Set(paths)},'top100');}` }));
      const fixtures = new Map([
        ['@/config', `export const API_BASE='https://example.invalid', API_TOKEN='test',
          CAN_WRITE=true, FETCH_TIMEOUT_MS=1000, DATA_SOURCE='Server', IOS_APP=false, MAC_APP=true, BROWSER_PREVIEW=true, MAC_NATIVE_BRIDGE=false, NATIVE_LOOPBACK_ORIGIN='http://localhost';`],
        ['./local-stats-read', `export function readLocalStatsPath(path) {
          return (path.startsWith('/charts/songs') || path.startsWith('/settings/song-ranking')) ? globalThis.localFirstTest.read(path) : null;
        }`],
        ['./presentation-preferences-sync', `export async function syncPresentationPreferences(force) { globalThis.localFirstTest.preferenceForces.push(force); }`],
        ['./alltime-ranking-preferences', `export async function syncAllTimeRankingFormula(force) { globalThis.localFirstTest.preferenceForces.push(force); }`],
        ['./local-stats-sync', `export function syncLocalStats(force) { return globalThis.localFirstTest.sync(force); }`],
      ]);
      builder.onResolve({ filter: /^(@\/config|\.\/local-stats-(read|sync)|\.\/presentation-preferences-sync|\.\/alltime-ranking-preferences)$/ }, ({ path }) => ({ path, namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: fixtures.get(path) }));
    },
  }],
});

let version = 0;
async function load({ read, sync = async () => ({ok:true}), online = true, fetchPage } = {}) {
  const values = new Map();
  globalThis.window = { dispatchEvent:()=>true, localStorage: {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)} };
  Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {onLine: online}});
  globalThis.localFirstTest = { read, sync, preferenceForces:[] };
  globalThis.fetch = fetchPage || (() => assert.fail('unexpected server request'));
  const content = Buffer.from(`${outputFiles[0].text}\n// Instance ${version++}`);
  return import(`data:text/javascript;base64,${content.toString('base64')}`);
}

const path = '/charts/songs?window=at';

test('API refresh reconciles a native response that settles before the effect subscribes',()=>{
  const source=fs.readFileSync('src/lib/api.ts','utf8');
  assert.match(source,/SUBS\.add\(sub\);\s*ACTIVE_READS\.add\(paths\);\s*\/\/ A native SQLite response[\s\S]*?\bsub\(\);/);
});
test('API refresh cannot miss redraw when navigation replaces a scrolling view',()=>{
  const source=fs.readFileSync('src/lib/api.ts','utf8');
  assert.match(source,/body\[data-app-scrolling="true"\][\s\S]*?native-player-scroll-idle/);
  assert.match(source,/now\s*-\s*scrollBlockedAt\s*<\s*1200/);
  assert.match(source,/raf\s*=\s*requestAnimationFrame\(redraw\)/);
  assert.match(source,/removeEventListener\('native-player-scroll-idle',\s*onPlayerScrollIdle\)/);
});
const flush = () => new Promise(resolve => setImmediate(resolve));
const rows = plays => ({rows: [{id: 'track', plays}]});

test('local reads share the same in-flight and warm entry', async () => {
  let calls = 0;
  const api = await load({read: async () => { calls++; return rows(1); }});
  const initial = api.fetchJson(path);
  for (let i = 0; i < 20; i++) assert.equal(api.fetchJson(path), initial);
  await flush();
  for (let i = 0; i < 20; i++) assert.equal(api.fetchJson(path), initial);
  assert.deepEqual(initial.data, rows(1));
  assert.equal(calls, 1);
});

test('explicit ranking invalidation keeps same-session SQLite data until refresh settles', async () => {
  let plays = 1;
  let resolveRead;
  let hold = false;
  const api = await load({read: async () => hold
    ? new Promise(resolve => { resolveRead = resolve; })
    : rows(plays)});
  assert.deepEqual(await api.getSavedData(path), rows(1));
  api.invalidate(() => true,true);
  hold = true;
  plays = 2;
  const pending = api.fetchJson(path);
  assert.equal(pending.st, 'loading');
  assert.equal(pending.local, true);
  assert.deepEqual(pending.data, rows(1));
  resolveRead(rows(plays));
  await flush();
  assert.equal(pending.st, 'ok');
  assert.deepEqual(pending.data, rows(2));
});

test('secondary Home sections may opt into the same-path saved value during SQLite refresh', async () => {
  let resolveRead;
  let hold = false;
  const api = await load({read: async () => hold
    ? new Promise(resolve => { resolveRead = resolve; })
    : rows(1)});
  assert.deepEqual(await api.getSavedData(path), rows(1));
  api.invalidate(() => true,true);
  hold = true;
  const pending = api.fetchJson(path, false, true);
  assert.equal(pending.st, 'loading');
  assert.deepEqual(pending.data, rows(1));
  resolveRead(rows(2));
  await flush();
  assert.deepEqual(pending.data, rows(2));
});

test('scheduled native invalidation never discards or blanks an in-flight SQLite read', async () => {
  let plays = 1;
  let resolveRead;
  let hold = true;
  let calls = 0;
  const api = await load({read: async () => {
    calls++;
    if (hold) return new Promise(resolve => { resolveRead = resolve; });
    return rows(plays);
  }});
  const first = api.fetchJson(path);
  assert.equal(first.st, 'loading');
  api.invalidateNativeStats(() => true,true);
  assert.equal(api.fetchJson(path), first, 'sync must not replace the active first read');
  hold = false;
  resolveRead(rows(1));
  await flush();
  assert.deepEqual(first.data, rows(1), 'the first usable Home payload remains visible');
  plays = 2;
  const refreshing = api.fetchJson(path);
  assert.equal(refreshing.st, 'loading');
  assert.deepEqual(refreshing.data, rows(1), 'background refresh retains the visible payload');
  await flush();
  assert.equal(refreshing.st, 'ok');
  assert.deepEqual(refreshing.data, rows(2));
  assert.equal(calls, 2);
});

test('failed warm local read keeps last saved data without falling back to D1 online or offline', async () => {
  let calls = 0;
  let failLocal = false;
  const api = await load({
    read: async () => { if (failLocal) throw Error('SQLite unavailable'); return rows(2); },
    fetchPage: async () => { calls++; return Response.json(rows(99)); },
  });
  assert.deepEqual(await api.getSavedData(path), rows(2));
  failLocal = true;
  await assert.rejects(api.getFresh(path), /SQLite unavailable/);
  assert.equal(calls, 0);
  api.invalidate(() => true, true);
  const entry = api.fetchJson(path);
  // A failed warm refresh keeps the last successful same-session payload without hitting D1.
  assert.deepEqual(entry.data, rows(2));
  await flush();
  assert.deepEqual(entry.data, rows(2));
  assert.equal(calls, 0);
  navigator.onLine = false;
  api.invalidate(() => true, true);
  const offlineEntry = api.fetchJson(path);
  await flush();
  assert.deepEqual(offlineEntry.data, rows(2));
  assert.equal(calls, 0);
});

test('native refresh waits for SQLite to catch up before invalidating display data', async () => {
  let plays = 1;
  let finish;
  const api = await load({
    read: async () => rows(plays),
    sync: force => {
      assert.equal(force, true);
      return new Promise(resolve => { finish = (ok) => { if (ok) plays = 2; resolve({ok}); }; });
    },
  });
  assert.deepEqual(await api.getSavedData(path), rows(1));
  api.testScreenPaths([path]);
  const refresh = api.refreshServerData();
  assert.equal(api.refreshServerData(), refresh);
  await flush();
  assert.deepEqual(api.fetchJson(path).data, rows(1));
  finish(true);
  await flush();
  api.fetchJson(path);
  assert.equal(await refresh, true);
  assert.deepEqual(api.fetchJson(path).data, rows(2));
  assert.deepEqual(globalThis.localFirstTest.preferenceForces, [true,true]);
  const failure = api.refreshServerData();
  await flush();
  finish(false);
  assert.equal(await failure, false);
  assert.deepEqual(api.fetchJson(path).data, rows(2));
});


test('reopening retains saved ranking without catching up a missed window', async () => {
  let resolveRead;
  const api = await load({read: () => new Promise(resolve => { resolveRead = resolve; })});
  api.lastGood.set(path, rows(99),Date.now()-86400000);
  const pending = api.fetchJson(path);
  assert.deepEqual(pending.data, rows(99));
  assert.equal(resolveRead,undefined);
});

test('explicit ranking refresh during an in-flight read queues one refresh without dropping the result', async () => {
  let resolveRead, calls=0;
  const api=await load({read:()=>{calls++;return new Promise(resolve=>{resolveRead=resolve;});}});
  const first=api.fetchJson(path);
  api.invalidate(()=>true,true);
  api.invalidate(()=>true,true);
  assert.equal(api.fetchJson(path),first);
  resolveRead(rows(7));
  await flush();
  const second=api.fetchJson(path);
  assert.deepEqual(second.data,rows(7));
  assert.equal(calls,2);
  resolveRead(rows(0));
  await flush();
  assert.deepEqual(second.data,rows(0),'real zero data must replace an older non-zero value');
});

const settingPath = '/settings/song-ranking?track_id=TR03243';
test('song setting reopen reads server acknowledgement instead of stale native mirror', async () => {
  let weight = 1;
  let syncs = 0;
  const api = await load({
    read: async () => ({setting:{track_id:'TR03243',weight:1}}),
    sync: async () => { syncs++; return {ok:true}; },
    fetchPage: async (_url, options) => {
      if (options?.method === 'POST') weight = JSON.parse(options.body).weight;
      return {ok:true,status:200,json:async () => ({setting:{track_id:'TR03243',weight}})};
    },
  });
  await api.postJson('/settings/song-ranking',{track_id:'TR03243',weight:.5});
  assert.equal((await api.getFresh(settingPath)).setting.weight,.5);
  await flush();
  assert.equal(syncs,1);
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:false}});
  assert.equal((await api.getFresh(settingPath)).setting.weight,.5);
});
test('failed setting write does not replace saved value, offline first read falls back to native', async () => {
  const api = await load({
    read: async () => ({setting:{track_id:'TR03243',weight:.75}}),
    fetchPage: async () => ({ok:false,status:500,json:async () => ({error:'failed'})}),
  });
  assert.equal((await api.postJson('/settings/song-ranking',{track_id:'TR03243',weight:.25})).status,500);
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:false}});
  assert.equal((await api.getFresh(settingPath)).setting.weight,.75);
});

test('local null or local error never falls back to Cloudflare D1 once SQLite mirror is ready', async () => {
  let serverCalls = 0;
  const api = await load({
    read: async () => null,
    fetchPage: async () => { serverCalls++; return {ok:true,status:200,json:async () => rows(1)}; },
  });
  const missing = api.fetchJson(path);
  await flush();
  assert.equal(serverCalls, 0);
  assert.equal(missing.st, 'err');
  assert.equal(missing.status, 404);
  assert.equal(missing.code, 'not_found');

  await assert.rejects(api.getFresh(path), /local_not_found/);
  assert.equal(serverCalls, 0);

  // Only fresh-install 'native mirror is not ready' may fall back to server.
  const booting = await load({
    read: async () => { throw new Error('native mirror is not ready'); },
    fetchPage: async () => { serverCalls++; return {ok:true,status:200,json:async () => rows(5), headers: new Headers()}; },
  });
  const booted = booting.fetchJson(path);
  await flush();
  await flush();
  assert.equal(serverCalls, 1);
  assert.deepEqual(booted.data, rows(5));
});
