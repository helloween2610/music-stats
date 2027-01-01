import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';

const compiled=await build({entryPoints:['src/notifications.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const mod=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('song rank detector reports only Top 1/10/50/100 milestones and ignores rises/25/80',()=>{
  const before=[
    {track_id:'A',rank:101,title:'A',artist:'Artist'},
    {track_id:'B',rank:55,title:'B',artist:'Artist'},
    {track_id:'C',rank:5,title:'C',artist:'Artist'},
    {track_id:'D',rank:30,title:'D',artist:'Artist'},
    {track_id:'E',rank:85,title:'E',artist:'Artist'},
  ];
  const current=[
    {track_id:'A',rank:99,title:'A',artist:'Artist'},
    {track_id:'B',rank:49,title:'B',artist:'Artist'},
    {track_id:'C',rank:4,title:'C',artist:'Artist'},
    {track_id:'D',rank:24,title:'D',artist:'Artist'},
    {track_id:'E',rank:78,title:'E',artist:'Artist'},
  ];
  const rows=mod.detectSongRankEvents(before,current,'2026-10-05');
  assert.deepEqual(rows.map(row=>[row.entity_id,row.type]),[['A','song_top_100'],['B','song_rank_milestone']]);
  assert.equal(rows.find(row=>row.entity_id==='B').payload.rise,6);
});

test('playlist rank detector reports only a real crossing from outside into Top 20',()=>{
  const before=[
    {key:'name:a',rank:21,name:'A',usageSessions:4},
    {key:'name:b',rank:30,name:'B',usageSessions:2},
    {key:'name:c',rank:20,name:'C',usageSessions:8},
    {key:'name:d',rank:25,name:'D',usageSessions:3},
  ];
  const current=[
    {key:'name:a',rank:20,name:'A',usageSessions:5},
    {key:'name:b',rank:19,name:'B',usageSessions:3},
    {key:'name:c',rank:18,name:'C',usageSessions:9},
    {key:'name:d',rank:26,name:'D',usageSessions:4},
    {key:'name:new',rank:1,name:'New',usageSessions:1},
  ];
  const rows=mod.detectPlaylistRankEvents(before,current,'2026-12-01');
  assert.deepEqual(rows.map(row=>[row.entity_id,row.type,row.payload.previousRank,row.payload.rank]),[
    ['name:a','playlist_top_20',21,20],
    ['name:b','playlist_top_20',30,19],
  ]);
  assert.ok(rows.every(row=>row.priority==='high'&&row.route==='/playlists'));
});

test('playlist rank detector ignores cross-device projection reshuffles without a new usage session',()=>{
  const before=[
    {key:'name:stable',rank:76,name:'Stable',usageSessions:0},
    {key:'name:used',rank:21,name:'Used',usageSessions:7},
  ];
  const current=[
    {key:'name:stable',rank:10,name:'Stable',usageSessions:0},
    {key:'name:used',rank:20,name:'Used',usageSessions:7},
  ];
  assert.deepEqual(mod.detectPlaylistRankEvents(before,current,'2026-12-01'),[]);
});

test('artist detector sends each overdue level once and resets after another play',()=>{
  const candidate={artist:'Aephanemer',rank:3,first:'2026-09-01',last:'2026-09-21',days:5,forgotten:true};
  const seed=mod.detectArtistEvents(null,[candidate],'2026-10-05');
  assert.equal(seed.events.length,0);
  const first=mod.detectArtistEvents({Aephanemer:{lastPlayed:'2026-09-21',overdueStage:0,forgotten:false}},[candidate],'2026-10-05');
  assert.deepEqual(first.events.map(row=>row.type),['artist_overdue','artist_forgotten']);
  assert.equal(first.events[0].payload.stage,2);
  assert.equal(mod.detectArtistEvents(first.state,[candidate],'2026-10-06').events.length,0);
  const listened=mod.detectArtistEvents(first.state,[{...candidate,last:'2026-10-06',days:6,forgotten:false}],'2026-10-06');
  assert.equal(listened.state.Aephanemer.overdueStage,0);
  assert.equal(listened.events.length,0);
});

test('monthly artist leader is seeded silently and reports a new number one in the same month',()=>{
  const a={scope:'2026-10',artist:'Aephanemer',plays:18,hours:1.5};
  const b={scope:'2026-10',artist:'In Flames',plays:20,hours:1.8};
  assert.deepEqual(mod.detectMonthlyLeaderEvent(null,a,'2026-10-05'),[]);
  assert.deepEqual(mod.detectMonthlyLeaderEvent(a,{...a},'2026-10-05'),[]);
  const rows=mod.detectMonthlyLeaderEvent(a,b,'2026-10-05');
  assert.equal(rows.length,1);assert.equal(rows[0].type,'artist_month_rank_1');
  assert.equal(rows[0].entity_id,'In Flames');assert.equal(rows[0].payload.previousArtist,'Aephanemer');
  assert.deepEqual(mod.detectMonthlyLeaderEvent(b,{...a,scope:'2026-11'},'2026-11-01'),[]);
});

test('release detector is silent on seed then reports only Album for release_new (skips Single/EP/Live)',()=>{
  const release=(id,title,date,type='Album')=>({id,title,artist:'Band',date,type,owned:false,url:'https://musicbrainz.org/'+id,cover:'',sources:['MusicBrainz']});
  const seeded=mod.detectReleaseEvents(null,[release('old','Old','2026-11-01')],'2026-10-05');
  assert.equal(seeded.events.length,0);
  const result=mod.detectReleaseEvents(seeded.state,[
    release('old','Old','2026-11-02'),
    release('new','New','2026-10-12','Album'),
    release('single','New Single','2026-10-20','Single'),
    release('ep','New EP','2026-10-21','EP'),
    release('live','Live Show','2026-10-22','Live'),
    release('today','Today','2026-10-05','Album'),
  ],'2026-10-05');
  assert.ok(result.events.some(row=>row.type==='release_date_changed'));
  assert.deepEqual(result.events.filter(row=>row.type==='release_new').map(row=>row.entity_id),['new','today']);
  assert.ok(result.events.some(row=>row.type==='release_in_7_days'));
  assert.ok(result.events.some(row=>row.type==='release_today'));
});

test('notification storage is idempotent by fingerprint',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(fs.readFileSync('migrations/0001_init.sql','utf8'));
  db.exec(fs.readFileSync('migrations/0013_notifications.sql','utf8'));
  const wrap=(sql,args=[])=>({sql,args,bind(...values){return wrap(sql,values);},async run(){db.prepare(sql).run(...args);return {success:true};},async all(){return {results:db.prepare(sql).all(...args)};}});
  const env={DB:{prepare(sql){return wrap(sql);},async batch(statements){for(const statement of statements)await statement.run();return statements.map(()=>({success:true}));}}};
  const row={id:'same',fingerprint:'same',type:'song_rank_rise',entity_kind:'song',entity_id:'TR1',title:'Tăng hạng',body:'Lần đầu',priority:'normal',route:'/song/TR1',payload:{rank:20},event_at:'2026-10-05T12:00:00+07:00'};
  await mod.storeNotificationEvents(env,[row]);
  await mod.storeNotificationEvents(env,[{...row,body:'Đã cập nhật',payload:{rank:15}}]);
  const saved=db.prepare('SELECT body,payload FROM notification_events').get();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM notification_events').get().n,1);
  assert.equal(saved.body,'Đã cập nhật');assert.equal(JSON.parse(saved.payload).rank,15);
  db.close();
});

