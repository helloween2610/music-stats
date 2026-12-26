import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
const built=await build({entryPoints:['src/lib/visual-frame-budget.ts'],bundle:true,write:false,format:'esm'});
const {VisualFrameBudget}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('visual budget limits updates to 30/45/60/120Hz at 60/120Hz without drift or a resume burst',()=>{
 for(const fps of [30,45,60,120])for(const hz of [60,120]){
  const gate=new VisualFrameBudget(fps);let count=0;
  for(let i=0;i<hz*10;i++)if(gate.take(i*1000/hz))count++;
  assert.equal(count,Math.min(fps,hz)*10);
  assert.equal(gate.take(300000),true);
  assert.equal(gate.take(300001),false);
  gate.reset();assert.equal(gate.take(300002),true);
 }
});
test('VU skips hidden queue/history projections and mounts them again on exit',()=>{
 const source=fs.readFileSync('src/components/native-player.tsx','utf8');
 assert.ok(source.includes('const hideMeterQueue=vuOpen && (!MAC_DESKTOP || (restrictMeterQueue && !spectrumWithQueue));'));
 for(const name of ['queueHistory','systemHistory','visibleQueue'])assert.ok(source.includes(`(hideMeterQueue ? [] : ${name}).map(`));
 assert.ok(source.includes("!hideMeterQueue&&showSection('queue')"));
 assert.match(source,/budget\.take\(at\)/);
 assert.match(fs.readFileSync('src/components/audio-vu.tsx','utf8'),/new VisualFrameBudget\(meterRenderProfile\(IOS_APP \|\| MAC_DESKTOP\).vuFps\)/);
 assert.match(fs.readFileSync('src/components/audio-spectrum.tsx','utf8'),/new VisualFrameBudget\(renderProfile.spectrumFps\(raster\|\|ribbon\)\)/);
});
test('per-track cache migrates safely, survives interruption and bounds RAM to four tracks',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stats-meter-cache-'));
 try{
  const source=fs.readFileSync('ios/App/App/NASWaveformStore.swift','utf8').split('// MARK: - Per-track meter cache')[1].split('// MARK: - Stereo frequency analysis')[0];
  fs.writeFileSync(path.join(dir,'test.swift'),'import Foundation\nimport CryptoKit\n'+source+'\n'+fs.readFileSync('tests/meter-file-cache.swift','utf8'));
  execFileSync('xcrun',['swiftc',path.join(dir,'test.swift'),'-o',path.join(dir,'test')]);
  assert.match(execFileSync(path.join(dir,'test'),{encoding:'utf8'}),/PASS/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('waveform and VU share decoded PCM, waveform cache hits never read legacy meters',()=>{
 const source=fs.readFileSync('ios/App/App/NASWaveformStore.swift','utf8');
 assert.match(source,/let savedMeter = includeMeter \? try meterCache\(\)\.read\(file.relativePath\) : nil/);
 assert.match(source,/count: 384, includeMeter: true, includeSpectrum: includeSpectrum/);
 assert.match(source,/meterCache\(\)\.write\(analysis.meter, key: file.relativePath\)/);
 assert.match(source,/"meter": includeMeter \? analysis.meter.json : \[:\]/);
 assert.doesNotMatch(source,/load\(\[String: Meter\]\.self/);
});

test('opening VU after waveform needs no second source-file read',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stats-waveform-reuse-'));
 try{
  const suite='stats-waveform-test-'+Date.now();
  let source=fs.readFileSync('ios/App/App/NASWaveformStore.swift','utf8')
    .replaceAll('UserDefaults.standard','fixtureDefaults')
    .replace('defaults: UserDefaults = .standard','defaults: UserDefaults = fixtureDefaults')
    .replaceAll('FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]','fixtureRoot')
    .replaceAll('FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]','fixtureRoot');
  const fixture=`
let fixtureRoot = URL(fileURLWithPath: ${JSON.stringify(dir)})
let fixtureDefaults = UserDefaults(suiteName: ${JSON.stringify(suite)})!
defer { fixtureDefaults.removePersistentDomain(forName: ${JSON.stringify(suite)}) }
let fileURL = fixtureRoot.appendingPathComponent("artist song.wav")
let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2)!
let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 48000)!
buffer.frameLength = 48000
for i in 0..<48000 {
 buffer.floatChannelData![0][i] = Float(0.5 * sin(2 * Double.pi * 440 * Double(i)/48000))
 buffer.floatChannelData![1][i] = Float(0.25 * sin(2 * Double.pi * 4000 * Double(i)/48000))
}
do { let writer = try AVAudioFile(forWriting: fileURL, settings: format.settings); try writer.write(from: buffer) }
fixtureDefaults.set(try fixtureRoot.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil), forKey: "stats.nas-waveform.bookmark.v1")
let index = [["relativePath":"artist song.wav","searchKey":"artist song wav","displayName":"artist song.wav"]]
fixtureDefaults.set(try JSONSerialization.data(withJSONObject: index), forKey:"stats.nas-waveform.index.v1")
let first = try NASWaveformStore.shared.generate(title:"song",artist:"artist",album:"")
assert(first["cached"] as? Bool == false)
assert((first["meter"] as? [String:Any])?.isEmpty == true)
// Removing the original proves that VU is served from the first analysis.
try FileManager.default.removeItem(at:fileURL)
let vu = try NASWaveformStore.shared.generate(title:"song",artist:"artist",album:"",includeMeter:true)
assert(vu["cached"] as? Bool == true)
let meter = vu["meter"] as! [String:Any]
let rms = meter["rms"] as! [[Float]]
assert(rms.count == 2 && rms[0].count == 20)
assert(abs(rms[0][5] - Float(0.5/sqrt(2.0))) < 0.001)
assert(abs(rms[1][5] - Float(0.25/sqrt(2.0))) < 0.001)
assert(first["bars"] as! [Int] == vu["bars"] as! [Int])
print("PASS single-decode waveform/VU, stereo RMS and cached source-offline read")
`;
  fs.writeFileSync(path.join(dir,'main.swift'),source+'\n'+fixture);
  execFileSync('xcrun',['swiftc',path.join(dir,'main.swift'),'-o',path.join(dir,'probe')]);
  assert.match(execFileSync(path.join(dir,'probe'),{encoding:'utf8'}),/PASS/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
