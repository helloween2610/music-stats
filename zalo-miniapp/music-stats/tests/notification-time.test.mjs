import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const out=await build({entryPoints:['src/lib/notification-time.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {notificationCreatedTime}=await import('data:text/javascript;base64,'+Buffer.from(out.outputFiles[0].text).toString('base64'));
test('actual notification creation time uses Vietnam date and handles stored timestamp formats',()=>{
 assert.equal(notificationCreatedTime('2026-12-18 17:05:15'),'2026-12-19T00:05:15+07:00');
 assert.equal(notificationCreatedTime('2026-12-18T17:05:15Z'),'2026-12-19T00:05:15+07:00');
 assert.equal(notificationCreatedTime('2026-12-19T00:05:15+07:00'),'2026-12-19T00:05:15+07:00');
 assert.equal(notificationCreatedTime('invalid','old'),'old');
 assert.equal(notificationCreatedTime(undefined,'old'),'old');
});
