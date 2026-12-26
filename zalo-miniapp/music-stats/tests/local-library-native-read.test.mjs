import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';

test('native transports expose the three local library contracts on iOS and Mac', async () => {
  const [store, ios, mac, bridge, reader] = await Promise.all([
    readFile('ios/App/App/CloudPlayStore.swift', 'utf8'),
    readFile('ios/App/App/LocalMusicServer.swift', 'utf8'),
    readFile('macos/StatsMac/MusicBridge.swift', 'utf8'),
    readFile('src/lib/ios-bridge.ts', 'utf8'),
    readFile('src/lib/local-stats-read.ts', 'utf8'),
  ]);
  assert.match(store, /func localLibrarySummary\(\)/);
  assert.match(store, /func localUnmatched\(limit: Int, offset: Int\)/);
  assert.match(store, /func localSongRankingSetting\(trackID: String\)/);
  for (const source of [ios, mac]) {
    assert.match(source, /action == "library-summary"/);
    assert.match(source, /action == "library-unmatched"/);
    assert.match(source, /action == "song-ranking-setting"/);
  }
  assert.match(bridge, /loadLocalLibrarySummaryInNativeApp/);
  assert.match(bridge, /loadLocalUnmatchedInNativeApp/);
  assert.match(bridge, /loadLocalSongRankingSettingInNativeApp/);
  assert.match(reader, /url\.pathname === '\/library'/);
  assert.match(reader, /url\.pathname === '\/library\/unmatched'/);
  assert.match(reader, /url\.pathname === '\/settings\/song-ranking'/);
});

test('local unmatched SQL counts only genuine unmatched Last.fm rows', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE tracks(id TEXT PRIMARY KEY,title TEXT,artist TEXT,album_artist TEXT,album TEXT,
        date_added TEXT,updated_at TEXT,in_library INTEGER,comments TEXT,rank_weight REAL,
        rank_weight_custom REAL,rank_weight_override REAL,stop_rating_at TEXT,no_rating INTEGER,
        key_title TEXT,key_artist TEXT,key_album_artist TEXT);
      CREATE TABLE plays(play_id TEXT PRIMARY KEY,server_id INTEGER,track_id TEXT,title TEXT,artist TEXT,
        album TEXT,play_date TEXT,deleted_at INTEGER);
      CREATE TABLE play_observations(observation_id TEXT PRIMARY KEY,play_id TEXT,server_play_id INTEGER,
        raw_json TEXT,deleted_at INTEGER);
      CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT);
      INSERT INTO tracks VALUES
        ('TR1','Moonshield','In Flames','In Flames','The Jester Race','2026-01-01','2026-11-26',1,'Stop rating',1,NULL,.75,'2026-11-25T12:00:00Z',0,'moonshield','in flames','in flames'),
        ('TR2','Other','Band','Band','Album','2026-02-01','2026-11-25',0,'0',1,NULL,NULL,NULL,1,'other','band','band');
      INSERT INTO settings VALUES('rules','{"mergeRemaster":false}');
      INSERT INTO plays VALUES
        ('p1',1,NULL,'Moonshield','In Flames','The Jester Race','2026-11-24',NULL),
        ('p2',2,NULL,'Moonshield','In Flames','The Jester Race','2026-11-25',NULL),
        ('p3',3,NULL,'Native only','Band',NULL,'2026-11-25',NULL),
        ('p4',4,'TR1','Moonshield','In Flames','The Jester Race','2026-11-25',NULL);
      INSERT INTO play_observations VALUES
        ('o1','p1',1,'{"source":"lastfm"}',NULL),
        ('o2','p2',2,'{"source":"lastfm"}',NULL),
        ('o3','p3',3,'{"source":"native"}',NULL),
        ('o4','p4',4,'{"source":"lastfm"}',NULL);
    `);
    const condition = `p.deleted_at IS NULL AND p.track_id IS NULL AND EXISTS (
      SELECT 1 FROM play_observations o WHERE o.play_id=p.play_id AND o.deleted_at IS NULL
      AND o.server_play_id=p.server_id AND json_valid(o.raw_json)=1
      AND json_extract(o.raw_json,'$.source')='lastfm')`;
    const summary = db.prepare(`SELECT COUNT(*) plays,
      COUNT(DISTINCT lower(artist) || '|' || lower(title)) songs FROM plays p WHERE ${condition}`).get();
    assert.deepEqual({...summary}, {plays: 2, songs: 1});
    const rows = db.prepare(`SELECT p.artist,p.title,MIN(p.album) album,COUNT(*) plays,MAX(p.play_date) last
      FROM plays p WHERE ${condition} GROUP BY lower(p.artist),lower(p.title)
      ORDER BY plays DESC,last DESC LIMIT ? OFFSET ?`).all(50, 0).map(row => ({...row}));
    assert.deepEqual(rows, [{artist:'In Flames',title:'Moonshield',album:'The Jester Race',plays:2,last:'2026-11-25'}]);
    const library = db.prepare(`SELECT COALESCE(SUM(in_library),0) tracks,MAX(date_added) last_added,
      MAX(updated_at) updated_at FROM tracks`).get();
    assert.deepEqual({...library}, {tracks:1,last_added:'2026-02-01',updated_at:'2026-11-26'});
  } finally { db.close(); }
});

test('local song-ranking row matches the Worker GET envelope fields', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE tracks(id TEXT PRIMARY KEY,comments TEXT,rank_weight REAL,rank_weight_custom REAL,
      rank_weight_override REAL,stop_rating_at TEXT,no_rating INTEGER);
      INSERT INTO tracks VALUES('TR1','Stop rating - favourite',1,NULL,.75,'2026-11-25T12:00:00Z',0);`);
    const setting = db.prepare(`SELECT id track_id,
      COALESCE(rank_weight_override,rank_weight_custom,rank_weight,1) weight,
      comments LIKE '%Stop rating%' stop_rating,stop_rating_at,COALESCE(no_rating,0) no_rating
      FROM tracks WHERE id=?`).get('TR1');
    assert.deepEqual({...setting}, {
      track_id:'TR1',weight:.75,stop_rating:1,stop_rating_at:'2026-11-25T12:00:00Z',no_rating:0,
    });
  } finally { db.close(); }
});

