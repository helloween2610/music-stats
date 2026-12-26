import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const bridge = readFileSync('ios/App/App/PebbleMusicBridge.swift', 'utf8');

function swiftRecoveryModels() {
  const start = bridge.indexOf('struct DurablePlaybackObservation: Codable');
  const end = bridge.indexOf('private struct LastfmTrackStats', start);
  assert.ok(start >= 0 && end > start, 'pure Swift recovery models must remain extractable');
  return bridge.slice(start, end).replace(
    /private struct ActiveBonusPlayIntent: Codable \{[\s\S]*?\n\}\n/,
    '',
  );
}

test('suspended playback recovery is exact, bounded and deterministically idempotent', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stats-suspended-playback-'));
  const source = join(dir, 'main.swift');
  writeFileSync(source, `
import Foundation
${swiftRecoveryModels()}

func observation(_ pid: String, _ title: String, _ started: Double, _ duration: Double) -> DurablePlaybackObservation {
  DurablePlaybackObservation(
    persistentId: pid, trackId: title == "Lord Hypnos 1.1" ? "TR03210" : "TR03158",
    title: title, artist: "In Flames", album: "The Jester Race (Black Ash-Inheritance Version)",
    startedAt: started, observedAt: started + 8, elapsed: 8, duration: duration,
    baselineLastPlayedAt: started - 86400, baselinePlayCount: 4
  )
}

let nearEnd = DurablePlaybackObservation(persistentId: "ARMADA", trackId: "TR03253",
  title: "Armada", artist: "Visions of Atlantis", album: "Pirates II", startedAt: 1000,
  observedAt: 1237.47, elapsed: 237.47, duration: 243.33, baselineLastPlayedAt: 100, baselinePlayCount: 1)
let pending = PendingPlaybackEvidence.retaining([], adding: nearEnd, now: 2100)
precondition(pending.count == 1)
precondition(PendingPlaybackEvidence.retaining(pending, adding: nearEnd, now: 2101).count == 1)
precondition(PendingPlaybackEvidence.retaining(pending, adding: nil, now: 1237.47 + 8*86400).isEmpty)
precondition(SuspendedPlaybackReconciler.recovery(observation: nearEnd,
  currentPersistentId: "NEXT", currentIsPlaying: true, lastPlayedAt: 100, playCount: 1, now: 2100) == nil)
let afterRestart = try! JSONDecoder().decode([DurablePlaybackObservation].self, from: JSONEncoder().encode(pending))
precondition(afterRestart.count == 1 && afterRestart[0].elapsed == 237.47)

let artifacts = observation("03C96780C468CF26", "Artifacts of the Black Rain", 1000, 195)
let lord = observation("71259714D93D7400", "Lord Hypnos 1.1", 2000, 252)
let plainLordPID = "7164CB9241801B2E"
let first = SuspendedPlaybackReconciler.recovery(
  observation: artifacts, currentPersistentId: lord.persistentId, currentIsPlaying: true,
  lastPlayedAt: 1195, playCount: 5, now: 2260
)
let second = SuspendedPlaybackReconciler.recovery(
  observation: lord, currentPersistentId: plainLordPID, currentIsPlaying: false,
  lastPlayedAt: 2252, playCount: 5, now: 2260
)
let repeated = SuspendedPlaybackReconciler.recovery(
  observation: lord, currentPersistentId: plainLordPID, currentIsPlaying: false,
  lastPlayedAt: 2252, playCount: 5, now: 2260
)
let current = SuspendedPlaybackReconciler.recovery(
  observation: lord, currentPersistentId: lord.persistentId, currentIsPlaying: true,
  lastPlayedAt: 2252, playCount: 5, now: 2260
)
let stopped = SuspendedPlaybackReconciler.recovery(
  observation: lord, currentPersistentId: lord.persistentId.lowercased(), currentIsPlaying: false,
  lastPlayedAt: 2252, playCount: 4, now: 2260
)
let tooEarly = SuspendedPlaybackReconciler.recovery(
  observation: lord, currentPersistentId: plainLordPID, currentIsPlaying: false,
  lastPlayedAt: 2200, playCount: 4, now: 2260
)
let balance = DurablePlaybackObservation(
  persistentId: "708BBDEE41A3100B", trackId: "TR01568", title: "The Balance",
  artist: "Jacob LaVallee", album: "The Balance - EP", startedAt: 1795821116.8096862,
  observedAt: 1795821376.1490169, elapsed: 157.2722902494331, duration: 157.272,
  baselineLastPlayedAt: 1773590645.9693341, baselinePlayCount: 3
)
let balanceRecovery = SuspendedPlaybackReconciler.recovery(
  observation: balance, currentPersistentId: nil, currentIsPlaying: false,
  lastPlayedAt: 1795821274.95065, playCount: 4, now: 1795821381
)
let pirates = observation("000000000065feff", "Pirates Will Return", 1796643561, 368)
precondition(SuspendedPlaybackReconciler.recovery(observation: pirates,
  currentPersistentId: nil, currentIsPlaying: false,
  lastPlayedAt: 1796643404.324, playCount: 5, now: 1796645000) == nil)
let exact = SuspendedPlaybackReconciler.recovery(observation: artifacts,
  currentPersistentId: nil, currentIsPlaying: false,
  lastPlayedAt: 1194, playCount: 5, now: 1300)
precondition(exact?.completedAt == 1194)
precondition(SuspendedPlaybackReconciler.recovery(observation: artifacts,
  currentPersistentId: nil, currentIsPlaying: false,
  lastPlayedAt: nil, playCount: 14, now: 3000) == nil)
precondition(SuspendedPlaybackReconciler.recovery(observation: artifacts,
  currentPersistentId: nil, currentIsPlaying: false,
  lastPlayedAt: 1301, playCount: 5, now: 1300) == nil)
print([first!.eventId, second!.eventId, repeated!.eventId, current == nil ? "nil" : "bad",
  stopped!.eventId, balanceRecovery!.eventId, tooEarly == nil ? "nil" : "bad",
  balance.matchesNativePlay(persistentId:"708bbdee41a3100b", startedAt:1795821117, completedAt:1795821275) ? "match" : "bad",
  balance.matchesNativePlay(persistentId:plainLordPID, startedAt:1795821117, completedAt:1795821275) ? "bad" : "isolated",
  [
    NativePlayBaselineRetryPolicy.needsSettledRetry(hasDurableObservation:false,isPlaying:false),
    NativePlayBaselineRetryPolicy.needsSettledRetry(hasDurableObservation:true,isPlaying:false),
    NativePlayBaselineRetryPolicy.needsSettledRetry(hasDurableObservation:false,isPlaying:true),
  ].map(String.init).joined(separator:"|")].joined(separator: "\\n"))
`);
  const lines = execFileSync('xcrun', ['swift', source], {encoding: 'utf8'}).trim().split('\n');
  assert.deepEqual(lines, [
    'native-recovered:03c96780c468cf26:1195',
    'native-recovered:71259714d93d7400:2252',
    'native-recovered:71259714d93d7400:2252',
    'nil',
    'native-recovered:71259714d93d7400:2252',
    'native-recovered:708bbdee41a3100b:1795821275',
    'nil',
    'match',
    'isolated',
    'false|true|true',
  ]);

  const db = join(dir, 'plays.sqlite3');
  execFileSync('sqlite3', [db, 'CREATE TABLE play_events(event_id TEXT PRIMARY KEY, persistent_id TEXT, track_id TEXT);']);
  for (const id of [lines[1], lines[2]]) {
    execFileSync('sqlite3', [db, `INSERT OR IGNORE INTO play_events VALUES('${id}','71259714D93D7400','TR03210');`]);
  }
  const rows = execFileSync('sqlite3', [db, 'SELECT event_id,persistent_id,track_id FROM play_events;'], {encoding: 'utf8'}).trim();
  assert.equal(rows, 'native-recovered:71259714d93d7400:2252|71259714D93D7400|TR03210');
  assert.doesNotMatch(rows, /7164CB9241801B2E|TR03205/);
});

