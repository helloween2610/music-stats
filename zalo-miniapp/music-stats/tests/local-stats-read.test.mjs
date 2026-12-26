import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const built = await build({
  entryPoints: ['src/lib/local-stats-read.ts'], bundle: true, write: false, format: 'esm', platform: 'browser',
  plugins: [{
    name: 'local-stats-read-stubs',
    setup(builder) {
      builder.onResolve({filter: /^@\/config$/}, () => ({path: 'config', namespace: 'stub'}));
      builder.onResolve({filter: /^(?:@\/lib\/|\.\/)ios-bridge$/}, () => ({path: 'bridge', namespace: 'stub'}));
      builder.onResolve({filter: /^\.\/playlists$/}, () => ({path: 'playlists', namespace: 'stub'}));
      builder.onLoad({filter: /.*/, namespace: 'stub'}, ({path}) => ({
        loader: 'js',
        contents: path === 'config'
          ? `export const API_BASE='https://sync.invalid',API_TOKEN='token';
             export const { BROWSER_PREVIEW=false, IOS_APP=true, MAC_APP=false } = globalThis.localStatsTestConfig || {};`
          : path === 'playlists'
          ? `export const loadLocalStarUpPlaylistSnapshot=async()=>globalThis.localStarPlaylist;`
          : `export const localStatsStatusInNativeApp=async()=>globalThis.localStatsNativeStatus||({mirrorReady:false});
             export const applyLocalStatsInNativeApp=async(action,payload)=>globalThis.localStatsNativeApply?.(action,payload)||({error:'not_configured'});
             export const fetchLocalSyncJSONInNativeApp=async path=>globalThis.localStatsNativeFetch?.(path);
             export const loadLocalAllTimeInNativeApp=async o=>({rows:[{kind:'song',...o}]});
             export const loadLocalArtistAllTimeInNativeApp=async o=>({rows:[{kind:'artist',...o}]});
             export const loadLocalAlbumAllTimeInNativeApp=async o=>({rows:[{kind:'album',...o}]});
             export const loadLocalRecentAPIInNativeApp=async limit=>({ready:true,rows:[{kind:'recent',limit}],syncCursor:157});
             export const loadLocalReconciliationInNativeApp=async limit=>({ready:true,rows:[{kind:'reconciliation',limit}],syncCursor:157});
             export const loadLocalNotificationsInNativeApp=async (limit,before)=>({ready:true,rows:[{kind:'notification',limit,before}],unread:2,next:'next',settings:{songRanks:true}});
             export const loadLocalReleaseYearsInNativeApp=async ()=>({rows:[{year:2026,genre:'Metal',songs:3}]});
             export const loadLocalSummaryInNativeApp=async o=>({kind:'summary',...o});
             export const loadLocalDailyInNativeApp=async asOf=>({kind:'daily',asOf});
             export const loadLocalOverviewInNativeApp=async o=>({kind:'overview',...o});
             export const loadLocalSongChartInNativeApp=async o=>({kind:'song-chart',...o});
             export const loadLocalArtistChartInNativeApp=async o=>({kind:'artist-chart',...o});
             export const loadLocalScopedSongHistoryInNativeApp=async o=>({kind:'song-rank-history',...o});
             export const loadLocalPeriodHistoryInNativeApp=async o=>o;
             export const loadLocalSongHistoryInNativeApp=async o=>({kind:'song-history',...o});
             export const loadLocalSongDetailInNativeApp=async o=>({kind:'song-detail',...o});
             export const loadLocalArtistHistoryInNativeApp=async o=>({kind:'artist-history',...o});
             export const loadLocalArtistDetailInNativeApp=async o=>({kind:'artist-detail',...o});
             export const loadLocalAlbumHistoryInNativeApp=async o=>({kind:'album-history',...o});
             export const loadLocalAlbumHistorySummaryInNativeApp=async o=>({kind:'album-history-summary',...o});
             export const loadLocalLibraryGenerationInNativeApp=async ()=>({generation:'local-24'});
             export const loadLocalLibraryMetadataInNativeApp=async o=>({generation:'local-24',rows:[{kind:'metadata',...o}]});
             export const loadLocalLibrarySummaryInNativeApp=async ()=>({library:{tracks:3176,last_added:'2026-11-25',updated_at:'2026-11-26'},sync:[],unmatched:{plays:7,songs:2},rules:{mergeRemaster:true}});
             export const loadLocalUnmatchedInNativeApp=async o=>({rows:[{artist:'In Flames',title:'Moonshield',plays:4,suggestions:[{id:'TR1',title:'Moonshield',artist:'In Flames',album:'The Jester Race'}],...o}]});
             export const loadLocalSongRankingSettingInNativeApp=async trackId=>({track_id:trackId,weight:.75,stop_rating:1,stop_rating_at:'2026-11-25T12:00:00Z',no_rating:0});
             export const loadLocalBonusEventsInNativeApp=async o=>({rows:[{eventId:'bonus-1',trackId:'TR1'}],settings:{intentional_start:true},...o});
             export const loadLocalBonusSettingsInNativeApp=async ()=>({settings:{intentional_start:true,consecutive_replay:false,daily_loyalty:false,discovery_streak:false}});
             export const loadLocalBonusTrackInNativeApp=async (trackId,o)=>({trackId,raw:{plays:1},bonus:{plays:.5},effective:{plays:1.5},events:[],...o});
             export const loadLocalRatingsInNativeApp=async o=>({rows:[{kind:'rating',...o}]});
             export const loadLocalStarUpInputsInNativeApp=async o=>({asOf:o.asOf,rows:globalThis.localStarInputs || []});
             export const loadLocalSettingInNativeApp=async key=>({key,local:true});
             export const loadLocalBoardInNativeApp=async o=>({periods:[{kind:'board',...o}]});
             export const loadLocalArtistPointsInNativeApp=async o=>({kind:'artist-points',...o});
             export const loadLocalArtistsAllTimeInNativeApp=async o=>({kind:'artists-alltime-detail',...o});
             export const loadLocalArtistsWeekInNativeApp=async o=>({kind:'artists-week',...o});
             export const loadLocalNewAdditionsInNativeApp=async o=>({kind:'new-additions',...o});
             export const searchLocalLibraryInNativeApp=async o=>({kind:'library-search',...o});
             export const loadLocalTitleRulesInNativeApp=async ()=>({rules:[{from_key:'time'}]});`,
      }));
    },
  }],
});

