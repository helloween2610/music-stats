import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';

const built=await build({stdin:{contents:`export {allTimeSql} from './src/alltime'; export {RATING_SQL} from './src/rating';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
const {allTimeSql,RATING_SQL}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

function fixture(){
  const db=new DatabaseSync(':memory:');
  for(const file of fs.readdirSync('migrations').filter(file=>file.endsWith('.sql')).sort())db.exec(fs.readFileSync('migrations/'+file,'utf8'));
  return db;
}

test('Stop rating captures last_played once and clears when the flag is removed',()=>{
  const db=fixture();
  try{
    db.exec(`INSERT INTO tracks(id,title,comments,last_played) VALUES('TR1','Song','', '2026-08-01T10:00');
      UPDATE tracks SET comments='Stop rating' WHERE id='TR1';`);
    assert.equal(db.prepare("SELECT stop_rating_at FROM tracks WHERE id='TR1'").get().stop_rating_at,'2026-08-01T10:00');
    db.exec("UPDATE tracks SET last_played='2026-09-01T10:00' WHERE id='TR1'");
    assert.equal(db.prepare("SELECT stop_rating_at FROM tracks WHERE id='TR1'").get().stop_rating_at,'2026-08-01T10:00');
    db.exec("UPDATE tracks SET comments='' WHERE id='TR1'");
    assert.equal(db.prepare("SELECT stop_rating_at FROM tracks WHERE id='TR1'").get().stop_rating_at,null);
  }finally{db.close();}
});

test('Stop rating keeps a ranked song but ignores plays after its cutoff',()=>{
  const db=fixture();
  try{
    db.exec(`INSERT INTO tracks(id,title,artist,album_artist,album,genre,duration_s,date_added,comments,my_rating,last_played,plays_to_12_2024,rank_weight_override)
      VALUES('TR1','Frozen','Band','Band','Album','Metal',300,'2025-01-01','Stop rating',80,'2026-08-01T10:00',100,.5);
      INSERT INTO plays(source,play_date,title,artist,track_id) VALUES
      ('lastfm','2026-07-01','Frozen','Band','TR1'),
      ('lastfm','2026-08-01','Frozen','Band','TR1'),
      ('lastfm','2026-09-01','Frozen','Band','TR1');
      INSERT INTO plays(source,played_at,play_date,title,artist,track_id) VALUES
      ('lastfm',CAST(strftime('%s','2026-08-01 09:00:00','-7 hours') AS INTEGER),'2026-08-01','Frozen','Band','TR1'),
      ('lastfm',CAST(strftime('%s','2026-08-01 11:00:00','-7 hours') AS INTEGER),'2026-08-01','Frozen','Band','TR1');`);
    const ranked=db.prepare(allTimeSql('at')+' ORDER BY rank').all('2026-10-30','2024-12-02');
    assert.equal(ranked.length,1);
    assert.equal(ranked[0].track_id,'TR1');
    assert.equal(ranked[0].plays,103);
    const rating=db.prepare(RATING_SQL).get('2026-10-30','2024-12-02');
    assert.equal(rating.plays,103);
    assert.equal(rating.rating,4);
    assert.equal(rating.hours,8.6);
    assert.equal(rating.auto_stars,3);
  }finally{db.close();}
});
