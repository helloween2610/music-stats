import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transform} from 'esbuild';
const {code}=await transform(readFileSync('src/lib/repeat-choice.ts','utf8'),{loader:'ts',format:'esm'});
const {nextRepeatChoice,repeatChoiceLabel}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
test('tap cycles three supported choices without an off/activation step',()=>{
 let choice='all';const seen=[];
 for(let i=0;i<3;i++){choice=nextRepeatChoice(choice,true);seen.push(choice);}
 assert.deepEqual(seen,['one','stop-after-current','all']);
 assert.equal(repeatChoiceLabel('stop-after-current'),'Hết bài thì dừng');
});
test('platforms without native support cannot select stop-after-current',()=>{
 assert.equal(nextRepeatChoice('one',false),'all');
 assert.equal(nextRepeatChoice('stop-after-current',false),'all');
});