const values = new Map();
globalThis.window = {localStorage: {getItem: key => values.get(key) ?? null}};
const moduleUrl = `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`;
const local = await import(moduleUrl);

test('startup skips the legacy aggregate only for a currently verified native mirror', async () => {
  values.set('music-stats:local-mirror-ready:v1', JSON.stringify({schemaVersion:2,lastfmFrom:'2024-12-02'}));
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({
    ok:true,lastfmFrom:'2024-12-02',engineVersion:'native-ranking-sql-v1',
  }));
  globalThis.localStatsNativeStatus={
    mirrorReady:true,rankReady:true,schemaVersion:'2',requiresSnapshot:false,tracks:3176,
    syncCursor:157,manifestChecksum:'snapshot-checksum',lastfmFrom:'2024-12-02',
    rankingEngineVersion:'native-ranking-sql-v1',
  };
  const verified=await import(`${moduleUrl}#startup-verified-native`);
  assert.equal(await verified.hasVerifiedLocalStatsMirror(),true);
  globalThis.localStatsNativeStatus={mirrorReady:false,rankReady:false,schemaVersion:'0',requiresSnapshot:true,tracks:0};
  const stale=await import(`${moduleUrl}#startup-stale-webview-marker`);
  assert.equal(await stale.hasVerifiedLocalStatsMirror(),false,'stale WebView markers cannot hide a missing native DB');
  delete globalThis.localStatsNativeStatus;
  values.clear();
});

test('local ranking reads stay disabled until the native mirror is verified', async () => {
  await assert.rejects(local.readLocalStatsPath('/charts/songs?window=at&asOf=2026-11-26'), /native mirror is not ready/);
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: false, lastfmFrom: '2024-12-02'}));
  await assert.rejects(local.readLocalStatsPath('/charts/albums?asOf=2026-11-26'), /native mirror is not ready/);
});