test('native library search preserves canonical membership and effective ranking fields', async () => {
  const source = await readFile('ios/App/App/CloudPlayStore.swift', 'utf8');
  assert.match(source, /t\.apple_pid,t\.in_library/);
  assert.match(source, /COALESCE\(t\.rank_weight_override,t\.rank_weight_custom,t\.rank_weight,1\) rank_weight/);
  assert.match(source, /"apple_pid": row\["apple_pid"\]/);
  assert.match(source, /"in_library": row\["in_library"\]/);

  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE tracks(id TEXT PRIMARY KEY,title TEXT,artist TEXT,album_artist TEXT,album TEXT,
      apple_pid TEXT,in_library INTEGER,comments TEXT,rank_weight REAL,rank_weight_custom REAL,
      rank_weight_override REAL,stop_rating_at TEXT,no_rating INTEGER);
      INSERT INTO tracks VALUES('TR00100','When You''re Not Here','No Clear Mind','No Clear Mind','Mets',
        '7219B948969F33E8',1,'sad',1,NULL,.75,NULL,0);`);
    const row = db.prepare(`SELECT id track_id,title,COALESCE(album_artist,artist,'') artist,album,
      apple_pid,in_library,COALESCE(rank_weight_override,rank_weight_custom,rank_weight,1) rank_weight,
      stop_rating_at,COALESCE(no_rating,0) no_rating,COALESCE(comments,'') comments
      FROM tracks WHERE id=?`).get('TR00100');
    assert.deepEqual({...row}, {
      track_id:'TR00100',title:"When You're Not Here",artist:'No Clear Mind',album:'Mets',
      apple_pid:'7219B948969F33E8',in_library:1,rank_weight:.75,
      stop_rating_at:null,no_rating:0,comments:'sad',
    });
  } finally { db.close(); }
});
