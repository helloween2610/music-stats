import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const built = await build({
  stdin:{contents:`export {addAlbumGroup,deleteAlbumGroup,getAlbumGroupSettings,normalizeAlbumGroupSettings,effectiveAlbumGroups,canonicalAlbumFromGroups} from './src/albumGroups';`,resolveDir:process.cwd(),loader:'ts'},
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
  return {sqlite,env:{DB:db}};
}

test('album group mutation is atomic, reversible and leaves built-in groups available',async()=>{
  const {sqlite,env}=fixture();
  try {
    const input={artist:'Aephanemer',target:'Memento Mori',edition:'Memento Mori 2026 Remaster'};
    const added=await api.addAlbumGroup(env,input);
    assert.equal(added.changed,true);
    assert.equal(api.canonicalAlbumFromGroups(api.effectiveAlbumGroups(added.settings),'Aephanemer',input.edition),'Memento Mori');
    assert.equal(api.canonicalAlbumFromGroups(api.effectiveAlbumGroups(added.settings),'In Flames','The Jester Race (Black Ash-Inheritance Version)'),'The Jester Race');
    assert.equal((await api.addAlbumGroup(env,input)).changed,false);
    const removed=await api.deleteAlbumGroup(env,input.artist,input.edition);
    assert.equal(removed.changed,true);
    assert.deepEqual(await api.getAlbumGroupSettings(env.DB),{version:1,groups:[]});
  } finally { sqlite.close(); }
});

test('album group validation rejects self, cycles, duplicate sources and oversized documents',async()=>{
  const {sqlite,env}=fixture();
  try {
    assert.ok((await api.addAlbumGroup(env,{artist:'A',target:'Same',edition:'same'})).error);
    assert.equal((await api.addAlbumGroup(env,{artist:'A',target:'Target',edition:'Source'})).changed,true);
    assert.ok((await api.addAlbumGroup(env,{artist:'A',target:'Other',edition:'Source'})).error);
    assert.ok((await api.addAlbumGroup(env,{artist:'A',target:'Source',edition:'Target'})).error);
    assert.equal(api.normalizeAlbumGroupSettings({version:1,groups:[{artist:'A',target:'T',editions:Array.from({length:21},(_,i)=>'E'+i)}]}),null);
  } finally { sqlite.close(); }
});

test('worker exposes authenticated no-cache album group add/remove routes',async()=>{
  const source=await readFile('src/index.ts','utf8');
  assert.match(source,/USER_POSTS[^;]+settings\/album-groups/);
  assert.match(source,/USER_DELETES[^;]+settings\/album-groups/);
  assert.match(source,/USER_ONLY_GETS[^;]+settings\/album-groups/);
  assert.match(source,/NO_CACHE[^;]+settings\/album-groups/);
  assert.match(source,/url\.pathname === "\/settings\/album-groups"/);
});
