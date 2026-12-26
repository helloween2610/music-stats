import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

globalThis.window={
  location:{pathname:'/',search:''},
  localStorage:{getItem:()=>null,setItem:()=>{}},
  addEventListener:()=>{},removeEventListener:()=>{},
};

const bundle=await build({
  stdin:{contents:`
    export {beginReconciliationReview,ReconciliationReviewAction,RecentSongs} from './src/screens/main';
    export {createElement} from 'react';
    export {renderToStaticMarkup} from 'react-dom/server';
  `,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));

test('Settings reconciliation action starts review for the exact server play event',()=>{
  const started=[];
  const row={title:'Outside library',artist:'Artist',unmatched:true,reconciliationReview:true,playRecordId:73102};
  assert.equal(app.beginReconciliationReview(row,()=>started.push(row.playRecordId)),true);
  assert.deepEqual(started,[73102]);
});

test('unsynced native IDs and ordinary song rows cannot start a server reconciliation action',()=>{
  let calls=0;
  for(const row of [
    {reconciliationReview:true,playRecordId:'native:event-1'},
    {reconciliationReview:true,playRecordId:1.5},
    {reconciliationReview:false,playRecordId:73102},
  ])assert.equal(app.beginReconciliationReview(row,()=>calls++),false);
  assert.equal(calls,0);
});

test('actionable unmatched row renders an explicit review control without inventing a track id',()=>{
  const row={title:'Outside library',artist:'Artist',unmatched:true,reconciliationReview:true,playRecordId:73102,reconcileStatus:'L',reconcileBadge:'L'};
  const markup=app.renderToStaticMarkup(app.createElement(app.ReconciliationReviewAction,{row}));
  assert.match(markup,/class="reconciliation-row-action"/);
  assert.match(markup,/Xử lý lượt chưa đối soát: Outside library/);
  assert.match(markup,/>Xử lý</);
  assert.doesNotMatch(markup,/track[_-]?id/i);
});