test('notification feed paginates and persists read state',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(fs.readFileSync('migrations/0001_init.sql','utf8'));
  db.exec(fs.readFileSync('migrations/0013_notifications.sql','utf8'));
  const wrap=(sql,args=[])=>({sql,args,bind(...values){return wrap(sql,values);},
    async run(){db.prepare(sql).run(...args);return {success:true};},
    async all(){return {results:db.prepare(sql).all(...args)};},
    async first(){return db.prepare(sql).get(...args)??null;}});
  const env={DB:{prepare(sql){return wrap(sql);},async batch(statements){for(const statement of statements)await statement.run();return statements.map(()=>({success:true}));}}};
  const make=id=>({id,fingerprint:id,type:'song_rank_rise',entity_kind:'song',entity_id:'TR'+id,title:'Tăng hạng',body:id,
    priority:'normal',route:'/song/TR'+id,payload:{id},event_at:'2026-10-05T12:00:00+07:00'});
  await mod.storeNotificationEvents(env,['a','b','c'].map(make));
  db.prepare("UPDATE notification_events SET created_at='2026-12-18 17:05:15'").run();
  const first=await mod.listNotifications(env,2);
  assert.equal(first.rows[0].event_at,'2026-12-19T00:05:15+07:00','feed displays actual UTC creation time in Vietnam, including day rollover');
  assert.equal(first.rows[0].created_at,'2026-12-18 17:05:15','pagination keeps the stored UTC cursor');
  assert.deepEqual(first.rows.map(row=>row.id),['c','b']);
  assert.equal(first.unread,3);assert.ok(first.next);
  const second=await mod.listNotifications(env,2,first.next);
  assert.deepEqual(second.rows.map(row=>row.id),['a']);
  await mod.markNotificationsRead(env,{ids:['b']});
  assert.equal((await mod.listNotifications(env,10)).unread,2);
  await mod.markNotificationsRead(env,{all:true});
  assert.equal((await mod.listNotifications(env,10)).unread,0);
  db.close();
});

