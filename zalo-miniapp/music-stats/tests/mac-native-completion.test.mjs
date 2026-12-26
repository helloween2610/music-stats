import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';

test('Mac process tracker captures continuous completions without WebView polling', () => {
  const temp = mkdtempSync(join(tmpdir(), 'stats-mac-completion-'));
  const db = join(temp, 'cloud-plays-v1.sqlite3');
  const originalStore = readFileSync('ios/App/App/CloudPlayStore.swift', 'utf8');
  const isolatedStore = originalStore.replace(
    /    private func databaseURL\(\) -> URL \{[\s\S]*?\n    \}/,
    `    private func databaseURL() -> URL { URL(fileURLWithPath: ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!) }`,
  );
  const storeFile = join(temp, 'CloudPlayStore.swift');
  writeFileSync(storeFile, isolatedStore);
  const harness = join(temp, 'main.swift');
  writeFileSync(harness, String.raw`
import Foundation
import SQLite3

// Album queues include numeric duration alongside strings, and can carry a PID from another device.
let wireItems = #"[{"title":"Đêm Thấy Ta Là Thác Đổ","artist":"Khánh Ly","album":"Hát Cho Quê Hương Việt Nam 4","persistentId":"3DF74558DD9532A1","duration":281},{"title":"Góp Lá Cho Mùa Xuân","duration":230}]"#
let queueEntries = try! MacQueueEntry.decode(items: wireItems, ids: ["unused"])
precondition(queueEntries.map(\.title) == ["Đêm Thấy Ta Là Thác Đổ","Góp Lá Cho Mùa Xuân"])
precondition((try? MacQueueEntry.decode(items: "{}", ids: ["wrong"])) == nil)

func sample(_ pid: String, _ elapsed: Double, _ playing: Bool, duration: Double = 180) -> MacNativePlaybackSample {
  MacNativePlaybackSample(persistentID: pid, title: pid == "PID-B" ? "Edition B" : "Edition A",
    artist: "Artist", album: "Album", duration: duration, elapsed: elapsed, playing: playing)
}

func observe(_ checkpoint: MacNativePlaybackCheckpoint?, _ sample: MacNativePlaybackSample?, _ now: Double,
             _ intent: NativeBonusPlayIntent? = nil) -> (MacNativePlaybackCheckpoint?, MacNativePlaybackCompletion?) {
  let result = MacNativePlaybackTracker.observe(checkpoint: checkpoint, sample: sample, now: now, intent: intent)
  return (result.checkpoint, result.completion)
}

precondition(MacBonusIntentLifetime.isActive(acceptedAt: 1_000, now: 1_100))
precondition(!MacBonusIntentLifetime.isActive(acceptedAt: 1_000, now: 1_000 + 86_400))

// A process attaching to an already-near-end Music item never arms.
var near = observe(nil, sample("PID-A", 178, true), 1000).0
precondition(near?.armed == false)
let falseLate = observe(near, sample("PID-A", 180, false), 1002)
precondition(falseLate.1 == nil)

// A partially heard item cannot be recorded merely because Music reports a
// terminal-looking timestamp during a track change.
var partial = observe(nil, sample("PID-A", 0, true), 1200).0
partial = observe(partial, sample("PID-A", 15, true), 1215).0
partial = observe(partial, sample("PID-A", 160, false), 1360).0
partial = observe(partial, sample("PID-A", 178, false), 1380).0
precondition(observe(partial, sample("PID-B", 0, true), 1382).1 == nil)

// Continuous, bounded forward progress arms and a natural transition emits once.
var live = observe(nil, sample("PID-A", 0, true), 2000).0
live = observe(live, sample("PID-A", 15, true), 2015).0
precondition(live?.armed == true)
live = observe(live, sample("PID-A", 178, true), 2178).0
let completed = observe(live, sample("PID-B", 0, true), 2180)
precondition(completed.1?.checkpoint.persistentID == "PID-A")
precondition(completed.1?.eventID == "native-library:macos\(ProcessInfo.processInfo.operatingSystemVersion.majorVersion)-pid-a:2180000")

// Music temporarily loses the item seven seconds before its confirmed end.
var almost = observe(nil, sample("PID-A", 0, true), 2100).0
almost = observe(almost, sample("PID-A", 173, true), 2273).0
precondition(observe(almost, nil, 2273).1 == nil)
precondition(MacNativePlaybackTracker.confirmedLibraryEnd(almost!, playedAt: 2280)?.completedAt == 2280)
precondition(MacNativePlaybackTracker.confirmedLibraryEnd(almost!, playedAt: 2200) == nil)
precondition(MacNativePlaybackTracker.confirmedLibraryEnd(partial!, playedAt: 1382) == nil)

// An armed checkpoint cannot fabricate a completion across process death or
// a long automation gap; exact-PID library recovery owns that case.
var interrupted = observe(nil, sample("PID-A", 0, true), 2500).0
interrupted = observe(interrupted, sample("PID-A", 15, true), 2515).0
interrupted = observe(interrupted, sample("PID-A", 178, true), 2678).0
precondition(observe(interrupted, sample("PID-B", 0, true), 2800).1 == nil)

// Pause/resume remains eligible; a forward seek requires library confirmation.
var paused = observe(nil, sample("PID-A", 0, true), 3000).0
paused = observe(paused, sample("PID-A", 15, true), 3015).0
paused = observe(paused, sample("PID-A", 15, false), 3017).0
paused = observe(paused, sample("PID-A", 16, true), 3617).0
paused = observe(paused, sample("PID-A", 179, true), 3780).0
let pausedDone = observe(paused, nil, 3781).1
precondition(pausedDone?.checkpoint.startedAt == 3000)
precondition(pausedDone?.completedAt == 3781)
var seek = observe(nil, sample("PID-A", 0, true), 4000).0
seek = observe(seek, sample("PID-A", 120, true), 4002).0
precondition(seek?.disqualifiedBySeek == true)
precondition(observe(seek, nil, 4065).1 == nil)

// Seeking is eligible once Music confirms the exact ending time.
seek = observe(seek, sample("PID-A", 150, true), 4032).0
seek = observe(seek, sample("PID-A", 130, true), 4034).0
seek = observe(seek, sample("PID-A", 178, true), 4082).0
precondition(seek?.armed == true)
precondition(observe(seek, sample("PID-B", 0, true), 4084).1 == nil)
precondition(MacNativePlaybackTracker.confirmedLibraryEnd(seek!, playedAt:4084)?.completedAt == 4084)
precondition(MacNativePlaybackTracker.confirmedLibraryEnd(seek!, playedAt:4000) == nil)

// A jump to the end without real forward listening cannot create a play.
var skipOnly = observe(nil, sample("PID-A", 0, true), 4500).0
skipOnly = observe(skipOnly, sample("PID-A", 178, true), 4502).0
precondition(MacNativePlaybackTracker.confirmedLibraryEnd(skipOnly!, playedAt: 4504) == nil)
// Seeked natural stop/repeat share the same confirmed occurrence, not a new intent.
precondition(observe(seek, sample("PID-A", 180, false), 4084).1 == nil)
precondition(observe(seek, sample("PID-A", 0, true), 4084).1 == nil)
precondition(MacNativePlaybackTracker.confirmedLibraryEnd(seek!, playedAt: 4095) == nil)

// Same-PID repeats are distinct deterministic completions.
var repeatPlay = observe(nil, sample("PID-A", 0, true), 5000).0
repeatPlay = observe(repeatPlay, sample("PID-A", 15, true), 5015).0
repeatPlay = observe(repeatPlay, sample("PID-A", 178, true), 5178).0
let repeatBoundary = observe(repeatPlay, sample("PID-A", 0, true), 5180)
precondition(repeatBoundary.1?.eventID == "native-library:macos\(ProcessInfo.processInfo.operatingSystemVersion.majorVersion)-pid-a:5180000")
var second = repeatBoundary.0
second = observe(second, sample("PID-A", 15, true), 5195).0
second = observe(second, sample("PID-A", 178, true), 5358).0
let secondBoundary = observe(second, nil, 5360)
precondition(secondBoundary.1?.eventID == "native-library:macos\(ProcessInfo.processInfo.operatingSystemVersion.majorVersion)-pid-a:5360000")

// Music can stop at queue end with the same PID and position already reset.
var resetStop = sample("PID-A", 0, false)
resetStop.stopped = true
let ended = observe(live, resetStop, 2180)
precondition(ended.0 == nil && ended.1?.eventID == completed.1?.eventID)
precondition(observe(ended.0, resetStop, 2182).1 == nil)
precondition(observe(live, sample("PID-A", 0, false), 2180).1 == nil)
precondition(observe(live, resetStop, 2178.5).1 == nil)
precondition(observe(live, resetStop, 2200).1 == nil)

// Selected intent is persisted atomically with the completed native play.
let intent = NativeBonusPlayIntent(intentId: "intent-mac-0001", action: "play", trackId: "TR-A",
  persistentId: "PID-A", source: .init(kind: "album", id: "AL-A", generation: "g1",
    sourceIndex: 0, occurrenceKey: "AL-A:0:PID-A"), createdAt: 6000)
precondition(CloudPlayStore.shared.stageBonusIntent(intent, device: "mac"))
precondition(CloudPlayStore.shared.updateBonusIntent(intent.intentId, status: "accepted"))
var selected = observe(nil, sample("PID-A", 0, true), 6000, intent).0
selected = observe(selected, sample("PID-A", 23.385, true), 6023.385, intent).0
let rewind = observe(selected, sample("PID-A", 0, true), 6024, intent)
precondition(rewind.1 == nil && rewind.0?.intentID == intent.intentId && rewind.0?.accumulatedProgress == 0)
selected = observe(rewind.0, sample("PID-A", 15, true), 6039, intent).0
selected = observe(selected, sample("PID-A", 178, true), 6202, intent).0
let selectedDone = observe(selected, nil, 6204, intent).1!
let event = CloudPlayEvent(eventId: selectedDone.eventID, persistentId: "PID-A", trackId: "TR-A",
  title: "Edition A", artist: "Artist", album: "Album", startedAt: 6000, completedAt: 6204,
  duration: 180, device: "mac", intentId: intent.intentId, intentOrdinal: 0,
  startReason: "selected_play", sourcePosition: 0)
precondition(CloudPlayStore.shared.saveMacNativeCompletion(event))
precondition(CloudPlayStore.shared.saveMacNativeCompletion(event))
precondition(CloudPlayStore.shared.pendingBonusIntentEvents().map(\.eventId) == [selectedDone.eventID])
precondition(CloudPlayStore.shared.acknowledgePlayIntents(Set([intent.intentId])) == 1)
precondition(CloudPlayStore.shared.pendingBonusIntentEvents().isEmpty)

// A plain completion remains in the durable native export until ACK.
let plain = CloudPlayEvent(eventId: "native-library:mac-pid-b:7000000", persistentId: "PID-B",
  trackId: "TR-B", title: "Edition B", artist: "Artist", album: "Album",
  startedAt: 6820, completedAt: 7000, duration: 180, device: "mac")
precondition(CloudPlayStore.shared.saveMacNativeCompletion(plain))
precondition(CloudPlayStore.shared.pendingInferredNativeEvents().map(\.eventId) == [plain.eventId])
precondition(CloudPlayStore.shared.acknowledgeInferredNativeEvents(Set([plain.eventId])) == 1)
precondition(CloudPlayStore.shared.pendingInferredNativeEvents().isEmpty)

// A newer selection may supersede an intent during library confirmation.
let old = NativeBonusPlayIntent(intentId: "superseded-end", action: "play", trackId: "TR-A",
  persistentId: "PID-A", source: intent.source, createdAt: 7200)
precondition(CloudPlayStore.shared.stageBonusIntent(old, device: "mac"))
precondition(CloudPlayStore.shared.updateBonusIntent(old.intentId, status: "superseded"))
let delayed = CloudPlayEvent(eventId: "native-library:mac-pid-a:7380000", persistentId: "PID-A",
  trackId: "TR-A", title: "Edition A", artist: "Artist", startedAt: 7200, completedAt: 7380,
  duration: 180, device: "mac", intentId: old.intentId)
precondition(CloudPlayStore.shared.saveMacNativeCompletion(delayed))
precondition(CloudPlayStore.shared.saveMacNativeCompletion(delayed))
let exports = CloudPlayStore.shared.pendingInferredNativeEvents()
precondition(exports.count == 1 && exports[0].eventId == delayed.eventId && exports[0].intentId == nil)
precondition(CloudPlayStore.shared.acknowledgeInferredNativeEvents(Set([delayed.eventId])) == 1)

// Foreground/relaunch recovery seeds silently, emits only the latest
// timestamp-supported play for a counter delta, keeps editions exact by PID,
// and is idempotent on repeated scans.
func librarySample(_ pid: String, _ track: String, _ count: Int, _ played: Double?) -> NativeLibraryPlaySample {
  NativeLibraryPlaySample(persistentId: pid, playCount: count, lastPlayedAt: played,
    trackId: track, title: track, artist: "Artist", album: "Album", duration: 180)
}
func reconcile(_ rows: [NativeLibraryPlaySample]) -> NativeLibraryPlayBaselineResult {
  var result: NativeLibraryPlayBaselineResult?
  CloudPlayStore.shared.reconcileNativePlayBaselines(rows, device: "mac", emitEvents: false) { result = $0 }
  while result == nil { RunLoop.current.run(until: Date().addingTimeInterval(0.01)) }
  return result!
}
let seeded = reconcile([librarySample("REC-A", "TR-REC-A", 4, 7000), librarySample("REC-B", "TR-REC-B", 8, 7100)])
precondition(seeded.events.isEmpty)
let recovered = reconcile([librarySample("REC-A", "TR-REC-A", 5, 8000), librarySample("REC-B", "TR-REC-B", 10, 8100)])
precondition(recovered.events.isEmpty && recovered.recognized.count == 2 && recovered.residual == 1)
precondition(Set(recovered.recognized.compactMap(\.sample.trackId)) == Set(["TR-REC-A", "TR-REC-B"]))
precondition(reconcile([librarySample("REC-A", "TR-REC-A", 5, 8000), librarySample("REC-B", "TR-REC-B", 10, 8100)]).events.isEmpty)
precondition(CloudPlayStore.shared.pendingInferredNativeEvents().filter { $0.device == "mac" }.isEmpty)

let wire = try! JSONSerialization.jsonObject(with: JSONEncoder().encode(event)) as! [String:Any]
let output:[String:Any] = ["continuous":true,"falseLate":false,"repeat":2,"intent":true,"wire":wire]
print(String(data:try! JSONSerialization.data(withJSONObject:output,options:[.sortedKeys]),encoding:.utf8)!)
`);
  const binary = join(temp, 'mac-native-completion');
  execFileSync('xcrun', ['swiftc', '-swift-version', '5', '-framework', 'AppKit', '-framework', 'CloudKit',
    '-framework', 'iTunesLibrary', '-framework', 'Network', '-framework', 'Security', '-framework', 'WebKit',
    '-lsqlite3', resolve('ios/App/App/PlaylistRosterStore.swift'),
    resolve('ios/App/App/NASWaveformStore.swift'), storeFile,
    resolve('macos/StatsMac/MusicBridge.swift'), harness, '-o', binary], {stdio: 'pipe'});
  const result = JSON.parse(execFileSync(binary, {
    encoding: 'utf8', env: {...process.env, MUSIC_STATS_TEST_DB: db},
  }).trim());
  assert.equal(result.continuous,true);
  assert.equal(result.falseLate,false);
  assert.equal(result.repeat,2);
  assert.equal(result.intent,true);
  assert.equal(result.wire.intentId,'intent-mac-0001','Swift emits intentId before the client wire normalization');
  assert.equal(result.wire.startReason,'selected_play');
  assert.equal(result.wire.sourcePosition,0);
  assert.equal(execFileSync('sqlite3', [db, 'PRAGMA quick_check'], {encoding: 'utf8'}).trim(), 'ok');
});

