import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const compiled=await build({
  entryPoints:['src/lib/notifications.ts'],bundle:true,write:false,format:'esm',platform:'node',
  plugins:[{name:'notification-fixtures',setup(build){
    build.onResolve({filter:/^@\/config$/},()=>({path:'config',namespace:'config-fixture'}));
    build.onLoad({filter:/.*/,namespace:'config-fixture'},()=>({contents:'export const API_BASE="https://stats.test", API_TOKEN="test", IOS_APP=false;'}));
    build.onResolve({filter:/^\.\/api$/},()=>({path:'api',namespace:'api-fixture'}));
    build.onLoad({filter:/.*/,namespace:'api-fixture'},()=>({contents:`
      export const artworkStore={get:()=>undefined,set:()=>{}};
      export const getFresh=path=>globalThis.notificationFixture.getFresh(path);
      export const postJson=async()=>({status:200,data:{}});
    `}));
  }}],
});

let serial=0;
const memoryStorage=()=>{const values=new Map();return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};};
const load=async storage=>{
  globalThis.window={localStorage:storage};
  return import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text+`\n// ${serial++}`).toString('base64'));
};
const row={id:'n1',type:'song_rank',entity_kind:'song',entity_id:'TR1',title:'Saved notification',body:'Body',priority:'normal',route:'/song/TR1',payload:{},event_at:'2026-10-28T00:00:00Z',created_at:'2026-10-28T00:00:00Z',read_at:null};

test('notification feed renders from local storage before its one background refresh',async()=>{
  const storage=memoryStorage();const calls=[];
  globalThis.notificationFixture={getFresh:async path=>{calls.push(path);return path==='/artwork'?{artists:{},tracks:{},albums:{}}:{rows:[row],unread:1,next:null,settings:{dailyDigest:false}};}};
  let app=await load(storage);
  await app.loadNotifications();
  assert.equal(app.notificationSnapshot().rows[0].title,'Saved notification');
  app=await load(storage);
  let finish;
  globalThis.notificationFixture.getFresh=path=>{calls.push(path);return path==='/artwork'?Promise.resolve({artists:{},tracks:{},albums:{}}):new Promise(resolve=>{finish=resolve;});};
  assert.equal(app.notificationSnapshot().rows[0].title,'Saved notification');
  const refresh=app.loadNotifications();
  assert.equal(app.notificationSnapshot().busy,true);
  assert.equal(app.notificationSnapshot().rows[0].title,'Saved notification');
  assert.equal(app.loadNotifications(),refresh);
  assert.equal(calls.filter(path=>path.startsWith('/notifications')).length,2);
  finish({rows:[{...row,id:'n2',title:'Updated notification'}],unread:1,next:null,settings:{}});
  await refresh;
  assert.equal(app.notificationSnapshot().rows[0].title,'Updated notification');
});

test('failed refresh keeps the saved feed available',async()=>{
  const storage=memoryStorage();
  globalThis.notificationFixture={getFresh:async()=>({rows:[row],unread:1,next:null,settings:{}})};
  let app=await load(storage);await app.loadNotifications();
  globalThis.notificationFixture.getFresh=async()=>{throw Error('offline');};
  app=await load(storage);await app.loadNotifications();
  assert.equal(app.notificationSnapshot().rows[0].id,'n1');
  assert.equal(app.notificationSnapshot().busy,false);
  assert.match(app.notificationSnapshot().error,/Chưa tải/);
});