test('a verified mirror keeps factual SQLite routes available while ranking parity is being rechecked', async () => {
  values.set('music-stats:local-mirror-ready:v1', JSON.stringify({schemaVersion:2,lastfmFrom:'2024-12-02'}));
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({
    ok:true,lastfmFrom:'2024-12-02',engineVersion:'older-ranking-engine',
  }));
  assert.deepEqual(await local.readLocalStatsPath('/recent?limit=25'), {rows:[{kind:'recent',limit:25}],syncCursor:157});
  assert.deepEqual(await local.readLocalStatsPath('/settings/presentation'), {
    settings:{key:'presentation_preferences_v1',local:true},
  });
  const unmatched=await local.readLocalStatsPath('/library/unmatched?limit=50&offset=4');
  assert.equal(unmatched.rows[0].plays,4);
  await assert.rejects(local.readLocalStatsPath('/charts/songs?window=at&asOf=2026-11-26'), /native mirror is not ready/);
  values.delete('music-stats:local-mirror-ready:v1');
});

test('a canonical durable native mirror serves ranking routes without WebView storage or network', async () => {
  values.clear();
  let fetches=0, actions=0;
  globalThis.localStatsNativeStatus={
    mirrorReady:true,rankReady:true,schemaVersion:'2',requiresSnapshot:false,tracks:3176,
    syncCursor:157,manifestChecksum:'snapshot-checksum',lastfmFrom:'2024-12-02',
    rankingEngineVersion:'native-ranking-sql-v1',
  };
  globalThis.localStatsNativeFetch=async()=>{fetches++;throw Error('network must not be used');};
  globalThis.localStatsNativeApply=async()=>{actions++;throw Error('readiness must already be durable');};
  const cold=await import(`${moduleUrl}#durable-native`);
  const result=await cold.readLocalStatsPath('/history/artists?top=25&months=12&asOf=2026-11-26');
  assert.equal(result.kind,'artist-history');
  assert.equal(result.lastfmFrom,'2024-12-02');
  assert.deepEqual({fetches,actions},{fetches:0,actions:0});
  delete globalThis.localStatsNativeStatus;
});

test('a temporary first-install unready status is retried after snapshot completion', async () => {
  values.clear();
  let ready=false,statusReads=0;
  globalThis.localStatsNativeStatus=null;
  const transitioning=await import(`${moduleUrl}#transitioning-native`);
  globalThis.localStatsNativeStatus={mirrorReady:false,schemaVersion:'0',tracks:0,requiresSnapshot:true};
  const originalStatus=globalThis.localStatsNativeStatus;
  Object.defineProperty(globalThis,'localStatsNativeStatus',{configurable:true,get(){
    statusReads++;
    return ready ? {
      mirrorReady:true,rankReady:true,schemaVersion:'2',requiresSnapshot:false,tracks:3176,
      syncCursor:157,manifestChecksum:'snapshot-checksum',lastfmFrom:'2024-12-02',
      rankingEngineVersion:'native-ranking-sql-v1',
    } : originalStatus;
  }});
  await assert.rejects(transitioning.readLocalStatsPath('/history/songs?top=25'),/native mirror is not ready/);
  ready=true;
  assert.equal((await transitioning.readLocalStatsPath('/history/songs?top=25')).kind,'song-history');
  assert.equal(statusReads,2);
  delete globalThis.localStatsNativeStatus;
});

