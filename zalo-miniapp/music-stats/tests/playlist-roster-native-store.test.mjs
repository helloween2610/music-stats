import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('Foundation roster store atomically roundtrips a real 2.6 MB payload',()=>{
  const folder=mkdtempSync(join(tmpdir(),'playlist-roster-native-'));
  const harness=join(folder,'main.swift');
  writeFileSync(harness,`
import Foundation

final class FakeRosterDatabase: PlaylistRosterDatabase {
  var data: Data?
  func saveLocalPlaylistRoster(_ data: Data) -> [String: Any] {
    self.data = data
    return ["ok":true,"bytes":data.count,"generation":"same-device-complete-v1"]
  }
  func localPlaylistRosterChunk(offset: Int, maximumBytes: Int) -> [String: Any] {
    guard let data else { return ["found":false] }
    let end = min(data.count, offset + maximumBytes)
    return ["found":true,"offset":offset,"totalBytes":data.count,"nextOffset":end,
            "done":end == data.count,"dataBase64":data.subdata(in:offset..<end).base64EncodedString()]
  }
}
let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let database = FakeRosterDatabase()
let store = PlaylistRosterStore(database: database, rootURL: root)
let snapshot: [String: Any] = [
  "source": "iOS Music Library", "playlists": [], "tracks": [:],
  "padding": String(repeating: "Nhạc ", count: 520_000),
]
let object: [String: Any] = [
  "version": 2, "savedAt": 1_764_000_000_000 as Int64,
  "generation": "same-device-complete-v1", "snapshot": snapshot,
]
let input = try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
precondition(input.count > 2_600_000)
let begun = try store.beginWrite(expectedBytes: input.count)
let uploadID = begun["uploadId"] as! String
var index = 0
for offset in stride(from: 0, to: input.count, by: PlaylistRosterStore.maximumChunkBytes) {
  let end = min(input.count, offset + PlaylistRosterStore.maximumChunkBytes)
  _ = try store.appendChunk(uploadID: uploadID, index: index, base64: input.subdata(in: offset..<end).base64EncodedString())
  index += 1
}
let committed = try store.commitWrite(uploadID: uploadID)
precondition(committed["bytes"] as! Int == input.count)
var output = Data(), offset = 0
while true {
  let result = try store.readChunk(offset: offset)
  precondition(result["found"] as! Bool)
  output.append(Data(base64Encoded: result["dataBase64"] as! String)!)
  offset = result["nextOffset"] as! Int
  if result["done"] as! Bool { break }
}
precondition(output == input)
// A verified legacy file is imported once when SQLite is still empty. A torn
// primary never hides the last verified backup.
let manager = FileManager.default
let main = root.appendingPathComponent("playlist-device-roster-v2.json")
let backup = root.appendingPathComponent("playlist-device-roster-v2.json.bak")
try input.write(to: backup)
try Data("broken".utf8).write(to: main)
let importedDatabase = FakeRosterDatabase()
let importedStore = PlaylistRosterStore(database: importedDatabase, rootURL: root)
let recovered = try importedStore.readChunk(offset: 0)
precondition(recovered["found"] as! Bool)
precondition(recovered["totalBytes"] as! Int == input.count)
precondition(importedDatabase.data == input)
print("bytes=\\(input.count) chunks=\\(index)")
`);
  const binary=join(folder,'roster-store-test');
  execFileSync('swiftc',['-swift-version','5',resolve('ios/App/App/PlaylistRosterStore.swift'),harness,'-o',binary],{stdio:'pipe'});
  const output=execFileSync(binary,[join(folder,'documents')],{encoding:'utf8'}).trim();
  assert.match(output,/bytes=\d+ chunks=\d+/);
});

test('native project and route contain the fixed roster actions',()=>{
  const project=execFileSync('sh',['-c',`grep -q 'PlaylistRosterStore.swift in Sources' ios/App/App.xcodeproj/project.pbxproj && grep -q 'playlist-roster-write-commit' ios/App/App/LocalMusicServer.swift && grep -q 'playlist-roster-read' ios/App/App/LocalMusicServer.swift && echo linked`],{encoding:'utf8'}).trim();
  assert.equal(project,'linked');
});
