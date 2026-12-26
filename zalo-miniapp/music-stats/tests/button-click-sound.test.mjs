import {build} from 'esbuild';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const {outputFiles}=await build({entryPoints:['src/lib/button-click-sound.ts'],bundle:true,write:false,format:'cjs',plugins:[{name:'stubs',setup(b){b.onResolve({filter:/native-player|cassette-button|@\/config/},a=>({path:a.path,namespace:'stub'}));b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:a.path==='@/config'?'export const BROWSER_PREVIEW=false, IOS_APP=false, MAC_APP=true;':a.path.includes('native-player')?'export const nativePlayerSnapshot=()=>globalThis.snapshot();':'export default "sample.wav";'}));}}]});
let playing=false,starts=0;const handlers={};
class Element{closest(){return this;}getAttribute(){return null;}disabled=false;mechanical=true;}
class AudioContext{state='suspended';destination={};resume(){this.state='running';return Promise.resolve();}decodeAudioData(){return Promise.resolve({});}createGain(){return {gain:{},connect(){},disconnect(){}};}createBufferSource(){return {connect(){},disconnect(){},stop(){},start(){starts++;}};}}
const sandbox={window:{},getComputedStyle:el=>({getPropertyValue:()=>el.mechanical?'cassette':''}),module:{exports:{}},Element,AudioContext,performance:{now:()=>100},fetch:async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(1)}),snapshot:()=>({state:{nowPlaying:{playing}}}),document:{addEventListener:(n,f)=>handlers[n]=f,removeEventListener:n=>delete handlers[n]}};
vm.runInNewContext(outputFiles[0].text,sandbox);const dispose=sandbox.module.exports.installButtonClickSounds();await new Promise(r=>setTimeout(r,0));const button=new Element();
assert.equal(handlers.pointerdown,undefined,'no pointerdown attempt can swallow the activating click');
handlers.click({target:button,detail:1});await new Promise(r=>setTimeout(r,0));assert.equal(starts,1,'paused click plays');
handlers.click({target:button,detail:0});assert.equal(starts,2,'keyboard click plays');
playing=true;handlers.click({target:button,detail:1});assert.equal(starts,2,'playing music suppresses');
playing=false;handlers.click({target:button,detail:1});assert.equal(starts,3,'touch click plays');
button.disabled=true;handlers.click({target:button,detail:0});assert.equal(starts,3,'disabled suppresses');
button.disabled=false;
let nativeStarts=0;
sandbox.window.webkit={messageHandlers:{cassetteButton:{postMessage:value=>{assert.equal(value,'play');nativeStarts++;}}}};
handlers.click({target:button,detail:1});assert.equal(nativeStarts,1,'Mac uses native sound');assert.equal(starts,3,'no duplicate WebAudio');
playing=true;handlers.click({target:button,detail:1});assert.equal(nativeStarts,1,'native sound also suppressed during music');
playing=false;button.mechanical=false;handlers.click({target:button,detail:1});assert.equal(nativeStarts,1,'ordinary buttons do not invoke native');
button.mechanical=true;sandbox.window.webkit=undefined;
dispose();assert.equal(Object.keys(handlers).length,0);console.log('PASS: click activation, keyboard/touch, native bridge, music guard, disabled, cleanup');

const previewCode=outputFiles[0].text.replace('var BROWSER_PREVIEW = false','var BROWSER_PREVIEW = true').replace('MAC_APP = true','MAC_APP = false');
assert.notEqual(previewCode,outputFiles[0].text);
playing=true;button.disabled=false;
vm.runInNewContext(previewCode,sandbox);
sandbox.module.exports.installButtonClickSounds();await new Promise(r=>setTimeout(r,0));
handlers.click({target:button,detail:0});await new Promise(r=>setTimeout(r,0));
assert.equal(starts,4,'simulated preview playback does not suppress sound');

button.mechanical=false;handlers.click({target:button,detail:0});assert.equal(starts,4,'ordinary buttons stay silent');
button.mechanical=true;handlers.click({target:button,detail:0});assert.equal(starts,5,'any button using the shared design plays');

const iosCode=outputFiles[0].text.replace('IOS_APP = false','IOS_APP = true').replace('MAC_APP = true','MAC_APP = false');
assert.notEqual(iosCode,outputFiles[0].text);
playing=false;
sandbox.window.webkit={messageHandlers:{cassetteButton:{postMessage:()=>nativeStarts++}}};
vm.runInNewContext(iosCode,sandbox);
const disposeIOS=sandbox.module.exports.installButtonClickSounds();
const nativeBefore=nativeStarts,webBefore=starts;
handlers.click({target:button,detail:1});
assert.equal(nativeStarts,nativeBefore+1,'iPhone uses its native sound handler');
assert.equal(starts,webBefore,'iPhone does not also play WebAudio');
playing=true;handlers.click({target:button,detail:1});
assert.equal(nativeStarts,nativeBefore+1,'iPhone stays silent during music');
disposeIOS();
console.log('PASS: iPhone native feedback and music guard');
