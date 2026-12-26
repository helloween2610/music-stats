import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
const result=await build({stdin:{contents:`export {nativeArtworkRank} from './src/lib/native-artwork-rank';export {ArtworkRank} from './src/components/artwork-rank';export {createElement} from 'react';export {renderToStaticMarkup} from 'react-dom/server';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser',define:{'process.env.NODE_ENV':'"production"'}});
const app=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
Date.now=()=>Date.parse('2026-11-01T00:00:00Z');
const render=badge=>app.renderToStaticMarkup(app.createElement(app.ArtworkRank,badge)).replace(/<[^>]*>/g,'');
test('queue payload renders a recent increase without fetching song detail',()=>{
 const badge=app.nativeArtworkRank('159 ▲1',undefined,'T10/26');
 assert.deepEqual(badge,{rank:159,change:1,comparison:'T10/26'});
 assert.equal(render(badge),'159160');
 assert.equal(render(app.nativeArtworkRank('104 ▲292',undefined,'T09/26')),'104396');
});
test('queue retains the three-month limit and downward comparisons',()=>{
 assert.equal(render(app.nativeArtworkRank('159 ▲1',undefined,'T07/26')),'159');
 assert.equal(render(app.nativeArtworkRank('159 ▲1')),'159');
 assert.equal(render(app.nativeArtworkRank('159 ▼2',undefined,'T01/22')),'157159');
});
test('detail keeps its own rank and latest tied baseline period',()=>{
 const detail={allTime:{rank:159},rankHistory:[{rank:159,period:'T11/26'},{rank:160,period:'T01/26'},{rank:160,period:'T10/26'}]};
 assert.equal(render(app.nativeArtworkRank('150 ▲20',detail,'T01/22')),'159160');
});
test('queue and now-playing pass the native checkpoint into the common artwork component',()=>{
 const source=readFileSync('src/components/native-player.tsx','utf8');
 assert.match(source,/statsLine=\{item.statsLine \|\| semanticRankLine\(semantic\)\} rankComparison=\{item.rankComparison \|\| semantic\?\.allTimeComparison\}/);
 assert.match(source,/nativeArtworkRank\(statsLine, detail, rankComparison\)/);
 assert.match(source,/<ArtworkRank rank=\{badge.rank\} change=\{badge.change\} comparison=\{badge.comparison\}/);
});
