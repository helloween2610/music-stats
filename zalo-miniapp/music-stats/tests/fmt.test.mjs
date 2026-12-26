import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const bundle=await build({
  stdin:{contents:`export {fold,slug} from './src/lib/fmt';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,platform:'node',format:'esm',logLevel:'silent',
});
const module=await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);

test('fold and slug tolerate missing native MediaLibrary fields',()=>{
  assert.equal(module.fold(undefined),'');
  assert.equal(module.fold(null),'');
  assert.equal(module.slug(undefined),'');
  assert.equal(module.fold('Đêm Trắng'),'dem trang');
});
