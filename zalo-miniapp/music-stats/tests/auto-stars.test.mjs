import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const built=await build({stdin:{contents:`export {RATING_SQL} from './server/src/rating';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
const {RATING_SQL}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

test('automatic stars use listening, age and duration without Apple ratings',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE tracks(id TEXT,comments TEXT,my_rating INTEGER,duration_s INTEGER,album_artist TEXT,artist TEXT,plays_to_12_2024 INTEGER,date_added TEXT,stop_rating_at TEXT,rank_weight REAL,rank_weight_custom REAL,rank_weight_override REAL);
    CREATE TABLE plays(track_id TEXT,play_date TEXT,played_at INTEGER);
    INSERT INTO tracks(id,comments,my_rating,duration_s,album_artist,artist,plays_to_12_2024,date_added) VALUES
      ('OLD_LONG','',100,3600,NULL,'Band',7,'2025-01-01'),
      ('MID_SHORT','',0,200,NULL,'Band',60,'2026-09-01'),
      ('NEW_LONG','',0,3600,NULL,'Band',3,'2026-10-20'),
      ('SPECIAL','',0,3600,NULL,'Wintersun',10,'2025-01-01'),
      ('STOP','Stop rating',100,3600,NULL,'Band',100,'2025-01-01');`);
  const rows=db.prepare(RATING_SQL).all('2026-10-30','2024-12-01');
  const stars=Object.fromEntries(rows.map(row=>[row.track_id,row.auto_stars]));
  assert.deepEqual(stars,{OLD_LONG:4,MID_SHORT:4,NEW_LONG:3,SPECIAL:4,STOP:5});
  assert.equal(rows.find(row=>row.track_id==='OLD_LONG').auto_stars,4,'Apple 5-star rating must not override automatic 4 stars');
  db.close();
});
