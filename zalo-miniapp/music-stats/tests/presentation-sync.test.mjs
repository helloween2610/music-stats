import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';

const compiled=await build({
  stdin:{contents:"export {normalizePresentationSettings} from './server/src/presentationSettings';",resolveDir:process.cwd()},
  bundle:true,write:false,format:'esm',platform:'node',
});
const {normalizePresentationSettings}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');

test('presentation sync accepts only a bounded pair of preference objects',()=>{
  assert.deepEqual(normalizePresentationSettings({interfacePreferences:{version:3},appearancePreferences:{colors:{gray:'#ccc'}}}),{
    interfacePreferences:{version:3},appearancePreferences:{colors:{gray:'#ccc'}},updatedAt:undefined,
  });
  assert.equal(normalizePresentationSettings({interfacePreferences:[],appearancePreferences:{}}),null);
  assert.equal(normalizePresentationSettings({interfacePreferences:{},appearancePreferences:{text:'x'.repeat(260_000)}}),null);
});

test('Mac and iPhone presentation preferences share one immediate sync route',()=>{
  const client=read('../src/lib/presentation-preferences-sync.ts');
  const app=read('../src/app.ts');
  const server=read('../server/src/index.ts');
  assert.match(client,/const SYNC_PATH = '\/settings\/presentation'/);
  assert.match(client,/interface-preferences-changed/);
  assert.match(client,/appearance-preferences-changed/);
  assert.match(client,/POLL_MS = 10_000/);
  assert.match(client,/subscribeAppForeground\(\(\) => \{ void syncPresentationPreferences\(\); \}\)/);
  assert.match(app,/presentation-preferences-sync/);
  assert.match(server,/USER_POSTS[\s\S]*?"\/settings\/presentation"/);
  assert.match(server,/url\.pathname === "\/settings\/presentation"/);
  assert.match(server,/USER_ONLY_GETS[\s\S]*?"\/settings\/presentation"/);
});
