import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {build} from 'esbuild';

const built=await build({stdin:{contents:`export * from './src/lib/reconciliation-visibility';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'esm',platform:'browser'});
const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

test('unresolved reconciliation excludes only the current Vietnam calendar day',()=>{
  const beforeMidnight=Math.floor(Date.parse('2026-11-28T16:59:59Z')/1000);
  const midnight=Math.floor(Date.parse('2026-11-28T17:00:00Z')/1000);
  const rows=[{id:1,completed_at:beforeMidnight},{id:2,completed_at:midnight},{id:3,completed_at:midnight*1000},{id:4,completed_at:'2026-11-29 00:01'},{id:5,play_date:'2026-11-27'}];
  assert.deepEqual(api.unresolvedReconciliationRowsForVnDay(rows,'2026-11-29').map(r=>r.id),[1,5]);
  assert.deepEqual(api.unresolvedReconciliationRowsForVnDay(rows,'2026-11-30').map(r=>r.id),[1,2,3,4,5]);
});

test('offline local timestamp forms use the same Vietnam-day boundary',()=>{
  assert.equal(api.reconciliationCompletedVnDate({completed_at:'2026-11-29 23:59:59'}),'2026-11-29');
  assert.equal(api.reconciliationCompletedVnDate({completedAt:'2026-11-29T16:59:59Z'}),'2026-11-29');
  assert.equal(api.reconciliationCompletedVnDate({completedAt:'2026-11-29T17:00:00Z'}),'2026-11-30');
  assert.equal(api.reconciliationCompletedVnDate({play_date:'2026-11-28'}),'2026-11-28');
});

test('Settings and open-all share the filtered VM projection before overlays/actions',()=>{
  const vm=fs.readFileSync('src/vm.ts','utf8');
  assert.match(vm,/pull\("recentReview", "\/plays\/reconciliation\?limit=500&v=queue-v1"/);
  assert.match(vm,/pendingReconciliation[\s\S]*?unresolvedReconciliationRowsForVnDay\(unfilteredRecentSource\)[\s\S]*?visibleReconciliationSource\.slice\(0, 20\)[\s\S]*?applyReconciliationOverlays\(rawRecentSource,pendingReconciliation/);
  assert.match(vm,/o\.reconciliationPending = o\.recent\.filter/);
});
