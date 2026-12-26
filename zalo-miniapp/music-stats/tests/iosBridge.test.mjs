import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createHash} from 'node:crypto';

const calls=[];
const nativeCalls=[];
let nativeFailure=null;
let nativeStatus=200;
let failNextPath='';
let failTitle='';
let nativeRosterText='';
let nativeRosterUpload=null;
let nativeRosterChecksumOverride='';
let mutateRosterAfterFirstChunk=false;
globalThis.statsMusicRequest=async options=>{
  nativeCalls.push(options);
  calls.push('http://native-test'+options.path+'?'+new URLSearchParams(options.params));
  if(nativeFailure)throw nativeFailure;
  if(options.path===failNextPath){failNextPath='';return {status:400,body:JSON.stringify({error:'Không tìm thấy bài này trong thư viện Apple Music.'})};}
  if(options.path==='/track-action'&&options.params.title===failTitle){failTitle='';return {status:400,body:JSON.stringify({error:'Không tìm thấy bài này trong thư viện Apple Music.'})};}
  if(options.path==='/artwork')return {status:200,bodyBase64:'aGVsbG8=',contentType:'image/jpeg'};
  if(options.path==='/local-stats'){
    const action=options.params.action;
    if(action==='playlist-roster-write-begin'){
      nativeRosterUpload={id:'upload-1',expected:Number(options.params.bytes),chunks:[],next:0};
      return {status:200,body:JSON.stringify({uploadId:'upload-1',maximumChunkBytes:36*1024})};
    }
    if(action==='playlist-roster-write-chunk'){
      assert.equal(options.params.uploadId,nativeRosterUpload.id);
      assert.equal(Number(options.params.index),nativeRosterUpload.next++);
      nativeRosterUpload.chunks.push(Buffer.from(options.params.dataBase64,'base64'));
      return {status:200,body:JSON.stringify({nextIndex:nativeRosterUpload.next})};
    }
    if(action==='playlist-roster-write-commit'){
      const joined=Buffer.concat(nativeRosterUpload.chunks);
      assert.equal(joined.length,nativeRosterUpload.expected);
      nativeRosterText=joined.toString('utf8');
      return {status:200,body:JSON.stringify({ok:true,bytes:joined.length,generation:'same-device-complete-v1'})};
    }
    if(action==='playlist-roster-write-abort')return {status:200,body:'{"ok":true}'};
    if(action==='playlist-roster-read'){
      if(!nativeRosterText)return {status:200,body:'{"found":false}'};
      const data=Buffer.from(nativeRosterText,'utf8');
      const offset=Number(options.params.offset||0),end=Math.min(data.length,offset+36*1024);
      const checksum=nativeRosterChecksumOverride||createHash('sha256').update(data).digest('hex');
      const response={found:true,offset,totalBytes:data.length,nextOffset:end,done:end===data.length,
        dataBase64:data.subarray(offset,end).toString('base64'),checksum,generation:'same-device-complete-v1',
        playlistCount:0,itemCount:0,savedAt:1_764_000_000_000};
      if(offset===0&&mutateRosterAfterFirstChunk){
        nativeRosterText=nativeRosterText.replace('Nhạc','Khác');
        mutateRosterAfterFirstChunk=false;
      }
      return {status:200,body:JSON.stringify(response)};
    }
    if(action==='playlist-roster-diagnostic-read')return {status:200,body:'{"found":false}'};
    if(action==='playlist-roster-diagnostic-write')return {status:200,body:'{"ok":true}'};
  }
  const data=options.path==='/tracks'?[
    {id:'1',persistentID:'00000000000000AA',title:'Stand Ablaze',subtitle:'In Flames',year:'1994',lastPlayed:'2026-10-22T04:10',inLibrary:false,auditionState:'skipped'},
    {id:'2',persistentID:'00000000000000BB',title:'Never Played',subtitle:'In Flames',year:'1994'},
  ]:nativeStatus===200?{ok:true}:{error:'Không đổi được thứ tự hàng chờ.'};
  return {status:nativeStatus,body:JSON.stringify(data)};
};
let failures=0;
globalThis.fetch=async url=>{
  calls.push(String(url));
  if(failures>0){failures-=1;throw new Error('bridge starting');}
  if(String(url).includes('/tracks?'))return {ok:true,json:async()=>[
    {id:'1',persistentID:'00000000000000AA',title:'Stand Ablaze',subtitle:'In Flames',year:'1994',lastPlayed:'2026-10-22T04:10'},
    {id:'2',persistentID:'00000000000000BB',title:'Never Played',subtitle:'In Flames',year:'1994'},
  ]};
  return {ok:true,json:async()=>({ok:true})};
};
const compiled=await build({
  entryPoints:['src/lib/ios-bridge.ts'],
  bundle:true,
  write:false,
  format:'esm',
  platform:'node',
  alias:{'@':'./src'},
  plugins:[{name:'native-music-fixture',setup(build){
    build.onResolve({filter:/^@capacitor\/core$/},()=>({path:'core',namespace:'native-fixture'}));
    build.onLoad({filter:/.*/,namespace:'native-fixture'},()=>({contents:`
      export const registerPlugin=name=>name==='StatsMusic'?{request:options=>globalThis.statsMusicRequest(options)}:{};
    `}));
  }}],
  define:{
    'import.meta.env':'{}',
    'import.meta.env.VITE_IOS_APP':'"true"',
    'import.meta.env.VITE_BROWSER_PREVIEW':'"false"',
  },
});
const app=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('explicit playback embeds the transactional bonus intent in the native request',async()=>{
  nativeCalls.length=0;
  const intent={intentId:'bonus-intent:test',createdAt:1_795_840_000,action:'play',trackId:'TR1',persistentId:'AA',source:{kind:'song',id:'TR1',sourceIndex:0,occurrenceKey:'song:TR1'}};
  assert.equal(await app.playTrackInNativeApp('AA','play',{title:'Track',artist:'Artist'},intent),true);
  const call=nativeCalls.find(entry=>entry.path==='/track-action');
  assert.deepEqual(JSON.parse(call.params.bonusIntent),intent);
});