test('an established mirror records a signed cutoff once instead of fetching chart parity', async () => {
  values.clear();
  const body={schemaVersion:2,cursor:157,lastfmFrom:'2024-12-02',tables:[]};
  const checksum=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(body))))]
    .map(byte=>byte.toString(16).padStart(2,'0')).join('');
  let manifestReads=0, readinessWrites=0;
  globalThis.localStatsNativeStatus={
    mirrorReady:true,rankReady:false,schemaVersion:'2',requiresSnapshot:false,tracks:3176,
    syncCursor:157,manifestChecksum:'snapshot-checksum',lastfmFrom:'',rankingEngineVersion:'',
  };
  globalThis.localStatsNativeFetch=async path=>{
    manifestReads++;
    assert.equal(path,'/local-sync/manifest');
    return {...body,checksum};
  };
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async url=>{
    manifestReads++;
    assert.equal(String(url),'https://sync.invalid/local-sync/manifest');
    return Response.json({...body,checksum});
  };
  globalThis.localStatsNativeApply=async(action,payload)=>{
    readinessWrites++;
    assert.equal(action,'readiness');
    assert.equal(payload.cursor,157);
    assert.equal(payload.lastfmFrom,'2024-12-02');
    return {ok:true,rankReady:true};
  };
  const adopted=await import(`${moduleUrl}#adopt-native`);
  const result=await adopted.readLocalStatsPath('/charts/songs?window=at&asOf=2026-11-26');
  assert.equal(result.rows[0].kind,'song');
  assert.deepEqual({manifestReads,readinessWrites},{manifestReads:1,readinessWrites:1});
  delete globalThis.localStatsNativeStatus;
  delete globalThis.localStatsNativeFetch;
  delete globalThis.localStatsNativeApply;
  globalThis.fetch=previousFetch;
});

test('the installed Mac shell enables SQLite while the browser preview leaves it off', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  globalThis.localStatsTestConfig = {BROWSER_PREVIEW: true, IOS_APP: false, MAC_APP: true};
  const mac = await import(`${moduleUrl}#mac`);
  assert.equal((await mac.readLocalStatsPath('/charts/songs?window=at')).rows[0].kind, 'song');
  globalThis.localStatsTestConfig = {BROWSER_PREVIEW: true, IOS_APP: false, MAC_APP: false};
  const preview = await import(`${moduleUrl}#preview`);
  assert.equal(preview.readLocalStatsPath('/charts/songs?window=at'), null);
  delete globalThis.localStatsTestConfig;
});

test('local ranking routes preserve response shape and query inputs', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  const songs = await local.readLocalStatsPath('/charts/songs?window=ft0424&asOf=2026-11-25&limit=7000');
  assert.equal(songs.window, 'ft0424');
  assert.equal(songs.rows[0].kind, 'song');
  assert.equal(songs.rows[0].limit, 5000);
  assert.equal(songs.rows[0].lastfmFrom, '2024-12-02');
  const artists = await local.readLocalStatsPath('/charts/artists?window=at&asOf=2026-11-25&limit=77');
  assert.deepEqual({window: artists.window, kind: artists.rows[0].kind, limit: artists.rows[0].limit}, {window: 'at', kind: 'artist', limit: 77});
  const albums = await local.readLocalStatsPath('/charts/albums?asOf=2026-11-25&limit=88');
  assert.deepEqual({window: albums.window, kind: albums.rows[0].kind, limit: albums.rows[0].limit}, {window: 'at', kind: 'album', limit: 88});
  assert.deepEqual(await local.readLocalStatsPath('/charts/songs?window=15d&asOf=2026-11-25&limit=33'), {
    kind:'song-chart', window:'15d', asOf:'2026-11-25', limit:33,
  });
  assert.deepEqual(await local.readLocalStatsPath('/charts/artists?window=1m&asOf=2026-11-25&limit=44'), {
    kind:'artist-chart', window:'1m', asOf:'2026-11-25', lastfmFrom:'2024-12-02', limit:44,
  });
});

test('period history uses the native chart with the selected period and cutoff', async () => {
  const result = await local.readLocalStatsPath('/history/period?scope=2026-11&kind=monthSongs&sort=hours&limit=25&asOf=2026-11-25');
  assert.deepEqual(result, {
    scope: '2026-11', kind: 'monthSongs', sort: 'hours', limit: 25,
    asOf: '2026-11-25', lastfmFrom: '2024-12-02',
  });
  assert.equal(local.readLocalStatsPath('/history/period?scope=2026-15&kind=monthSongs'), null);
});

test('period album ranking can read more than 100 played songs from the local overview', async () => {
  const result = await local.readLocalStatsPath('/overview?scope=2026&asOf=2026-11-25&limit=5000');
  assert.equal(result.limit, 5000);
});

