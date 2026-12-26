import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {build} from 'esbuild';

const built=await build({
  stdin:{contents:`export {serverGet} from './src/vm'; export {BASE} from './src/state'; export {invalidate} from './src/lib/api';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',
  define:{'import.meta.env':'{"VITE_IOS_APP":"true"}','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'native-startup',setup(builder){
    builder.onLoad({filter:/\/src\/vm\.ts$/},args=>({contents:fs.readFileSync(args.path,'utf8')+'\nexport {serverGet};',loader:'ts'}));
    builder.onResolve({filter:/^\.\/local-stats-read$/},()=>({path:'read',namespace:'fixture'}));
    builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`export function readLocalStatsPath(path){return globalThis.startupRead(path);}`}));
  }}],
});
const summary=plays=>({asOf:'2026-12-02',week:{plays},month:{plays},year:{plays},total:{plays}});
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('Today requires a real aggregate despite bundled library; refresh never synthesizes zero',async()=>{
  const pending=new Map();
  globalThis.window={localStorage:{getItem:()=>null,setItem:()=>{}},location:{pathname:'/',search:''}};
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{onLine:false}});
  globalThis.startupRead=path=>new Promise(resolve=>pending.set(path,resolve));
  const app=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
  const context={p:{...app.BASE},screen:'today',id:null,set:()=>{}};
  let state=app.serverGet(context);
  assert.equal(state.st,'loading');
  assert.equal(state.D.sum,undefined,'bundled Apple library cannot invent a zero summary');
  assert.equal(pending.has('/charts/songs?window=at&limit=5000'),false,'full ranking waits for the primary summary');
  pending.get('/summary')(summary(7));
  pending.get('/daily')({days:[{date:'2026-12-02',plays:7}]});
  await flush();
  state=app.serverGet(context);
  assert.equal(state.st,'ok');
  assert.equal(state.D.sum.week.plays,7);
  const daily=state.D.daily;
  app.invalidate(()=>true);
  state=app.serverGet(context);
  assert.equal(state.st,'ok');
  assert.equal(state.D.sum.week.plays,7);
  assert.equal(state.D.daily,daily,'chart data remains visible throughout refresh');
  pending.get('/summary')(summary(0));
  await flush();
  state=app.serverGet(context);
  assert.equal(state.st,'ok');
  assert.equal(state.D.sum.week.plays,0,'a confirmed zero from SQLite is valid');
});

test('first paint precedes native verification and legacy restoration',()=>{
  const source=fs.readFileSync('src/app.ts','utf8');
  const mount=source.slice(source.indexOf('async function mount()'));
  const paint=mount.indexOf('flushSync(');
  assert.ok(paint>=0);
  assert.doesNotMatch(mount.slice(0,paint),/await (?:hasVerifiedLocalStatsMirror|restoreOfflineStores|disableLegacyOfflineSnapshot)/);
  assert.match(mount,/requestAnimationFrame\(\(\) => setTimeout\(resolve, 0\)\)/);
  const appDelegate=fs.readFileSync('ios/App/App/AppDelegate.swift','utf8');
  assert.doesNotMatch(appDelegate,/PebbleMusicBridge.shared.start\(\)/);
  const scene=fs.readFileSync('ios/App/App/SceneDelegate.swift','utf8');
  assert.ok(scene.indexOf('makeKeyAndVisible()')<scene.indexOf('PebbleMusicBridge.shared.start()'));
  assert.match(fs.readFileSync('index.html','utf8'),/role="status"/);
});