test('foreground hooks reconcile before refreshing the current player snapshot', () => {
  const resume = bridge.slice(bridge.indexOf('func resumeBridge()'), bridge.indexOf('func prepareForBackground()'));
  assert.match(resume, /reconcileSuspendedPlaybackIfNeeded\(\)\s*refreshNowPlaying\(\)/);
  assert.match(bridge, /suspendedPlaybackObservationKey = "statsSuspendedPlaybackObservationV1"/);
  assert.match(bridge, /eventId: eventID \?\? UUID\(\)\.uuidString\.lowercased\(\)/);
  assert.match(bridge, /events\.contains\(where: \{ \$0\.eventId == event\.eventId \}\)/);
  const recovery = bridge.slice(bridge.indexOf('private func reconcileSuspendedPlaybackIfNeeded()'), bridge.indexOf('private func repairKnownInvalidCompletedPlaysIfNeeded()'));
  assert.doesNotMatch(recovery, /enqueueNativeCompletedPlay|recordCompletedLastPlayed|recordPlaybackHistory/);
  assert.match(recovery, /native-recovery-deferred-to-ap/);
  assert.match(bridge, /for inference in result\.recognized[\s\S]*consumeDurablePlaybackObservation\(matching: inference\)/);
});

test('ordinary completion requires forward progress observed after the initial snapshot', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stats-playback-arming-'));
  const source = join(dir, 'main.swift');
  writeFileSync(source, `
import Foundation
${swiftRecoveryModels()}

var resumedNearEnd = PlaybackCompletionArmState()
resumedNearEnd.observe(previousElapsed: 190, elapsed: 195, duration: 195,
  previouslyPlaying: true, continuouslyObserved: true)

var genuine = PlaybackCompletionArmState()
genuine.observe(previousElapsed: 0, elapsed: 3, duration: 195,
  previouslyPlaying: true, continuouslyObserved: true)
genuine.observe(previousElapsed: 3, elapsed: 7, duration: 195,
  previouslyPlaying: true, continuouslyObserved: true)

var interruptedBeforeArming = PlaybackCompletionArmState()
interruptedBeforeArming.observe(previousElapsed: 20, elapsed: 23, duration: 195,
  previouslyPlaying: true, continuouslyObserved: true)
interruptedBeforeArming.observe(previousElapsed: 23, elapsed: 190, duration: 195,
  previouslyPlaying: true, continuouslyObserved: false)

var armedBeforePause = PlaybackCompletionArmState()
armedBeforePause.observe(previousElapsed: 10, elapsed: 17, duration: 195,
  previouslyPlaying: true, continuouslyObserved: true)
armedBeforePause.observe(previousElapsed: 17, elapsed: 17, duration: 195,
  previouslyPlaying: false, continuouslyObserved: false)
armedBeforePause.observe(previousElapsed: 190, elapsed: 195, duration: 195,
  previouslyPlaying: true, continuouslyObserved: true)

var observedSeek = PlaybackCompletionArmState()
observedSeek.observe(previousElapsed: 20, elapsed: 190, duration: 195,
  previouslyPlaying: true, continuouslyObserved: true)

print([resumedNearEnd.armed, genuine.armed, interruptedBeforeArming.armed,
  armedBeforePause.armed, observedSeek.armed].map(String.init).joined(separator: "|"))
`);
  const row = execFileSync('xcrun', ['swift', source], {encoding: 'utf8'}).trim();
  assert.equal(row, 'false|true|false|false|true');

  const tracker = bridge.slice(
    bridge.indexOf('private func updatePlaybackCompletionTracking('),
    bridge.indexOf('private func recordCompletedPlayback(', bridge.indexOf('private func updatePlaybackCompletionTracking(')),
  );
  assert.match(tracker, /trackedPlaybackCompletionArm\.armed,[\s\S]*previousReachedEnd/);
  assert.match(tracker, /stoppedAtEnd[\s\S]*continuouslyObserved[\s\S]*trackedPlaybackCompletionArm\.armed/);
  assert.match(tracker, /trackedPlaybackCompletionArm\.reset\(\)/);
});