test('explicit song Play forwards its playlist origin for native Usage attribution',async()=>{
  nativeCalls.length=0;
  assert.equal(await app.playTrackInNativeApp('AA','play',{title:'Track',artist:'Artist',sourcePlaylistId:'PL-04'}),true);
  const call=nativeCalls.find(entry=>entry.path==='/track-action');
  assert.equal(call.params.sourcePlaylist,'PL-04');
});

test('play-from-here embeds the original selected occurrence before slicing its queue tail',async()=>{
  nativeCalls.length=0;
  const intent={intentId:'bonus-intent:here',createdAt:1_795_840_001,action:'play-from-here',trackId:'TR2',persistentId:'BB',source:{kind:'playlist',id:'P1',generation:'g1',sourceIndex:3,occurrenceKey:'playlist:P1:3'}};
  assert.equal(await app.playSectionFromHereInNativeApp([{persistentId:'AA',title:'Earlier'},{persistentId:'BB',title:'Selected'},{persistentId:'CC',title:'Later'}],1,'play',intent),true);
  const call=nativeCalls.find(entry=>entry.path==='/queue-action');
  assert.equal(call.params.ids,'BB,CC');
  assert.deepEqual(JSON.parse(call.params.bonusIntent).source,intent.source);
});

test('play-from-here retry rotates only intentId and preserves the original epoch-second timestamp',async()=>{
  nativeCalls.length=0;
  failTitle='Selected';
  const intent={intentId:'bonus-intent:retry',createdAt:1_795_840_002,action:'play-from-here',trackId:'TR2',persistentId:'BB',source:{kind:'playlist',id:'P1',generation:'g1',sourceIndex:3,occurrenceKey:'playlist:P1:3'}};
  assert.equal(await app.playSectionFromHereInNativeApp([
    {persistentId:'BB',storeId:'123456789',artist:'Artist',title:'Selected',album:'Album'},
    {persistentId:'CC',title:'Later'},
  ],0,'play',intent),true);
  const attempts=nativeCalls.filter(entry=>(entry.path==='/track-action'||entry.path==='/album-action')&&entry.params.bonusIntent);
  assert.equal(attempts.length,2);
  const first=JSON.parse(attempts[0].params.bonusIntent),retry=JSON.parse(attempts[1].params.bonusIntent);
  assert.notEqual(retry.intentId,first.intentId);
  assert.equal(retry.createdAt,first.createdAt);
  assert.deepEqual(retry.source,first.source);
});

