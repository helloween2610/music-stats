import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
const built=await build({stdin:{contents:"export {generateArtistCover,artistCoverImage,playlistCoverFallbackPrompt} from './src/playlistCoverGeneration';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('generated artist cover saves artwork, survives read-back, and provider errors preserve prior cover',async()=>{
 const db=new DatabaseSync(':memory:');const originalFetch=globalThis.fetch;
 db.exec(`CREATE TABLE tracks(id TEXT,title TEXT,artist TEXT,album_artist TEXT,album TEXT,year INTEGER,genre TEXT);
 CREATE TABLE artwork(kind TEXT,key TEXT,url TEXT,source TEXT,fetched_at TEXT,PRIMARY KEY(kind,key));
 CREATE TABLE playlist_custom_covers(playlist_key TEXT,prompt TEXT,updated_at TEXT);
 INSERT INTO tracks VALUES('one','Song','Artist','Artist','Album',2020,'Metal');`);
 db.exec(fs.readFileSync('migrations/0058_artist_cover_images.sql','utf8'));
 const wrap=(sql,values=[])=>{const args=[];const q=sql.replace(/\?(\d+)/g,(_,i)=>{args.push(values[Number(i)-1]);return '?';});const params=args.length?args:values;return {bind(...v){return wrap(sql,v);},async all(){return {results:db.prepare(q).all(...params)};},async first(){return db.prepare(q).get(...params);},async run(){db.prepare(q).run(...params);return {results:[]};}};};
 const env={DB:{prepare:wrap,async batch(statements){return Promise.all(statements.map(s=>s.run()));}},OPENROUTER_API_KEY:'test'};
 try{
  let imagePrompt='';globalThis.fetch=async(url,options)=>{
   if(String(url).endsWith('chat/completions'))return Response.json({choices:[{message:{content:'A symbolic musical landscape.'}}]});
   imagePrompt=JSON.parse(options.body).prompt;
   return Response.json({data:[{b64_json:Buffer.from('test-image').toString('base64'),media_type:'image/jpeg'}]});
  };
  const saved=await api.generateArtistCover(env,'Artist','https://example.com');assert.equal(saved.ok,true);
  assert.match(imagePrompt,/symbolic artist avatar/);assert.match(imagePrompt,/small circular crop/);
  assert.equal(db.prepare("SELECT source FROM artwork WHERE kind='artist'").get().source,'generated');
  const response=await api.artistCoverImage(env,saved.url.split('/').at(-1));assert.equal(await response.text(),'test-image');
  globalThis.fetch=async()=>Response.json({error:{message:'Insufficient credits'}},{status:402});
  const failed=await api.generateArtistCover(env,'Artist','https://example.com');assert.equal(failed.error,'openrouter_credit_required');
  assert.equal(db.prepare("SELECT url FROM artwork WHERE kind='artist'").get().url,saved.url);
  assert.equal((await api.generateArtistCover(env,'','https://example.com')).status,400);
 }finally{globalThis.fetch=originalFetch;db.close();}
});
