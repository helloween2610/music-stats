import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
const built=await build({entryPoints:['src/lib/player-cover-candidates.ts'],bundle:true,write:false,format:'esm',platform:'node'});
const {playerCoverCandidates}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('Pirates background can use the same album cover when native artwork is absent',()=>{
 const track={subtitle:'Visions of Atlantis',album:'Pirates'};
 const covers={albums:{'Visions of Atlantis\u001fPirates':'pirates.jpg','Visions of Atlantis\u001fPirates II - Armada':'armada.jpg'}};
 assert.deepEqual(playerCoverCandidates(covers,track),['pirates.jpg']);
 assert.deepEqual(playerCoverCandidates(covers,{...track,album:'Unknown'}),[]);
});
test('track artwork precedes album fallback without duplicate requests',()=>{
 const covers={tracks:{TR1:'song.jpg'},albums:{'Band\u001fAlbum':'album.jpg'}};
 assert.deepEqual(playerCoverCandidates(covers,{trackID:'TR1',artist:'Band',album:'Album'},{id:'TR1',artist:'Band',album:'Album',img:'album.jpg'}),['song.jpg','album.jpg']);
});
test('both app and full player backgrounds use the shared cover-aware component',()=>{
 const source=readFileSync('src/components/native-player.tsx','utf8');
 assert.match(source,/function PlayerAmbientArtwork/);
 assert.match(source,/playerCoverCandidates\(covers,now,semantic\)/);
 assert.match(source,/<PlayerAmbientArtwork\/>/);
 assert.match(source,/<PlayerAmbientArtwork size=\{360\}\/>/);
});
