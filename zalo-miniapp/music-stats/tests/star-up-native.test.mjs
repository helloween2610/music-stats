import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';

test('the native serializer converts MediaPlayer stars to the library 100-point scale',()=>{
  const source=readFileSync('ios/App/App/PebbleMusicBridge.swift','utf8');
  const helper=source.match(/static func libraryRatingValue\(_ stars: Int\) -> Int\? \{[\s\S]*?\n    \}/)?.[0];
  assert.ok(helper,'native rating conversion is available');
  assert.match(source,/my_rating: Self\.libraryRatingValue\(item\.rating\)/);
  const output=execFileSync('xcrun',['swift','-'],{encoding:'utf8',input:helper.replace('static func','func')+`
    print([0,1,2,3,4,5].map { libraryRatingValue($0) ?? 0 }.map(String.init).joined(separator: ","))
  `});
  assert.equal(output.trim(),'0,20,40,60,80,100');
});

const compiled=await build({
  stdin:{contents:`export {buildVM} from './src/vm'; export {BASE} from './src/state'; export {invalidate} from './src/lib/api';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'native-rating-snapshot',setup(build){
    build.onResolve({filter:/(^|\/)local-library$/},()=>({path:'local-library',namespace:'rating-fixture'}));
    build.onLoad({filter:/.*/,namespace:'rating-fixture'},()=>({contents:`
      export const getLocalLibrary=()=>globalThis.starBootstrap || globalThis.starNative || [];
      export const getNativeLibrarySnapshot=()=>globalThis.starNative;
      export const refreshLocalLibrary=async()=>[];
      export const trackCloudItemState=()=>undefined;
      export const reconcileLocalLibraryMetadata=(rows=[])=>rows;
      export const nativeLibraryTrackMatcher=(rows=[])=>track=>{
        const text=value=>String(value||'').trim().toLowerCase();
        const pid=value=>String(value||'').replace(/^0+/,'').toUpperCase();
        const targetPid=pid(track?.apple_pid||track?.persistentId||track?.applePid);
        const matches=rows.filter(row=>
          (targetPid&&pid(row.apple_pid||row.persistentId)===targetPid)
          || text(row.artist)===text(track?.artist||track?.album_artist)&&text(row.album)===text(track?.album)&&text(row.title)===text(track?.title));
        return matches.length===1?matches[0]:undefined;
      };
    `}));
  }}],
});
globalThis.window={setTimeout:()=>0,clearTimeout:()=>{},location:{pathname:'/',search:''},localStorage:{getItem:()=>null,setItem:()=>{}}};
const app=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

const reported=[
  ['TR02609','If I Should Die 1.2','Prokopton','2BBB4D8CA87C1C34'],
  ['TR02619','A Dream Of Wilderness 1.1','A Dream of Wilderness','5ABC55ED1BFD8749'],
  ['TR02603','The Sovereign','Prokopton','6E69495A3F90A86A'],
  ['TR02615','Roots and Leaves','A Dream of Wilderness','2A45556A12F7020A'],
];
const candidate=(id,title,album,current=0,target=5)=>({track_id:id,title,artist:'Aephanemer',album,duration_s:420,date_added:'2025-01-01',current_stars:current,target_stars:target,lastfm_plays:126,lastfm_hours:12});
const context=()=>{
  const p={...app.BASE,trendFocus:'Star'};
  return {p,screen:'trend',id:null,set:fn=>Object.assign(p,fn(p)),go:()=>{},goTab:()=>{},later:()=>{},ptoast:()=>{}};
};
function responses(candidates,metadata,ratings=[]){
  globalThis.fetch=async url=>{
    const path=new URL(url).pathname;
    if(path==='/star-up')return Response.json({asOf:'2026-10-30',total:candidates.length,rows:candidates});
    if(path==='/ratings')return Response.json({rows:ratings});
    if(path==='/library/generation')return Response.json({generation:'0'});
    if(path==='/library/metadata')return Response.json({generation:'0',rows:metadata});
    if(path==='/artwork')return Response.json({artists:{},tracks:{},albums:{}});
    if(path==='/overview')return Response.json({totals:{plays:0,songs:0,artists:0,albums:0,genres:0},months:[],monthArtists:[],artists:[],songs:[],albums:[],genres:[],byDay:[],byWeekday:[],byHour:[]});
    return Response.json({periods:[],rows:[],rising:[]});
  };
}
async function settle(c){
  for(let i=0;i<6;i++){app.buildVM(c);await new Promise(setImmediate);}
  return app.buildVM(c);
}

test('live iPhone ratings remove the reported 5-star songs, use stable IDs, and reconcile saved views',async()=>{
  app.invalidate(()=>true);
  globalThis.starBootstrap=undefined;
  globalThis.starNative=reported.map(([id,title,album,pid])=>({id:pid,title,artist:'Aephanemer',album,apple_pid:pid,my_rating:100}));
  globalThis.starNative.push(
    {id:'NEEDS',title:'Needs another star',artist:'Aephanemer',album:'Album',my_rating:40},
    {id:'UNRATED',title:'Unrated now',artist:'Aephanemer',album:'Album'},
    {id:'AA',apple_pid:'AA',title:'Renamed song',artist:'Aephanemer',album:'Native album',my_rating:100},
    {id:'BB',apple_pid:'BB',title:'Renamed song',artist:'Aephanemer',album:'Other album',my_rating:20},
  );
  const candidates=[...reported.map(([id,title,album])=>candidate(id,title,album)),
    candidate('NEEDS','Needs another star','Album',0,3),candidate('UNRATED','Unrated now','Album',3,4),
    candidate('DUP','Old title','Server album')];
  const metadata=[...reported.map(([id,title,album,pid])=>({id,title,album,artist:'Aephanemer',apple_pid:pid,my_rating:5})),
    {id:'DUP',title:'Old title',album:'Server album',artist:'Aephanemer',apple_pid:'00000000000000AA',my_rating:5}];
  responses(candidates,metadata);
  const c=context(), vm=await settle(c);
  assert.equal(vm.unavailable,undefined);
  assert.deepEqual(vm.starUpRows.map(r=>[r.tid,r.currentStars,r.targetStars]),[['NEEDS',2,3],['UNRATED',0,4]]);
  assert.equal(vm.starUpCount,2);

  globalThis.starNative.find(row=>row.id==='NEEDS').my_rating=100;
  app.invalidate(()=>true);
  globalThis.fetch=async()=>{throw Error('offline');};
  const saved=await settle(c);
  assert.deepEqual(saved.starUpRows.map(r=>r.tid),['UNRATED']);
  assert.equal(saved.starUpCount,1);
});

test('bootstrap metadata without a live native snapshot does not erase a known server rating',async()=>{
  app.invalidate(()=>true);
  globalThis.starNative=undefined;
  globalThis.starBootstrap=[{id:'BOOT',title:'Bootstrap song',artist:'Aephanemer',album:'Album'}];
  responses([candidate('BOOT','Bootstrap song','Album',4,5)],[]);
  const vm=await settle(context());
  assert.equal(vm.starUpRows[0].currentStars,4);
});

test('Star Up title keeps the weighted effective tone while its metric keeps Apple current and proposed stars',async()=>{
  app.invalidate(()=>true);
  globalThis.starBootstrap=undefined;
  globalThis.starNative=[{
    id:'TR02613',title:'Of Volition',artist:'Aephanemer',album:'A Dream of Wilderness',
    apple_pid:'OFVOLITION',my_rating:60,
  }];
  const metadata=[{
    id:'TR02613',title:'Of Volition',artist:'Aephanemer',album:'A Dream of Wilderness',
    apple_pid:'OFVOLITION',my_rating:60,rank_weight:.5,
  }];
  responses(
    [candidate('TR02613','Of Volition','A Dream of Wilderness',3,4)],
    metadata,
    [{track_id:'TR02613',auto_stars:2}],
  );
  const vm=await settle(context());
  assert.deepEqual(
    [vm.starUpRows[0].currentStars,vm.starUpRows[0].targetStars,vm.starUpRows[0].titleTone],
    [3,4,'white'],
  );
});

test('star suggestions start at two stars and keep the visible count in sync',async()=>{
  app.invalidate(()=>true);
  globalThis.starNative=undefined;
  globalThis.starBootstrap=undefined;
  responses([
    candidate('ONE','Only one star','Album',0,1),
    candidate('TWO','Two stars','Album',0,2),
    candidate('STEP','One to two','Album',1,2),
    candidate('THREE','Three stars','Album',0,3),
  ],[]);
  const vm=await settle(context());
  assert.deepEqual(vm.starUpRows.map(row=>row.tid),['TWO','STEP','THREE']);
  assert.equal(vm.starUpCount,3);
});

test('Rise removes reduced-weight tracks after live metadata reconciliation',async()=>{
 app.invalidate(()=>true);globalThis.starBootstrap=undefined;globalThis.starNative=[];
 const metadata=[{id:'REDUCED',title:'Reduced',artist:'Aephanemer',album:'Album',rank_weight:.75,my_rating:40},{id:'NORMAL',title:'Normal',artist:'Aephanemer',album:'Album',rank_weight:1,my_rating:40}];
 globalThis.starNative=metadata;
 responses([candidate('REDUCED','Reduced','Album',2,4),candidate('NORMAL','Normal','Album',2,4)],metadata);
 const vm=await settle(context());assert.deepEqual(vm.starUpRows.map(row=>row.tid),['NORMAL']);assert.equal(vm.starUpCount,1);
});
