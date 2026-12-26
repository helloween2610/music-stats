import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {transform} from 'esbuild';
const {code}=await transform(readFileSync('src/lib/playlist-motion.ts','utf8'),{loader:'ts',format:'esm'});
const {playlistMotionAsset,playlistMotionIsPlaying}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
test('only a deliberately prepared playlist has a motion asset',()=>{
 assert.ok(playlistMotionAsset({name:'Xandia Plt'}).endsWith('.mp4'));
 assert.ok(playlistMotionAsset({name:'Xandria Plt'}));
 assert.ok(playlistMotionAsset({name:'M01 In Flames Plt'}).endsWith('in-flames-motion-v1.mp4'));
 assert.ok(playlistMotionAsset({name:'01.7 VOA Epic Seas'}).endsWith('epic-seas-motion-v6-compact.mp4'));
 for(const name of ['07.7 VOA Modern Tides','03.5 WTS MELODEATH METAL','02.7 Sirens','MONO Best'])assert.ok(playlistMotionAsset({name}).endsWith('.mp4'));
 for(const name of ['06.7 voa tender waves', 'm01 old melodeath metal', 'dragonforce plt', '01.2 aep instru.', '01.7 journey', '02.1 nostalgia', 'm02 dark tranquillity plt', 'metallica plt', 'týr plt'])assert.ok(playlistMotionAsset({name}).endsWith('.mp4'));
 assert.equal(playlistMotionAsset({name:'02.7 Sirens'}),'/playlist-covers/sirens-motion-v6-compact.mp4');
 assert.ok(existsSync('public/playlist-covers/sirens-motion-v6-compact.mp4'));
 assert.equal(playlistMotionAsset({name:'06.7 VOA Tender Waves'}),'/playlist-covers/tender-waves-motion-v5-compact.mp4');
 assert.ok(existsSync('public/playlist-covers/tender-waves-motion-v5-compact.mp4'));
 assert.equal(playlistMotionAsset({name:'03.5 WTS MELODEATH METAL'}),'/playlist-covers/wts-storm-motion-v6-compact.mp4');
 assert.ok(existsSync('public/playlist-covers/wts-storm-motion-v6-compact.mp4'));
 assert.equal(playlistMotionAsset({name:'Wintersun Plt'}),'/playlist-covers/wintersun-motion-v2-compact.mp4');
 assert.equal(playlistMotionAsset({name:'An unrelated playlist'}),'');
 assert.equal(playlistMotionAsset({name:'Xandria Best'}),'');
});
test('motion follows playing playlist context, never just shared song membership',()=>{
 const playlist={name:'Xandria Plt'};
 const playing=queueTitle=>({queueTitle,nowPlaying:{playing:true}});
 assert.equal(playlistMotionIsPlaying(playlist,playing('Xandia Plt')),true);
 assert.equal(playlistMotionIsPlaying(playlist,playing('  XANDRIA PLT  ')),true);
 assert.equal(playlistMotionIsPlaying(playlist,playing('M01 In Flames Plt')),false);
 assert.equal(playlistMotionIsPlaying(playlist,{queueTitle:'Xandria Plt',nowPlaying:{playing:false}}),false);
 assert.equal(playlistMotionIsPlaying(playlist,null),false);
});

test('only approved Top Mac cover revisions are enabled',()=>{
 for(const name of ['01.7 Melodic Riffs','M02 MELODEATH BALLAD','M08 Kalmah Plt','M09 MELODEATH METAL']) {
  const asset=playlistMotionAsset({name});
  assert.ok(asset.endsWith('.mp4'),name);
  assert.ok(existsSync('public'+asset),asset);
 }
 assert.equal(playlistMotionAsset({name:'M09 MELODEATH METAL'}),'/playlist-covers/m09-metal-motion-v3-compact.mp4');
 assert.equal(playlistMotionAsset({name:'Aephanemer Plt'}),'/playlist-covers/aephanemer-seated-motion-v5-compact.mp4');
 assert.equal(playlistMotionAsset({name:'MONO Best'}),'/playlist-covers/mono-best-motion-sea-v2.mp4');
 assert.equal(playlistMotionAsset({name:'01.2 AEP Instru.'}),'/playlist-covers/aep-guitar-motion-v2.mp4');
 assert.equal(playlistMotionAsset({name:'No Clear Mind Plt'}),'/playlist-covers/no-clear-mind-motion-v2.mp4');
 for(const name of ['Sweet Vocal','04.3 Sweet Vocal'])assert.equal(playlistMotionAsset({name}),'/playlist-covers/sweet-vocal-motion-v3-compact.mp4');
 assert.equal(playlistMotionAsset({name:'MONO Everlasting Light'}),'/playlist-covers/everlasting-motion-v3-compact.mp4');
 assert.ok(existsSync('public/playlist-covers/everlasting-motion-v3-compact.mp4'));
 assert.equal(playlistMotionAsset({name:'MONO Stars'}),'/playlist-covers/mono-stars-motion-v3.mp4');
 assert.ok(existsSync('public/playlist-covers/mono-stars-motion-v3.mp4'));
 assert.equal(playlistMotionAsset({name:'08.1 High'}),'/playlist-covers/high-motion-v2-compact.mp4');
 assert.ok(existsSync('public/playlist-covers/high-motion-v2-compact.mp4'));
 assert.equal(playlistMotionAsset({name:'07.1 Dance'}),'/playlist-covers/dance-motion-v4-compact.mp4');
 assert.ok(existsSync('public/playlist-covers/dance-motion-v4-compact.mp4'));
 assert.equal(playlistMotionAsset({name:'MONO Dream Odyssey'}),'/playlist-covers/dream-odyssey-motion-v3-compact.mp4');
 assert.equal(playlistMotionAsset({name:'Pain of Salvation Plt'}),'/playlist-covers/pain-of-salvation-motion-v1.mp4');
 assert.ok(existsSync('public/playlist-covers/pain-of-salvation-motion-v1.mp4'));
 assert.equal(playlistMotionAsset({name:'10.7 Alive'}),'/playlist-covers/alive-motion-v1.mp4');
 assert.ok(existsSync('public/playlist-covers/alive-motion-v1.mp4'));
});
