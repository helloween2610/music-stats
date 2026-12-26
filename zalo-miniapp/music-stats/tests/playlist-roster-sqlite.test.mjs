import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const stage=resolve(dirname(fileURLToPath(import.meta.url)),'..');

test('SQLite roster is exact, atomic, large, and survives canonical snapshot replacement',()=>{
  const temp=mkdtempSync(join(tmpdir(),'music-stats-roster-sqlite-'));
  const db=join(temp,'cloud-plays-v1.sqlite3');
  const original=readFileSync(join(stage,'ios/App/App/CloudPlayStore.swift'),'utf8');
  const isolated=original.replace(
    /    private func databaseURL\(\) -> URL \{[\s\S]*?\n    \}/,
    `    private func databaseURL() -> URL {\n        URL(fileURLWithPath: ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!)\n    }`,
  );
  assert.notEqual(isolated,original,'test must redirect the real store to a disposable DB');
  const storeFile=join(temp,'CloudPlayStore.swift');
  writeFileSync(storeFile,isolated);
  const harness=join(temp,'main.swift');
  writeFileSync(harness,String.raw`
import Foundation
import SQLite3

func roster(savedAt: Int64, suffix: String) throws -> Data {
    var tracks: [String: Any] = [:]
    for index in 0..<520 {
        let id = "track-\(index)"
        tracks[id] = [
            "title": "Bài hát 🎵 \(index) \(suffix)",
            "artist": "Nghệ sĩ \(index % 17)",
            "album": "Album \\\"\(index % 11)\\\"",
            "notes": String(repeating: "Âm nhạc・", count: 850),
        ]
    }
    let snapshot: [String: Any] = [
        "exportedAt": "2026-11-26T12:00:00Z",
        "folders": ["Z cuối", "A đầu"],
        "source": "iOS Music Library",
        "playlists": [
            ["id":"playlist-z","name":"Zeta","folder":"Z cuối","path":"Z cuối/Zeta",
             "items":["track-2","track-1","track-2"]],
            ["id":"playlist-a","name":"Alpha","folder":"A đầu","path":"A đầu/Alpha",
             "items":["track-3","track-3"]],
        ],
        "tracks": tracks,
    ]
    return try JSONSerialization.data(withJSONObject: [
        "version": 2, "savedAt": savedAt,
        "generation": CloudPlayStore.localPlaylistRosterGeneration,
        "snapshot": snapshot,
    ], options: [.sortedKeys])
}

func readAll(_ store: CloudPlayStore) -> Data {
    var result = Data(), offset = 0
    while true {
        let row = store.localPlaylistRosterChunk(offset: offset)
        precondition(row["found"] as? Bool == true)
        result.append(Data(base64Encoded: row["dataBase64"] as! String)!)
        offset = row["nextOffset"] as! Int
        if row["done"] as! Bool { return result }
    }
}

let store = CloudPlayStore.shared
if CommandLine.arguments[1] == "write" {
    let first = try roster(savedAt: 1_764_150_000_000, suffix: "đầu")
    precondition(first.count > 2_600_000)
    let saved = store.saveLocalPlaylistRoster(first)
    precondition(saved["ok"] as? Bool == true)
    precondition(saved["playlistCount"] as? Int == 2)
    precondition(saved["itemCount"] as? Int == 5)
    precondition(readAll(store) == first)

    // Exercise a deferred foreign-key failure at COMMIT (not during UPDATE).
    // The store must not acknowledge success and the previous roster remains.
    var db: OpaquePointer?
    precondition(sqlite3_open(ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"], &db) == SQLITE_OK)
    precondition(sqlite3_exec(db, "PRAGMA foreign_keys=ON", nil, nil, nil) == SQLITE_OK)
    precondition(sqlite3_exec(db, "CREATE TABLE commit_parent(id INTEGER PRIMARY KEY)", nil, nil, nil) == SQLITE_OK)
    precondition(sqlite3_exec(db, "CREATE TABLE commit_child(parent_id INTEGER REFERENCES commit_parent(id) DEFERRABLE INITIALLY DEFERRED)", nil, nil, nil) == SQLITE_OK)
    precondition(sqlite3_exec(db, "CREATE TRIGGER fail_roster_commit AFTER UPDATE ON local_playlist_roster BEGIN INSERT INTO commit_child(parent_id) VALUES (999); END", nil, nil, nil) == SQLITE_OK)
    let second = try roster(savedAt: 1_764_150_000_001, suffix: "mới")
    let failed = store.saveLocalPlaylistRoster(second)
    precondition(failed["error"] as? String == "playlist_roster_write_failed")
    precondition(readAll(store) == first)
    precondition(sqlite3_exec(db, "DROP TRIGGER fail_roster_commit", nil, nil, nil) == SQLITE_OK)
    sqlite3_close(db)

    // A normal canonical mirror restore clears/rebuilds server-owned tables
    // but must retain the local-only roster. Settings are restored normally.
    let entities = ["tracks","plays","aliases","rank_snapshots","board_periods","board","settings","notification_events"]
    let tables = entities.map { ["entity":$0,"rows":$0 == "settings" ? 1 : 0] as [String:Any] }
    let manifest: [String:Any] = ["schemaVersion":1,"checksum":"fixture-snapshot","cursor":77,
                                 "lastfmFrom":"2024-12-02","tables":tables]
    precondition(store.beginLocalSnapshot(manifest)["ok"] as? Bool == true)
    let settings = [["key":"fixture-setting","value":"{\"enabled\":true,\"metadata\":\"giữ nguyên\"}"]]
    precondition(store.stageLocalSnapshotPage(snapshotID:"fixture-snapshot",entity:"settings",rows:settings)["ok"] as? Bool == true)
    precondition(store.finalizeLocalSnapshot(manifest)["ok"] as? Bool == true)
    precondition(readAll(store) == first)
    let setting = store.localSetting("fixture-setting")["value"] as! [String:Any]
    precondition(setting["enabled"] as? Bool == true)
    print("{\"bytes\":\(first.count),\"playlists\":2,\"items\":5,\"cursor\":77}")
} else {
    let data = readAll(store)
    let root = try JSONSerialization.jsonObject(with: data) as! [String:Any]
    let snapshot = root["snapshot"] as! [String:Any]
    let playlists = snapshot["playlists"] as! [[String:Any]]
    precondition(playlists.map { $0["id"] as! String } == ["playlist-z","playlist-a"])
    precondition(playlists[0]["items"] as! [String] == ["track-2","track-1","track-2"])
    precondition(playlists[1]["items"] as! [String] == ["track-3","track-3"])
    let meta = store.localPlaylistRosterMetadata()
    precondition(meta["playlistCount"] as? Int == 2 && meta["itemCount"] as? Int == 5)
    precondition((store.localSetting("fixture-setting")["value"] as? [String:Any])?["enabled"] as? Bool == true)
    print("{\"reopened\":true,\"bytes\":\(data.count)}")
}
`);
  const binary=join(temp,'roster-sqlite');
  execFileSync('xcrun',['swiftc','-swift-version','5','-framework','CloudKit','-framework','CryptoKit','-lsqlite3',
    resolve('ios/App/App/PlaylistRosterStore.swift'),storeFile,harness,'-o',binary],{stdio:'pipe'});
  const environment={...process.env,MUSIC_STATS_TEST_DB:db};
  const write=JSON.parse(execFileSync(binary,['write'],{encoding:'utf8',env:environment}).trim());
  assert.ok(write.bytes>2_600_000);
  assert.deepEqual({playlists:write.playlists,items:write.items,cursor:write.cursor},{playlists:2,items:5,cursor:77});
  const reopened=JSON.parse(execFileSync(binary,['read'],{encoding:'utf8',env:environment}).trim());
  assert.equal(reopened.reopened,true);
  assert.equal(reopened.bytes,write.bytes);
  assert.equal(execFileSync('sqlite3',[db,'PRAGMA quick_check'],{encoding:'utf8'}).trim(),'ok');
  assert.equal(execFileSync('sqlite3',[db,"SELECT COUNT(*) FROM local_playlist_roster WHERE singleton=1"],{encoding:'utf8'}).trim(),'1');
  assert.equal(execFileSync('sqlite3',[db,"SELECT COUNT(*) FROM settings WHERE key='fixture-setting'"],{encoding:'utf8'}).trim(),'1');
});

