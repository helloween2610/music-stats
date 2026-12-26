import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const compiled = await build({entryPoints:['src/lib/audio-meter-clock.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {playerSampleDuration,waveformPointPercent,meterSampleElapsed} = await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
test('fractional duration does not make the progress reach the end early',()=>{
 const duration=playerSampleDuration({duration:275,durationPrecise:275.92});
 assert.equal(duration,275.92);
 assert.ok(275/duration<1);
 assert.equal(playerSampleDuration({duration:275}),275);
 assert.equal(playerSampleDuration({duration:275,durationPrecise:NaN}),275);
});
test('peaks are centered on their decoded audio intervals',()=>{
 for(let i=0;i<384;i++) assert.ok(Math.abs(waveformPointPercent(i,384)/100*275.92-(i+.5)*275.92/384)<1e-10);
 assert.equal(waveformPointPercent(0,1),50);
});
test('precise VU clock still preserves elapsed time and transit compensation',()=>{
 assert.equal(meterSampleElapsed({elapsed:10,elapsedPrecise:10.25,sampledAt:100,playing:true},100.125),10.375);
 assert.equal(meterSampleElapsed({elapsed:10,elapsedPrecise:10.25,sampledAt:100,playing:false},100.125),10.25);
});
test('player state normalization loads its timing helpers and preserves the active song',async()=>{
 const {readFileSync}=await import('node:fs');
 const ts=(await import('typescript')).default;
 const source=readFileSync('src/lib/native-player.ts','utf8');
 const parsed=ts.createSourceFile('native-player.ts',source,ts.ScriptTarget.Latest,true);
 const nodes=parsed.statements.filter(node=>
   ts.isImportDeclaration(node)&&node.moduleSpecifier.text==='./audio-meter-clock'
   ||ts.isFunctionDeclaration(node)&&node.name?.text==='stabilizeNativeElapsed');
 const contents=nodes.map(node=>node.getText(parsed)).join('\n')+'\nexport {stabilizeNativeElapsed};';
 const bundle=await build({stdin:{contents,resolveDir:process.cwd()+'/src/lib',loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
 const {stabilizeNativeElapsed}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
 const state={nowPlaying:{title:'Stand Ablaze',duration:275,durationPrecise:275.92,elapsed:10,elapsedPrecise:10.25,playing:false},queue:[]};
 const result=stabilizeNativeElapsed(null,state);
 assert.equal(result.nowPlaying.title,'Stand Ablaze');
 assert.equal(result.nowPlaying.duration,275.92);
 assert.equal(result.nowPlaying.elapsed,10.25);
 assert.equal(stabilizeNativeElapsed(state,null),null);
});
test('continuous progress follows fractional native time without adding time twice',async()=>{
 const {continuousProgressElapsed}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
 assert.equal(continuousProgressElapsed(10,1000,1500,275,10.125),10.125);
 assert.equal(continuousProgressElapsed(10,1000,1500,275,null),10.5);
 assert.equal(continuousProgressElapsed(10,1000,1500,275,3.2),3.2);
 assert.equal(continuousProgressElapsed(274,1000,4000,275,276),275);
 for(let frame=0;frame<60;frame++) assert.equal(continuousProgressElapsed(10,0,frame*1000/60,275,10+frame/60),10+frame/60);
});
