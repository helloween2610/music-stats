import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const compiled=await build({entryPoints:['src/schedule.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {isSyncHour}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));

const utcForVietnamHour=hour=>new Date(Date.UTC(2026,10,25,(hour+17)%24,0,0));

test('Last.fm fallback sync runs four times per Vietnam day',()=>{
  for(let hour=0;hour<24;hour++) {
    assert.equal(isSyncHour(utcForVietnamHour(hour)),[0,6,12,18].includes(hour),`VN hour ${hour}`);
  }
});
