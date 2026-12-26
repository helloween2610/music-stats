import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const data=new Map();
globalThis.sessionStorage={getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
const built=await build({entryPoints:['src/lib/player-diagnostics.ts'],bundle:true,write:false,format:'esm',plugins:[{name:'native-stubs',setup(b){b.onResolve({filter:/^(@capacitor\/core|@\/config)$/},args=>({path:args.path,namespace:'stub'}));b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:args.path==='@/config'?'export const IOS_APP=true':'export const registerPlugin=()=>({recordPlayerDiagnostic:async()=>{}})',loader:'js'}));}}]});
const m=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('active meter survives module reads but explicit close clears it; expired/corrupt records cannot restore',()=>{
 m.saveActiveMeterSession({pid:'P',title:'Song',key:'K'});
 assert.equal(m.readActiveMeterSession().pid,'P');
 m.clearActiveMeterSession();assert.equal(m.readActiveMeterSession(),null);
 data.set('stats:active-meter-session-v1',JSON.stringify({pid:'P',title:'Song',key:'K',at:Date.now()-13*3600000}));assert.equal(m.readActiveMeterSession(),null);
 data.set('stats:active-meter-session-v1','{bad');assert.equal(m.readActiveMeterSession(),null);
});
