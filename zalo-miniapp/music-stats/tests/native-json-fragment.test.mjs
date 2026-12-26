import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

function extract(source,startNeedle,endNeedle){
  const start=source.indexOf(startNeedle);
  const end=source.indexOf(endNeedle,start);
  assert.ok(start>=0&&end>start,`missing Swift source region ${startNeedle}`);
  return source.slice(start,end);
}

test('native JSON responses serialize missing local rows and reject invalid values without an exception',()=>{
  const mac=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
  const ios=readFileSync('ios/App/App/LocalMusicServer.swift','utf8');
  const macResponse=extract(mac,'private struct BridgeResponse {','private func persistentID');
  const iosResponse=extract(ios,'struct HTTPResponse {','extension LocalMusicServer {');
  const program=`
import Foundation
${macResponse}
${iosResponse}

let optionalMissing: String? = nil
let macValues: [Any] = [NSNull(), "catalog", ["ok": true], optionalMissing as Any, Double.nan]
let iosValues: [Any] = [NSNull(), "catalog", ["ok": true], optionalMissing as Any, Double.nan]
let output: [String: Any] = [
  "macBodies": macValues.map { String(data: BridgeResponse.json($0).body, encoding: .utf8)! },
  "macStatuses": macValues.map { BridgeResponse.json($0).status },
  "iosBodies": iosValues.map { String(data: HTTPResponse.json($0).body, encoding: .utf8)! },
  "iosStatuses": iosValues.map { HTTPResponse.json($0).status },
]
FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: output))
`;
  const swift=spawnSync('xcrun',['swift','-'],{input:program,encoding:'utf8',maxBuffer:4_000_000});
  assert.equal(swift.status,0,swift.stderr);
  const result=JSON.parse(swift.stdout);
  assert.deepEqual(result.macBodies.slice(0,4),['null','"catalog"','{"ok":true}','null']);
  assert.deepEqual(result.iosBodies.slice(0,4),['null','"catalog"','{"ok":true}','null']);
  assert.equal(result.macStatuses[4],'500 Internal Server Error');
  assert.equal(result.iosStatuses[4],500);
  assert.match(result.macBodies[4],/invalid JSON value/);
  assert.match(result.iosBodies[4],/invalid JSON value/);
});

test('missing catalog IDs use explicit JSON null on both local-stats routes',()=>{
  const mac=readFileSync('macos/StatsMac/MusicBridge.swift','utf8');
  const ios=readFileSync('ios/App/App/LocalMusicServer.swift','utf8');
  assert.match(mac,/action == "song-detail"[\s\S]*?\?\? NSNull\(\)/);
  assert.match(mac,/action == "song-ranking-setting"[\s\S]*?\?\? NSNull\(\)/);
  assert.match(ios,/action == "song-detail"[\s\S]*?return \.json\(NSNull\(\)\)/);
  assert.match(ios,/action == "song-ranking-setting"[\s\S]*?\?\? NSNull\(\)/);
});
