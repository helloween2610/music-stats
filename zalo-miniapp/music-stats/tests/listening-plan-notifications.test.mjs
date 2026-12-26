import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const storage=new Map();globalThis.window={localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)}};
globalThis.remote={rows:[{id:'remote',type:'song_up',title:'Remote',created_at:'2026-12-09T00:00:00Z',read_at:null}],unread:1,next:'older',settings:{dailyDigest:true}};
globalThis.posts=[];
const mocks={
 './offline-snapshot':'export const registerOfflineStore=()=>{};',
 './api':`export const artworkStore={get:()=>null,set:()=>{}};export const getFresh=async path=>path.startsWith('/notifications')?globalThis.remote:{};export const postJson=async (...args)=>{globalThis.posts.push(args);return {status:200}};`,
 '@/config':`export const API_BASE='test',API_TOKEN='test';`,
 './last-good':`export class LastGoodStore{get(){return null}set(){}}export const cacheScope=()=> 'test';export const validResponse=()=>true;`
};
const built=await build({entryPoints:['src/lib/notifications.ts'],bundle:true,write:false,format:'esm',platform:'node',plugins:[{name:'mock',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:null);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'js'}));}}]});
const n=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('plan digest survives refresh and pagination, deduplicates days, and reads locally',async()=>{
 await n.loadNotifications(true);
 const digest={day:'2026-12-09',total:1,body:'Song',counts:{songs:1},items:[]};
 n.publishListeningPlanDigest(digest);n.publishListeningPlanDigest(digest);
 assert.equal(n.notificationSnapshot().rows.length,2);assert.equal(n.notificationSnapshot().unread,2);
 await n.loadNotifications(true);assert.equal(n.notificationSnapshot().unread,2);
 await n.loadMoreNotifications();assert.equal(n.notificationSnapshot().unread,2);
 assert.equal(await n.markNotificationsRead(['local-listening-plan:2026-12-09']),true);
 assert.equal(globalThis.posts.length,0);assert.equal(n.notificationSnapshot().unread,1);
 await n.loadNotifications(true);assert.equal(n.notificationSnapshot().unread,1);
 n.publishListeningPlanDigest(digest);assert.equal(n.notificationSnapshot().unread,1);
});
