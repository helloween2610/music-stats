import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/lib/waveform-color.ts'],bundle:true,write:false,format:'esm'});
const {waveformHeightColor:color}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('waveform colour follows bar height, with exact transitions at 10/30/50/70/95 percent',()=>{
 for(const [height,name] of [[0,'gray'],[.0999,'gray'],[.1,'white'],[.2999,'white'],[.3,'cyan'],[.4999,'cyan'],[.5,'sage'],[.6999,'sage'],[.7,'gold'],[.9499,'gold'],[.95,'outside-library'],[1,'outside-library']]) assert.equal(color(height),`var(--meta-${name})`);
});