test('recent and reconciliation reads use the native mirror response shape', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  const recent = await local.readLocalStatsPath('/recent?limit=100&v=reconcile-v3');
  assert.deepEqual(recent, {rows:[{kind:'recent',limit:100}],syncCursor:157});
  const pending = await local.readLocalStatsPath('/plays/reconciliation?v=queue-v1');
  assert.deepEqual(pending, {rows:[{kind:'reconciliation',limit:0}],syncCursor:157});
  assert.deepEqual(await local.readLocalStatsPath('/history/song-ranks?ids=TR1%2CTR2&months=36&asOf=2026-11-25'), {
    kind:'song-rank-history', ids:['TR1','TR2'], months:36, asOf:'2026-11-25', lastfmFrom:'2024-12-02',
  });
});

test('song history and song detail read from the native mirror', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  assert.deepEqual(await local.readLocalStatsPath('/history/songs?top=300&months=18&asOf=2026-11-25'), {
    kind:'song-history', top:300, months:18, asOf:'2026-11-25', lastfmFrom:'2024-12-02',
  });
  assert.deepEqual(await local.readLocalStatsPath('/song/TR%20ONE?asOf=2026-11-25&history=v3'), {
    kind:'song-detail', id:'TR ONE', asOf:'2026-11-25', lastfmFrom:'2024-12-02',
  });
});

test('artist history reads from the native mirror', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  assert.deepEqual(await local.readLocalStatsPath('/history/artists?top=300&months=36&asOf=2026-11-25'), {
    kind:'artist-history', top:300, months:36, asOf:'2026-11-25', lastfmFrom:'2024-12-02',
  });
});

test('artist detail reads from the native mirror', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  assert.deepEqual(await local.readLocalStatsPath('/artist/In%20Flames?asOf=2026-11-25'), {
    kind:'artist-detail', artist:'In Flames', asOf:'2026-11-25', lastfmFrom:'2024-12-02',
  });
});

test('album history reads from the native mirror', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  assert.deepEqual(await local.readLocalStatsPath('/history/albums?artist=In%20Flames&album=The%20Jester%20Race&months=60&asOf=2026-11-25'), {
    kind:'album-history', artist:'In Flames', album:'The Jester Race', months:60,
    asOf:'2026-11-25', lastfmFrom:'2024-12-02',
  });
  assert.deepEqual(await local.readLocalStatsPath('/history/albums-summary?limit=123&v=2&asOf=2026-11-25'), {
    kind:'album-history-summary', asOf:'2026-11-25', lastfmFrom:'2024-12-02', limit:123,
  });
});

test('library metadata and ratings read from the native mirror', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  assert.deepEqual(await local.readLocalStatsPath('/library/generation'), {generation:'local-24'});
  assert.deepEqual(await local.readLocalStatsPath('/library/metadata?offset=2000&limit=500&generation=local-24'), {
    generation:'local-24', rows:[{kind:'metadata',offset:2000,limit:500}],
  });
  assert.deepEqual(await local.readLocalStatsPath('/ratings?asOf=2026-11-25&v=rank-weight-stars-v1'), {
    rows:[{kind:'rating',asOf:'2026-11-25',lastfmFrom:'2024-12-02'}],
  });
});

test('library status and unmatched suggestions use genuine native mirror data', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  assert.deepEqual(await local.readLocalStatsPath('/library'), {
    library:{tracks:3176,last_added:'2026-11-25',updated_at:'2026-11-26'}, sync:[],
    unmatched:{plays:7,songs:2}, rules:{mergeRemaster:true},
  });
  assert.equal(local.readLocalStatsPath('/library?cloudStatus=1'), null,
    'background sync status must bypass SQLite and retain the Worker cadence');
  assert.deepEqual(await local.readLocalStatsPath('/library/unmatched?limit=50&offset=4'), {
    rows:[{artist:'In Flames',title:'Moonshield',plays:4,
      suggestions:[{id:'TR1',title:'Moonshield',artist:'In Flames',album:'The Jester Race'}],limit:50,offset:4}],
  });
});

test('song ranking setting preserves the Worker response contract from native tracks', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  assert.deepEqual(await local.readLocalStatsPath('/settings/song-ranking?track_id=TR%201'), {
    setting:{track_id:'TR 1',weight:.75,stop_rating:1,stop_rating_at:'2026-11-25T12:00:00Z',no_rating:0},
  });
  assert.equal(local.readLocalStatsPath('/settings/song-ranking'), null);
});

