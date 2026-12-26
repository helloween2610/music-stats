import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import fs from 'node:fs';
const b=await build({entryPoints:['src/lib/section-queue-order.ts'],bundle:true,write:false,format:'esm'});
const {sectionQueueOrder}=await import('data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text).toString('base64'));
test('shuffle keeps selected occurrence first and every earlier/later duplicate',()=>{
 const a={id:'A'},b={id:'B'},a2={id:'A'},c={id:'C'};const list=[a,b,a2,c];
 assert.deepEqual(sectionQueueOrder(list,2,true),[a2,a,b,c]);
 assert.equal(sectionQueueOrder(list,2,true)[0],a2);
 assert.deepEqual(sectionQueueOrder(list,3,true),[c,a,b,a2]);
 assert.deepEqual(sectionQueueOrder(list,2,false),[a2,c]);
 assert.deepEqual(list,[a,b,a2,c]);
 assert.deepEqual(sectionQueueOrder(list,-1,true),[]);
});
test('Mac collection shuffle moves selection before suffix-based queue creation',()=>{
 const s=fs.readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
 for(const name of ['playPlaylist','playAlbum']){
 const block=s.slice(s.indexOf('    func '+name+'('));
 const move=block.indexOf('if shuffle || fullList { let selected = items.remove(at: startIndex)');
 assert.ok(move>=0 && move<block.indexOf('setManagedQueue(items, startIndex: startIndex'));
 }
});

test('iPhone album shuffle retains full list and restores shuffle after queue preparation',async()=>{
 const {readFile}=await import('node:fs/promises');
 const source=await readFile('ios/App/App/PebbleMusicBridge.swift','utf8');
 const album=source.slice(source.indexOf('    func playLibraryAlbum('),source.indexOf('    func resolvedAlbumTrackPersistentID('));
 const shuffle=album.slice(album.indexOf('case "shuffle":'),album.indexOf('case "next":'));
 assert.match(shuffle,/Array\(items\[\.\.<startIndex\]\)/);
 assert.match(shuffle,/Array\(items.dropFirst\(startIndex \+ 1\)\)/);
 assert.match(shuffle,/prepareAndPlayManagedQueue\(ordered, startIndex: 0/);
 const prepared=source.slice(source.indexOf('    private func prepareAndPlayManagedQueue('),source.indexOf('    func openPlaylist('));
 assert.ok(prepared.indexOf('player.shuffleMode = requestedShuffleMode')>prepared.indexOf('guard prepared else'));
 assert.ok(prepared.indexOf('player.shuffleMode = requestedShuffleMode')<prepared.indexOf('player.play()'));
});

test('sequential playlist and album starts clear previous shuffle before queue preparation',()=>{
 const source=fs.readFileSync('ios/App/App/PebbleMusicBridge.swift','utf8');
 for(const name of ['play','playLibraryAlbum']){
  const start=source.indexOf('func '+name+'(');assert.ok(start>=0,name);
  const fn=source.slice(start);const block=fn.slice(fn.indexOf('case "play":'),fn.indexOf('case "shuffle":'));
  assert.match(block,/player\.shuffleMode = \.off/);
  assert.doesNotMatch(block,/if fullList \{ player\.shuffleMode/);
  assert.ok(block.indexOf('player.shuffleMode = .off')<block.indexOf('ManagedQueue('));
 }
 const queue=source.slice(source.indexOf('func playLibraryQueue('),source.indexOf('func playManagedQueue('));
 assert.match(queue,/player\.shuffleMode = action == "shuffle" \? \.songs : \.off/);
});