test('daily digest refresh keeps read state',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(fs.readFileSync('migrations/0001_init.sql','utf8'));
  db.exec(fs.readFileSync('migrations/0013_notifications.sql','utf8'));
  const wrap=(sql,args=[])=>({sql,args,bind(...values){return wrap(sql,values);},
    async run(){db.prepare(sql).run(...args);return {success:true};},
    async all(){return {results:db.prepare(sql).all(...args)};},
    async first(){return db.prepare(sql).get(...args)??null;}});
  const env={DB:{prepare(sql){return wrap(sql);},async batch(statements){for(const statement of statements)await statement.run();return statements.map(()=>({success:true}));}}};
  const make=(id,type)=>({id,fingerprint:id,type,entity_kind:'song',entity_id:'TR'+id,title:'Tăng hạng',body:id,
    priority:'normal',route:'/song/TR'+id,payload:{id},event_at:'2026-10-09T12:00:00+07:00'});
  await mod.storeNotificationEvents(env,[make('a','song_rank_rise'),make('b','song_top_100')]);
  await mod.refreshDailyDigest(env,'2026-10-09');
  await mod.markNotificationsRead(env,{ids:['daily:2026-10-09']});
  await mod.storeNotificationEvents(env,[make('c','song_rank_milestone')]);
  await mod.refreshDailyDigest(env,'2026-10-09');
  const digest=db.prepare("SELECT read_at,payload FROM notification_events WHERE id='daily:2026-10-09'").get();
  assert.ok(digest.read_at);
  assert.equal(JSON.parse(digest.payload).songs,3);
  db.close();
});

test('star suggestions notify once, preserve read state, and withdraw rated or ineligible songs',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(fs.readFileSync('migrations/0001_init.sql','utf8'));
  db.exec(fs.readFileSync('migrations/0013_notifications.sql','utf8'));
  const wrap=(sql,args=[])=>({bind(...values){return wrap(sql,values);},
    async first(){return db.prepare(sql).get(...args)??null;},
    async run(){db.prepare(sql).run(...args);},async all(){return {results:db.prepare(sql).all(...args)};}});
  const env={DB:{prepare:wrap,async batch(statements){for(const statement of statements)await statement.run();}}};
  const candidate=(id,current,target)=>({track_id:id,title:'Song '+id,artist:'Band',album:'Album',current_stars:current,target_stars:target});
  try{
    const rows=[candidate('A',2,3),candidate('B',3,4),candidate('ONE',0,1),candidate('DONE',5,5)];
    assert.equal((await mod.syncStarUpNotificationEvents(env,rows,'2026-10-30')).created,2);
    await mod.markNotificationsRead(env,{ids:['star-up:v2:A:2:3']});
    assert.equal((await mod.syncStarUpNotificationEvents(env,rows,'2026-10-31')).created,0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM notification_events').get().n,2);
    assert.ok(db.prepare("SELECT read_at FROM notification_events WHERE entity_id='A'").get().read_at);
    assert.equal((await mod.syncStarUpNotificationEvents(env,[candidate('A',2,4)],'2026-10-31')).created,1);
    const saved=db.prepare('SELECT entity_id,payload,read_at FROM notification_events').all();
    assert.equal(saved.length,1);assert.equal(saved[0].entity_id,'A');assert.equal(saved[0].read_at,null);
    assert.equal(JSON.parse(saved[0].payload).targetStars,4);
    await mod.syncStarUpNotificationEvents(env,rows,'2026-10-31',false);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM notification_events').get().n,0);
    assert.equal((await mod.syncStarUpNotificationEvents(env,rows,'2026-10-31')).created,2);
  }finally{db.close();}
});