test('explicit Play fallback preserves the intent timestamp while rotating its id',()=>{
  const intent={intentId:'bonus-intent:direct',createdAt:1_795_840_003,action:'play',trackId:'TR1',persistentId:'AA',source:{kind:'song',id:'TR1',sourceIndex:0,occurrenceKey:'song:TR1'}};
  const retry=app.retryBonusIntent(intent);
  assert.notEqual(retry.intentId,intent.intentId);
  assert.equal(retry.createdAt,intent.createdAt);
  assert.deepEqual(retry.source,intent.source);
});

test('native play acknowledgement keeps event IDs and accepted start-intent IDs distinct',async()=>{
  nativeCalls.length=0;
  await app.acknowledgeNativeCompletedPlayOutbox(['event-1'],['intent-1']);
  const call=nativeCalls.find(entry=>entry.path==='/native-play-outbox');
  assert.equal(call.params.action,'ack');
  assert.equal(call.params.ids,'event-1');
  assert.equal(call.params.intentIds,'intent-1');
});

test('bonus command sync stays inside the native durable outbox transport',async()=>{
  nativeCalls.length=0;
  await app.syncBonusCommandsInNativeApp('https://stats.example','user-token');
  const call=nativeCalls.find(entry=>entry.path==='/local-stats'&&entry.params.action==='bonus-command-sync');
  assert.equal(call.params.api,'https://stats.example');
  assert.equal(call.params.token,'user-token');
});

test('manual Apple Music library sync uses the process-owned Capacitor bridge',async()=>{
  nativeCalls.length=0;calls.length=0;
  const result=await app.syncLibraryInNativeApp('https://stats.example','user-token');
  assert.equal(result.ok,true);
  const call=nativeCalls.find(entry=>entry.path==='/library-sync');
  assert.equal(call.params.api,'https://stats.example');
  assert.equal(call.params.token,'user-token');
  assert.equal(calls.some(value=>String(value).includes('127.0.0.1')&&String(value).includes('/library-sync')),false);
});

test('bonus period dates cross the native bridge as inclusive Vietnam epoch boundaries',async()=>{
  nativeCalls.length=0;
  await app.loadLocalBonusEventsInNativeApp({from:'2026-11-01',to:'2026-11-28',limit:500});
  const call=nativeCalls.find(entry=>entry.path==='/local-stats'&&entry.params.action==='bonus-list');
  assert.equal(call.params.from,String(Date.parse('2026-11-01T00:00:00+07:00')/1000));
  assert.equal(call.params.to,String(Math.floor(Date.parse('2026-11-28T23:59:59+07:00')/1000)));
  assert.equal(call.params.limit,'500');
});

test('playlist roster bridge writes and reads a chunked 2.6 MB UTF-8 payload',async()=>{
  nativeCalls.length=0;calls.length=0;nativeRosterText='';nativeRosterUpload=null;nativeRosterChecksumOverride='';mutateRosterAfterFirstChunk=false;
  const value={version:2,savedAt:Date.now(),generation:'same-device-complete-v1',snapshot:{source:'iOS Music Library',playlists:[],tracks:{},padding:'Nhạc '.repeat(520000)}};
  const text=JSON.stringify(value);
  assert.ok(Buffer.byteLength(text)>2_600_000);
  assert.equal(await app.writePlaylistRosterFileInNativeApp(text),true);
  assert.equal(await app.readPlaylistRosterFileInNativeApp(),text);
  const chunks=nativeCalls.filter(call=>call.params.action==='playlist-roster-write-chunk');
  assert.ok(chunks.length>70);
  assert.ok(chunks.every(call=>Buffer.from(call.params.dataBase64,'base64').length<=36*1024));
});

