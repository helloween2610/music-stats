// Native/offline acceptance against a private SQLite backup. Never opens the live DB writable.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const live=process.argv[2] || join(process.env.HOME,'Library/Application Support/Stats/cloud-plays-v1.sqlite3');
const dir=mkdtempSync(join(tmpdir(),'music-stats-native-acceptance-'));
const db=join(dir,'mirror.sqlite3');
execFileSync('sqlite3',[live,`.backup '${db.replaceAll("'","''")}'`]);
const original=readFileSync(join(root,'ios/App/App/CloudPlayStore.swift'),'utf8');
const overridden=original.replace(
  /private func databaseURL\(\) -> URL \{[\s\S]*?\n    \}/,
  `private func databaseURL() -> URL {
        URL(fileURLWithPath: ProcessInfo.processInfo.environment["MUSIC_STATS_ACCEPTANCE_DB"]!)
    }`,
);
if(overridden===original)throw Error('Could not isolate CloudPlayStore database path');
const store=join(dir,'CloudPlayStore.swift');
writeFileSync(store,overridden);
const rosterStore=join(root,'ios/App/App/PlaylistRosterStore.swift');
const harness=join(dir,'main.swift');
writeFileSync(harness,readFileSync(join(root,'scripts/native-offline-acceptance.swift'),'utf8'));
const binary=join(dir,'native-acceptance');
execFileSync('xcrun',['swiftc','-O','-framework','CloudKit','-lsqlite3',rosterStore,store,harness,'-o',binary],{stdio:'pipe'});

const asOf='2026-11-26',lastfmFrom='2024-12-02';
const run=(action,params={})=>JSON.parse(execFileSync(binary,[JSON.stringify({action,params:{asOf,lastfmFrom,...params}})],{
  encoding:'utf8',env:{...process.env,MUSIC_STATS_ACCEPTANCE_DB:db},maxBuffer:64*1024*1024,
}));
const cloneSync={enabled:process.env.MUSIC_STATS_ACCEPTANCE_SYNC==='1',requests:0,from:0,to:0,applied:0};
if(cloneSync.enabled){
  const envFile=readFileSync(join(root,'.env'),'utf8');
  const token=process.env.MUSIC_STATS_ACCEPTANCE_API_TOKEN
    || envFile.match(/^VITE_API_TOKEN=(.*)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g,'');
  const base=(process.env.MUSIC_STATS_ACCEPTANCE_API_BASE||'https://stats.helloween2610.workers.dev').replace(/\/$/,'');
  if(!token)throw Error('Private-clone sync requires MUSIC_STATS_ACCEPTANCE_API_TOKEN or .env VITE_API_TOKEN');
  const api=async path=>{
    cloneSync.requests++;
    const response=await fetch(base+path,{headers:{Authorization:`Bearer ${token}`}});
    const value=await response.json().catch(()=>null);
    if(!response.ok||!value)throw Error(`${path}: ${value?.error||`HTTP ${response.status}`}`);
    return value;
  };
  const before=run('status').value;
  const manifest=await api('/local-sync/manifest');
  let cursor=Number(before.syncCursor)||0;
  cloneSync.from=cursor;cloneSync.to=Number(manifest.cursor)||cursor;
  while(cursor<cloneSync.to){
    const page=await api(`/local-sync/delta?after=${cursor}&limit=200`);
    if(!Array.isArray(page.changes)||Number(page.after)!==cursor)throw Error('private clone delta mismatch');
    for(const change of page.changes){
      const next=Number(change.seq);
      const applied=run('delta',{schemaVersion:1,after:cursor,next,hasMore:true,changes:[change]}).value;
      if(applied?.ok!==true||Number(applied.cursor)<next)throw Error(`private clone apply failed: ${JSON.stringify(applied)}`);
      cursor=Number(applied.cursor);cloneSync.applied+=Number(applied.applied)||0;
    }
    if(!page.changes.length){
      if(Number(page.next)!==cursor)throw Error('empty private clone delta advanced cursor');
      break;
    }
  }
  if(cursor!==cloneSync.to)throw Error(`private clone cursor ${cursor} != ${cloneSync.to}`);
}
const count=value=>Array.isArray(value)?value.length:Array.isArray(value?.rows)?value.rows.length:
  Array.isArray(value?.periods)?value.periods.length:Object.keys(value||{}).length;
