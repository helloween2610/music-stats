import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const built = await build({
  stdin:{contents:`export {DEFAULT_ALL_TIME_RANKING_FORMULA,getAllTimeRankingSettings,normalizeAllTimeRankingFormula,saveAllTimeRankingSettings} from './src/alltimeRankingSettings';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,platform:'node',format:'esm',
});
const api = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));

function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const db = {prepare:(sql)=>({bind:(...values)=>{
    const args=[];
    const query=sql.replace(/\?(\d+)/g,(_,index)=>{args.push(values[Number(index)-1]);return '?';});
    return {
      async first(){return sqlite.prepare(query).get(...args) ?? null;},
      async run(){sqlite.prepare(query).run(...args);return {success:true};},
    };
  }})};
  return {sqlite,db};
}

test('all-time formula defaults and clamps ordered thresholds', async () => {
  const {sqlite,db}=fixture();
  try {
    assert.deepEqual(await api.getAllTimeRankingSettings(db),api.DEFAULT_ALL_TIME_RANKING_FORMULA);
    const value=api.normalizeAllTimeRankingFormula({shortMinutes:0,shortLevel12:150,shortLevel15:100,shortLevel20:90,longLevel12Minutes:800,longLevel15Minutes:100,longLevel20Minutes:50});
    assert.equal(value.shortMinutes,1);
    assert.deepEqual([value.shortLevel12,value.shortLevel15,value.shortLevel20],[150,151,152]);
    assert.deepEqual([value.longLevel12Minutes,value.longLevel15Minutes,value.longLevel20Minutes],[800,801,802]);
  } finally {sqlite.close();}
});

test('identical all-time formula saves do not rewrite settings', async () => {
  const {sqlite,db}=fixture();
  try {
    const input={...api.DEFAULT_ALL_TIME_RANKING_FORMULA,eligibilityPlays:4};
    const first=await api.saveAllTimeRankingSettings(db,input);
    assert.equal(first.changed,true);
    const before=sqlite.prepare('SELECT total_changes() AS n').get().n;
    const second=await api.saveAllTimeRankingSettings(db,input);
    assert.equal(second.changed,false);
    assert.equal(second.settings.updatedAt,first.settings.updatedAt);
    assert.equal(sqlite.prepare('SELECT total_changes() AS n').get().n,before);
  } finally {sqlite.close();}
});

test('worker exposes all-time ranking settings route with write authorization and no cache', async () => {
  const {readFile}=await import('node:fs/promises');
  const source=await readFile('src/index.ts','utf8');
  assert.match(source,/USER_POSTS[^;]+settings\/alltime-ranking/);
  assert.match(source,/NO_CACHE[^;]+settings\/alltime-ranking/);
  assert.match(source,/url\.pathname === "\/settings\/alltime-ranking"/);
});
