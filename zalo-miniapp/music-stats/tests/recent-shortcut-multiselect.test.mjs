import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

globalThis.window={location:{pathname:'/',search:''},localStorage:{getItem:()=>null,setItem:()=>{}},addEventListener:()=>{},removeEventListener:()=>{}};
const bundle=await build({
  stdin:{contents:`export {refreshSelectedPlay,songShortcut,shortcutKey,shortcutSelectionMode,canJoinShortcutSelection,canJoinShortcutSelectionScope,canShowShortcutMultiSelect,reconciliationServerPlayId,nextReviewSelectionState,nextVisibleSelectionState} from './src/components/shortcuts';`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'browser',
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
});
const app=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));

const outsideRecent=app.songShortcut({
  title:'Em Múa Em Ca',artist:'Hoàng Thùy Linh',unmatched:true,
  playRecordId:41001,reconciliationReview:true,reconciliationSource:'lastfm',
});
const ownedRecent=app.songShortcut({
  tid:'TR00410',title:'See Tình',artist:'Hoàng Thùy Linh',applePid:'AABBCCDDEEFF0011',
  playRecordId:41002,reconciliationReview:true,reconciliationSource:'native',
});

test('Mac Recent exposes multi-select for an outside-library play without inventing a song identity',()=>{
  assert.equal(outsideRecent.id,undefined);
  assert.equal(outsideRecent.storeId,undefined);
  assert.equal(outsideRecent.playRecordId,41001);
  assert.equal(app.shortcutSelectionMode(outsideRecent),'review-play');
  assert.equal(app.canShowShortcutMultiSelect(outsideRecent,{iphoneSelection:false,macDesktop:true}),true);
  assert.equal(app.canShowShortcutMultiSelect(outsideRecent,{iphoneSelection:true,macDesktop:false}),true,
    'the shared iPhone shortcut keeps its existing multi-select entry');
});

test('local recent plays join selection without inventing safe server IDs',()=>{
  assert.equal(app.reconciliationServerPlayId(41001),41001);
  assert.equal(app.reconciliationServerPlayId('41001'),41001);
  for(const value of [0,-1,1.5,Infinity,'native:local-event','',null,undefined]){
    assert.equal(app.reconciliationServerPlayId(value),undefined,String(value));
  }
  const localOnly=app.songShortcut({title:'Local event',artist:'Artist',playRecordId:'native:event-1',reconciliationReview:true});
  assert.equal(localOnly.playRecordId,undefined);
  assert.equal(app.shortcutSelectionMode(localOnly),'review-play');
  assert.equal(localOnly.localPlayRecordId,'native:event-1');
  assert.equal(app.canJoinShortcutSelection([localOnly],ownedRecent),true);
  assert.equal(app.canJoinShortcutSelection([ownedRecent],localOnly),true);
  const other=app.songShortcut({title:'Local event',artist:'Artist',playRecordId:'native:event-2',reconciliationReview:true});
  assert.notEqual(app.shortcutKey(localOnly),app.shortcutKey(other));
  const selection=app.nextVisibleSelectionState(new Map(),[localOnly,ownedRecent,other],'review-play');
  assert.equal(selection.eligibleCount,3);
  assert.equal(localOnly.playRecordId,undefined,'local identity never becomes a server command ID');
  assert.equal(app.canShowShortcutMultiSelect(localOnly,{iphoneSelection:false,macDesktop:true}),true);
});

test('Recent selection mixes owned and unowned plays by play identity only',()=>{
  assert.equal(app.canJoinShortcutSelection([],outsideRecent),true);
  assert.equal(app.canJoinShortcutSelection([outsideRecent],ownedRecent),true);
  assert.equal(app.canJoinShortcutSelection([ownedRecent],outsideRecent),true);
  assert.equal(app.shortcutKey(outsideRecent),app.shortcutKey({...outsideRecent,playRecordId:41001}));
  assert.notEqual(app.shortcutKey(outsideRecent),app.shortcutKey({...outsideRecent,playRecordId:41003}),
    'duplicate scrobbles with the same metadata remain independently selectable');
});

test('review-play selection cannot silently turn into ordinary playback selection',()=>{
  const ordinary=app.songShortcut({tid:'TR00001',title:'Ordinary song',artist:'Artist',applePid:'0011223344556677'});
  const nativeQueue={...ordinary,bulkSelectable:true};
  assert.equal(app.canJoinShortcutSelection([outsideRecent],ordinary),false);
  assert.equal(app.canJoinShortcutSelection([ordinary],outsideRecent),false);
  assert.equal(app.canJoinShortcutSelection([outsideRecent],nativeQueue),false);
  assert.equal(app.canShowShortcutMultiSelect(ordinary,{iphoneSelection:false,macDesktop:true}),false,
    'existing Mac song controls still need a section/playlist context');
  assert.equal(app.canShowShortcutMultiSelect(nativeQueue,{iphoneSelection:false,macDesktop:true}),true);
});

test('header review mode begins empty and toggles off without selecting or mutating a play',()=>{
  const started=app.nextReviewSelectionState(undefined);
  assert.equal(started.emptyReviewSelection,true);
  assert.equal(started.selected.size,0);
  assert.equal(app.canJoinShortcutSelection([],outsideRecent,'review-play'),true);
  assert.equal(app.canJoinShortcutSelection([],app.songShortcut({tid:'TR1',title:'Owned',artist:'Artist'}),'review-play'),false);
  const stopped=app.nextReviewSelectionState('review-play');
  assert.equal(stopped.emptyReviewSelection,false);
  assert.equal(stopped.selected.size,0);
});