test('playlist roster reader rejects corruption and a row replacement between chunks',async()=>{
  nativeRosterText=JSON.stringify({version:2,savedAt:1_764_000_000_000,generation:'same-device-complete-v1',
    snapshot:{source:'iOS Music Library',playlists:[],tracks:{},padding:'Nhạc '.repeat(20_000)}});
  nativeRosterChecksumOverride='0'.repeat(64);
  await assert.rejects(app.readPlaylistRosterFileInNativeApp(),/Checksum/);
  nativeRosterChecksumOverride='';
  mutateRosterAfterFirstChunk=true;
  await assert.rejects(app.readPlaylistRosterFileInNativeApp(),/thay đổi/);
});

test('Loved defaults publish at most six playlists through the native bridge without Apple Music mutation',async()=>{
  calls.length=0;nativeCalls.length=0;
  const rows=Array.from({length:10},(_,i)=>({id:String(i+1),name:'Loved '+i}));
  assert.equal(await app.publishLovedPlaylistsToPebble(rows),true);
  assert.equal(nativeCalls.length,1);
  assert.equal(nativeCalls[0].path,'/pebble-default-playlists');
  assert.deepEqual(JSON.parse(nativeCalls[0].params.payload),rows.slice(0,6));
  assert.equal(await app.publishLovedPlaylistsToPebble(rows),true);
  assert.equal(nativeCalls.length,1,'an unchanged Loved payload is not written or announced twice');
  calls.length=0;nativeCalls.length=0;
});

test('playlist audition reads preserve native membership and skip status',async()=>{
  const rows=await app.loadNativePlaylistTracksInNativeApp('ABC');
  assert.equal(rows[0].inLibrary,false);
  assert.equal(rows[0].auditionState,'skipped');
  calls.length=0;
  nativeCalls.length=0;
});

test('add-song picker sends the exact persistent track ID through the native route',async()=>{
  nativeCalls.length=0;calls.length=0;
  await app.addTrackToPlaylistInNativeApp('9458498920386595341',{persistentId:'00000000000000AA',artist:'Artist',title:'Song',album:'Album'});
  assert.equal(nativeCalls.length,1);
  assert.equal(nativeCalls[0].path,'/playlist-add-track');
  assert.equal(nativeCalls[0].params.pid,'00000000000000AA');
  assert.equal(nativeCalls[0].params.playlist,'9458498920386595341');
  nativeCalls.length=0;calls.length=0;
});

test('whole-playlist actions use the native queue route',async()=>{
  assert.equal(await app.playPlaylistInNativeApp('799E5845AB5F2C63','play'),true);
  assert.equal(await app.playPlaylistInNativeApp('799E5845AB5F2C63','next'),true);
  assert.equal(await app.playPlaylistInNativeApp('799E5845AB5F2C63','after'),true);
  assert.deepEqual(calls.map(value=>{
    const url=new URL(value);
    return [url.pathname,url.searchParams.get('playlist'),url.searchParams.get('action')];
  }),[
    ['/play','799E5845AB5F2C63','play'],
    ['/play','799E5845AB5F2C63','next'],
    ['/play','799E5845AB5F2C63','after'],
  ]);
});

test('whole-album actions use the native queue route',async()=>{
  calls.length=0;
  assert.equal(await app.playAlbumInNativeApp('In Flames','Whoracle','play'),true);
  assert.equal(await app.playAlbumInNativeApp('In Flames','Whoracle','next'),true);
  assert.equal(await app.playAlbumInNativeApp('In Flames','Whoracle','after'),true);
  assert.deepEqual(calls.map(value=>{
    const url=new URL(value);
    return [url.pathname,url.searchParams.get('artist'),url.searchParams.get('album'),url.searchParams.get('action')];
  }),[
    ['/album-action','In Flames','Whoracle','play'],
    ['/album-action','In Flames','Whoracle','next'],
    ['/album-action','In Flames','Whoracle','after'],
  ]);
});