test('Star Up computes from SQLite inputs and local rule playlists', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  globalThis.localStarInputs=[{
    track_id:'STAR',apple_pid:'PID-STAR',title:'Star song',artist:'Band',album:'Album',duration_s:600,
    date_added:'2025-01-01',current_stars:3,lastfm_plays:46,lastfm_hours:7.6,baseline_plays:0,
  }];
  globalThis.localStarPlaylist={exportedAt:'2026-11-25T00:00:00Z',playlists:[],tracks:{}};
  const result=await local.readLocalStatsPath('/star-up?basis=marvis-bounded-v2&asOf=2026-11-25');
  assert.equal(result.total,1);
  assert.deepEqual(result.rows.map(row=>[row.track_id,row.target_stars]),[['STAR',4]]);
});

test('synced settings and board read from the native mirror', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  assert.deepEqual(await local.readLocalStatsPath('/settings/presentation'), {
    settings:{key:'presentation_preferences_v1',local:true},
  });
  assert.deepEqual(await local.readLocalStatsPath('/settings/gesture'), {
    settings:{key:'gesture_preferences_v1',local:true},
  });
  assert.deepEqual(await local.readLocalStatsPath('/board?kind=mm&limit=30'), {
    periods:[{kind:'mm',limit:30}],
  });
});

test('artist overview endpoints read from the native mirror', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  assert.deepEqual(await local.readLocalStatsPath('/points/artists?asOf=2026-11-25'), {
    kind:'artist-points', asOf:'2026-11-25', lastfmFrom:'2024-12-02',
  });
  assert.deepEqual(await local.readLocalStatsPath('/artists/alltime?sort=points&limit=123&asOf=2026-11-25'), {
    kind:'artists-alltime-detail', sort:'points', limit:123, asOf:'2026-11-25', lastfmFrom:'2024-12-02',
  });
  assert.deepEqual(await local.readLocalStatsPath('/artists/week?limit=20&asOf=2026-11-25'), {
    kind:'artists-week', limit:20, asOf:'2026-11-25', lastfmFrom:'2024-12-02',
  });
  assert.deepEqual(await local.readLocalStatsPath('/new-additions?scope=2026-11&limit=5000&asOf=2026-11-25'), {
    kind:'new-additions', scope:'2026-11', limit:5000, asOf:'2026-11-25',
  });
  assert.deepEqual(await local.readLocalStatsPath('/library/search?q=In%20Flames&limit=12'), {
    kind:'library-search', q:'In Flames', limit:12, lastfmFrom:'2024-12-02',
  });
  assert.deepEqual(await local.readLocalStatsPath('/library/title-rules'), {rules:[{from_key:'time'}]});
});

test('today headline and day series read from the native mirror', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  assert.deepEqual(await local.readLocalStatsPath('/summary?asOf=2026-11-25'), {
    kind:'summary', asOf:'2026-11-25', lastfmFrom:'2024-12-02',
  });
  assert.deepEqual(await local.readLocalStatsPath('/daily?asOf=2026-11-25'), {
    kind:'daily', asOf:'2026-11-25',
  });
  assert.deepEqual(await local.readLocalStatsPath('/overview?scope=week&asOf=2026-11-25&limit=40'), {
    kind:'overview', scope:'week', asOf:'2026-11-25', lastfmFrom:'2024-12-02', limit:40,
  });
});

test('notification feed reads from the native mirror with pagination', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  const feed = await local.readLocalStatsPath('/notifications?limit=100&before=cursor');
  assert.deepEqual(feed, {
    rows:[{kind:'notification',limit:100,before:'cursor'}], unread:2, next:'next', settings:{songRanks:true},
  });
});

test('release-year chart reads from the native track mirror', async () => {
  values.set('music-stats:local-rank-parity:v1', JSON.stringify({ok: true, lastfmFrom: '2024-12-02'}));
  assert.deepEqual(await local.readLocalStatsPath('/release-years'), {
    rows:[{year:2026,genre:'Metal',songs:3}],
  });
});
