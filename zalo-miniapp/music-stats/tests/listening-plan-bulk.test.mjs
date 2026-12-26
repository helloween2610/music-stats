import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({entryPoints:['src/lib/listening-plan.ts'],bundle:true,write:false,platform:'node',format:'esm'});
const storage=new Map();globalThis.localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};globalThis.window={dispatchEvent(){}};
const {addListeningPlanItems,listeningPlanSnapshot}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
test('bulk save adds new songs once and preserves existing selections and catalog identity',()=>{
 const first={kind:'song',title:'One',artist:'Artist',applePid:'AB'};
 const catalog={kind:'song',title:'Two',artist:'Artist',storeId:'123',catalogUrl:'https://music.apple.com/test'};
 assert.equal(addListeningPlanItems([first]),1);
 assert.equal(addListeningPlanItems([first,{...first,applePid:'ab'},catalog]),1);
 assert.equal(listeningPlanSnapshot().length,2);
 assert.equal(listeningPlanSnapshot()[0].storeId,'123');
 assert.equal(addListeningPlanItems([first,catalog]),0);
 assert.equal(listeningPlanSnapshot().length,2);
});
