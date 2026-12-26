import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/lib/ranked-listening.ts'],bundle:true,write:false,format:'esm'});
const {rankedListening,rankedMetricLabels}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('raw plus enabled bonus minus companion deduction equals ranked total',()=>{
 assert.deepEqual(rankedListening(100,2,.75),{raw:100,bonus:2,deducted:25.5,ranked:76.5});
 assert.equal(rankedListening(62,0,undefined).ranked,62);
});
test('list metrics weight numeric values before rounding, preserving missing fields',()=>{
 assert.deepEqual(rankedMetricLabels('133x','13h 16m',.75,133,796/60),{plays:'99.8x',listening:'9h 57m'});
 assert.deepEqual(rankedMetricLabels('21x','1h 35m',.5,21,95/60),{plays:'10.5x',listening:'48m'});
 assert.deepEqual(rankedMetricLabels(undefined,'–',.75),{plays:undefined,listening:'–'});
 assert.deepEqual(rankedMetricLabels('1,000x','2d 2h',.5),{plays:'500x',listening:'1d 1h'});
});
test('Vietnamese fractional counts retain decimal separator before weighting',()=>{
 assert.equal(rankedMetricLabels('22,1 lượt','1h 40m',1).plays,'22.1x');
 assert.equal(rankedMetricLabels('4,8 lượt','34m',1).plays,'4.8x');
 assert.equal(rankedMetricLabels('22.1x','1h 40m',.5).plays,'11.1x');
});
