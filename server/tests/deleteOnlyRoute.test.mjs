import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {build} from 'esbuild';
const result=await build({stdin:{contents:fs.readFileSync('src/index.ts','utf8')+'\nexport {route, authorized};',resolveDir:process.cwd()+'/src',loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
const {route,authorized}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const env={USER_TOKEN:'test-user',READ_TOKEN:'test-read',DB:{prepare(){throw Error('Unexpected database access');}}};
const request=(action,token='test-user')=>new Request('https://test/plays/reconcile',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({action,playIds:[]})});
test('delete passes disabled reconciliation gate and reaches input validation',async()=>{
 const req=request('delete');assert.equal(authorized(req,env),true);
 const response=await route(req,env,new URL(req.url));assert.equal(response.status,400);
 assert.notEqual((await response.json()).error,'reconciliation_disabled');
});
test('explicit merge and confirm reach validation; read-only token cannot delete',async()=>{
 assert.equal(authorized(request('delete','test-read'),env),false);
 for(const action of ['merge','confirm']){const req=request(action);const response=await route(req,env,new URL(req.url));assert.equal(response.status,400);assert.equal((await response.json()).error,'play_ids_required');}
});
test('Last.fm sync and duplicate review remain disabled',async()=>{
 for(const path of ['/sync','/plays/reconciliation']){const req=new Request('https://test'+path);assert.equal((await route(req,env,new URL(req.url))).status,403);}
});
