import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({stdin:{contents:`export {rawChartPlays} from './src/lib/raw-chart-plays'; export {vbars} from './src/lib/charts'; export {renderToStaticMarkup} from 'react-dom/server';`,resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'browser',define:{'process.env.NODE_ENV':'"production"'}});
const {rawChartPlays,vbars,renderToStaticMarkup}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
test('frequency charts use raw counts regardless of bonus or deduction',()=>{
 assert.equal(rawChartPlays({rawPlays:17,plays:20.6,effectivePlays:20.6}),17);
 assert.equal(rawChartPlays({plays:17,effectivePlays:12.5}),17);
 assert.equal(rawChartPlays({effectivePlays:20.6}),0);
});
test('integer tick option produces whole-number labels for an 80-play peak',()=>{
 const html=renderToStaticMarkup(vbars([80],['day'],{integerTicks:true}));
 assert.match(html,/>27<\/text>/);assert.match(html,/>54<\/text>/);assert.match(html,/>81<\/text>/);
 assert.doesNotMatch(html,/26,667|53,333/);
});
