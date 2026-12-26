import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const built=await build({
  entryPoints:['src/lib/play-reconciliation.ts'],bundle:true,write:false,format:'esm',platform:'browser',
  plugins:[{
    name:'reconciliation-fixtures',setup(builder){
      const modules=new Map([
        ['./api',`export const postJson=()=>{throw Error('inject post')}`],
        ['./local-stats-sync',`export const syncLocalStats=()=>{throw Error('inject sync')}`],
      ]);
      builder.onResolve({filter:/^\.\/(api|local-stats-sync)$/},({path})=>({path,namespace:'fixture'}));
      builder.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:modules.get(path),loader:'js'}));
    },
  }],
});
const module=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

test('committed reconciliation forces its authoritative delta before reporting local application',async()=>{
  const calls=[];
  const result=await module.reconcilePlayRecords('merge',[12,11,12],{
    commandId:()=> 'reconcile:test-merge',
    post:async(path,body,options)=>{
      calls.push({path,body,options});
      return {status:200,data:{ok:true,action:'merge',keptPlayId:11,removedPlayId:12,syncCursor:44},code:''};
    },
    sync:async force=>({ok:true,mode:'delta',cursor:44,imported:2,force}),
  });
  assert.equal(result.ok,true);
  assert.equal(result.state,'success');
  assert.equal(result.localApplied,true);
  assert.deepEqual(calls[0].body,{action:'merge',playIds:[11,12],commandId:'reconcile:test-merge'});
  assert.equal(calls[0].options.timeoutMs,8000);
});

test('ambiguous transport retries the same command and never labels a committed ACK failed when local sync is delayed',async()=>{
  const commandIds=[];let posts=0;
  const result=await module.reconcilePlayRecords('delete',[21],{
    commandId:()=> 'reconcile:test-delete',
    post:async(_path,body)=>{
      commandIds.push(body.commandId);
      if(++posts===1)return {status:'timeout',data:null,code:''};
      return {status:200,data:{ok:true,action:'delete',deleted:1,playIds:[21],syncCursor:90,replayed:true},code:''};
    },
    sync:async()=>({ok:false,mode:'error',error:'offline'}),
  });
  assert.equal(result.ok,true);
  assert.equal(result.localApplied,false);
  assert.deepEqual(commandIds,['reconcile:test-delete','reconcile:test-delete']);
});

test('genuine server failure does not mutate or sync the local mirror',async()=>{
  let syncs=0;
  const result=await module.reconcilePlayRecords('confirm',[31],{
    commandId:()=> 'reconcile:test-error',
    post:async()=>({status:400,data:{error:'unsupported_play_source'},code:'unsupported_play_source'}),
    sync:async()=>{syncs++;return {ok:true,mode:'current',cursor:1,imported:0};},
  });
  assert.equal(result.ok,false);
  assert.equal(result.state,'definite_failure');
  assert.equal(result.uncertain,false);
  assert.equal(result.code,'unsupported_play_source');
  assert.equal(syncs,0);
});

test('two lost responses remain uncertain and perform one authoritative delta check',async()=>{
  let posts=0,syncs=0;
  const result=await module.reconcilePlayRecords('merge',[41,42],{
    commandId:()=> 'reconcile:test-uncertain',
    post:async()=>{posts++;return {status:'timeout',data:null,code:''};},
    sync:async()=>{syncs++;return {ok:true,mode:'delta',cursor:100,imported:2};},
  });
  assert.equal(result.ok,false);
  assert.equal(result.state,'uncertain');
  assert.equal(result.uncertain,true);
  assert.equal(posts,2);
  assert.equal(syncs,1);
});
