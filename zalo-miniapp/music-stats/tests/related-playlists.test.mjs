import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const b=await build({entryPoints:['src/lib/related-playlists.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {relatedPlaylists}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
test('related playlists require at least five songs; uncovered matches precede covered random fillers',()=>{
 const current={id:'current',name:'Current',items:['song']};
 const related={id:'related',name:'Related without cover',items:['song','r2','r3','r4','r5']};
 const others=Array.from({length:20},(_,i)=>({id:String(i),name:String(i),items:['x','y','z','w','v']}));
 const blocked=['M_Lacrimosa','N_Ballads','A_Recommend albums','Test'].map((name,i)=>({id:'blocked'+i,name,items:['song','x','y','z','w']}));
 const short=[0,1,2,3,4].flatMap(n=>[
  {id:'short-related'+n,name:'Short related',items:['song','r2','r3','r4'].slice(0,n)},
  {id:'short-filler'+n,name:'Short filler',items:['x','y','z','w'].slice(0,n)},
 ]);
 const data={playlists:[current,...short,...others,related,others[0],...blocked],tracks:{song:{artist:'Artist'}}};
 const eligible=p=>p.id!=='0',cover=p=>(/^\d+$/.test(p.id)&&p.id!=='1')||p.id.startsWith('short-filler');
 const result=relatedPlaylists(current,data,eligible,cover);
 assert.ok(result.every(p=>!p.id.startsWith('blocked')));
 assert.ok(result.every(p=>p.items.length>=5));
 assert.equal(result.length,12);assert.equal(result[0].id,'related');
 assert.equal(new Set(result.map(p=>p.id)).size,12);
 assert.ok(result.slice(1).every(p=>eligible(p)&&cover(p)&&p.id!=='current'));
 assert.deepEqual(relatedPlaylists(current,data,eligible,cover),result);
 assert.deepEqual(relatedPlaylists(current,{...data,playlists:[current,related]},eligible,cover),[related]);
 assert.deepEqual(relatedPlaylists(current,data,()=>false,cover),[]);
});
test('mobile entity sections contain matching songs only and never fill empty slots',()=>{
 const seed={id:'',name:'Album',items:['a']};
 const exact={id:'yes',name:'Contains album',items:['a','1','2','3','4']};
 const sameArtist={id:'other',name:'Other album',items:['b','1','2','3','4']};
 const unrelated={id:'filler',name:'Has cover',items:['c','1','2','3','4']};
 const data={playlists:[exact,sameArtist,unrelated],tracks:{a:{artist:'A'},b:{artist:'A'},c:{artist:'B'}}};
 assert.deepEqual(relatedPlaylists(seed,data,()=>true,()=>true,{fillers:false,songsOnly:true}),[exact]);
 assert.deepEqual(relatedPlaylists({...seed,items:[]},data,()=>true,()=>true,{fillers:false,songsOnly:true}),[]);
 assert.deepEqual(relatedPlaylists(seed,data,()=>true,()=>true,{fillers:false}),[exact,sameArtist]);
});