test('Mac monitor and recovery are native-process owned and bounded', () => {
  const source = readFileSync('macos/StatsMac/MusicBridge.swift', 'utf8');
  const main = readFileSync('macos/StatsMac/main.swift', 'utf8');
  const player = readFileSync('src/lib/native-player.ts', 'utf8');
  assert.match(source, /startNativePlaybackMonitor\(\)/);
  assert.match(source, /com\.minlab\.musicstats\.native-playback-monitor", qos: \.utility/);
  assert.match(source, /sample\?\.playing == true \? 2 : 10/);
  assert.match(source, /nativePlaybackCheckpoint\(\) == nil \? 15 : 3/);
  assert.match(source, /scheduleNativeRecovery\(after: 8\)/);
  assert.match(source, /reconcileNativePlayBaselines\([\s\S]*samples, settled: settled, device: "mac", emitEvents: true[\s\S]*\)/);
  assert.match(source, /saveMacNativeCompletion\(event\)/);
  assert.match(source, /signalNativePlayPending\(\)/);
  assert.match(source, /statsNativePlayOutboxChanged/);
  assert.match(source, /pendingBonusIntentEvents\(limit: 1\)/);
  assert.match(source, /pendingInferredNativeEvents\(limit: 1\)/);
  assert.match(source, /disqualifiedBySeek/);
  assert.doesNotMatch(source, /restartedBeforeCompletion/);
  assert.doesNotMatch(source.slice(source.indexOf('private func nativeMonitorTick'), source.indexOf('private func runNativeRecovery')), /document\.|WebView|WKWebView/);
  assert.match(main, /applicationDidBecomeActive[\s\S]*musicBridgeServer\?\.applicationDidBecomeActive\(\)/);
  assert.match(main, /addObserver\([\s\S]*statsNativePlayOutboxChanged/);
  assert.match(main, /window\.dispatchEvent\(new Event\('stats:native-play-outbox'\)\)/);
  assert.match(main, /applicationWillTerminate[\s\S]*removeObserver/);
  assert.match(player, /function observePlaybackCompletion[\s\S]*?if \(IOS_APP \|\| MAC_APP\) return;/,
    'the native-process event must not be duplicated by the legacy JS completion tracker');
});
