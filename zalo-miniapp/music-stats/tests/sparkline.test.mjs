import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle=await build({
  stdin:{contents:`export {sparkGap} from './src/lib/charts'; export {renderToStaticMarkup} from 'react-dom/server';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',define:{'process.env.NODE_ENV':'"production"'},
});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));

test('a song with one rank checkpoint still renders a visible sparkline',()=>{
  const html=app.renderToStaticMarkup(app.sparkGap([52],{w:54,h:26,full:true}));
  assert.match(html,/<line/);
  assert.match(html,/<circle/);
});
