import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
Date.now=()=>Date.parse('2026-11-25T12:00:00Z');
const content=(sum,n)=>20*Math.log1p(Math.pow(30,.25)*sum/Math.pow(n+10,.75)/10);

const built=await build({
  stdin:{contents:`export {playlistRawContentScore} from '../shared/playlist-content-score';
    export {getCanonicalPlaylistRanks,savePlaylistRankProjection,savePlaylistActivity} from './src/playlistRankProjection';
    export {savePlaylistPreferenceCommand,savePlaylistRankingSettings} from './src/playlistRankingSettings';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,platform:'node',format:'esm',
});
const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

function fixture(){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE tracks(id TEXT PRIMARY KEY,artist TEXT,album_artist TEXT,album TEXT,title TEXT);
    CREATE TABLE plays(track_id TEXT,played_at INTEGER,play_date TEXT,hour INTEGER,minute INTEGER);
    CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE local_sync_changes(seq INTEGER PRIMARY KEY AUTOINCREMENT,entity TEXT,entity_key TEXT,operation TEXT);
    CREATE TABLE playlist_rank_device_projections(
      device_id TEXT PRIMARY KEY,platform TEXT NOT NULL,revision TEXT NOT NULL,payload_json TEXT NOT NULL,
      submitted_at INTEGER NOT NULL,updated_at TEXT NOT NULL DEFAULT(datetime('now'))
    );`);
  const db={prepare:(sql)=>({bind:(...values)=>{
    const args=[];const query=sql.replace(/\?(\d+)/g,(_,index)=>{args.push(values[Number(index)-1]);return '?';});
    return {
      async first(){return sqlite.prepare(query).get(...args)??null;},
      async run(){const result=sqlite.prepare(query).run(...args);return {success:true,meta:{changes:Number(result.changes)}};},
      async all(){return {results:sqlite.prepare(query).all(...args)};},
    };
  }})};
  return {sqlite,db};
}

const row=(localId,name,trackCount,effectivePlays,memberFingerprint=name,usageSessions=0,usageDepthSum=0,usageLastPlayedAt=Date.now()/1000)=>({
  localId,name,nameKey:name.toLowerCase(),memberFingerprint,trackCount,
  rawPlays:effectivePlays,effectivePlays,rawHours:effectivePlays,effectiveHours:effectivePlays,
  usageActivity:[...Array.from({length:usageSessions},(_,i)=>Date.parse(`2026-11-${String(i+1).padStart(2,'0')}T12:00:00Z`)/1000),usageLastPlayedAt],
  usageTrackDays:Object.fromEntries(Array.from({length:usageSessions},(_,i)=>[`2026-11-${String(i+1).padStart(2,'0')}`,Math.max(2,Math.round(5*usageDepthSum/usageSessions))])),
  usageDays:Object.fromEntries(Array.from({length:usageSessions},(_,i)=>[`2026-11-${String(i+1).padStart(2,'0')}`,usageDepthSum/usageSessions])),
  usageSessions,usageDepthSum,usageLastPlayedAt,
});
const projection=(deviceId,platform,rows,revision='r1')=>({deviceId,platform,rows,revision,submittedAt:Date.now()});

test('canonical playlist rank merges device pools and uses completeness for equal-time membership',async()=>{
  const {sqlite,db}=fixture();
  try{
    await api.savePlaylistRankProjection(db,projection('mac','mac',[
      row('m-common','Common',5,100,'mac-common'),row('m-only','Mac only',8,160),row('m-new','Neo',2,80,'mac-neo'),
    ]));
    const result=await api.savePlaylistRankProjection(db,projection('phone','ios',[
      row('i-common','Common',5,100,'ios-common'),row('i-only','Phone only',6,150),row('i-new','Neo',7,210,'ios-neo'),
    ]));
    assert.equal(result.ok,true);
    assert.deepEqual(result.rows.map(item=>item.name),['Neo','Phone only','Mac only','Common']);
    const neo=result.rows.find(item=>item.name==='Neo');
    assert.equal(neo.trackCount,7,'equal-time projections use completeness as tie-break');
    assert.deepEqual(new Set(neo.aliases.map(item=>item.localId)),new Set(['m-new','i-new']));
    assert.equal(result.devices.length,2);
  }finally{sqlite.close();}
});

test('all-time coverage uses synchronized formula and deterministic canonical-key tie break',async()=>{
  const {sqlite,db}=fixture();
  try{
    await api.savePlaylistRankingSettings(db,{formula:{coverageTarget:10,coverageExponent:1,recencyExponent:1.5,recencyDays:[30,90,180,365],recencyFactors:[1,.55,.35,.2,.1]}});
    const result=await api.savePlaylistRankProjection(db,projection('mac','mac',[
      row('z','Zulu',5,100),row('a','Alpha',5,100),
    ]));
    assert.deepEqual(result.rows.map(item=>[item.name,item.rank,item.score]),[['Alpha',1,content(100,5)*.5],['Zulu',2,content(100,5)*.5]]);
    assert.equal(result.formula.coverageTarget,10);
  }finally{sqlite.close();}
});

test('zero-session cold start preserves legacy order and keeps every eligible row rankable',async()=>{
  const {sqlite,db}=fixture();
  try{
    const rows=Array.from({length:30},(_,index)=>row(String(index),`Playlist ${String(index+1).padStart(2,'0')}`,5,500-index*5));
    const result=await api.savePlaylistRankProjection(db,projection('mac','mac',rows));
    assert.equal(result.rows.length,30);
    assert.deepEqual(result.rows.slice(0,25).map(item=>item.name),rows.slice(0,25).map(item=>item.name));
    assert.ok(result.rows.every(item=>item.confidence===1&&item.globalConfidence===1&&item.score===0.5*item.legacyScore));
  }finally{sqlite.close();}
});

test('fixed 50/50 weights apply immediately and remain fixed beyond twenty days',async()=>{
  const {sqlite,db}=fixture();
  try{
    let result=await api.savePlaylistRankProjection(db,projection('mac','mac',[
      row('strong','Strong content',5,500,'strong',1,0.2),
      row('used','Actually used',5,250,'used',1,1),
    ],'one-session'));
    assert.equal(result.rows[0].name,'Strong content','one session cannot abruptly replace the legacy leader');
    const early=result.rows.find(item=>item.name==='Actually used');
    assert.equal(early.confidence,1);
    assert.ok(Math.abs(early.score-(content(250,5)*.5+(1.5/15)*(1-24/30)))<1e-9);

    result=await api.savePlaylistRankProjection(db,projection('mac','mac',[
      row('strong','Strong content',5,500,'strong',12,2.4),
      row('used','Actually used',5,250,'used',12,12),
    ],'mature'));
    assert.equal(result.rows.length,2);
    assert.equal(result.rows[0].confidence,1);
    assert.equal(result.rows[0].globalConfidence,1);
    assert.ok(result.rows.every(r=>Math.abs(r.score-(.5*r.legacyScore+.5*r.usageScore))<1e-9));
    assert.ok(Math.abs(result.rows.find(r=>r.localId==='used').score-(content(250,5)*.5+Array.from({length:12},(_,i)=>(1.5/15)*Math.min(i+1,15)*(1-(24-i)/30)).reduce((a,b)=>a+b,0)))<1e-9);
  }finally{sqlite.close();}
});

test('unused playlist retains fifty percent content regardless of others usage',async()=>{
  const {sqlite,db}=fixture();
  try{
    for(const [sessions,expectedLegacyWeight] of [[1,.5],[6,.5],[12,.5],[24,.5]]){
      const result=await api.savePlaylistRankProjection(db,projection('mac','mac',[
        row('unused','Unused legacy leader',5,500,'unused',0,0),
        row('active','Active playlist',5,250,'active',sessions,sessions),
      ],`global-${sessions}`));
      const unused=result.rows.find(item=>item.localId==='unused');
      assert.ok(Math.abs(unused.globalConfidence-1)<1e-12);
      assert.ok(Math.abs(unused.score-content(500,5)*expectedLegacyWeight)<1e-9);
    }
  }finally{sqlite.close();}
});

test('canonical aliases deduplicate the same usage day across devices',async()=>{
  const {sqlite,db}=fixture();
  try{
    await api.savePlaylistRankProjection(db,projection('mac','mac',[row('m','Shared',10,300,'mac-members',3,2,1000)]));
    const result=await api.savePlaylistRankProjection(db,projection('phone','ios',[row('p','Shared',12,360,'phone-members',2,1.5,2000)]));
    const shared=result.rows[0];
    assert.equal(shared.trackCount,12);
    assert.equal(shared.usageSessions,3);
    assert.ok(Math.abs(shared.usageDepthSum-(.75+.75+2/3))<1e-10);
    assert.ok(Math.abs(shared.usageDepth-(.75+.75+2/3)/3)<1e-10);
    assert.equal(shared.usageLastPlayedAt,2000,'canonical playlist exposes the newest session completion across devices');
  }finally{sqlite.close();}
});

test('server preferences remove a playlist from every device projection',async()=>{
  const {sqlite,db}=fixture();
  try{
    await api.savePlaylistRankProjection(db,projection('mac','mac',[row('mac-b','B_Đã Nghe',20,500)]));
    await api.savePlaylistRankProjection(db,projection('phone','ios',[row('ios-b','B_Đã Nghe',20,500)]));
    const command={commandId:'hide-b',playlist:{id:'ios-b',name:'B_Đã Nghe'},field:'hidden',value:true,updatedAt:Date.now(),deviceId:'phone'};
    assert.equal((await api.savePlaylistPreferenceCommand(db,command)).ok,true);
    assert.equal((await api.getCanonicalPlaylistRanks(db)).rows.length,0);
  }finally{sqlite.close();}
});

test('duplicate names on one device use member fingerprints instead of collapsing unrelated playlists',async()=>{
  const {sqlite,db}=fixture();
  try{
    const result=await api.savePlaylistRankProjection(db,projection('phone','ios',[
      row('one','Duplicate',5,100,'members-one'),row('two','Duplicate',5,75,'members-two'),
    ]));
    assert.equal(result.rows.length,2);
    assert.match(result.rows[0].key,/\|members:/);
  }finally{sqlite.close();}
});

test('unchanged device projection refreshes only its seven-day server lease',async()=>{
  const {sqlite,db}=fixture();
  try{
    const value=projection('phone','ios',[row('one','Stable',5,100)]);
    await api.savePlaylistRankProjection(db,value);
    const original=sqlite.prepare('SELECT submitted_at submittedAt,payload_json payload FROM playlist_rank_device_projections WHERE device_id=?').get('phone');
    sqlite.prepare('UPDATE playlist_rank_device_projections SET submitted_at=? WHERE device_id=?').run(Date.now()-8*86400000,'phone');
    await api.savePlaylistRankProjection(db,{...value,submittedAt:1});
    const refreshed=sqlite.prepare('SELECT submitted_at submittedAt,payload_json payload FROM playlist_rank_device_projections WHERE device_id=?').get('phone');
    assert.ok(refreshed.submittedAt>original.submittedAt-1000);
    assert.equal(refreshed.payload,original.payload);
  }finally{sqlite.close();}
});


test('live Mac folders sync independently of rank and cannot be overwritten by iPhone hints',async()=>{
 const {sqlite,db}=fixture();
 try {
  const fresh={...row('mac-new','New playlist',1,0),folder:'01_CREATIVE / Bands'};
  await api.savePlaylistRankProjection(db,projection('mac','mac',[fresh]));
  let result=await api.savePlaylistRankProjection(db,projection('phone','ios',[{...row('ios-new','New playlist',1,0),folder:'Apple Music'}]));
  assert.deepEqual(result.folders,[{id:'mac-new',name:'New playlist',folder:'01_CREATIVE / Bands'}]);
  assert.equal(result.rows.length,0);
  result=await api.savePlaylistRankProjection(db,projection('mac','mac',[{...fresh,folder:'02_PAIN'}],'moved'));
  assert.equal(result.folders[0].folder,'02_PAIN');
 } finally {sqlite.close();}
});

test('shared playlist activity includes unranked playlists and the latest session on either device',async()=>{
 const {sqlite,db}=fixture();
 try {
  await api.savePlaylistRankProjection(db,projection('mac','mac',[row('m','New',1,0,'x',1,1,100)]));
  const result=await api.savePlaylistRankProjection(db,projection('phone','ios',[row('i','New',1,0,'x',1,1,200)]));
  assert.equal(result.rows.length,0);
  assert.equal(result.playlistActivity[0].lastPlayedAt,200);
  assert.equal(result.playlistActivity[0].aliases.length,2);
 }finally{sqlite.close();}
});

test('album ordering source is shared completed history, including Vietnam legacy dates',async()=>{
 const {sqlite,db}=fixture();
 try {
  sqlite.exec("INSERT INTO tracks(id,artist,album_artist,album) VALUES ('a','In Flames',NULL,'The Jester Race'),('b','Aephanemer',NULL,'Prokopton'); INSERT INTO plays VALUES ('a',1000,'1970-01-01',0,0),('a',2000,'1970-01-01',0,0),('b',NULL,'2026-12-03',17,21)");
  const r=await api.getCanonicalPlaylistRanks(db);
  assert.equal(r.albumActivity.find(x=>x.album==='The Jester Race').lastPlayedAt,2000);
  assert.equal(r.albumActivity.find(x=>x.album==='Prokopton').lastPlayedAt,Date.parse('2026-12-03T17:21:00+07:00')/1000);
 } finally {sqlite.close();}
});

test('renamed favorite propagates to another device without changing its choice timestamp',async()=>{
 const {sqlite,db}=fixture();
 try{
  await api.savePlaylistPreferenceCommand(db,{commandId:'fav-original',deviceId:'phone',playlist:{id:'phone-id',name:'02.7 FEMALE'},field:'favorite',value:true,updatedAt:100});
  const renamed=await api.savePlaylistRankProjection(db,projection('phone','ios',[row('phone-id','02.7 Sirens',8,100)]));
  const pref=renamed.preferences.find(p=>p.ids.includes('phone-id'));
  assert.equal(pref.name,'02.7 Sirens');
  assert.equal(pref.favorite.updatedAt,100);
  const mac=await api.savePlaylistRankProjection(db,projection('mac13','mac',[row('mac13-id','02.7 Sirens',8,100)]));
  assert.deepEqual(mac.preferences[0].ids,['mac13-id','phone-id']);
  assert.equal(mac.preferences[0].favorite.commandId,'fav-original');
  await api.savePlaylistPreferenceCommand(db,{commandId:'unfav',deviceId:'mac13',playlist:{id:'mac13-id',name:'02.7 Sirens'},field:'favorite',value:false,updatedAt:200});
  const again=await api.savePlaylistRankProjection(db,projection('phone','ios',[row('phone-id','02.7 Sirens',8,100)]));
  assert.equal(again.preferences[0].favorite.value,false);
 }finally{sqlite.close();}
});

test('ambiguous same-name playlists do not inherit a favorite identity',async()=>{
 const {sqlite,db}=fixture();
 try{
  await api.savePlaylistPreferenceCommand(db,{commandId:'fav',deviceId:'phone',playlist:{id:'phone-id',name:'Sirens'},field:'favorite',value:true,updatedAt:100});
  const result=await api.savePlaylistRankProjection(db,projection('mac13','mac',[row('one','Sirens',8,100),row('two','Sirens',7,80)]));
  assert.deepEqual(result.preferences[0].ids,['phone-id']);
 }finally{sqlite.close();}
});

test('playlist eligibility requires thirty raw plays and three tracks, with no fifty rank cap',async()=>{
 const {sqlite,db}=fixture();
 try{
  await api.savePlaylistRankProjection(db,projection('mac','mac',[
   {...row('below','Below',3,100),rawPlays:29},row('exact','Exactly thirty',3,30),row('small','Two tracks',2,100),
  ]));
  assert.deepEqual((await api.getCanonicalPlaylistRanks(db)).rows.map(r=>r.name),['Exactly thirty']);
  await api.savePlaylistRankProjection(db,projection('mac','mac',Array.from({length:55},(_,i)=>row('p'+i,'Playlist '+i,6,30+i)),'r2'));
  const ranked=(await api.getCanonicalPlaylistRanks(db)).rows;
  assert.equal(ranked.length,55);assert.equal(ranked.at(-1).rank,55);
 }finally{sqlite.close();}
});

test('canonical Usage decays without new uploads while Content remains unchanged',async()=>{
 const {sqlite,db}=fixture(),clock=Date.now;
 try{
  const playlist={...row('decay','Decay',5,100,'decay',1,1),usageTrackDays:{'2026-11-25':5}};
  const initial=(await api.savePlaylistRankProjection(db,projection('mac','mac',[playlist]))).rows[0];
  assert.ok(initial.usageScore>0);
  Date.now=()=>clock()+15*86400000;
  const halfway=(await api.getCanonicalPlaylistRanks(db)).rows[0];
  assert.ok(Math.abs(halfway.usageScore-1.5/15)<1e-10);
  assert.equal(halfway.legacyScore,initial.legacyScore);
  Date.now=()=>clock()+30*86400000;
  const expired=(await api.getCanonicalPlaylistRanks(db)).rows[0];
  assert.equal(expired.usageScore,0);assert.equal(expired.score,expired.legacyScore*.5);
 }finally{Date.now=clock;sqlite.close();}
});

test('canonical Content uses metadata-weighted contribution without reducing raw eligibility or Usage',async()=>{
 const {sqlite,db}=fixture();
 try{
  const weighted={...row('shared','Shared',5,300,'shared',1,1),contentPlays:75};
  const plain={...row('plain','Plain',5,150,'plain',1,1),contentPlays:150};
  const result=await api.savePlaylistRankProjection(db,projection('mac','mac',[weighted,plain]));
  const shared=result.rows.find(r=>r.localId==='shared'),other=result.rows.find(r=>r.localId==='plain');
  assert.ok(other.legacyScore>shared.legacyScore);
  assert.equal(shared.rawPlays,300);assert.equal(shared.effectivePlays,300);assert.equal(shared.avg,60);
  assert.equal(shared.usageScore,other.usageScore);
  const minimum={...row('entry','Entry',3,30),contentPlays:3};
  const refreshed=await api.savePlaylistRankProjection(db,projection('mac','mac',[minimum],'minimum'));
  assert.equal(refreshed.rows.length,1,'weighting cannot remove a raw-qualified playlist');
  assert.equal(refreshed.rows[0].contentPlays,3);
 }finally{sqlite.close();}
});


test('Plt uses forty-sixty and other names use fifty-fifty weights',async()=>{
 const {sqlite,db}=fixture();
 try{
  const result=await api.savePlaylistRankProjection(db,projection('mac','mac',[
   row('a','Artist pLt collection',5,100,'a',1,1),row('b','Other',5,100,'b',1,1),
  ]));
  for(const r of result.rows){
   const w=r.localId==='a'?.4:.5;
   assert.ok(Math.abs(r.score-(w*r.legacyScore+(1-w)*r.usageScore))<1e-9);
  }
 }finally{sqlite.close();}
});

test('newer smaller playlist roster replaces stale larger roster and keeps usage evidence',async()=>{
 const {sqlite,db}=fixture(),clock=Date.now;
 try{
  await api.savePlaylistRankProjection(db,projection('old','mac',[row('old','Silver Leaves',5,424,'old',1,1)]));
  Date.now=()=>clock()+60000;
  const result=await api.savePlaylistRankProjection(db,projection('new','ios',[row('new','Silver Leaves',4,180,'new')]));
  const r=result.rows[0];
  assert.equal(r.trackCount,4);assert.equal(r.effectivePlays,180);assert.equal(r.memberFingerprint,'new');
  assert.equal(r.aliases.length,2);assert.equal(r.usageSessions,1);
 }finally{Date.now=clock;sqlite.close();}
});


test('Content reduces the old square-root advantage for a longer lower-average playlist',async()=>{
 const {sqlite,db}=fixture();
 try{
  const result=await api.savePlaylistRankProjection(db,projection('mac','mac',[
   {...row('short','Short',5,100),contentPlays:100},
   {...row('long','Long',40,200),contentPlays:200},
  ]));
  // Square-root formula favors long (28.28 > 25.82); power .75 favors short.
  assert.deepEqual(result.rows.map(r=>r.localId),['short','long']);
  assert.equal(result.rows[0].legacyScore,content(100,5));assert.equal(result.rows[1].legacyScore,content(200,40));
  assert.equal(result.rows[1].rawPlays,200);
 }finally{sqlite.close();}
});


test('explicit keyword edits survive stale clients and honor literal underscore rules',async()=>{
 const {sqlite,db}=fixture();
 try{
  const rules=[{keyword:'M_',enabled:true},{keyword:'N_',enabled:true}];
  await api.savePlaylistRankingSettings(db,{keywords:rules,keywordsUpdatedAt:200});
  const old=await api.savePlaylistRankingSettings(db,{keywords:[],history:[]});
  assert.deepEqual(old.keywords.map(r=>r.keyword),['M_','N_']);
  const late=await api.savePlaylistRankingSettings(db,{keywords:[],keywordsUpdatedAt:100});
  assert.deepEqual(late.keywords.map(r=>r.keyword),['M_','N_']);
  const result=await api.savePlaylistRankProjection(db,projection('mac','mac',[
   row('a','M_Artist',5,100),row('b','N_Artist',5,100),row('c','M Artist',5,100),row('d','Normal',5,100)]));
  assert.deepEqual(new Set(result.rows.map(r=>r.name)),new Set(['M Artist','Normal']));
  const removed=await api.savePlaylistRankingSettings(db,{keywords:[],keywordsUpdatedAt:300});
  assert.equal(removed.keywords.length,0);
 }finally{sqlite.close();}
});


test('absolute Content grows slowly without cap or dependence on competing playlists',async()=>{
 const {sqlite,db}=fixture();
 try{
  const own=row('own','Own Plt',5,1000);
  const first=(await api.savePlaylistRankProjection(db,projection('mac','mac',[own]))).rows[0];
  const withPeer=await api.savePlaylistRankProjection(db,projection('mac','mac',[own,row('peer','Peer',5,1000000)],'peer'));
  assert.equal(withPeer.rows.find(r=>r.localId==='own').legacyScore,first.legacyScore);
  const doubled=(await api.savePlaylistRankProjection(db,projection('mac','mac',[{...own,effectivePlays:2000}],'double'))).rows[0];
  assert.ok(doubled.legacyScore>first.legacyScore);assert.ok(doubled.legacyScore<first.legacyScore*2);
  assert.ok(withPeer.rows.find(r=>r.localId==='peer').legacyScore>100);
 }finally{sqlite.close();}
});

test('canonical ranks union overlapping daily song identities across devices',async()=>{
 const {sqlite,db}=fixture();
 try{
  const a={...row('a','Union',5,100),usageTrackDays:{'2026-11-25':2},usageTrackKeysByDay:{'2026-11-25':['track:A','track:B']}};
  const b={...row('b','Union',5,100),usageTrackDays:{'2026-11-25':2},usageTrackKeysByDay:{'2026-11-25':['track:B','track:C']}};
  await api.savePlaylistRankProjection(db,projection('mac','mac',[a]));
  const result=(await api.savePlaylistRankProjection(db,projection('ios','ios',[b]))).rows[0];
  assert.equal(result.usageTrackDays['2026-11-25'],3);
  assert.deepEqual(result.usageTrackKeysByDay['2026-11-25'],['track:A','track:B','track:C']);
  assert.ok(Math.abs(result.usageScore-(3/15)*Math.log(4)/Math.log(6))<1e-10);
 }finally{sqlite.close();}
});

test('Best uses thirty-seventy and wins over Plt',async()=>{
 const {sqlite,db}=fixture();try{
  const result=await api.savePlaylistRankProjection(db,projection('mac','mac',[row('1','MONO Best',10,300),row('2','Best Plt',10,300),row('3','ordinary',10,300)]));
  for(const r of result.rows){const w=/best/i.test(r.name)?.3:.5;assert.ok(Math.abs(r.score-(w*r.legacyScore+(1-w)*r.usageScore))<1e-9);}
 }finally{sqlite.close();}
});


test('Content size adjustment preserves 20-track anchor and reduces long-playlist advantage',()=>{
  const raw=api.playlistRawContentScore;
  assert.ok(Math.abs(raw(200,20)-200/Math.sqrt(30))<1e-10);
  assert.ok(raw(600,60)/raw(200,20)<(600/Math.sqrt(70))/(200/Math.sqrt(30)));
  assert.ok(raw(10,1)<raw(100,10),'plus ten still penalizes very short playlists at equal average plays');
  assert.equal(raw(0,20),0);
  assert.equal(raw(Infinity,20),0);
});

test('explicit source replacement removes ghost ranks without deleting payloads or allowing replay',async()=>{
 const {sqlite,db}=fixture();
 try{
  await api.savePlaylistRankProjection(db,projection('old-mac','mac',[row('old','04.3 Sweet Vocal',14,662)]));
  sqlite.prepare('UPDATE playlist_rank_device_projections SET submitted_at=submitted_at-1000 WHERE device_id=?').run('old-mac');
  await api.savePlaylistRankProjection(db,projection('new-mac','mac',[row('new','Sweet Vocal',15,500)]));
  await api.savePlaylistRankProjection(db,projection('phone','ios',[row('phone-only','Phone only',5,100)]));
  const before=sqlite.prepare('SELECT * FROM playlist_rank_device_projections ORDER BY device_id').all();
  const body={action:'supersede',previousDeviceId:'old-mac',replacementDeviceId:'new-mac'};
  const result=await api.savePlaylistRankProjection(db,body);
  assert.equal(result.ok,true);assert.deepEqual(result.rows.map(r=>r.name).sort(),['Phone only','Sweet Vocal']);
  assert.deepEqual(result.rows.map(r=>r.rank),[1,2]);
  assert.deepEqual(sqlite.prepare('SELECT * FROM playlist_rank_device_projections ORDER BY device_id').all(),before);
  assert.equal((await api.savePlaylistRankProjection(db,body)).ok,true);
  const replay=await api.savePlaylistRankProjection(db,projection('old-mac','mac',[row('old','04.3 Sweet Vocal',14,9999)],'replay'));
  assert.equal(replay.error,'playlist_projection_superseded');
  assert.equal((await api.getCanonicalPlaylistRanks(db)).rows.some(r=>r.name==='04.3 Sweet Vocal'),false);
 }finally{sqlite.close();}
});
test('replacement rejects other platforms, unknown sources and reverse/older successors',async()=>{
 const {sqlite,db}=fixture();
 try{
  await api.savePlaylistRankProjection(db,projection('mac','mac',[row('m','Music',5,100)]));
  await api.savePlaylistRankProjection(db,projection('phone','ios',[row('p','Music',5,100)]));
  for(const replacement of ['mac','phone','missing']){
   assert.equal((await api.savePlaylistRankProjection(db,{action:'supersede',previousDeviceId:'mac',replacementDeviceId:replacement})).ok,false);
  }
  assert.equal((await api.getCanonicalPlaylistRanks(db)).devices.length,2);
 }finally{sqlite.close();}
});


test('LP activity updates do not change score inputs, roster authority or ranks and stale projections cannot undo LP',async()=>{
 const {sqlite,db}=fixture();
 const input=projection('phone','ios',[row('phone-one','Epic Seas',12,100,'members',2,1,100)]);
 await api.savePlaylistRankProjection(db,input);
 const before=sqlite.prepare('select * from playlist_rank_device_projections').get();
 const ranks=await api.getCanonicalPlaylistRanks(db);
 const updated=await api.savePlaylistActivity(db,{deviceId:'phone',platform:'ios',rows:[{localId:'phone-one',lastPlayedAt:200},{localId:'unknown',lastPlayedAt:300}]});
 assert.equal(updated.ok,true);assert.equal(updated.playlistActivity[0].lastPlayedAt,200);
 const after=sqlite.prepare('select * from playlist_rank_device_projections').get();
 assert.equal(after.submitted_at,before.submitted_at);assert.equal(after.revision,before.revision);
 const oldRows=JSON.parse(before.payload_json),newRows=JSON.parse(after.payload_json);
 assert.deepEqual(newRows,oldRows.map(r=>({...r,usageLastPlayedAt:200})));
 const next=await api.getCanonicalPlaylistRanks(db);
 assert.deepEqual(next.rows.map(r=>[r.rank,r.score,r.usageScore]),ranks.rows.map(r=>[r.rank,r.score,r.usageScore]));
 await api.savePlaylistActivity(db,{deviceId:'phone',platform:'ios',rows:[{localId:'phone-one',lastPlayedAt:150}]});
 await api.savePlaylistRankProjection(db,input);
 assert.equal((await api.getCanonicalPlaylistRanks(db,true)).playlistActivity[0].lastPlayedAt,200);
 sqlite.close();
});


test('Usage resolves unique metadata keys but preserves ambiguous editions and raw evidence',async()=>{
 const {sqlite,db}=fixture();try{
  sqlite.exec("INSERT INTO tracks(id,title,artist,album) VALUES ('A','Song','Artist','Album'),('B','Other','Artist','Album'),('C','Same','Artist','Album'),('D','Same','Artist','Album')");
  const meta='meta:'+JSON.stringify(['song','artist','album']);
  const ambiguous='meta:'+JSON.stringify(['same','artist','album']);
  const a={...row('a','Union',5,100),usageTrackDays:{'2026-11-25':3},usageTrackKeysByDay:{'2026-11-25':[meta,'track:A','track:B']}};
  const b={...row('b','Union',5,100),usageTrackDays:{'2026-11-25':3},usageTrackKeysByDay:{'2026-11-25':['track:A','track:C',ambiguous]}};
  await api.savePlaylistRankProjection(db,projection('mac','mac',[a]));
  const result=(await api.savePlaylistRankProjection(db,projection('ios','ios',[b]))).rows[0];
  assert.equal(result.usageTrackDays['2026-11-25'],4);
  assert.deepEqual(result.usageTrackKeysByDay['2026-11-25'],[ambiguous,'track:A','track:B','track:C']);
  assert.ok(sqlite.prepare("SELECT payload_json FROM playlist_rank_device_projections WHERE device_id='mac'").get().payload_json.includes('meta:'));
  assert.deepEqual((await api.getCanonicalPlaylistRanks(db)).rows[0].usageTrackKeysByDay,result.usageTrackKeysByDay);
 }finally{sqlite.close();}
});