const report=[];
const probe=(screen,action,params={},required=true)=>{
  const result=run(action,params),value=result.value;
  const ok=value!=null && !value?.error;
  report.push({screen,action,required,ok,firstMs:+result.firstMs.toFixed(2),warmMs:+result.warmMs.toFixed(2),stable:result.stable,count:count(value)});
  return value;
};

const status=probe('mirror','status');
probe('Today','summary'); probe('Today','daily');
probe('Recent','recent',{limit:25}); probe('Reconciliation','reconciliation',{limit:100});
probe('Trend / Star Up','star-up-inputs'); probe('Trend / month','song-chart',{window:'1m',limit:100});
probe('Trend / year','song-chart',{window:'1y',limit:100});
probe('Month songs','period-history',{scope:'2026-11',kind:'monthSongs',sort:'hours',limit:5000});
probe('Year artists','period-history',{scope:'2026',kind:'artists',sort:'hours',limit:5000});
const songs=probe('All time songs','alltime',{limit:5000}).rows||[];
const artists=probe('All time artists','artist-alltime',{limit:5000}).rows||[];
const albums=probe('All time albums','album-alltime',{limit:5000}).rows||[];
probe('Song rank/history','song-history',{limit:100,months:36});
probe('Artist rank/history','artist-history',{limit:50,months:12});
probe('Album rank/history','album-history-summary',{limit:500});
const song=songs.find(row=>row.track_id),artist=artists.find(row=>row.artist),album=albums.find(row=>row.album&&(row.album_artist||row.artist));
if(song)probe('Song detail','song-detail',{id:song.track_id}); else report.push({screen:'Song detail',required:true,ok:false,gap:'no sample'});
if(artist)probe('Artist detail','artist-detail',{artist:artist.artist}); else report.push({screen:'Artist detail',required:true,ok:false,gap:'no sample'});
if(album)probe('Album detail/history','album-history',{artist:album.album_artist||album.artist,album:album.album,months:36}); else report.push({screen:'Album detail/history',required:true,ok:false,gap:'no sample'});
probe('Library','library-summary'); probe('Unmatched','unmatched',{limit:50,offset:0});
for(const key of ['presentation_preferences_v1','gesture_preferences_v1','playlist_ranking_settings','all_time_ranking_formula_v1'])
  probe(`Settings / ${key}`,'setting',{key});
probe('Board','board',{limit:20}); probe('Notifications','notifications',{limit:50});
const playlistProjection=probe('Playlist projection','playlist-projection-settings');
probe('Ratings','ratings'); probe('Release years','release-years'); probe('Title rules','title-rules');

const requiredFailures=report.filter(row=>row.required&&!row.ok);
const sorted=[...report].sort((a,b)=>(b.firstMs||0)-(a.firstMs||0));
const output={
  fixture:{temporary:true,path:dir,tracks:status.tracks,plays:status.plays,observations:status.observations,syncCursor:status.syncCursor},
  cloneSync,
  coverage:{passed:report.filter(row=>row.ok).length,total:report.length,requiredFailures:requiredFailures.map(row=>row.screen),
    playlistProjectionReady:Array.isArray(playlistProjection?.rows)&&playlistProjection.rows.length>1},
  timing:{slowestFirst:sorted.slice(0,8).map(({screen,firstMs,warmMs})=>({screen,firstMs,warmMs}))},
  report,
  limitations:[
    'Mac SQLite/native calculation verified; this does not claim iPhone runtime coverage.',
    'Artwork, Apple Music catalog, Last.fm live discovery and release lookup are external/optional and excluded.',
    'Frontend transport/navigation is covered separately; this harness does not seed HTTP LastGood.',
  ],
};
console.log(JSON.stringify(output,null,2));
if(requiredFailures.length)process.exitCode=1;
