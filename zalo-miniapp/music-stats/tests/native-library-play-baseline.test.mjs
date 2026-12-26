import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';

test('native play baseline seeds, infers exact PID once, records gaps, and suppresses overlaps', () => {
  const temp = mkdtempSync(join(tmpdir(), 'stats-native-play-baseline-'));
  const db = join(temp, 'cloud-plays-v1.sqlite3');
  const original = readFileSync('ios/App/App/CloudPlayStore.swift', 'utf8');
  const bridge = readFileSync('ios/App/App/PebbleMusicBridge.swift', 'utf8');
  const recoveryStart = bridge.indexOf('struct DurablePlaybackObservation: Codable');
  const recoveryEnd = bridge.indexOf('private struct LastfmTrackStats', recoveryStart);
  assert.ok(recoveryStart >= 0 && recoveryEnd > recoveryStart);
  const recoveryModels = bridge.slice(recoveryStart, recoveryEnd);
  const isolated = original.replace(
    /    private func databaseURL\(\) -> URL \{[\s\S]*?\n    \}/,
    `    private func databaseURL() -> URL { URL(fileURLWithPath: ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"]!) }`,
  );
  const storeFile = join(temp, 'CloudPlayStore.swift');
  writeFileSync(storeFile, isolated);
  const harness = join(temp, 'main.swift');
  writeFileSync(harness, String.raw`
import Foundation
import SQLite3

${recoveryModels}

func sample(_ pid: String, _ track: String, _ count: Int, _ played: Double?, _ observedStart: Double? = nil, _ duration: Int = 240) -> NativeLibraryPlaySample {
    NativeLibraryPlaySample(persistentId: pid, playCount: count, lastPlayedAt: played,
      trackId: track, title: track == "TR03210" ? "Lord Hypnos 1.1" : "Song \(track)",
      artist: "In Flames", album: "The Jester Race", duration: duration, observedStartedAt: observedStart)
}

func reconcile(_ rows: [NativeLibraryPlaySample], _ settled: Bool = true, _ device: String = "ios") -> NativeLibraryPlayBaselineResult {
    var value: NativeLibraryPlayBaselineResult?
    CloudPlayStore.shared.reconcileNativePlayBaselines(rows, settled: settled, device: device) { value = $0 }
    while value == nil { RunLoop.current.run(until: Date().addingTimeInterval(0.01)) }
    return value!
}

let pidA = "71259714D93D7400", pidPlain = "7164CB9241801B2E"
let seed = reconcile([sample(pidA,"TR03210",4,900.125), sample(pidPlain,"TR03205",8,800.25)])
precondition(seed.seeded && seed.events.isEmpty && seed.changed == 2)

var db: OpaquePointer?
precondition(sqlite3_open(ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"], &db) == SQLITE_OK)
precondition(sqlite3_exec(db, "PRAGMA foreign_keys=ON", nil, nil, nil) == SQLITE_OK)
precondition(sqlite3_exec(db, "CREATE TABLE baseline_parent(id INTEGER PRIMARY KEY)", nil, nil, nil) == SQLITE_OK)
precondition(sqlite3_exec(db, "CREATE TABLE baseline_child(parent_id INTEGER REFERENCES baseline_parent(id) DEFERRABLE INITIALLY DEFERRED)", nil, nil, nil) == SQLITE_OK)
precondition(sqlite3_exec(db, "CREATE TRIGGER fail_baseline_commit AFTER UPDATE ON native_play_baseline BEGIN INSERT INTO baseline_child VALUES(999); END", nil, nil, nil) == SQLITE_OK)
let failed = reconcile([sample(pidA,"TR03210",5,1000.625), sample(pidPlain,"TR03205",8,800.25)])
precondition(failed.changed == 0 && failed.events.isEmpty)
precondition(CloudPlayStore.shared.pendingInferredNativeEvents().isEmpty)
precondition(sqlite3_exec(db, "DROP TRIGGER fail_baseline_commit", nil, nil, nil) == SQLITE_OK)
sqlite3_close(db)

let one = reconcile([sample(pidA,"TR03210",5,1000.625), sample(pidPlain,"TR03205",8,800.25)])
precondition(one.events.count == 1)
precondition(one.events[0].eventId == "apple-music:71259714d93d7400:1000625:c:1:900125")
precondition(one.events[0].sample.trackId == "TR03210")
precondition(one.events[0].residualCount == 0)
let repeated = reconcile([sample(pidA,"TR03210",5,1000.625), sample(pidPlain,"TR03205",8,800.25)])
precondition(repeated.changed == 0 && repeated.events.isEmpty)
let durablePending = CloudPlayStore.shared.pendingInferredNativeEvents()
precondition(durablePending.count == 1)
precondition(durablePending[0].startedAt == 761 && durablePending[0].completedAt == 1001)
precondition(CloudPlayStore.shared.acknowledgeInferredNativeEvents(Set([durablePending[0].eventId])) == 1)
precondition(CloudPlayStore.shared.pendingInferredNativeEvents().isEmpty)

// A distinct inferred event stays exportable until canonical server identity
// arrives, even if the process dies before a UserDefaults outbox callback.
let retry = reconcile([sample(pidA,"TR03210",6,1600.625), sample(pidPlain,"TR03205",8,800.25)])
precondition(retry.events.count == 1)
precondition(CloudPlayStore.shared.pendingInferredNativeEvents().count == 1)
precondition(sqlite3_open(ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"], &db) == SQLITE_OK)
precondition(sqlite3_exec(db, "UPDATE plays SET server_id=17261 WHERE play_id='apple-music:71259714d93d7400:1600625:c:1:1000625'", nil, nil, nil) == SQLITE_OK)
sqlite3_close(db)
precondition(CloudPlayStore.shared.pendingInferredNativeEvents().isEmpty)

let gap = reconcile([sample(pidA,"TR03210",9,2200.5), sample(pidPlain,"TR03205",8,800.25)])
precondition(gap.events.count == 1 && gap.events[0].deltaCount == 3 && gap.residual == 2)
precondition(gap.events[0].eventId.hasSuffix(":c:3:1600625"))

// A live native event for the same exact PID/time suppresses inferred delivery.
_ = CloudPlayStore.shared.save(CloudPlayEvent(eventId:"live-overlap", persistentId:pidPlain,
  trackId:"TR03205", title:"Lord Hypnos", artist:"In Flames", album:"The Jester Race",
  startedAt:1360, completedAt:1600, duration:240, device:"ios"))
let liveOverlap = reconcile([sample(pidA,"TR03210",9,2200.5), sample(pidPlain,"TR03205",9,1600.2)])
precondition(liveOverlap.events.count == 1) // independent AP evidence awaits reconciliation
precondition(liveOverlap.recognized.count == 1)

// A Last.fm-first logical play remains exportable so the Worker can promote it
// in place when this exact native observation arrives.
let pidC = "03C96780C468CF26"
_ = reconcile([sample(pidC,"TR03158",2,1700)])
_ = CloudPlayStore.shared.save(CloudPlayEvent(eventId:"lastfm-overlap", trackId:"TR03158",
  title:"Artifacts of the Black Rain", artist:"In Flames", album:"The Jester Race",
  startedAt:1760, completedAt:1900, duration:140, device:"lastfm", source:"lastfm", lastfmUts:1900))
let lastfmOverlap = reconcile([sample(pidC,"TR03158",3,1900.4)])
precondition(lastfmOverlap.events.count == 1)
precondition(lastfmOverlap.events[0].startedAt == 1660)
precondition(lastfmOverlap.events[0].completedAt == 1900)

// Physical Test2 shape: MPMedia publishes the completion timestamp before the
// matching playCount. Preserve the old baseline through the bounded retry,
// then emit once using the exact-PID durable observed start.
let pidBalance = "708BBDEE41A3100B"
_ = reconcile([sample(pidBalance,"TR01568",3,1773590645.96933)])
let stale = reconcile([sample(pidBalance,"TR01568",3,1795821274.95065,1795821116.8096862,157)], false)
precondition(stale.changed == 0 && stale.deferred == 1 && stale.events.isEmpty)
let fresh = reconcile([sample(pidBalance,"TR01568",4,1795821274.95065,1795821116.8096862,157)], false)
precondition(fresh.events.count == 1 && fresh.events[0].startedAt == 1795821117)
precondition(fresh.events[0].completedAt == 1795821275 && fresh.recognized.count == 1)

// Crash boundary: the inferred event is already committed in SQLite, but the
// MainActor/UserDefaults delivery callback has not run. The exact production
// legacy-recovery predicate must observe the cross-ID native overlap and refuse
// to create a second native-recovered event.
let balanceObservation = DurablePlaybackObservation(
  persistentId: pidBalance, trackId: "TR01568", title: "The Balance",
  artist: "Jacob LaVallee", album: "The Balance - EP", startedAt: 1795821116.8096862,
  observedAt: 1795821376.1490169, elapsed: 157.2722902494331, duration: 157.272,
  baselineLastPlayedAt: 1773590645.9693341, baselinePlayCount: 3
)
let legacyRecovery = SuspendedPlaybackReconciler.recovery(
  observation: balanceObservation, currentPersistentId: nil, currentIsPlaying: false,
  lastPlayedAt: 1795821274.95065, playCount: 4, now: 1795821381
)!
let suppressLegacyAfterCrash = SuspendedPlaybackReconciler.alreadyRecorded(
  observation: balanceObservation, recovery: legacyRecovery,
  nativeOverlap: { persistentId, trackId, startedAt, completedAt in
    CloudPlayStore.shared.hasExactNativePlayOverlap(
      persistentId: persistentId, trackId: trackId,
      startedAt: startedAt, completedAt: completedAt
    )
  }
)
precondition(suppressLegacyAfterCrash)
precondition(sqlite3_open(ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"], &db) == SQLITE_OK)
var duplicateCount: Int32 = -1
let countCallback: sqlite3_callback = { context, count, values, _ in
  guard let context, count > 0, let value = values?[0] else { return 0 }
  context.assumingMemoryBound(to: Int32.self).pointee = Int32(String(cString:value)) ?? -1
  return 0
}
precondition(sqlite3_exec(db, "SELECT COUNT(*) FROM play_events WHERE event_id LIKE 'native-recovered:%'", countCallback, &duplicateCount, nil) == SQLITE_OK)
sqlite3_close(db)
precondition(duplicateCount == 0)
let freshRepeat = reconcile([sample(pidBalance,"TR01568",4,1795821274.95065,1795821116.8096862,157)], true)
precondition(freshRepeat.changed == 0 && freshRepeat.events.isEmpty)

// If no count ever arrives, only the final settled retry advances the date;
// subsequent lifecycle retries remain write-free.
let pidDateOnly = "FFFFFFFFFFFFFFDD"
_ = reconcile([sample(pidDateOnly,"TRDATE",2,100)])
let dateOnlyDeferred = reconcile([sample(pidDateOnly,"TRDATE",2,200)], false)
precondition(dateOnlyDeferred.changed == 0 && dateOnlyDeferred.deferred == 1)
let dateOnlySettled = reconcile([sample(pidDateOnly,"TRDATE",2,200)], true)
precondition(dateOnlySettled.changed == 0 && dateOnlySettled.deferred == 1 && dateOnlySettled.events.isEmpty)
let dateOnlyRepeat = reconcile([sample(pidDateOnly,"TRDATE",2,200)], true)
precondition(dateOnlyRepeat.changed == 0 && dateOnlyRepeat.events.isEmpty)
let dateWithEvidence = reconcile([sample(pidDateOnly,"TRDATE",2,1000,760)], true)
precondition(dateWithEvidence.events.count == 1)
let countLate = reconcile([sample(pidDateOnly,"TRDATE",3,1000,760)], true)
precondition(countLate.events.count == 1 && countLate.changed == 1)
precondition(countLate.events[0].eventId.hasSuffix(":c:1:100000"))
let nextCompletion = reconcile([sample(pidDateOnly,"TRDATE",4,1500,1260)], true)
precondition(nextCompletion.events.count == 1)


// Mac AP evidence follows the same baseline/delayed-counter rules and durable export.
let macPID = "ABCDEF1234567890"
_ = reconcile([sample(macPID,"TRMAC",2,100)], true, "mac")
let macAP = reconcile([sample(macPID,"TRMAC",2,1000,760)], true, "mac")
precondition(macAP.events.count == 1 && macAP.events[0].eventId == "apple-music:abcdef1234567890:1000000")
precondition(CloudPlayStore.shared.pendingInferredNativeEvents().contains { $0.eventId == macAP.events[0].eventId && $0.device == "mac" })
let macLate = reconcile([sample(macPID,"TRMAC",3,1000,760)], true, "mac")
precondition(macLate.events.count == 1 && macLate.changed == 1)
precondition(macLate.events[0].eventId.hasSuffix(":c:1:100000"))

// A long track derives its start by subtracting duration from Apple's raw
// completion timestamp, so a Last.fm start remains inside the reconciliation
// window instead of being shifted to the end of the song.
let pidLong = "FFFFFFFFFFFFFFEE"
_ = reconcile([sample(pidLong,"TRLONG",0,1000,nil,600)])
_ = CloudPlayStore.shared.save(CloudPlayEvent(eventId:"lastfm-long", trackId:"TRLONG",
  title:"Song TRLONG", artist:"In Flames", album:"The Jester Race",
  startedAt:2000, completedAt:2600, duration:600, device:"lastfm", source:"lastfm", lastfmUts:2000))
let longTrack = reconcile([sample(pidLong,"TRLONG",1,2600,nil,600)])
precondition(longTrack.events.count == 1 && longTrack.events[0].startedAt == 2000)
precondition(longTrack.events[0].completedAt == 2600)

// Physical build-227 fixture: Apple reported Midnight Sea's raw
// lastPlayedDate at 06:30:29.025. That timestamp is the completion shown by
// Recent; never add the track duration a second time (the old client displayed
// a later synthesized completion rather than Apple's raw completion).
let pidMidnight = "664A24924D448B71"
_ = reconcile([sample(pidMidnight,"TR01630",7,1774153004,nil,182)])
let midnight = reconcile([sample(pidMidnight,"TR01630",8,1795822229.02486,nil,182)])
precondition(midnight.events.count == 1)
precondition(midnight.events[0].startedAt == 1795822047)
precondition(midnight.events[0].completedAt == 1795822229)
precondition(midnight.events[0].eventId == "apple-music:664a24924d448b71:1795822229025:c:1:1774153004000")

// Pirates: count catches up at an already consumed date, then a fresh play.
let piratesPID = "000000000065FEFF"
_ = reconcile([sample(piratesPID,"TR03239",6,1000)])
let catchup = reconcile([sample(piratesPID,"TR03239",7,1000)])
precondition(catchup.changed == 1 && catchup.events.isEmpty)
precondition(reconcile([sample(piratesPID,"TR03239",7,1000)]).changed == 0)
let piratesNext = reconcile([sample(piratesPID,"TR03239",8,2000)])
precondition(piratesNext.events.count == 1 && piratesNext.residual == 0)
precondition(piratesNext.events[0].eventId.hasSuffix(":c:1:1000000"))
// A stale read cannot rewind either watermark and later replay the delta.
precondition(reconcile([sample(piratesPID,"TR03239",7,1000)]).changed == 0)
precondition(reconcile([sample(piratesPID,"TR03239",8,2000)]).events.isEmpty)
// Count-first: later real Apple date is still recognized without a checkpoint.
let countFirstPID = "FFFFFFFFFFFFFFCF"
_ = reconcile([sample(countFirstPID,"TRCF",3,1000)])
precondition(reconcile([sample(countFirstPID,"TRCF",4,1000)]).events.isEmpty)
let countFirstDate = reconcile([sample(countFirstPID,"TRCF",4,1500)])
precondition(countFirstDate.events.count == 1 && countFirstDate.residual == 0)
precondition(reconcile([sample(countFirstPID,"TRCF",4,1500)]).events.isEmpty)
// A -> B -> A -> C while asleep retains two A counts when the date advances.
let repeatPID = "FFFFFFFFFFFFFFAB"
_ = reconcile([sample(repeatPID,"TRAB",3,1000)])
let repeatedA = reconcile([sample(repeatPID,"TRAB",5,2000)])
precondition(repeatedA.events.count == 1 && repeatedA.residual == 1)
// Same-clock ambiguous increments remain durable evidence, not fake clocks.
precondition(sqlite3_open(ProcessInfo.processInfo.environment["MUSIC_STATS_TEST_DB"], &db) == SQLITE_OK)
var evidenceCount: Int32 = -1
precondition(sqlite3_exec(db, "SELECT COUNT(*) FROM native_play_count_observations WHERE persistent_id IN ('000000000065FEFF','FFFFFFFFFFFFFFCF')", countCallback, &evidenceCount, nil) == SQLITE_OK)
precondition(evidenceCount == 2)
sqlite3_close(db)

let bulk = (0..<3024).map { index in
    sample(String(format:"%016llX", UInt64(index + 100)), "TR\(String(format:"%05d", index))", 0, nil)
}
let bulkSeed = reconcile(bulk)
let bulkRepeat = reconcile(bulk)
precondition(bulkSeed.changed == 3024 && bulkSeed.events.isEmpty)
precondition(bulkRepeat.changed == 0 && bulkRepeat.events.isEmpty)
let status = CloudPlayStore.shared.status()
let output: [String:Any] = [
  "baselines":status["nativePlayBaselines"]!, "residual":status["nativePlayResidual"]!,
  "event":one.events[0].eventId, "gapEvents":gap.events.count,
  "bulkSeedMs":bulkSeed.durationMs, "bulkRepeatMs":bulkRepeat.durationMs,
]
print(String(data:try! JSONSerialization.data(withJSONObject:output),encoding:.utf8)!)
`);
  const binary = join(temp, 'native-play-baseline');
  execFileSync('xcrun', ['swiftc', '-swift-version', '5', '-framework', 'CloudKit', '-framework', 'CryptoKit', '-lsqlite3',
    resolve('ios/App/App/PlaylistRosterStore.swift'), storeFile, harness, '-o', binary], {stdio: 'pipe'});
  const output = JSON.parse(execFileSync(binary, {encoding: 'utf8', env: {...process.env, MUSIC_STATS_TEST_DB: db}}).trim());
  assert.equal(output.baselines, 3035);
  assert.equal(output.residual, 3);
  assert.equal(output.event, 'apple-music:71259714d93d7400:1000625:c:1:900125');
  assert.equal(output.gapEvents, 1);
  assert.ok(output.bulkSeedMs < 500, `3024-row seed took ${output.bulkSeedMs}ms`);
  assert.ok(output.bulkRepeatMs < 250, `3024-row unchanged compare took ${output.bulkRepeatMs}ms`);
  console.log(`native baseline 3024 rows: seed=${output.bulkSeedMs.toFixed(2)}ms unchanged=${output.bulkRepeatMs.toFixed(2)}ms`);
  assert.equal(execFileSync('sqlite3', [db, 'PRAGMA quick_check'], {encoding: 'utf8'}).trim(), 'ok');
  assert.equal(execFileSync('sqlite3', [db, 'SELECT COUNT(*) FROM native_play_baseline'], {encoding: 'utf8'}).trim(), '3035');
});

