import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
const result=await build({entryPoints:['standalone-router.mts'],bundle:true,write:false,format:'esm',platform:'node'});
const {standaloneRouter}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
test('production standalone router keeps its own basename and leaves unrelated modules alone',async()=>{
 const plugin=standaloneRouter(),source=await readFile('node_modules/zmp-ui/esm/components/router/ZMPRouter.js','utf8');
 const transform=plugin.transform.bind({error:message=>{throw Error(message)}});
 const result=transform(source,'/node_modules/zmp-ui/esm/components/router/ZMPRouter.js');
 assert.doesNotMatch(result.code,/basepath = "\/zapps\/"/);
 assert.match(result.code,/basepath = window.BASE_PATH \|\| ""/);
 assert.match(result.code,/AnimationRouterContext.Provider/);
 assert.equal(transform(source,'/node_modules/react/index.js'),undefined);
 assert.throws(()=>transform('changed upstream','/node_modules/zmp-ui/esm/components/router/ZMPRouter.js'),/review the standalone/);
 const web=await readFile('vite.web.config.mts','utf8'),ios=await readFile('vite.ios.config.mts','utf8');
 assert.match(web,/standaloneRouter\(\)/);assert.doesNotMatch(web,/NODE_ENV.*development/);assert.doesNotMatch(ios,/standaloneRouter/);
});