test('streak entries seed silently, notify new Top 100 members and use replay-stable identity',()=>{
 const a={track_id:'A',rank:100,title:'A',artist:'Artist',streakDays:7,streakStart:'2026-01-01',streakEnd:'2026-01-07'};
 assert.deepEqual(mod.detectSongStreakEntryEvents(null,[a],'2026-12-19'),[]);
 assert.deepEqual(mod.detectSongStreakEntryEvents([a],[a],'2026-12-19'),[]);
 assert.deepEqual(mod.detectSongStreakEntryEvents([],[{...a,rank:101}],'2026-12-19'),[]);
 const [entry]=mod.detectSongStreakEntryEvents([{...a,rank:101}],[a],'2026-12-19');
 assert.equal(entry.type,'song_streak_top_100');assert.equal(entry.payload.streakDays,7);
 assert.equal(entry.fingerprint,mod.detectSongStreakEntryEvents([],[a],'2026-12-20')[0].fingerprint);
});

for(const [kind,limit] of [['artist',10],['album',10]]){
 test(kind+' streak: entry/rise boundaries, no double event, stable replay, silent seed',()=>{
  const row=(id,rank)=>({entity_key:id,artist:'Artist',album:'Album',rank,streakDays:9,streakStart:'2026-01-01',streakEnd:'2026-01-09'});
  const before=[row('entry',limit+1),row('rise',10),row('drop',2),row('same',4),row('outside',limit+5)];
  const current=[row('entry',limit),row('rise',2),row('drop',3),row('same',4),row('outside',limit+1)];
  assert.deepEqual(mod.detectStreakRankEvents(kind,null,current,'2026-12-19'),[]);
  const events=mod.detectStreakRankEvents(kind,before,current,'2026-12-19');
  assert.deepEqual(events.map(e=>[e.entity_id,e.type]),[['entry',kind+'_streak_top_'+limit],['rise',kind+'_streak_rank_rise']]);
  assert.equal(events[1].payload.previousRank,10);assert.equal(events[1].payload.rank,2);
  assert.equal(events[1].fingerprint,mod.detectStreakRankEvents(kind,before,current,'2026-12-19')[1].fingerprint);
  assert.deepEqual(mod.detectStreakRankEvents(kind,current,current,'2026-12-19'),[]);
 });
}
test('streak notifications skip songs and enforce Top 10 / 7d threshold for artist & album',()=>{
 const songRow={entity_key:'id',artist:'Artist',album:'Song',rank:1,streakDays:10,streakStart:'2026-01-01',streakEnd:'2026-01-10'};
 assert.deepEqual(mod.detectStreakRankEvents('song',[],[songRow],'2026-12-19'),[]);
 for(const kind of ['artist','album']){
  const row={entity_key:'id',artist:'Artist',album:'Album',rank:1,streakDays:6,streakStart:'2026-01-01',streakEnd:'2026-01-06'};
  assert.deepEqual(mod.detectStreakRankEvents(kind,[],[row],'2026-12-19'),[]);
  assert.equal(mod.detectStreakRankEvents(kind,[],[{...row,streakDays:7}],'2026-12-19').length,1);
  assert.equal(mod.detectStreakRankEvents(kind,[],[{...row,rank:11,streakDays:7}],'2026-12-19').length,0);
 }
});