test('Phát sau track action is forwarded to the native bridge',async()=>{
  calls.length=0;
  assert.equal(await app.playTrackInNativeApp('00000000000000AA','after',{artist:'In Flames',title:'Moonshield'}),true);
  const url=new URL(calls[0]);
  assert.equal(url.pathname,'/track-action');
  assert.equal(url.searchParams.get('action'),'after');
});

test('queue-from-here actions include the selected track',async()=>{
  calls.length=0;
  const start={persistentId:'5D66052979B6450A',artist:'Aephanemer',title:"Sisyphus' Bliss"};
  assert.equal(await app.playPlaylistInNativeApp('799E5845AB5F2C63','play',start),true);
  assert.equal(await app.playAlbumInNativeApp('Aephanemer','Memento Mori','play',start),true);
  assert.deepEqual(calls.map(value=>{
    const url=new URL(value);
    return [url.pathname,url.searchParams.get('track'),url.searchParams.get('title'),url.searchParams.get('action')];
  }),[
    ['/play','5D66052979B6450A',"Sisyphus' Bliss",'play'],
    ['/album-action','5D66052979B6450A',"Sisyphus' Bliss",'play'],
  ]);
});

test('section queue keeps the selected row and the rows below it',async()=>{
  calls.length=0;
  assert.equal(await app.playSectionFromHereInNativeApp([
    {persistentId:'AA',title:'Before'},
    {persistentId:'BB',title:'Selected'},
    {persistentId:'',title:'Unavailable'},
    {persistentId:'CC',title:'After'},
  ],1),true);
  const url=new URL(calls[0]);
  assert.equal(url.pathname,'/queue-action');
  assert.equal(url.searchParams.get('ids'),'BB,CC');
  assert.equal(url.searchParams.get('action'),'play');
});

test('a missing album selection never starts the next playable track',async()=>{
  calls.length=0;
  const rows=[{}, {persistentId:'NEXT',title:'Góp Lá Cho Mùa Xuân'}];
  for(const index of [-1,0,2])assert.equal(await app.playSectionFromHereInNativeApp(rows,index),false);
  assert.equal(calls.length,0);
});

test('section queue sends Apple Music catalog IDs for songs outside the library',async()=>{
  calls.length=0;
  assert.equal(await app.playSectionFromHereInNativeApp([
    {persistentId:'AA',title:'Library song'},
    {storeId:'123456789',artist:'Band',title:'Catalog song',album:'Album'},
  ],1),true);
  const url=new URL(calls[0]);
  assert.equal(url.pathname,'/track-action');
  assert.equal(url.searchParams.get('action'),'play');
  assert.equal(url.searchParams.get('sid'),'123456789');
});

test('mixed section queue plays the selected library song then appends catalog songs in order',async()=>{
  calls.length=0;
  const planned=[];
  const priorWindow=globalThis.window;
  globalThis.window={dispatchEvent:event=>{if(event.type===app.NATIVE_QUEUE_PLANNED_EVENT)planned.push(event.detail);return true;}};
  assert.equal(await app.playSectionFromHereInNativeApp([
    {persistentId:'AA',artist:'Band',title:'Selected'},
    {storeId:'123',artist:'Band',title:'Catalog one'},
    {persistentId:'BB',artist:'Band',title:'Library after'},
  ],0),true);
  assert.deepEqual(calls.map(value=>{
    const url=new URL(value);
    return [url.pathname,url.searchParams.get('action'),url.searchParams.get('pid'),url.searchParams.get('sid')];
  }),[
    ['/track-action','play','AA',null],
    ['/track-action','last','', '123'],
    ['/track-action','last','BB',null],
  ]);
  assert.deepEqual(planned.at(-1)?.items.map(item=>item.title),['Selected','Catalog one','Library after']);
  globalThis.window=priorWindow;
});

