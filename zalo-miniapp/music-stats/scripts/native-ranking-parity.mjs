// Compare the actual Mac SQLite mirror's canonical All-time values with the
// current Worker. This is an explicit acceptance read, not a page dependency.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const native=JSON.parse(execFileSync(process.execPath,[resolve(root,'scripts/native-offline-acceptance.mjs')],{
  cwd:root,encoding:'utf8',maxBuffer:64*1024*1024,
}));
const binary=resolve(native.fixture.path,'native-acceptance');
const database=resolve(native.fixture.path,'mirror.sqlite3');
const run=(action,params)=>JSON.parse(execFileSync(binary,[JSON.stringify({action,params,measureTwice:false})],{
  encoding:'utf8',env:{...process.env,MUSIC_STATS_ACCEPTANCE_DB:database},maxBuffer:64*1024*1024,
})).value;
const config=readFileSync(resolve(root,'src/config.ts'),'utf8');
const defaultBase=config.match(/env\.VITE_API_BASE \|\| "([^"]+)"/)?.[1];
const defaultToken=config.match(/env\.VITE_API_TOKEN \|\| "([^"]+)"/)?.[1];
const base=process.env.MUSIC_STATS_ACCEPTANCE_API_BASE||defaultBase;
const token=process.env.MUSIC_STATS_ACCEPTANCE_API_TOKEN||defaultToken;
if(!base||!token)throw Error('Acceptance API base/token unavailable');
const asOf=process.env.MUSIC_STATS_ACCEPTANCE_AS_OF||'2026-11-26';
const lastfmFrom='2024-12-02';
const api=async path=>{
  const response=await fetch(base+path,{headers:{Authorization:`Bearer ${token}`}});
  if(!response.ok)throw Error(`${path}: HTTP ${response.status}`);
  return response.json();
};
const canonical={
  songs:row=>({rank:Number(row?.rank)||0,track_id:String(row?.track_id||''),plays:Number(row?.plays)||0,
    minutes:Number(row?.minutes)||0,level:Number(row?.level)||0,rank_weight:Number(row?.rank_weight)||0}),
  artists:row=>({rank:Number(row?.rank)||0,artist:String(row?.artist||''),plays:Number(row?.plays)||0,
    hours:Number(row?.hours)||0,tracks:Number(row?.tracks)||0}),
  albums:row=>({rank:Number(row?.rank)||0,album_artist:String(row?.album_artist||''),album:String(row?.album||''),
    level:Number(row?.level)||0,hours:Number(row?.hours)||0,tracks:Number(row?.tracks)||0}),
};
const cases=[
  ['songs','alltime',{asOf,lastfmFrom,mode:'at',limit:5000},`/charts/songs?window=at&asOf=${asOf}&limit=5000`],
  ['artists','artist-alltime',{asOf,lastfmFrom,limit:5000},`/charts/artists?window=at&asOf=${asOf}&limit=5000`],
  ['albums','album-alltime',{asOf,lastfmFrom,limit:5000},`/charts/albums?asOf=${asOf}&limit=5000`],
];
const checks=[];
for(const [kind,action,params,path] of cases){
  const [local,server]=await Promise.all([Promise.resolve(run(action,params)),api(path)]);
  const localRows=(local.rows||[]).map(canonical[kind]);
  const serverRows=(server.rows||[]).map(canonical[kind]);
  let firstMismatch=null;
  for(let index=0;index<Math.max(localRows.length,serverRows.length);index++){
    if(JSON.stringify(localRows[index])!==JSON.stringify(serverRows[index])){firstMismatch=index;break;}
  }
  checks.push({kind,ok:firstMismatch==null,localRows:localRows.length,serverRows:serverRows.length,firstMismatch,
    ...(firstMismatch==null?{}:{local:localRows[firstMismatch],server:serverRows[firstMismatch]})});
}
const ok=checks.every(check=>check.ok);
console.log(JSON.stringify({ok,asOf,fixture:native.fixture,explicitServerReads:checks.length,checks},null,2));
if(!ok)process.exitCode=1;
