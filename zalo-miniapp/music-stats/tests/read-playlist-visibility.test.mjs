import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
const source=readFileSync('src/lib/playlists.ts','utf8');
const built=await build({stdin:{contents:source+'\nexport {hiddenPlaylist};',resolveDir:process.cwd()+'/src/lib',loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',alias:{'@':process.cwd()+'/src'},define:{'import.meta.env':'{}'}});
const api=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const modes=await build({entryPoints:['src/lib/playlist-mode.ts'],bundle:true,write:false,format:'esm',platform:'node',alias:{'@':process.cwd()+'/src'},define:{'import.meta.env':'{}'}});
const {matchesPlaylistMode}=await import('data:text/javascript;base64,'+Buffer.from(modes.outputFiles[0].text).toString('base64'));
test('Reading survives library visibility; Read uses current description, not playlist name',()=>{
 const reading={id:'reading',name:'Reading',description:'Read',items:['track']};
 assert.equal(api.hiddenPlaylist(reading),false);
 assert.equal(matchesPlaylistMode(reading,'read'),true);
 assert.equal(matchesPlaylistMode({...reading,description:'.'},'read'),false);
 assert.equal(matchesPlaylistMode({id:'zen',name:'06.6 ZEN',description:'.',items:['track']},'read'),false);
 assert.equal(matchesPlaylistMode({id:'zen',name:'06.6 ZEN',description:'Sleep - read',items:['track']},'read',new Date(),{ZEN:'.'}),false);
 assert.equal(api.hiddenPlaylist({name:'Top Tracks last week'}),true);
});
test('successful iOS read clears removed descriptions instead of reviving old mode tags',()=>{
 const native=readFileSync('ios/App/App/PebbleMusicBridge.swift','utf8');
 assert.match(native,/description: playlist\.standardDescription \?\? ""/);
 assert.doesNotMatch(native,/description: playlist\.standardDescription \?\? old\?\.description/);
});