test('mixed section queue resolves a stale selected id through its native album',async()=>{
  calls.length=0;
  failNextPath='/track-action';
  assert.equal(await app.playSectionFromHereInNativeApp([
    {persistentId:'STALE',artist:'In Flames',album:'The Jester Race',title:'Moonshield'},
    {storeId:'123',artist:'In Flames',album:'The Jester Race',title:"The Jester's Dance"},
  ],0),true);
  assert.deepEqual(calls.map(value=>{
    const url=new URL(value);
    return [url.pathname,url.searchParams.get('action'),url.searchParams.get('title')];
  }),[
    ['/track-action','play','Moonshield'],
    ['/album-action','play','Moonshield'],
    ['/queue-clear-upcoming',null,null],
    ['/track-action','last',"The Jester's Dance"],
  ]);
});

test('one unavailable tail song does not fail an otherwise valid mixed queue',async()=>{
  calls.length=0;
  const planned=[];
  const priorWindow=globalThis.window;
  globalThis.window={sessionStorage:{setItem(){},removeItem(){}},dispatchEvent:event=>{if(event.type===app.NATIVE_QUEUE_PLANNED_EVENT)planned.push(event.detail);return true;}};
  failTitle='Unavailable catalog song';
  assert.equal(await app.playSectionFromHereInNativeApp([
    {persistentId:'AA',artist:'Band',album:'Album',title:'Selected'},
    {storeId:'123',artist:'Band',album:'Album',title:'Unavailable catalog song'},
    {storeId:'456',artist:'Band',album:'Album',title:'Available catalog song'},
  ],0),true);
  assert.deepEqual(planned.at(-1)?.items.map(item=>item.title),['Selected','Available catalog song']);
  globalThis.window=priorWindow;
});

test('section shuffle queue keeps the selected row first and requests shuffle mode',async()=>{
  calls.length=0;
  assert.equal(await app.playSectionFromHereInNativeApp([
    {persistentId:'AA',title:'Before'},
    {persistentId:'BB',title:'Selected'},
    {persistentId:'CC',title:'After'},
  ],1,'shuffle'),true);
  const url=new URL(calls[0]);
  assert.equal(url.pathname,'/queue-action');
  assert.equal(url.searchParams.get('ids'),'BB,CC');
  assert.equal(url.searchParams.get('action'),'shuffle');
});

test('player and queue controls use the native player routes',async()=>{
  calls.length=0;
  nativeCalls.length=0;
  await app.controlNativePlayer('playpause');
  await app.seekNativePlayer(83);
  await app.playNativeQueueItem(4);
  await app.moveNativeQueueItem(4,2);
  await app.removeNativeQueueItem(3);
  await app.clearNativeQueueUpcomingItems();
  assert.deepEqual(calls.map(value=>{
    const url=new URL(value);
    return [url.pathname,Object.fromEntries(url.searchParams)];
  }),[
    ['/control',{action:'playpause'}],
    ['/seek',{position:'83'}],
    ['/queue-play',{index:'4'}],
    ['/queue-move',{from:'4',to:'2'}],
    ['/queue-remove',{index:'3'}],
    ['/queue-clear-upcoming',{}],
  ]);
  assert.equal(nativeCalls.length,6);
});

test('iPhone bulk queue removal deletes distinct rows from the end so indexes stay stable',async()=>{
  calls.length=0;
  nativeCalls.length=0;
  await app.removeNativeQueueItems([2,5,2,3]);
  assert.deepEqual(nativeCalls.map(call=>[call.path,call.params]),[
    ['/queue-remove',{index:'5'}],
    ['/queue-remove',{index:'3'}],
    ['/queue-remove',{index:'2'}],
  ]);
});

test('native command failures are shown without replaying mutations over HTTP',async()=>{
  calls.length=0;
  nativeCalls.length=0;
  nativeFailure=new Error('Native unavailable');
  try {await assert.rejects(app.controlNativePlayer('playpause'),/Native unavailable/);}
  finally {nativeFailure=null;}
  assert.equal(nativeCalls.length,1);
  assert.equal(calls.length,1);
  nativeStatus=400;
  try {await assert.rejects(app.moveNativeQueueItem(2,1),/Không đổi được thứ tự/);}
  finally {nativeStatus=200;}
});