test('select all keeps repeated review plays distinct and ignores unsafe local event IDs',()=>{
  const repeated={...outsideRecent,playRecordId:41003};
  const unsafe={...outsideRecent,playRecordId:undefined};
  const initial=new Map([[app.shortcutKey(outsideRecent),outsideRecent]]);
  const next=app.nextVisibleSelectionState(initial,[outsideRecent,repeated,unsafe],'review-play');
  assert.equal(next.eligibleCount,2);
  assert.deepEqual([...next.selected.keys()],[app.shortcutKey(outsideRecent),app.shortcutKey(repeated)]);
  assert.equal(initial.size,1,'select all returns new state without mutating the existing selection');
  const cleared=app.nextVisibleSelectionState(next.selected,[outsideRecent,repeated,unsafe],'review-play');
  assert.equal(cleared.allSelected,true);
  assert.equal(cleared.selected.size,0);
});

test('select all uses only the initiating rendered list and ordinary song identity semantics',()=>{
  const artistA=app.songShortcut({tid:'TR1',title:'A',artist:'Artist'});
  const duplicateA=app.songShortcut({tid:'TR1',title:'A',artist:'Artist'});
  const artistB=app.songShortcut({tid:'TR2',title:'B',artist:'Artist'});
  const disliked=app.songShortcut({tid:'TR3',title:'Excluded',artist:'Artist',disliked:true});
  const topSong=app.songShortcut({tid:'TOP1',title:'Top',artist:'Other'});
  assert.equal(app.canJoinShortcutSelectionScope('details.artist.songs','today.topSongs',[artistA],topSong,'songs'),false);
  assert.equal(app.canJoinShortcutSelectionScope('details.artist.songs','details.artist.songs',[artistA],artistB,'songs'),true);
  const next=app.nextVisibleSelectionState(new Map(),[artistA,duplicateA,artistB,disliked],'songs');
  assert.equal(next.eligibleCount,2,'duplicate ordinary rows keep the established song-key dedupe behavior');
  assert.deepEqual([...next.selected.keys()],[app.shortcutKey(artistA),app.shortcutKey(artistB)]);
  assert.equal(next.selected.has(app.shortcutKey(topSong)),false,'another rendered section is not part of the active list input');
  assert.equal(next.selected.has(app.shortcutKey(disliked)),false,'bulk selection keeps the same disliked-song guard as manual selection');
});



test('selected local play receives its canonical ID without mixing adjacent or repeated songs',()=>{
 const local=app.songShortcut({tid:'TR1',title:'Same song',artist:'Artist',playRecordId:'native:one',nativeEventId:'native:one',reconciliationReview:true});
 const other=app.songShortcut({tid:'TR1',title:'Same song',artist:'Artist',playRecordId:'native:two',nativeEventId:'native:two',reconciliationReview:true});
 const selected=new Map([[app.shortcutKey(local),local],[app.shortcutKey(other),other]]);
 const fresh=app.songShortcut({tid:'TR1',title:'Same song',artist:'Artist',playRecordId:123,nativeEventId:'native:one',reconciliationReview:true});
 const result=app.refreshSelectedPlay(selected,fresh);
 assert.equal(result.size,2);
 assert.equal(result.get(app.shortcutKey(fresh)).playRecordId,123);
 assert.equal(result.get(app.shortcutKey(other)).playRecordId,undefined);
 assert.equal(app.refreshSelectedPlay(result,fresh),result);
 assert.equal(app.refreshSelectedPlay(result,local),result,'stale fallback cannot revoke canonical identity');
 const second=app.songShortcut({tid:'TR1',title:'Same song',artist:'Artist',playRecordId:124,nativeEventId:'native:two',reconciliationReview:true});
 const ready=app.refreshSelectedPlay(result,second);
 assert.deepEqual([...ready.values()].map(x=>x.playRecordId),[123,124]);
 assert.equal([...ready.values()].every(x=>x.reconciliationReview&&!!x.playRecordId),true);
});


test('Recent owned and catalog menus use direct Play, including local-only completion records',()=>{
  for(const playRecordId of [41001,'native:catalog-completion']){
    const recent=app.songShortcut({title:'Stardust',artist:'Xandria',album:'Sacrificium',
      unmatched:true,playRecordId,storeId:'123456',catalogUrl:'https://music.apple.com/vn/album/album/123?i=123456'});
    assert.equal(recent.primaryPlay,true);
    assert.equal(recent.id,undefined);
    assert.equal(recent.storeId,'123456');
    assert.equal(recent.catalogUrl,'https://music.apple.com/vn/album/album/123?i=123456');
  }
  assert.equal(ownedRecent.primaryPlay,true);
  assert.equal(outsideRecent.primaryPlay,true,'metadata-only history can use the shared catalog lookup with Play');
  assert.equal(app.songShortcut({title:'Ordinary',artist:'Artist'}).primaryPlay,false);
});

 test('player history supports song selection without gaining queue mutation semantics',()=>{
  const history={kind:'song',id:'TR-HISTORY',title:'History',historySelectable:true};
  assert.equal(app.canShowShortcutMultiSelect(history,{iphoneSelection:false,macDesktop:true}),true);
  assert.equal(app.canShowShortcutMultiSelect(history,{iphoneSelection:true,macDesktop:false}),true);
  assert.equal(app.shortcutSelectionMode(history),'songs');
  assert.equal(app.canJoinShortcutSelection([history],{...history,id:'TR-OTHER'}),true);
  assert.equal(app.canJoinShortcutSelection([history],{...history,bulkSelectable:true,queueContext:{kind:'nativeQueue',index:0}}),false);
 });
