import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {build} from 'esbuild';

const source=readFileSync(new URL('../src/components/music-metadata.tsx',import.meta.url),'utf8');
const css=readFileSync(new URL('../src/css/app.scss',import.meta.url),'utf8');
const preview=readFileSync(new URL('../offline-download-preview.html',import.meta.url),'utf8');

test('download marker is offline-only, accessible and replaced visually by a row wash',()=>{
  assert.match(source,/isCloudItem!==true\|\|\(online\?\?sharedOnline\)/);
  assert.match(source,/aria-label="Chưa tải về thiết bị"/);
  assert.match(source,/>Chưa tải về thiết bị<\/span>/);
  assert.match(css,/\.song-download-availability \{[^}]*clip-path:inset\(50%\)/);
  assert.match(css,/\.song-row\.is-offline-unavailable:not\(\.is-current-native-song\):not\(\.is-bulk-selected\)/);
  assert.match(preview,/previewOffline=!previewOffline;applyPreviewMode\(\)/);
  assert.doesNotMatch(preview,/preview-removed|removed\.has|Không còn trong thư viện/);
});

test('network status uses one shared pair of browser listeners for every subscriber',async()=>{
  const callbacks=new Map();
  let onLine=true;
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{get onLine(){return onLine}}});
  globalThis.window={addEventListener:(name,callback)=>callbacks.set(name,callback)};
  const bundle=await build({stdin:{contents:"export {subscribeNetworkOnline,networkOnlineSnapshot} from './src/lib/network-status';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,platform:'browser',format:'esm',define:{'process.env.NODE_ENV':'"production"'}});
  const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
  let first=0,second=0;
  const offFirst=app.subscribeNetworkOnline(()=>first++);
  const offSecond=app.subscribeNetworkOnline(()=>second++);
  assert.deepEqual([...callbacks.keys()].sort(),['offline','online']);
  onLine=false; callbacks.get('offline')();
  assert.equal(app.networkOnlineSnapshot(),false);
  assert.deepEqual([first,second],[1,1]);
  offFirst(); offSecond();
});