test('native artwork URL addresses the local bridge',()=>{
  assert.equal(app.nativePlayerArtworkUrl('5D66052979B6450A'),'http://127.0.0.1:8765/artwork?pid=5D66052979B6450A');
});

test('native artwork loads through the Capacitor bridge as image data',async()=>{
  nativeCalls.length=0;
  assert.equal(await app.loadNativePlayerArtwork('5D66052979B6450B'),'data:image/jpeg;base64,aGVsbG8=');
  assert.equal(nativeCalls.at(-1).path,'/artwork');
  assert.equal(nativeCalls.at(-1).params.pid,'5D66052979B6450B');
  assert.equal(nativeCalls.at(-1).params.size,'360');
});

test('native artwork data URL cache is bounded and evicts the least recently used entry',async()=>{
  nativeCalls.length=0;
  for(let index=0;index<40;index++)await app.loadNativePlayerArtwork(`CACHE-${index}`);
  assert.equal(nativeCalls.filter(call=>call.path==='/artwork').length,40);
  await app.loadNativePlayerArtwork('CACHE-39');
  assert.equal(nativeCalls.filter(call=>call.path==='/artwork').length,40,'newest artwork stays cached');
  await app.loadNativePlayerArtwork('CACHE-0');
  assert.equal(nativeCalls.filter(call=>call.path==='/artwork').length,41,'oldest artwork is released and fetched again');
});

test('elapsed-time polling opts out of queue enumeration; explicit refresh includes it',async()=>{
  calls.length=0;
  await app.loadNativePlayerState(false);
  await app.loadNativePlayerState();
  assert.deepEqual(calls.map(value=>new URL(value).searchParams.get('queue')),['0','1']);
});

test('playlist last-played metadata comes from the live native library',async()=>{
  calls.length=0;
  assert.deepEqual(await app.loadNativePlaylistLastPlayedInNativeApp('799E5845AB5F2C63'),{
    '00000000000000AA':'2026-10-22T04:10',
  });
  const url=new URL(calls[0]);
  assert.equal(url.pathname,'/tracks');
  assert.equal(url.searchParams.get('playlist'),'799E5845AB5F2C63');
});

test('widget playlist publishing retries while the native bridge starts',async()=>{
  calls.length=0;
  failures=1;
  const playlists=Array.from({length:5},(_,index)=>({
    id:String(index+1),name:`Playlist ${index+1}`,path:'Folder',rank:index+1,
    plays:20-index,trackCount:10+index,hue:index*40,
  }));
  assert.equal(await app.publishWidgetTopPlaylistsInNativeApp(playlists),true);
  assert.equal(calls.length,2);
  const url=new URL(calls.at(-1));
  assert.equal(url.pathname,'/widget-playlists');
  assert.equal(JSON.parse(url.searchParams.get('payload')).length,4);
});

test('song without a catalog or persistent ID reaches native local title resolution',async()=>{
  nativeCalls.length=0;calls.length=0;
  assert.equal(await app.playTrackInNativeApp('', 'play', {artist:'In Flames',title:'Jotun',album:'Whoracle'}),true);
  assert.equal(nativeCalls.length,1);
  assert.equal(nativeCalls[0].path,'/track-action');
  assert.equal(nativeCalls[0].params.title,'Jotun');
  assert.equal(nativeCalls[0].params.sid,undefined);
});
test('opening local Music uses its dedicated non-playback command',async()=>{
  nativeCalls.length=0;
  await app.openLocalLibraryMusicInNativeApp({persistentId:'AA',artist:'In Flames',title:'Jotun'});
  assert.equal(nativeCalls.length,1);
  assert.equal(nativeCalls[0].path,'/open-library-music');
  assert.equal(nativeCalls[0].params.offlineOnly,'1');
  assert.equal(nativeCalls[0].params.action,undefined);
});
