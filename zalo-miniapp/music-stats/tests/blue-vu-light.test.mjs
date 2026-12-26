import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const out=await build({entryPoints:['src/lib/blue-vu-light.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {genreVULight}=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
test('genre colours handle accents, case and symphonic metal precedence',()=>{
 assert.equal(genreVULight('NHẠC TRỊNH',.1),'yellow');
 assert.equal(genreVULight('Symphonic Metal',.1),'sage');
 assert.equal(genreVULight('MELODEATH METAL',.1),'cyan');
 assert.equal(genreVULight('post-rock',.1),'gray');
 assert.equal(genreVULight('',.99),'red');
});
