import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
const source=readFileSync('src/components/shortcuts.tsx','utf8');
const fn=source.slice(source.indexOf('async function playShortcutFromHere'),source.indexOf('async function appendShortcutFromHere'));
const shuffle=source.slice(source.indexOf('  async function nativeShuffleFromHere()'),source.indexOf('  const nativeControls='));
const code=`
let calls=[];
const MAC_DESKTOP=true;
const catalogQueueItems=async x=>x;
const bonusIntentForShortcut=(entity,action)=>({action,trackId:entity.id,persistentId:entity.applePid});
const selectedQueueExclusions=()=>['excluded'];
const excludedPersistentIds=()=>[];
const excludedAlbumPersistentIds=()=>[];
const playPlaylistInNativeApp=async(...x)=>{calls.push(['playlist',...x]);return true;};
const playAlbumInNativeApp=async(...x)=>{calls.push(['album',...x]);return true;};
const playSectionFromHereInNativeApp=async(...x)=>{calls.push(['section',...x]);return true;};
const playTrackInNativeApp=async()=>true;
const playNativeQueueItem=async(...x)=>calls.push(['jump',...x]);
const refreshNativePlayer=async()=>{};
${fn}
export {playShortcutFromHere};
export async function shuffleSelected(e){
 const nativeQueueBusy=false, vm=null, queueLabel='List';
 const setNativeQueueBusy=()=>{},close=()=>{};
 const c={ptoast:()=>{}};
 ${shuffle}
 await nativeShuffleFromHere();
}
export function take(){const result=calls;calls=[];return result;}
`;
const b=await build({stdin:{contents:code,loader:'ts'},write:false,format:'esm'});
const m=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
test('full list dispatch preserves source, selection, exclusions and bonus; ordinary play stays suffix',async()=>{
 for(const kind of ['playlist','album','section','nativeQueue']){
 const ctx={kind,playlistId:'P',artist:'Artist',album:'Album',index:2,items:[{title:'A'},{title:'B'},{title:'C'}]};
 const e={kind:'song',title:'C',artist:'Artist',applePid:'C',queueContext:ctx};
 await m.playShortcutFromHere(e,null,true);
 const [call]=m.take();
 assert.equal(call[0],kind==='nativeQueue'?'section':kind);
 assert.equal(call.at(-1),true);
 if(kind==='playlist'||kind==='album')assert.deepEqual(call.at(-3),['excluded']);
 else assert.equal(call[2],2);
 await m.playShortcutFromHere(e);
 const [ordinary]=m.take();
 if(kind==='nativeQueue')assert.deepEqual(ordinary,['jump',2]);
 else assert.equal(ordinary.at(-1),false);
 }
});

test('three song-list play buttons attach selected-play intent even at first position, never append',async()=>{
 for(const kind of ['playlist','album','section'])for(const index of [0,2]){
  const e={kind:'song',id:'TR-selected',applePid:'PID-selected',artist:'Artist',title:'Selected',
   queueContext:{kind,playlistId:'P',artist:'Artist',album:'Album',index,items:[{persistentId:'A'},{persistentId:'B'},{persistentId:'PID-selected'}]}};
  for(const mode of ['shuffle','all','tail']){
   if(mode==='shuffle')await m.shuffleSelected(e);
   else await m.playShortcutFromHere(e,null,mode==='all');
   const [call]=m.take();
   const reward=call.find(x=>x&&typeof x==='object'&&x.action==='play');
   assert.deepEqual(reward,{action:'play',trackId:'TR-selected',persistentId:'PID-selected'},`${kind}/${index}/${mode}`);
   assert.equal(call.filter(x=>x&&x.trackId==='TR-selected').length,1);
  }
 }
 const append=source.slice(source.indexOf('async function appendShortcutFromHere'),source.indexOf('async function appendShortcutFromHere')+2500);
 assert.doesNotMatch(append,/bonusIntentForShortcut/);
});
