import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const cloud=readFileSync(new URL('../ios/App/App/CloudPlayStore.swift',import.meta.url),'utf8');
const pebble=readFileSync(new URL('../ios/App/App/PebbleMusicBridge.swift',import.meta.url),'utf8');
const mac=readFileSync(new URL('../macos/StatsMac/MusicBridge.swift',import.meta.url),'utf8');

test('native album grouping reads the mirrored setting and keeps both bridges on the same resolver',()=>{
  assert.match(cloud,/settings WHERE key=\?", \["album_groups_v1"\]/);
  assert.match(cloud,/func localAlbumGroupResolver\(\) -> NativeAlbumGroupResolver/);
  assert.match(cloud,/state\.tracks \+= 1/);
  assert.match(pebble,/canonicalLibraryAlbum\([^)]*resolver: NativeAlbumGroupResolver/);
  assert.match(mac,/albumTitleMatches\([^)]*resolver: NativeAlbumGroupResolver/);
  assert.doesNotMatch(pebble,/normalizedTitle == normalizedKeyPart\("The Jester Race \(Black Ash-Inheritance Version\)"\)/);
});

test('actual CloudPlayStore SQLite fixture groups edition rows without rewriting or deduplicating track IDs',()=>{
  const dir=mkdtempSync(join(tmpdir(),'music-stats-album-groups-'));
  const source=join(dir,'main.swift'),binary=join(dir,'fixture');
  writeFileSync(source,String.raw`
import Foundation
import SQLite3

func fail(_ message: String) -> Never { FileHandle.standardError.write(Data((message+"\n").utf8)); exit(1) }
let store = CloudPlayStore.shared
let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
let path = base.appendingPathComponent("Stats/cloud-plays-v1.sqlite3").path
var db: OpaquePointer?
guard sqlite3_open(path,&db)==SQLITE_OK else { fail("open") }
defer { sqlite3_close(db) }
func sql(_ value:String) { var error:UnsafeMutablePointer<Int8>?; guard sqlite3_exec(db,value,nil,nil,&error)==SQLITE_OK else { fail(error.map { String(cString:$0) } ?? "sql") } }
let before = store.localAlbumGroupResolver().canonicalTitle(artist:"Aephanemer",album:"Memento Mori 2026 Remaster")
sql("INSERT OR REPLACE INTO settings(key,value) VALUES('album_groups_v1','{\"version\":1,\"groups\":[{\"artist\":\"Aephanemer\",\"target\":\"Memento Mori\",\"editions\":[\"Memento Mori 2026 Remaster\"]}]}')")
let durations=[360,361,362,363,364,365,430,431,432,433,61]
for i in 0..<11 {
  let album=i<6 ? "Memento Mori" : "Memento Mori 2026 Remaster"
  sql("INSERT INTO tracks(id,title,artist,album_artist,album,duration_s,plays_to_12_2024,in_library) VALUES('TR\(i)','Song \(i)','Aephanemer','Aephanemer','\(album)',\(durations[i]),2,1)")
}
let after = store.localAlbumGroupResolver().canonicalTitle(artist:"Aephanemer",album:"Memento Mori 2026 Remaster")
guard before=="Memento Mori 2026 Remaster",after=="Memento Mori" else { fail("resolver cache did not refresh") }
let rows=store.localAlbumAllTime(asOf:"2026-11-27",lastfmFrom:"2025-01-01",limit:100)
let grouped=rows.filter { ($0["album_artist"] as? String)=="Aephanemer" }
guard grouped.count==1, grouped[0]["album"] as? String=="Memento Mori", grouped[0]["tracks"] as? Int==11 else { fail("bad grouped rows: \(grouped)") }
var statement:OpaquePointer?
guard sqlite3_prepare_v2(db,"SELECT album,COUNT(*) FROM tracks GROUP BY album ORDER BY album",-1,&statement,nil)==SQLITE_OK else { fail("prepare") }
defer { sqlite3_finalize(statement) }
var raw:[String:Int]=[:]
while sqlite3_step(statement)==SQLITE_ROW { raw[String(cString:sqlite3_column_text(statement,0))]=Int(sqlite3_column_int(statement,1)) }
guard raw["Memento Mori"]==6,raw["Memento Mori 2026 Remaster"]==5 else { fail("source rows mutated: \(raw)") }
let target=store.localAlbumHistory(asOf:"2026-11-27",lastfmFrom:"2025-01-01",artist:"Aephanemer",album:"Memento Mori",months:2)
let edition=store.localAlbumHistory(asOf:"2026-11-27",lastfmFrom:"2025-01-01",artist:"Aephanemer",album:"Memento Mori 2026 Remaster",months:2)
guard String(describing:target["currentRank"]!)==String(describing:edition["currentRank"]!) else { fail("history aliases diverged") }
let resolver=store.localAlbumGroupResolver()
guard resolver.canonicalTitle(artist:"In Flames",album:"The Jester Race (Black Ash-Inheritance Version)")=="The Jester Race" else { fail("built-in fallback lost") }
print("ok tracks=11 raw=6+5 resolver=refreshed")
`);
  execFileSync('xcrun',['swiftc','-swift-version','5','-target','arm64-apple-macosx11.0','-framework','CloudKit','-framework','Security','-lsqlite3',
    join(root,'ios/App/App/PlaylistRosterStore.swift'),join(root,'ios/App/App/CloudPlayStore.swift'),source,'-o',binary],{stdio:'pipe'});
  const output=execFileSync(binary,[],{encoding:'utf8',env:{...process.env,CFFIXED_USER_HOME:dir}});
  assert.match(output,/ok tracks=11 raw=6\+5 resolver=refreshed/);
});
