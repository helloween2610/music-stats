import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {build} from 'esbuild';
const source=await readFile('src/screens/discovery.tsx','utf8');
const fn=source.match(/const moment=\(value:unknown\)=>\{[\s\S]*?\n\};/)[0];
const {outputFiles}=await build({stdin:{contents:"import {lastPlayedSeconds} from './src/lib/last-played';\n"+fn+'\nexport {moment};',resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'node'});
const {moment}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
test('album tiles accept canonical Unix seconds and milliseconds alongside native ISO dates',()=>{
 const ms=1797408766000;
 for(const value of [1797408766,ms,'1797408766','2026-12-16T08:12:46Z'])assert.equal(moment(value),ms);
 assert.ok(moment(1797408766)>moment('2026-12-03T08:12:46Z'));
 for(const value of [undefined,null,'invalid',''])assert.equal(moment(value),0);
});
