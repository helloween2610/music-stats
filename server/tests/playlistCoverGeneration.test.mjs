import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';

const compiled=await build({entryPoints:['src/playlistCoverGeneration.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const mod=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

function databaseEnv(){
  const db=new DatabaseSync(':memory:');
  db.exec(fs.readFileSync('migrations/0042_playlist_custom_covers.sql','utf8'));
  const wrap=(sql,args=[])=>({
    bind(...values){return wrap(sql,values);},
    async run(){db.prepare(sql).run(...args);return {success:true};},
    async all(){return {results:db.prepare(sql).all(...args)};},
    async first(){return db.prepare(sql).get(...args)??null;},
  });
  return {db,env:{DB:{prepare(sql){return wrap(sql);}}}};
}

test('playlist evidence is bounded and produces the house-style fallback prompt',()=>{
  const input=mod.cleanPlaylistCoverInput({playlistName:'  DragonForce Plt  ',trackCount:14,artists:['DragonForce'],albums:['Valley of the Damned'],tracks:[{title:'Starfire',artist:'DragonForce',album:'Valley of the Damned',year:2003}]});
  assert.equal(input.playlistName,'DragonForce Plt');
  assert.equal(input.tracks[0].year,'2003');
  const prompt=mod.playlistCoverFallbackPrompt(input);
  assert.match(prompt,/Square, full-bleed, text-free/);
  assert.match(prompt,/DragonForce Plt/);
  assert.match(prompt,/never default to darkness/);
  assert.doesNotMatch(prompt,/central silhouette/);
  assert.match(prompt,/Musical fit takes priority over novelty/);
  assert.doesNotMatch(prompt,/Use this composition family:/);
  assert.match(prompt,/No text, letters, numbers/);
});

test('OpenRouter prompt and image responses are combined without exposing the key',async()=>{
  const original=globalThis.fetch,calls=[];
  globalThis.fetch=async(url,options)=>{
    calls.push({url:String(url),options});
    if(String(url).endsWith('/chat/completions'))return new Response(JSON.stringify({choices:[{message:{content:'Square cinematic frozen citadel, text-free, painterly realism.'}}]}),{status:200,headers:{'content-type':'application/json'}});
    return new Response(JSON.stringify({data:[{b64_json:'aGVsbG8=',media_type:'image/png'}],usage:{cost:.031}}),{status:200,headers:{'content-type':'application/json'}});
  };
  try{
    const result=await mod.generatePlaylistCover({OPENROUTER_API_KEY:'secret',DB:{}},{playlistName:'DragonForce Plt',trackCount:1,artists:['DragonForce'],albums:[],tracks:[]});
    assert.equal(result.ok,true);
    assert.equal(result.image,'data:image/png;base64,aGVsbG8=');
    assert.equal(result.costUsd,.031);
    assert.deepEqual(calls.map(call=>call.url),['https://openrouter.ai/api/v1/chat/completions','https://openrouter.ai/api/v1/images']);
    assert.ok(calls.every(call=>call.options.headers.Authorization==='Bearer secret'));
    const imageBody=JSON.parse(calls[1].options.body);
    assert.equal(imageBody.model,'openai/gpt-image-2.6-flare');
    assert.match(imageBody.prompt,/Square cinematic frozen citadel/);
    assert.doesNotMatch(imageBody.prompt,/Use this composition family:/);
    assert.match(imageBody.prompt,/Musical fit takes priority over novelty/);
    assert.deepEqual({...imageBody,prompt:'<checked>'},{model:'openai/gpt-image-2.6-flare',prompt:'<checked>',aspect_ratio:'1:1',n:1,output_format:'jpeg',output_compression:82,quality:'high'});
  }finally{globalThis.fetch=original;}
});

test('compressed cover persists and can be listed and served',async()=>{
  const {db,env}=databaseEnv();
  try{
    const saved=await mod.savePlaylistCover(env,{playlistName:'DragonForce Plt',image:'data:image/jpeg;base64,'+Buffer.from('jpeg').toString('base64'),prompt:'A valid original cover prompt',promptModel:'openai/gpt-5.2',imageModel:'openai/gpt-image-2.6-flare',costUsd:.02});
    assert.equal(saved.ok,true);
    assert.match(saved.updatedAt,/^\d{4}-\d{2}-\d{2}T/);
    assert.equal((await mod.listPlaylistCovers(env)).rows[0].name,'DragonForce Plt');
    const image=await mod.playlistCoverImage(env,'dragonforce plt');
    assert.equal(image.status,200);
    assert.equal(image.headers.get('content-type'),'image/jpeg');
    assert.equal(Buffer.from(await image.arrayBuffer()).toString(),'jpeg');
  }finally{db.close();}
});

test('generation can persist server-side and return only lightweight metadata',async()=>{
  const {db,env}=databaseEnv(),original=globalThis.fetch;
  globalThis.fetch=async(url)=>String(url).endsWith('/chat/completions')
    ? new Response(JSON.stringify({choices:[{message:{content:'A bright, wind-swept summer landscape with luminous color.'}}]}),{status:200})
    : new Response(JSON.stringify({data:[{b64_json:Buffer.from('jpeg').toString('base64'),media_type:'image/jpeg'}],usage:{cost:.02}}),{status:200});
  try{
    const result=await mod.generateAndSavePlaylistCover({...env,OPENROUTER_API_KEY:'secret'},{playlistName:'07.1 Dance',trackCount:2,artists:['Artist'],albums:[],tracks:[]});
    assert.equal(result.ok,true);
    assert.equal(result.key,'07 1 dance');
    assert.equal('image' in result,false);
    assert.equal((await mod.listPlaylistCovers(env)).rows[0].name,'07.1 Dance');
  }finally{globalThis.fetch=original;db.close();}
});

test('new prompts receive recent cover directions as anti-repeat evidence',async()=>{
  const {db,env}=databaseEnv(),original=globalThis.fetch;
  await mod.savePlaylistCover(env,{playlistName:'Recent Cover',image:'data:image/jpeg;base64,'+Buffer.from('jpeg').toString('base64'),prompt:'A lone cloaked figure beneath an enormous moon.',promptModel:'test',imageModel:'test'});
  let promptRequest='';
  globalThis.fetch=async(url,options)=>{
    if(String(url).endsWith('/chat/completions')){
      promptRequest=JSON.parse(options.body).messages[1].content;
      return Response.json({choices:[{message:{content:'An abstract field of luminous glass fragments.'}}]});
    }
    return Response.json({data:[{b64_json:'eA==',media_type:'image/png'}]});
  };
  try{
    const result=await mod.generatePlaylistCover({...env,OPENROUTER_API_KEY:'secret'},{playlistName:'New Cover',trackCount:1,artists:['Artist'],albums:[],tracks:[]});
    assert.equal(result.ok,true);
    assert.match(promptRequest,/Recent covers used these directions/);
    assert.match(promptRequest,/lone cloaked figure beneath an enormous moon/);
  }finally{globalThis.fetch=original;db.close();}
});

test('one image serves every song on the selected album and regeneration preserves its image path',async t=>{
  const {db,env}=databaseEnv();t.after(()=>db.close());
  for(const file of ['0001_init.sql','0007_artwork.sql','0045_album_cover_images.sql'])
    db.exec(fs.readFileSync('migrations/'+file,'utf8'));
  const add=db.prepare('INSERT INTO tracks(id,title,artist,album_artist,album) VALUES(?,?,?,?,?)');
  add.run('a','One','Guest','Band','Record');add.run('b','Two','Band',null,'Record');
  add.run('c','Three','Other','Other','Record');
  env.DB.batch=async statements=>Promise.all(statements.map(s=>s.all()));
  let images=0;
  t.mock.method(globalThis,'fetch',async url=>{
    if(String(url).endsWith('/images')){
      images++;
      return Response.json({data:[{media_type:'image/jpeg',b64_json:Buffer.from('cover'+images).toString('base64')}]});
    }
    return Response.json({choices:[{message:{content:'An original scene.'}}]});
  });
  const generate=()=>mod.generateAlbumCover({...env,OPENROUTER_API_KEY:'test'},'Band','Record','https://stats.test');
  const first=await generate();
  assert.deepEqual(first.trackIds,['a','b']);assert.equal(images,1);
  const second=await generate();
  assert.equal(new URL(first.url).pathname,new URL(second.url).pathname);
  assert.notEqual(first.url,second.url);
  assert.equal(db.prepare('SELECT count(*) n FROM album_cover_images').get().n,1);
  assert.equal(db.prepare('SELECT url FROM artwork').get().url,second.url);
  const response=await mod.albumCoverImage(env,new URL(second.url).pathname.split('/').pop());
  assert.equal(response.headers.get('content-type'),'image/jpeg');assert.equal(await response.text(),'cover2');
});

test('album generation keeps exact artist and title with logo preference even on prompt fallback',async()=>{
  const previous=globalThis.fetch;
  let imagePrompt='';
  globalThis.fetch=async(url,options)=>{
    if(String(url).endsWith('chat/completions'))return Response.json({error:{message:'offline'}},{status:503});
    imagePrompt=JSON.parse(options.body).prompt;
    return Response.json({data:[{b64_json:'eA==',media_type:'image/png'}]});
  };
  try{
    const result=await mod.generatePlaylistCover({OPENROUTER_API_KEY:'test'},{playlistName:'The Divine Conspiracy',artists:['Epica'],albums:[],tracks:[]},'album');
    assert.equal(result.ok,true);
    assert.match(imagePrompt,/authentic recognizable logo/);
    assert.match(imagePrompt,/"Epica"/);
    assert.match(imagePrompt,/"The Divine Conspiracy"/);
    assert.doesNotMatch(imagePrompt,/text-free|No text, letters/);
  }finally{globalThis.fetch=previous;}
});

 test('playlist name and musical evidence have equal weight in composed and fallback prompts',async()=>{
  const original=globalThis.fetch;let imagePrompt='';
  globalThis.fetch=async(url,options)=>{
    if(String(url).endsWith('/chat/completions'))return Response.json({choices:[{message:{content:'A painterly dance scene.'}}]});
    imagePrompt=JSON.parse(options.body).prompt;return Response.json({data:[{b64_json:'eA==',media_type:'image/png'}]});
  };
  try{
    const input={playlistName:'07.1 Dance',artists:['Metal band'],albums:['Castle'],tracks:[],trackCount:1};
    await mod.generatePlaylistCover({OPENROUTER_API_KEY:'test',DB:{}},input);
    for(const prompt of [imagePrompt,mod.playlistCoverFallbackPrompt(input)]){
      assert.match(prompt,/equal weight \(50\/50 creative guidance\).*07.1 Dance/);
      assert.doesNotMatch(prompt,/primary visual theme/);
      assert.match(prompt,/give human subjects no preference/);
      assert.match(prompt,/without assuming a human protagonist/);
      assert.match(prompt,/avoidance evidence only/);
    }
  }finally{globalThis.fetch=original;}
});

test('Plt and SPl prefer people while ordinary playlists remain neutral',()=>{
 for(const playlistName of ['Kalmah Plt','Example SPl','example plt']){
  const prompt=mod.playlistCoverFallbackPrompt({playlistName,trackCount:0,artists:[],albums:[],tracks:[]});
  assert.match(prompt,/prefer a human protagonist/);assert.doesNotMatch(prompt,/give human subjects no preference/);
 }
 const prompt=mod.playlistCoverFallbackPrompt({playlistName:'08.1 High',trackCount:0,artists:[],albums:[],tracks:[]});
 assert.match(prompt,/give human subjects no preference/);
});