test('foreground scan reuses the existing query and yields bounded primitive slices', () => {
  const bridge = readFileSync('ios/App/App/PebbleMusicBridge.swift', 'utf8');
  const index = bridge.slice(bridge.indexOf('private func refreshLibraryTrackIndex('), bridge.indexOf('func localLibrarySnapshot()'));
  assert.match(index, /guard let items = StatsSafeSongItems\(\) else \{ return \}/);
  assert.match(index, /if scheduleNativeBaseline[\s\S]*scheduleNativePlayBaselineScan\(reusing: items\)/);
  assert.match(index, /nativePlayBaselineRetryWorkItems\.forEach \{ \$0\.cancel\(\) \}/);
  assert.match(index, /let retryNeeded = NativePlayBaselineRetryPolicy\.needsSettledRetry/);
  assert.match(index, /attempt: 0, settled: !retryNeeded/);
  assert.match(index, /if retryNeeded \{[\s\S]*\[2\.5, 7\.5\]/);
  assert.match(index, /\[2\.5, 7\.5\]/);
  assert.match(index, /cycle == self\.nativePlayBaselineCycle/);
  assert.match(index, /settled: attempt == delays.count/);
  assert.match(index, /nativePlayBaselineIndex \+ 160/);
  assert.match(index, /DispatchQueue\.main\.asyncAfter\(deadline: \.now\(\) \+ 0\.75\)/);
  assert.match(index, /CloudPlayStore\.shared\.reconcileNativePlayBaselines\(samples, settled: settled\)/);
  assert.match(bridge, /timestampProvenance:[^\n]*hasPrefix\("apple-music:"\)[\s\S]*mpmedia-lastPlayedDate-completion/);
  assert.match(bridge, /timestampProvenance: "mpmedia-lastPlayedDate-completion"/);
  assert.doesNotMatch(bridge, /mpmedia-lastPlayedDate-start/);
  assert.doesNotMatch(index, /if !result\.recognized\.isEmpty/);
  assert.match(index, /os_signpost\(\.begin[\s\S]*os_signpost\(\.end/);
});
