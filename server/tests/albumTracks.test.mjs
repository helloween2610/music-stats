import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const compiled=await build({entryPoints:['src/albumTracks.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {albumTracks}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

test('album opened from an arbitrary song falls back from MusicBrainz to an exact Bandcamp album',async()=>{
  const values=new Map(),calls=[];
  const store={
    async get(key){return values.get(key) ?? null;},
    async put(key,value){values.set(key,value);},
    async acquire(){return true;},
  };
  const fetcher=async(url,options={})=>{
    const value=String(url);calls.push(value);
    if(value.includes('musicbrainz.org/ws/2/release-group/'))return Response.json({count:0,'release-groups':[]});
    if(value.includes('bcsearch_public_api'))return Response.json({auto:{results:[{
      type:'a',id:123,band_id:456,name:'The Record',band_name:'The Band',
      item_url_root:'https://theband.bandcamp.com',item_url_path:'https://theband.bandcamp.com/album/the-record',
    }]}});
    if(value.includes('translate.goog'))return new Response('',{status:404});
    if(value.includes('tralbum_details'))return Response.json({
      id:123,type:'a',title:'The Record',tralbum_artist:'The Band',band:{name:'The Band',band_id:456},
      bandcamp_url:'https://theband.bandcamp.com/album/the-record',
      tracks:[{track_id:1,title:'Opening',band_name:'The Band',track_num:1,duration:181.2},{track_id:2,title:'Finale',band_name:'The Band',track_num:2,duration:242.8}],
    });
    throw new Error('Unexpected request: '+value+' '+String(options.method || 'GET'));
  };
  const result=await albumTracks('The Band','The Record',undefined,store,fetcher);
  assert.equal(result.source,'Bandcamp');
  assert.equal(result.sourceUrl,'https://theband.bandcamp.com/album/the-record');
  assert.deepEqual(result.tracks.map(row=>[row.title,row.trackNumber,row.duration_s]),[['Opening',1,181],['Finale',2,243]]);
  assert.ok(calls.some(url=>url.includes('musicbrainz.org')));
  assert.ok(calls.some(url=>url.includes('bcsearch_public_api')));
});

test('ambiguous Bandcamp matches are rejected',async()=>{
  const store={async get(){return null;},async put(){},async acquire(){return true;}};
  const fetcher=async url=>String(url).includes('musicbrainz.org')
    ? Response.json({count:0,'release-groups':[]})
    : Response.json({auto:{results:[1,2].map(id=>({type:'a',id,band_id:id,name:'Same',band_name:'Band',item_url_root:`https://band${id}.bandcamp.com`,item_url_path:`https://band${id}.bandcamp.com/album/same`}))}});
  assert.equal(await albumTracks('Band','Same',undefined,store,fetcher),null);
});
