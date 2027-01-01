import CloudKit
import CryptoKit
import Foundation
import SQLite3

/// Pure, reversible display/stat grouping loaded from the mirrored settings
/// row. Track IDs, play rows and the original album metadata are never changed.
struct NativeAlbumGroupResolver {
    struct Rule {
        let artist: String
        let target: String
        let titles: Set<String>
    }

    private(set) var rules: [Rule]

    static func normalized(_ value: String) -> String {
        value.precomposedStringWithCanonicalMapping
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
    }

    init(settingsJSON: String?) {
        let builtIn = Rule(
            artist: Self.normalized("In Flames"),
            target: "The Jester Race",
            titles: Set([
                Self.normalized("The Jester Race"),
                Self.normalized("The Jester Race (Black Ash-Inheritance Version)"),
            ])
        )
        var parsed: [Rule] = []
        if let settingsJSON, let data = settingsJSON.data(using: .utf8),
           let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let input = (root["settings"] as? [String: Any]) ?? root
            for value in (input["groups"] as? [[String: Any]]) ?? [] {
                guard let rawArtist = value["artist"] as? String,
                      let rawTarget = value["target"] as? String,
                      let rawEditions = value["editions"] as? [String] else { continue }
                let artist = rawArtist.trimmingCharacters(in: .whitespacesAndNewlines)
                let target = rawTarget.trimmingCharacters(in: .whitespacesAndNewlines)
                let targetKey = Self.normalized(target)
                let editions = rawEditions
                    .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                    .filter { !$0.isEmpty && Self.normalized($0) != targetKey }
                guard !artist.isEmpty, !target.isEmpty, !editions.isEmpty else { continue }
                let titles = Set([targetKey] + editions.map(Self.normalized))
                // The built-in Jester behavior is immutable. A saved rule that
                // overlaps its source edition cannot replace or disable it.
                if Self.normalized(artist) == builtIn.artist && !titles.isDisjoint(with: builtIn.titles) { continue }
                parsed.append(Rule(artist: Self.normalized(artist), target: target, titles: titles))
            }
        }
        rules = [builtIn] + parsed
    }

    func canonicalTitle(artist: String, album: String) -> String {
        let artistKey = Self.normalized(artist), albumKey = Self.normalized(album)
        return rules.first { $0.artist == artistKey && $0.titles.contains(albumKey) }?.target
            ?? album.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func canonicalKey(artist: String, album: String) -> String {
        Self.normalized(artist) + "\u{1f}" + Self.normalized(canonicalTitle(artist: artist, album: album))
    }
}

extension CloudPlayStore: PlaylistRosterDatabase {}

/// Start random collections uniformly without changing explicit song selections.
enum RandomSessionSelection {
    static func select<T>(_ items: [T], mode: String, sleepCount: Int = 3, shuffle: Bool = true, duration: (T) -> Double) -> [T] {
        guard mode == "sleep" || mode == "work" else { return items }
        let ordered = shuffle ? items.shuffled() : items
        if mode == "sleep" { return Array(ordered.prefix(sleepCount == 5 ? 5 : 3)) }
        var remaining = 2700.0
        return ordered.filter { item in
            let seconds = duration(item)
            guard seconds.isFinite, seconds > 0, seconds <= remaining else { return false }
            remaining -= seconds
            return true
        }
    }
}

/// A duration cap is a queue selection, not a timer and never a Sleep bonus session.
enum QueueLastPlayedOrder {
    static func oldestFirst<T>(_ items: [T], lastPlayed: (T) -> Date?) -> [T] {
        items.enumerated().sorted { lhs, rhs in
            let a = lastPlayed(lhs.element)?.timeIntervalSince1970 ?? 0
            let b = lastPlayed(rhs.element)?.timeIntervalSince1970 ?? 0
            return a == b ? lhs.offset < rhs.offset : a < b
        }.map { $0.element }
    }
}

struct CanonicalLastPlayedLookup {
    let byPersistentID: [String: Date]
    let byArtistTitle: [String: Date]

    static func normalizedPart(_ value: String?) -> String {
        (value ?? "").precomposedStringWithCanonicalMapping
            .trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    func effectiveLastPlayed(persistentID: String?, artist: String?, title: String?, deviceDate: Date?) -> Date? {
        var best = deviceDate
        if let pid = persistentID?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased(),
           !pid.isEmpty, let canonical = byPersistentID[pid],
           best == nil || canonical > best! {
            best = canonical
        }
        let keyArtist = Self.normalizedPart(artist)
        let keyTitle = Self.normalizedPart(title)
        if !keyArtist.isEmpty, !keyTitle.isEmpty,
           let canonical = byArtistTitle["\(keyArtist)\u{1f}\(keyTitle)"],
           best == nil || canonical > best! {
            best = canonical
        }
        return best
    }
}

enum QueueDurationLimit {
    static func select<T>(_ items: [T], minutes: Double?, shuffle: Bool = false, duration: (T) -> Double) throws -> [T] {
        guard let minutes else { return items }
        func invalid(_ message: String) -> NSError { NSError(domain: "QueueDurationLimit", code: 400, userInfo: [NSLocalizedDescriptionKey: message]) }
        guard minutes.isFinite, minutes >= 1, minutes <= 1440, minutes.rounded() == minutes else {
            throw invalid("Nhập số nguyên từ 1 đến 1440 phút.")
        }
        guard let first = items.first else { throw invalid("Hàng chờ trống.") }
        var remaining = minutes * 60
        let firstDuration = duration(first)
        guard firstDuration.isFinite, firstDuration > 0 else { throw invalid("Chưa có thời lượng bài đã chọn.") }
        guard firstDuration <= remaining else { throw invalid("Giới hạn phải đủ để phát trọn bài đã chọn.") }
        remaining -= firstDuration
        var result = [first]
        let tail = shuffle ? Array(items.dropFirst()).shuffled() : Array(items.dropFirst())
        if !shuffle {
            for item in tail {
                let seconds = duration(item)
                guard seconds.isFinite, seconds > 0 else { throw invalid("Chưa đủ thời lượng để giới hạn hàng chờ.") }
                if seconds > remaining { break }
                result.append(item)
                remaining -= seconds
            }
            return result
        }
        // Validate durations and run fast greedy pass first
        var tailDurations: [Int] = []
        tailDurations.reserveCapacity(tail.count)
        for item in tail {
            let seconds = duration(item)
            guard seconds.isFinite, seconds > 0 else { throw invalid("Chưa đủ thời lượng để giới hạn hàng chờ.") }
            tailDurations.append(Int(seconds.rounded()))
        }
        let target = max(0, Int(remaining.rounded()))
        var greedyIdx: [Int] = []
        var greedyUsed = 0
        for (idx, sec) in tailDurations.enumerated() {
            if greedyUsed + sec <= target {
                greedyIdx.append(idx)
                greedyUsed += sec
            }
        }
        if target - greedyUsed <= 30 {
            for idx in greedyIdx { result.append(tail[idx]) }
            return result
        }
        // Exact-fit 5-second bucket DP on up to 64 shuffled tail candidates (±30s tolerance)
        let maxOvershoot = 30
        let maxAllowed = target + maxOvershoot
        let pool = tailDurations.enumerated().filter { $0.element <= maxAllowed }.prefix(64)
        let poolArr = Array(pool)
        let step = 5
        let maxBucket = min(2000, (maxAllowed + step - 1) / step)
        if !poolArr.isEmpty, maxBucket > 0 {
            var reachable = Array(repeating: false, count: maxBucket + 1)
            var pickedPool = Array(repeating: -1, count: maxBucket + 1)
            var prevBucket = Array(repeating: -1, count: maxBucket + 1)
            var exactSec = Array(repeating: 0, count: maxBucket + 1)
            reachable[0] = true
            for (pIdx, entry) in poolArr.enumerated() {
                let sec = entry.element
                let w = max(1, (sec + step / 2) / step)
                if w > maxBucket { continue }
                for b in stride(from: maxBucket, through: w, by: -1) {
                    if !reachable[b] && reachable[b - w] {
                        let nextSec = exactSec[b - w] + sec
                        if nextSec <= maxAllowed {
                            reachable[b] = true
                            pickedPool[b] = pIdx
                            prevBucket[b] = b - w
                            exactSec[b] = nextSec
                        }
                    }
                }
            }
            var bestBucket = 0
            var bestErr = target
            var bestOver = false
            for b in 1...maxBucket where reachable[b] {
                let sec = exactSec[b]
                let over = sec > target
                let err = abs(sec - target)
                if err < bestErr || (err == bestErr && !over && bestOver) {
                    bestErr = err
                    bestBucket = b
                    bestOver = over
                }
            }
            var chosen: [Int] = []
            var cur = bestBucket
            while cur > 0 && pickedPool[cur] >= 0 {
                chosen.append(poolArr[pickedPool[cur]].offset)
                cur = prevBucket[cur]
            }
            chosen.sort()
            let dpTotal = chosen.reduce(0) { $0 + tailDurations[$1] }
            if !chosen.isEmpty && abs(target - dpTotal) < abs(target - greedyUsed) {
                for idx in chosen { result.append(tail[idx]) }
                return result
            }
        }
        for idx in greedyIdx { result.append(tail[idx]) }
        return result
    }
}

enum RandomCollectionStart {
    static func index(count: Int, selected: Int, random: Bool, draw: (Range<Int>) -> Int = { Int.random(in: $0) }) -> Int {
        guard count > 0 else { return 0 }
        return random ? min(count - 1, max(0, draw(0..<count))) : min(count - 1, max(0, selected))
    }
}

/// Per-device mode: another device observing AP counts must not inherit it.
struct SleepListeningContext: Codable, Equatable {
    let sessionId: String
    let queueCount: Int
    let activatedAt: Int
    let mode: String?
    let sessionPosition: Int?
    init(sessionId: String, queueCount: Int, activatedAt: Int, mode: String? = nil, sessionPosition: Int? = nil) {
        self.sessionId = sessionId
        self.queueCount = queueCount
        self.activatedAt = activatedAt
        self.mode = (mode == "read" || mode == "work") ? mode : nil
        self.sessionPosition = (sessionPosition ?? 0) >= 1 ? sessionPosition : nil
    }
    var isReadMode: Bool { mode == "read" }
    var isWorkMode: Bool { mode == "work" }
    func withPosition(_ position: Int?) -> SleepListeningContext {
        SleepListeningContext(sessionId: sessionId, queueCount: queueCount, activatedAt: activatedAt, mode: mode, sessionPosition: position)
    }
    var creditMilli: Int {
        if isReadMode {
            if let pos = sessionPosition, pos >= 1 {
                if pos == 1 { return 700 }
                if pos == 2 { return 600 }
                return 500
            }
            return 600
        }
        if isWorkMode {
            if let pos = sessionPosition, pos >= 1 {
                if pos == 1 { return 500 }
                if pos == 2 { return 400 }
                return 300
            }
            return 400
        }
        if let pos = sessionPosition, pos >= 1 {
            if queueCount == 3 { return pos == 1 ? 500 : (pos == 2 ? 300 : 100) }
            if queueCount == 5 { return pos == 1 ? 400 : (pos == 2 ? 300 : 100) }
        }
        return max(100, Int((10.0 / Double(max(1, queueCount))).rounded()) * 100)
    }
    var json: String? { (try? JSONEncoder().encode(self)).flatMap { String(data: $0, encoding: .utf8) } }
    static func decode(_ json: String?) -> SleepListeningContext? {
        guard let data = json?.data(using: .utf8), let value = try? JSONDecoder().decode(Self.self, from: data),
              value.sessionId.hasPrefix("sleep:"), value.queueCount > 0, value.queueCount <= 100_000 else { return nil }
        return value
    }
}

enum SleepListeningMode {
    private static let key = "stats.sleep-listening.session.v1"
    private static let progressKey = "stats.sleep-listening.completed.v1"
    private static let positionKey = "stats.sleep-listening.position.v1"
    private static let recoveryKey = "stats.sleep-listening.recovery.v1"
    private struct PositionState: Codable {
        var sessionId: String
        var position: Int
        var lastPersistentID: String
    }
    private struct RecoverySession: Codable {
        var context: SleepListeningContext
        var persistentIDs: Set<String>
        var orderedPersistentIDs: [String]?
        var endedAt: Int?
        var completions: [String: Int]
    }
    struct RecoveryCandidate {
        let eventID: String
        let persistentID: String
        let completedAt: Int
    }
    private static func positionState() -> PositionState? {
        guard let data = UserDefaults.standard.data(forKey: positionKey) else { return nil }
        return try? JSONDecoder().decode(PositionState.self, from: data)
    }
    private static func savePositionState(_ state: PositionState?) {
        if let state, let data = try? JSONEncoder().encode(state) {
            UserDefaults.standard.set(data, forKey: positionKey)
        } else {
            UserDefaults.standard.removeObject(forKey: positionKey)
        }
    }
    private static func recoverySessions() -> [RecoverySession] {
        guard let data = UserDefaults.standard.data(forKey: recoveryKey) else { return [] }
        return (try? JSONDecoder().decode([RecoverySession].self, from: data)) ?? []
    }
    private static func saveRecoverySessions(_ rows: [RecoverySession]) {
        if let data = try? JSONEncoder().encode(Array(rows.suffix(32))) {
            UserDefaults.standard.set(data, forKey: recoveryKey)
        }
    }
    /// Read-only plan. The caller commits the play/outbox before consuming it.
    /// Only exact same-device queue members with a single corroborated AP play
    /// are supplied here; unlocated count deltas and other-device sync are not.
    static func recoveryContexts(_ candidates: [RecoveryCandidate]) -> [String: SleepListeningContext] {
        lock.lock(); defer { lock.unlock() }
        var sessions = recoverySessions()
        var result: [String: SleepListeningContext] = [:]
        for candidate in candidates.sorted(by: { ($0.completedAt, $0.eventID) < ($1.completedAt, $1.eventID) }) {
            guard let index = sessions.lastIndex(where: {
                candidate.completedAt >= $0.context.activatedAt &&
                ($0.endedAt == nil || candidate.completedAt <= $0.endedAt!) &&
                $0.persistentIDs.contains(candidate.persistentID.uppercased())
            }) else { continue }
            if sessions[index].completions[candidate.eventID] == nil {
                guard sessions[index].completions.count < sessions[index].context.queueCount else { continue }
                sessions[index].completions[candidate.eventID] = candidate.completedAt
            }
            let normalizedID = candidate.persistentID.uppercased()
            let orderedPos = sessions[index].orderedPersistentIDs?.firstIndex(of: normalizedID).map { $0 + 1 }
            let resolvedPos = orderedPos ?? max(1, sessions[index].completions.count)
            result[candidate.eventID] = sessions[index].context.withPosition(resolvedPos)
        }
        return result
    }
    private static let lock = NSLock()
    static func current() -> SleepListeningContext? {
        lock.lock(); defer { lock.unlock() }
        return SleepListeningContext.decode(UserDefaults.standard.string(forKey: key))
    }
    static func currentWithPosition() -> SleepListeningContext? {
        lock.lock(); defer { lock.unlock() }
        guard let value = SleepListeningContext.decode(UserDefaults.standard.string(forKey: key)) else { return nil }
        let pos: Int?
        if let state = positionState(), state.sessionId == value.sessionId, state.position >= 1 {
            pos = state.position
        } else {
            let doneCount = (UserDefaults.standard.stringArray(forKey: progressKey) ?? []).count
            pos = doneCount + 1
        }
        return value.withPosition(pos)
    }
    static func noteTrackStarted(persistentID: String) {
        let normalized = persistentID.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard !normalized.isEmpty else { return }
        lock.lock(); defer { lock.unlock() }
        guard let active = SleepListeningContext.decode(UserDefaults.standard.string(forKey: key)) else { return }
        if var state = positionState(), state.sessionId == active.sessionId {
            if state.lastPersistentID == normalized { return }
            state.position += 1
            state.lastPersistentID = normalized
            savePositionState(state)
        } else {
            let doneCount = (UserDefaults.standard.stringArray(forKey: progressKey) ?? []).count
            savePositionState(PositionState(sessionId: active.sessionId, position: max(1, doneCount + 1), lastPersistentID: normalized))
        }
    }
    static func configure(enabled: Bool, queueCount: Int, persistentIDs: [String] = [], mode: String = "sleep") -> SleepListeningContext? {
        lock.lock(); defer { lock.unlock() }
        if !enabled {
            var sessions = recoverySessions()
            if let active = SleepListeningContext.decode(UserDefaults.standard.string(forKey: key)),
               let index = sessions.lastIndex(where: { $0.context.sessionId == active.sessionId }) {
                sessions[index].endedAt = Int(Date().timeIntervalSince1970)
                saveRecoverySessions(sessions)
            }
            UserDefaults.standard.removeObject(forKey: key)
            UserDefaults.standard.removeObject(forKey: progressKey)
            savePositionState(nil)
            return nil
        }
        let normalizedMode = (mode == "read" || mode == "work") ? mode : nil
        if let existing = SleepListeningContext.decode(UserDefaults.standard.string(forKey: key)),
           existing.mode == normalizedMode { return existing }
        guard queueCount > 0, queueCount <= 100_000 else { return nil }
        let value = SleepListeningContext(sessionId: "sleep:" + UUID().uuidString.lowercased(), queueCount: queueCount,
                                          activatedAt: Int(Date().timeIntervalSince1970), mode: normalizedMode)
        UserDefaults.standard.removeObject(forKey: progressKey)
        savePositionState(nil)
        UserDefaults.standard.set(value.json, forKey: key)
        let ordered = persistentIDs.map { $0.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() }.filter { !$0.isEmpty }
        let members = Set(ordered)
        if !members.isEmpty {
            var sessions = recoverySessions()
            sessions.append(RecoverySession(context: value, persistentIDs: members, orderedPersistentIDs: ordered, endedAt: nil, completions: [:]))
            saveRecoverySessions(sessions)
        }
        return value
    }
    /// Only call on observed native completions, never on AP/library recovery.
    static func capture(completedAt: Int, persistentID: String? = nil) -> SleepListeningContext? {
        lock.lock(); defer { lock.unlock() }
        guard let value = SleepListeningContext.decode(UserDefaults.standard.string(forKey: key)),
              completedAt >= value.activatedAt else { return nil }
        let pos: Int
        if let state = positionState(), state.sessionId == value.sessionId, state.position >= 1 {
            pos = state.position
        } else if let pid = persistentID?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased(), !pid.isEmpty,
                  let ordered = recoverySessions().last(where: { $0.context.sessionId == value.sessionId })?.orderedPersistentIDs,
                  let idx = ordered.firstIndex(of: pid) {
            pos = idx + 1
        } else {
            let doneCount = (UserDefaults.standard.stringArray(forKey: progressKey) ?? []).count
            pos = doneCount + 1
        }
        return value.withPosition(pos)
    }
    /// Consume only a durably recorded observed completion, once per event.
    /// Capturing the context is read-only so the final play keeps its sleep credit.
    static func completed(eventID: String, context: SleepListeningContext?, completedAt: Int = Int(Date().timeIntervalSince1970)) {
        guard let context, !eventID.isEmpty else { return }
        lock.lock(); defer { lock.unlock() }
        var sessions = recoverySessions()
        if let index = sessions.lastIndex(where: { $0.context.sessionId == context.sessionId }),
           sessions[index].completions[eventID] == nil {
            sessions[index].completions[eventID] = completedAt
            if sessions[index].completions.count >= context.queueCount {
                sessions[index].endedAt = min(sessions[index].endedAt ?? Int.max, sessions[index].completions.values.max() ?? completedAt)
            }
            saveRecoverySessions(sessions)
        }
        guard let active = SleepListeningContext.decode(UserDefaults.standard.string(forKey: key)),
              active.sessionId == context.sessionId else { return }
        var ids = UserDefaults.standard.stringArray(forKey: progressKey) ?? []
        guard !ids.contains(eventID) else { return }
        ids.append(eventID)
        UserDefaults.standard.set(ids, forKey: progressKey)
        if ids.count >= active.queueCount {
            UserDefaults.standard.removeObject(forKey: key)
            UserDefaults.standard.removeObject(forKey: progressKey)
            savePositionState(nil)
        }
    }
    /// A successful background recovery closes only the session it restored.
    /// A new session enabled while reconciliation was running must stay on.
    static func finishRecovery(_ contexts: [SleepListeningContext]) {
        lock.lock(); defer { lock.unlock() }
        guard let active = SleepListeningContext.decode(UserDefaults.standard.string(forKey: key)),
              contexts.contains(where: { $0.sessionId == active.sessionId }) else { return }
        var sessions = recoverySessions()
        if let index = sessions.lastIndex(where: { $0.context.sessionId == active.sessionId }) {
            let now = Int(Date().timeIntervalSince1970)
            sessions[index].endedAt = min(sessions[index].endedAt ?? now, now)
            saveRecoverySessions(sessions)
        }
        UserDefaults.standard.removeObject(forKey: key)
        UserDefaults.standard.removeObject(forKey: progressKey)
        savePositionState(nil)
    }
    static func response() -> [String: Any] {
        guard let value = currentWithPosition() else { return ["enabled": false] }
        var payload: [String: Any] = [
            "enabled": true,
            "mode": value.isReadMode ? "read" : (value.isWorkMode ? "work" : "sleep"),
            "sessionId": value.sessionId,
            "queueCount": value.queueCount,
            "activatedAt": value.activatedAt,
            "creditMilli": value.creditMilli
        ]
        if let pos = value.sessionPosition { payload["sessionPosition"] = pos }
        return payload
    }
}

struct CloudPlayEvent: Codable {
    let eventId: String
    let persistentId: String?
    let trackId: String?
    let title: String
    let artist: String
    let album: String?
    let startedAt: Int
    let completedAt: Int
    let duration: Int
    let device: String
    let source: String
    let lastfmUts: Int?
    let reconciliationStatus: String
    let deletedAt: Int?
    let modifiedAt: Int
    let intentId: String?
    let intentOrdinal: Int?
    let startReason: String?
    let sourcePosition: Int?
    let sleepContext: SleepListeningContext?

    init(
        eventId: String,
        persistentId: String? = nil,
        trackId: String? = nil,
        title: String,
        artist: String,
        album: String? = nil,
        startedAt: Int,
        completedAt: Int,
        duration: Int,
        device: String,
        source: String = "native",
        lastfmUts: Int? = nil,
        reconciliationStatus: String = "pending",
        deletedAt: Int? = nil,
        modifiedAt: Int? = nil,
        intentId: String? = nil,
        intentOrdinal: Int? = nil,
        startReason: String? = nil,
        sourcePosition: Int? = nil,
        sleepContext: SleepListeningContext? = nil
    ) {
        self.eventId = eventId
        self.persistentId = persistentId
        self.trackId = trackId
        self.title = title
        self.artist = artist
        self.album = album
        self.startedAt = startedAt
        self.completedAt = completedAt
        self.duration = duration
        self.device = device
        self.source = source
        self.lastfmUts = lastfmUts
        self.reconciliationStatus = reconciliationStatus
        self.deletedAt = deletedAt
        self.modifiedAt = modifiedAt ?? Int(Date().timeIntervalSince1970)
        self.intentId = intentId
        self.intentOrdinal = intentOrdinal
        self.startReason = startReason
        self.sourcePosition = sourcePosition
        self.sleepContext = sleepContext
    }
}

struct PlaylistUsageMetric: Codable, Equatable {
    let validSessions: Int
    let days: [String: Double]
    let trackDays: [String: Int]
    let trackKeysByDay: [String: [String]]
    let activity: [Int]
    let depthSum: Double
    let lastPlayedAt: Int?
}

/// Immutable user-action context captured before native playback is
/// acknowledged. Awards are never finalized here; the Worker consumes this
/// fact after the selected play becomes canonical.
struct NativeBonusPlayIntent: Codable, Equatable {
    struct Source: Codable, Equatable {
        let kind: String
        let id: String?
        let generation: String?
        let sourceIndex: Int
        let occurrenceKey: String
    }

    let intentId: String
    let action: String
    let trackId: String?
    let persistentId: String?
    let queuePersistentIds: [String]?
    let source: Source
    let createdAt: Int

    var isQueueWide: Bool { action == "era-journey" }

    var startReason: String {
        if action == "era-journey" { return "era_journey" }
        return action == "play" ? "selected_play" : "selected_play_from_here"
    }

    var isEligible: Bool {
        guard !intentId.isEmpty, !source.kind.isEmpty, !source.occurrenceKey.isEmpty else { return false }
        if action == "era-journey" {
            return (queuePersistentIds?.isEmpty == false) || persistentId?.isEmpty == false || trackId?.isEmpty == false
        }
        guard persistentId?.isEmpty == false || trackId?.isEmpty == false else { return false }
        return action == "play" || (action == "play-from-here" && source.sourceIndex > 0)
    }

    /// A selected-play intent belongs to one concrete library item. Prefer
    /// the durable Apple Music persistent ID; track ID is only a fallback for
    /// catalog rows that do not have a local PID yet. Queue-wide intents
    /// (such as Era Journey) match every member of their planned queue.
    func matches(persistentId candidatePersistentId: String?, trackId candidateTrackId: String?) -> Bool {
        if isQueueWide, let ids = queuePersistentIds, !ids.isEmpty {
            guard let candidate = candidatePersistentId?.trimmingCharacters(in: .whitespacesAndNewlines), !candidate.isEmpty else {
                return false
            }
            return ids.contains { $0.trimmingCharacters(in: .whitespacesAndNewlines).caseInsensitiveCompare(candidate) == .orderedSame }
        }
        if let expected = persistentId?.trimmingCharacters(in: .whitespacesAndNewlines), !expected.isEmpty {
            return expected.caseInsensitiveCompare(candidatePersistentId ?? "") == .orderedSame
        }
        if let expected = trackId?.trimmingCharacters(in: .whitespacesAndNewlines), !expected.isEmpty {
            return expected.caseInsensitiveCompare(candidateTrackId ?? "") == .orderedSame
        }
        return false
    }

    static func decode(_ raw: String?) -> NativeBonusPlayIntent? {
        guard let raw, raw.utf8.count <= 16_384, let data = raw.data(using: .utf8),
              let value = try? JSONDecoder().decode(Self.self, from: data), value.isEligible else { return nil }
        return value
    }
}

struct NativeLibraryPlaySample: Codable, Equatable {
    let persistentId: String
    let playCount: Int
    let lastPlayedAt: Double?
    let trackId: String?
    let title: String
    let artist: String
    let album: String?
    let duration: Int
    let observedStartedAt: Double?
    let intentId: String?
    let intentAction: String?
    let sourcePosition: Int?

    init(
        persistentId: String, playCount: Int, lastPlayedAt: Double?, trackId: String?,
        title: String, artist: String, album: String?, duration: Int,
        observedStartedAt: Double? = nil,
        intentId: String? = nil,
        intentAction: String? = nil,
        sourcePosition: Int? = nil
    ) {
        self.persistentId = persistentId
        self.playCount = playCount
        self.lastPlayedAt = lastPlayedAt
        self.trackId = trackId
        self.title = title
        self.artist = artist
        self.album = album
        self.duration = duration
        self.observedStartedAt = observedStartedAt
        self.intentId = intentId
        self.intentAction = intentAction
        self.sourcePosition = sourcePosition
    }

    var fingerprint: String {
        let last = lastPlayedAt.map { String($0.bitPattern) } ?? "nil"
        return "\(persistentId.lowercased())|\(playCount)|\(last)"
    }
}

struct NativeLibraryPlayBaseline: Equatable {
    let playCount: Int
    let lastPlayedAt: Double?
    let fingerprint: String
    var countLastPlayedAt: Double? = nil
    var pendingCount: Int = 0
}

struct NativeLibraryPlayInference: Equatable {
    let sample: NativeLibraryPlaySample
    let deltaCount: Int
    let residualCount: Int
    let startedAt: Int
    let completedAt: Int
    let eventId: String
}

struct NativeLibraryPlayBaselineResult {
    let seeded: Bool
    let changed: Int
    let deferred: Int
    let residual: Int
    let events: [NativeLibraryPlayInference]
    let recognized: [NativeLibraryPlayInference]
    let sleepContexts: [String: SleepListeningContext]
    let durationMs: Double
}

enum NativeLibraryPlayBaselinePlanner {
    static func inference(
        sample: NativeLibraryPlaySample,
        baseline: NativeLibraryPlayBaseline,
        now: Double,
        device: String = "ios"
    ) -> NativeLibraryPlayInference? {
        let delta = sample.playCount - baseline.playCount
        guard delta >= 0,
              let currentLast = sample.lastPlayedAt,
              currentLast.isFinite,
              (currentLast > (baseline.lastPlayedAt ?? 0) + 0.000_5 || delta > 0) else { return nil }
        guard currentLast <= now + 1 else { return nil }
        let duration = Double(max(0, sample.duration))
        let derivedStart = max(0, currentLast - duration)
        let observedStart = sample.observedStartedAt.flatMap { value -> Double? in
            guard value.isFinite, value >= 0, value <= currentLast + 1 else { return nil }
            let tolerance = max(10, min(180, duration * 0.25))
            return abs((currentLast - value) - duration) <= tolerance ? value : nil
        }
        guard delta > 0 || observedStart != nil || baseline.pendingCount > 0 else { return nil }
        // Physical iPhone evidence shows MPMediaItem.lastPlayedDate is the
        // completion timestamp for this path. Prefer an exact-PID durable
        // observed start when its elapsed duration corroborates that boundary.
        let startedAt = max(0, Int((observedStart ?? derivedStart).rounded()))
        let completedAt = max(startedAt, min(Int(now.rounded()), Int(currentLast.rounded())))
        let milliseconds = Int64((currentLast * 1_000).rounded())
        let countStart = baseline.countLastPlayedAt ?? baseline.lastPlayedAt
        let countSuffix = delta > 0 && countStart != nil && countStart! < currentLast
            ? ":c:\(delta):\(Int64((countStart! * 1_000).rounded()))" : ""
        return NativeLibraryPlayInference(
            sample: sample,
            deltaCount: max(1, delta),
            residualCount: max(0, delta - 1),
            startedAt: startedAt,
            completedAt: completedAt,
            eventId: "apple-music:\(sample.persistentId.lowercased()):\(milliseconds)\(countSuffix)"
        )
    }
}

/// Local-first play history shared by the iOS and macOS native shells.
///
/// SQLite is the immediate source used by the app. CloudKit Private Database is
/// only the replication layer, so a completed play is durable and visible even
/// while the device is offline. Event IDs are also CloudKit record IDs, making
/// retries and writes from both devices idempotent.
final class CloudPlayStore {
    static let shared = CloudPlayStore()
    static let localRankingEngineVersion = "native-ranking-sql-v1"

    private static let containerIdentifier = "iCloud.com.minlab.musicstats"
    private static let zoneName = "MusicStats"
    private static let recordType = "PlayEvent"
    private static let sqliteTransient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    private let localQueue = DispatchQueue(label: "com.minlab.musicstats.cloud-plays.sqlite")
    private let cloudQueue = DispatchQueue(label: "com.minlab.musicstats.cloud-plays.cloudkit")
    private let container: CKContainer?
    private let database: CKDatabase?
    private let zoneID: CKRecordZone.ID
    private let cloudReplicationEnabled: Bool
    private var sqlite: OpaquePointer?
    private var albumGroupResolverCacheLoaded = false
    private var albumGroupResolverCacheRaw: String?
    private var albumGroupResolverCache = NativeAlbumGroupResolver(settingsJSON: nil)
    private var zoneReady = false
    private var zonePreparationRunning = false
    private var zoneWaiters: [(Result<Void, Error>) -> Void] = []

    private init() {
        let enabled = Self.hasCloudKitEntitlement()
        cloudReplicationEnabled = enabled
        if enabled {
            let container = CKContainer(identifier: Self.containerIdentifier)
            self.container = container
            database = container.privateCloudDatabase
        } else {
            container = nil
            database = nil
        }
        zoneID = CKRecordZone.ID(zoneName: Self.zoneName, ownerName: CKCurrentUserDefaultName)
        openDatabase()
    }

    deinit {
        if let sqlite { sqlite3_close(sqlite) }
    }

    private func albumGroupResolver() -> NativeAlbumGroupResolver {
        let raw = string("SELECT value FROM settings WHERE key=?", ["album_groups_v1"])
        if !albumGroupResolverCacheLoaded || raw != albumGroupResolverCacheRaw {
            albumGroupResolverCacheRaw = raw
            albumGroupResolverCache = NativeAlbumGroupResolver(settingsJSON: raw)
            albumGroupResolverCacheLoaded = true
        }
        return albumGroupResolverCache
    }

    /// Snapshot for native Apple-library lookup. Callers receive an immutable
    /// resolver and never hold the SQLite queue while scanning MediaPlayer.
    func localAlbumGroupResolver() -> NativeAlbumGroupResolver {
        localQueue.sync { albumGroupResolver() }
    }

    @discardableResult
    func save(_ event: CloudPlayEvent) -> Bool {
        let stored = localQueue.sync {
            checkedLocalTransaction {
                guard saveLocalEvent(event, uploaded: false) else { return false }
                if event.source == "native", event.deletedAt == nil,
                   event.eventId.hasPrefix("apple-music:") || event.eventId.hasPrefix("native-library:") {
                    return enqueueNativePlayExport(event.eventId)
                }
                return true
            }
        }
        if stored && cloudReplicationEnabled { uploadPending() }
        return stored
    }

    func importEvents(_ events: [CloudPlayEvent]) {
        guard !events.isEmpty else { return }
        let stored = localQueue.sync {
            var changed = false
            let committed = transaction {
                for event in events {
                    changed = saveLocalEvent(event, uploaded: false) || changed
                }
                return true
            }
            return committed && changed
        }
        if stored && cloudReplicationEnabled { uploadPending() }
    }

    func recent(limit: Int = 100) -> [CloudPlayEvent] {
        localQueue.sync { loadEvents(limit: max(1, min(10_000, limit)), pendingOnly: false) }
    }

    @discardableResult
    func beginPlaylistUsageSession(
        device: String,
        localID: String,
        name: String,
        memberPersistentIDs: [String],
        startedAt: Int = Int(Date().timeIntervalSince1970)
    ) -> String? {
        let members = Array(Set(memberPersistentIDs.map {
            $0.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        }.filter { !$0.isEmpty })).sorted()
        guard !device.isEmpty, !localID.isEmpty, !name.isEmpty, !members.isEmpty else { return nil }
        let sessionID = "playlist-session:\(UUID().uuidString.lowercased())"
        return localQueue.sync {
            transaction {
                guard run("UPDATE playlist_usage_sessions SET ended_at=?,updated_at=? WHERE device=? AND ended_at IS NULL",
                          [startedAt, startedAt, device]),
                      run("INSERT INTO playlist_usage_sessions(session_id,device,local_id,name,started_at,ended_at,valid,completed_count,completed_distinct,depth,updated_at) VALUES(?,?,?,?,?,NULL,0,0,0,0,?)",
                          [sessionID, device, localID, name, startedAt, startedAt]) else { return false }
                for member in members {
                    guard run("INSERT OR IGNORE INTO playlist_usage_session_members(session_id,persistent_id) VALUES(?,?)",
                              [sessionID, member]) else { return false }
                }
                return true
            } ? sessionID : nil
        }
    }

    func endPlaylistUsageSession(device: String, endedAt: Int = Int(Date().timeIntervalSince1970)) {
        guard !device.isEmpty else { return }
        localQueue.sync {
            _ = run("UPDATE playlist_usage_sessions SET ended_at=?,updated_at=? WHERE device=? AND ended_at IS NULL",
                    [endedAt, endedAt, device])
        }
    }

    @discardableResult
    func recordPlaylistUsageCompletion(
        device: String,
        eventID: String,
        persistentID: String?,
        completedAt: Int
    ) -> Bool {
        let pid = persistentID?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() ?? ""
        guard !device.isEmpty, !eventID.isEmpty, !pid.isEmpty else { return false }
        return localQueue.sync {
            transaction {
                guard let sessionID = string("SELECT session_id FROM playlist_usage_sessions WHERE device=? AND ended_at IS NULL AND started_at<=? AND started_at>=? ORDER BY started_at DESC LIMIT 1",
                                             [device, completedAt, completedAt - 6 * 3600]) else { return false }
                guard scalar("SELECT COUNT(*) FROM playlist_usage_session_members WHERE session_id=? AND persistent_id=?",
                             [sessionID, pid]) > 0 else {
                    return run("UPDATE playlist_usage_sessions SET ended_at=?,updated_at=? WHERE session_id=?",
                               [completedAt, completedAt, sessionID])
                }
                let before = scalar("SELECT COUNT(*) FROM playlist_usage_session_completions WHERE session_id=? AND event_id=?",
                                    [sessionID, eventID])
                guard run("INSERT OR IGNORE INTO playlist_usage_session_completions(session_id,event_id,persistent_id,completed_at) VALUES(?,?,?,?)",
                          [sessionID, eventID, pid, completedAt]) else { return false }
                if before > 0 { return true }
                let memberCount = scalar("SELECT COUNT(*) FROM playlist_usage_session_members WHERE session_id=?", [sessionID])
                let completedCount = scalar("SELECT COUNT(*) FROM playlist_usage_session_completions WHERE session_id=?", [sessionID])
                let completedDistinct = scalar("SELECT COUNT(DISTINCT persistent_id) FROM playlist_usage_session_completions WHERE session_id=?", [sessionID])
                let depth = Double(completedDistinct) / Double(max(1, min(memberCount, 5)))
                return run("UPDATE playlist_usage_sessions SET valid=1,completed_count=?,completed_distinct=?,depth=?,updated_at=? WHERE session_id=?",
                           [completedCount, completedDistinct, min(1, depth), completedAt, sessionID])
            }
        }
    }

    func localPlaylistActivity() -> [String: Any] {
        localQueue.sync {
            ["rows": queryRows("""
                SELECT s.local_id localId,MAX(c.completed_at) lastPlayedAt
                FROM playlist_usage_sessions s
                JOIN playlist_usage_session_completions c ON c.session_id=s.session_id
                GROUP BY s.local_id
                """)]
        }
    }

    func playlistUsageMetrics() -> [String: PlaylistUsageMetric] {
        localQueue.sync {
            // Re-evaluate durable completion evidence, including older sessions.
            // LP is independent of ranking eligibility. A qualifying session is
            // contributes each completion to its actual Vietnam day, unioned by song.
            let rows = queryRows("""
                SELECT s.local_id localId, s.session_id,
                       COUNT(DISTINCT CASE WHEN e.event_id IS NOT NULL THEN c.persistent_id END) distinctTracks,
                       SUM(MAX(0, COALESCE(e.duration,0))) seconds,
                       MAX(c.completed_at) lastPlayedAt,
                       MAX(CASE WHEN e.event_id IS NOT NULL THEN c.completed_at END) usageActivityAt, s.depth
                  FROM playlist_usage_sessions s
                  JOIN playlist_usage_session_completions c ON c.session_id=s.session_id
                  LEFT JOIN play_events e ON e.event_id=c.event_id AND e.deleted_at IS NULL
                 GROUP BY s.session_id
                """)
            var daysByID: [String: [String: Double]] = [:]
            let completions = queryRows("""
                SELECT c.session_id sessionID, c.completed_at completedAt, e.track_id trackID,
                       e.title, e.artist, e.album
                  FROM playlist_usage_session_completions c
                  JOIN play_events e ON e.event_id=c.event_id AND e.deleted_at IS NULL
                """)
            let completionsBySession = Dictionary(grouping: completions, by: { $0["sessionID"] as? String ?? "" })
            var keysByID: [String: [String: Set<String>]] = [:]
            var lastByID: [String: Int] = [:]
            var activityByID: [String: [Int]] = [:]
            for row in rows {
                guard let id = row["localId"] as? String,
                      let last = row["lastPlayedAt"] as? Int else { continue }
                lastByID[id] = max(lastByID[id] ?? 0, last)
                if let time = row["usageActivityAt"] as? Int { activityByID[id, default: []].append(time) }
                guard (row["distinctTracks"] as? Int ?? 0) >= 2,
                      (row["seconds"] as? Int ?? 0) > 300 else { continue }
                let day = Self.vietnamDate(last)
                for completion in completionsBySession[row["session_id"] as? String ?? ""] ?? [] {
                    guard let completedAt = completion["completedAt"] as? Int else { continue }
                    let trackID = (completion["trackID"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                    let parts = ["title", "artist", "album"].map { (completion[$0] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
                    guard !trackID.isEmpty || (!parts[0].isEmpty && !parts[1].isEmpty) else { continue }
                    guard let encoded = try? JSONEncoder().encode(parts), let metadataKey = String(data: encoded, encoding: .utf8) else { continue }
                    let key = trackID.isEmpty ? "meta:" + metadataKey : "track:" + trackID
                    keysByID[id, default: [:]][Self.vietnamDate(completedAt), default: []].insert(key)
                }
                let depth = min(1, max(0, (row["depth"] as? NSNumber)?.doubleValue ?? 0))
                daysByID[id, default: [:]][day] = max(daysByID[id]?[day] ?? 0, depth)
            }
            return Dictionary(uniqueKeysWithValues: lastByID.map { id, last in
                let days = daysByID[id] ?? [:]
                return (id, PlaylistUsageMetric(validSessions: days.count, days: days, trackDays: (keysByID[id] ?? [:]).mapValues { $0.count }, trackKeysByDay: (keysByID[id] ?? [:]).mapValues { $0.sorted() }, activity: Array(Set(activityByID[id] ?? [])).sorted(),
                    depthSum: days.values.reduce(0, +), lastPlayedAt: last))
            })
        }
    }

    /// Reconciles the primitive MediaPlayer counter snapshot against a durable
    /// per-PID baseline. The caller extracts MediaPlayer values on its actor;
    /// all SQLite reads/comparison/writes happen on the serial local queue.
    func reconcileNativePlayBaselines(
        _ samples: [NativeLibraryPlaySample],
        settled: Bool = true,
        device: String = "ios",
        emitEvents: Bool = true,
        completion: @escaping (NativeLibraryPlayBaselineResult) -> Void
    ) {
        localQueue.async {
            let started = ProcessInfo.processInfo.systemUptime
            let baselines = self.loadNativePlayBaselines()
            let trackIDs = self.loadNativeTrackIDsByPersistentID()
            let initialSeed = baselines.isEmpty
            var changedSamples: [(NativeLibraryPlaySample, NativeLibraryPlayInference?)] = []
            var inferred: [NativeLibraryPlayInference] = []
            var recognized: [NativeLibraryPlayInference] = []
            var deferred = 0
            var residual = 0

            for rawSample in samples where !rawSample.persistentId.isEmpty {
                let resolvedTrackID = rawSample.trackId ?? trackIDs[rawSample.persistentId.uppercased()]
                let sample = NativeLibraryPlaySample(
                    persistentId: rawSample.persistentId, playCount: rawSample.playCount,
                    lastPlayedAt: rawSample.lastPlayedAt, trackId: resolvedTrackID,
                    title: rawSample.title, artist: rawSample.artist, album: rawSample.album,
                    duration: rawSample.duration, observedStartedAt: rawSample.observedStartedAt,
                    intentId: rawSample.intentId, intentAction: rawSample.intentAction,
                    sourcePosition: rawSample.sourcePosition
                )
                guard let baseline = baselines[sample.persistentId.uppercased()] else {
                    changedSamples.append((sample, nil))
                    continue
                }
                guard baseline.fingerprint != sample.fingerprint else { continue }
                // Never rewind a counter/date from a stale MediaPlayer snapshot.
                guard sample.playCount >= baseline.playCount,
                      (sample.lastPlayedAt ?? 0) >= (baseline.lastPlayedAt ?? 0) else {
                    deferred += 1
                    continue
                }
                let sameCountClock = (sample.lastPlayedAt ?? 0) <= (baseline.countLastPlayedAt ?? baseline.lastPlayedAt ?? 0)
                if sample.playCount > baseline.playCount && sameCountClock {
                    // Count/date publish independently. Advance the count watermark
                    // without claiming another completion at the old clock. Keep
                    // the raw delta durably for audit/date-first/count-first recovery.
                    changedSamples.append((sample, nil))
                    continue
                }
                let candidate = NativeLibraryPlayBaselinePlanner.inference(
                    sample: sample, baseline: baseline, now: Date().timeIntervalSince1970, device: device
                )
                // Preserve the last reconciled baseline while Apple's count/date
                // arrive independently. A date-only candidate needs a corroborated
                // durable start and a settled read; never consume evidence early.
                let dateAdvanced = (sample.lastPlayedAt ?? 0) > (baseline.lastPlayedAt ?? 0) + 0.000_5
                if dateAdvanced && sample.playCount == baseline.playCount && (!settled || candidate == nil) {
                    deferred += 1
                    continue
                }
                let deliverable: NativeLibraryPlayInference?
                if let candidate, emitEvents {
                    deliverable = candidate
                } else {
                    deliverable = nil
                }
                changedSamples.append((sample, candidate))
                if let candidate {
                    recognized.append(candidate)
                    residual += candidate.residualCount
                    if let deliverable { inferred.append(deliverable) }
                }
            }

            // Repair a crash after the SQLite commit but before session progress
            // persistence. Replaying durable evidence is idempotent.
            for row in self.queryRows("SELECT event_id,completed_at,sleep_context FROM play_events WHERE sleep_context IS NOT NULL AND deleted_at IS NULL ORDER BY completed_at") {
                if let id = row["event_id"] as? String, let time = row["completed_at"] as? Int {
                    SleepListeningMode.completed(eventID: id, context: SleepListeningContext.decode(row["sleep_context"] as? String), completedAt: time)
                }
            }
            let sleepContexts = device == "ios" ? SleepListeningMode.recoveryContexts(inferred.compactMap { inference in
                guard inference.deltaCount == 1, !self.hasExactNativePlayOverlap(inference) else { return nil }
                return SleepListeningMode.RecoveryCandidate(eventID: inference.eventId,
                    persistentID: inference.sample.persistentId, completedAt: inference.completedAt)
            }) : [:]
            let committed = changedSamples.isEmpty || self.checkedLocalTransaction {
                self.upsertNativePlayBaselines(changedSamples, seenAt: Int(Date().timeIntervalSince1970))
                    && inferred.allSatisfy {
                        let event = self.cloudEvent(for: $0, device: device, sleepContext: sleepContexts[$0.eventId])
                        guard self.saveLocalEvent(event, uploaded: false) else { return false }
                        if let intentID = event.intentId {
                            return self.attachBonusIntentOnQueue(intentID: intentID, eventID: event.eventId, playID: event.eventId)
                        }
                        return self.enqueueNativePlayExport(event.eventId)
                    }
            }
            if committed {
                for inference in inferred.sorted(by: { $0.completedAt < $1.completedAt }) {
                    SleepListeningMode.completed(eventID: inference.eventId, context: sleepContexts[inference.eventId], completedAt: inference.completedAt)
                }
                SleepListeningMode.finishRecovery(Array(sleepContexts.values))
            }
            let elapsed = (ProcessInfo.processInfo.systemUptime - started) * 1_000
            let result = NativeLibraryPlayBaselineResult(
                seeded: initialSeed && committed,
                changed: committed ? changedSamples.count : 0,
                deferred: committed ? deferred : 0,
                residual: committed ? residual : 0,
                events: committed ? inferred : [],
                recognized: committed ? recognized : [],
                sleepContexts: committed ? sleepContexts : [:],
                durationMs: elapsed
            )
            DispatchQueue.main.async { completion(result) }
        }
    }

    private func loadNativePlayBaselines() -> [String: NativeLibraryPlayBaseline] {
        guard let sqlite else { return [:] }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, "SELECT persistent_id,play_count,last_played,fingerprint,count_last_played,pending_count FROM native_play_baseline", -1, &statement, nil) == SQLITE_OK else { return [:] }
        var result: [String: NativeLibraryPlayBaseline] = [:]
        while sqlite3_step(statement) == SQLITE_ROW {
            guard let persistentID = text(statement, 0), let fingerprint = text(statement, 3) else { continue }
            let lastPlayed = sqlite3_column_type(statement, 2) == SQLITE_NULL ? nil : sqlite3_column_double(statement, 2)
            result[persistentID.uppercased()] = NativeLibraryPlayBaseline(
                playCount: Int(sqlite3_column_int64(statement, 1)),
                lastPlayedAt: lastPlayed, fingerprint: fingerprint,
                countLastPlayedAt: sqlite3_column_type(statement, 4) == SQLITE_NULL ? lastPlayed : sqlite3_column_double(statement, 4),
                pendingCount: Int(sqlite3_column_int64(statement, 5))
            )
        }
        return result
    }

    private func loadNativeTrackIDsByPersistentID() -> [String: String] {
        guard let sqlite else { return [:] }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, "SELECT apple_pid,id FROM tracks WHERE apple_pid IS NOT NULL AND apple_pid<>''", -1, &statement, nil) == SQLITE_OK else { return [:] }
        var result: [String: String] = [:]
        while sqlite3_step(statement) == SQLITE_ROW {
            if let persistentID = text(statement, 0), let trackID = text(statement, 1), result[persistentID.uppercased()] == nil {
                result[persistentID.uppercased()] = trackID
            }
        }
        return result
    }

    private func upsertNativePlayBaselines(
        _ rows: [(NativeLibraryPlaySample, NativeLibraryPlayInference?)],
        seenAt: Int
    ) -> Bool {
        guard let sqlite else { return false }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, """
            INSERT INTO native_play_baseline(
                persistent_id,play_count,last_played,fingerprint,seen_at,residual_count,last_gap_count,count_last_played
            ) VALUES(?,?,?,?,?,?,?,?)
            ON CONFLICT(persistent_id) DO UPDATE SET
                pending_count=CASE WHEN excluded.last_played>COALESCE(native_play_baseline.count_last_played,native_play_baseline.last_played,0) THEN 0
                    ELSE native_play_baseline.pending_count+MAX(0,excluded.play_count-native_play_baseline.play_count) END,
                count_last_played=CASE WHEN excluded.play_count<>native_play_baseline.play_count THEN COALESCE(excluded.last_played,excluded.seen_at) ELSE native_play_baseline.count_last_played END,
                play_count=excluded.play_count,last_played=excluded.last_played,
                fingerprint=excluded.fingerprint,seen_at=excluded.seen_at,
                residual_count=native_play_baseline.residual_count+excluded.residual_count,
                last_gap_count=excluded.last_gap_count
        """, -1, &statement, nil) == SQLITE_OK else { return false }
        for (sample, inference) in rows {
            sqlite3_reset(statement)
            sqlite3_clear_bindings(statement)
            bind(sample.persistentId.uppercased(), at: 1, to: statement)
            bind(sample.playCount, at: 2, to: statement)
            if let lastPlayed = sample.lastPlayedAt { sqlite3_bind_double(statement, 3, lastPlayed) }
            else { sqlite3_bind_null(statement, 3) }
            bind(sample.fingerprint, at: 4, to: statement)
            bind(seenAt, at: 5, to: statement)
            bind(inference?.residualCount ?? 0, at: 6, to: statement)
            bind(inference?.residualCount ?? 0, at: 7, to: statement)
            if let lastPlayed = sample.lastPlayedAt { sqlite3_bind_double(statement, 8, lastPlayed) }
            else { sqlite3_bind_double(statement, 8, Double(seenAt)) }
            guard sqlite3_step(statement) == SQLITE_DONE else { return false }
        }
        return true
    }

    private func hasExactNativePlayOverlap(_ inference: NativeLibraryPlayInference) -> Bool {
        hasExactNativePlayOverlapOnQueue(
            persistentId: inference.sample.persistentId,
            trackId: inference.sample.trackId,
            startedAt: inference.startedAt,
            completedAt: inference.completedAt
        )
    }

    private func hasExactNativePlayOverlapOnQueue(
        persistentId: String,
        trackId: String?,
        startedAt: Int,
        completedAt: Int
    ) -> Bool {
        guard let sqlite else { return false }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, """
            SELECT 1
            FROM plays p
            JOIN play_observations o ON o.play_id=p.play_id
            LEFT JOIN play_events e ON e.event_id=p.play_id AND e.deleted_at IS NULL
            WHERE p.deleted_at IS NULL AND o.deleted_at IS NULL AND o.source='native'
              AND MIN(
                    ABS(COALESCE(p.started_at,p.played_at)-?),
                    ABS(COALESCE(p.completed_at,p.played_at)-?),
                    ABS(COALESCE(p.started_at,p.played_at)-?),
                    ABS(COALESCE(p.completed_at,p.played_at)-?)
                  )<=180
              AND ((? IS NOT NULL AND p.track_id=?)
                   OR (e.persistent_id IS NOT NULL AND UPPER(e.persistent_id)=UPPER(?)))
            LIMIT 1
        """, -1, &statement, nil) == SQLITE_OK else { return false }
        bind(startedAt, at: 1, to: statement)
        bind(startedAt, at: 2, to: statement)
        bind(completedAt, at: 3, to: statement)
        bind(completedAt, at: 4, to: statement)
        bind(trackId, at: 5, to: statement)
        bind(trackId, at: 6, to: statement)
        bind(persistentId, at: 7, to: statement)
        return sqlite3_step(statement) == SQLITE_ROW
    }

    /// Cross-event-ID duplicate protection for the legacy suspended-playback
    /// checkpoint. The durable native observation is the acknowledgement;
    /// Last.fm-only rows deliberately do not suppress an inferred native event
    /// because the Worker promotes that pair in place.
    func hasExactNativePlayOverlap(
        persistentId: String,
        trackId: String?,
        startedAt: Int,
        completedAt: Int
    ) -> Bool {
        localQueue.sync {
            hasExactNativePlayOverlapOnQueue(
                persistentId: persistentId,
                trackId: trackId,
                startedAt: startedAt,
                completedAt: completedAt
            )
        }
    }

    private func cloudEvent(for inference: NativeLibraryPlayInference, device: String, sleepContext: SleepListeningContext? = nil) -> CloudPlayEvent {
        CloudPlayEvent(
            eventId: inference.eventId, persistentId: inference.sample.persistentId,
            trackId: inference.sample.trackId, title: inference.sample.title,
            artist: inference.sample.artist, album: inference.sample.album,
            startedAt: inference.startedAt, completedAt: inference.completedAt,
            duration: inference.sample.duration, device: device,
            intentId: inference.sample.intentId,
            intentOrdinal: inference.sample.intentId == nil ? nil : 0,
            startReason: inference.sample.intentAction.map { $0 == "era-journey" ? "era_journey" : ($0 == "play" ? "selected_play" : "selected_play_from_here") },
            sourcePosition: inference.sample.sourcePosition, sleepContext: sleepContext
        )
    }

    private func enqueueNativePlayExport(_ eventID: String) -> Bool {
        guard let sqlite else { return false }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, """
            INSERT INTO native_play_export(event_id,created_at,acknowledged_at)
            VALUES(?,?,NULL)
            ON CONFLICT(event_id) DO NOTHING
        """, -1, &statement, nil) == SQLITE_OK else { return false }
        bind(eventID, at: 1, to: statement)
        bind(Int(Date().timeIntervalSince1970), at: 2, to: statement)
        return sqlite3_step(statement) == SQLITE_DONE
    }

    /// Persists a Mac-native completion and its export/intent link in one
    /// checked transaction. A process death can therefore leave either the
    /// whole completion durable and retryable, or no completion at all.
    func saveMacNativeCompletion(_ event: CloudPlayEvent) -> Bool {
        localQueue.sync {
            checkedLocalTransaction {
                // Another selection can supersede the intent while Music is
                // confirming the previous item's end. Keep its verified play.
                if let id = event.intentId, scalar("""
                    SELECT COUNT(*) FROM play_intents WHERE intent_id=?
                      AND status IN ('superseded','cancelled','expired') AND completed_event_id IS NULL
                    """, [id]) == 1 {
                    let play = CloudPlayEvent(eventId: event.eventId, persistentId: event.persistentId,
                        trackId: event.trackId, title: event.title, artist: event.artist, album: event.album,
                        startedAt: event.startedAt, completedAt: event.completedAt,
                        duration: event.duration, device: event.device, sleepContext: event.sleepContext)
                    return saveLocalEvent(play, uploaded: false) && enqueueNativePlayExport(play.eventId)
                }
                guard saveLocalEvent(event, uploaded: false) else { return false }
                if let intentID = event.intentId {
                    return attachBonusIntentOnQueue(intentID: intentID, eventID: event.eventId, playID: event.eventId)
                }
                return enqueueNativePlayExport(event.eventId)
            }
        }
    }

    func pendingInferredNativeEvents(limit: Int = 2_000) -> [CloudPlayEvent] {
        localQueue.sync {
            guard let sqlite else { return [] }
            // Older iOS save paths persisted the recovered play but not its
            // Worker export receipt. Requeue only exact unowned local events;
            // the Worker decides identity, then ACK + mirror cursor cleanup
            // removes a staging shadow. Never merge by title or timestamp here.
            guard run("""
                INSERT OR IGNORE INTO native_play_export(event_id,created_at,acknowledged_at)
                SELECT e.event_id,e.modified_at,NULL FROM play_events e
                JOIN plays p ON p.play_id=e.event_id
                WHERE e.source='native' AND e.deleted_at IS NULL
                  AND (e.event_id LIKE 'apple-music:%' OR e.event_id LIKE 'native-library:%')
                  AND p.deleted_at IS NULL AND p.server_id IS NULL AND p.server_managed=0
            """) else { return [] }
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            guard sqlite3_prepare_v2(sqlite, """
                SELECT e.event_id,e.persistent_id,e.track_id,e.title,e.artist,e.album,
                       e.started_at,e.completed_at,e.duration,e.device,e.source,e.lastfm_uts,
                       e.reconciliation_status,e.deleted_at,e.modified_at,e.intent_id,e.intent_ordinal,
                       e.start_reason,e.source_position,e.sleep_context
                FROM native_play_export x
                JOIN play_events e ON e.event_id=x.event_id
                JOIN plays p ON p.play_id=e.event_id
                WHERE e.deleted_at IS NULL AND (e.event_id LIKE 'native-library:%' OR e.event_id LIKE 'apple-music:%')
                  AND x.acknowledged_at IS NULL
                  AND p.deleted_at IS NULL AND p.server_id IS NULL
                ORDER BY e.completed_at DESC LIMIT ?
            """, -1, &statement, nil) == SQLITE_OK else { return [] }
            sqlite3_bind_int(statement, 1, Int32(max(1, min(2_000, limit))))
            var rows: [CloudPlayEvent] = []
            while sqlite3_step(statement) == SQLITE_ROW { rows.append(event(from: statement)) }
            return rows
        }
    }

    /// Selected-play completions are durable in SQLite before WebView upload.
    /// Surface them from the intent outbox on both native shells so a crash or
    /// Mac process transition cannot strand an otherwise valid award intent.
    func pendingBonusIntentEvents(limit: Int = 2_000) -> [CloudPlayEvent] {
        localQueue.sync {
            guard let sqlite else { return [] }
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            guard sqlite3_prepare_v2(sqlite, """
                SELECT e.event_id,e.persistent_id,e.track_id,e.title,e.artist,e.album,
                       e.started_at,e.completed_at,e.duration,e.device,e.source,e.lastfm_uts,
                       e.reconciliation_status,e.deleted_at,e.modified_at,e.intent_id,e.intent_ordinal,
                       e.start_reason,e.source_position,e.sleep_context
                FROM play_intent_outbox x
                JOIN play_events e ON e.intent_id=x.intent_id
                WHERE x.state<>'acknowledged' AND e.deleted_at IS NULL
                ORDER BY e.completed_at DESC,e.event_id LIMIT ?
            """, -1, &statement, nil) == SQLITE_OK else { return [] }
            sqlite3_bind_int(statement, 1, Int32(max(1, min(2_000, limit))))
            var rows: [CloudPlayEvent] = []
            while sqlite3_step(statement) == SQLITE_ROW { rows.append(event(from: statement)) }
            return rows
        }
    }

    /// Worker acknowledgement is independent from CloudKit upload state. Keep
    /// it durable so a foreground retry stops after either a Worker ACK or a
    /// subsequent local-sync delta assigns the canonical server ID.
    func acknowledgeInferredNativeEvents(_ eventIDs: Set<String>) -> Int {
        guard !eventIDs.isEmpty else { return 0 }
        return localQueue.sync {
            guard let sqlite else { return 0 }
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            guard sqlite3_prepare_v2(sqlite, """
                UPDATE native_play_export SET acknowledged_at=?
                WHERE event_id=? AND acknowledged_at IS NULL
            """, -1, &statement, nil) == SQLITE_OK else { return 0 }
            var changed = 0
            let acknowledgedAt = Int(Date().timeIntervalSince1970)
            for eventID in eventIDs where (eventID.hasPrefix("native-library:") || eventID.hasPrefix("apple-music:")) {
                sqlite3_reset(statement)
                sqlite3_clear_bindings(statement)
                bind(acknowledgedAt, at: 1, to: statement)
                bind(eventID, at: 2, to: statement)
                guard sqlite3_step(statement) == SQLITE_DONE else { continue }
                changed += Int(sqlite3_changes(sqlite))
            }
            return changed
        }
    }

    /// Once the local mirror has reached the Worker's authoritative cursor, an
    /// acknowledged native export that still has no server ID is only the
    /// device-side staging shadow of a play the Worker reconciled into another
    /// canonical row. Tombstone that shadow (and its local observation/event)
    /// so Recent cannot show both rows. If the Worker created this exact event,
    /// its local-sync upsert assigns `server_id` before this cursor barrier and
    /// the row is deliberately preserved.
    func reconcileAcknowledgedNativeExports(manifestCursor: Int) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil, manifestCursor >= 0 else {
                return ["ready": false, "pruned": 0]
            }
            let localCursor = scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'")
            guard localCursor >= manifestCursor else {
                return ["ready": false, "pruned": 0, "syncCursor": localCursor]
            }
            let rows = queryRows("""
                SELECT x.event_id eventId
                FROM native_play_export x
                JOIN plays p ON p.play_id=x.event_id
                WHERE x.acknowledged_at IS NOT NULL
                  AND (x.event_id LIKE 'native-library:%' OR x.event_id LIKE 'apple-music:%')
                  AND p.deleted_at IS NULL AND p.server_id IS NULL
                ORDER BY x.event_id
            """)
            let eventIDs = rows.compactMap { ($0["eventId"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
            guard !eventIDs.isEmpty else {
                return ["ready": true, "pruned": 0, "syncCursor": localCursor]
            }
            let now = Int(Date().timeIntervalSince1970)
            let ok = checkedLocalTransaction {
                for eventID in eventIDs {
                    guard run("""
                        UPDATE plays SET deleted_at=?,modified_at=?
                        WHERE play_id=? AND server_id IS NULL AND deleted_at IS NULL
                    """, [now,now,eventID]),
                    run("""
                        UPDATE play_observations SET deleted_at=?,modified_at=?
                        WHERE play_id=? AND deleted_at IS NULL
                    """, [now,now,eventID]),
                    run("""
                        UPDATE play_events SET deleted_at=?,modified_at=?,cloud_uploaded=0
                        WHERE event_id=? AND deleted_at IS NULL
                    """, [now,now,eventID]) else { return false }
                }
                return true
            }
            return ok
                ? ["ready": true, "pruned": eventIDs.count, "eventIds": eventIDs, "syncCursor": localCursor]
                : ["ready": false, "pruned": 0, "syncCursor": localCursor, "error": "native_export_reconcile_failed"]
        }
    }

    /// Exact durable export state for the short-lived WebView Recent fallback.
    /// Callers use this to distinguish an acknowledged event that was later
    /// deleted by authoritative sync from an unacknowledged event or an event
    /// that is merely outside the bounded Recent page.
    func nativePlayExportStatus(eventIDs: [String]) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil else { return ["ready": false, "rows": []] }
            let ids = Array(Set(eventIDs.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty })).prefix(100)
            guard !ids.isEmpty else {
                return ["ready": true, "rows": [], "syncCursor": scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'")]
            }
            let placeholders = Array(repeating: "?", count: ids.count).joined(separator: ",")
            let rows = queryRows("""
                SELECT x.event_id eventId,x.acknowledged_at exportAcknowledgedAt,
                       CASE WHEN x.acknowledged_at IS NULL THEN 1 ELSE 0 END exportPending,
                       (SELECT COUNT(*) FROM plays p
                         WHERE p.deleted_at IS NULL AND (
                           p.play_id=x.event_id OR EXISTS (
                             SELECT 1 FROM play_observations o
                              WHERE o.play_id=p.play_id AND o.source='native'
                                AND o.source_event_id=x.event_id AND o.deleted_at IS NULL
                           )
                         )) canonicalPlayCount,
                       (SELECT COUNT(*) FROM play_observations o
                         WHERE o.source='native' AND o.source_event_id=x.event_id
                           AND o.deleted_at IS NULL) canonicalObservationCount
                FROM native_play_export x
                WHERE x.event_id IN (\(placeholders))
            """, Array(ids))
            return [
                "ready": true, "rows": rows,
                "syncCursor": scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'"),
            ]
        }
    }

    // MARK: - Bonus intent and authoritative bonus mirror

    @discardableResult
    func stageBonusIntent(_ intent: NativeBonusPlayIntent, device: String) -> Bool {
        guard intent.isEligible,
              let data = try? JSONEncoder().encode(intent),
              let payload = String(data: data, encoding: .utf8) else { return false }
        return localQueue.sync {
            checkedLocalTransaction {
                let now = Int(Date().timeIntervalSince1970)
                if scalar("SELECT COUNT(*) FROM play_intents WHERE intent_id=?", [intent.intentId]) > 0 {
                    // A stable intent ID is an idempotency key, never an
                    // overwrite handle. A replay may re-arm the same bytes;
                    // a different occurrence/action must use a new ID.
                    return scalar("""
                      SELECT COUNT(*) FROM play_intents WHERE intent_id=? AND device_id=? AND action=?
                        AND COALESCE(track_id,'')=COALESCE(?,'')
                        AND COALESCE(persistent_id,'')=COALESCE(?,'')
                        AND source_kind=? AND COALESCE(source_id,'')=COALESCE(?,'')
                        AND COALESCE(source_generation,'')=COALESCE(?,'')
                        AND source_index=? AND occurrence_key=? AND created_at=?
                    """, [intent.intentId,device,intent.action,intent.trackId,intent.persistentId,
                           intent.source.kind,intent.source.id,intent.source.generation,
                           intent.source.sourceIndex,intent.source.occurrenceKey,intent.createdAt]) == 1
                }
                return run("""
                    INSERT INTO play_intents(intent_id,device_id,action,track_id,persistent_id,
                      source_kind,source_id,source_generation,source_index,occurrence_key,audit_json,
                      status,created_at,modified_at)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,'staged',?,?)
                """, [intent.intentId,device,intent.action,intent.trackId,intent.persistentId,
                      intent.source.kind,intent.source.id,intent.source.generation,
                      intent.source.sourceIndex,intent.source.occurrenceKey,payload,
                      intent.createdAt,now])
                    && run("""
                      INSERT INTO play_intent_outbox(intent_id,payload_json,state,created_at,modified_at)
                      VALUES(?,?,'pending',?,?)
                    """, [intent.intentId,payload,now,now])
            }
        }
    }

    @discardableResult
    func updateBonusIntent(_ intentID: String, status: String) -> Bool {
        guard ["accepted","cancelled","superseded","expired"].contains(status) else { return false }
        return localQueue.sync {
            let now = Int(Date().timeIntervalSince1970)
            return run("""
              UPDATE play_intents SET status=?,modified_at=?
              WHERE intent_id=? AND completed_event_id IS NULL
                AND status IN ('staged','accepted')
            """, [status,now,intentID])
        }
    }

    /// Links the selected completion exactly once. Tail queue items never
    /// inherit the selected intent, even when they share the same PID.
    /// Queue-wide intents (`era-journey`) remain accepted so every track in
    /// that queue links and exports with `start_reason = 'era_journey'`.
    private func attachBonusIntentOnQueue(intentID: String, eventID: String, playID: String) -> Bool {
        let now = Int(Date().timeIntervalSince1970)
        if scalar("SELECT COUNT(*) FROM play_intents WHERE intent_id=? AND action='era-journey' AND status='accepted'", [intentID]) == 1 {
            guard run("UPDATE play_intents SET modified_at=? WHERE intent_id=?", [now, intentID]),
                  run("UPDATE play_intent_outbox SET state='pending',modified_at=? WHERE intent_id=?", [now, intentID]),
                  run("UPDATE play_events SET intent_id=?,intent_ordinal=0 WHERE event_id=?", [intentID, eventID]),
                  run("UPDATE plays SET intent_id=?,intent_ordinal=0 WHERE play_id=?", [intentID, playID]) else {
                return false
            }
            return enqueueNativePlayExport(eventID)
        }
        guard run("""
          UPDATE play_intents SET status='completed',completed_event_id=?,completed_play_id=?,modified_at=?
          WHERE intent_id=? AND status='accepted' AND completed_event_id IS NULL
        """, [eventID,playID,now,intentID]) else { return false }
        if sqlite3_changes(sqlite) == 0 {
            // A deterministic completion may be retried after a crash between
            // the SQLite commit and the next bridge/export callback. Treat an
            // already-linked identical intent as success, while still
            // rejecting a different play or tail item.
            guard let sqlite else { return false }
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            guard sqlite3_prepare_v2(sqlite, """
              SELECT 1 FROM play_intents
              WHERE intent_id=? AND status='completed'
                AND completed_event_id=? AND completed_play_id=? LIMIT 1
            """, -1, &statement, nil) == SQLITE_OK else { return false }
            bind(intentID, at: 1, to: statement)
            bind(eventID, at: 2, to: statement)
            bind(playID, at: 3, to: statement)
            guard sqlite3_step(statement) == SQLITE_ROW else { return false }
        }
        return run("UPDATE play_events SET intent_id=?,intent_ordinal=0 WHERE event_id=?", [intentID,eventID])
            && run("UPDATE plays SET intent_id=?,intent_ordinal=0 WHERE play_id=?", [intentID,playID])
    }

    func attachBonusIntent(intentID: String, eventID: String, playID: String) -> Bool {
        localQueue.sync {
            checkedLocalTransaction {
                attachBonusIntentOnQueue(intentID: intentID, eventID: eventID, playID: playID)
            }
        }
    }

    func localBonusList(from: Int?, to: Int?, limit: Int) -> [String: Any] {
        localQueue.sync {
            let lower = max(0, from ?? 0), upper = max(lower, to ?? Int.max)
            let pendingRevokes = pendingBonusRevokeEventIDsOnQueue()
            let trackTotals = queryRows("""
              SELECT b.track_id trackId,t.title title,COALESCE(t.album_artist,t.artist) artist,t.album album,t.apple_pid persistentId,
                MAX(b.award_completed_at) latestAwardedAt,
                SUM(b.bonus_milli_plays)/1000.0 bonusPlays,
                SUM(CASE WHEN COALESCE(s.enabled,0)=1 THEN b.bonus_milli_plays ELSE 0 END)/1000.0 effectivePlays,
                SUM(b.bonus_duration_ms) bonusDurationMs,
                SUM(CASE WHEN COALESCE(s.enabled,0)=1 THEN b.bonus_duration_ms ELSE 0 END) effectiveDurationMs
              FROM bonus_events b LEFT JOIN tracks t ON t.id=b.track_id
              LEFT JOIN bonus_rule_settings s ON s.rule_type=b.rule_type
              WHERE b.revoked_at IS NULL AND b.award_completed_at BETWEEN ? AND ?
              GROUP BY b.track_id
              ORDER BY latestAwardedAt DESC,b.track_id
            """, [lower,upper])
            return [
                "rows": queryRows("""
                  SELECT b.event_id eventId,b.rule_type ruleType,b.epoch_id epochId,b.award_key awardKey,
                    b.track_id trackId,t.title title,t.artist artist,t.album album,
                    b.award_completed_at awardCompletedAt,b.award_local_date awardLocalDate,
                    bonus_milli_plays bonusMilliPlays,bonus_duration_ms bonusDurationMs,
                    evidence_json evidenceJson,created_at createdAt,revoked_at revokedAt,revoke_reason revokeReason
                  FROM bonus_events b LEFT JOIN tracks t ON t.id=b.track_id
                  WHERE b.award_completed_at BETWEEN ? AND ?
                  ORDER BY b.award_completed_at DESC,b.event_id DESC LIMIT ?
                """, [lower,upper,max(1,min(500,limit))]).map { source in
                    var row = source
                    if let eventID = row["eventId"] as? String, pendingRevokes.contains(eventID) {
                        row["pendingRevoke"] = true
                    }
                    return row
                },
                "trackTotals": trackTotals,
                "settings": bonusSettingsOnQueue(),
                "asOf": Int(Date().timeIntervalSince1970),
            ]
        }
    }

    func localBonusSong(trackID: String, from: Int?, to: Int?) -> [String: Any] {
        localQueue.sync {
            let lower = max(0, from ?? 0), upper = max(lower, to ?? Int.max)
            let pendingRevokes = pendingBonusRevokeEventIDsOnQueue()
            let rawPlays = scalar("SELECT COUNT(*) FROM plays WHERE deleted_at IS NULL AND track_id=? AND completed_at BETWEEN ? AND ?", [trackID,lower,upper])
            let rawDurationMs = scalar("SELECT COALESCE(SUM(MAX(duration,0))*1000,0) FROM plays WHERE deleted_at IS NULL AND track_id=? AND completed_at BETWEEN ? AND ?", [trackID,lower,upper])
            let bonusMilli = scalar("SELECT COALESCE(SUM(bonus_milli_plays),0) FROM bonus_events WHERE revoked_at IS NULL AND track_id=? AND award_completed_at BETWEEN ? AND ?", [trackID,lower,upper])
            let bonusDurationMs = scalar("SELECT COALESCE(SUM(bonus_duration_ms),0) FROM bonus_events WHERE revoked_at IS NULL AND track_id=? AND award_completed_at BETWEEN ? AND ?", [trackID,lower,upper])
            let enabledBonusMilli = scalar("""
              SELECT COALESCE(SUM(b.bonus_milli_plays),0) FROM bonus_events b
              JOIN bonus_rule_settings s ON s.rule_type=b.rule_type AND s.enabled=1
              WHERE b.revoked_at IS NULL AND b.track_id=? AND b.award_completed_at BETWEEN ? AND ?
            """, [trackID,lower,upper])
            let enabledBonusDurationMs = scalar("""
              SELECT COALESCE(SUM(b.bonus_duration_ms),0) FROM bonus_events b
              JOIN bonus_rule_settings s ON s.rule_type=b.rule_type AND s.enabled=1
              WHERE b.revoked_at IS NULL AND b.track_id=? AND b.award_completed_at BETWEEN ? AND ?
            """, [trackID,lower,upper])
            func metric(_ milli: Int, _ duration: Int) -> [String: Any] {
                ["milliPlays": milli,"durationMs": duration,"plays": Double(milli)/1000.0,"hours": Double(duration)/3_600_000.0]
            }
            var result: [String: Any] = [
                "trackId": trackID,
                "raw": metric(rawPlays * 1000, rawDurationMs),
                "bonus": metric(bonusMilli, bonusDurationMs),
                "effective": metric(rawPlays * 1000 + enabledBonusMilli, rawDurationMs + enabledBonusDurationMs),
                "events": queryRows("""
                  SELECT event_id eventId,rule_type ruleType,award_completed_at awardCompletedAt,
                    award_local_date awardLocalDate,bonus_milli_plays bonusMilliPlays,
                    bonus_duration_ms bonusDurationMs,evidence_json evidenceJson,
                    revoked_at revokedAt,revoke_reason revokeReason
                  FROM bonus_events WHERE track_id=? AND award_completed_at BETWEEN ? AND ?
                  ORDER BY award_completed_at DESC,event_id DESC LIMIT 500
                """, [trackID,lower,upper]).map { source in
                    var row = source
                    if let eventID = row["eventId"] as? String, pendingRevokes.contains(eventID) {
                        row["pendingRevoke"] = true
                    }
                    return row
                },
            ]
            result.merge(inactivityProjection(trackID: trackID, to: to)) { _, fresh in fresh }
            result.merge(sleepProjection(trackID: trackID, from: lower, to: upper)) { _, fresh in fresh }
            return result
        }
    }

    /// A revoke remains visibly pending across WebView reloads and across the
    /// ACK-before-delta window. The authoritative bonus row is not changed
    /// until schema2 mirrors the server's revoked_at value.
    private func pendingBonusRevokeEventIDsOnQueue() -> Set<String> {
        let cursor = scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'")
        return Set(queryRows("""
          SELECT entity_key eventId FROM bonus_command_outbox
          WHERE command_type='revoke' AND (
            state IN ('pending','syncing','uncertain')
            OR (state='acknowledged' AND COALESCE(server_ack_cursor,0)>?)
          )
        """, [cursor]).compactMap { $0["eventId"] as? String })
    }

    /// Read-only estimate for the currently playing occurrence, never an award.
    func currentPlayAdjustment(trackID: String?, intentional: Bool, startedAt: Int, expectedEnd: Int, sleep: SleepListeningContext?) -> Int {
        localQueue.sync {
            let enabled = bonusSettingsOnQueue()
            if let sleep { return enabled["sleep"] == true ? sleep.creditMilli - 1000 : 0 }
            guard let trackID, !trackID.isEmpty else { return 0 }
            let prior = queryRows("""
              SELECT p.track_id, p.play_date, \(sleepCreditSQL("p", applied: false)) credit
              FROM plays p WHERE p.deleted_at IS NULL AND p.track_id IS NOT NULL
                AND p.play_id NOT LIKE 'apple-music:count:%'
                AND COALESCE(p.completed_at,p.played_at) < ?
              ORDER BY COALESCE(p.completed_at,p.played_at) DESC,p.server_id DESC LIMIT 8
              """, [startedAt])
            let formatter = DateFormatter(); formatter.timeZone = TimeZone(secondsFromGMT: 7 * 3600); formatter.dateFormat = "yyyy-MM-dd"
            let day = formatter.string(from: Date(timeIntervalSince1970: Double(expectedEnd)))
            let yesterday = formatter.string(from: Date(timeIntervalSince1970: Double(expectedEnd - 86400)))
            let intentionalUsedToday = scalar("""
              SELECT COUNT(*) FROM plays p
              WHERE p.deleted_at IS NULL AND p.track_id=? AND p.play_date=?
                AND p.play_id NOT LIKE 'apple-music:count:%'
                AND COALESCE(p.completed_at,p.played_at) < ?
                AND p.intent_id IS NOT NULL
                AND (p.start_reason='selected_play' OR (p.start_reason='selected_play_from_here' AND COALESCE(p.source_position,0)>0))
                AND \(sleepCreditSQL("p", applied: false))=1000
              """, [trackID, day, startedAt])
            var delta = enabled["intentional_start"] == true && intentional && intentionalUsedToday < 3 ? 500 : 0
            let chain = Array(prior.prefix { $0["track_id"] as? String == trackID })
            if enabled["consecutive_replay"] == true, !chain.isEmpty,
               chain.prefix(3).allSatisfy({ ($0["credit"] as? NSNumber)?.intValue == 1000 }) {
                delta += chain.count == 1 ? 300 : chain.count == 2 ? 200 : 100
            }
            func rowsForDay(_ value: String) -> [[String: Any]] {
                queryRows("""
                  SELECT \(sleepCreditSQL("p", applied: false)) credit FROM plays p
                  WHERE p.deleted_at IS NULL AND p.track_id=? AND p.play_date=?
                    AND p.play_id NOT LIKE 'apple-music:count:%' AND COALESCE(p.completed_at,p.played_at) < ?
                  ORDER BY COALESCE(p.completed_at,p.played_at) DESC LIMIT 1
                  """, [trackID,value,startedAt])
            }
            let today = rowsForDay(day)
            if enabled["daily_replay"] == true, chain.isEmpty,
               (today.first?["credit"] as? NSNumber)?.intValue == 1000,
               (prior.first?["credit"] as? NSNumber)?.intValue == 1000 { delta += 100 }
            if today.isEmpty, (rowsForDay(yesterday).first?["credit"] as? NSNumber)?.intValue == 1000,
               let added = queryRows("SELECT date_added FROM tracks WHERE id=?", [trackID]).first?["date_added"] as? String,
               let date = formatter.date(from: String(added.prefix(10))), let end = formatter.date(from: day) {
                let discovery = end.timeIntervalSince(date) < 10 * 86400
                if enabled[discovery ? "discovery_streak" : "daily_loyalty"] == true { delta += discovery ? 200 : 100 }
            }
            return delta
        }
    }

    func localBonusSettings() -> [String: Any] {
        localQueue.sync { ["settings": bonusSettingsOnQueue()] }
    }

    private var sleepDisabledSQL: String {
        """
        COALESCE((SELECT CASE WHEN json_extract(payload_json,'$.enabled')=0 THEN 1 ELSE 0 END
          FROM bonus_command_outbox WHERE command_type='setting' AND entity_key='sleep'
            AND (state IN ('pending','syncing','uncertain') OR (state='acknowledged' AND COALESCE(server_ack_cursor,0)>
              COALESCE((SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'),0)))
          ORDER BY created_at DESC,command_id DESC LIMIT 1),
          (SELECT CASE WHEN value='false' THEN 1 ELSE 0 END FROM settings WHERE key='sleep_enabled_v1'),0)=1
        """
    }

    private var inactivityDisabledSQL: String {
        """
        COALESCE((SELECT CASE WHEN json_extract(payload_json,'$.enabled')=0 THEN 1 ELSE 0 END
          FROM bonus_command_outbox WHERE command_type='setting' AND entity_key='inactivity'
            AND state IN ('pending','syncing','uncertain') ORDER BY created_at DESC,command_id DESC LIMIT 1),
          (SELECT CASE WHEN value='false' THEN 1 ELSE 0 END FROM settings WHERE key='inactivity_enabled_v1'),0)=1
        """
    }

    private func bonusSettingsOnQueue() -> [String: Bool] {
        let keys = ["intentional_start","consecutive_replay","daily_replay","daily_loyalty","discovery_streak","era_journey","track_rediscovery","sustained_loyalty"]
        let stored = queryRows("SELECT rule_type ruleType,enabled FROM bonus_rule_settings")
        let values = Dictionary(uniqueKeysWithValues: stored.compactMap { row -> (String,Bool)? in
            guard let key = row["ruleType"] as? String else { return nil }
            return (key,(row["enabled"] as? NSNumber)?.intValue == 1)
        })
        var result = Dictionary(uniqueKeysWithValues: keys.map { ($0, values[$0] ?? ($0 == "era_journey")) })
        result["sleep"] = (queryRows("SELECT CASE WHEN \(sleepDisabledSQL) THEN 0 ELSE 1 END enabled").first?["enabled"] as? NSNumber)?.intValue == 1
        result["inactivity"] = (queryRows("SELECT CASE WHEN \(inactivityDisabledSQL) THEN 0 ELSE 1 END enabled").first?["enabled"] as? NSNumber)?.intValue == 1
        return result
    }

    private struct LocalBonusMetric {
        var auditMilli = 0
        var auditDurationMs = 0
        var enabledMilli = 0
        var enabledDurationMs = 0
    }

    private struct LocalBonusMetricsCacheEntry {
        let changes: Int32
        let dataVersion: Int
        let value: (tracks: [String: LocalBonusMetric], artists: [String: LocalBonusMetric], albums: [String: LocalBonusMetric])
    }
    private var localBonusMetricsCache: [String: LocalBonusMetricsCacheEntry] = [:]

    /// Bonus awards are a parallel contribution ledger. Legacy `plays` and
    /// `hours` remain raw for compatibility; every ranking projection adds
    /// explicit raw/bonus/effective fields from this one enabled-rule join.
    /// Call only while already on `localQueue`.
    private func localBonusMetrics(from: String, to: String) -> (
        tracks: [String: LocalBonusMetric], artists: [String: LocalBonusMetric], albums: [String: LocalBonusMetric]
    ) {
        let cacheKey = "\(from)|\(to)"
        let currentChanges: Int32 = sqlite.map { sqlite3_total_changes($0) } ?? -1
        let currentDataVersion = scalar("PRAGMA data_version")
        if let cached = localBonusMetricsCache[cacheKey],
           cached.changes == currentChanges,
           cached.dataVersion == currentDataVersion {
            return cached.value
        }
        let rows = queryRows("""
          SELECT b.track_id trackId,COALESCE(t.album_artist,t.artist) artist,
            COALESCE(t.album,'') album,b.bonus_milli_plays bonusMilli,
            b.bonus_duration_ms bonusDuration,COALESCE(s.enabled,0) enabled
          FROM bonus_events b LEFT JOIN tracks t ON t.id=b.track_id
          LEFT JOIN bonus_rule_settings s ON s.rule_type=b.rule_type
          WHERE b.revoked_at IS NULL AND b.award_local_date BETWEEN ? AND ?
        """, [from,to])
        let resolver = albumGroupResolver()
        var tracks: [String: LocalBonusMetric] = [:]
        var artists: [String: LocalBonusMetric] = [:]
        var albums: [String: LocalBonusMetric] = [:]
        func add(_ current: inout LocalBonusMetric, milli: Int, duration: Int, enabled: Bool) {
            current.auditMilli += milli
            current.auditDurationMs += duration
            if enabled { current.enabledMilli += milli; current.enabledDurationMs += duration }
        }
        for row in rows {
            let milli = (row["bonusMilli"] as? NSNumber)?.intValue ?? 0
            let duration = (row["bonusDuration"] as? NSNumber)?.intValue ?? 0
            let enabled = (row["enabled"] as? NSNumber)?.intValue == 1
            if let trackID = row["trackId"] as? String, !trackID.isEmpty {
                add(&tracks[trackID, default: LocalBonusMetric()], milli: milli, duration: duration, enabled: enabled)
            }
            if let artist = row["artist"] as? String, !artist.isEmpty {
                add(&artists[artist, default: LocalBonusMetric()], milli: milli, duration: duration, enabled: enabled)
                let rawAlbum = row["album"] as? String ?? ""
                let key = resolver.canonicalKey(artist: artist, album: rawAlbum)
                add(&albums[key, default: LocalBonusMetric()], milli: milli, duration: duration, enabled: enabled)
            }
        }
        let result = (tracks, artists, albums)
        if localBonusMetricsCache.count >= 16 { localBonusMetricsCache.removeAll(keepingCapacity: true) }
        localBonusMetricsCache[cacheKey] = LocalBonusMetricsCacheEntry(
            changes: currentChanges, dataVersion: currentDataVersion, value: result
        )
        return result
    }

    private enum LocalBonusGrouping { case track, artist, album }

    /// Adds fixed-unit contribution fields without changing the meaning of
    /// legacy `plays`, `minutes`, or `hours`.
    private func withEffectiveMetrics(
        _ rows: [[String: Any]], from: String, to: String, grouping: LocalBonusGrouping
    ) -> [[String: Any]] {
        let metrics = localBonusMetrics(from: from, to: to)
        return rows.map { source in
            var row = source
            let contribution: LocalBonusMetric
            switch grouping {
            case .track:
                contribution = (row["track_id"] as? String).flatMap { metrics.tracks[$0] } ?? LocalBonusMetric()
            case .artist:
                let artist = (row["artist"] as? String) ?? (row["name"] as? String) ?? ""
                contribution = metrics.artists[artist] ?? LocalBonusMetric()
            case .album:
                let artist = (row["album_artist"] as? String) ?? (row["artist"] as? String) ?? ""
                let album = (row["album"] as? String) ?? (row["name"] as? String) ?? ""
                contribution = metrics.albums[albumGroupResolver().canonicalKey(artist: artist, album: album)] ?? LocalBonusMetric()
            }
            let rawPlays = (row["plays"] as? NSNumber)?.doubleValue ?? 0
            let rawDurationMs: Double
            if let value = row["rawDurationMs"] as? NSNumber { rawDurationMs = value.doubleValue }
            else if let value = row["hours"] as? NSNumber { rawDurationMs = value.doubleValue * 3_600_000 }
            else if let value = row["minutes"] as? NSNumber { rawDurationMs = value.doubleValue * 60_000 }
            else if let value = row["duration_s"] as? NSNumber { rawDurationMs = rawPlays * value.doubleValue * 1000 }
            else { rawDurationMs = 0 }
            row["rawPlays"] = rawPlays
            row["bonusPlays"] = Double(contribution.auditMilli) / 1000.0
            row["effectivePlays"] = rawPlays + Double(contribution.enabledMilli) / 1000.0
            row["rawDurationMs"] = Int(rawDurationMs.rounded())
            row["bonusDurationMs"] = contribution.auditDurationMs
            row["effectiveDurationMs"] = Int(rawDurationMs.rounded()) + contribution.enabledDurationMs
            return row
        }
    }

    private func rerankEffectiveSongs(_ input: [[String: Any]], limit: Int) -> [[String: Any]] {
        var rows = input.sorted {
            let left = (($0["effectivePlays"] as? NSNumber)?.doubleValue ?? 0)
                * (($0["rank_weight"] as? NSNumber)?.doubleValue ?? 1)
            let right = (($1["effectivePlays"] as? NSNumber)?.doubleValue ?? 0)
                * (($1["rank_weight"] as? NSNumber)?.doubleValue ?? 1)
            if left != right { return left > right }
            let leftDuration = ($0["effectiveDurationMs"] as? NSNumber)?.int64Value ?? 0
            let rightDuration = ($1["effectiveDurationMs"] as? NSNumber)?.int64Value ?? 0
            if leftDuration != rightDuration { return leftDuration > rightDuration }
            return (($0["track_id"] as? String) ?? "") < (($1["track_id"] as? String) ?? "")
        }
        var rank = 0, previousPlays = -Double.infinity, previousDuration: Int64 = -1
        for index in rows.indices {
            let plays = ((rows[index]["effectivePlays"] as? NSNumber)?.doubleValue ?? 0)
                * ((rows[index]["rank_weight"] as? NSNumber)?.doubleValue ?? 1)
            let duration = (rows[index]["effectiveDurationMs"] as? NSNumber)?.int64Value ?? 0
            if index == 0 || plays != previousPlays || duration != previousDuration { rank = index + 1 }
            rows[index]["rank"] = rank
            previousPlays = plays; previousDuration = duration
        }
        return Array(rows.prefix(max(1,min(10_000,limit))))
    }

    private func rerankEffectiveGroups(
        _ input: [[String: Any]], limit: Int, sortByPlays: Bool = false
    ) -> [[String: Any]] {
        var rows = input.sorted {
            let left = ($0["effectiveDurationMs"] as? NSNumber)?.int64Value ?? 0
            let right = ($1["effectiveDurationMs"] as? NSNumber)?.int64Value ?? 0
            let lp = ($0["effectivePlays"] as? NSNumber)?.doubleValue ?? 0
            let rp = ($1["effectivePlays"] as? NSNumber)?.doubleValue ?? 0
            if sortByPlays {
                if lp != rp { return lp > rp }
                if left != right { return left > right }
            } else {
                if left != right { return left > right }
                if lp != rp { return lp > rp }
            }
            return String(describing: $0["artist"] ?? $0["album"] ?? "")
                < String(describing: $1["artist"] ?? $1["album"] ?? "")
        }
        var rank = 0, previousDuration: Int64 = -1
        var previousPlays = -Double.infinity
        for index in rows.indices {
            let duration = (rows[index]["effectiveDurationMs"] as? NSNumber)?.int64Value ?? 0
            let plays = (rows[index]["effectivePlays"] as? NSNumber)?.doubleValue ?? 0
            if index == 0 || duration != previousDuration || plays != previousPlays { rank = index + 1 }
            rows[index]["rank"] = rank
            previousDuration = duration; previousPlays = plays
        }
        return Array(rows.prefix(max(1,min(10_000,limit))))
    }

    private func withGlobalEffectiveMetric(_ source: [String: Any], from: String, to: String) -> [String: Any] {
        var row = source
        let contribution = localBonusMetrics(from: from, to: to).tracks.values.reduce(into: LocalBonusMetric()) {
            $0.auditMilli += $1.auditMilli; $0.auditDurationMs += $1.auditDurationMs
            $0.enabledMilli += $1.enabledMilli; $0.enabledDurationMs += $1.enabledDurationMs
        }
        let rawPlays = (row["plays"] as? NSNumber)?.doubleValue ?? 0
        let rawDurationMs: Int
        if let value = row["hours"] as? NSNumber { rawDurationMs = Int((value.doubleValue * 3_600_000).rounded()) }
        else if let value = row["listeningSeconds"] as? NSNumber { rawDurationMs = value.intValue * 1000 }
        else { rawDurationMs = 0 }
        row["rawPlays"] = rawPlays
        row["bonusPlays"] = Double(contribution.auditMilli) / 1000.0
        row["effectivePlays"] = rawPlays + Double(contribution.enabledMilli) / 1000.0
        row["rawDurationMs"] = rawDurationMs
        row["bonusDurationMs"] = contribution.auditDurationMs
        row["effectiveDurationMs"] = rawDurationMs + contribution.enabledDurationMs
        return row
    }

    func enqueueBonusCommand(commandID: String, type: String, entityKey: String, payload: [String: Any]) -> [String: Any] {
        guard ["setting","revoke"].contains(type), !commandID.isEmpty, !entityKey.isEmpty,
              JSONSerialization.isValidJSONObject(payload),
              let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]),
              let json = String(data: data, encoding: .utf8) else { return ["error":"invalid_command"] }
        return localQueue.sync {
            let now = Int(Date().timeIntervalSince1970)
            if let existing = queryRows("""
                SELECT command_type commandType,entity_key entityKey,payload_json payloadJson,state
                FROM bonus_command_outbox WHERE command_id=? LIMIT 1
            """, [commandID]).first {
                guard existing["commandType"] as? String == type,
                      existing["entityKey"] as? String == entityKey,
                      existing["payloadJson"] as? String == json else {
                    return ["error":"command_conflict","commandId":commandID]
                }
                return [
                    "ok": true,
                    "pending": existing["state"] as? String != "acknowledged",
                    "replayed": true,
                    "commandId": commandID,
                ]
            }
            let priorSetting = type == "setting" ? queryRows("""
                SELECT enabled,config_json configJson,config_version configVersion,updated_at updatedAt
                FROM bonus_rule_settings WHERE rule_type=? LIMIT 1
            """, [entityKey]).first : nil
            let rollback: [String: Any] = priorSetting.map { ["existed":true,"row":$0] } ?? ["existed":false]
            guard JSONSerialization.isValidJSONObject(rollback),
                  let rollbackData = try? JSONSerialization.data(withJSONObject: rollback, options: [.sortedKeys]),
                  let rollbackJSON = String(data: rollbackData, encoding: .utf8) else {
                return ["error":"command_rollback_encode_failed"]
            }
            let ok = checkedLocalTransaction {
                guard run("""
                  INSERT INTO bonus_command_outbox(command_id,command_type,entity_key,payload_json,rollback_json,state,created_at,modified_at)
                  VALUES(?,?,?,?,?,'pending',?,?)
                """, [commandID,type,entityKey,json,rollbackJSON,now,now]) else { return false }
                if type == "setting", let enabled = payload["enabled"] as? NSNumber {
                    return run("""
                      INSERT INTO bonus_rule_settings(rule_type,enabled,config_json,config_version,updated_at)
                      VALUES(?,?, '{}',0,?)
                      ON CONFLICT(rule_type) DO UPDATE SET enabled=excluded.enabled,updated_at=excluded.updated_at
                    """, [entityKey,enabled.intValue == 0 ? 0 : 1,now])
                }
                return true
            }
            return ok ? ["ok":true,"pending":true,"commandId":commandID] : ["error":"command_commit_failed"]
        }
    }

    private func rejectBonusCommandOnQueue(_ commandID: String, error: String, modifiedAt: Int) {
        guard let command = queryRows("""
          SELECT command_type commandType,entity_key entityKey,payload_json payloadJson,
            rollback_json rollbackJson,created_at createdAt
          FROM bonus_command_outbox WHERE command_id=? LIMIT 1
        """, [commandID]).first else { return }
        _ = checkedLocalTransaction {
            if command["commandType"] as? String == "setting",
               let entity = command["entityKey"] as? String,
               let rollbackJSON = command["rollbackJson"] as? String,
               let data = rollbackJSON.data(using: .utf8),
               let rollback = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let createdAt = (command["createdAt"] as? NSNumber)?.intValue {
                if rollback["existed"] as? Bool == true,
                   let row = rollback["row"] as? [String: Any] {
                    guard run("""
                      UPDATE bonus_rule_settings SET enabled=?,config_json=?,config_version=?,updated_at=?
                      WHERE rule_type=? AND updated_at=?
                    """, [(row["enabled"] as? NSNumber)?.intValue ?? 0,
                           row["configJson"] as? String ?? "{}",
                           (row["configVersion"] as? NSNumber)?.intValue ?? 0,
                           (row["updatedAt"] as? NSNumber)?.intValue ?? 0,
                           entity,createdAt]) else { return false }
                } else {
                    guard run("DELETE FROM bonus_rule_settings WHERE rule_type=? AND updated_at=?", [entity,createdAt]) else { return false }
                }
            }
            return run("UPDATE bonus_command_outbox SET state='failed',last_error=?,modified_at=? WHERE command_id=?", [error,modifiedAt,commandID])
        }
    }

    /// Server snapshots/deltas may legitimately lag a durable offline toggle.
    /// Re-project only still-pending setting commands after each mirror commit;
    /// the authoritative ACK/delta takes over once the command is acknowledged.
    private func reapplyPendingBonusSettingsOnQueue(mirrorCursor: Int) -> Bool {
        let rows = queryRows("""
          SELECT payload_json payloadJson,created_at createdAt
          FROM bonus_command_outbox
          WHERE command_type='setting' AND (
            state IN ('pending','syncing','uncertain')
            OR (state='acknowledged' AND COALESCE(server_ack_cursor,0)>?)
          )
          ORDER BY created_at,command_id
        """, [mirrorCursor])
        for row in rows {
            guard let json = row["payloadJson"] as? String,
                  let data = json.data(using: .utf8),
                  let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rule = payload["rule_type"] as? String,
                  let enabled = payload["enabled"] as? NSNumber,
                  let createdAt = (row["createdAt"] as? NSNumber)?.intValue,
                  run("""
                    INSERT INTO bonus_rule_settings(rule_type,enabled,config_json,config_version,updated_at)
                    VALUES(?,?,'{}',0,?)
                    ON CONFLICT(rule_type) DO UPDATE SET
                      enabled=excluded.enabled,updated_at=excluded.updated_at
                  """, [rule,enabled.intValue == 0 ? 0 : 1,createdAt]) else { return false }
        }
        return true
    }

    func localBonusOutbox(limit: Int) -> [String: Any] {
        localQueue.sync {
            [
                "intents": queryRows("""
                  SELECT intent_id intentId,payload_json payloadJson,state,attempts,next_retry_at nextRetryAt,
                    server_ack_cursor serverAckCursor,last_error lastError,created_at createdAt,modified_at modifiedAt
                  FROM play_intent_outbox WHERE state<>'acknowledged'
                  ORDER BY created_at,intent_id LIMIT ?
                """, [max(1,min(200,limit))]),
                "commands": queryRows("""
                  SELECT command_id commandId,command_type commandType,entity_key entityKey,payload_json payloadJson,
                    state,attempts,next_retry_at nextRetryAt,server_ack_cursor serverAckCursor,last_error lastError,
                    created_at createdAt,modified_at modifiedAt
                  FROM bonus_command_outbox WHERE state<>'acknowledged'
                  ORDER BY created_at,command_id LIMIT ?
                """, [max(1,min(200,limit))]),
            ]
        }
    }

    func acknowledgeBonusOutbox(intentIDs: [String], commandIDs: [String], cursor: Int) -> [String: Any] {
        localQueue.sync {
            let now = Int(Date().timeIntervalSince1970)
            let ok = checkedLocalTransaction {
                for id in Set(intentIDs) where !id.isEmpty {
                    guard run("UPDATE play_intent_outbox SET state='acknowledged',server_ack_cursor=?,last_error=NULL,modified_at=? WHERE intent_id=?", [cursor,now,id]) else { return false }
                }
                for id in Set(commandIDs) where !id.isEmpty {
                    guard run("UPDATE bonus_command_outbox SET state='acknowledged',server_ack_cursor=?,last_error=NULL,modified_at=? WHERE command_id=?", [cursor,now,id]) else { return false }
                }
                return true
            }
            return ok ? ["ok":true,"cursor":cursor] : ["error":"outbox_ack_failed"]
        }
    }

    func acknowledgePlayIntents(_ intentIDs: Set<String>) -> Int {
        guard !intentIDs.isEmpty else { return 0 }
        return localQueue.sync {
            let now = Int(Date().timeIntervalSince1970)
            var changed = 0
            for id in intentIDs where !id.isEmpty {
                if run("UPDATE play_intent_outbox SET state='acknowledged',server_ack_cursor=COALESCE(server_ack_cursor,0),last_error=NULL,modified_at=? WHERE intent_id=? AND state<>'acknowledged'", [now,id]) {
                    changed += Int(sqlite3_changes(sqlite))
                }
            }
            return changed
        }
    }

    /// Drains durable user commands directly from native SQLite. The caller
    /// supplies the same USER token used by local sync; JS never re-creates or
    /// posts a command outside this outbox.
    func syncBonusCommands(
        apiBase: String, token: String, limit: Int = 25,
        completion: @escaping ([String: Any]) -> Void
    ) {
        guard let base = URL(string: apiBase), !token.isEmpty else {
            completion(["error":"invalid_sync_config"]); return
        }
        let now = Int(Date().timeIntervalSince1970)
        let commands: [[String: Any]] = localQueue.sync {
            let rows = queryRows("""
              SELECT command_id commandId,command_type commandType,entity_key entityKey,payload_json payloadJson,
                attempts,created_at createdAt
              FROM bonus_command_outbox
              WHERE (state IN ('pending','uncertain') AND COALESCE(next_retry_at,0)<=?)
                 OR (state='syncing' AND modified_at<?)
              ORDER BY created_at,command_id LIMIT ?
            """, [now,now-60,max(1,min(100,limit))])
            guard !rows.isEmpty else { return [] }
            return checkedLocalTransaction {
                rows.allSatisfy { row in
                    guard let id = row["commandId"] as? String else { return false }
                    return run("UPDATE bonus_command_outbox SET state='syncing',modified_at=? WHERE command_id=?", [now,id])
                }
            } ? rows : []
        }
        guard !commands.isEmpty else {
            completion(["ok":true,"attempted":0,"acknowledged":0,"pending":0]); return
        }

        let group = DispatchGroup()
        let lock = NSLock()
        var acknowledged = 0, failed = 0, uncertain = 0
        var maximumCursor = 0
        for command in commands {
            guard let commandID = command["commandId"] as? String else { continue }
            guard let type = command["commandType"] as? String,
                  ["setting","revoke"].contains(type),
                  let payloadJSON = command["payloadJson"] as? String,
                  let payloadData = payloadJSON.data(using: .utf8),
                  let payload = try? JSONSerialization.jsonObject(with: payloadData) as? [String: Any] else {
                localQueue.sync {
                    _ = run("UPDATE bonus_command_outbox SET state='failed',last_error='invalid_local_command',modified_at=? WHERE command_id=?", [Int(Date().timeIntervalSince1970),commandID])
                }
                failed += 1
                continue
            }
            let path = type == "setting" ? "/settings/bonus" : "/bonus/revoke"
            guard let url = URL(string: path, relativeTo: base) else {
                localQueue.sync {
                    _ = run("UPDATE bonus_command_outbox SET state='failed',last_error='invalid_sync_url',modified_at=? WHERE command_id=?", [Int(Date().timeIntervalSince1970),commandID])
                }
                failed += 1
                continue
            }
            var body: [String: Any] = ["commandId":commandID]
            if type == "setting" {
                body["ruleType"] = payload["rule_type"]
                body["enabled"] = ((payload["enabled"] as? NSNumber)?.intValue ?? 0) != 0
            } else {
                body["eventId"] = payload["event_id"]
                if let reason = payload["reason"] { body["reason"] = reason }
            }
            guard JSONSerialization.isValidJSONObject(body),
                  let requestBody = try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]) else {
                localQueue.sync {
                    _ = run("UPDATE bonus_command_outbox SET state='failed',last_error='invalid_command_body',modified_at=? WHERE command_id=?", [Int(Date().timeIntervalSince1970),commandID])
                }
                failed += 1
                continue
            }
            var request = URLRequest(url: url)
            request.httpMethod = "POST"
            request.httpBody = requestBody
            request.timeoutInterval = 15
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "content-type")
            group.enter()
            URLSession.shared.dataTask(with: request) { data, response, error in
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                let result = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
                let echoed = result["commandId"] as? String
                let cursor = (result["syncCursor"] as? NSNumber)?.intValue ?? 0
                let success = (200..<300).contains(status) && echoed == commandID && result["ok"] as? Bool == true
                // A local sleep adjustment may be revoked before its native
                // completion reaches the Worker. Keep that command retryable.
                let awaitingSleepEvidence = (command["entityKey"] as? String ?? command["entity_key"] as? String ?? "").hasPrefix("sleep-native:")
                    && result["error"] as? String == "event_not_found"
                let definiteFailure = (400..<500).contains(status) && status != 408 && status != 429 && !awaitingSleepEvidence
                self.localQueue.async {
                    let updateAt = Int(Date().timeIntervalSince1970)
                    if success {
                        _ = self.run("UPDATE bonus_command_outbox SET state='acknowledged',server_ack_cursor=?,last_error=NULL,modified_at=? WHERE command_id=?", [cursor,updateAt,commandID])
                    } else if definiteFailure {
                        self.rejectBonusCommandOnQueue(commandID, error: String(data:data ?? Data(),encoding:.utf8) ?? "http_\(status)", modifiedAt: updateAt)
                    } else {
                        let attempts = ((command["attempts"] as? NSNumber)?.intValue ?? 0) + 1
                        let delay = min(3600, max(30, 30 << min(6, attempts-1)))
                        _ = self.run("UPDATE bonus_command_outbox SET state='uncertain',attempts=?,next_retry_at=?,last_error=?,modified_at=? WHERE command_id=?", [attempts,updateAt+delay,error?.localizedDescription ?? "http_\(status)",updateAt,commandID])
                    }
                    lock.lock()
                    if success { acknowledged += 1; maximumCursor = max(maximumCursor,cursor) }
                    else if definiteFailure { failed += 1 } else { uncertain += 1 }
                    lock.unlock()
                    group.leave()
                }
            }.resume()
        }
        group.notify(queue: .main) {
            completion(["ok":true,"attempted":commands.count,"acknowledged":acknowledged,
                        "failed":failed,"uncertain":uncertain,"syncCursor":maximumCursor])
        }
    }

    private static let playlistRankingSettingsKey = "playlist_ranking_settings"
    private static let playlistRankingServerBaseKey = "playlist_ranking_settings_server_base"

    private func playlistPreferenceNameKey(_ value: String) -> String {
        let folded = value.precomposedStringWithCanonicalMapping
            .folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en_US_POSIX"))
        return folded.unicodeScalars.reduce(into: "") { result, scalar in
            if CharacterSet.alphanumerics.contains(scalar) { result.unicodeScalars.append(scalar) }
            else if !result.hasSuffix(" ") { result.append(" ") }
        }.split(separator: " ").joined(separator: " ")
    }

    private func decodePlaylistRankingSettings(_ raw: String?) -> [String: Any] {
        guard let raw, let data = raw.data(using: .utf8),
              let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        return value
    }

    private func encodePlaylistRankingSettings(_ value: [String: Any]) -> String? {
        guard JSONSerialization.isValidJSONObject(value),
              let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func playlistPreferenceStampWins(_ candidate: [String: Any], _ current: [String: Any]?) -> Bool {
        guard let current else { return true }
        let left = ((candidate["updatedAt"] as? NSNumber)?.int64Value ?? 0,
                    candidate["deviceId"] as? String ?? "", candidate["commandId"] as? String ?? "")
        let right = ((current["updatedAt"] as? NSNumber)?.int64Value ?? 0,
                     current["deviceId"] as? String ?? "", current["commandId"] as? String ?? "")
        if left.0 != right.0 { return left.0 > right.0 }
        if left.1 != right.1 { return left.1 > right.1 }
        return left.2 > right.2
    }

    /// Apply one stamped preference to the locally projected settings. Server
    /// and native use the same last-writer tuple, so an offline replay cannot
    /// flip a newer value merely because it arrived later.
    private func applyPlaylistPreferencePayload(_ payload: [String: Any], to source: [String: Any]) -> [String: Any]? {
        guard let commandID = payload["commandId"] as? String, !commandID.isEmpty,
              let playlist = payload["playlist"] as? [String: Any],
              let name = playlist["name"] as? String, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let field = payload["field"] as? String, ["rankExcluded","hidden","favorite"].contains(field),
              let value = payload["value"] as? Bool,
              let updatedAt = (payload["updatedAt"] as? NSNumber)?.int64Value, updatedAt > 0,
              let deviceID = payload["deviceId"] as? String, !deviceID.isEmpty else { return nil }
        let playlistID = ((playlist["id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "")
            .precomposedStringWithCanonicalMapping.lowercased(with: Locale(identifier:"en_US_POSIX"))
        let nameKey = playlistPreferenceNameKey(name)
        guard !nameKey.isEmpty else { return nil }
        var settings = source
        var preferences = (settings["preferences"] as? [[String: Any]]) ?? []
        let exact = playlistID.isEmpty ? nil : preferences.firstIndex { (($0["ids"] as? [String]) ?? []).contains(playlistID) }
        let sameNames = preferences.indices.filter { ($0 < preferences.count ? preferences[$0]["nameKey"] as? String : nil) == nameKey }
        let index = exact ?? (sameNames.count == 1 ? sameNames[0] : nil)
        var record: [String: Any] = index.map { preferences[$0] } ?? ["ids":[],"name":name,"nameKey":nameKey]
        var ids = (record["ids"] as? [String]) ?? []
        if !playlistID.isEmpty && !ids.contains(playlistID) { ids.append(playlistID); ids.sort() }
        record["ids"] = ids
        record["name"] = name
        record["nameKey"] = nameKey
        let stamp: [String: Any] = ["value":value,"updatedAt":updatedAt,"deviceId":deviceID,"commandId":commandID]
        if playlistPreferenceStampWins(stamp, record[field] as? [String: Any]) { record[field] = stamp }
        if let index { preferences[index] = record } else { preferences.append(record) }

        // The first stamped command takes ownership of matching legacy keys.
        // This is what makes an explicit `false` capable of restoring a
        // playlist that older clients had only added to the flat excludes set.
        var legacy = (settings["legacyExcludes"] as? [String]) ?? ((settings["excludes"] as? [String]) ?? [])
        let ownedKeys = Set(ids + [playlistID,nameKey].filter { !$0.isEmpty })
        legacy.removeAll { ownedKeys.contains($0) || playlistPreferenceNameKey($0) == nameKey }
        var excludes = Set(legacy)
        for item in preferences {
            guard let rank = item["rankExcluded"] as? [String: Any], rank["value"] as? Bool == true else { continue }
            let itemIDs = (item["ids"] as? [String]) ?? []
            if itemIDs.isEmpty, let key = item["nameKey"] as? String, !key.isEmpty { excludes.insert(key) }
            else { itemIDs.forEach { excludes.insert($0) } }
        }
        settings["preferences"] = preferences.sorted {
            String(describing: $0["nameKey"] ?? "") < String(describing: $1["nameKey"] ?? "")
        }
        settings["legacyExcludes"] = legacy.sorted()
        settings["excludes"] = excludes.sorted()
        return settings
    }

    private func reapplyPendingPlaylistPreferencesOnQueue(mirrorCursor: Int) -> Bool {
        guard run("DELETE FROM playlist_preference_outbox WHERE state='acknowledged' AND COALESCE(server_ack_cursor,0)<=?", [mirrorCursor]) else { return false }
        let current = string("SELECT value FROM settings WHERE key=?", [Self.playlistRankingSettingsKey])
        let baseRaw = stateValue(Self.playlistRankingServerBaseKey) ?? current ?? "{}"
        var settings = decodePlaylistRankingSettings(baseRaw)
        let commands = queryRows("""
          SELECT payload_json payloadJson FROM playlist_preference_outbox
          WHERE state IN ('pending','syncing','uncertain')
             OR (state='acknowledged' AND COALESCE(server_ack_cursor,0)>?)
          ORDER BY updated_at,device_id,command_id
        """, [mirrorCursor])
        for command in commands {
            guard let raw = command["payloadJson"] as? String,
                  let data = raw.data(using: .utf8),
                  let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let next = applyPlaylistPreferencePayload(payload, to: settings) else { return false }
            settings = next
        }
        guard let encoded = encodePlaylistRankingSettings(settings) else { return false }
        return run("INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)", [Self.playlistRankingSettingsKey,encoded])
    }

    func localPlaylistPreferences() -> [String: Any] {
        localQueue.sync {
            let settings = decodePlaylistRankingSettings(string("SELECT value FROM settings WHERE key=?", [Self.playlistRankingSettingsKey]))
            return [
                "settings": settings,
                "syncCursor": scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'"),
                "pending": scalar("SELECT COUNT(*) FROM playlist_preference_outbox WHERE state<>'acknowledged' AND state<>'failed'"),
                "commands": queryRows("""
                  SELECT command_id commandId,playlist_id playlistId,playlist_name playlistName,name_key nameKey,
                    field,value,updated_at updatedAt,device_id deviceId,state,server_ack_cursor serverAckCursor,last_error lastError
                  FROM playlist_preference_outbox ORDER BY updated_at,command_id
                """),
            ]
        }
    }

    func enqueuePlaylistPreference(
        commandID: String, playlistID: String?, playlistName: String,
        field: String, value: Bool, updatedAt: Int64, deviceID: String
    ) -> [String: Any] {
        let rawID = playlistID?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let id = rawID.precomposedStringWithCanonicalMapping.lowercased(with: Locale(identifier:"en_US_POSIX"))
        let name = playlistName.trimmingCharacters(in: .whitespacesAndNewlines)
        let nameKey = playlistPreferenceNameKey(name)
        guard commandID.count >= 12, !name.isEmpty, !nameKey.isEmpty,
              ["rankExcluded","hidden","favorite"].contains(field), updatedAt > 0, !deviceID.isEmpty else {
            return ["error":"invalid_playlist_preference"]
        }
        let payload: [String: Any] = [
            "commandId":commandID,"playlist":["id":rawID,"name":name],"field":field,"value":value,
            "updatedAt":updatedAt,"deviceId":deviceID,
        ]
        guard let payloadJSON = encodePlaylistRankingSettings(payload) else { return ["error":"invalid_playlist_preference"] }
        return localQueue.sync {
            if let existing = queryRows("SELECT payload_json payloadJson,state FROM playlist_preference_outbox WHERE command_id=?", [commandID]).first {
                guard existing["payloadJson"] as? String == payloadJSON else { return ["error":"command_conflict","commandId":commandID] }
                var result = localPlaylistPreferencesOnQueue()
                result["ok"] = true; result["replayed"] = true; result["commandId"] = commandID
                result["pending"] = existing["state"] as? String != "acknowledged"
                return result
            }
            let cursor = scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'")
            let now = Int(Date().timeIntervalSince1970)
            let ok = checkedLocalTransaction {
                if stateValue(Self.playlistRankingServerBaseKey) == nil {
                    let base = string("SELECT value FROM settings WHERE key=?", [Self.playlistRankingSettingsKey]) ?? "{}"
                    guard setLocalSyncState(Self.playlistRankingServerBaseKey,base) else { return false }
                }
                guard run("""
                  INSERT INTO playlist_preference_outbox(command_id,playlist_id,playlist_name,name_key,field,value,updated_at,device_id,
                    payload_json,state,created_at,modified_at)
                  VALUES(?,?,?,?,?,?,?,?,?,'pending',?,?)
                """, [commandID,id.isEmpty ? nil:id,name,nameKey,field,value ? 1:0,updatedAt,deviceID,payloadJSON,now,now]) else { return false }
                return reapplyPendingPlaylistPreferencesOnQueue(mirrorCursor: cursor)
            }
            guard ok else { return ["error":"command_commit_failed"] }
            var result = localPlaylistPreferencesOnQueue()
            result["ok"] = true; result["pending"] = true; result["commandId"] = commandID
            return result
        }
    }

    private func localPlaylistPreferencesOnQueue() -> [String: Any] {
        let settings = decodePlaylistRankingSettings(string("SELECT value FROM settings WHERE key=?", [Self.playlistRankingSettingsKey]))
        return ["settings":settings,
                "syncCursor":scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'"),
                "pending":scalar("SELECT COUNT(*) FROM playlist_preference_outbox WHERE state<>'acknowledged' AND state<>'failed'")]
    }

    func acknowledgePlaylistPreferenceCommands(
        commandIDs: [String], cursor: Int, settings: [String: Any]? = nil
    ) -> [String: Any] {
        localQueue.sync {
            let mirrorCursor = scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'")
            let now = Int(Date().timeIntervalSince1970)
            let ok = checkedLocalTransaction {
                if let settings, let encoded = encodePlaylistRankingSettings(settings),
                   !setLocalSyncState(Self.playlistRankingServerBaseKey,encoded) { return false }
                for commandID in commandIDs where !commandID.isEmpty {
                    guard run("UPDATE playlist_preference_outbox SET state='acknowledged',server_ack_cursor=?,last_error=NULL,modified_at=? WHERE command_id=?", [cursor,now,commandID]) else { return false }
                }
                return reapplyPendingPlaylistPreferencesOnQueue(mirrorCursor:mirrorCursor)
            }
            var result = localPlaylistPreferencesOnQueue()
            result["ok"] = ok; result["cursor"] = cursor
            return result
        }
    }

    func syncPlaylistPreferenceCommands(
        apiBase: String, token: String, limit: Int = 25,
        completion: @escaping ([String: Any]) -> Void
    ) {
        guard let base = URL(string: apiBase), !token.isEmpty else { completion(["error":"invalid_sync_config"]); return }
        let now = Int(Date().timeIntervalSince1970)
        let commands: [[String: Any]] = localQueue.sync {
            let rows = queryRows("""
              SELECT command_id commandId,payload_json payloadJson,attempts FROM playlist_preference_outbox
              WHERE (state IN ('pending','uncertain') AND COALESCE(next_retry_at,0)<=?)
                 OR (state='syncing' AND modified_at<?)
              ORDER BY updated_at,device_id,command_id LIMIT ?
            """, [now,now-60,max(1,min(100,limit))])
            guard !rows.isEmpty else { return [] }
            return checkedLocalTransaction {
                rows.allSatisfy { row in
                    guard let id = row["commandId"] as? String else { return false }
                    return run("UPDATE playlist_preference_outbox SET state='syncing',modified_at=? WHERE command_id=?", [now,id])
                }
            } ? rows : []
        }
        guard !commands.isEmpty else { completion(["ok":true,"attempted":0,"acknowledged":0,"pending":0]); return }
        let group = DispatchGroup(), lock = NSLock()
        var acknowledged = 0, failed = 0, uncertain = 0, maximumCursor = 0
        for command in commands {
            guard let commandID = command["commandId"] as? String,
                  let raw = command["payloadJson"] as? String,
                  let body = raw.data(using: .utf8),
                  let url = URL(string:"/settings/playlist-ranking/preference",relativeTo:base) else { continue }
            var request = URLRequest(url:url); request.httpMethod = "POST"; request.httpBody = body; request.timeoutInterval = 15
            request.setValue("Bearer \(token)",forHTTPHeaderField:"Authorization")
            request.setValue("application/json",forHTTPHeaderField:"content-type")
            group.enter()
            URLSession.shared.dataTask(with:request) { data,response,error in
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                let result = data.flatMap { try? JSONSerialization.jsonObject(with:$0) as? [String:Any] } ?? [:]
                let cursor = (result["syncCursor"] as? NSNumber)?.intValue ?? 0
                let success = (200..<300).contains(status) && result["ok"] as? Bool == true && result["commandId"] as? String == commandID
                let definiteFailure = (400..<500).contains(status) && status != 408 && status != 429
                self.localQueue.async {
                    let changedAt = Int(Date().timeIntervalSince1970)
                    let mirrorCursor = self.scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'")
                    _ = self.checkedLocalTransaction {
                        if success {
                            if let settings = result["settings"] as? [String:Any], let encoded = self.encodePlaylistRankingSettings(settings) {
                                guard self.setLocalSyncState(Self.playlistRankingServerBaseKey,encoded) else { return false }
                            }
                            guard self.run("UPDATE playlist_preference_outbox SET state='acknowledged',server_ack_cursor=?,last_error=NULL,modified_at=? WHERE command_id=?", [cursor,changedAt,commandID]) else { return false }
                        } else if definiteFailure {
                            guard self.run("UPDATE playlist_preference_outbox SET state='failed',last_error=?,modified_at=? WHERE command_id=?", [String(data:data ?? Data(),encoding:.utf8) ?? "http_\(status)",changedAt,commandID]) else { return false }
                        } else {
                            let attempts = ((command["attempts"] as? NSNumber)?.intValue ?? 0)+1
                            let delay = min(3600,max(30,30 << min(6,attempts-1)))
                            guard self.run("UPDATE playlist_preference_outbox SET state='uncertain',attempts=?,next_retry_at=?,last_error=?,modified_at=? WHERE command_id=?", [attempts,changedAt+delay,error?.localizedDescription ?? "http_\(status)",changedAt,commandID]) else { return false }
                        }
                        return self.reapplyPendingPlaylistPreferencesOnQueue(mirrorCursor:mirrorCursor)
                    }
                    lock.lock()
                    if success { acknowledged += 1; maximumCursor = max(maximumCursor,cursor) }
                    else if definiteFailure { failed += 1 } else { uncertain += 1 }
                    lock.unlock(); group.leave()
                }
            }.resume()
        }
        group.notify(queue:.main) {
            completion(["ok":true,"attempted":commands.count,"acknowledged":acknowledged,
                        "failed":failed,"uncertain":uncertain,"syncCursor":maximumCursor])
        }
    }

    func status() -> [String: Any] {
        localQueue.sync {
            let schemaVersion = stateValue("schema_version") ?? "0"
            let manifestChecksum = stateValue("manifest_checksum") ?? ""
            let requiresSnapshot = stateValue("snapshot_projection_v4") != "1"
            let lastfmFrom = stateValue("lastfm_from") ?? ""
            let rankingEngineVersion = stateValue("ranking_engine_version") ?? ""
            let tracks = scalar("SELECT COUNT(*) FROM tracks")
            let mirrorReady = (schemaVersion == "1" || schemaVersion == "2") && tracks > 0 && !requiresSnapshot && !manifestChecksum.isEmpty
            return [
                "local": scalar("SELECT COUNT(*) FROM play_events WHERE deleted_at IS NULL"),
                "pendingUpload": scalar("SELECT COUNT(*) FROM play_events WHERE cloud_uploaded = 0"),
                "tracks": tracks,
                "plays": scalar("SELECT COUNT(*) FROM plays WHERE deleted_at IS NULL"),
                "observations": scalar("SELECT COUNT(*) FROM play_observations WHERE deleted_at IS NULL"),
                "nativePlayBaselines": scalar("SELECT COUNT(*) FROM native_play_baseline"),
                "nativePlayResidual": scalar("SELECT COALESCE(SUM(residual_count),0) FROM native_play_baseline"),
                "playlistPreferenceCommands": scalar("SELECT COUNT(*) FROM playlist_preference_outbox"),
                "playlistPreferencePending": scalar("SELECT COUNT(*) FROM playlist_preference_outbox WHERE state IN ('pending','syncing','uncertain')"),
                "syncCursor": scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'"),
                "schemaVersion": schemaVersion,
                "manifestChecksum": manifestChecksum,
                "lastfmFrom": lastfmFrom,
                "rankingEngineVersion": rankingEngineVersion,
                "mirrorReady": mirrorReady,
                "rankReady": mirrorReady && Self.validLastfmFrom(lastfmFrom)
                    && rankingEngineVersion == Self.localRankingEngineVersion,
                // Builds before the URLComponents transport fix could turn
                // spaces into literal `+` characters in a few staged rows.
                // Force one authoritative snapshot after upgrading, then
                // resume cursor deltas normally.
                "requiresSnapshot": requiresSnapshot,
                "database": databaseURL().path,
                "container": Self.containerIdentifier,
                "cloudEnabled": cloudReplicationEnabled,
                "capabilities": ["localSyncSchema2": true, "bonusMilliPlays": true],
            ]
        }
    }

    private static func validLastfmFrom(_ value: String) -> Bool {
        value.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil
    }

    func recordLocalReadiness(_ payload: [String: Any]) -> [String: Any] {
        localQueue.sync {
            guard let requestedSchema = (payload["schemaVersion"] as? NSNumber)?.intValue,
                  requestedSchema == 1 || requestedSchema == 2,
                  let cursor = (payload["cursor"] as? NSNumber)?.intValue,
                  let manifestChecksum = payload["manifestChecksum"] as? String,
                  !manifestChecksum.isEmpty,
                  let lastfmFrom = payload["lastfmFrom"] as? String,
                  Self.validLastfmFrom(lastfmFrom),
                  let engineVersion = payload["rankingEngineVersion"] as? String,
                  engineVersion == Self.localRankingEngineVersion else {
                return ["error": "invalid_readiness"]
            }
            let currentCursor = scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'")
            let currentChecksum = stateValue("manifest_checksum") ?? ""
            let schemaVersion = stateValue("schema_version") ?? "0"
            let mirrorReady = (schemaVersion == "1" || schemaVersion == "2")
                && scalar("SELECT COUNT(*) FROM tracks") > 0
                && stateValue("snapshot_projection_v4") == "1"
                && !currentChecksum.isEmpty
            guard mirrorReady, currentCursor == cursor, currentChecksum == manifestChecksum else {
                return ["error": "mirror_not_ready", "currentCursor": currentCursor]
            }
            let existingEngine = stateValue("ranking_engine_version") ?? ""
            let verifiedByParity = payload["verifiedByParity"] as? Bool == true
            guard existingEngine.isEmpty || existingEngine == engineVersion || verifiedByParity else {
                return ["error": "ranking_engine_mismatch"]
            }
            let ok = transaction {
                setLocalSyncState("lastfm_from", lastfmFrom)
                    && setLocalSyncState("ranking_engine_version", engineVersion)
            }
            return ok ? [
                "ok": true, "cursor": currentCursor, "lastfmFrom": lastfmFrom,
                "rankingEngineVersion": engineVersion, "mirrorReady": true, "rankReady": true,
            ] : ["error": "readiness_commit_failed"]
        }
    }

    func sync() {
        guard cloudReplicationEnabled else { return }
        uploadPending { [weak self] in self?.downloadAll() }
    }

    private static func hasCloudKitEntitlement() -> Bool {
        // CloudKit is optional. Keep it disabled unless a CloudKit-enabled
        // target explicitly opts in through Info.plist; the local SQLite and
        // Cloudflare replication paths do not require an iCloud entitlement.
        Bundle.main.object(forInfoDictionaryKey: "CloudKitEnabled") as? Bool == true
    }

    private func openDatabase() {
        let url = databaseURL()
        try? FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        guard sqlite3_open_v2(
            url.path,
            &sqlite,
            SQLITE_OPEN_CREATE | SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX,
            nil
        ) == SQLITE_OK else {
            NSLog("CloudPlayStore could not open SQLite database at %@", url.path)
            return
        }
        execute("PRAGMA journal_mode=WAL")
        execute("PRAGMA synchronous=NORMAL")
        execute("PRAGMA busy_timeout=3000")
        execute("PRAGMA foreign_keys=ON")
        execute("""
            CREATE TABLE IF NOT EXISTS play_events (
                event_id TEXT PRIMARY KEY NOT NULL,
                persistent_id TEXT,
                track_id TEXT,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                album TEXT,
                started_at INTEGER NOT NULL,
                completed_at INTEGER NOT NULL,
                duration INTEGER NOT NULL,
                device TEXT NOT NULL,
                source TEXT NOT NULL DEFAULT 'native',
                lastfm_uts INTEGER,
                reconciliation_status TEXT NOT NULL DEFAULT 'pending',
                deleted_at INTEGER,
                modified_at INTEGER NOT NULL,
                cloud_uploaded INTEGER NOT NULL DEFAULT 0,
                intent_id TEXT,
                intent_ordinal INTEGER,
                start_reason TEXT,
                source_position INTEGER
            )
        """)
        for (name, type) in [("intent_id", "TEXT"), ("intent_ordinal", "INTEGER"),
                             ("start_reason", "TEXT"), ("source_position", "INTEGER"), ("sleep_context", "TEXT")] {
            if strings("SELECT name FROM pragma_table_info('play_events') WHERE name=?", [name]).isEmpty {
                execute("ALTER TABLE play_events ADD COLUMN \(name) \(type)")
            }
        }
        execute("CREATE INDEX IF NOT EXISTS play_events_completed_at ON play_events(completed_at DESC)")
        execute("CREATE INDEX IF NOT EXISTS play_events_pending ON play_events(cloud_uploaded, modified_at)")
        execute("""
            CREATE TABLE IF NOT EXISTS playlist_usage_sessions (
                session_id TEXT PRIMARY KEY,
                device TEXT NOT NULL,
                local_id TEXT NOT NULL,
                name TEXT NOT NULL,
                started_at INTEGER NOT NULL,
                ended_at INTEGER,
                valid INTEGER NOT NULL DEFAULT 0,
                completed_count INTEGER NOT NULL DEFAULT 0,
                completed_distinct INTEGER NOT NULL DEFAULT 0,
                depth REAL NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL
            )
        """)
        execute("CREATE INDEX IF NOT EXISTS playlist_usage_sessions_active ON playlist_usage_sessions(device,ended_at,started_at DESC)")
        execute("CREATE INDEX IF NOT EXISTS playlist_usage_sessions_playlist ON playlist_usage_sessions(local_id,valid)")
        execute("""
            CREATE TABLE IF NOT EXISTS playlist_usage_session_members (
                session_id TEXT NOT NULL,
                persistent_id TEXT NOT NULL,
                PRIMARY KEY(session_id,persistent_id),
                FOREIGN KEY(session_id) REFERENCES playlist_usage_sessions(session_id) ON DELETE CASCADE
            )
        """)
        execute("""
            CREATE TABLE IF NOT EXISTS playlist_usage_session_completions (
                session_id TEXT NOT NULL,
                event_id TEXT NOT NULL,
                persistent_id TEXT NOT NULL,
                completed_at INTEGER NOT NULL,
                PRIMARY KEY(session_id,event_id),
                FOREIGN KEY(session_id) REFERENCES playlist_usage_sessions(session_id) ON DELETE CASCADE
            )
        """)
        createLocalMirrorSchema()
    }

    private func databaseURL() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent("Stats", isDirectory: true)
            .appendingPathComponent("cloud-plays-v1.sqlite3")
    }

    private func execute(_ sql: String) {
        guard let sqlite else { return }
        var error: UnsafeMutablePointer<Int8>?
        if sqlite3_exec(sqlite, sql, nil, nil, &error) != SQLITE_OK {
            let message = error.map { String(cString: $0) } ?? "unknown"
            sqlite3_free(error)
            NSLog("CloudPlayStore SQLite error: %@", message)
        }
    }

    @discardableResult
    private func executeChecked(_ sql: String) -> Bool {
        guard let sqlite else { return false }
        var error: UnsafeMutablePointer<Int8>?
        let status = sqlite3_exec(sqlite, sql, nil, nil, &error)
        guard status == SQLITE_OK else {
            let message = error.map { String(cString: $0) } ?? "unknown"
            sqlite3_free(error)
            NSLog("CloudPlayStore SQLite error: %@", message)
            return false
        }
        return true
    }

    /// Roster replacement is the only durable device-membership write. Do not
    /// acknowledge it unless both BEGIN and COMMIT actually succeed; a failed
    /// COMMIT is explicitly rolled back so the previous verified row remains.
    private func checkedRosterTransaction(_ body: () -> Bool) -> Bool {
        guard executeChecked("BEGIN IMMEDIATE") else { return false }
        guard body() else {
            _ = executeChecked("ROLLBACK")
            return false
        }
        guard executeChecked("COMMIT") else {
            _ = executeChecked("ROLLBACK")
            return false
        }
        return true
    }

    private func checkedLocalTransaction(_ body: () -> Bool) -> Bool {
        guard executeChecked("BEGIN IMMEDIATE") else { return false }
        guard body(), executeChecked("COMMIT") else {
            _ = executeChecked("ROLLBACK")
            return false
        }
        return true
    }

    private func transaction(_ body: () -> Bool) -> Bool {
        guard sqlite != nil else { return false }
        execute("BEGIN IMMEDIATE")
        if body() {
            execute("COMMIT")
            return true
        }
        execute("ROLLBACK")
        return false
    }

    private func createLocalMirrorSchema() {
        execute("""
            CREATE TABLE IF NOT EXISTS tracks (
                id TEXT PRIMARY KEY NOT NULL, apple_pid TEXT, title TEXT NOT NULL,
                artist TEXT, album_artist TEXT, album TEXT, genre TEXT, duration_s INTEGER,
                year INTEGER, date_added TEXT, comments TEXT, apple_plays INTEGER,
                apple_skips INTEGER, my_rating REAL, last_played TEXT,
                plays_to_12_2024 INTEGER NOT NULL DEFAULT 0, artist_id TEXT, album_id TEXT,
                genre_id TEXT, updated_at TEXT, key_title TEXT, key_artist TEXT,
                key_album_artist TEXT, key_album TEXT, in_library INTEGER,
                library_metadata TEXT, rank_weight REAL, rank_weight_custom REAL,
                stop_rating_at TEXT, rank_weight_override REAL, no_rating INTEGER
            )
        """)
        execute("CREATE INDEX IF NOT EXISTS local_tracks_apple_pid ON tracks(apple_pid)")
        execute("CREATE INDEX IF NOT EXISTS local_tracks_artist ON tracks(artist)")
        execute("""
            CREATE TABLE IF NOT EXISTS native_play_baseline (
                persistent_id TEXT PRIMARY KEY NOT NULL,
                play_count INTEGER NOT NULL,
                last_played REAL,
                fingerprint TEXT NOT NULL,
                seen_at INTEGER NOT NULL,
                residual_count INTEGER NOT NULL DEFAULT 0,
                last_gap_count INTEGER NOT NULL DEFAULT 0
            )
        """)
        if strings("SELECT name FROM pragma_table_info('native_play_baseline') WHERE name='count_last_played'", []).isEmpty {
            execute("ALTER TABLE native_play_baseline ADD COLUMN count_last_played REAL")
            execute("UPDATE native_play_baseline SET count_last_played=COALESCE(last_played,seen_at)")
        }
        if strings("SELECT name FROM pragma_table_info('native_play_baseline') WHERE name='pending_count'", []).isEmpty {
            execute("ALTER TABLE native_play_baseline ADD COLUMN pending_count INTEGER NOT NULL DEFAULT 0")
        }
        execute("""
            CREATE TABLE IF NOT EXISTS native_play_count_observations (
                persistent_id TEXT NOT NULL, previous_count INTEGER NOT NULL,
                play_count INTEGER NOT NULL, last_played REAL, observed_at INTEGER NOT NULL,
                PRIMARY KEY(persistent_id,previous_count,play_count,observed_at)
            )
        """)
        execute("""
            CREATE TRIGGER IF NOT EXISTS capture_native_same_clock_count BEFORE UPDATE ON native_play_baseline
            WHEN NEW.play_count>OLD.play_count AND COALESCE(NEW.last_played,0)<=COALESCE(OLD.count_last_played,OLD.last_played,0)
            BEGIN
                INSERT OR IGNORE INTO native_play_count_observations
                VALUES(OLD.persistent_id,OLD.play_count,NEW.play_count,NEW.last_played,NEW.seen_at);
            END
        """)
        execute("""
            CREATE TABLE IF NOT EXISTS native_play_export (
                event_id TEXT PRIMARY KEY NOT NULL,
                created_at INTEGER NOT NULL,
                acknowledged_at INTEGER
            )
        """)
        execute("""
            CREATE TABLE IF NOT EXISTS plays (
                play_id TEXT PRIMARY KEY NOT NULL, server_id INTEGER UNIQUE, track_id TEXT,
                title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT, play_date TEXT,
                played_at INTEGER, started_at INTEGER, completed_at INTEGER, duration INTEGER,
                hour INTEGER, minute INTEGER, lark_record INTEGER,
                not_in_library INTEGER NOT NULL DEFAULT 0, reconciliation_status TEXT NOT NULL DEFAULT 'pending',
                deleted_at INTEGER, modified_at INTEGER NOT NULL, server_managed INTEGER NOT NULL DEFAULT 0,
                intent_id TEXT, intent_ordinal INTEGER
            )
        """)
        for (name, type) in [("hour", "INTEGER"), ("minute", "INTEGER"), ("lark_record", "INTEGER"),
                             ("intent_id", "TEXT"), ("intent_ordinal", "INTEGER")] {
            if strings("SELECT name FROM pragma_table_info('plays') WHERE name=?", [name]).isEmpty {
                execute("ALTER TABLE plays ADD COLUMN \(name) \(type)")
            }
        }
        execute("CREATE INDEX IF NOT EXISTS local_plays_completed ON plays(completed_at DESC)")
        execute("CREATE INDEX IF NOT EXISTS local_plays_track ON plays(track_id, completed_at DESC)")
        execute("CREATE INDEX IF NOT EXISTS local_plays_active_played ON plays(COALESCE(played_at, completed_at) DESC, play_id DESC) WHERE deleted_at IS NULL")
        execute("CREATE INDEX IF NOT EXISTS local_plays_active_date ON plays(play_date, track_id) WHERE deleted_at IS NULL")
        execute("""
            CREATE TABLE IF NOT EXISTS play_observations (
                observation_id TEXT PRIMARY KEY NOT NULL, play_id TEXT NOT NULL,
                source TEXT NOT NULL, source_event_id TEXT, observed_at INTEGER,
                lastfm_uts INTEGER, device TEXT, server_play_id INTEGER,
                reconciliation_status TEXT NOT NULL DEFAULT 'pending', raw_json TEXT,
                deleted_at INTEGER, modified_at INTEGER NOT NULL,
                FOREIGN KEY(play_id) REFERENCES plays(play_id) ON DELETE CASCADE
            )
        """)
        execute("CREATE INDEX IF NOT EXISTS local_observations_play ON play_observations(play_id)")
        execute("CREATE INDEX IF NOT EXISTS local_observations_lastfm ON play_observations(lastfm_uts)")
        execute("CREATE UNIQUE INDEX IF NOT EXISTS local_observations_server ON play_observations(server_play_id,source) WHERE server_play_id IS NOT NULL")
        execute("""
            CREATE TABLE IF NOT EXISTS play_intents (
                intent_id TEXT PRIMARY KEY NOT NULL,
                device_id TEXT NOT NULL,
                action TEXT NOT NULL CHECK(action IN ('play','play-from-here')),
                track_id TEXT, persistent_id TEXT,
                source_kind TEXT NOT NULL, source_id TEXT, source_generation TEXT,
                source_index INTEGER NOT NULL, occurrence_key TEXT NOT NULL,
                audit_json TEXT NOT NULL,
                status TEXT NOT NULL CHECK(status IN ('staged','accepted','completed','cancelled','superseded','expired')),
                completed_event_id TEXT, completed_play_id TEXT,
                created_at INTEGER NOT NULL, modified_at INTEGER NOT NULL
            )
        """)
        execute("CREATE INDEX IF NOT EXISTS local_play_intents_status ON play_intents(status,modified_at)")
        execute("CREATE UNIQUE INDEX IF NOT EXISTS local_play_intents_completed_event ON play_intents(completed_event_id) WHERE completed_event_id IS NOT NULL")
        execute("""
            CREATE TABLE IF NOT EXISTS play_intent_outbox (
                intent_id TEXT PRIMARY KEY NOT NULL,
                payload_json TEXT NOT NULL,
                state TEXT NOT NULL DEFAULT 'pending',
                attempts INTEGER NOT NULL DEFAULT 0,
                next_retry_at INTEGER,
                server_ack_cursor INTEGER,
                last_error TEXT,
                created_at INTEGER NOT NULL, modified_at INTEGER NOT NULL,
                FOREIGN KEY(intent_id) REFERENCES play_intents(intent_id) ON DELETE CASCADE
            )
        """)
        execute("""
            CREATE TABLE IF NOT EXISTS bonus_events (
                event_id TEXT PRIMARY KEY NOT NULL,
                rule_type TEXT NOT NULL,
                epoch_id TEXT NOT NULL,
                award_key TEXT NOT NULL,
                track_id TEXT,
                award_completed_at INTEGER NOT NULL,
                award_local_date TEXT NOT NULL,
                bonus_milli_plays INTEGER NOT NULL,
                bonus_duration_ms INTEGER NOT NULL,
                evidence_json TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                revoked_at INTEGER,
                revoke_reason TEXT
            )
        """)
        execute("CREATE INDEX IF NOT EXISTS local_bonus_events_track ON bonus_events(track_id,award_completed_at DESC)")
        execute("CREATE INDEX IF NOT EXISTS local_bonus_events_active ON bonus_events(revoked_at,award_completed_at DESC)")
        execute("CREATE INDEX IF NOT EXISTS local_bonus_events_period ON bonus_events(award_local_date,revoked_at,track_id)")
        execute("""
            CREATE TABLE IF NOT EXISTS bonus_rule_settings (
                rule_type TEXT PRIMARY KEY NOT NULL,
                enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
                config_json TEXT NOT NULL,
                config_version INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )
        """)
        execute("""
            CREATE TABLE IF NOT EXISTS bonus_command_outbox (
                command_id TEXT PRIMARY KEY NOT NULL,
                command_type TEXT NOT NULL CHECK(command_type IN ('setting','revoke')),
                entity_key TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                rollback_json TEXT NOT NULL DEFAULT '{"existed":false}',
                state TEXT NOT NULL DEFAULT 'pending',
                attempts INTEGER NOT NULL DEFAULT 0,
                next_retry_at INTEGER,
                server_ack_cursor INTEGER,
                last_error TEXT,
                created_at INTEGER NOT NULL, modified_at INTEGER NOT NULL
            )
        """)
        if strings("SELECT name FROM pragma_table_info('bonus_command_outbox') WHERE name='rollback_json'", []).isEmpty {
            execute("ALTER TABLE bonus_command_outbox ADD COLUMN rollback_json TEXT NOT NULL DEFAULT '{\"existed\":false}'")
        }
        execute("""
            CREATE TABLE IF NOT EXISTS playlist_preference_outbox (
                command_id TEXT PRIMARY KEY NOT NULL,
                playlist_id TEXT,
                playlist_name TEXT NOT NULL,
                name_key TEXT NOT NULL,
                field TEXT NOT NULL CHECK(field IN ('rankExcluded','hidden','favorite')),
                value INTEGER NOT NULL CHECK(value IN (0,1)),
                updated_at INTEGER NOT NULL,
                device_id TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                state TEXT NOT NULL DEFAULT 'pending',
                attempts INTEGER NOT NULL DEFAULT 0,
                next_retry_at INTEGER,
                server_ack_cursor INTEGER,
                last_error TEXT,
                created_at INTEGER NOT NULL, modified_at INTEGER NOT NULL
            )
        """)
        // SQLite cannot widen a CHECK constraint in place. Preserve every
        // pending command while upgrading stores created before app-managed
        // playlist favourites were introduced.
        if !(string("SELECT sql FROM sqlite_master WHERE type='table' AND name='playlist_preference_outbox'", []) ?? "").contains("'favorite'") {
            _ = checkedLocalTransaction {
                guard run("ALTER TABLE playlist_preference_outbox RENAME TO playlist_preference_outbox_legacy") else { return false }
                guard run("""
                  CREATE TABLE playlist_preference_outbox (
                    command_id TEXT PRIMARY KEY NOT NULL,
                    playlist_id TEXT,
                    playlist_name TEXT NOT NULL,
                    name_key TEXT NOT NULL,
                    field TEXT NOT NULL CHECK(field IN ('rankExcluded','hidden','favorite')),
                    value INTEGER NOT NULL CHECK(value IN (0,1)),
                    updated_at INTEGER NOT NULL,
                    device_id TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    state TEXT NOT NULL DEFAULT 'pending',
                    attempts INTEGER NOT NULL DEFAULT 0,
                    next_retry_at INTEGER,
                    server_ack_cursor INTEGER,
                    last_error TEXT,
                    created_at INTEGER NOT NULL, modified_at INTEGER NOT NULL
                  )
                """) else { return false }
                guard run("INSERT INTO playlist_preference_outbox SELECT * FROM playlist_preference_outbox_legacy") else { return false }
                return run("DROP TABLE playlist_preference_outbox_legacy")
            }
        }
        execute("CREATE INDEX IF NOT EXISTS local_playlist_preference_outbox_state ON playlist_preference_outbox(state,next_retry_at,created_at)")
        execute("""
            CREATE TABLE IF NOT EXISTS aliases (
                key_artist TEXT NOT NULL, key_title TEXT NOT NULL, key_album TEXT NOT NULL DEFAULT '',
                track_id TEXT NOT NULL, origin TEXT NOT NULL, PRIMARY KEY(key_artist,key_title,key_album)
            )
        """)
        execute("""
            CREATE TABLE IF NOT EXISTS rank_snapshots (
                kind TEXT NOT NULL, period TEXT NOT NULL, rank INTEGER NOT NULL,
                entity_id TEXT, label TEXT, source TEXT NOT NULL,
                PRIMARY KEY(kind,period,rank,source)
            )
        """)
        execute("""
            CREATE TABLE IF NOT EXISTS board_periods (
                period TEXT PRIMARY KEY NOT NULL, kind TEXT NOT NULL, from_date TEXT NOT NULL,
                to_date TEXT NOT NULL, source TEXT NOT NULL
            )
        """)
        execute("""
            CREATE TABLE IF NOT EXISTS board (
                period TEXT NOT NULL, slot TEXT NOT NULL, pos INTEGER NOT NULL, entity TEXT NOT NULL,
                PRIMARY KEY(period,slot,pos,entity)
            )
        """)
        execute("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)")
        // Device playlist membership is local-only state. It deliberately is
        // not a mirror entity: a canonical server snapshot replacement must
        // preserve the last verified roster for offline startup.
        execute("""
            CREATE TABLE IF NOT EXISTS local_playlist_roster (
                singleton INTEGER PRIMARY KEY NOT NULL CHECK(singleton = 1),
                schema_version INTEGER NOT NULL,
                generation TEXT NOT NULL,
                payload TEXT NOT NULL,
                checksum TEXT NOT NULL,
                playlist_count INTEGER NOT NULL,
                item_count INTEGER NOT NULL,
                saved_at INTEGER NOT NULL
            )
        """)
        execute("""
            CREATE TABLE IF NOT EXISTS notification_events (
                id TEXT PRIMARY KEY NOT NULL, fingerprint TEXT NOT NULL, type TEXT NOT NULL,
                entity_kind TEXT, entity_id TEXT, title TEXT NOT NULL, body TEXT NOT NULL,
                priority TEXT NOT NULL, route TEXT, payload TEXT NOT NULL,
                event_at TEXT NOT NULL, created_at TEXT NOT NULL, read_at TEXT
            )
        """)
        execute("CREATE TABLE IF NOT EXISTS local_sync_state (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)")
        execute("""
            CREATE TABLE IF NOT EXISTS local_snapshot_rows (
                snapshot_id TEXT NOT NULL, entity TEXT NOT NULL, entity_key TEXT NOT NULL,
                row_json TEXT NOT NULL, PRIMARY KEY(snapshot_id,entity,entity_key)
            )
        """)
        execute("""
            CREATE TABLE IF NOT EXISTS local_snapshot_expected (
                snapshot_id TEXT NOT NULL, entity TEXT NOT NULL, expected_count INTEGER NOT NULL,
                PRIMARY KEY(snapshot_id,entity)
            )
        """)
        execute("""
            CREATE TABLE IF NOT EXISTS track_ranking_snapshot (
                mode TEXT NOT NULL,
                rank INTEGER NOT NULL,
                track_id TEXT NOT NULL,
                title TEXT NOT NULL,
                artist TEXT,
                level INTEGER NOT NULL,
                plays INTEGER NOT NULL,
                minutes INTEGER NOT NULL,
                rank_weight REAL NOT NULL,
                inactivity_plays REAL NOT NULL,
                inactivity_duration_ms REAL NOT NULL,
                ranking_plays REAL NOT NULL,
                ranking_duration_ms REAL NOT NULL,
                PRIMARY KEY(mode, rank)
            )
        """)
        execute("CREATE INDEX IF NOT EXISTS idx_trs_mode_track ON track_ranking_snapshot(mode, track_id)")
        execute("""
            CREATE TABLE IF NOT EXISTS track_ranking_snapshot_meta (
                mode TEXT PRIMARY KEY NOT NULL,
                fingerprint TEXT NOT NULL,
                as_of TEXT NOT NULL,
                lastfm_from TEXT NOT NULL,
                row_count INTEGER NOT NULL,
                rebuilt_at INTEGER NOT NULL
            )
        """)
        execute("""
            CREATE TABLE IF NOT EXISTS historical_month_rank_cache (
                period TEXT NOT NULL,
                track_id TEXT NOT NULL,
                rank INTEGER NOT NULL,
                PRIMARY KEY(period, track_id)
            )
        """)
        execute("CREATE INDEX IF NOT EXISTS idx_hmrc_track ON historical_month_rank_cache(track_id, period)")
        execute("""
            CREATE TABLE IF NOT EXISTS historical_month_rank_meta (
                period TEXT PRIMARY KEY NOT NULL,
                fingerprint TEXT NOT NULL,
                row_count INTEGER NOT NULL,
                rebuilt_at INTEGER NOT NULL
            )
        """)
        execute("""
            CREATE TABLE IF NOT EXISTS historical_affinity_month_cache (
                period TEXT NOT NULL,
                track_id TEXT NOT NULL,
                rank INTEGER NOT NULL,
                score REAL NOT NULL,
                PRIMARY KEY(period, track_id)
            )
        """)
        execute("CREATE INDEX IF NOT EXISTS idx_hamc_track ON historical_affinity_month_cache(track_id, period)")
        execute("""
            CREATE TABLE IF NOT EXISTS historical_affinity_month_meta (
                period TEXT PRIMARY KEY NOT NULL,
                fingerprint TEXT NOT NULL,
                row_count INTEGER NOT NULL,
                rebuilt_at INTEGER NOT NULL
            )
        """)
    }

    private func scalar(_ sql: String) -> Int {
        guard let sqlite else { return 0 }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, sql, -1, &statement, nil) == SQLITE_OK,
              sqlite3_step(statement) == SQLITE_ROW else { return 0 }
        return Int(sqlite3_column_int64(statement, 0))
    }

    private func stateValue(_ key: String) -> String? {
        guard let sqlite else { return nil }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, "SELECT value FROM local_sync_state WHERE key=?", -1, &statement, nil) == SQLITE_OK else { return nil }
        bind(key, at: 1, to: statement)
        guard sqlite3_step(statement) == SQLITE_ROW else { return nil }
        return text(statement, 0)
    }

    private func bind(_ value: String?, at index: Int32, to statement: OpaquePointer?) {
        if let value {
            sqlite3_bind_text(statement, index, value, -1, Self.sqliteTransient)
        } else {
            sqlite3_bind_null(statement, index)
        }
    }

    private func bind(_ value: Int?, at index: Int32, to statement: OpaquePointer?) {
        if let value { sqlite3_bind_int64(statement, index, sqlite3_int64(value)) }
        else { sqlite3_bind_null(statement, index) }
    }

    private func bindAny(_ value: Any?, at index: Int32, to statement: OpaquePointer?) {
        guard let value, !(value is NSNull) else {
            sqlite3_bind_null(statement, index)
            return
        }
        if let value = value as? String {
            bind(value, at: index, to: statement)
        } else if let value = value as? NSNumber {
            if CFNumberIsFloatType(value) { sqlite3_bind_double(statement, index, value.doubleValue) }
            else { sqlite3_bind_int64(statement, index, value.int64Value) }
        } else {
            bind(String(describing: value), at: index, to: statement)
        }
    }

    private func saveLocalEvent(_ event: CloudPlayEvent, uploaded: Bool) -> Bool {
        // Re-staging an old JS/native export can carry a fresh modifiedAt.
        // An exact acknowledged, reconciled shadow is terminal: a retry must
        // not resurrect it in any of the three local projections.
        if event.deletedAt == nil,
           scalar("""
               SELECT COUNT(*) FROM native_play_export x
               JOIN plays p ON p.play_id=x.event_id
               WHERE x.event_id=? AND x.acknowledged_at IS NOT NULL
                 AND p.deleted_at IS NOT NULL AND p.server_id IS NULL
               """, [event.eventId]) > 0 { return true }
        return upsert(event, uploaded: uploaded) && upsertLogicalPlay(event)
    }

    private func upsertLogicalPlay(_ event: CloudPlayEvent) -> Bool {
        guard let sqlite else { return false }
        let completedDate = Self.vietnamDate(event.completedAt)
        let sql = """
            INSERT INTO plays (
                play_id,track_id,title,artist,album,play_date,played_at,started_at,completed_at,duration,
                hour,minute,reconciliation_status,deleted_at,modified_at,server_managed,intent_id,intent_ordinal
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)
            ON CONFLICT(play_id) DO UPDATE SET
                track_id=COALESCE(excluded.track_id,plays.track_id), title=excluded.title,
                artist=excluded.artist, album=COALESCE(excluded.album,plays.album),
                play_date=excluded.play_date, played_at=excluded.played_at, started_at=excluded.started_at,
                completed_at=excluded.completed_at, duration=excluded.duration,
                hour=excluded.hour,minute=excluded.minute,
                reconciliation_status=excluded.reconciliation_status,
                deleted_at=excluded.deleted_at, modified_at=MAX(plays.modified_at,excluded.modified_at),
                intent_id=COALESCE(excluded.intent_id,plays.intent_id),
                intent_ordinal=COALESCE(excluded.intent_ordinal,plays.intent_ordinal)
        """
        var play: OpaquePointer?
        defer { sqlite3_finalize(play) }
        guard sqlite3_prepare_v2(sqlite, sql, -1, &play, nil) == SQLITE_OK else { return false }
        bind(event.eventId, at: 1, to: play)
        bind(event.trackId, at: 2, to: play)
        bind(event.title, at: 3, to: play)
        bind(event.artist, at: 4, to: play)
        bind(event.album, at: 5, to: play)
        bind(completedDate, at: 6, to: play)
        bind(event.completedAt, at: 7, to: play)
        bind(event.startedAt, at: 8, to: play)
        bind(event.completedAt, at: 9, to: play)
        bind(event.duration, at: 10, to: play)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Ho_Chi_Minh")!
        let components = calendar.dateComponents([.hour, .minute], from: Date(timeIntervalSince1970: TimeInterval(event.completedAt)))
        bind(components.hour, at: 11, to: play)
        bind(components.minute, at: 12, to: play)
        bind(event.reconciliationStatus, at: 13, to: play)
        bind(event.deletedAt, at: 14, to: play)
        bind(event.modifiedAt, at: 15, to: play)
        bind(event.intentId, at: 16, to: play)
        bind(event.intentOrdinal, at: 17, to: play)
        guard sqlite3_step(play) == SQLITE_DONE else { return false }

        var observation: OpaquePointer?
        defer { sqlite3_finalize(observation) }
        guard sqlite3_prepare_v2(sqlite, """
            INSERT INTO play_observations (
                observation_id,play_id,source,source_event_id,observed_at,lastfm_uts,device,
                reconciliation_status,deleted_at,modified_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(observation_id) DO UPDATE SET
                play_id=excluded.play_id, observed_at=excluded.observed_at,
                lastfm_uts=COALESCE(excluded.lastfm_uts,play_observations.lastfm_uts),
                device=COALESCE(excluded.device,play_observations.device),
                reconciliation_status=excluded.reconciliation_status,
                deleted_at=excluded.deleted_at,
                modified_at=MAX(play_observations.modified_at,excluded.modified_at)
        """, -1, &observation, nil) == SQLITE_OK else { return false }
        bind("\(event.source):\(event.eventId)", at: 1, to: observation)
        bind(event.eventId, at: 2, to: observation)
        bind(event.source, at: 3, to: observation)
        bind(event.eventId, at: 4, to: observation)
        bind(event.completedAt, at: 5, to: observation)
        bind(event.lastfmUts, at: 6, to: observation)
        bind(event.device, at: 7, to: observation)
        bind(event.reconciliationStatus, at: 8, to: observation)
        bind(event.deletedAt, at: 9, to: observation)
        bind(event.modifiedAt, at: 10, to: observation)
        return sqlite3_step(observation) == SQLITE_DONE
    }

    private static func vietnamDate(_ epoch: Int) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Asia/Ho_Chi_Minh")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: Date(timeIntervalSince1970: TimeInterval(epoch)))
    }

    private func upsert(_ event: CloudPlayEvent, uploaded: Bool) -> Bool {
        guard let sqlite else { return false }
        let sql = """
            INSERT INTO play_events (
                event_id, persistent_id, track_id, title, artist, album,
                started_at, completed_at, duration, device, source, lastfm_uts,
                reconciliation_status, deleted_at, modified_at, cloud_uploaded, intent_id, intent_ordinal,
                start_reason,source_position,sleep_context
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(event_id) DO UPDATE SET
                persistent_id=excluded.persistent_id, track_id=excluded.track_id,
                title=excluded.title, artist=excluded.artist, album=excluded.album,
                started_at=excluded.started_at, completed_at=excluded.completed_at,
                duration=excluded.duration, device=excluded.device, source=excluded.source,
                lastfm_uts=excluded.lastfm_uts,
                reconciliation_status=excluded.reconciliation_status,
                deleted_at=excluded.deleted_at,
                modified_at=MAX(play_events.modified_at, excluded.modified_at),
                cloud_uploaded=MAX(play_events.cloud_uploaded, excluded.cloud_uploaded),
                intent_id=COALESCE(excluded.intent_id,play_events.intent_id),
                intent_ordinal=COALESCE(excluded.intent_ordinal,play_events.intent_ordinal),
                start_reason=COALESCE(excluded.start_reason,play_events.start_reason),
                source_position=COALESCE(excluded.source_position,play_events.source_position),
                sleep_context=COALESCE(play_events.sleep_context,excluded.sleep_context)
        """
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, sql, -1, &statement, nil) == SQLITE_OK else { return false }
        bind(event.eventId, at: 1, to: statement)
        bind(event.persistentId, at: 2, to: statement)
        bind(event.trackId, at: 3, to: statement)
        bind(event.title, at: 4, to: statement)
        bind(event.artist, at: 5, to: statement)
        bind(event.album, at: 6, to: statement)
        bind(event.startedAt, at: 7, to: statement)
        bind(event.completedAt, at: 8, to: statement)
        bind(event.duration, at: 9, to: statement)
        bind(event.device, at: 10, to: statement)
        bind(event.source, at: 11, to: statement)
        bind(event.lastfmUts, at: 12, to: statement)
        bind(event.reconciliationStatus, at: 13, to: statement)
        bind(event.deletedAt, at: 14, to: statement)
        bind(event.modifiedAt, at: 15, to: statement)
        bind(uploaded ? 1 : 0, at: 16, to: statement)
        bind(event.intentId, at: 17, to: statement)
        bind(event.intentOrdinal, at: 18, to: statement)
        bind(event.startReason, at: 19, to: statement)
        bind(event.sourcePosition, at: 20, to: statement)
        bind(event.sleepContext?.json, at: 21, to: statement)
        return sqlite3_step(statement) == SQLITE_DONE
    }

    private func loadEvents(limit: Int, pendingOnly: Bool) -> [CloudPlayEvent] {
        guard let sqlite else { return [] }
        let condition = pendingOnly ? "WHERE cloud_uploaded = 0" : "WHERE deleted_at IS NULL"
        let sql = """
            SELECT event_id, persistent_id, track_id, title, artist, album,
                   started_at, completed_at, duration, device, source, lastfm_uts,
                   reconciliation_status, deleted_at, modified_at,intent_id,intent_ordinal,start_reason,source_position,sleep_context
            FROM play_events \(condition)
            ORDER BY completed_at DESC LIMIT ?
        """
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, sql, -1, &statement, nil) == SQLITE_OK else { return [] }
        sqlite3_bind_int(statement, 1, Int32(limit))
        var result: [CloudPlayEvent] = []
        while sqlite3_step(statement) == SQLITE_ROW {
            result.append(event(from: statement))
        }
        return result
    }

    private func text(_ statement: OpaquePointer?, _ column: Int32) -> String? {
        guard sqlite3_column_type(statement, column) != SQLITE_NULL,
              let value = sqlite3_column_text(statement, column) else { return nil }
        return String(cString: value)
    }

    private func integer(_ statement: OpaquePointer?, _ column: Int32) -> Int? {
        guard sqlite3_column_type(statement, column) != SQLITE_NULL else { return nil }
        return Int(sqlite3_column_int64(statement, column))
    }

    private func event(from statement: OpaquePointer?) -> CloudPlayEvent {
        CloudPlayEvent(
            eventId: text(statement, 0) ?? "",
            persistentId: text(statement, 1),
            trackId: text(statement, 2),
            title: text(statement, 3) ?? "",
            artist: text(statement, 4) ?? "",
            album: text(statement, 5),
            startedAt: integer(statement, 6) ?? 0,
            completedAt: integer(statement, 7) ?? 0,
            duration: integer(statement, 8) ?? 0,
            device: text(statement, 9) ?? "unknown",
            source: text(statement, 10) ?? "native",
            lastfmUts: integer(statement, 11),
            reconciliationStatus: text(statement, 12) ?? "pending",
            deletedAt: integer(statement, 13),
            modifiedAt: integer(statement, 14) ?? 0,
            intentId: text(statement, 15),
            intentOrdinal: integer(statement, 16),
            startReason: text(statement, 17),
            sourcePosition: integer(statement, 18),
            sleepContext: SleepListeningContext.decode(text(statement, 19))
        )
    }

    private let baseMirrorEntities = [
        "tracks", "plays", "aliases", "rank_snapshots", "board_periods",
        "board", "settings", "notification_events"
    ]

    private func mirrorEntities(schemaVersion: Int) -> [String] {
        schemaVersion >= 2 ? baseMirrorEntities + ["bonus_events", "bonus_rule_settings"] : baseMirrorEntities
    }

    func beginLocalSnapshot(_ manifest: [String: Any]) -> [String: Any] {
        localQueue.sync {
            guard let schemaVersion = (manifest["schemaVersion"] as? NSNumber)?.intValue,
                  schemaVersion == 1 || schemaVersion == 2,
                  let snapshotID = manifest["checksum"] as? String,
                  let tables = manifest["tables"] as? [[String: Any]] else {
                return ["error": "invalid_manifest"]
            }
            var seen = Set<String>()
            let entities = mirrorEntities(schemaVersion: schemaVersion)
            for table in tables {
                guard let entity = table["entity"] as? String,
                      entities.contains(entity),
                      let count = (table["rows"] as? NSNumber)?.intValue,
                      count >= 0, seen.insert(entity).inserted else {
                    return ["error": "invalid_manifest"]
                }
            }
            guard seen == Set(entities) else { return ["error": "invalid_manifest"] }
            let ok = transaction {
                guard run("DELETE FROM local_snapshot_rows"), run("DELETE FROM local_snapshot_expected") else { return false }
                for table in tables {
                    guard let entity = table["entity"] as? String,
                          entities.contains(entity),
                          let count = (table["rows"] as? NSNumber)?.intValue,
                          run(
                            "INSERT INTO local_snapshot_expected(snapshot_id,entity,expected_count) VALUES (?,?,?)",
                            [snapshotID, entity, count]
                          ) else { return false }
                }
                return setLocalSyncState("pending_snapshot", snapshotID)
                    && setLocalSyncState("pending_snapshot_schema", String(schemaVersion))
            }
            return ok ? ["ok": true, "snapshotId": snapshotID] : ["error": "snapshot_begin_failed"]
        }
    }

    func stageLocalSnapshotPage(snapshotID: String, entity: String, rows: [[String: Any]]) -> [String: Any] {
        localQueue.sync {
            let schemaVersion = Int(stateValue("pending_snapshot_schema") ?? "1") ?? 1
            guard mirrorEntities(schemaVersion: schemaVersion).contains(entity), !snapshotID.isEmpty,
                  stateValue("pending_snapshot") == snapshotID,
                  scalar(
                    "SELECT COUNT(*) FROM local_snapshot_expected WHERE snapshot_id=? AND entity=?",
                    [snapshotID, entity]
                  ) == 1 else { return ["error": "invalid_snapshot_page"] }
            var accepted = 0
            let ok = transaction {
                for row in rows {
                    guard let key = mirrorKey(entity: entity, row: row),
                          let data = try? JSONSerialization.data(withJSONObject: row, options: [.sortedKeys]),
                          let json = String(data: data, encoding: .utf8),
                          run(
                            "INSERT OR REPLACE INTO local_snapshot_rows(snapshot_id,entity,entity_key,row_json) VALUES (?,?,?,?)",
                            [snapshotID, entity, key, json]
                          ) else { return false }
                    accepted += 1
                }
                return true
            }
            return ok ? ["ok": true, "accepted": accepted] : ["error": "snapshot_page_failed"]
        }
    }

    func finalizeLocalSnapshot(_ manifest: [String: Any]) -> [String: Any] {
        localQueue.sync {
            guard let snapshotID = manifest["checksum"] as? String,
                  let cursor = (manifest["cursor"] as? NSNumber)?.intValue,
                  let lastfmFrom = manifest["lastfmFrom"] as? String,
                  Self.validLastfmFrom(lastfmFrom),
                  let schemaVersion = (manifest["schemaVersion"] as? NSNumber)?.intValue,
                  schemaVersion == 1 || schemaVersion == 2 else {
                return ["error": "invalid_manifest"]
            }
            let currentCursor = scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'")
            if stateValue("pending_snapshot") != snapshotID {
                if stateValue("manifest_checksum") == snapshotID && currentCursor >= cursor {
                    return [
                        "ok": true, "alreadyApplied": true, "imported": 0,
                        "cursor": currentCursor, "checksum": snapshotID,
                    ]
                }
                return ["error": "snapshot_mismatch", "currentCursor": currentCursor]
            }
            let entities = mirrorEntities(schemaVersion: schemaVersion)
            guard scalar(
                "SELECT COUNT(*) FROM local_snapshot_expected WHERE snapshot_id=?",
                [snapshotID]
            ) == entities.count else { return ["error": "invalid_manifest"] }
            for entity in entities {
                let expected = scalar(
                    "SELECT expected_count FROM local_snapshot_expected WHERE snapshot_id=? AND entity=?",
                    [snapshotID, entity]
                )
                let actual = scalar(
                    "SELECT COUNT(*) FROM local_snapshot_rows WHERE snapshot_id=? AND entity=?",
                    [snapshotID, entity]
                )
                if expected < 0 || expected != actual {
                    return ["error": "snapshot_incomplete", "entity": entity, "expected": expected, "actual": actual]
                }
            }

            var imported = 0
            let ok = transaction {
                guard clearServerMirror() else { return false }
                for entity in entities {
                    let staged = stagedRows(snapshotID: snapshotID, entity: entity)
                    for row in staged {
                        guard applyMirrorRow(entity: entity, row: row) else { return false }
                        imported += 1
                    }
                }
                return reapplyPendingBonusSettingsOnQueue(mirrorCursor: cursor)
                    && reapplyPendingPlaylistPreferencesOnQueue(mirrorCursor: cursor)
                    && setLocalSyncState("schema_version", String(schemaVersion))
                    && setLocalSyncState("cursor", String(cursor))
                    && setLocalSyncState("tracks_cursor", String(cursor))
                    && setLocalSyncState("manifest_checksum", snapshotID)
                    && setLocalSyncState("lastfm_from", lastfmFrom)
                    && setLocalSyncState("ranking_engine_version", Self.localRankingEngineVersion)
                    && setLocalSyncState("snapshot_transport_v3", "1")
                    && setLocalSyncState("snapshot_projection_v4", "1")
                    && setLocalSyncState("last_snapshot_at", ISO8601DateFormatter().string(from: Date()))
                    && run("DELETE FROM local_snapshot_rows")
                    && run("DELETE FROM local_snapshot_expected")
                    && setLocalSyncState("pending_snapshot", "")
                    && setLocalSyncState("pending_snapshot_schema", "")
            }
            return ok
                ? ["ok": true, "imported": imported, "cursor": cursor, "checksum": snapshotID]
                : ["error": "snapshot_commit_failed"]
        }
    }

    static let localPlaylistRosterGeneration = "same-device-complete-v1"
    static let localPlaylistRosterMaximumBytes = 8 * 1024 * 1024
    static let localPlaylistRosterChunkBytes = 36 * 1024

    /// Persist an already device-verified playlist roster as the sole durable
    /// copy. The caller may assemble `data` through a temporary chunk upload,
    /// but this method never writes a second long-lived file.
    func saveLocalPlaylistRoster(_ data: Data) -> [String: Any] {
        guard let validated = Self.validateLocalPlaylistRoster(data) else {
            return ["error": "invalid_playlist_roster"]
        }
        return localQueue.sync {
            let ok = checkedRosterTransaction {
                run("""
                    INSERT INTO local_playlist_roster(
                      singleton,schema_version,generation,payload,checksum,
                      playlist_count,item_count,saved_at
                    ) VALUES (1,?,?,?,?,?,?,?)
                    ON CONFLICT(singleton) DO UPDATE SET
                      schema_version=excluded.schema_version,
                      generation=excluded.generation,payload=excluded.payload,
                      checksum=excluded.checksum,
                      playlist_count=excluded.playlist_count,
                      item_count=excluded.item_count,saved_at=excluded.saved_at
                """, [
                    validated.schemaVersion, validated.generation,
                    validated.payload, validated.checksum,
                    validated.playlistCount, validated.itemCount,
                    validated.savedAt,
                ])
            }
            return ok ? [
                "ok": true, "bytes": data.count,
                "checksum": validated.checksum,
                "generation": validated.generation,
                "playlistCount": validated.playlistCount,
                "itemCount": validated.itemCount,
                "savedAt": validated.savedAt,
            ] : ["error": "playlist_roster_write_failed"]
        }
    }

    /// Native playback consumes the same verified device roster without a
    /// bridge/base64 round trip. Read only; never claims it is a fresh Music scan.
    func storedPlaylistRosterData() -> Data? {
        localQueue.sync {
            guard let row = localPlaylistRosterRow(includePayload: true),
                  row.generation == Self.localPlaylistRosterGeneration,
                  let payload = row.payload else { return nil }
            return payload.data(using: .utf8)
        }
    }

    /// Metadata-only probe for startup diagnostics. Large payloads are always
    /// read with `localPlaylistRosterChunk`, never encoded in one bridge call.
    func localPlaylistRosterMetadata() -> [String: Any] {
        localQueue.sync {
            guard let row = localPlaylistRosterRow(includePayload: false) else {
                return ["found": false]
            }
            return [
                "found": true, "version": row.schemaVersion,
                "generation": row.generation, "checksum": row.checksum,
                "playlistCount": row.playlistCount,
                "itemCount": row.itemCount, "savedAt": row.savedAt,
                "totalBytes": row.totalBytes,
            ]
        }
    }

    /// Base64 is used only for a bounded bridge response. Offset and length are
    /// byte-based, so multibyte JSON is reconstructed exactly by the client.
    func localPlaylistRosterChunk(offset: Int, maximumBytes: Int = CloudPlayStore.localPlaylistRosterChunkBytes) -> [String: Any] {
        localQueue.sync {
            guard offset >= 0, maximumBytes > 0,
                  maximumBytes <= Self.localPlaylistRosterChunkBytes else {
                return ["error": "invalid_playlist_roster_offset"]
            }
            guard let row = localPlaylistRosterRow(includePayload: true),
                  let payload = row.payload?.data(using: .utf8) else {
                return ["found": false]
            }
            guard offset <= payload.count else {
                return ["error": "playlist_roster_offset_beyond_end"]
            }
            let end = min(payload.count, offset + maximumBytes)
            let chunk = payload.subdata(in: offset..<end)
            return [
                "found": true, "offset": offset, "totalBytes": payload.count,
                "nextOffset": end, "done": end == payload.count,
                "dataBase64": chunk.base64EncodedString(),
                "checksum": row.checksum, "generation": row.generation,
                "playlistCount": row.playlistCount,
                "itemCount": row.itemCount, "savedAt": row.savedAt,
            ]
        }
    }

    func applyLocalDelta(_ payload: [String: Any]) -> [String: Any] {
        localQueue.sync {
            guard let schemaVersion = (payload["schemaVersion"] as? NSNumber)?.intValue,
                  schemaVersion == 1 || schemaVersion == 2,
                  let after = (payload["after"] as? NSNumber)?.intValue,
                  let next = (payload["next"] as? NSNumber)?.intValue,
                  let changes = payload["changes"] as? [[String: Any]] else {
                return ["error": "invalid_delta"]
            }
            var lastSequence = after
            for change in changes {
                guard let sequence = (change["seq"] as? NSNumber)?.intValue,
                      sequence > lastSequence, sequence <= next else {
                    return ["error": "invalid_delta_sequence"]
                }
                lastSequence = sequence
            }
            guard !changes.isEmpty, next > after, lastSequence == next else {
                return ["error": "invalid_delta_sequence"]
            }
            let currentCursor = scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'")
            // A bridge timeout can hide a successful commit. Retrying that
            // exact or older batch must be a no-op, never a cursor rollback.
            if currentCursor >= next {
                return ["ok": true, "alreadyApplied": true, "applied": 0, "cursor": currentCursor]
            }
            guard currentCursor == after else {
                return ["error": "cursor_mismatch", "currentCursor": currentCursor]
            }
            var applied = 0
            var tracksChanged = false
            let entities = mirrorEntities(schemaVersion: schemaVersion)
            let ok = transaction {
                for change in changes {
                    guard let entity = change["entity"] as? String,
                          entities.contains(entity),
                          let operation = change["operation"] as? String else { return false }
                    if operation == "upsert", let row = change["row"] as? [String: Any] {
                        guard applyMirrorRow(entity: entity, row: row) else { return false }
                    } else if operation == "delete", let key = change["key"] as? String {
                        guard deleteMirrorRow(entity: entity, key: key) else { return false }
                    } else { return false }
                    tracksChanged = tracksChanged || entity == "tracks"
                    applied += 1
                }
                return reapplyPendingBonusSettingsOnQueue(mirrorCursor: next)
                    && reapplyPendingPlaylistPreferencesOnQueue(mirrorCursor: next)
                    && setLocalSyncState("cursor", String(next))
                    && setLocalSyncState("schema_version", String(schemaVersion))
                    && (!tracksChanged || setLocalSyncState("tracks_cursor", String(next)))
                    && setLocalSyncState("last_delta_at", ISO8601DateFormatter().string(from: Date()))
            }
            return ok ? ["ok": true, "applied": applied, "cursor": next] : ["error": "delta_commit_failed"]
        }
    }

    func localRecent(limit: Int) -> [[String: Any]] {
        localQueue.sync {
            guard let sqlite else { return [] }
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            guard sqlite3_prepare_v2(sqlite, """
                SELECT p.play_id,p.server_id,p.track_id,p.title,p.artist,p.album,p.completed_at,p.duration,
                       p.reconciliation_status,
                       GROUP_CONCAT(DISTINCT o.source) sources,
                       MAX(CASE WHEN o.source='native' THEN o.device END) device
                FROM plays p LEFT JOIN play_observations o ON o.play_id=p.play_id AND o.deleted_at IS NULL
                WHERE p.deleted_at IS NULL
                GROUP BY p.play_id ORDER BY p.completed_at DESC LIMIT ?
            """, -1, &statement, nil) == SQLITE_OK else { return [] }
            sqlite3_bind_int(statement, 1, Int32(max(1, min(500, limit))))
            var rows: [[String: Any]] = []
            while sqlite3_step(statement) == SQLITE_ROW {
                rows.append([
                    "playId": text(statement, 0) ?? "", "serverId": (integer(statement, 1) as Any?) ?? NSNull(),
                    "trackId": (text(statement, 2) as Any?) ?? NSNull(),
                    "title": text(statement, 3) ?? "", "artist": text(statement, 4) ?? "",
                    "album": (text(statement, 5) as Any?) ?? NSNull(), "completedAt": integer(statement, 6) ?? 0,
                    "duration": integer(statement, 7) ?? 0,
                    "reconciliationStatus": text(statement, 8) ?? "pending",
                    "sources": (text(statement, 9) ?? "").split(separator: ",").map(String.init),
                    "device": (text(statement, 10) as Any?) ?? NSNull(),
                ])
            }
            return rows
        }
    }

    /// Server-compatible rows for the UI read path. The durable local store
    /// keeps one canonical play plus one or more source observations; this
    /// query projects those rows into the same envelope as `/recent` and
    /// `/plays/reconciliation` so navigation never has to wait for HTTP.
    func localRecentAPI(limit: Int, pendingOnly: Bool = false) -> [String: Any] {
        localQueue.sync {
            guard let sqlite else { return ["ready": false, "rows": [], "syncCursor": 0] }
            let hasCutoff = scalar("SELECT COUNT(*) FROM settings WHERE key='local_play_reconciliation_started_at'") > 0
            if pendingOnly && !hasCutoff { return ["ready": false, "rows": [], "syncCursor": scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'")] }
            let cutoff = pendingOnly ? scalar("SELECT CAST(value AS INTEGER) FROM settings WHERE key='local_play_reconciliation_started_at'") : 0
            let boundedLimit = max(1, min(500, limit))
            // Pre-filter candidate plays before the O(N^2) dedup self-joins:
            // - pendingOnly: only rows >= cutoff can be returned, and dedup windows are <= 180s (use 600s safety margin).
            // - normal recent: only top `boundedLimit` rows are needed; 3x + 120 rows gives ample dedup margin past the boundary.
            let candidateFilter = pendingOnly
                ? "WHERE p.deleted_at IS NULL AND COALESCE(p.played_at,p.completed_at) >= ?"
                : "WHERE p.deleted_at IS NULL ORDER BY COALESCE(p.played_at,p.completed_at) DESC, p.play_id DESC LIMIT ?"
            let candidateParam = pendingOnly ? max(0, cutoff - 600) : max(boundedLimit * 3 + 120, 240)
            let pendingClause = pendingOnly ? """
                WHERE reconciliation_status IN ('N','L')
                  AND played_at >= ?
            """ : ""
            let limitClause = pendingOnly && limit <= 0 ? "" : "LIMIT ?"
            let sql = """
                WITH candidate_plays AS (
                  SELECT p.play_id,p.server_id,p.track_id,p.title,p.artist,p.album,p.play_date,
                         COALESCE(p.played_at,p.completed_at) played_at,p.completed_at
                  FROM plays p
                  \(candidateFilter)
                ), observed AS MATERIALIZED (
                  SELECT p.play_id,p.server_id,p.track_id,p.title,p.artist,p.album,p.play_date,
                         p.played_at,p.completed_at,
                         MAX(CASE WHEN o.source='native' AND o.deleted_at IS NULL THEN 1 ELSE 0 END) has_native,
                         MAX(CASE WHEN o.source='lastfm' AND o.deleted_at IS NULL THEN 1 ELSE 0 END) has_lastfm,
                         MAX(CASE WHEN o.deleted_at IS NULL THEN json_extract(o.raw_json,'$.apple_music_event_id') END) apple_music_event_id,
                         MAX(CASE WHEN o.deleted_at IS NULL THEN o.source END) any_source,
                         MAX(CASE WHEN o.source='native' AND o.deleted_at IS NULL THEN o.source_event_id END) native_event_id,
                         MAX(CASE WHEN o.source='native' AND o.deleted_at IS NULL THEN o.device END) native_device,
                         MAX(CASE WHEN o.deleted_at IS NULL AND json_extract(o.raw_json,'$.reconciliation_reviewed_at') IS NOT NULL THEN 1 ELSE 0 END) reviewed
                  FROM candidate_plays p LEFT JOIN play_observations o ON o.play_id=p.play_id
                  GROUP BY p.play_id
                ), merged AS (
                  SELECT o.*,
                    CASE WHEN apple_music_event_id IS NOT NULL THEN 'M'
                         WHEN has_native=1 AND has_lastfm=1 THEN 'M'
                         WHEN reviewed=1 THEN 'O'
                         WHEN has_lastfm=1 AND has_native=0 THEN 'L'
                         ELSE 'N' END reconciliation_status
                  FROM observed o
                  WHERE NOT (has_lastfm=1 AND has_native=0 AND EXISTS (
                    SELECT 1 FROM observed n WHERE n.has_native=1
                      AND lower(trim(n.artist))=lower(trim(o.artist))
                      AND lower(trim(n.title))=lower(trim(o.title))
                      AND ABS(n.played_at-o.played_at)<=180
                  ))
                  AND NOT (o.has_native=1 AND o.native_event_id LIKE 'native-library:%' AND EXISTS (
                    SELECT 1 FROM observed k
                    WHERE k.has_native=1 AND k.native_event_id LIKE 'native-library:%'
                      AND k.native_device IS NOT NULL AND o.native_device IS NOT NULL
                      AND k.native_device<>o.native_device
                      AND ABS(CAST(substr(k.native_event_id,-13) AS INTEGER)-CAST(substr(o.native_event_id,-13) AS INTEGER))<=2000
                      AND ((o.track_id IS NOT NULL AND o.track_id=k.track_id) OR
                           (o.track_id IS NULL AND k.track_id IS NULL
                            AND lower(trim(o.artist))=lower(trim(k.artist))
                            AND lower(trim(o.title))=lower(trim(k.title))
                            AND lower(trim(COALESCE(o.album,'')))=lower(trim(COALESCE(k.album,'')))))
                      AND (k.has_lastfm>o.has_lastfm OR (k.has_lastfm=o.has_lastfm AND k.play_id<o.play_id))
                  ))
                )
                SELECT p.server_id,
                       CASE WHEN p.has_native=1 THEN 'native' WHEN p.has_lastfm=1 THEN 'lastfm' ELSE p.any_source END source,
                       p.played_at,p.play_date,
                       CAST(strftime('%H',datetime(p.played_at,'unixepoch','+7 hours')) AS INTEGER) hour,
                       CAST(strftime('%M',datetime(p.played_at,'unixepoch','+7 hours')) AS INTEGER) minute,
                       p.title,p.artist,p.album,p.track_id,p.native_event_id,p.completed_at,p.native_device,
                       p.reconciliation_status,
                       CASE WHEN p.reviewed=1 THEN 'reviewed' END reconciliation_reviewed_at,
                       t.title track_title,COALESCE(t.album_artist,t.artist) track_artist,p.play_id,p.apple_music_event_id
                FROM merged p LEFT JOIN tracks t ON t.id=p.track_id
                \(pendingClause)
                ORDER BY p.played_at DESC,p.play_id DESC \(limitClause)
            """
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            guard sqlite3_prepare_v2(sqlite, sql, -1, &statement, nil) == SQLITE_OK else {
                return ["ready": false, "rows": [], "syncCursor": scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'")]
            }
            var bindIndex: Int32 = 1
            sqlite3_bind_int64(statement, bindIndex, Int64(candidateParam)); bindIndex += 1
            if pendingOnly {
                sqlite3_bind_int64(statement, bindIndex, Int64(cutoff)); bindIndex += 1
            }
            if !limitClause.isEmpty { sqlite3_bind_int(statement, bindIndex, Int32(boundedLimit)) }
            var rows: [[String: Any]] = []
            while sqlite3_step(statement) == SQLITE_ROW {
                rows.append([
                    "id": (integer(statement, 0) as Any?) ?? (text(statement, 17) ?? ""),
                    "source": text(statement, 1) ?? "native",
                    "played_at": integer(statement, 2) ?? 0,
                    "play_date": text(statement, 3) ?? "",
                    "hour": integer(statement, 4) ?? 0,
                    "minute": integer(statement, 5) ?? 0,
                    "title": text(statement, 6) ?? "",
                    "artist": text(statement, 7) ?? "",
                    "album": (text(statement, 8) as Any?) ?? NSNull(),
                    "track_id": (text(statement, 9) as Any?) ?? NSNull(),
                    "native_event_id": (text(statement, 10) as Any?) ?? NSNull(),
                    "completed_at": (integer(statement, 11) as Any?) ?? NSNull(),
                    "native_device": (text(statement, 12) as Any?) ?? NSNull(),
                    "reconciliation_status": text(statement, 13) ?? "N",
                    "reconciliation_reviewed_at": (text(statement, 14) as Any?) ?? NSNull(),
                    "track_title": (text(statement, 15) as Any?) ?? NSNull(),
                    "track_artist": (text(statement, 16) as Any?) ?? NSNull(),
                    "apple_music_event_id": (text(statement, 18) as Any?) ?? NSNull(),
                ])
            }
            return ["ready": true, "rows": rows, "syncCursor": scalar("SELECT CAST(value AS INTEGER) FROM local_sync_state WHERE key='cursor'")]
        }
    }

    func localNotifications(limit: Int, before: String?) -> [String: Any] {
        localQueue.sync {
            guard let sqlite else { return ["ready": false, "rows": []] }
            let boundedLimit = max(1, min(100, limit))
            let parts = before?.split(separator: "\u{1f}", maxSplits: 1).map(String.init) ?? []
            let paged = parts.count == 2
            let sql = """
                SELECT id,type,entity_kind,entity_id,title,body,priority,route,payload,event_at,created_at,read_at
                FROM notification_events
                \(paged ? "WHERE created_at<? OR (created_at=? AND id<?)" : "")
                ORDER BY created_at DESC,id DESC LIMIT ?
            """
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            guard sqlite3_prepare_v2(sqlite, sql, -1, &statement, nil) == SQLITE_OK else {
                return ["ready": false, "rows": []]
            }
            if paged {
                bindAny(parts[0], at: 1, to: statement)
                bindAny(parts[0], at: 2, to: statement)
                bindAny(parts[1], at: 3, to: statement)
                sqlite3_bind_int(statement, 4, Int32(boundedLimit))
            } else {
                sqlite3_bind_int(statement, 1, Int32(boundedLimit))
            }
            var rows: [[String: Any]] = []
            while sqlite3_step(statement) == SQLITE_ROW {
                let payload: Any
                if let raw = text(statement, 8), let data = raw.data(using: .utf8),
                   let decoded = try? JSONSerialization.jsonObject(with: data) {
                    payload = decoded
                } else { payload = [String: Any]() }
                rows.append([
                    "id": text(statement, 0) ?? "", "type": text(statement, 1) ?? "",
                    "entity_kind": (text(statement, 2) as Any?) ?? NSNull(),
                    "entity_id": (text(statement, 3) as Any?) ?? NSNull(),
                    "title": text(statement, 4) ?? "", "body": text(statement, 5) ?? "",
                    "priority": text(statement, 6) ?? "normal",
                    "route": (text(statement, 7) as Any?) ?? NSNull(), "payload": payload,
                    "event_at": text(statement, 9) ?? "", "created_at": text(statement, 10) ?? "",
                    "read_at": (text(statement, 11) as Any?) ?? NSNull(),
                ])
            }
            let defaults: [String: Bool] = [
                "songRanks": true, "starUp": true, "artistRanks": true, "artistRhythm": true,
                "forgottenArtists": true, "releases": true, "dailyDigest": true,
            ]
            var settings = defaults
            if let raw = string("SELECT value FROM settings WHERE key='notification_settings'", []),
               let data = raw.data(using: .utf8),
               let saved = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                for key in defaults.keys where saved[key] is Bool { settings[key] = saved[key] as? Bool }
            }
            let last = rows.last
            let next: Any = rows.count == boundedLimit && last != nil
                ? "\(last?["created_at"] as? String ?? "")\u{1f}\(last?["id"] as? String ?? "")"
                : NSNull()
            return [
                "ready": true, "rows": rows,
                "unread": scalar("SELECT COUNT(*) FROM notification_events WHERE read_at IS NULL"),
                "next": next, "settings": settings,
            ]
        }
    }

    func localSummary(asOf: String, lastfmFrom: String) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil else { return [:] }
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(secondsFromGMT: 0)!
            let formatter = DateFormatter()
            formatter.calendar = calendar
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone(secondsFromGMT: 0)
            formatter.dateFormat = "yyyy-MM-dd"
            guard let date = formatter.date(from: asOf) else { return [:] }
            func day(_ value: Date) -> String { formatter.string(from: value) }
            func adding(_ days: Int, to value: Date) -> Date { calendar.date(byAdding: .day, value: days, to: value)! }
            let weekday = (calendar.component(.weekday, from: date) + 5) % 7
            let mondayDate = adding(-weekday, to: date)
            let monthStartDate = calendar.date(from: calendar.dateComponents([.year, .month], from: date))!
            let previousMonthStart = calendar.date(byAdding: .month, value: -1, to: monthStartDate)!
            let previousMonthEnd = adding(-1, to: monthStartDate)
            let monthOffset = calendar.component(.day, from: date) - 1
            let proposedMonthProgress = adding(monthOffset, to: previousMonthStart)
            let previousMonthProgress = min(proposedMonthProgress, previousMonthEnd)
            let year = calendar.component(.year, from: date)

            var total = queryRows("""
                WITH dated AS (SELECT id FROM tracks WHERE date_added IS NOT NULL AND date_added<=? || 'T23:59'),
                first_artist AS (SELECT MIN(id) id FROM tracks WHERE artist_id IS NOT NULL GROUP BY artist_id),
                first_album AS (SELECT MIN(id) id,COUNT(*) items FROM tracks WHERE album_id IS NOT NULL GROUP BY album_id),
                first_genre AS (SELECT MIN(id) id FROM tracks WHERE genre_id IS NOT NULL GROUP BY genre_id)
                SELECT (SELECT SUM(plays_to_12_2024) FROM tracks)
                    +(SELECT COUNT(*) FROM plays p WHERE p.deleted_at IS NULL AND p.track_id IS NOT NULL AND p.play_date>=? AND p.play_date<=? AND (\(sleepCreditSQL("p")))>=1000) plays,
                  (SELECT COUNT(*) FROM dated) songs,
                  (SELECT COUNT(*) FROM first_artist JOIN dated USING(id)) artists,
                  (SELECT COUNT(*) FROM first_album JOIN dated USING(id) WHERE items>=5) albums,
                  (SELECT COUNT(*) FROM first_genre JOIN dated USING(id)) genres
            """, [asOf, lastfmFrom, asOf]).first ?? [:]
            let totalContribution = localBonusMetrics(from: lastfmFrom, to: asOf).tracks.values.reduce(into: LocalBonusMetric()) {
                $0.auditMilli += $1.auditMilli; $0.auditDurationMs += $1.auditDurationMs
                $0.enabledMilli += $1.enabledMilli; $0.enabledDurationMs += $1.enabledDurationMs
            }
            let totalRawPlays = (total["plays"] as? NSNumber)?.doubleValue ?? 0
            total["rawPlays"] = totalRawPlays
            total["bonusPlays"] = Double(totalContribution.auditMilli) / 1000.0
            total["effectivePlays"] = totalRawPlays + Double(totalContribution.enabledMilli) / 1000.0
            total["bonusDurationMs"] = totalContribution.auditDurationMs

            func period(_ from: String, _ to: String, _ previousFrom: String, _ previousTo: String, _ progressPreviousTo: String) -> [String: Any] {
                let row = queryRows("""
                    SELECT COUNT(*) plays,COUNT(DISTINCT p.track_id) tracks,
                      COUNT(DISTINCT COALESCE(t.album_artist,t.artist)) artists,
                      COALESCE(SUM(COALESCE(t.duration_s,0)),0) listeningSeconds,
                      (SELECT COUNT(*) FROM plays p2 WHERE p2.deleted_at IS NULL AND p2.track_id IS NOT NULL AND p2.play_date BETWEEN ? AND ? AND (\(sleepCreditSQL("p2")))>=1000) previousPlays,
                      (SELECT COUNT(*) FROM plays p3 WHERE p3.deleted_at IS NULL AND p3.track_id IS NOT NULL AND p3.play_date BETWEEN ? AND ? AND (\(sleepCreditSQL("p3")))>=1000) progressPreviousPlays,
                      (SELECT COALESCE(SUM(COALESCE(t2.duration_s,0)),0) FROM plays p2 JOIN tracks t2 ON t2.id=p2.track_id WHERE p2.deleted_at IS NULL AND p2.play_date BETWEEN ? AND ? AND (\(sleepCreditSQL("p2")))>=1000) previousListeningSeconds,
                      (SELECT COALESCE(SUM(COALESCE(t2.duration_s,0)),0) FROM plays p2 JOIN tracks t2 ON t2.id=p2.track_id WHERE p2.deleted_at IS NULL AND p2.play_date BETWEEN ? AND ? AND (\(sleepCreditSQL("p2")))>=1000) progressPreviousListeningSeconds
                    FROM plays p JOIN tracks t ON t.id=p.track_id
                    WHERE p.deleted_at IS NULL AND p.play_date BETWEEN ? AND ? AND (\(sleepCreditSQL("p")))>=1000
                """, [previousFrom, previousTo, previousFrom, progressPreviousTo, previousFrom, previousTo,
                       previousFrom, progressPreviousTo, from, to]).first ?? [:]
                let plays = (((row["plays"] as? NSNumber)?.doubleValue ?? 0) * 1000.0).rounded() / 1000.0
                let listeningSeconds = (row["listeningSeconds"] as? NSNumber)?.doubleValue ?? 0
                let rawListeningMs = Int((listeningSeconds * 1000.0).rounded())
                let contribution = localBonusMetrics(from: from, to: to).tracks.values.reduce(into: LocalBonusMetric()) {
                    $0.auditMilli += $1.auditMilli; $0.auditDurationMs += $1.auditDurationMs
                    $0.enabledMilli += $1.enabledMilli; $0.enabledDurationMs += $1.enabledDurationMs
                }
                let previous = (((row["previousPlays"] as? NSNumber)?.doubleValue ?? 0) * 1000.0).rounded() / 1000.0
                let progressPrevious = (((row["progressPreviousPlays"] as? NSNumber)?.doubleValue ?? 0) * 1000.0).rounded() / 1000.0
                func change(_ denominator: Double) -> Any {
                    denominator == 0 ? NSNull() : (((plays / denominator - 1) * 10_000.0).rounded() / 100.0)
                }
                return [
                    "from": from, "to": to, "plays": plays,
                    "rawPlays": plays, "bonusPlays": Double(contribution.auditMilli) / 1000.0,
                    "effectivePlays": plays + Double(contribution.enabledMilli) / 1000.0,
                    "rawDurationMs": rawListeningMs, "bonusDurationMs": contribution.auditDurationMs,
                    "effectiveDurationMs": rawListeningMs + contribution.enabledDurationMs,
                    "tracks": (row["tracks"] as? NSNumber)?.intValue ?? 0,
                    "artists": (row["artists"] as? NSNumber)?.intValue ?? 0,
                    "listeningSeconds": Int(listeningSeconds.rounded()),
                    "previousPlays": previous, "change": change(previous),
                    "progressPreviousPlays": progressPrevious,
                    "previousListeningSeconds": Int(((row["previousListeningSeconds"] as? NSNumber)?.doubleValue ?? 0).rounded()),
                    "progressPreviousListeningSeconds": Int(((row["progressPreviousListeningSeconds"] as? NSNumber)?.doubleValue ?? 0).rounded()),
                    "progressChange": change(progressPrevious),
                ]
            }
            let monday = day(mondayDate)
            let week = period(monday, asOf, day(adding(-7, to: mondayDate)), day(adding(-1, to: mondayDate)), day(adding(-7, to: date)))
            let month = period(day(monthStartDate), asOf, day(previousMonthStart), day(previousMonthEnd), day(previousMonthProgress))
            let yearStats = period("\(year)-01-01", asOf, "\(year - 1)-01-01", "\(year - 1)-12-31", "\(year - 1)-12-31")
            let peak = queryRows("""
                WITH per_day AS (
                  SELECT p.play_date,COUNT(*) n,COALESCE(SUM(COALESCE(t.duration_s,0)),0) listening_seconds
                  FROM plays p JOIN tracks t ON t.id=p.track_id
                  WHERE p.deleted_at IS NULL AND p.track_id IS NOT NULL AND p.play_date<? AND (\(sleepCreditSQL("p")))>=1000 GROUP BY p.play_date
                ), weekly AS (
                  SELECT date(play_date,'-'||((CAST(strftime('%w',play_date) AS INTEGER)+6)%7)||' days') period,
                    SUM(n) plays,SUM(listening_seconds) listening_seconds FROM per_day
                  WHERE play_date<? AND ((CAST(strftime('%w',play_date) AS INTEGER)+6)%7)<=? GROUP BY period
                ), monthly AS (
                  SELECT substr(play_date,1,7) period,SUM(n) plays,SUM(listening_seconds) listening_seconds FROM per_day
                  WHERE play_date<? AND CAST(substr(play_date,9,2) AS INTEGER)<=? GROUP BY period
                ) SELECT (SELECT MAX(plays) FROM weekly) weekPlays,(SELECT MAX(plays) FROM monthly) monthPlays,
                  (SELECT MAX(listening_seconds) FROM weekly) weekSeconds,(SELECT MAX(listening_seconds) FROM monthly) monthSeconds
            """, [asOf, monday, weekday, day(monthStartDate), calendar.component(.day, from: date)]).first ?? [:]
            var weekOut = week
            weekOut["peakProgressPlays"] = (((peak["weekPlays"] as? NSNumber)?.doubleValue ?? 0) * 1000.0).rounded() / 1000.0
            weekOut["peakProgressListeningSeconds"] = Int(((peak["weekSeconds"] as? NSNumber)?.doubleValue ?? 0).rounded())
            var monthOut = month
            monthOut["peakProgressPlays"] = (((peak["monthPlays"] as? NSNumber)?.doubleValue ?? 0) * 1000.0).rounded() / 1000.0
            monthOut["peakProgressListeningSeconds"] = Int(((peak["monthSeconds"] as? NSNumber)?.doubleValue ?? 0).rounded())
            return ["asOf": asOf, "week": weekOut, "month": monthOut, "year": yearStats, "total": total]
        }
    }

    func localDaily(asOf: String) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil else { return [:] }
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(secondsFromGMT: 0)!
            let formatter = DateFormatter()
            formatter.calendar = calendar; formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone(secondsFromGMT: 0); formatter.dateFormat = "yyyy-MM-dd"
            guard let date = formatter.date(from: asOf) else { return [:] }
            func day(_ offset: Int, from value: Date) -> String {
                formatter.string(from: calendar.date(byAdding: .day, value: offset, to: value)!)
            }
            let weekday = (calendar.component(.weekday, from: date) + 5) % 7
            let mondayDate = calendar.date(byAdding: .day, value: -weekday, to: date)!
            let monday = day(0, from: mondayDate), sunday = day(6, from: mondayDate)
            let lastMonday = day(-7, from: mondayDate), lastSunday = day(-1, from: mondayDate)
            let raw = queryRows("""
                WITH per_day AS (
                  SELECT p.play_date,CAST(strftime('%w',p.play_date) AS INTEGER) wd,COUNT(*) n,
                    COALESCE(SUM(COALESCE(t.duration_s,0)),0) listening_seconds
                  FROM plays p JOIN tracks t ON t.id=p.track_id
                  WHERE p.deleted_at IS NULL AND p.track_id IS NOT NULL AND p.play_date>='2024-06-01' AND (\(sleepCreditSQL("p")))>=1000 GROUP BY p.play_date
                ) SELECT wd,MAX(n) record,
                  SUM(CASE WHEN play_date<? AND n>=3 THEN n ELSE 0 END) historical_plays,
                  SUM(CASE WHEN play_date<? AND n>=3 THEN 1 ELSE 0 END) historical_days,
                  SUM(CASE WHEN play_date<? AND n>=3 THEN listening_seconds ELSE 0 END) historical_listening_seconds,
                  SUM(CASE WHEN play_date BETWEEN ? AND ? THEN n ELSE 0 END) plays,
                  SUM(CASE WHEN play_date BETWEEN ? AND ? THEN listening_seconds ELSE 0 END) listening_seconds,
                  SUM(CASE WHEN play_date BETWEEN ? AND ? THEN n ELSE 0 END) last_week
                FROM per_day WHERE play_date<=? GROUP BY wd
            """, [monday, monday, monday, monday, sunday, monday, sunday, lastMonday, lastSunday, asOf])
            let byWeekday = Dictionary(uniqueKeysWithValues: raw.compactMap { row -> (Int,[String:Any])? in
                guard let wd = (row["wd"] as? NSNumber)?.intValue else { return nil }; return (wd,row)
            })
            let bonusByDay = Dictionary(uniqueKeysWithValues: queryRows("""
                SELECT b.award_local_date day,
                  COALESCE(SUM(b.bonus_milli_plays),0) auditMilli,
                  COALESCE(SUM(b.bonus_duration_ms),0) auditDuration,
                  COALESCE(SUM(CASE WHEN s.enabled=1 THEN b.bonus_milli_plays ELSE 0 END),0) enabledMilli,
                  COALESCE(SUM(CASE WHEN s.enabled=1 THEN b.bonus_duration_ms ELSE 0 END),0) enabledDuration
                FROM bonus_events b LEFT JOIN bonus_rule_settings s ON s.rule_type=b.rule_type
                WHERE b.revoked_at IS NULL AND b.award_local_date BETWEEN ? AND ? GROUP BY 1
            """, [monday,sunday]).compactMap { row -> (String,[String:Any])? in
                guard let value = row["day"] as? String else { return nil }; return (value,row)
            })
            let days: [[String: Any]] = (0..<7).map { offset in
                let value = day(offset, from: mondayDate), row = byWeekday[(offset + 1) % 7] ?? [:]
                let historicalDays = (row["historical_days"] as? NSNumber)?.doubleValue ?? 0
                let future = value > asOf
                let rawPlays = future ? 0.0 : ((((row["plays"] as? NSNumber)?.doubleValue ?? 0) * 1000.0).rounded() / 1000.0)
                let rawDurationMs = future ? 0 : Int((((row["listening_seconds"] as? NSNumber)?.doubleValue ?? 0) * 1000.0).rounded())
                let bonus = bonusByDay[value] ?? [:]
                let auditMilli = (bonus["auditMilli"] as? NSNumber)?.intValue ?? 0
                let auditDuration = (bonus["auditDuration"] as? NSNumber)?.intValue ?? 0
                let enabledMilli = (bonus["enabledMilli"] as? NSNumber)?.intValue ?? 0
                let enabledDuration = (bonus["enabledDuration"] as? NSNumber)?.intValue ?? 0
                return [
                    "date": value, "future": future,
                    "plays": future ? NSNull() : rawPlays,
                    "rawPlays": future ? NSNull() : rawPlays,
                    "bonusPlays": future ? NSNull() : Double(auditMilli) / 1000.0,
                    "effectivePlays": future ? NSNull() : rawPlays + Double(enabledMilli) / 1000.0,
                    "rawDurationMs": future ? NSNull() : rawDurationMs,
                    "bonusDurationMs": future ? NSNull() : auditDuration,
                    "effectiveDurationMs": future ? NSNull() : rawDurationMs + enabledDuration,
                    "lastWeek": ((((row["last_week"] as? NSNumber)?.doubleValue ?? 0) * 1000.0).rounded() / 1000.0),
                    "record": ((((row["record"] as? NSNumber)?.doubleValue ?? 0) * 1000.0).rounded() / 1000.0),
                    "average": historicalDays > 0 ? ((row["historical_plays"] as? NSNumber)?.doubleValue ?? 0) / historicalDays : 0,
                    "averageListeningSeconds": historicalDays > 0 ? ((row["historical_listening_seconds"] as? NSNumber)?.doubleValue ?? 0) / historicalDays : 0,
                ]
            }
            let hours = queryRows("""
                SELECT CAST(strftime('%H',COALESCE(p.completed_at,p.played_at),'unixepoch','+7 hours') AS INTEGER) k,COUNT(*) plays
                FROM plays p WHERE p.deleted_at IS NULL AND p.track_id IS NOT NULL AND p.play_date=?
                  AND COALESCE(p.completed_at,p.played_at) IS NOT NULL AND (\(sleepCreditSQL("p")))>=1000 GROUP BY 1 ORDER BY 1
            """, [asOf])
            return ["asOf": asOf, "days": days, "byHour": hours]
        }
    }

    func localOverview(scope: String, asOf: String, lastfmFrom: String, limit: Int) -> [String: Any] {
        let boundedLimit = max(1, min(5_000, limit))
        // The All time song rows use the same level formula as the dedicated
        // chart. Resolve them outside the SQLite queue because localAllTime
        // owns its own synchronized read.
        let rankedSongs: [[String: Any]] = (scope == "all" || scope == "ft0424")
            ? localAllTime(
                asOf: asOf,
                lastfmFrom: lastfmFrom,
                mode: scope == "all" ? "at" : "ft0424",
                limit: boundedLimit
            )
            : []
        return localQueue.sync {
            guard sqlite != nil else { return [:] }
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(secondsFromGMT: 0)!
            let formatter = DateFormatter()
            formatter.calendar = calendar
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone(secondsFromGMT: 0)
            formatter.dateFormat = "yyyy-MM-dd"
            guard let date = formatter.date(from: asOf) else { return [:] }
            func day(_ value: Date) -> String { formatter.string(from: value) }
            func adding(_ days: Int, to value: Date) -> Date {
                calendar.date(byAdding: .day, value: days, to: value)!
            }
            let range: (from: String, to: String)
            if scope == "15d" {
                range = (day(adding(-14, to: date)), asOf)
            } else if scope == "1m" {
                range = (day(adding(-29, to: date)), asOf)
            } else if scope == "week" {
                let offset = (calendar.component(.weekday, from: date) + 5) % 7
                range = (day(adding(-offset, to: date)), asOf)
            } else if scope.range(of: #"^\d{4}-\d{2}$"#, options: .regularExpression) != nil {
                let start = formatter.date(from: "\(scope)-01")!
                let next = calendar.date(byAdding: .month, value: 1, to: start)!
                range = ("\(scope)-01", day(adding(-1, to: next)))
            } else if scope.range(of: #"^\d{4}$"#, options: .regularExpression) != nil {
                range = ("\(scope)-01-01", "\(scope)-12-31")
            } else {
                range = ("0000-01-01", asOf)
            }
            let end = min(range.to, asOf)
            let all = scope == "all"
            let weighted = all
                ? """
                  SELECT t.id,t.plays_to_12_2024+COALESCE(c.n,0) pc FROM tracks t
                  LEFT JOIN (SELECT track_id,COUNT(*) n FROM plays
                    WHERE deleted_at IS NULL AND track_id IS NOT NULL
                      AND play_date>=?3 AND play_date<=?2 AND ?1 IS NOT NULL GROUP BY track_id) c ON c.track_id=t.id
                  """
                : """
                  SELECT track_id id,COUNT(*) pc FROM plays
                  WHERE deleted_at IS NULL AND track_id IS NOT NULL
                    AND play_date BETWEEN ?1 AND ?2 AND ?3 IS NOT NULL GROUP BY track_id
                  """
            let w = """
                WITH w AS (\(weighted)), x AS (
                  SELECT t.*,w.pc,COALESCE(t.duration_s,0)*w.pc/3600.0 hours
                  FROM w JOIN tracks t ON t.id=w.id WHERE w.pc>0)
            """
            let bindings: [Any?] = [range.from, end, lastfmFrom]
            func top(_ key: String, _ rowLimit: Int) -> [[String: Any]] {
                let expr = key == "genre"
                    ? "CASE WHEN lower(trim(genre))='folk metal' THEN 'VIKING / FOLK METAL' ELSE genre END"
                    : key
                return queryRows("""
                    \(w) SELECT \(expr) name,SUM(pc) plays,ROUND(SUM(hours),1) hours,COUNT(*) tracks,COUNT(DISTINCT COALESCE(album_artist,artist)) artists
                    FROM x WHERE \(key.contains("album_artist") ? artistRankEligibleSQL(key) : "1") AND \(key) IS NOT NULL AND \(key) NOT IN ('','0')
                    GROUP BY 1 ORDER BY SUM(hours) DESC,name LIMIT \(rowLimit)
                """, bindings)
            }
            var totals = queryRows("""
                \(w) SELECT SUM(pc) plays,COUNT(*) songs,ROUND(SUM(hours),1) hours,
                  COUNT(DISTINCT COALESCE(album_artist,artist)) artists,
                  COUNT(DISTINCT album_id) albums,
                  COUNT(DISTINCT CASE WHEN genre NOT IN ('','0') THEN genre END) genres FROM x
            """, bindings).first ?? [:]
            let seriesFrom = (all || scope == "ft0424") ? "0000-01-01" : range.from
            let totalBonus = localBonusMetrics(from: seriesFrom, to: end).tracks.values.reduce(into: LocalBonusMetric()) {
                $0.auditMilli += $1.auditMilli; $0.auditDurationMs += $1.auditDurationMs
                $0.enabledMilli += $1.enabledMilli; $0.enabledDurationMs += $1.enabledDurationMs
            }
            let sleepTotals = queryRows("""
                SELECT COUNT(*) plays,
                  COALESCE(SUM(COALESCE(t.duration_s,0))*1000,0) duration_ms
                FROM plays p JOIN tracks t ON t.id=p.track_id
                WHERE p.deleted_at IS NULL AND p.play_date>=? AND p.play_date<=? AND (\(sleepCreditSQL("p")))>=1000
            """, [all ? lastfmFrom : range.from, end]).first ?? [:]
            let baselineRow = all ? (queryRows("""
                SELECT COALESCE(SUM(plays_to_12_2024),0) plays,
                  COALESCE(SUM(COALESCE(duration_s,0)*plays_to_12_2024*1000),0) duration_ms
                FROM tracks
            """).first ?? [:]) : [:]
            let sleepAdjustedPlays = ((((baselineRow["plays"] as? NSNumber)?.doubleValue ?? 0) + ((sleepTotals["plays"] as? NSNumber)?.doubleValue ?? 0)) * 1000.0).rounded() / 1000.0
            let sleepAdjustedDurationMs = Int((((baselineRow["duration_ms"] as? NSNumber)?.doubleValue ?? 0) + ((sleepTotals["duration_ms"] as? NSNumber)?.doubleValue ?? 0)).rounded())
            let rawTotalPlays = (totals["plays"] as? NSNumber)?.doubleValue ?? 0
            let rawTotalDuration = Int((((totals["hours"] as? NSNumber)?.doubleValue ?? 0) * 3_600_000).rounded())
            totals["plays"] = sleepAdjustedPlays
            totals["rawPlays"] = sleepAdjustedPlays
            totals["hours"] = (Double(sleepAdjustedDurationMs) / 360_000.0).rounded() / 10.0
            totals["bonusPlays"] = Double(totalBonus.auditMilli) / 1000.0
            totals["effectivePlays"] = rawTotalPlays + Double(totalBonus.enabledMilli) / 1000.0
            totals["rawDurationMs"] = sleepAdjustedDurationMs
            totals["bonusDurationMs"] = totalBonus.auditDurationMs
            totals["effectiveDurationMs"] = rawTotalDuration + totalBonus.enabledDurationMs
            let rawMonths = queryRows("""
                SELECT substr(p.play_date,1,7) month,COUNT(*) plays,
                  ROUND(SUM(COALESCE(t.duration_s,0))/3600.0,1) hours
                FROM plays p JOIN tracks t ON t.id=p.track_id
                WHERE p.deleted_at IS NULL AND p.play_date BETWEEN ? AND ? AND (\(sleepCreditSQL("p")))>=1000 GROUP BY 1 ORDER BY 1
            """, [seriesFrom, end])
            let months: [[String: Any]] = rawMonths.map { row in
                guard let month = row["month"] as? String,
                      let start = formatter.date(from: month + "-01"),
                      let next = calendar.date(byAdding: .month, value: 1, to: start),
                      let monthEnd = calendar.date(byAdding: .day, value: -1, to: next) else { return row }
                return withGlobalEffectiveMetric(row, from: month + "-01", to: min(day(monthEnd), end))
            }
            let sparkMonths = months.compactMap { $0["month"] as? String }
            let artistsBase = rerankEffectiveGroups(withEffectiveMetrics(
                top("COALESCE(album_artist,artist)", 5_000),
                from: seriesFrom, to: end, grouping: .artist
            ), limit: boundedLimit)
            let songs: [[String: Any]]
            if all || scope == "ft0424" {
                songs = rankedSongs
            } else {
                songs = rerankEffectiveSongs(withEffectiveMetrics(queryRows("""
                    \(w) SELECT id track_id,title,COALESCE(album_artist,artist) artist,pc plays,
                      ROUND(hours,1) hours,COALESCE(rank_weight_override,rank_weight_custom,rank_weight,1) rank_weight
                    FROM x WHERE COALESCE(no_rating,0)=0
                    ORDER BY pc*COALESCE(rank_weight_override,rank_weight_custom,rank_weight,1) DESC,
                      duration_s DESC,id LIMIT 5000
                """, bindings), from: range.from, to: end, grouping: .track), limit: boundedLimit)
            }
            let albums = rerankEffectiveGroups(withEffectiveMetrics(queryRows("""
                \(w) SELECT album_id,MIN(album) name,MIN(COALESCE(album_artist,artist)) artist,
                  SUM(pc) plays,ROUND(SUM(hours),1) hours,COUNT(*) tracks
                FROM x WHERE album_id IS NOT NULL GROUP BY album_id
                ORDER BY SUM(hours) DESC LIMIT 5000
            """, bindings), from: seriesFrom, to: end, grouping: .album), limit: 10)
            let rawSparkRows = queryRows("""
                SELECT COALESCE(t.album_artist,t.artist) artist,substr(p.play_date,1,7) month,
                  COUNT(*) plays,ROUND(SUM(COALESCE(t.duration_s,0))/3600.0,2) hours
                FROM plays p JOIN tracks t ON t.id=p.track_id
                WHERE p.deleted_at IS NULL AND p.play_date BETWEEN ? AND ? GROUP BY 1,2
            """, [seriesFrom, end])
            var spark: [String: [String: Double]] = [:]
            let rankExclusions = artistRankExclusions()
            var monthArtists: [[String: Any]] = []
            for month in sparkMonths {
                guard let start = formatter.date(from: month + "-01"),
                      let next = calendar.date(byAdding: .month, value: 1, to: start),
                      let monthEnd = calendar.date(byAdding: .day, value: -1, to: next) else { continue }
                let decorated = rerankEffectiveGroups(withEffectiveMetrics(
                    rawSparkRows.filter { ($0["month"] as? String) == month && !rankExclusions.contains(($0["artist"] as? String ?? "").lowercased()) },
                    from: month + "-01", to: min(day(monthEnd), end), grouping: .artist
                ), limit: 10_000)
                monthArtists.append(contentsOf: decorated.prefix(10))
                for metric in decorated {
                    guard let artist = metric["artist"] as? String else { continue }
                    spark[artist, default: [:]][month] =
                        Double((metric["effectiveDurationMs"] as? NSNumber)?.int64Value ?? 0) / 3_600_000.0
                }
            }
            let artists: [[String: Any]] = artistsBase.map { source in
                var row = source
                let artist = source["name"] as? String ?? ""
                row["spark"] = sparkMonths.map { spark[artist]?[$0] ?? 0 }
                return row
            }
            var result: [String: Any] = [
                "scope": scope,
                "from": (all || scope == "ft0424") ? NSNull() : range.from,
                "to": end,
                "totals": totals,
                "months": months,
                "artists": artists,
                "sparkMonths": sparkMonths,
                "monthArtists": monthArtists,
                "songs": songs,
                "genres": top("genre", 50),
                "albums": albums,
            ]
            if all {
                result["beforeTracking"] = queryRows("""
                    SELECT SUM(t.plays_to_12_2024)-(
                        SELECT COUNT(*) FROM plays WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date<?) plays,
                      ROUND((SUM(COALESCE(t.duration_s,0)*t.plays_to_12_2024)-(
                        SELECT COALESCE(SUM(COALESCE(t2.duration_s,0)),0)
                        FROM plays p2 JOIN tracks t2 ON t2.id=p2.track_id
                        WHERE p2.deleted_at IS NULL AND p2.play_date<?))/3600.0,1) hours
                    FROM tracks t
                """, [lastfmFrom, lastfmFrom]).first ?? [:]
            }
            if scope == "week" || scope.range(of: #"^\d{4}-\d{2}$"#, options: .regularExpression) != nil {
                func grouped(_ expression: String) -> [[String: Any]] {
                    queryRows("""
                        SELECT \(expression) k,COUNT(*) plays FROM plays p
                        WHERE p.deleted_at IS NULL AND p.track_id IS NOT NULL AND p.play_date BETWEEN ? AND ?
                          AND (\(sleepCreditSQL("p")))>=1000
                        GROUP BY 1 ORDER BY 1
                    """, [range.from, end])
                }
                result["byDay"] = grouped("p.play_date")
                result["byWeekday"] = grouped("CAST(strftime('%w',p.play_date) AS INTEGER)")
                // The canonical snapshot does not need to persist the derived
                // D1 `hour` column. Rebuild the same Vietnam-local hour from
                // the canonical completion timestamp so local period charts
                // remain byte-for-byte equal to the server.
                result["byHour"] = grouped(
                    "CAST(strftime('%H',COALESCE(p.completed_at,p.played_at),'unixepoch','+7 hours') AS INTEGER)"
                ).filter { !($0["k"] is NSNull) }
            }
            return result
        }
    }

    func localSongChart(window: String, asOf: String, limit: Int) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil else { return [:] }
            let boundedLimit = max(1, min(5_000, limit))
            if let days = ["7d": 7, "15d": 14, "1m": 30, "100d": 100][window] {
                let tieBreak = window == "7d" ? ",pc_all DESC" : ""
                let rows = queryRows("""
                    WITH w AS (
                      SELECT track_id,
                        SUM(julianday(?)-julianday(play_date) BETWEEN 0 AND ?) pc,
                        COUNT(*) pc_all
                      FROM plays WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date<=?
                      GROUP BY track_id
                    ) SELECT RANK() OVER(ORDER BY w.pc*COALESCE(t.rank_weight_override,t.rank_weight_custom,t.rank_weight,1) DESC,
                        t.duration_s DESC\(tieBreak)) rank,
                      t.id track_id,t.title,COALESCE(t.album_artist,t.artist) artist,w.pc plays,t.duration_s,
                      COALESCE(t.rank_weight_override,t.rank_weight_custom,t.rank_weight,1) rank_weight
                    FROM w JOIN tracks t ON t.id=w.track_id
                    WHERE w.pc>0 AND t.no_rating=0 ORDER BY rank LIMIT \(boundedLimit)
                """, [asOf, days, asOf])
                let from = string("SELECT date(?,'-\(days) days')", [asOf]) ?? "0000-01-01"
                let effective = withEffectiveMetrics(rows, from: from, to: asOf, grouping: .track)
                return ["window": window, "asOf": asOf,
                        "rows": rerankEffectiveSongs(effective, limit: boundedLimit)]
            }
            guard window == "week" || window == "month" else { return [:] }
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(secondsFromGMT: 0)!
            let formatter = DateFormatter()
            formatter.calendar = calendar; formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone(secondsFromGMT: 0); formatter.dateFormat = "yyyy-MM-dd"
            guard let date = formatter.date(from: asOf) else { return [:] }
            func day(_ value: Date) -> String { formatter.string(from: value) }
            func period(containing value: Date) -> (from: String, to: String) {
                if window == "month" {
                    let start = calendar.date(from: calendar.dateComponents([.year, .month], from: value))!
                    let next = calendar.date(byAdding: .month, value: 1, to: start)!
                    return (day(start), day(calendar.date(byAdding: .day, value: -1, to: next)!))
                }
                let offset = (calendar.component(.weekday, from: value) + 5) % 7
                let monday = calendar.date(byAdding: .day, value: -offset, to: value)!
                return (day(monday), day(calendar.date(byAdding: .day, value: 6, to: monday)!))
            }
            let current = period(containing: date)
            let dayBefore = calendar.date(byAdding: .day, value: -1, to: formatter.date(from: current.from)!)!
            let previous = period(containing: dayBefore)
            let excluded = """
                (p.album LIKE '%Archive%'
                  OR (t.album_artist='No Clear Mind' AND (p.album LIKE '%Mets%' OR p.album LIKE '%Dream%'))
                  OR lower(p.title) IN (
                    SELECT lower(p2.title) FROM tracks t2 CROSS JOIN plays p2 ON p2.track_id=t2.id
                    WHERE p2.deleted_at IS NULL AND (t2.genre LIKE '%NHAC%' OR t2.genre LIKE '%PIANO%' OR t2.genre LIKE '%SOUNDTRACK%')
                  ))
            """
            let countWhere = window == "week" ? "WHERE excl=0" : ""
            func periodRows(_ from: String, _ to: String, _ rowLimit: Int) -> [[String: Any]] {
                queryRows("""
                    WITH m AS (
                      SELECT 'p' per,p.track_id,COALESCE(p.lark_record,1000000000+p.played_at,2000000000+p.server_id) seq,
                        t.duration_s dur,lower(t.title) kt,lower(COALESCE(t.album_artist,'')) ka,
                        CASE WHEN \(excluded) THEN 1 ELSE 0 END excl
                      FROM plays p JOIN tracks t ON t.id=p.track_id
                      WHERE p.deleted_at IS NULL AND p.play_date BETWEEN ? AND ?
                        AND (t.stop_rating_at IS NULL OR p.play_date<substr(t.stop_rating_at,1,10)
                          OR (p.play_date=substr(t.stop_rating_at,1,10) AND (p.played_at IS NULL
                            OR p.played_at<=CAST(strftime('%s',replace(t.stop_rating_at,'T',' '),'-7 hours') AS INTEGER))))
                    ), pc AS (SELECT per,track_id,COUNT(*) pc FROM m \(countWhere) GROUP BY per,track_id),
                    reps AS (
                      SELECT m.per,m.track_id,m.dur,m.seq,m.excl FROM m JOIN (
                        SELECT per,kt,ka,MIN(seq) seq FROM m GROUP BY per,kt,ka
                      ) f ON f.per=m.per AND f.kt=m.kt AND f.ka=m.ka AND f.seq=m.seq
                    ), ranks AS (
                      SELECT reps.track_id,pc.pc plays,
                        RANK() OVER(ORDER BY pc.pc*COALESCE(t.rank_weight_override,t.rank_weight_custom,t.rank_weight,1) DESC,
                          reps.dur DESC,reps.seq DESC) rank
                      FROM reps JOIN pc ON pc.per=reps.per AND pc.track_id=reps.track_id
                      JOIN tracks t ON t.id=reps.track_id WHERE reps.excl=0 AND t.no_rating=0
                    ) SELECT ranks.rank,t.id track_id,t.title,COALESCE(t.album_artist,t.artist) artist,ranks.plays
                    FROM ranks JOIN tracks t ON t.id=ranks.track_id ORDER BY ranks.rank LIMIT \(rowLimit)
                """, [from, to])
            }
            let rows = rerankEffectiveSongs(withEffectiveMetrics(
                periodRows(current.from, current.to, 10_000),
                from: current.from, to: current.to, grouping: .track
            ), limit: boundedLimit)
            let before = periodRows(previous.from, previous.to, 100_000)
            let previousRanks = Dictionary(uniqueKeysWithValues: before.compactMap { row -> (String,Int)? in
                guard let id = row["track_id"] as? String, let rank = (row["rank"] as? NSNumber)?.intValue else { return nil }
                return (id, rank)
            })
            let changed: [[String: Any]] = rows.map { source in
                var row = source
                let prior = (source["track_id"] as? String).flatMap { previousRanks[$0] }
                if let prior {
                    row["previous"] = prior
                    row["change"] = prior - ((source["rank"] as? NSNumber)?.intValue ?? 0)
                } else {
                    row["previous"] = NSNull()
                    row["change"] = NSNull()
                }
                return row
            }
            return [
                "window": window, "from": current.from, "to": current.to,
                "previousPeriod": ["from": previous.from, "to": previous.to], "rows": changed,
            ]
        }
    }

    private func artistRankEligibleSQL(_ expression: String) -> String {
        "NOT EXISTS (SELECT 1 FROM json_each(COALESCE((SELECT value FROM settings WHERE key='artist_rank_excludes_v1'),'[]')) arx WHERE arx.value = \(expression) COLLATE NOCASE)"
    }

    // Called on localQueue; ranking preferences never alter play evidence or library rows.
    private func artistRankExclusions() -> Set<String> {
        let raw = string("SELECT value FROM settings WHERE key='artist_rank_excludes_v1'", []) ?? "[]"
        guard let data = raw.data(using: .utf8), let names = try? JSONSerialization.jsonObject(with: data) as? [String] else { return [] }
        return Set(names.map { $0.lowercased() })
    }

    func localArtistChart(window: String, asOf: String, lastfmFrom: String, limit: Int) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil else { return [:] }
            let boundedLimit = max(1, min(5_000, limit))
            let who = "COALESCE(t.album_artist,t.artist)"
            let eligible = artistRankEligibleSQL(who)
            let excluded = """
                (p.album LIKE '%Archive%'
                  OR (t.album_artist='No Clear Mind' AND (p.album LIKE '%Mets%' OR p.album LIKE '%Dream%'))
                  OR lower(p.title) IN (
                    SELECT lower(p2.title) FROM tracks t2 CROSS JOIN plays p2 ON p2.track_id=t2.id
                    WHERE p2.deleted_at IS NULL AND (t2.genre LIKE '%NHAC%' OR t2.genre LIKE '%PIANO%' OR t2.genre LIKE '%SOUNDTRACK%')
                  ))
            """
            func rows(_ chart: String, _ chartAsOf: String, _ from: String, _ rowLimit: Int) -> [[String: Any]] {
                if chart == "at" {
                    return queryRows("""
                        WITH since AS (
                          SELECT track_id,COUNT(*) n FROM plays WHERE deleted_at IS NULL AND track_id IS NOT NULL
                            AND play_date>=? AND play_date<=? GROUP BY track_id
                        ), a AS (
                          SELECT \(who) artist,SUM(t.plays_to_12_2024+COALESCE(s.n,0)) plays,
                            SUM(COALESCE(t.duration_s,0)*(t.plays_to_12_2024+COALESCE(s.n,0)))/3600.0 hours,
                            SUM(t.plays_to_12_2024+COALESCE(s.n,0)>0) tracks
                          FROM tracks t LEFT JOIN since s ON s.track_id=t.id
                          WHERE \(eligible) AND \(who) IS NOT NULL AND ? IS NOT NULL GROUP BY 1
                        ) SELECT RANK() OVER(ORDER BY hours DESC) rank,artist,plays,ROUND(hours,1) hours,tracks
                        FROM a WHERE hours>0 AND plays>=30 ORDER BY rank LIMIT \(rowLimit)
                    """, [lastfmFrom, chartAsOf, from])
                }
                if chart == "ft0424" {
                    return queryRows("""
                        WITH x AS (
                          SELECT \(who) artist,p.track_id,COALESCE(t.duration_s,0) dur,
                            COALESCE(\(excluded),0) excl,
                            (\(who) LIKE '%No Clear%' OR \(who) LIKE '%I Am No%') special
                          FROM plays p JOIN tracks t ON t.id=p.track_id
                          WHERE \(eligible) AND p.deleted_at IS NULL AND p.play_date<=? AND ? IS NOT NULL AND ? IS NOT NULL
                        ), a AS (
                          SELECT artist,SUM(CASE WHEN special AND excl THEN 0 ELSE 1 END) plays,
                            SUM(CASE WHEN special AND excl THEN 0 ELSE dur END)/3600.0 hours,
                            COUNT(DISTINCT track_id) tracks FROM x WHERE artist IS NOT NULL
                          GROUP BY artist HAVING SUM(excl=0)>0
                        ) SELECT RANK() OVER(ORDER BY hours DESC) rank,artist,plays,ROUND(hours,1) hours,tracks
                        FROM a ORDER BY rank LIMIT \(rowLimit)
                    """, [chartAsOf, lastfmFrom, from])
                }
                if chart == "week" {
                    return queryRows("""
                        WITH x AS (
                          SELECT \(who) artist,p.track_id,COALESCE(t.duration_s,0) dur,
                            COALESCE(p.lark_record,1000000000+p.played_at,2000000000+p.server_id) seq,
                            COALESCE(\(excluded),0) excl
                          FROM plays p JOIN tracks t ON t.id=p.track_id
                          WHERE \(eligible) AND p.deleted_at IS NULL AND p.play_date BETWEEN ? AND ? AND ? IS NOT NULL
                        ), a AS (
                          SELECT artist,COUNT(*) plays,SUM(dur)/3600.0 hours,MIN(seq) first_seq,
                            COUNT(DISTINCT track_id) tracks FROM x WHERE artist IS NOT NULL GROUP BY artist
                        ), comp AS (
                          SELECT a.hours FROM a JOIN x ON x.artist=a.artist AND x.seq=a.first_seq WHERE x.excl=0
                        ) SELECT 1+(SELECT COUNT(*) FROM comp WHERE comp.hours>a.hours+1e-9) rank,
                          artist,plays,ROUND(hours,1) hours,tracks FROM a ORDER BY rank,hours DESC LIMIT \(rowLimit)
                    """, [from, chartAsOf, lastfmFrom])
                }
                let whereClause: String
                let order: String
                if let days = ["7d": 7, "1m": 30, "100d": 100][chart] {
                    whereClause = "julianday(?)-julianday(p.play_date) BETWEEN 0 AND \(days)"
                    order = "plays DESC,hours DESC"
                } else {
                    whereClause = "p.play_date BETWEEN ? AND ?"
                    order = "hours DESC"
                }
                return queryRows("""
                    WITH a AS (
                      SELECT \(who) artist,COUNT(*) plays,SUM(COALESCE(t.duration_s,0))/3600.0 hours,
                        COUNT(DISTINCT p.track_id) tracks
                      FROM plays p JOIN tracks t ON t.id=p.track_id
                      WHERE \(eligible) AND p.deleted_at IS NULL AND \(whereClause) AND ? IS NOT NULL AND ? IS NOT NULL GROUP BY 1
                    ) SELECT RANK() OVER(ORDER BY \(order)) rank,artist,plays,ROUND(hours,1) hours,tracks
                    FROM a WHERE artist IS NOT NULL ORDER BY rank LIMIT \(rowLimit)
                """, chart == "month"
                    ? [from, chartAsOf, lastfmFrom, from]
                    : [chartAsOf, lastfmFrom, from])
            }
            guard window == "week" || window == "month" else {
                let from: String
                if window == "at" || window == "ft0424" { from = lastfmFrom }
                else if let days = ["7d":7,"1m":30,"100d":100][window] {
                    from = string("SELECT date(?,'-\(days) days')", [asOf]) ?? lastfmFrom
                } else { from = lastfmFrom }
                let effective = withEffectiveMetrics(rows(window, asOf, asOf, 10_000),
                                                     from: from, to: asOf, grouping: .artist)
                return ["window": window, "asOf": asOf,
                        "rows": rerankEffectiveGroups(effective, limit: boundedLimit)]
            }
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(secondsFromGMT: 0)!
            let formatter = DateFormatter()
            formatter.calendar = calendar; formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone(secondsFromGMT: 0); formatter.dateFormat = "yyyy-MM-dd"
            guard let date = formatter.date(from: asOf) else { return [:] }
            func day(_ value: Date) -> String { formatter.string(from: value) }
            func period(containing value: Date) -> (from: String, to: String) {
                if window == "month" {
                    let start = calendar.date(from: calendar.dateComponents([.year, .month], from: value))!
                    let next = calendar.date(byAdding: .month, value: 1, to: start)!
                    return (day(start), day(calendar.date(byAdding: .day, value: -1, to: next)!))
                }
                let offset = (calendar.component(.weekday, from: value) + 5) % 7
                let monday = calendar.date(byAdding: .day, value: -offset, to: value)!
                return (day(monday), day(calendar.date(byAdding: .day, value: 6, to: monday)!))
            }
            let current = period(containing: date)
            let dayBefore = calendar.date(byAdding: .day, value: -1, to: formatter.date(from: current.from)!)!
            let previous = period(containing: dayBefore)
            let currentRows = rerankEffectiveGroups(withEffectiveMetrics(
                rows(window, asOf, current.from, 10_000),
                from: current.from, to: asOf, grouping: .artist
            ), limit: boundedLimit)
            let priorRows = rows(window, previous.to, previous.from, 100_000)
            var prior: [String: Int] = [:]
            for row in priorRows {
                guard let artist = row["artist"] as? String, prior[artist] == nil,
                      let rank = (row["rank"] as? NSNumber)?.intValue else { continue }
                prior[artist] = rank
            }
            let changed: [[String: Any]] = currentRows.map { source in
                var row = source
                let old = (source["artist"] as? String).flatMap { prior[$0] }
                if let old {
                    row["previous"] = old
                    row["change"] = old - ((source["rank"] as? NSNumber)?.intValue ?? 0)
                } else {
                    row["previous"] = NSNull(); row["change"] = NSNull()
                }
                return row
            }
            return [
                "window": window, "asOf": asOf, "from": current.from,
                "previousPeriod": ["from": previous.from, "to": previous.to], "rows": changed,
            ]
        }
    }

    func localScopedSongHistory(trackIDs: [String], months: Int, asOf: String, lastfmFrom: String) -> [String: Any] {
        var seen = Set<String>()
        let orderedIDs = Array(trackIDs.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty && seen.insert($0).inserted }.prefix(80))
        guard !orderedIDs.isEmpty else { return ["periods": [], "rows": []] }
        let placeholders = orderedIDs.map { _ in "?" }.joined(separator: ",")
        let base: (saved: [[String: Any]], played: [[String: Any]], last: [[String: Any]]) = localQueue.sync {
            let saved = queryRows("""
                SELECT entity_id track_id,period,MIN(rank) rank FROM rank_snapshots
                WHERE kind='song' AND entity_id IN (\(placeholders)) GROUP BY entity_id,period
            """, orderedIDs)
            let played = queryRows("""
                SELECT track_id,substr(play_date,1,7) month,COUNT(*) plays FROM plays
                WHERE deleted_at IS NULL AND track_id IN (\(placeholders)) AND play_date<=?
                GROUP BY track_id,month
            """, orderedIDs + [asOf])
            let last = queryRows("""
                WITH play_last AS (
                  SELECT track_id,MAX(COALESCE(played_at,completed_at)) lastPlayedAt FROM plays
                  WHERE deleted_at IS NULL AND track_id IN (\(placeholders)) AND play_date<=? GROUP BY track_id
                ) SELECT t.id track_id,NULLIF(MAX(COALESCE(p.lastPlayedAt,0),COALESCE(CASE
                    WHEN t.last_played IS NOT NULL AND substr(t.last_played,1,10)<=?
                    THEN CAST(strftime('%s',replace(t.last_played,'T',' '),'-7 hours') AS INTEGER) END,0)),0) lastPlayedAt
                FROM tracks t LEFT JOIN play_last p ON p.track_id=t.id WHERE t.id IN (\(placeholders))
            """, orderedIDs + [asOf, asOf] + orderedIDs)
            return (saved, played, last)
        }
        func yearMonth(_ label: String) -> String {
            guard label.range(of: #"^T\d{2}/\d{2}$"#, options: .regularExpression) != nil else {
                return String(label.prefix(7))
            }
            return "20\(label.dropFirst(4).prefix(2))-\(label.dropFirst().prefix(2))"
        }
        func label(_ ym: String) -> String { "T\(ym.suffix(2))/\(ym.dropFirst(2).prefix(2))" }
        typealias Point = (period: String, rank: Int, replayed: Bool)
        var points: [String: [Point]] = [:]
        var savedMonths = Set<String>()
        for row in base.saved {
            guard let id = row["track_id"] as? String, let period = row["period"] as? String,
                  let rank = (row["rank"] as? NSNumber)?.intValue, yearMonth(period) < "2026-07" else { continue }
            points[id, default: []].append((period, rank, false))
            savedMonths.insert("\(id)\u{1f}\(yearMonth(period))")
        }
        let currentMonth = String(asOf.prefix(7))
        var missing = inactivityMonths(before: currentMonth)
        for row in base.played {
            guard let id = row["track_id"] as? String, let ym = row["month"] as? String,
                  ((row["plays"] as? NSNumber)?.intValue ?? 0) > 0,
                  ym < currentMonth, fastMonthEnd(ym) >= lastfmFrom else { continue }
            if !savedMonths.contains("\(id)\u{1f}\(ym)") { missing.insert(ym) }
        }
        if !missing.isEmpty {
            let cachedRows = localQueue.sync {
                loadHistoricalMonthRanksOnQueue(
                    months: missing.sorted(),
                    focusIDs: orderedIDs,
                    lastfmFrom: lastfmFrom
                )
            }
            for item in cachedRows {
                points[item.trackID, default: []].append((label(item.period), item.rank, true))
            }
        }
        let allPeriods = Array(Set(points.values.flatMap { $0.map(\.period) })).sorted { yearMonth($0) < yearMonth($1) }
        let visiblePeriods = Array(allPeriods.suffix(max(1, months)))
        let included = Set(visiblePeriods)
        let lastByID = Dictionary(uniqueKeysWithValues: base.last.compactMap { row -> (String,Any)? in
            guard let id = row["track_id"] as? String else { return nil }
            return (id, row["lastPlayedAt"] ?? NSNull())
        })
        let rows: [[String: Any]] = orderedIDs.map { id in
            let own = points[id] ?? []
            let best = own.sorted {
                $0.rank != $1.rank ? $0.rank < $1.rank : yearMonth($0.period) < yearMonth($1.period)
            }.first
            let history = own.filter { included.contains($0.period) }
                .sorted {
                    let lhs = yearMonth($0.period), rhs = yearMonth($1.period)
                    return lhs != rhs ? lhs < rhs : (!$0.replayed && $1.replayed)
                }
                .map { ["period": $0.period, "rank": $0.rank] as [String: Any] }
            var row: [String: Any] = [
                "track_id": id,
                "lastPlayedAt": lastByID[id] ?? NSNull(),
                "history": history,
            ]
            if let best { row["best"] = ["rank": best.rank, "period": best.period] as [String: Any] }
            else { row["best"] = NSNull() }
            return row
        }
        return ["periods": visiblePeriods, "rows": rows]
    }

    func localCollectionStreaks(asOf: String, albums: Bool) -> [String: Any] {
        localQueue.sync {
            let resolver = albumGroupResolver()
            let mapping: [[String: String]] = queryRows("SELECT id,COALESCE(NULLIF(album_artist,''),artist) artist,album FROM tracks").compactMap { row in
                guard let id = row["id"] as? String, let artist = row["artist"] as? String, !artist.isEmpty else { return nil }
                let original = row["album"] as? String ?? ""
                if albums && original.isEmpty { return nil }
                let album = albums ? resolver.canonicalTitle(artist: artist, album: original) : ""
                if albums && (original.lowercased().contains("archive") || album.lowercased().contains("archive")) { return nil }
                return ["id": id, "artist": artist, "album": album, "entity": albums ? artist + "\u{001f}" + album : artist]
            }
            guard let data = try? JSONSerialization.data(withJSONObject: mapping), let json = String(data: data, encoding: .utf8) else { return ["asOf": asOf, "rows": []] }
            let rows = queryRows("""
                WITH mapped AS (
                  SELECT json_extract(value,'$.id') id,json_extract(value,'$.entity') entity_key,
                    json_extract(value,'$.artist') artist,json_extract(value,'$.album') album FROM json_each(?2)
                ), days AS (
                  SELECT m.entity_key,m.artist,m.album,p.play_date day,SUM(MAX(0,COALESCE(t.duration_s,0))) seconds
                  FROM plays p JOIN tracks t ON t.id=p.track_id JOIN mapped m ON m.id=t.id
                  WHERE p.play_date<=?1 AND length(p.play_date)=10 AND date(p.play_date,'+0 days')=p.play_date
                    AND p.deleted_at IS NULL
                  GROUP BY m.entity_key,p.play_date
                ), islands AS (
                  SELECT *,julianday(day)-ROW_NUMBER() OVER (PARTITION BY entity_key ORDER BY day) island FROM days
                ), runs AS (
                  SELECT entity_key,artist,album,COUNT(*) streakDays,MIN(day) streakStart,MAX(day) streakEnd,SUM(seconds) listeningSeconds
                  FROM islands GROUP BY entity_key,island
                ), best AS (
                  SELECT *,ROW_NUMBER() OVER (PARTITION BY entity_key ORDER BY streakDays DESC,streakStart ASC) choice FROM runs
                )
                SELECT entity_key,artist,album,streakDays,streakStart,streakEnd,listeningSeconds,
                  RANK() OVER (ORDER BY streakDays DESC,streakStart ASC,listeningSeconds DESC) rank
                FROM best WHERE choice=1 AND streakDays>=7
                ORDER BY streakDays DESC,streakStart ASC,listeningSeconds DESC,entity_key LIMIT 100
                """, [asOf, json])
            return ["asOf": asOf, "rows": rows]
        }
    }

    func localCurrentStreaks(asOf: String) -> [String: Any] {
        localQueue.sync {
            let resolver = albumGroupResolver()
            var mapping: [[String: String]] = []
            for row in queryRows("SELECT id,COALESCE(NULLIF(album_artist,''),artist) artist,album FROM tracks") {
                guard let id = row["id"] as? String else { continue }
                mapping.append(["id": id, "kind": "song", "entity": id])
                if let artist = row["artist"] as? String, !artist.isEmpty {
                    mapping.append(["id": id, "kind": "artist", "entity": artist])
                    if let album = row["album"] as? String, !album.isEmpty {
                        mapping.append(["id": id, "kind": "album", "entity": artist + "\u{001f}" + resolver.canonicalTitle(artist: artist, album: album)])
                    }
                }
            }
            guard let data = try? JSONSerialization.data(withJSONObject: mapping), let json = String(data: data, encoding: .utf8) else { return ["asOf": asOf, "rows": []] }
            let rows = queryRows("""
                WITH mapped AS (
                  SELECT json_extract(value,'$.id') id,json_extract(value,'$.kind') kind,json_extract(value,'$.entity') entity_key FROM json_each(?2)
                ), days AS (
                  SELECT m.kind,m.entity_key,p.play_date day
                  FROM plays p JOIN mapped m ON m.id=p.track_id
                  WHERE p.play_date<=?1 AND length(p.play_date)=10 AND date(p.play_date,'+0 days')=p.play_date
                    AND p.deleted_at IS NULL
                  GROUP BY m.kind,m.entity_key,p.play_date
                ), islands AS (
                  SELECT *,julianday(day)-ROW_NUMBER() OVER(PARTITION BY kind,entity_key ORDER BY day) island FROM days
                ), runs AS (
                  SELECT kind,entity_key,COUNT(*) streakDays,MIN(day) streakStart,MAX(day) streakEnd FROM islands GROUP BY kind,entity_key,island
                ), record_max AS (
                  SELECT kind,MAX(streakDays) recordMaxDays FROM runs GROUP BY kind
                )
                SELECT r.kind,r.entity_key,r.streakDays,r.streakStart,r.streakEnd,COALESCE(rm.recordMaxDays,r.streakDays) recordMaxDays
                FROM runs r LEFT JOIN record_max rm ON rm.kind=r.kind
                WHERE r.streakEnd>=date(?1,'-1 day') AND r.streakDays>=CASE WHEN r.kind='song' THEN 2 ELSE 3 END
                """, [asOf, json])
            var recordMaxByKind: [String: Int] = ["song": 0, "album": 0, "artist": 0]
            for row in rows {
                if let kind = row["kind"] as? String, recordMaxByKind[kind] != nil {
                    let m = (row["recordMaxDays"] as? Int) ?? Int((row["recordMaxDays"] as? Int64) ?? 0)
                    if m > (recordMaxByKind[kind] ?? 0) { recordMaxByKind[kind] = m }
                }
            }
            return ["asOf": asOf, "rows": rows, "recordMaxByKind": recordMaxByKind]
        }
    }

    func localSongStreaks(asOf: String) -> [String: Any] {
        localQueue.sync {
            let rows = queryRows("""
                WITH days AS (
                  SELECT track_id, play_date AS day, COUNT(*) AS playCount FROM plays
                  WHERE track_id IS NOT NULL AND play_date <= ?1
                    AND length(play_date)=10 AND date(play_date, '+0 days')=play_date
                    AND deleted_at IS NULL
                  GROUP BY track_id,play_date
                ), islands AS (
                  SELECT track_id, day, playCount,
                    julianday(day)-ROW_NUMBER() OVER (PARTITION BY track_id ORDER BY day) AS island
                  FROM days
                ), runs AS (
                  SELECT track_id, COUNT(*) AS streakDays, MIN(day) AS streakStart, MAX(day) AS streakEnd, SUM(playCount) AS playCount
                  FROM islands GROUP BY track_id,island
                ), best AS (
                  SELECT *,ROW_NUMBER() OVER (PARTITION BY track_id ORDER BY streakDays DESC,streakStart ASC) AS choice
                  FROM runs
                )
                SELECT b.track_id,t.title,t.artist,t.duration_s,b.streakDays,b.streakStart,b.streakEnd,
                  b.playCount*MAX(0,COALESCE(t.duration_s,0)) AS listeningSeconds,
                  RANK() OVER (ORDER BY b.streakDays DESC,b.streakStart ASC,b.playCount*MAX(0,COALESCE(t.duration_s,0)) DESC) AS rank
                FROM best b JOIN tracks t ON t.id=b.track_id WHERE b.choice=1 AND b.streakDays>=5
                  AND COALESCE(t.rank_weight_override,t.rank_weight_custom,t.rank_weight,1)>=1
                ORDER BY b.streakDays DESC,b.streakStart ASC,b.playCount*MAX(0,COALESCE(t.duration_s,0)) DESC,t.title COLLATE NOCASE,b.track_id
                LIMIT 100
                """, [asOf])
            return ["asOf": asOf, "rows": rows]
        }
    }

    func localSongHistory(asOf: String, lastfmFrom: String, top: Int, months: Int) -> [String: Any] {
        let boundedTop = max(1, min(10_000, top))
        let current = localAllTime(asOf: asOf, lastfmFrom: lastfmFrom, mode: "at", limit: boundedTop)
        guard !current.isEmpty else { return ["periods": [], "rows": []] }

        func yearMonth(_ label: String) -> String {
            guard label.range(of: #"^T\d{2}/\d{2}$"#, options: .regularExpression) != nil else {
                return String(label.prefix(7))
            }
            return "20\(label.dropFirst(4).prefix(2))-\(label.dropFirst().prefix(2))"
        }
        func label(_ ym: String) -> String { "T\(ym.suffix(2))/\(ym.dropFirst(2).prefix(2))" }
        var monthEnds: [String: String] = [:]
        func monthEnd(_ ym: String) -> String {
            if let cached = monthEnds[ym] { return cached }
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(secondsFromGMT: 0)!
            let formatter = DateFormatter()
            formatter.calendar = calendar; formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone(secondsFromGMT: 0); formatter.dateFormat = "yyyy-MM-dd"
            guard let start = formatter.date(from: "\(ym)-01"),
                  let next = calendar.date(byAdding: .month, value: 1, to: start),
                  let end = calendar.date(byAdding: .day, value: -1, to: next) else { return ym + "-31" }
            let result = formatter.string(from: end)
            monthEnds[ym] = result
            return result
        }
        func arrow(_ rank: Int, _ previous: Int?) -> String {
            guard let previous else { return rank < 101 ? "^^" : "" }
            let rise = previous - rank
            if rise > 0 && rank <= 10 { return "^^^" }
            if rise > 9 { return "^^" }
            if rise > 0 { return "^" }
            if rise >= -4 { return "-" }
            return "v"
        }

        let currentIDs = current.compactMap { $0["track_id"] as? String }
        let focusIDs = Array(currentIDs.prefix(100))
        let currentSet = Set(currentIDs)
        let base: (last: [[String: Any]], snapshots: [[String: Any]], played: [[String: Any]]) = localQueue.sync {
            // Keep source priority global per month, but only decode rows for the displayed board.
            let scopedIDs = currentIDs.count <= 100 ? currentIDs : []
            let placeholders = scopedIDs.map { _ in "?" }.joined(separator: ",")
            let lastFilter = scopedIDs.isEmpty ? "" : " AND track_id IN (\(placeholders))"
            let snapshotFilter = scopedIDs.isEmpty ? "" : " AND s.entity_id IN (\(placeholders))"
            let last = queryRows("""
                SELECT track_id,MAX(COALESCE(played_at,
                  CAST(strftime('%s',play_date||' '||printf('%02d:%02d:00',COALESCE(hour,0),COALESCE(minute,0)),'-7 hours') AS INTEGER)
                )) lastPlayedAt FROM plays
                WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date<=?\(lastFilter) GROUP BY track_id
            """, [asOf] + scopedIDs)
            let snapshots = queryRows("""
                WITH pref AS (
                  SELECT period,MIN(CASE source WHEN 'r_at_song' THEN 0 WHEN 'computed' THEN 1 ELSE 2 END) pr
                  FROM rank_snapshots WHERE kind='song' GROUP BY period
                ) SELECT s.period,s.rank,s.entity_id FROM rank_snapshots s JOIN pref ON pref.period=s.period
                  AND pref.pr=CASE s.source WHEN 'r_at_song' THEN 0 WHEN 'computed' THEN 1 ELSE 2 END
                WHERE s.kind='song'\(snapshotFilter)
            """, scopedIDs)
            guard !focusIDs.isEmpty else { return (last, snapshots, []) }
            let focusPlaceholders = focusIDs.map { _ in "?" }.joined(separator: ",")
            let played = queryRows("""
                SELECT track_id,substr(play_date,1,7) month,COUNT(*) plays FROM plays
                WHERE deleted_at IS NULL AND track_id IN (\(focusPlaceholders)) AND play_date<=?
                GROUP BY track_id,month
            """, focusIDs + [asOf])
            return (last, snapshots, played)
        }

        let lastByID = Dictionary(uniqueKeysWithValues: base.last.compactMap { row -> (String, Any)? in
            guard let id = row["track_id"] as? String else { return nil }
            return (id, row["lastPlayedAt"] ?? NSNull())
        })
        var snapshots = base.snapshots.filter { row in
            guard let id = row["entity_id"] as? String else { return false }
            return currentSet.contains(id) && yearMonth(row["period"] as? String ?? "") < "2026-07"
        }
        let focusSet = Set(focusIDs)
        let savedFocus = Set(snapshots.compactMap { row -> String? in
            guard let id = row["entity_id"] as? String, focusSet.contains(id),
                  let period = row["period"] as? String else { return nil }
            return "\(id)\u{1f}\(yearMonth(period))"
        })
        let currentMonth = String(asOf.prefix(7))
        var missingMonths = inactivityMonths(before: currentMonth)
        for row in base.played {
            guard let id = row["track_id"] as? String, let ym = row["month"] as? String,
                  ((row["plays"] as? NSNumber)?.intValue ?? 0) > 0,
                  ym < currentMonth, !savedFocus.contains("\(id)\u{1f}\(ym)"),
                  monthEnd(ym) >= lastfmFrom else { continue }
            missingMonths.insert(ym)
        }
        if !missingMonths.isEmpty {
            let cachedRows = localQueue.sync {
                loadHistoricalMonthRanksOnQueue(
                    months: missingMonths.sorted(),
                    focusIDs: focusIDs,
                    lastfmFrom: lastfmFrom
                )
            }
            for item in cachedRows {
                snapshots.append(["entity_id": item.trackID, "period": label(item.period), "rank": item.rank])
            }
        }
        if asOf == monthEnd(currentMonth) && currentMonth >= "2026-07" {
            let currentPeriodLabel = label(currentMonth)
            for row in current.prefix(100) {
                guard let id = row["track_id"] as? String,
                      let rank = (row["rank"] as? NSNumber)?.intValue, rank > 0 else { continue }
                snapshots.append(["entity_id": id, "period": currentPeriodLabel, "rank": rank])
            }
        }

        let allPeriods = Array(Set(snapshots.compactMap { $0["period"] as? String }))
            .sorted { yearMonth($0) < yearMonth($1) }
        let visiblePeriods = Array(allPeriods.suffix(max(1, months)))
        let visible = Set(visiblePeriods)
        let lastPeriod = allPeriods.last
        let previousPeriod = allPeriods.dropLast().last
        var history: [String: [String: Int]] = [:]
        for row in snapshots {
            guard let id = row["entity_id"] as? String, let period = row["period"] as? String,
                  let rank = (row["rank"] as? NSNumber)?.intValue else { continue }
            history[id, default: [:]][period] = min(history[id]?[period] ?? Int.max, rank)
        }
        let rows: [[String: Any]] = current.map { source in
            var row = source
            let id = source["track_id"] as? String ?? ""
            let ranks = history[id] ?? [:]
            let rank = (source["rank"] as? NSNumber)?.intValue ?? 0
            let previous = lastPeriod.flatMap { ranks[$0] }
            let beforeLast = previousPeriod.flatMap { ranks[$0] }
            row["lastPlayedAt"] = lastByID[id] ?? NSNull()
            row["previous"] = previous ?? NSNull()
            row["rise"] = previous.map { $0 - rank } ?? NSNull()
            row["arrow"] = arrow(rank, previous)
            if let previous, let lastPeriod {
                row["lastMonth"] = [
                    "period": lastPeriod,
                    "rise": beforeLast.map { $0 - previous } ?? NSNull(),
                    "arrow": arrow(previous, beforeLast),
                ] as [String: Any]
            } else {
                row["lastMonth"] = NSNull()
            }
            let best = ranks.map { (period: $0.key, rank: $0.value) }.sorted {
                $0.rank != $1.rank ? $0.rank < $1.rank : yearMonth($0.period) < yearMonth($1.period)
            }.first
            row["best"] = best.map { ["rank": $0.rank, "period": $0.period] as [String: Any] } ?? NSNull()
            row["monthsInTop100"] = ranks.values.filter { $0 <= 100 }.count
            row["history"] = visiblePeriods.compactMap { period -> [String: Any]? in
                guard visible.contains(period), let value = ranks[period] else { return nil }
                return ["period": period, "rank": value]
            }
            return row
        }
        return ["asOf": asOf, "periods": visiblePeriods, "rows": rows]
    }

    func localSongDetail(trackID: String, asOf: String, lastfmFrom: String) -> [String: Any]? {
        let current = localAllTimeTrack(trackID: trackID, asOf: asOf, lastfmFrom: lastfmFrom, mode: "at")
        let rankHistoryResult = localScopedSongHistory(
            trackIDs: [trackID], months: 10_000, asOf: asOf, lastfmFrom: lastfmFrom
        )
        return localQueue.sync {
            guard sqlite != nil, let track = queryRows("SELECT * FROM tracks WHERE id=?", [trackID]).first else { return nil }
            let rawMonths = queryRows("""
                SELECT substr(play_date,1,7) month,COUNT(*) plays FROM plays
                WHERE deleted_at IS NULL AND track_id=? AND play_date<=? GROUP BY 1 ORDER BY 1
            """, [trackID, asOf])
            let months = rawMonths.map { source -> [String: Any] in
                guard let month = source["month"] as? String, month.count == 7 else { return source }
                var row = source
                row["track_id"] = trackID
                return withEffectiveMetrics([row], from: month + "-01", to: min(fastMonthEnd(month), asOf), grouping: .track).first ?? row
            }
            var plays = queryRows("""
                SELECT MIN(play_date) first,MAX(play_date) last,COUNT(*) logged,
                  SUM(play_date>=?) since_cutover FROM plays
                WHERE deleted_at IS NULL AND track_id=? AND play_date<=?
            """, [lastfmFrom, trackID, asOf]).first ?? [:]
            var loggedMetric: [String: Any] = [
                "track_id": trackID,
                "plays": plays["logged"] ?? 0,
                "duration_s": track["duration_s"] ?? 0,
            ]
            loggedMetric = withEffectiveMetrics([loggedMetric], from: "0000-01-01", to: asOf, grouping: .track).first ?? loggedMetric
            for key in ["rawPlays","bonusPlays","effectivePlays","rawDurationMs","bonusDurationMs","effectiveDurationMs"] {
                plays[key] = loggedMetric[key] ?? 0
            }
            let rating = localRating(trackID: trackID, asOf: asOf, lastfmFrom: lastfmFrom)
            let allTimeRow: Any = current.map { row in
                ["rank": row["rank"] ?? 0, "level": row["level"] ?? 0,
                 "plays": row["plays"] ?? 0, "minutes": row["minutes"] ?? 0,
                 "rawPlays": row["rawPlays"] ?? row["plays"] ?? 0,
                 "bonusPlays": row["bonusPlays"] ?? 0,
                 "effectivePlays": row["effectivePlays"] ?? row["plays"] ?? 0,
                 "rawDurationMs": row["rawDurationMs"] ?? 0,
                 "bonusDurationMs": row["bonusDurationMs"] ?? 0,
                 "effectiveDurationMs": row["effectiveDurationMs"] ?? 0] as [String: Any]
            } ?? NSNull()
            let rankHistory = ((rankHistoryResult["rows"] as? [[String: Any]])?.first?["history"] as? [[String: Any]]) ?? []
            let days = queryRows("""
                SELECT play_date day,COUNT(*) plays FROM plays
                WHERE deleted_at IS NULL AND track_id=? AND play_date IS NOT NULL AND play_date<>'' AND play_date<=?
                GROUP BY play_date ORDER BY play_date ASC
            """, [trackID, asOf])
            let affinityHist = affinityHistoryOnQueue(trackID: trackID, asOf: asOf, lastfmFrom: lastfmFrom)
            return [
                "track": track, "allTime": allTimeRow, "rating": rating ?? NSNull(),
                "plays": plays, "months": months, "days": days, "rankHistory": rankHistory,
                "affinityHistory": affinityHist["history"] ?? [],
            ]
        }
    }

    // MARK: - Local All-time Affinity V2 (matches shared/alltime-affinity.ts & server/src/today.ts)

    private struct LocalAffinityEraWindow {
        let id: String
        let startDate: String
        let endDate: String
        let top10TrackIds: [String]
        let signatureTrackId: String?
    }

    private struct LocalAffinityTrackRow {
        let id: String
        let title: String
        let artist: String
        let album: String?
        let applePid: String?
        let durationS: Double
        let baseline: Double
        let rankWeight: Double
        let baselineMonthCredit: Double
        let baselinePeak: Double
        let baselineYearCredit: Int
        let affinityMul: Double
    }

    private struct LocalAffinityDailyRow {
        let trackId: String
        let date: String
        let dayNum: Int?
        let wPlays: Double
        let nonSleep: Int
        let knownIntent: Int
        let intent: Int
    }

    private struct LocalAffinitySnapshotCacheEntry {
        let changes: Int32
        let dataVersion: Int
        let tracks: [LocalAffinityTrackRow]
        let daily: [LocalAffinityDailyRow]
    }
    private var localAffinitySnapshotCache: [String: LocalAffinitySnapshotCacheEntry] = [:]
    private struct LocalAllTimeAffinityResultCacheEntry {
        let changes: Int32
        let dataVersion: Int
        let result: [String: Any]
    }
    private var localAllTimeAffinityResultCache: [String: LocalAllTimeAffinityResultCacheEntry] = [:]
    private struct LocalAffinityCurrentMonthCacheEntry {
        let changes: Int32
        let dataVersion: Int
        let ranks: [String: (rank: Int, score: Double)]
    }
    private var localAffinityCurrentMonthCache: [String: LocalAffinityCurrentMonthCacheEntry] = [:]
    private var affinityClosedFastStamp: (changes: Int32, dataVersion: Int, endYm: String, lastfmFrom: String, erasSig: String)? = nil
    private var cachedConfirmedEras: [LocalAffinityEraWindow] = []

    private func affinityEraSignature(_ eras: [LocalAffinityEraWindow]) -> String {
        guard !eras.isEmpty else { return "none" }
        return eras.sorted { $0.id < $1.id }.map { era in
            let t10 = era.top10TrackIds.joined(separator: ",")
            return "\(era.id)|\(era.startDate)|\(era.endDate)|\(era.signatureTrackId ?? "")|\(t10)"
        }.joined(separator: ";")
    }

    private func parseConfirmedEras(_ erasJson: String?) -> [LocalAffinityEraWindow] {
        guard let erasJson, !erasJson.isEmpty,
              let data = erasJson.data(using: .utf8),
              let arr = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else {
            return cachedConfirmedEras
        }
        var parsed: [LocalAffinityEraWindow] = []
        parsed.reserveCapacity(arr.count)
        for item in arr {
            guard let id = item["id"] as? String, !id.isEmpty,
                  let s = item["s"] as? String, s.count >= 10,
                  let e = item["e"] as? String, e.count >= 10 else { continue }
            let t10 = (item["t10"] as? [String]) ?? []
            let sig = item["sig"] as? String
            parsed.append(LocalAffinityEraWindow(
                id: id, startDate: String(s.prefix(10)), endDate: String(e.prefix(10)),
                top10TrackIds: t10, signatureTrackId: sig
            ))
        }
        if !parsed.isEmpty {
            cachedConfirmedEras = parsed
        }
        return cachedConfirmedEras
    }

    private func affinityPiecewise(_ x: Double, _ anchors: [(Double, Double)]) -> Double {
        if x <= anchors[0].0 { return anchors[0].1 }
        for i in 1..<anchors.count {
            let (x0, y0) = anchors[i - 1]
            let (x1, y1) = anchors[i]
            if x <= x1 {
                return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0)
            }
        }
        return anchors[anchors.count - 1].1
    }

    private func affinityLongevityPts(_ months: Double) -> Double {
        affinityPiecewise(max(0.0, months), [
            (0, 0), (1, 1), (3, 3), (6, 6), (12, 12), (18, 16), (24, 19), (36, 22), (48, 24), (60, 25),
        ])
    }

    private func affinitySpanPts(_ spanMonths: Double) -> Double {
        affinityPiecewise(max(0.0, spanMonths), [
            (0, 0), (3, 0.5), (6, 1), (12, 2), (24, 3), (36, 4), (48, 5),
        ])
    }

    private func affinityActiveYearsPts(_ qualifiedYears: Int) -> Double {
        if qualifiedYears <= 1 { return 0 }
        if qualifiedYears == 2 { return 1 }
        if qualifiedYears == 3 { return 2 }
        return 3
    }

    private func fastParseYMD(_ isoDate: String) -> (y: Int, m: Int, d: Int)? {
        let bytes = Array(isoDate.utf8)
        guard bytes.count >= 10, bytes[4] == 45, bytes[7] == 45 else { return nil }
        @inline(__always) func digit(_ i: Int) -> Int? {
            let v = Int(bytes[i]) - 48
            return (v >= 0 && v <= 9) ? v : nil
        }
        guard let y0 = digit(0), let y1 = digit(1), let y2 = digit(2), let y3 = digit(3),
              let m0 = digit(5), let m1 = digit(6),
              let d0 = digit(8), let d1 = digit(9) else { return nil }
        let y = y0 * 1000 + y1 * 100 + y2 * 10 + y3
        let m = m0 * 10 + m1
        let d = d0 * 10 + d1
        guard m >= 1 && m <= 12 && d >= 1 && d <= 31 else { return nil }
        return (y, m, d)
    }

    private func fastDaysFromCivil(_ yIn: Int, _ m: Int, _ d: Int) -> Int {
        let y = yIn - (m <= 2 ? 1 : 0)
        let era = (y >= 0 ? y : y - 399) / 400
        let yoe = y - era * 400
        let doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097 + doe - 719_468
    }

    private func fastCivilFromDays(_ zIn: Int) -> (y: Int, m: Int, d: Int) {
        let z = zIn + 719_468
        let era = (z >= 0 ? z : z - 146_096) / 146_097
        let doe = z - era * 146_097
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365
        let y = yoe + era * 400
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        let mp = (5 * doy + 2) / 153
        let d = doy - (153 * mp + 2) / 5 + 1
        let m = mp + (mp < 10 ? 3 : -9)
        return (y + (m <= 2 ? 1 : 0), m, d)
    }

    private func fastMonthEnd(_ ym: String) -> String {
        let bytes = Array(ym.utf8)
        guard bytes.count >= 7, bytes[4] == 45 else { return ym + "-31" }
        guard let y = Int(String(ym.prefix(4))), let m = Int(String(ym.dropFirst(5).prefix(2))),
              m >= 1 && m <= 12 else { return ym + "-31" }
        let days: Int
        switch m {
        case 2:
            let isLeap = (y % 4 == 0 && y % 100 != 0) || (y % 400 == 0)
            days = isLeap ? 29 : 28
        case 4, 6, 9, 11:
            days = 30
        default:
            days = 31
        }
        return String(format: "%04d-%02d-%02d", y, m, days)
    }

    private func fastMonthEndUnixVN(_ monthEndDate: String) -> Int {
        guard let (y, m, d) = fastParseYMD(monthEndDate) else { return Int.max }
        return (fastDaysFromCivil(y, m, d) + 1) * 86_400 - 7 * 3_600
    }

    private func affinityAddDays(_ isoDate: String, _ delta: Int) -> String {
        guard let (y, m, d) = fastParseYMD(isoDate) else { return String(isoDate.prefix(10)) }
        let (ny, nm, nd) = fastCivilFromDays(fastDaysFromCivil(y, m, d) + delta)
        return String(format: "%04d-%02d-%02d", ny, nm, nd)
    }

    private func affinityDayNumber(_ isoDate: String) -> Int? {
        guard let (y, m, d) = fastParseYMD(isoDate) else { return nil }
        return fastDaysFromCivil(y, m, d)
    }

    private func loadAffinitySnapshotOnQueue(
        asOf: String,
        lastfmFrom: String
    ) -> (tracks: [LocalAffinityTrackRow], daily: [LocalAffinityDailyRow]) {
        let cacheKey = "v2|\(asOf)|\(lastfmFrom)"
        let currentChanges: Int32 = sqlite.map { sqlite3_total_changes($0) } ?? -1
        let currentDataVersion = scalar("PRAGMA data_version")
        if let cached = localAffinitySnapshotCache[cacheKey],
           cached.changes == currentChanges,
           cached.dataVersion == currentDataVersion {
            return (cached.tracks, cached.daily)
        }

        let trackRows = queryRows("""
            SELECT id, title, COALESCE(album_artist, artist, '') AS artist, album, apple_pid,
                   COALESCE(duration_s, 0) AS duration_s,
                   COALESCE(plays_to_12_2024, 0) AS plays_to_12_2024,
                   COALESCE(rank_weight_override, rank_weight_custom, rank_weight, 1) AS rank_weight
            FROM tracks
            WHERE COALESCE(no_rating, 0) = 0
              AND COALESCE(title, '') NOT LIKE '%archive%'
              AND COALESCE(album, '') NOT LIKE '%archive%'
              AND COALESCE(comments, '') NOT LIKE '%archive%'
              AND COALESCE(genre, '') NOT LIKE '%NHAC%'
              AND COALESCE(genre, '') NOT LIKE '%nhạc%'
              AND COALESCE(genre, '') NOT LIKE '%Nhạc%'
              AND COALESCE(genre, '') NOT LIKE '%PIANO%'
        """)
        let tracks: [LocalAffinityTrackRow] = trackRows.compactMap { row in
            guard let id = row["id"] as? String, !id.isEmpty else { return nil }
            let rwRaw = (row["rank_weight"] as? NSNumber)?.doubleValue ?? 1.0
            let rw = rwRaw.isFinite && rwRaw > 0 ? rwRaw : 1.0
            let baseline = (row["plays_to_12_2024"] as? NSNumber)?.doubleValue ?? 0.0
            let durS = (row["duration_s"] as? NSNumber)?.doubleValue ?? 0.0
            return LocalAffinityTrackRow(
                id: id,
                title: row["title"] as? String ?? "",
                artist: row["artist"] as? String ?? "",
                album: (row["album"] as? String).flatMap { $0.isEmpty ? nil : $0 },
                applePid: (row["apple_pid"] as? String).flatMap { $0.isEmpty ? nil : $0 },
                durationS: durS,
                baseline: baseline,
                rankWeight: rw,
                baselineMonthCredit: baseline > 0 ? min(12.0, floor(baseline / 15.0)) : 0.0,
                baselinePeak: baseline > 0 ? min(25.0, floor(baseline / 12.0 + 0.5)) : 0.0,
                baselineYearCredit: baseline >= 15.0 ? 1 : 0,
                affinityMul: rw < 1.0 ? (0.6 + 0.4 * rw) : 1.0
            )
        }

        // Single-pass SQLite scan over raw canonical plays + sleep/read context + intent (NO bonus/inactivity)
        let dailyRaw = queryRows("""
            WITH candidate_plays AS (
              SELECT p.play_id, p.server_id, p.track_id, p.title, p.artist, p.play_date, p.played_at, p.completed_at,
                     pe.start_reason AS pe_start_reason, pe.source_position AS pe_source_position
              FROM plays p
              LEFT JOIN play_events pe ON pe.event_id = p.play_id
              WHERE p.deleted_at IS NULL AND p.track_id IS NOT NULL AND p.play_date <= ?
            ), observed AS MATERIALIZED (
              SELECT p.play_id, p.server_id, p.track_id, p.title, p.artist, p.play_date, p.played_at, p.completed_at,
                     COALESCE(MAX(CASE WHEN o.deleted_at IS NULL THEN json_extract(o.raw_json, '$.start_reason') END), p.pe_start_reason) AS start_reason,
                     COALESCE(MAX(CASE WHEN o.deleted_at IS NULL THEN json_extract(o.raw_json, '$.source_position') END), p.pe_source_position) AS source_position,
                     MAX(CASE WHEN o.source='native' AND o.deleted_at IS NULL THEN 1 ELSE 0 END) AS has_native,
                     MAX(CASE WHEN o.source='lastfm' AND o.deleted_at IS NULL THEN 1 ELSE 0 END) AS has_lastfm,
                     MAX(CASE WHEN o.deleted_at IS NULL THEN o.lastfm_uts END) AS lastfm_uts
              FROM candidate_plays p
              LEFT JOIN play_observations o ON o.play_id = p.play_id
              GROUP BY p.play_id
            ), deduped AS (
              SELECT o.track_id, o.play_date, o.start_reason, o.source_position,
                     CASE WHEN sp.key IS NOT NULL THEN COALESCE(json_extract(sp.value, '$.mode'), 'sleep') ELSE 'normal' END AS ctx
              FROM observed o
              LEFT JOIN settings sp ON sp.key = 'sleep-play:v1:' || COALESCE(o.server_id, o.play_id) AND json_extract(sp.value, '$.revokedAt') IS NULL
              WHERE NOT (o.has_lastfm = 1 AND o.has_native = 0 AND EXISTS (
                SELECT 1 FROM observed n
                WHERE n.has_native = 1
                  AND n.play_date = o.play_date
                  AND ((n.lastfm_uts IS NOT NULL AND n.lastfm_uts = COALESCE(o.lastfm_uts, o.played_at))
                    OR (lower(trim(n.artist)) = lower(trim(o.artist))
                        AND lower(trim(n.title)) = lower(trim(o.title))
                        AND ABS(COALESCE(n.played_at, n.completed_at) - COALESCE(o.lastfm_uts, o.played_at, o.completed_at)) <= 180))
              ))
            )
            SELECT track_id, play_date,
                   SUM(CASE ctx WHEN 'sleep' THEN 0.2 WHEN 'read' THEN 0.5 ELSE 1.0 END) AS weighted_plays,
                   SUM(CASE WHEN ctx = 'sleep' THEN 0 ELSE 1 END) AS non_sleep_plays,
                   SUM(CASE WHEN ctx NOT IN ('sleep','read') AND start_reason IS NOT NULL AND trim(start_reason) <> '' THEN 1 ELSE 0 END) AS known_intent_plays,
                   SUM(CASE WHEN ctx NOT IN ('sleep','read')
                             AND (start_reason = 'selected_play' OR (start_reason = 'selected_play_from_here' AND COALESCE(CAST(source_position AS INTEGER), 0) > 0))
                            THEN 1 ELSE 0 END) AS intent_plays
            FROM deduped
            GROUP BY track_id, play_date
            ORDER BY track_id ASC, play_date ASC
        """, [asOf])

        let daily: [LocalAffinityDailyRow] = dailyRaw.compactMap { r in
            guard let tid = r["track_id"] as? String, !tid.isEmpty,
                  let dt = r["play_date"] as? String, dt.count >= 10 else { return nil }
            let dayStr = String(dt.prefix(10))
            return LocalAffinityDailyRow(
                trackId: tid,
                date: dayStr,
                dayNum: affinityDayNumber(dayStr),
                wPlays: (r["weighted_plays"] as? NSNumber)?.doubleValue ?? 0.0,
                nonSleep: (r["non_sleep_plays"] as? NSNumber)?.intValue ?? 0,
                knownIntent: (r["known_intent_plays"] as? NSNumber)?.intValue ?? 0,
                intent: (r["intent_plays"] as? NSNumber)?.intValue ?? 0
            )
        }

        if localAffinitySnapshotCache.count >= 8 {
            localAffinitySnapshotCache.removeAll(keepingCapacity: true)
        }
        localAffinitySnapshotCache[cacheKey] = LocalAffinitySnapshotCacheEntry(
            changes: currentChanges, dataVersion: currentDataVersion, tracks: tracks, daily: daily
        )
        return (tracks, daily)
    }

    func localCurrentAffinity(asOf: String) -> [String: Any] {
        localQueue.sync {
            let fromDate = affinityAddDays(asOf, -89)
            guard sqlite != nil else {
                return [
                    "schemaVersion": 1, "asOf": asOf, "from": fromDate, "to": asOf,
                    "earliestDataDate": "2024-04-01", "rows": [],
                ]
            }
            let rows = queryRows("""
                WITH candidate_plays AS (
                  SELECT p.play_id, p.server_id, p.track_id, p.title, p.artist, p.album,
                         p.play_date, p.played_at, p.completed_at,
                         pe.start_reason AS pe_start_reason, pe.source_position AS pe_source_position
                  FROM plays p
                  LEFT JOIN play_events pe ON pe.event_id = p.play_id
                  WHERE p.deleted_at IS NULL AND p.play_date >= ? AND p.play_date <= ?
                ), observed AS MATERIALIZED (
                  SELECT p.play_id, p.server_id, p.track_id, p.title, p.artist, p.album,
                         p.play_date, p.played_at, p.completed_at,
                         COALESCE(MAX(CASE WHEN o.deleted_at IS NULL THEN json_extract(o.raw_json, '$.start_reason') END), p.pe_start_reason) AS start_reason,
                         COALESCE(MAX(CASE WHEN o.deleted_at IS NULL THEN json_extract(o.raw_json, '$.source_position') END), p.pe_source_position) AS source_position,
                         MAX(CASE WHEN o.source='native' AND o.deleted_at IS NULL THEN 1 ELSE 0 END) AS has_native,
                         MAX(CASE WHEN o.source='lastfm' AND o.deleted_at IS NULL THEN 1 ELSE 0 END) AS has_lastfm,
                         MAX(CASE WHEN o.deleted_at IS NULL THEN o.source END) AS any_source,
                         MAX(CASE WHEN o.deleted_at IS NULL THEN o.lastfm_uts END) AS lastfm_uts
                  FROM candidate_plays p
                  LEFT JOIN play_observations o ON o.play_id = p.play_id
                  GROUP BY p.play_id
                )
                SELECT COALESCE(o.server_id, o.play_id) AS id,
                       o.track_id,
                       CASE WHEN o.has_native = 1 THEN 'native'
                            WHEN o.has_lastfm = 1 THEN 'lastfm'
                            ELSE COALESCE(o.any_source, 'native') END AS source,
                       o.played_at, o.completed_at, o.play_date,
                       o.start_reason, o.source_position,
                       COALESCE(t.title, o.title) AS track_title,
                       COALESCE(t.album_artist, t.artist, o.artist) AS track_artist,
                       COALESCE(t.album, o.album) AS track_album,
                       t.apple_pid,
                       COALESCE(t.duration_s, 0) AS duration_s,
                       COALESCE(t.rank_weight_override, t.rank_weight_custom, t.rank_weight, 1) AS rank_weight,
                       CASE WHEN sp.key IS NOT NULL THEN COALESCE(json_extract(sp.value, '$.mode'), 'sleep') ELSE 'normal' END AS listening_context
                FROM observed o
                LEFT JOIN tracks t ON t.id = o.track_id
                LEFT JOIN settings sp ON sp.key = 'sleep-play:v1:' || COALESCE(o.server_id, o.play_id) AND json_extract(sp.value, '$.revokedAt') IS NULL
                WHERE NOT (o.has_lastfm = 1 AND o.has_native = 0 AND EXISTS (
                  SELECT 1 FROM observed n
                  WHERE n.has_native = 1
                    AND n.play_date = o.play_date
                    AND ((n.lastfm_uts IS NOT NULL AND n.lastfm_uts = COALESCE(o.lastfm_uts, o.played_at))
                      OR (lower(trim(n.artist)) = lower(trim(o.artist))
                          AND lower(trim(n.title)) = lower(trim(o.title))
                          AND ABS(COALESCE(n.played_at, n.completed_at) - COALESCE(o.lastfm_uts, o.played_at, o.completed_at)) <= 180))
                ))
                ORDER BY o.play_date DESC, COALESCE(o.completed_at, o.played_at) DESC, o.play_id DESC
                LIMIT 25000
            """, [fromDate, asOf])
            return [
                "schemaVersion": 1,
                "asOf": asOf,
                "from": fromDate,
                "to": asOf,
                "earliestDataDate": "2024-04-01",
                "rows": rows,
            ]
        }
    }

    func localAllTimeAffinity(asOf: String, lastfmFrom: String, erasJson: String? = nil) -> [String: Any] {
        localQueue.sync {
            allTimeAffinityOnQueue(asOf: asOf, lastfmFrom: lastfmFrom, erasJson: erasJson)
        }
    }

    private func allTimeAffinityOnQueue(asOf: String, lastfmFrom: String, erasJson: String? = nil) -> [String: Any] {
        guard sqlite != nil else {
            return ["schemaVersion": 3, "asOf": asOf, "previousAsOf": asOf, "totalEligible": 0, "items": []]
        }
        let monthStart = "\(String(asOf.prefix(7)))-01"
        let prevMonthEnd = affinityAddDays(monthStart, -1)
        let eraWindows = parseConfirmedEras(erasJson)
        let erasSig = affinityEraSignature(eraWindows)
        let cacheKey = "v3|\(asOf)|\(lastfmFrom)|\(erasSig)"
        let currentChanges: Int32 = sqlite.map { sqlite3_total_changes($0) } ?? -1
        let currentDataVersion = scalar("PRAGMA data_version")
        if let cached = localAllTimeAffinityResultCache[cacheKey],
           cached.changes == currentChanges,
           cached.dataVersion == currentDataVersion {
            return cached.result
        }

        let (tracks, daily) = loadAffinitySnapshotOnQueue(asOf: asOf, lastfmFrom: lastfmFrom)

        func round1(_ v: Double) -> Double { floor(v * 10.0 + 0.5) / 10.0 }
        func clamp01(_ v: Double) -> Double { v < 0 ? 0 : (v > 1 ? 1 : v) }
        func fmt1(_ v: Double) -> String {
            let r = round1(v)
            return r.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(r)) : String(format: "%.1f", r)
        }
        let logPlayCap = log1p(150.0)
        let logMinCap = log1p(900.0)
        let logPeakCap = log1p(60.0)
        let logIntentPlayCap = log1p(30.0)

        struct ScoredItem {
            let track: LocalAffinityTrackRow
            let effectivePlays: Double
            let effectiveHours: Double
            let activeMonths: Int
            let activeYears: Int
            let qualifiedYears: Int
            let spanMonths: Int
            let maxMonthPlays: Double
            let top3MonthPlays: [Double]
            let gapReturns: Int
            let maxConsecutiveMonths: Int
            let plays30d: Double
            let plays90d: Double
            let daysSinceLastPlay: Int
            let lastPlayDate: String?
            let intentPlays: Int
            let intentDays: Int
            let intentMonths: Int
            let intentCoverage: Double
            let activeEraCount: Int
            let top10EraCount: Int
            let hasSignatureSong: Bool
            let isCompanion: Bool
            let displayScore: Double
            let components: [(key: String, label: String, weight: Int, value: Double, contribution: Double, detail: String)]
        }

        struct TrackAgg {
            var weightedSince: Double = 0
            var monthWeighted: [String: Double] = [:]
            var activeMonths: Set<Int> = []
            var yearMonths: [String: Set<String>] = [:]
            var lastNonSleepDay: Int? = nil
            var lastNonSleepDate: String? = nil
            var rediscoveryReturns: Int = 0
            var plays30d: Double = 0
            var plays90d: Double = 0
            var intentPlays: Int = 0
            var intentDays: Int = 0
            var intentMonths: Set<String> = []
            var knownIntentPlays: Int = 0
            var eraPlays: [String: (plays: Int, days: Int)] = [:]
        }

        func rankSnapshot(cutoffDate: String) -> [ScoredItem] {
            let cutoff90d = affinityAddDays(cutoffDate, -89)
            let cutoff30d = affinityAddDays(cutoffDate, -29)
            let refDay = affinityDayNumber(cutoffDate)
            let eligibleEras = eraWindows.filter { $0.startDate <= cutoffDate }

            var aggByTrack: [String: TrackAgg] = [:]
            for r in daily {
                if r.date > cutoffDate { continue }
                var agg = aggByTrack[r.trackId] ?? TrackAgg()
                let ym = String(r.date.prefix(7))
                if r.wPlays > 0 {
                    agg.monthWeighted[ym, default: 0] += r.wPlays
                    if r.date >= lastfmFrom { agg.weightedSince += r.wPlays }
                    if r.date >= cutoff90d { agg.plays90d += r.wPlays }
                    if r.date >= cutoff30d { agg.plays30d += r.wPlays }
                }
                if r.nonSleep > 0 {
                    if let y = Int(ym.prefix(4)), let m = Int(ym.suffix(2)) {
                        agg.activeMonths.insert(y * 12 + (m - 1))
                        let yr = String(ym.prefix(4))
                        agg.yearMonths[yr, default: []].insert(ym)
                    }
                    if let dNum = r.dayNum {
                        if let prev = agg.lastNonSleepDay, dNum - prev >= 90 {
                            agg.rediscoveryReturns += 1
                        }
                        agg.lastNonSleepDay = dNum
                        agg.lastNonSleepDate = r.date
                    }
                    for era in eligibleEras {
                        if r.date >= era.startDate && r.date <= era.endDate {
                            var ep = agg.eraPlays[era.id] ?? (0, 0)
                            ep.plays += r.nonSleep
                            ep.days += 1
                            agg.eraPlays[era.id] = ep
                        }
                    }
                }
                if r.knownIntent > 0 { agg.knownIntentPlays += r.knownIntent }
                if r.intent > 0 {
                    agg.intentPlays += r.intent
                    agg.intentDays += 1
                    agg.intentMonths.insert(ym)
                }
                aggByTrack[r.trackId] = agg
            }

            var top10CountByTrack: [String: Int] = [:]
            var sigTracks: Set<String> = []
            for era in eligibleEras {
                for tid in era.top10TrackIds { top10CountByTrack[tid, default: 0] += 1 }
                if let sig = era.signatureTrackId, !sig.isEmpty { sigTracks.insert(sig) }
            }

            struct Candidate {
                let track: LocalAffinityTrackRow
                let effectivePlays: Double
                let effectiveHours: Double
                let activeMonths: Int
                let activeYears: Int
                let qualifiedYears: Int
                let spanMonths: Int
                let top3: [Double]
                let gapReturns: Int
                let maxConsec: Int
                let plays30d: Double
                let plays90d: Double
                let daysSinceLastPlay: Int
                let lastPlayDate: String?
                let intentPlays: Int
                let intentDays: Int
                let intentMonths: Int
                let knownIntentPlays: Int
                let activeEraCount: Int
                let top10EraCount: Int
                let hasSignatureSong: Bool
                let obsIntent: Double
                let coverage: Double
            }

            var eligible: [Candidate] = []
            eligible.reserveCapacity(tracks.count)
            var refSum = 0.0
            var refCount = 0

            for t in tracks {
                let agg = aggByTrack[t.id]
                let effPlays = t.baseline + (agg?.weightedSince ?? 0)
                if effPlays < 5.0 { continue }
                let effHours = (effPlays * t.durationS) / 3600.0
                let sortedMonths = (agg?.activeMonths ?? []).sorted()
                let rawSpan = sortedMonths.count >= 2 ? (sortedMonths.last! - sortedMonths.first!) : 0
                var maxConsec = sortedMonths.isEmpty ? 0 : 1
                var curRun = maxConsec
                if sortedMonths.count > 1 {
                    for i in 1..<sortedMonths.count {
                        if sortedMonths[i] == sortedMonths[i - 1] + 1 {
                            curRun += 1
                            if curRun > maxConsec { maxConsec = curRun }
                        } else {
                            curRun = 1
                        }
                    }
                }
                var qYears = t.baselineYearCredit
                if let ymMap = agg?.yearMonths {
                    for s in ymMap.values where s.count >= 3 { qYears += 1 }
                }
                let monthVals = (agg?.monthWeighted.values.sorted(by: >)) ?? []
                let top3 = [
                    monthVals.count > 0 ? monthVals[0] : 0.0,
                    monthVals.count > 1 ? monthVals[1] : 0.0,
                    monthVals.count > 2 ? monthVals[2] : 0.0,
                ]
                var activeEraCount = 0
                if let epMap = agg?.eraPlays {
                    for ep in epMap.values where ep.plays >= 3 && ep.days >= 2 {
                        activeEraCount += 1
                    }
                }
                let daysSince: Int
                if let ldDay = agg?.lastNonSleepDay, let refDay {
                    daysSince = max(0, refDay - ldDay)
                } else {
                    daysSince = 9999
                }
                let iPlays = agg?.intentPlays ?? 0
                let iDays = agg?.intentDays ?? 0
                let iMonths = agg?.intentMonths.count ?? 0
                let knownIntent = agg?.knownIntentPlays ?? 0
                let coverage = clamp01(Double(knownIntent) / effPlays)
                let obsIntent =
                    3.0 * clamp01(log1p(Double(iPlays)) / logIntentPlayCap) +
                    3.0 * clamp01(Double(iDays) / 20.0) +
                    4.0 * clamp01(Double(iMonths) / 12.0)
                if coverage >= 0.5 {
                    refSum += obsIntent
                    refCount += 1
                }

                eligible.append(Candidate(
                    track: t, effectivePlays: effPlays, effectiveHours: effHours,
                    activeMonths: sortedMonths.count, activeYears: agg?.yearMonths.count ?? 0,
                    qualifiedYears: qYears, spanMonths: rawSpan + Int(t.baselineMonthCredit),
                    top3: top3, gapReturns: agg?.rediscoveryReturns ?? 0, maxConsec: maxConsec,
                    plays30d: agg?.plays30d ?? 0, plays90d: agg?.plays90d ?? 0,
                    daysSinceLastPlay: daysSince, lastPlayDate: agg?.lastNonSleepDate,
                    intentPlays: iPlays, intentDays: iDays, intentMonths: iMonths,
                    knownIntentPlays: knownIntent, activeEraCount: activeEraCount,
                    top10EraCount: top10CountByTrack[t.id] ?? 0, hasSignatureSong: sigTracks.contains(t.id),
                    obsIntent: obsIntent, coverage: coverage
                ))
            }

            guard !eligible.isEmpty else { return [] }
            let refIntent = refCount >= 5 ? (refSum / Double(refCount)) : 3.5

            var out: [ScoredItem] = []
            out.reserveCapacity(eligible.count)
            for it in eligible {
                let t = it.track
                let isCompanion = t.rankWeight < 1.0
                let playScore = clamp01(log1p(it.effectivePlays) / logPlayCap)
                let timeScore = clamp01(log1p(it.effectiveHours * 60.0) / logMinCap)
                let accVal = clamp01(0.7 * max(playScore, timeScore) + 0.3 * min(playScore, timeScore))
                let accContrib = round1(accVal * 30.0)

                let effMonths = Double(it.activeMonths) + t.baselineMonthCredit
                let lonPts = affinityLongevityPts(effMonths)
                let lonVal = clamp01(lonPts / 25.0)
                let lonContrib = round1(lonPts)

                let wPeak = 0.5 * it.top3[0] + 0.3 * it.top3[1] + 0.2 * it.top3[2]
                let usedBaselinePeak = t.baselinePeak > wPeak
                let peakBase = max(wPeak, t.baselinePeak)
                let peakVal = clamp01(log1p(peakBase) / logPeakCap)
                let peakContrib = round1(peakVal * 10.0)

                let spanPts = affinitySpanPts(Double(it.spanMonths))
                let yearsPts = affinityActiveYearsPts(it.qualifiedYears)
                let redPts = it.maxConsec >= 12 ? 2.0 : Double(min(2, it.gapReturns))
                let loyaltyPts = min(10.0, spanPts + yearsPts + redPts)
                let loyaltyVal = clamp01(loyaltyPts / 10.0)
                let loyaltyContrib = round1(loyaltyPts)

                let adjIntent = it.coverage * it.obsIntent + (1.0 - it.coverage) * refIntent
                let intentVal = clamp01(adjIntent / 10.0)
                let intentContrib = round1(adjIntent)

                let eraPts =
                    7.0 * clamp01(Double(it.activeEraCount) / 8.0) +
                    2.0 * clamp01(Double(it.top10EraCount) / 3.0) +
                    (it.hasSignatureSong ? 1.0 : 0.0)
                let eraVal = clamp01(eraPts / 10.0)
                let eraContrib = round1(eraPts)

                let recency = it.daysSinceLastPlay >= 0 ? exp(-Double(it.daysSinceLastPlay) / 90.0) : 0.0
                let pulseVal = clamp01(0.6 * clamp01(it.plays90d / 12.0) + 0.4 * recency * clamp01(it.plays90d / 3.0))
                let pulseContrib = round1(pulseVal * 5.0)

                let rawScore = accContrib + lonContrib + peakContrib + loyaltyContrib + intentContrib + eraContrib + pulseContrib
                let displayScore = round1(max(0.0, min(100.0, rawScore * t.affinityMul)))

                let bmcInt = Int(t.baselineMonthCredit)
                let covPct = Int(floor(it.coverage * 100.0 + 0.5))
                let eraDetail: String
                if it.activeEraCount > 0 {
                    var parts = ["\(it.activeEraCount) kỷ nguyên (≥3x/≥2d)"]
                    if it.top10EraCount > 0 { parts.append("Top 10: \(it.top10EraCount)") }
                    if it.hasSignatureSong { parts.append("Bài tiêu biểu") }
                    eraDetail = parts.joined(separator: " · ")
                } else {
                    eraDetail = "Chưa đủ điều kiện (≥3 lượt trên ≥2 ngày trong kỷ nguyên đã xác nhận)"
                }

                let components: [(key: String, label: String, weight: Int, value: Double, contribution: Double, detail: String)] = [
                    ("accumulation", "Tích lũy", 30, accVal, accContrib,
                     "\(fmt1(it.effectivePlays)) lượt thực · \(fmt1(it.effectiveHours))h nghe (mốc 150x / 15h)"),
                    ("longevity", "Độ bền", 25, lonVal, lonContrib,
                     bmcInt > 0
                        ? "\(it.activeMonths) tháng ghi nhận + \(bmcInt) tháng nền (\(Int(t.baseline))x) · trần 60 tháng"
                        : "\(it.activeMonths) tháng khác nhau có nghe (đạt tối đa ở 60 tháng)"),
                    ("peak", "Độ đỉnh", 10, peakVal, peakContrib,
                     (!usedBaselinePeak && it.top3[0] > 0)
                        ? "Top 3 tháng: \(fmt1(it.top3[0])) / \(fmt1(it.top3[1])) / \(fmt1(it.top3[2])) → \(fmt1(wPeak))x"
                        : "Ước tính từ mốc nền (giới hạn): ~\(Int(t.baselinePeak)) lượt/tháng"),
                    ("revisit", "Gắn bó", 10, loyaltyVal, loyaltyContrib,
                     "Khoảng \(it.spanMonths) tháng · \(it.qualifiedYears) năm đủ chuẩn (≥3t/năm) · \(it.maxConsec >= 12 ? "chuỗi \(it.maxConsec)t liên tiếp" : "\(it.gapReturns) lần quay lại (≥90d)")"),
                    ("intent", "Chủ động", 10, intentVal, intentContrib,
                     covPct >= 5
                        ? "\(it.intentPlays) lượt · \(it.intentDays) ngày · \(it.intentMonths) tháng chủ động (độ phủ \(covPct)%)"
                        : "Chưa có dữ liệu nguồn phát → dùng mốc trung tính (\(fmt1(refIntent))/10)"),
                    ("era", "Xuyên kỷ nguyên", 10, eraVal, eraContrib, eraDetail),
                    ("pulse", "Nhịp hiện tại", 5, pulseVal, pulseContrib,
                     it.daysSinceLastPlay == 0
                        ? "Nghe hôm nay · 90 ngày: \(fmt1(it.plays90d))x"
                        : (it.daysSinceLastPlay < 9999
                            ? "Cách \(it.daysSinceLastPlay) ngày · 90 ngày: \(fmt1(it.plays90d))x"
                            : "Chỉ có lượt nền trước khi theo dõi")),
                ]

                out.append(ScoredItem(
                    track: t, effectivePlays: it.effectivePlays, effectiveHours: it.effectiveHours,
                    activeMonths: it.activeMonths, activeYears: it.activeYears,
                    qualifiedYears: it.qualifiedYears, spanMonths: it.spanMonths,
                    maxMonthPlays: it.top3[0], top3MonthPlays: it.top3,
                    gapReturns: it.gapReturns, maxConsecutiveMonths: it.maxConsec,
                    plays30d: it.plays30d, plays90d: it.plays90d,
                    daysSinceLastPlay: it.daysSinceLastPlay, lastPlayDate: it.lastPlayDate,
                    intentPlays: it.intentPlays, intentDays: it.intentDays,
                    intentMonths: it.intentMonths, intentCoverage: it.coverage,
                    activeEraCount: it.activeEraCount, top10EraCount: it.top10EraCount,
                    hasSignatureSong: it.hasSignatureSong, isCompanion: isCompanion,
                    displayScore: displayScore, components: components
                ))
            }

            out.sort { a, b in
                if a.displayScore != b.displayScore { return a.displayScore > b.displayScore }
                if a.effectivePlays != b.effectivePlays { return a.effectivePlays > b.effectivePlays }
                if a.effectiveHours != b.effectiveHours { return a.effectiveHours > b.effectiveHours }
                return a.track.id < b.track.id
            }
            return out
        }

        let ranked = rankSnapshot(cutoffDate: asOf)
        let prevRanked = rankSnapshot(cutoffDate: prevMonthEnd)
        var prevByTrack: [String: (item: ScoredItem, rank: Int)] = [:]
        prevByTrack.reserveCapacity(prevRanked.count)
        for (idx, item) in prevRanked.enumerated() {
            prevByTrack[item.track.id] = (item, idx + 1)
        }

        let top50: [[String: Any]] = ranked.prefix(50).map { item in
            let prevEntry = prevByTrack[item.track.id]
            let prevCompMap: [String: Double] = prevEntry.map { entry in
                Dictionary(uniqueKeysWithValues: entry.item.components.map { ($0.key, $0.contribution) })
            } ?? [:]

            let compDicts: [[String: Any]] = item.components.map { c in
                var d: [String: Any] = [
                    "key": c.key, "label": c.label, "weight": c.weight,
                    "value": c.value, "contribution": c.contribution, "detail": c.detail,
                ]
                if let pVal = prevCompMap[c.key] {
                    d["contributionDelta"] = round1(c.contribution - pVal)
                } else {
                    d["contributionDelta"] = NSNull()
                }
                return d
            }

            var dict: [String: Any] = [
                "trackId": item.track.id,
                "title": item.track.title,
                "artist": item.track.artist,
                "album": item.track.album ?? NSNull(),
                "persistentId": item.track.applePid ?? NSNull(),
                "durationSeconds": item.track.durationS,
                "baselinePlays": item.track.baseline,
                "effectivePlays": item.effectivePlays,
                "effectiveHours": item.effectiveHours,
                "activeMonths": item.activeMonths,
                "activeYears": item.activeYears,
                "qualifiedYears": item.qualifiedYears,
                "spanMonths": item.spanMonths,
                "maxMonthPlays": item.maxMonthPlays,
                "top3MonthPlays": item.top3MonthPlays,
                "gapReturns": item.gapReturns,
                "maxConsecutiveMonths": item.maxConsecutiveMonths,
                "plays30d": item.plays30d,
                "plays90d": item.plays90d,
                "daysSinceLastPlay": item.daysSinceLastPlay,
                "lastPlayDate": item.lastPlayDate ?? NSNull(),
                "rankWeight": item.track.rankWeight,
                "isCompanion": item.isCompanion,
                "intentPlays": item.intentPlays,
                "intentDays": item.intentDays,
                "intentMonths": item.intentMonths,
                "intentCoverage": item.intentCoverage,
                "activeEraCount": item.activeEraCount,
                "top10EraCount": item.top10EraCount,
                "hasSignatureSong": item.hasSignatureSong,
                "displayScore": item.displayScore,
                "components": compDicts,
            ]
            if let prevEntry {
                dict["scoreDelta"] = round1(item.displayScore - prevEntry.item.displayScore)
                dict["prevRank"] = prevEntry.rank
            } else {
                dict["scoreDelta"] = NSNull()
                dict["prevRank"] = NSNull()
            }
            return dict
        }

        let response: [String: Any] = [
            "schemaVersion": 3,
            "asOf": asOf,
            "previousAsOf": prevMonthEnd,
            "totalEligible": ranked.count,
            "items": top50,
        ]
        if localAllTimeAffinityResultCache.count >= 8 {
            localAllTimeAffinityResultCache.removeAll(keepingCapacity: true)
        }
        localAllTimeAffinityResultCache[cacheKey] = LocalAllTimeAffinityResultCacheEntry(
            changes: currentChanges, dataVersion: currentDataVersion, result: response
        )
        return response
    }

    func localAffinityHistory(trackID: String, asOf: String, lastfmFrom: String, erasJson: String? = nil) -> [String: Any] {
        localQueue.sync {
            affinityHistoryOnQueue(trackID: trackID, asOf: asOf, lastfmFrom: lastfmFrom, erasJson: erasJson)
        }
    }

    private func affinityClosedMonthFingerprintsOnQueue(
        closedYms: [String],
        lastfmFrom: String,
        erasSig: String
    ) -> [String: String] {
        guard !closedYms.isEmpty, let lastClosedYm = closedYms.last else { return [:] }
        let maxClosedDate = fastMonthEnd(lastClosedYm)
        let trackSig = string("""
            SELECT
              (SELECT COUNT(*) FROM tracks) || ':' ||
              COALESCE((SELECT SUM(
                COALESCE(plays_to_12_2024,0) + COALESCE(no_rating,0)*100000 + COALESCE(duration_s,0) +
                CAST(ROUND(COALESCE(rank_weight_override,rank_weight_custom,rank_weight,1)*100) AS INTEGER) +
                LENGTH(COALESCE(title,'')) + LENGTH(COALESCE(album,'')) + LENGTH(COALESCE(comments,'')) + LENGTH(COALESCE(genre,''))
              ) FROM tracks), 0)
        """, []) ?? ""
        let playBuckets = queryRows("""
            SELECT substr(play_date,1,7) ym, COUNT(*) cnt,
                   COALESCE(MAX(modified_at),0) max_mod, COALESCE(MAX(server_id),0) max_sid
            FROM plays
            WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date <= ?
            GROUP BY 1
        """, [maxClosedDate])
        var playByYm: [String: (cnt: Int, maxMod: Int, maxSid: Int)] = [:]
        for r in playBuckets {
            guard let ym = r["ym"] as? String else { continue }
            playByYm[ym] = (
                (r["cnt"] as? NSNumber)?.intValue ?? 0,
                (r["max_mod"] as? NSNumber)?.intValue ?? 0,
                (r["max_sid"] as? NSNumber)?.intValue ?? 0
            )
        }
        let obsBuckets = queryRows("""
            SELECT substr(p.play_date,1,7) ym, COUNT(*) cnt, COALESCE(MAX(o.modified_at),0) max_mod
            FROM plays p JOIN play_observations o ON o.play_id=p.play_id
            WHERE p.deleted_at IS NULL AND o.deleted_at IS NULL AND p.track_id IS NOT NULL AND p.play_date <= ?
            GROUP BY 1
        """, [maxClosedDate])
        var obsByYm: [String: (cnt: Int, maxMod: Int)] = [:]
        for r in obsBuckets {
            guard let ym = r["ym"] as? String else { continue }
            obsByYm[ym] = (
                (r["cnt"] as? NSNumber)?.intValue ?? 0,
                (r["max_mod"] as? NSNumber)?.intValue ?? 0
            )
        }
        let sleepBuckets = queryRows("""
            SELECT substr(p.play_date,1,7) ym, COUNT(*) cnt,
                   COALESCE(SUM(CASE WHEN json_extract(s.value,'$.revokedAt') IS NOT NULL THEN 1 ELSE 0 END), 0) rev,
                   COALESCE(SUM(CASE WHEN json_extract(s.value,'$.mode')='read' THEN 1 ELSE 0 END), 0) rd
            FROM plays p JOIN settings s ON s.key='sleep-play:v1:'||COALESCE(p.server_id,p.play_id)
            WHERE p.deleted_at IS NULL AND p.track_id IS NOT NULL AND p.play_date <= ?
            GROUP BY 1
        """, [maxClosedDate])
        var sleepByYm: [String: (cnt: Int, rev: Int, rd: Int)] = [:]
        for r in sleepBuckets {
            guard let ym = r["ym"] as? String else { continue }
            sleepByYm[ym] = (
                (r["cnt"] as? NSNumber)?.intValue ?? 0,
                (r["rev"] as? NSNumber)?.intValue ?? 0,
                (r["rd"] as? NSNumber)?.intValue ?? 0
            )
        }

        let allDataYms = Set(playByYm.keys).union(obsByYm.keys).union(sleepByYm.keys).union(closedYms).sorted()
        var pCnt = 0, pMaxMod = 0, pMaxSid = 0
        var oCnt = 0, oMaxMod = 0
        var sCnt = 0, sRev = 0, sRd = 0
        let closedSet = Set(closedYms)
        var out: [String: String] = [:]
        out.reserveCapacity(closedYms.count)
        for ym in allDataYms {
            if let p = playByYm[ym] {
                pCnt += p.cnt
                if p.maxMod > pMaxMod { pMaxMod = p.maxMod }
                if p.maxSid > pMaxSid { pMaxSid = p.maxSid }
            }
            if let o = obsByYm[ym] {
                oCnt += o.cnt
                if o.maxMod > oMaxMod { oMaxMod = o.maxMod }
            }
            if let s = sleepByYm[ym] {
                sCnt += s.cnt; sRev += s.rev; sRd += s.rd
            }
            if closedSet.contains(ym) {
                out[ym] = "hamc-v1|\(lastfmFrom)|\(ym)|\(trackSig)|e=\(erasSig)|p=\(pCnt):\(pMaxMod):\(pMaxSid)|o=\(oCnt):\(oMaxMod)|s=\(sCnt):\(sRev):\(sRd)"
            }
        }
        return out
    }

    private func affinityHistoryOnQueue(trackID: String, asOf: String, lastfmFrom: String, erasJson: String? = nil) -> [String: Any] {
        guard let sqlite, !trackID.isEmpty else {
            return ["schemaVersion": 2, "trackId": trackID, "asOf": asOf, "currentRank": NSNull(), "currentScore": NSNull(), "history": []]
        }
        let eraWindows = parseConfirmedEras(erasJson)
        let erasSig = affinityEraSignature(eraWindows)
        let endYm = String(asOf.prefix(7))
        let ey = Int(endYm.prefix(4)) ?? 2026
        let em = Int(endYm.suffix(2)) ?? 12

        var allYms: [String] = []
        var closedEvalYms: [String] = []
        var y = 2024, m = 5
        while y < ey || (y == ey && m <= em) {
            let ym = String(format: "%04d-%02d", y, m)
            allYms.append(ym)
            if ym >= "2024-12" && ym < endYm { closedEvalYms.append(ym) }
            m += 1
            if m > 12 { m = 1; y += 1 }
        }

        let currentChanges = sqlite3_total_changes(sqlite)
        let currentDataVersion = scalar("PRAGMA data_version")
        let curCacheKey = "v2|\(asOf)|\(lastfmFrom)|\(erasSig)"

        var staleClosedYms: Set<String> = []
        var expectedClosedFps: [String: String] = [:]
        let closedAlreadyVerified = affinityClosedFastStamp.map {
            $0.changes == currentChanges && $0.dataVersion == currentDataVersion &&
            $0.endYm == endYm && $0.lastfmFrom == lastfmFrom && $0.erasSig == erasSig
        } ?? false

        if !closedAlreadyVerified && !closedEvalYms.isEmpty {
            expectedClosedFps = affinityClosedMonthFingerprintsOnQueue(
                closedYms: closedEvalYms, lastfmFrom: lastfmFrom, erasSig: erasSig
            )
            let metaRows = queryRows("SELECT period, fingerprint FROM historical_affinity_month_meta")
            var metaByYm: [String: String] = [:]
            for r in metaRows {
                if let p = r["period"] as? String, let fp = r["fingerprint"] as? String {
                    metaByYm[p] = fp
                }
            }
            for ym in closedEvalYms {
                if metaByYm[ym] != expectedClosedFps[ym] {
                    staleClosedYms.insert(ym)
                }
            }
            if staleClosedYms.isEmpty {
                affinityClosedFastStamp = (currentChanges, currentDataVersion, endYm, lastfmFrom, erasSig)
            }
        }

        let cachedCurrentMonth = localAffinityCurrentMonthCache[curCacheKey].flatMap { entry in
            (entry.changes == currentChanges && entry.dataVersion == currentDataVersion) ? entry.ranks : nil
        }
        let needCurrentMonth = (endYm >= "2024-12") && (cachedCurrentMonth == nil)

        var currentMonthRanks: [String: (rank: Int, score: Double)] = cachedCurrentMonth ?? [:]

        if !staleClosedYms.isEmpty || needCurrentMonth {
            let (tracks, daily) = loadAffinitySnapshotOnQueue(asOf: asOf, lastfmFrom: lastfmFrom)
            var byYm: [String: [LocalAffinityDailyRow]] = [:]
            for r in daily {
                byYm[String(r.date.prefix(7)), default: []].append(r)
            }

            struct RunningAgg {
                var weightedSince: Double = 0
                var monthWeighted: [Int: Double] = [:]
                var top1: Double = 0
                var top2: Double = 0
                var top3: Double = 0
                var activeMonths: Int = 0
                var firstYmIdx: Int = -1
                var lastYmIdx: Int = -1
                var curConsec: Int = 0
                var maxConsec: Int = 0
                var yearMonths: [String: Int] = [:]
                var lastNonSleepDay: Int? = nil
                var rediscoveryReturns: Int = 0
                var intentPlays: Int = 0
                var intentDays: Int = 0
                var intentMonths: Int = 0
                var lastIntentYm: String = ""
                var knownIntentPlays: Int = 0
                var eraPlays: [String: (plays: Int, days: Int)] = [:]
            }

            var running: [String: RunningAgg] = [:]
            running.reserveCapacity(tracks.count)
            func round1(_ v: Double) -> Double { floor(v * 10.0 + 0.5) / 10.0 }
            func clamp01(_ v: Double) -> Double { v < 0 ? 0 : (v > 1 ? 1 : v) }
            let logPlayCap = log1p(150.0)
            let logMinCap = log1p(900.0)
            let logPeakCap = log1p(60.0)
            let logIntentPlayCap = log1p(30.0)

            var computedClosedMonths: [(ym: String, rows: [(trackId: String, rank: Int, score: Double)])] = []

            for ym in allYms {
                let yr = Int(ym.prefix(4)) ?? 2024
                let mo = Int(ym.suffix(2)) ?? 1
                let idx = yr * 12 + (mo - 1)
                let yearStr = String(ym.prefix(4))

                if let bucket = byYm[ym] {
                    var monthWeightedDelta: [String: Double] = [:]
                    var monthHasNonSleep: Set<String> = []
                    for row in bucket {
                        var agg = running[row.trackId] ?? RunningAgg()
                        if row.wPlays > 0 {
                            monthWeightedDelta[row.trackId, default: 0] += row.wPlays
                            if row.date >= lastfmFrom { agg.weightedSince += row.wPlays }
                        }
                        if row.nonSleep > 0 {
                            monthHasNonSleep.insert(row.trackId)
                            if let dNum = row.dayNum {
                                if let prev = agg.lastNonSleepDay, dNum - prev >= 90 {
                                    agg.rediscoveryReturns += 1
                                }
                                agg.lastNonSleepDay = dNum
                            }
                            for era in eraWindows {
                                if row.date >= era.startDate && row.date <= era.endDate {
                                    var ep = agg.eraPlays[era.id] ?? (0, 0)
                                    ep.plays += row.nonSleep
                                    ep.days += 1
                                    agg.eraPlays[era.id] = ep
                                }
                            }
                        }
                        if row.knownIntent > 0 { agg.knownIntentPlays += row.knownIntent }
                        if row.intent > 0 {
                            agg.intentPlays += row.intent
                            agg.intentDays += 1
                            if agg.lastIntentYm != ym {
                                agg.intentMonths += 1
                                agg.lastIntentYm = ym
                            }
                        }
                        running[row.trackId] = agg
                    }

                    for (tid, wSum) in monthWeightedDelta {
                        var agg = running[tid]!
                        agg.monthWeighted[idx] = wSum
                        if wSum >= agg.top1 { agg.top3 = agg.top2; agg.top2 = agg.top1; agg.top1 = wSum }
                        else if wSum >= agg.top2 { agg.top3 = agg.top2; agg.top2 = wSum }
                        else if wSum > agg.top3 { agg.top3 = wSum }
                        running[tid] = agg
                    }
                    for tid in monthHasNonSleep {
                        var agg = running[tid]!
                        agg.activeMonths += 1
                        if agg.firstYmIdx < 0 { agg.firstYmIdx = idx }
                        if agg.lastYmIdx >= 0 && idx == agg.lastYmIdx + 1 { agg.curConsec += 1 }
                        else { agg.curConsec = 1 }
                        if agg.curConsec > agg.maxConsec { agg.maxConsec = agg.curConsec }
                        agg.lastYmIdx = idx
                        agg.yearMonths[yearStr, default: 0] += 1
                        running[tid] = agg
                    }
                }

                let isStaleClosed = staleClosedYms.contains(ym)
                let isTargetCurrent = (ym == endYm) && needCurrentMonth
                if !isStaleClosed && !isTargetCurrent { continue }

                let monthEnd = ym == endYm ? asOf : "\(ym)-31"
                let refDay = affinityDayNumber(ym == endYm ? asOf : "\(ym)-28")
                let eligibleEras = eraWindows.filter { $0.startDate <= monthEnd }
                var top10CountByTrack: [String: Int] = [:]
                var sigTracks: Set<String> = []
                for era in eligibleEras {
                    for tid in era.top10TrackIds { top10CountByTrack[tid, default: 0] += 1 }
                    if let sig = era.signatureTrackId, !sig.isEmpty { sigTracks.insert(sig) }
                }

                var refSum = 0.0
                var refCount = 0
                for t in tracks {
                    let agg = running[t.id]
                    let effPlays = t.baseline + (agg?.weightedSince ?? 0)
                    if effPlays < 5.0 { continue }
                    let cov = clamp01(Double(agg?.knownIntentPlays ?? 0) / effPlays)
                    if cov >= 0.5 {
                        let obs =
                            3.0 * clamp01(log1p(Double(agg?.intentPlays ?? 0)) / logIntentPlayCap) +
                            3.0 * clamp01(Double(agg?.intentDays ?? 0) / 20.0) +
                            4.0 * clamp01(Double(agg?.intentMonths ?? 0) / 12.0)
                        refSum += obs
                        refCount += 1
                    }
                }
                let refIntent = refCount >= 5 ? (refSum / Double(refCount)) : 3.5

                var scored: [(id: String, score: Double, effPlays: Double, effHours: Double)] = []
                scored.reserveCapacity(tracks.count)
                for t in tracks {
                    let agg = running[t.id]
                    let effPlays = t.baseline + (agg?.weightedSince ?? 0)
                    if effPlays < 5.0 { continue }
                    let effHours = (effPlays * t.durationS) / 3600.0
                    let playScore = clamp01(log1p(effPlays) / logPlayCap)
                    let timeScore = clamp01(log1p(effHours * 60.0) / logMinCap)
                    let accContrib = round1(clamp01(0.7 * max(playScore, timeScore) + 0.3 * min(playScore, timeScore)) * 30.0)
                    let lonContrib = round1(affinityLongevityPts(Double(agg?.activeMonths ?? 0) + t.baselineMonthCredit))
                    let wPeak = agg.map { 0.5 * $0.top1 + 0.3 * $0.top2 + 0.2 * $0.top3 } ?? 0.0
                    let peakContrib = round1(clamp01(log1p(max(wPeak, t.baselinePeak)) / logPeakCap) * 10.0)

                    let rawSpan = (agg != nil && agg!.firstYmIdx >= 0) ? max(0, agg!.lastYmIdx - agg!.firstYmIdx) : 0
                    var qYears = t.baselineYearCredit
                    if let ymMap = agg?.yearMonths {
                        for c in ymMap.values where c >= 3 { qYears += 1 }
                    }
                    let redPts = (agg?.maxConsec ?? 0) >= 12 ? 2.0 : Double(min(2, agg?.rediscoveryReturns ?? 0))
                    let loyaltyContrib = round1(min(10.0, affinitySpanPts(Double(rawSpan) + t.baselineMonthCredit) + affinityActiveYearsPts(qYears) + redPts))

                    let cov = clamp01(Double(agg?.knownIntentPlays ?? 0) / effPlays)
                    let obsIntent =
                        3.0 * clamp01(log1p(Double(agg?.intentPlays ?? 0)) / logIntentPlayCap) +
                        3.0 * clamp01(Double(agg?.intentDays ?? 0) / 20.0) +
                        4.0 * clamp01(Double(agg?.intentMonths ?? 0) / 12.0)
                    let intentContrib = round1(cov * obsIntent + (1.0 - cov) * refIntent)

                    var activeEraCount = 0
                    if let epMap = agg?.eraPlays {
                        for era in eligibleEras {
                            if let ep = epMap[era.id], ep.plays >= 3 && ep.days >= 2 { activeEraCount += 1 }
                        }
                    }
                    let eraContrib = round1(
                        7.0 * clamp01(Double(activeEraCount) / 8.0) +
                        2.0 * clamp01(Double(top10CountByTrack[t.id] ?? 0) / 3.0) +
                        (sigTracks.contains(t.id) ? 1.0 : 0.0)
                    )

                    let plays90d = agg.map { ($0.monthWeighted[idx] ?? 0) + ($0.monthWeighted[idx - 1] ?? 0) + ($0.monthWeighted[idx - 2] ?? 0) } ?? 0.0
                    let daysSince = (agg?.lastNonSleepDay != nil && refDay != nil) ? max(0, refDay! - agg!.lastNonSleepDay!) : 9999
                    let pulseContrib = round1(clamp01(0.6 * clamp01(plays90d / 12.0) + 0.4 * exp(-Double(daysSince) / 90.0) * clamp01(plays90d / 3.0)) * 5.0)

                    let raw = accContrib + lonContrib + peakContrib + loyaltyContrib + intentContrib + eraContrib + pulseContrib
                    let finalScore = round1(max(0.0, min(100.0, raw * t.affinityMul)))
                    scored.append((t.id, finalScore, effPlays, effHours))
                }

                scored.sort { a, b in
                    if a.score != b.score { return a.score > b.score }
                    if a.effPlays != b.effPlays { return a.effPlays > b.effPlays }
                    if a.effHours != b.effHours { return a.effHours > b.effHours }
                    return a.id < b.id
                }

                if isStaleClosed {
                    var rows: [(trackId: String, rank: Int, score: Double)] = []
                    rows.reserveCapacity(scored.count)
                    for (i, item) in scored.enumerated() {
                        rows.append((item.id, i + 1, item.score))
                    }
                    computedClosedMonths.append((ym, rows))
                }
                if isTargetCurrent {
                    var map: [String: (rank: Int, score: Double)] = [:]
                    map.reserveCapacity(scored.count)
                    for (i, item) in scored.enumerated() {
                        map[item.id] = (i + 1, item.score)
                    }
                    currentMonthRanks = map
                }
            }

            if !computedClosedMonths.isEmpty {
                let nowSec = Int64(Date().timeIntervalSince1970)
                let saved = checkedLocalTransaction {
                    var delStmt: OpaquePointer?
                    var insStmt: OpaquePointer?
                    var metaStmt: OpaquePointer?
                    defer {
                        sqlite3_finalize(delStmt)
                        sqlite3_finalize(insStmt)
                        sqlite3_finalize(metaStmt)
                    }
                    guard sqlite3_prepare_v2(sqlite, "DELETE FROM historical_affinity_month_cache WHERE period=?1", -1, &delStmt, nil) == SQLITE_OK,
                          sqlite3_prepare_v2(sqlite, "INSERT INTO historical_affinity_month_cache (period,track_id,rank,score) VALUES (?1,?2,?3,?4)", -1, &insStmt, nil) == SQLITE_OK,
                          sqlite3_prepare_v2(sqlite, "INSERT OR REPLACE INTO historical_affinity_month_meta (period,fingerprint,row_count,rebuilt_at) VALUES (?1,?2,?3,?4)", -1, &metaStmt, nil) == SQLITE_OK else {
                        return false
                    }
                    for entry in computedClosedMonths {
                        sqlite3_reset(delStmt); sqlite3_clear_bindings(delStmt)
                        bind(entry.ym, at: 1, to: delStmt)
                        guard sqlite3_step(delStmt) == SQLITE_DONE else { return false }
                        for r in entry.rows {
                            sqlite3_reset(insStmt); sqlite3_clear_bindings(insStmt)
                            bind(entry.ym, at: 1, to: insStmt)
                            bind(r.trackId, at: 2, to: insStmt)
                            sqlite3_bind_int(insStmt, 3, Int32(r.rank))
                            sqlite3_bind_double(insStmt, 4, r.score)
                            guard sqlite3_step(insStmt) == SQLITE_DONE else { return false }
                        }
                        sqlite3_reset(metaStmt); sqlite3_clear_bindings(metaStmt)
                        bind(entry.ym, at: 1, to: metaStmt)
                        bind(expectedClosedFps[entry.ym] ?? "", at: 2, to: metaStmt)
                        sqlite3_bind_int(metaStmt, 3, Int32(entry.rows.count))
                        sqlite3_bind_int64(metaStmt, 4, nowSec)
                        guard sqlite3_step(metaStmt) == SQLITE_DONE else { return false }
                    }
                    return true
                }
                if saved {
                    affinityClosedFastStamp = (sqlite3_total_changes(sqlite), scalar("PRAGMA data_version"), endYm, lastfmFrom, erasSig)
                }
            }

            if needCurrentMonth {
                let postChanges = sqlite3_total_changes(sqlite)
                let postDataVersion = scalar("PRAGMA data_version")
                if localAffinityCurrentMonthCache.count >= 8 {
                    localAffinityCurrentMonthCache.removeAll(keepingCapacity: true)
                }
                localAffinityCurrentMonthCache[curCacheKey] = LocalAffinityCurrentMonthCacheEntry(
                    changes: postChanges, dataVersion: postDataVersion, ranks: currentMonthRanks
                )
            }
        }

        var history: [[String: Any]] = []
        if !closedEvalYms.isEmpty {
            let rows = queryRows("""
                SELECT period, rank, score FROM historical_affinity_month_cache
                WHERE track_id = ? AND period >= '2024-12' AND period < ?
                ORDER BY period ASC
            """, [trackID, endYm])
            history.reserveCapacity(rows.count + 1)
            for r in rows {
                guard let period = r["period"] as? String,
                      let rank = (r["rank"] as? NSNumber)?.intValue,
                      let score = (r["score"] as? NSNumber)?.doubleValue else { continue }
                history.append(["period": period, "rank": rank, "score": score])
            }
        }
        if let cur = currentMonthRanks[trackID] {
            history.append(["period": endYm, "rank": cur.rank, "score": cur.score])
        }

        let latest = history.last
        return [
            "schemaVersion": 2,
            "trackId": trackID,
            "asOf": asOf,
            "currentRank": latest?["rank"] ?? NSNull(),
            "currentScore": latest?["score"] ?? NSNull(),
            "history": history,
        ]
    }

    // MARK: - Local Insights, History, Memories & Bonus Dashboard (100% SQLite, 0 D1 reads)

    /// Reusable canonical play dedup CTE matching D1's native-over-lastfm deduplication.
    private func canonicalPlaysCTE(whereClause: String, includeIntent: Bool = false) -> String {
        let intentSelect = includeIntent
            ? ", pe.start_reason AS pe_start_reason, pe.source_position AS pe_source_position"
            : ""
        let intentJoin = includeIntent
            ? "LEFT JOIN play_events pe ON pe.event_id = p.play_id"
            : ""
        let intentAgg = includeIntent
            ? """
            , COALESCE(MAX(CASE WHEN o.deleted_at IS NULL THEN json_extract(o.raw_json, '$.start_reason') END), p.pe_start_reason) AS start_reason
            , COALESCE(MAX(CASE WHEN o.deleted_at IS NULL THEN json_extract(o.raw_json, '$.source_position') END), p.pe_source_position) AS source_position
            """
            : ""
        return """
        candidate_plays AS (
          SELECT p.play_id, p.server_id, p.track_id, p.title, p.artist, p.album,
                 p.play_date, p.played_at, p.completed_at, p.hour, p.minute
                 \(intentSelect)
          FROM plays p
          \(intentJoin)
          WHERE p.deleted_at IS NULL AND \(whereClause)
        ), observed AS MATERIALIZED (
          SELECT p.play_id, p.server_id, p.track_id, p.title, p.artist, p.album,
                 p.play_date, p.played_at, p.completed_at, p.hour, p.minute
                 \(intentAgg),
                 MAX(CASE WHEN o.source='native' AND o.deleted_at IS NULL THEN 1 ELSE 0 END) AS has_native,
                 MAX(CASE WHEN o.source='lastfm' AND o.deleted_at IS NULL THEN 1 ELSE 0 END) AS has_lastfm,
                 MAX(CASE WHEN o.deleted_at IS NULL THEN o.source END) AS any_source,
                 MAX(CASE WHEN o.deleted_at IS NULL THEN o.lastfm_uts END) AS lastfm_uts,
                 MAX(CASE WHEN o.source='native' AND o.deleted_at IS NULL THEN o.source_event_id END) AS native_event_id,
                 MAX(CASE WHEN o.source='native' AND o.deleted_at IS NULL THEN o.device END) AS native_device
          FROM candidate_plays p
          LEFT JOIN play_observations o ON o.play_id = p.play_id
          GROUP BY p.play_id
        ), canonical AS (
          SELECT o.*,
                 CASE WHEN o.has_native = 1 THEN 'native'
                      WHEN o.has_lastfm = 1 THEN 'lastfm'
                      ELSE COALESCE(o.any_source, 'native') END AS source
          FROM observed o
          WHERE NOT (o.has_lastfm = 1 AND o.has_native = 0 AND EXISTS (
            SELECT 1 FROM observed n
            WHERE n.has_native = 1 AND n.play_date = o.play_date
              AND ((n.lastfm_uts IS NOT NULL AND n.lastfm_uts = COALESCE(o.lastfm_uts, o.played_at))
                OR (lower(trim(n.artist)) = lower(trim(o.artist))
                    AND lower(trim(n.title)) = lower(trim(o.title))
                    AND ABS(COALESCE(n.played_at, n.completed_at) - COALESCE(o.lastfm_uts, o.played_at, o.completed_at)) <= 180))
          ))
        )
        """
    }

    /// 1. Raw SQLite input for /insights/lifecycle (evaluated by shared/song-lifecycle.ts on client).
    func localLifecycleData(asOf: String, entityId: String?) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil else { return ["asOf": asOf, "dailyRows": [], "effRows": []] }
            if let entityId, !entityId.isEmpty {
                let track = queryRows("""
                    SELECT id, title, COALESCE(album_artist, artist) AS artist, album, apple_pid,
                           duration_s, COALESCE(plays_to_12_2024, 0) AS plays_to_12_2024
                    FROM tracks WHERE id = ?
                """, [entityId]).first
                let dailyRows = queryRows("""
                    WITH \(canonicalPlaysCTE(whereClause: "p.track_id = ? AND p.play_date <= ?"))
                    SELECT play_date, COUNT(*) AS cnt
                    FROM canonical
                    GROUP BY play_date
                    ORDER BY play_date ASC
                """, [entityId, asOf])
                return ["asOf": asOf, "entityId": entityId, "track": track ?? NSNull(), "dailyRows": dailyRows]
            }

            let cutoff7d = affinityAddDays(asOf, -6)
            let cutoff15d = affinityAddDays(asOf, -14)
            let cutoff30d = affinityAddDays(asOf, -29)
            let cutoffPrev30d = affinityAddDays(asOf, -59)
            let cutoffMonth = "\(String(asOf.prefix(7)))-01"

            let dailyRows = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: "p.track_id IS NOT NULL AND p.play_date <= ?"))
                SELECT c.track_id, c.play_date, COUNT(*) AS cnt,
                       MAX(COALESCE(t.title, c.title)) AS title,
                       MAX(COALESCE(t.album_artist, t.artist, c.artist)) AS artist,
                       MAX(COALESCE(t.album, c.album)) AS album,
                       MAX(t.apple_pid) AS apple_pid,
                       MAX(COALESCE(t.duration_s, 0)) AS duration_s,
                       MAX(COALESCE(t.plays_to_12_2024, 0)) AS plays_to_12_2024
                FROM canonical c
                LEFT JOIN tracks t ON t.id = c.track_id
                GROUP BY c.track_id, c.play_date
                ORDER BY c.track_id ASC, c.play_date ASC
            """, [asOf])

            let effRows = queryRows("""
                WITH eff AS (
                  SELECT p.track_id, p.play_date, 1000 AS play_milli
                  FROM plays p
                  WHERE p.deleted_at IS NULL AND p.track_id IS NOT NULL AND p.play_date <= ?
                  UNION ALL
                  SELECT b.track_id, b.award_local_date AS play_date,
                         CASE WHEN r.enabled = 1 THEN b.bonus_milli_plays ELSE 0 END AS play_milli
                  FROM bonus_events b
                  JOIN bonus_rule_settings r ON r.rule_type = b.rule_type
                  WHERE b.revoked_at IS NULL AND b.track_id IS NOT NULL AND b.award_local_date <= ?
                )
                SELECT track_id,
                       SUM(CASE WHEN play_date >= ? THEN play_milli ELSE 0 END) / 1000.0 AS eff_7d,
                       SUM(CASE WHEN play_date >= ? THEN play_milli ELSE 0 END) / 1000.0 AS eff_15d,
                       SUM(CASE WHEN play_date >= ? THEN play_milli ELSE 0 END) / 1000.0 AS eff_30d,
                       SUM(CASE WHEN play_date >= ? AND play_date < ? THEN play_milli ELSE 0 END) / 1000.0 AS eff_prev30d,
                       SUM(CASE WHEN play_date >= ? THEN play_milli ELSE 0 END) / 1000.0 AS eff_month,
                       SUM(play_milli) / 1000.0 AS eff_all
                FROM eff
                GROUP BY track_id
            """, [asOf, asOf, cutoff7d, cutoff15d, cutoff30d, cutoffPrev30d, cutoff30d, cutoffMonth])

            return ["asOf": asOf, "dailyRows": dailyRows, "effRows": effRows]
        }
    }

    /// 2. /history/day
    func localDayPlays(date: String) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil else { return ["date": date, "rows": []] }
            let plays = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: "p.play_date = ?"))
                SELECT COALESCE(c.server_id, c.play_id) AS id, c.source, c.played_at, c.completed_at,
                       c.play_date, c.hour, c.minute, c.title, c.artist, c.album, c.track_id,
                       c.native_event_id, c.native_device,
                       t.title AS track_title, COALESCE(t.album_artist, t.artist) AS track_artist,
                       t.album AS track_album, t.duration_s, t.apple_pid
                FROM canonical c
                LEFT JOIN tracks t ON t.id = c.track_id
                ORDER BY CASE WHEN COALESCE(c.played_at, c.completed_at) IS NULL THEN 1 ELSE 0 END ASC,
                         COALESCE(c.played_at, c.completed_at) ASC, c.play_id ASC
            """, [date])
            let sleepRows = queryRows("""
                SELECT track_id, award_completed_at, evidence_json
                FROM bonus_events
                WHERE rule_type = 'sleep' AND award_local_date = ? AND revoked_at IS NULL
            """, [date])
            var sleepMatches: [(trackId: String, at: Int, mode: String)] = []
            for s in sleepRows {
                let tid = s["track_id"] as? String ?? ""
                let at = (s["award_completed_at"] as? NSNumber)?.intValue ?? 0
                var mode = "sleep"
                if let raw = s["evidence_json"] as? String,
                   let data = raw.data(using: .utf8),
                   let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    if (obj["sleepMode"] as? String) == "read" || (obj["mode"] as? String) == "read" {
                        mode = "read"
                    }
                }
                sleepMatches.append((tid, at, mode))
            }
            let rows: [[String: Any]] = plays.map { row in
                var out = row
                let ts = (row["completed_at"] as? NSNumber)?.intValue ?? (row["played_at"] as? NSNumber)?.intValue ?? 0
                let tid = row["track_id"] as? String ?? ""
                let matched = (!tid.isEmpty && ts > 0)
                    ? sleepMatches.first(where: { $0.trackId == tid && abs($0.at - ts) <= 600 })
                    : nil
                out["listening_context"] = matched?.mode ?? "normal"
                return out
            }
            return ["date": date, "rows": rows]
        }
    }

    /// 3. /insights/sessions (rangePlays)
    func localRangePlays(from: String, to: String, asOf: String) -> [String: Any] {
        localQueue.sync {
            let queryFrom = affinityAddDays(from, -1)
            let queryTo = affinityAddDays(to, 1)
            guard sqlite != nil else {
                return [
                    "schemaVersion": 1, "formulaVersion": "f73-sessions-v1", "asOf": asOf,
                    "timezone": "Asia/Ho_Chi_Minh",
                    "range": ["from": from, "to": to],
                    "queryRange": ["from": queryFrom, "to": queryTo],
                    "rows": [],
                ]
            }
            let plays = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: "p.play_date BETWEEN ? AND ?", includeIntent: true))
                SELECT COALESCE(c.server_id, c.play_id) AS id, c.server_id, c.source,
                       c.played_at, c.completed_at, c.play_date, c.hour, c.minute,
                       c.title, c.artist, c.album, c.track_id, c.native_event_id, c.native_device,
                       c.start_reason, c.source_position,
                       t.title AS track_title, COALESCE(t.album_artist, t.artist) AS track_artist,
                       t.album AS track_album, t.duration_s, t.apple_pid
                FROM canonical c
                LEFT JOIN tracks t ON t.id = c.track_id
                ORDER BY CASE WHEN COALESCE(c.played_at, c.completed_at) IS NULL THEN 1 ELSE 0 END ASC,
                         COALESCE(c.played_at, c.completed_at) ASC, c.play_id ASC
                LIMIT 50000
            """, [queryFrom, queryTo])

            let sleepSettings = queryRows("SELECT key, value FROM settings WHERE key LIKE 'sleep-play:v1:%'")
            var sleepModeByServerId: [String: String] = [:]
            for s in sleepSettings {
                guard let key = s["key"] as? String, key.hasPrefix("sleep-play:v1:"),
                      let raw = s["value"] as? String,
                      let data = raw.data(using: .utf8),
                      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
                if obj["revokedAt"] != nil && !(obj["revokedAt"] is NSNull) { continue }
                let pid = String(key.dropFirst("sleep-play:v1:".count))
                let rawMode = (obj["mode"] as? String) ?? "sleep"
                let mode = (rawMode == "read" || rawMode == "work") ? rawMode : "sleep"
                sleepModeByServerId[pid] = mode
            }

            let rows: [[String: Any]] = plays.map { row in
                var out = row
                let sidKey = (row["server_id"] as? NSNumber).map { String($0.int64Value) } ?? String(describing: row["id"] ?? "")
                out["listening_context"] = sleepModeByServerId[sidKey] ?? "normal"
                let sr = row["start_reason"] as? String ?? ""
                let sp = (row["source_position"] as? NSNumber)?.intValue ?? 0
                out["has_intent"] = (sr == "selected_play") || (sr == "selected_play_from_here" && sp > 0)
                return out
            }
            return [
                "schemaVersion": 1,
                "formulaVersion": "f73-sessions-v1",
                "asOf": asOf,
                "timezone": "Asia/Ho_Chi_Minh",
                "range": ["from": from, "to": to],
                "queryRange": ["from": queryFrom, "to": queryTo],
                "rows": rows,
            ]
        }
    }

    /// 4. /insights/calendar
    func localCalendarDays(
        from: String, to: String, asOf: String,
        mode: String?, q: String?, artist: String?, trackId: String?
    ) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil else {
                return ["schemaVersion": 1, "formulaVersion": "f83-calendar-v1", "asOf": asOf, "range": ["from": from, "to": to], "days": []]
            }
            let rawModes = (mode ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
                .filter { ["normal", "sleep", "read", "work"].contains($0) }
            let modeSet: Set<String>? = (!rawModes.isEmpty && rawModes.count < 4) ? Set(rawModes) : nil

            var whereParts: [String] = ["p.play_date BETWEEN ? AND ?"]
            var binds: [Any] = [from, to]
            if let trackId, !trackId.trimmingCharacters(in: .whitespaces).isEmpty {
                whereParts.append("p.track_id = ?")
                binds.append(trackId.trimmingCharacters(in: .whitespaces))
            }
            var postArtistFilter: String? = nil
            if let artist, !artist.trimmingCharacters(in: .whitespaces).isEmpty {
                postArtistFilter = artist.trimmingCharacters(in: .whitespaces).lowercased()
            }
            var postQFilter: String? = nil
            if let q, !q.trimmingCharacters(in: .whitespaces).isEmpty {
                postQFilter = q.trimmingCharacters(in: .whitespaces).lowercased()
            }

            let rows = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: whereParts.joined(separator: " AND ")))
                SELECT c.server_id, c.play_id, c.play_date, c.played_at, c.track_id,
                       COALESCE(t.title, c.title, '') AS title,
                       COALESCE(t.album_artist, t.artist, c.artist, '') AS artist,
                       COALESCE(t.album, c.album, '') AS album,
                       COALESCE(t.duration_s, 0) AS duration_s
                FROM canonical c
                LEFT JOIN tracks t ON t.id = c.track_id
                ORDER BY c.play_date ASC
            """, binds)

            var sleepModeByServerId: [String: String] = [:]
            if modeSet != nil {
                let sleepSettings = queryRows("SELECT key, value FROM settings WHERE key LIKE 'sleep-play:v1:%'")
                for s in sleepSettings {
                    guard let key = s["key"] as? String, key.hasPrefix("sleep-play:v1:"),
                          let raw = s["value"] as? String,
                          let data = raw.data(using: .utf8),
                          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
                    if obj["revokedAt"] != nil && !(obj["revokedAt"] is NSNull) { continue }
                    let pid = String(key.dropFirst("sleep-play:v1:".count))
                    let rawMode = (obj["mode"] as? String) ?? "sleep"
                    sleepModeByServerId[pid] = (rawMode == "read" || rawMode == "work") ? rawMode : "sleep"
                }
            }

            struct TrackAgg { var trackId: String?; var title: String; var artist: String; var cnt: Int; var lastTs: Int }
            struct DayAgg {
                var plays = 0
                var dur = 0
                var tracks: [String: TrackAgg] = [:]
            }
            var byDate: [String: DayAgg] = [:]
            for r in rows {
                guard let date = r["play_date"] as? String, !date.isEmpty else { continue }
                let title = r["title"] as? String ?? ""
                let art = r["artist"] as? String ?? ""
                let alb = r["album"] as? String ?? ""
                if let af = postArtistFilter, art.trimmingCharacters(in: .whitespaces).lowercased() != af { continue }
                if let qf = postQFilter {
                    if !title.lowercased().contains(qf) && !art.lowercased().contains(qf) && !alb.lowercased().contains(qf) { continue }
                }
                if let modeSet {
                    let sidKey = (r["server_id"] as? NSNumber).map { String($0.int64Value) } ?? ""
                    let ctx = sleepModeByServerId[sidKey] ?? "normal"
                    if !modeSet.contains(ctx) { continue }
                }
                var d = byDate[date] ?? DayAgg()
                d.plays += 1
                let durS = (r["duration_s"] as? NSNumber)?.intValue ?? 0
                if durS > 0 { d.dur += durS }
                let tid = (r["track_id"] as? String).flatMap { $0.isEmpty ? nil : $0 }
                let tkey = tid ?? "\(art.lowercased())\u{1f}\(title.lowercased())"
                let ts = (r["played_at"] as? NSNumber)?.intValue ?? 0
                var ta = d.tracks[tkey] ?? TrackAgg(trackId: tid, title: title, artist: art, cnt: 0, lastTs: 0)
                ta.cnt += 1
                if ts > ta.lastTs { ta.lastTs = ts }
                d.tracks[tkey] = ta
                byDate[date] = d
            }

            let days: [[String: Any]] = byDate.keys.sorted().map { date in
                let d = byDate[date]!
                let top = d.tracks.values.max { a, b in
                    if a.cnt != b.cnt { return a.cnt < b.cnt }
                    let aHas = a.trackId != nil ? 1 : 0
                    let bHas = b.trackId != nil ? 1 : 0
                    if aHas != bHas { return aHas < bHas }
                    return a.lastTs < b.lastTs
                }
                return [
                    "date": date,
                    "plays": d.plays,
                    "durationSeconds": d.dur,
                    "distinctTracks": d.tracks.count,
                    "topTrackId": top?.trackId ?? NSNull(),
                    "topTitle": top?.title ?? NSNull(),
                    "topArtist": top?.artist ?? NSNull(),
                ]
            }
            return [
                "schemaVersion": 1,
                "formulaVersion": "f83-calendar-v1",
                "asOf": asOf,
                "range": ["from": from, "to": to],
                "days": days,
            ]
        }
    }

    /// 5. Raw SQLite input for /insights/personal-records (evaluated by shared/personal-records.ts on client).
    func localPersonalRecordsData(asOf: String) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil else { return ["asOf": asOf, "snapshots": [], "albumCounts": [], "plays": []] }
            let sourceOrder = "CASE source WHEN 'r_at_song' THEN 0 WHEN 'computed' THEN 1 ELSE 2 END"
            let snapshots = queryRows("""
                WITH pref AS (
                  SELECT period, MIN(\(sourceOrder)) AS pr
                  FROM rank_snapshots
                  WHERE kind = 'song'
                  GROUP BY period
                )
                SELECT s.period, s.rank, s.entity_id, s.label,
                       COALESCE(t.title, s.label) AS title,
                       COALESCE(t.album_artist, t.artist, '') AS artist,
                       t.album,
                       COALESCE(t.duration_s, 0) AS duration_s,
                       t.year AS release_year,
                       substr(t.date_added, 1, 10) AS date_added
                FROM rank_snapshots s
                JOIN pref ON pref.period = s.period AND (\(sourceOrder)) = pref.pr
                LEFT JOIN tracks t ON t.id = s.entity_id
                WHERE s.kind = 'song' AND s.rank >= 1 AND s.rank <= 300
            """)
            let albumCounts = queryRows("""
                SELECT lower(trim(COALESCE(album_artist, artist))) || char(31) || lower(trim(album)) AS akey,
                       COUNT(*) AS cnt
                FROM tracks
                WHERE album IS NOT NULL AND trim(album) <> ''
                  AND COALESCE(album_artist, artist) IS NOT NULL
                  AND COALESCE(comments, '') NOT LIKE '%Archive%'
                GROUP BY akey
            """)
            let plays = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: "p.play_date IS NOT NULL AND p.play_date <= ?"))
                SELECT c.play_date, c.played_at, c.track_id,
                       COALESCE(t.title, c.title, '') AS title,
                       COALESCE(t.album_artist, t.artist, c.artist, '') AS artist,
                       COALESCE(t.album, c.album, '') AS album,
                       COALESCE(t.duration_s, 0) AS duration_s
                FROM canonical c
                LEFT JOIN tracks t ON t.id = c.track_id
                ORDER BY c.played_at ASC, c.play_id ASC
            """, [asOf])
            return ["asOf": asOf, "snapshots": snapshots, "albumCounts": albumCounts, "plays": plays]
        }
    }

    /// 6. Raw SQLite input for /bonus/dashboard (aggregated by shared/bonus-dashboard-math.ts on client).
    func localBonusDashboardData(from: String, to: String, asOf: String, lastfmFrom: String, trackId: String?) -> [String: Any] {
        localQueue.sync {
            let tf = (trackId ?? "").trimmingCharacters(in: .whitespaces)
            guard sqlite != nil else {
                return ["settings": [:], "rawRows": [], "bonusRows": [], "sleepRows": [], "inactivityRows": []]
            }
            let bonusSettings = bonusSettingsOnQueue()
            let ruleRows = queryRows("SELECT rule_type, enabled, config_json, config_version, updated_at FROM bonus_rule_settings ORDER BY rule_type")
            let settingsPayload: [String: Any] = [
                "sleep": bonusSettings["sleep"] ?? true,
                "inactivity": bonusSettings["inactivity"] ?? true,
                "rules": ruleRows,
            ]
            let rawRows = queryRows("""
                SELECT p.track_id trackId,
                  COALESCE(t.title, p.title) title,
                  COALESCE(t.album_artist, t.artist, p.artist) artist,
                  COALESCE(t.album, p.album, '') album,
                  t.apple_pid persistentId,
                  COALESCE(t.duration_s, 0) dur,
                  COALESCE(t.rank_weight_override, t.rank_weight_custom, t.rank_weight, 1) weight,
                  COUNT(*) plays
                FROM plays p LEFT JOIN tracks t ON t.id = p.track_id
                WHERE p.deleted_at IS NULL AND p.track_id IS NOT NULL
                  AND COALESCE(p.play_id, '') NOT LIKE 'apple-music:count:%'
                  AND p.play_date BETWEEN ? AND ?
                  AND (? = '' OR p.track_id = ?)
                GROUP BY p.track_id
            """, [from, to, tf, tf])

            let bonusRows = queryRows("""
                SELECT b.event_id eventId, b.track_id trackId, b.rule_type ruleType,
                  b.award_completed_at awardCompletedAt, b.award_local_date awardLocalDate,
                  b.bonus_milli_plays bonusMilliPlays, b.bonus_duration_ms bonusDurationMs,
                  b.evidence_json evidenceJson, b.revoked_at revokedAt, b.revoke_reason revokeReason,
                  r.enabled ruleEnabled,
                  t.title, COALESCE(t.album_artist, t.artist) artist, COALESCE(t.album, '') album,
                  t.apple_pid persistentId, COALESCE(t.duration_s, 0) dur,
                  COALESCE(t.rank_weight_override, t.rank_weight_custom, t.rank_weight, 1) weight
                FROM bonus_events b
                JOIN bonus_rule_settings r ON r.rule_type = b.rule_type
                JOIN tracks t ON t.id = b.track_id
                WHERE b.award_local_date BETWEEN ? AND ?
                  AND (? = '' OR b.track_id = ?)
                ORDER BY b.award_completed_at DESC, b.event_id DESC
            """, [from, to, tf, tf])

            let sleepRows = queryRows("""
                SELECT 'sleep-native:' || COALESCE(json_extract(s.value,'$.eventId'), CAST(p.server_id AS TEXT)) eventId,
                  p.track_id trackId, p.play_date awardLocalDate, COALESCE(p.completed_at, p.played_at) awardCompletedAt,
                  1000 - COALESCE(json_extract(s.value,'$.creditMilli'), 1000) deductionMilli,
                  (1000 - COALESCE(json_extract(s.value,'$.creditMilli'), 1000)) * COALESCE(t.duration_s, 0) deductionDurationMs,
                  1000 - (\(sleepCreditSQL("p"))) appliedMilli,
                  json_extract(s.value,'$.mode') sleepMode,
                  json_extract(s.value,'$.queueCount') queueCount,
                  json_extract(s.value,'$.sessionPosition') sessionPosition,
                  json_extract(s.value,'$.sessionId') sessionId,
                  json_extract(s.value,'$.revokedAt') revokedAt,
                  json_extract(s.value,'$.revokeReason') revokeReason,
                  t.title, COALESCE(t.album_artist, t.artist) artist, COALESCE(t.album, '') album,
                  t.apple_pid persistentId, COALESCE(t.duration_s, 0) dur,
                  COALESCE(t.rank_weight_override, t.rank_weight_custom, t.rank_weight, 1) weight
                FROM plays p
                JOIN tracks t ON t.id = p.track_id
                JOIN settings s ON s.key = 'sleep-play:v1:' || p.server_id
                WHERE p.deleted_at IS NULL AND p.server_id IS NOT NULL
                  AND p.play_date BETWEEN ? AND ?
                  AND (? = '' OR p.track_id = ?)
                ORDER BY awardCompletedAt DESC
            """, [from, to, tf, tf])

            let formula = allTimeFormula()
            let inactTrackFilter = tf.isEmpty ? "" : "AND id=?3"
            let inactSQL = """
                WITH RECURSIVE \(inactivityInputs(mode: "at", trackFilter: inactTrackFilter)),\(inactivityCTEs(formula))
                SELECT 'inactivity:v1:' || l.track_id || ':' || l.day eventId,
                  l.track_id trackId, l.day awardLocalDate,
                  CAST(strftime('%s', l.day || ' 00:00:00', '-7 hours') AS INTEGER) awardCompletedAt,
                  l.level,
                  COALESCE(json_extract(s.value,'$.amountMilli'), l.assessed_milli) deductionMilli,
                  l.amount_milli * CASE WHEN EXISTS(SELECT 1 FROM settings WHERE key='inactivity_enabled_v1' AND value='false') THEN 0 ELSE 1 END appliedMilli,
                  l.amount_milli * t.dur deductionDurationMs,
                  json_extract(s.value,'$.revokedAt') revokedAt,
                  json_extract(s.value,'$.reason') revokeReason,
                  tr.title, COALESCE(tr.album_artist, tr.artist) artist, COALESCE(tr.album, '') album,
                  tr.apple_pid persistentId, COALESCE(tr.duration_s, 0) dur, t.weight
                FROM decay_ledger l
                JOIN decay_tracks t USING(track_id)
                JOIN tracks tr ON tr.id = l.track_id
                LEFT JOIN settings s ON s.key = 'inactivity:v1:' || l.track_id || ':' || l.day
                WHERE l.seq > 0 AND l.day BETWEEN \(tf.isEmpty ? "?3 AND ?4" : "?4 AND ?5")
                  AND (l.assessed_milli > 0 OR s.key IS NOT NULL)
                ORDER BY l.day DESC, l.track_id
            """
            let inactBinds: [Any] = tf.isEmpty ? [asOf, lastfmFrom, from, to] : [asOf, lastfmFrom, tf, from, to]
            let inactivityRows = queryRows(inactSQL, inactBinds)

            return [
                "settings": settingsPayload,
                "rawRows": rawRows,
                "bonusRows": bonusRows,
                "sleepRows": sleepRows,
                "inactivityRows": inactivityRows,
            ]
        }
    }

    /// 7. /history/eras-input (single-pass monthly + weekly aggregates)
    func localErasInput(asOf: String) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil else { return ["asOf": asOf, "months": [], "weeks": []] }
            let who = "COALESCE(NULLIF(t.album_artist,''),NULLIF(t.artist,''),NULLIF(p.artist,''))"
            let weekSQL = "date(p.play_date, '-' || ((CAST(strftime('%w', p.play_date) AS INTEGER) + 6) % 7) || ' days')"
            let baseWhere = "p.deleted_at IS NULL AND p.play_date IS NOT NULL AND p.play_date <> '' AND p.play_date <= ?"

            let mDays = queryRows("SELECT substr(p.play_date,1,7) AS month, COUNT(DISTINCT p.play_date) AS activeDays, COUNT(*) AS totalPlays FROM plays p WHERE \(baseWhere) GROUP BY 1 ORDER BY 1 ASC", [asOf])
            let mArtists = queryRows("SELECT substr(p.play_date,1,7) AS month, \(who) AS artist, COUNT(*) AS plays, SUM(COALESCE(t.duration_s,0)) AS durationSeconds FROM plays p LEFT JOIN tracks t ON t.id=p.track_id WHERE \(baseWhere) GROUP BY 1,2 HAVING plays>0 ORDER BY 1 ASC, plays DESC", [asOf])
            let mAlbums = queryRows("SELECT substr(p.play_date,1,7) AS month, \(who) AS artist, t.album AS album, COUNT(*) AS plays, SUM(COALESCE(t.duration_s,0)) AS durationSeconds FROM plays p JOIN tracks t ON t.id=p.track_id WHERE \(baseWhere) AND t.album IS NOT NULL AND t.album<>'' GROUP BY 1,2,3 HAVING plays>=2 ORDER BY 1 ASC, plays DESC", [asOf])
            let mSongs = queryRows("SELECT substr(p.play_date,1,7) AS month, t.id AS trackId, t.title AS title, \(who) AS artist, COUNT(*) AS plays, SUM(COALESCE(t.duration_s,0)) AS durationSeconds FROM plays p JOIN tracks t ON t.id=p.track_id WHERE \(baseWhere) GROUP BY 1,2 HAVING plays>=2 ORDER BY 1 ASC, plays DESC", [asOf])

            let wDays = queryRows("SELECT \(weekSQL) AS week, MIN(p.play_date) AS startDate, MAX(p.play_date) AS endDate, COUNT(DISTINCT p.play_date) AS activeDays, COUNT(*) AS totalPlays FROM plays p WHERE \(baseWhere) GROUP BY 1 ORDER BY 1 ASC", [asOf])
            let wArtists = queryRows("SELECT \(weekSQL) AS week, \(who) AS artist, COUNT(*) AS plays, SUM(COALESCE(t.duration_s,0)) AS durationSeconds FROM plays p LEFT JOIN tracks t ON t.id=p.track_id WHERE \(baseWhere) GROUP BY 1,2 HAVING plays>0 ORDER BY 1 ASC, durationSeconds DESC, plays DESC", [asOf])
            let wAlbums = queryRows("SELECT \(weekSQL) AS week, \(who) AS artist, t.album AS album, COUNT(*) AS plays, SUM(COALESCE(t.duration_s,0)) AS durationSeconds FROM plays p JOIN tracks t ON t.id=p.track_id WHERE \(baseWhere) AND t.album IS NOT NULL AND t.album<>'' GROUP BY 1,2,3 HAVING plays>=1 ORDER BY 1 ASC, durationSeconds DESC, plays DESC", [asOf])
            let wSongs = queryRows("SELECT \(weekSQL) AS week, t.id AS trackId, t.title AS title, \(who) AS artist, COUNT(*) AS plays, SUM(COALESCE(t.duration_s,0)) AS durationSeconds FROM plays p JOIN tracks t ON t.id=p.track_id WHERE \(baseWhere) GROUP BY 1,2 HAVING plays>=1 ORDER BY 1 ASC, durationSeconds DESC, plays DESC", [asOf])
            let wHours = queryRows("SELECT \(weekSQL) AS week, p.hour AS hour, COUNT(*) AS plays FROM plays p WHERE \(baseWhere) AND p.hour IS NOT NULL AND p.hour BETWEEN 0 AND 23 GROUP BY 1,2 HAVING plays>0 ORDER BY 1 ASC, 2 ASC", [asOf])
            let wDates = queryRows("SELECT DISTINCT \(weekSQL) AS week, p.play_date AS playDate FROM plays p WHERE \(baseWhere) ORDER BY 1 ASC, 2 ASC", [asOf])

            var monthMap: [String: [String: Any]] = [:]
            func ensureMonth(_ ym: String) -> [String: Any] {
                monthMap[ym] ?? ["month": ym, "totalPlays": 0, "activeDays": 0, "durationSeconds": 0.0, "unknownArtistPlays": 0.0, "artists": [[String: Any]](), "albums": [[String: Any]](), "songs": [[String: Any]]()]
            }
            for r in mDays {
                guard let ym = r["month"] as? String, !ym.isEmpty else { continue }
                var m = ensureMonth(ym)
                m["activeDays"] = (r["activeDays"] as? NSNumber)?.intValue ?? 0
                m["totalPlays"] = (r["totalPlays"] as? NSNumber)?.doubleValue ?? 0
                monthMap[ym] = m
            }
            for r in mArtists {
                guard let ym = r["month"] as? String, !ym.isEmpty else { continue }
                var m = ensureMonth(ym)
                let plays = (r["plays"] as? NSNumber)?.doubleValue ?? 0
                let dur = (r["durationSeconds"] as? NSNumber)?.doubleValue ?? 0
                m["durationSeconds"] = ((m["durationSeconds"] as? Double) ?? 0) + dur
                if let a = r["artist"] as? String, !a.isEmpty {
                    var list = m["artists"] as? [[String: Any]] ?? []
                    list.append(["artist": a, "plays": plays, "durationSeconds": dur])
                    m["artists"] = list
                } else {
                    m["unknownArtistPlays"] = ((m["unknownArtistPlays"] as? Double) ?? 0) + plays
                }
                monthMap[ym] = m
            }
            for r in mAlbums {
                guard let ym = r["month"] as? String, let alb = r["album"] as? String, !alb.isEmpty else { continue }
                var m = ensureMonth(ym)
                var list = m["albums"] as? [[String: Any]] ?? []
                if list.count < 15 {
                    list.append(["artist": r["artist"] as? String ?? "", "album": alb, "plays": (r["plays"] as? NSNumber)?.doubleValue ?? 0, "durationSeconds": (r["durationSeconds"] as? NSNumber)?.doubleValue ?? 0])
                    m["albums"] = list
                    monthMap[ym] = m
                }
            }
            for r in mSongs {
                guard let ym = r["month"] as? String, let title = r["title"] as? String, !title.isEmpty else { continue }
                var m = ensureMonth(ym)
                var list = m["songs"] as? [[String: Any]] ?? []
                if list.count < 15 {
                    list.append(["trackId": r["trackId"] as? String ?? "", "title": title, "artist": r["artist"] as? String ?? "", "plays": (r["plays"] as? NSNumber)?.doubleValue ?? 0, "durationSeconds": (r["durationSeconds"] as? NSNumber)?.doubleValue ?? 0])
                    m["songs"] = list
                    monthMap[ym] = m
                }
            }
            let currentMonth = String(asOf.prefix(7))
            let months: [[String: Any]] = monthMap.keys.sorted().map { ym in
                var m = monthMap[ym]!
                m["provisional"] = (ym == currentMonth)
                return m
            }

            var weekMap: [String: [String: Any]] = [:]
            func ensureWeek(_ wk: String) -> [String: Any] {
                weekMap[wk] ?? ["week": wk, "startDate": wk, "endDate": wk, "totalPlays": 0.0, "activeDays": 0, "durationSeconds": 0.0, "unknownArtistPlays": 0.0, "artists": [[String: Any]](), "albums": [[String: Any]](), "songs": [[String: Any]](), "hours": [String: Double](), "activeDates": [String]()]
            }
            for r in wDays {
                guard let wk = r["week"] as? String, !wk.isEmpty else { continue }
                var w = ensureWeek(wk)
                w["startDate"] = r["startDate"] as? String ?? wk
                w["endDate"] = r["endDate"] as? String ?? wk
                w["activeDays"] = (r["activeDays"] as? NSNumber)?.intValue ?? 0
                w["totalPlays"] = (r["totalPlays"] as? NSNumber)?.doubleValue ?? 0
                weekMap[wk] = w
            }
            for r in wArtists {
                guard let wk = r["week"] as? String, !wk.isEmpty else { continue }
                var w = ensureWeek(wk)
                let plays = (r["plays"] as? NSNumber)?.doubleValue ?? 0
                let dur = (r["durationSeconds"] as? NSNumber)?.doubleValue ?? 0
                w["durationSeconds"] = ((w["durationSeconds"] as? Double) ?? 0) + dur
                if let a = r["artist"] as? String, !a.isEmpty {
                    var list = w["artists"] as? [[String: Any]] ?? []
                    list.append(["artist": a, "plays": plays, "durationSeconds": dur])
                    w["artists"] = list
                } else {
                    w["unknownArtistPlays"] = ((w["unknownArtistPlays"] as? Double) ?? 0) + plays
                }
                weekMap[wk] = w
            }
            for r in wAlbums {
                guard let wk = r["week"] as? String, let alb = r["album"] as? String, !alb.isEmpty else { continue }
                var w = ensureWeek(wk)
                var list = w["albums"] as? [[String: Any]] ?? []
                if list.count < 10 {
                    list.append(["artist": r["artist"] as? String ?? "", "album": alb, "plays": (r["plays"] as? NSNumber)?.doubleValue ?? 0, "durationSeconds": (r["durationSeconds"] as? NSNumber)?.doubleValue ?? 0])
                    w["albums"] = list
                    weekMap[wk] = w
                }
            }
            for r in wSongs {
                guard let wk = r["week"] as? String, let title = r["title"] as? String, !title.isEmpty else { continue }
                var w = ensureWeek(wk)
                var list = w["songs"] as? [[String: Any]] ?? []
                if list.count < 10 {
                    list.append(["trackId": r["trackId"] as? String ?? "", "title": title, "artist": r["artist"] as? String ?? "", "plays": (r["plays"] as? NSNumber)?.doubleValue ?? 0, "durationSeconds": (r["durationSeconds"] as? NSNumber)?.doubleValue ?? 0])
                    w["songs"] = list
                    weekMap[wk] = w
                }
            }
            for r in wHours {
                guard let wk = r["week"] as? String, let h = (r["hour"] as? NSNumber)?.intValue else { continue }
                var w = ensureWeek(wk)
                var hrs = w["hours"] as? [String: Double] ?? [:]
                hrs[String(h)] = (hrs[String(h)] ?? 0) + ((r["plays"] as? NSNumber)?.doubleValue ?? 0)
                w["hours"] = hrs
                weekMap[wk] = w
            }
            for r in wDates {
                guard let wk = r["week"] as? String, let d = r["playDate"] as? String else { continue }
                var w = ensureWeek(wk)
                var ds = w["activeDates"] as? [String] ?? []
                ds.append(d)
                w["activeDates"] = ds
                weekMap[wk] = w
            }
            let currentWeek = queryRows("SELECT date(?, '-' || ((CAST(strftime('%w', ?) AS INTEGER) + 6) % 7) || ' days') AS wk", [asOf, asOf]).first?["wk"] as? String ?? ""
            let weeks: [[String: Any]] = weekMap.keys.sorted().map { wk in
                var w = weekMap[wk]!
                w["provisional"] = (wk == currentWeek)
                return w
            }
            return ["asOf": asOf, "months": months, "weeks": weeks]
        }
    }

    /// 8. Raw SQLite input for /history/longevity-index
    func localLongevityData(asOf: String) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil else { return ["asOf": asOf, "days": [], "tracks": []] }
            let days = queryRows("""
                SELECT track_id AS trackId, play_date AS day, COUNT(*) AS plays
                FROM plays
                WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date IS NOT NULL AND play_date <> '' AND play_date <= ?
                GROUP BY track_id, play_date
                ORDER BY track_id ASC, play_date ASC
            """, [asOf])
            let tracks = queryRows("SELECT id, date_added, COALESCE(plays_to_12_2024, 0) AS plays_to_12_2024 FROM tracks")
            return ["asOf": asOf, "days": days, "tracks": tracks]
        }
    }

    /// 9. /memories/on-this-day
    func localOnThisDay(anchorDate: String, asOf: String, targetDates: [String]) -> [String: Any] {
        localQueue.sync {
            let cleaned = targetDates.filter { $0.count == 10 }
            guard sqlite != nil, !cleaned.isEmpty else {
                return [
                    "schemaVersion": 1, "formulaVersion": "f72-on-this-day-v1",
                    "asOf": asOf, "anchorDate": anchorDate, "targetDates": cleaned, "rows": [],
                ]
            }
            let placeholders = cleaned.map { _ in "?" }.joined(separator: ",")
            let plays = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: "p.play_date IN (\(placeholders))"))
                SELECT COALESCE(c.server_id, c.play_id) AS id, c.source, c.played_at, c.completed_at,
                       c.play_date, c.title, c.artist, c.album, c.track_id,
                       t.title AS track_title, COALESCE(t.album_artist, t.artist) AS track_artist,
                       t.album AS track_album, t.duration_s, t.apple_pid,
                       COALESCE(t.plays_to_12_2024, 0) AS plays_to_12_2024
                FROM canonical c
                LEFT JOIN tracks t ON t.id = c.track_id
                ORDER BY c.play_date DESC,
                         CASE WHEN COALESCE(c.played_at, c.completed_at) IS NULL THEN 1 ELSE 0 END ASC,
                         COALESCE(c.played_at, c.completed_at) ASC, c.play_id ASC
            """, cleaned)
            let firstDates = queryRows("""
                SELECT track_id, MIN(play_date) AS first_play_date
                FROM plays
                WHERE deleted_at IS NULL AND track_id IN (
                  SELECT DISTINCT track_id FROM plays WHERE deleted_at IS NULL AND play_date IN (\(placeholders)) AND track_id IS NOT NULL
                )
                GROUP BY track_id
            """, cleaned)
            var firstByTrack: [String: String] = [:]
            for r in firstDates {
                if let tid = r["track_id"] as? String, let fd = r["first_play_date"] as? String {
                    firstByTrack[tid] = fd
                }
            }
            let rows: [[String: Any]] = plays.map { row in
                var out = row
                if let tid = row["track_id"] as? String, let fd = firstByTrack[tid] {
                    out["first_play_date"] = fd
                } else {
                    out["first_play_date"] = NSNull()
                }
                return out
            }
            return [
                "schemaVersion": 1, "formulaVersion": "f72-on-this-day-v1",
                "asOf": asOf, "anchorDate": anchorDate, "targetDates": cleaned, "rows": rows,
            ]
        }
    }

    /// 10. /memories/on-this-month
    func localOnThisMonth(anchorYear: Int, month: Int, asOf: String) -> [String: Any] {
        localQueue.sync {
            let mm = String(format: "%02d", month)
            var targetMonths: [String] = []
            if anchorYear - 1 >= 2024 {
                for y in stride(from: anchorYear - 1, through: 2024, by: -1) {
                    let ym = "\(y)-\(mm)"
                    if ym >= "2024-04" { targetMonths.append(ym) }
                }
            }
            guard sqlite != nil, !targetMonths.isEmpty else {
                return ["schemaVersion": 1, "asOf": asOf, "anchorYear": anchorYear, "month": month, "months": []]
            }
            let ymCond = targetMonths.map { _ in "substr(p.play_date, 1, 7) = ?" }.joined(separator: " OR ")
            let rows = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: "(\(ymCond))"))
                SELECT c.play_date, substr(c.play_date, 1, 7) AS ym, c.track_id,
                       COALESCE(t.title, c.title, '') AS title,
                       COALESCE(t.album_artist, t.artist, c.artist, '') AS artist,
                       COALESCE(t.album, c.album) AS album,
                       t.apple_pid,
                       COALESCE(t.duration_s, 0) AS duration_s,
                       COALESCE(t.plays_to_12_2024, 0) AS plays_to_12_2024
                FROM canonical c
                LEFT JOIN tracks t ON t.id = c.track_id
            """, targetMonths)

            let firstYmRows = queryRows("""
                SELECT track_id, substr(MIN(play_date), 1, 7) AS first_ym
                FROM plays
                WHERE deleted_at IS NULL AND track_id IS NOT NULL
                GROUP BY track_id
            """)
            var firstYmByTrack: [String: String] = [:]
            for r in firstYmRows {
                if let tid = r["track_id"] as? String, let fy = r["first_ym"] as? String {
                    firstYmByTrack[tid] = fy
                }
            }

            struct ArtistStat { var name: String; var cnt = 0; var dur = 0 }
            struct TrackStat {
                var trackId: String?; var title: String; var artist: String; var album: String?
                var applePid: String?; var baseline = 0; var cnt = 0; var dur = 0
            }
            struct MonthBucket {
                var playCount = 0
                var activeDays: Set<String> = []
                var distinctTracks: Set<String> = []
                var dur = 0
                var artists: [String: ArtistStat] = [:]
                var tracks: [String: TrackStat] = [:]
            }
            var buckets: [String: MonthBucket] = [:]
            for r in rows {
                guard let ym = r["ym"] as? String, !ym.isEmpty else { continue }
                var b = buckets[ym] ?? MonthBucket()
                b.playCount += 1
                if let d = r["play_date"] as? String { b.activeDays.insert(d) }
                let durS = max(0, (r["duration_s"] as? NSNumber)?.intValue ?? 0)
                b.dur += durS
                let title = r["title"] as? String ?? ""
                let artist = r["artist"] as? String ?? ""
                let tid = (r["track_id"] as? String).flatMap { $0.isEmpty ? nil : $0 }
                let tkey = tid ?? "\(artist.lowercased())\u{1f}\(title.lowercased())"
                b.distinctTracks.insert(tkey)
                if !artist.isEmpty {
                    var a = b.artists[artist] ?? ArtistStat(name: artist)
                    a.cnt += 1; a.dur += durS
                    b.artists[artist] = a
                }
                var t = b.tracks[tkey] ?? TrackStat(
                    trackId: tid, title: title, artist: artist,
                    album: (r["album"] as? String).flatMap { $0.isEmpty ? nil : $0 },
                    applePid: (r["apple_pid"] as? String).flatMap { $0.isEmpty ? nil : $0 },
                    baseline: (r["plays_to_12_2024"] as? NSNumber)?.intValue ?? 0
                )
                t.cnt += 1; t.dur += durS
                b.tracks[tkey] = t
                buckets[ym] = b
            }

            let months: [[String: Any]] = buckets.keys.sorted(by: >).map { ym in
                let b = buckets[ym]!
                let yr = Int(ym.prefix(4)) ?? anchorYear
                let diff = max(1, anchorYear - yr)
                let topArtist = b.artists.values.max { a, c in
                    if a.cnt != c.cnt { return a.cnt < c.cnt }
                    if a.dur != c.dur { return a.dur < c.dur }
                    return a.name > c.name
                }
                let sortedTracks = b.tracks.values.sorted { a, c in
                    if a.cnt != c.cnt { return a.cnt > c.cnt }
                    if a.dur != c.dur { return a.dur > c.dur }
                    return (a.trackId ?? a.title) < (c.trackId ?? c.title)
                }.prefix(10).map { t -> [String: Any] in
                    let firstYm = t.trackId.flatMap { firstYmByTrack[$0] }
                    let firstTag: Any = (firstYm == ym) ? (t.baseline == 0 ? "first-listen" : "first-recorded") : NSNull()
                    return [
                        "trackId": t.trackId ?? NSNull(),
                        "title": t.title,
                        "artist": t.artist,
                        "album": t.album ?? NSNull(),
                        "persistentId": t.applePid ?? NSNull(),
                        "playCount": t.cnt,
                        "durationSeconds": t.dur,
                        "firstTag": firstTag,
                    ]
                }
                return [
                    "ym": ym, "year": yr, "month": month, "yearsAgo": diff, "label": "\(diff) năm trước",
                    "playCount": b.playCount, "activeDays": b.activeDays.count,
                    "distinctTracks": b.distinctTracks.count, "totalDurationSeconds": b.dur,
                    "topArtist": topArtist.map { ["name": $0.name, "playCount": $0.cnt, "durationSeconds": $0.dur] } ?? NSNull(),
                    "topTracks": Array(sortedTracks.prefix(3)),
                    "replayTracks": Array(sortedTracks),
                ]
            }
            return ["schemaVersion": 1, "asOf": asOf, "anchorYear": anchorYear, "month": month, "months": months]
        }
    }

    /// 11. Raw SQLite input for /memories/story (built by shared/music-story.ts on client).
    func localMusicStoryData(from: String, to: String, compareFrom: String, compareTo: String) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil else { return ["summary": [:], "artists": [], "compareArtists": [], "topTracks": [], "peakDay": NSNull(), "comeback": NSNull()] }
            let summary = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: "p.play_date >= ? AND p.play_date <= ?"))
                SELECT COUNT(*) AS plays,
                       SUM(COALESCE(t.duration_s, 0)) AS dur_s,
                       COUNT(DISTINCT c.play_date) AS active_days,
                       COUNT(DISTINCT COALESCE(c.track_id, lower(trim(c.artist)) || ':' || lower(trim(c.title)))) AS distinct_tracks,
                       COUNT(DISTINCT lower(trim(COALESCE(t.album_artist, t.artist, c.artist)))) AS distinct_artists
                FROM canonical c LEFT JOIN tracks t ON t.id = c.track_id
            """, [from, to]).first ?? [:]
            let artists = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: "p.play_date >= ? AND p.play_date <= ?"))
                SELECT COALESCE(t.album_artist, t.artist, c.artist) AS artist, COUNT(*) AS plays
                FROM canonical c LEFT JOIN tracks t ON t.id = c.track_id
                WHERE COALESCE(t.album_artist, t.artist, c.artist) IS NOT NULL
                GROUP BY COALESCE(t.album_artist, t.artist, c.artist)
                ORDER BY plays DESC, artist ASC
                LIMIT 50
            """, [from, to])
            let compareArtists = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: "p.play_date >= ? AND p.play_date <= ?"))
                SELECT COALESCE(t.album_artist, t.artist, c.artist) AS artist, COUNT(*) AS plays
                FROM canonical c LEFT JOIN tracks t ON t.id = c.track_id
                WHERE COALESCE(t.album_artist, t.artist, c.artist) IS NOT NULL
                GROUP BY COALESCE(t.album_artist, t.artist, c.artist)
            """, [compareFrom, compareTo])
            let topTracks = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: "p.play_date >= ? AND p.play_date <= ? AND p.track_id IS NOT NULL"))
                SELECT c.track_id, COALESCE(t.title, c.title) AS title,
                       COALESCE(t.album_artist, t.artist, c.artist) AS artist, COUNT(*) AS plays
                FROM canonical c LEFT JOIN tracks t ON t.id = c.track_id
                GROUP BY c.track_id
                ORDER BY plays DESC, title ASC
                LIMIT 5
            """, [from, to])
            let peakDay = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: "p.play_date >= ? AND p.play_date <= ?"))
                SELECT play_date AS date, COUNT(*) AS plays
                FROM canonical
                GROUP BY play_date
                ORDER BY plays DESC, play_date DESC
                LIMIT 1
            """, [from, to]).first
            let comeback = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: "p.play_date >= ? AND p.play_date <= ? AND p.track_id IS NOT NULL")),
                cur AS (
                  SELECT track_id, MIN(play_date) AS first_in_period FROM canonical GROUP BY track_id
                ),
                prior AS (
                  SELECT track_id, MAX(play_date) AS last_before FROM plays
                  WHERE deleted_at IS NULL AND play_date < ? AND track_id IS NOT NULL GROUP BY track_id
                )
                SELECT c.track_id, t.title, COALESCE(t.album_artist, t.artist) AS artist,
                       c.first_in_period AS play_date,
                       CAST(julianday(c.first_in_period) - julianday(pr.last_before) AS INTEGER) AS gap_days
                FROM cur c
                JOIN prior pr ON pr.track_id = c.track_id
                JOIN tracks t ON t.id = c.track_id
                WHERE julianday(c.first_in_period) - julianday(pr.last_before) >= 180
                ORDER BY gap_days DESC, c.first_in_period DESC
                LIMIT 1
            """, [from, to, from]).first
            let rev = scalar("SELECT CAST(COALESCE((SELECT value FROM local_sync_state WHERE key='cursor'), '0') AS INTEGER)")
            return [
                "summary": summary, "artists": artists, "compareArtists": compareArtists,
                "topTracks": topTracks, "peakDay": peakDay ?? NSNull(), "comeback": comeback ?? NSNull(),
                "revision": String(rev),
            ]
        }
    }

    /// 12. /insights/simulator-input
    func localSimulatorInput(mode: String, asOf: String, lastfmFrom: String) -> [String: Any] {
        let chartRows = localAllTime(asOf: asOf, lastfmFrom: lastfmFrom, mode: mode, limit: 10_000)
        return localQueue.sync {
            guard sqlite != nil else { return ["mode": mode, "asOf": asOf, "revision": 0, "availableRules": [], "tracks": []] }
            let bonusRows = mode == "at"
                ? queryRows("SELECT track_id, rule_type AS rule_id, SUM(bonus_milli_plays) / 1000.0 AS bonus_plays FROM bonus_events WHERE revoked_at IS NULL AND award_local_date <= ? AND award_local_date >= ? GROUP BY track_id, rule_type", [asOf, lastfmFrom])
                : queryRows("SELECT track_id, rule_type AS rule_id, SUM(bonus_milli_plays) / 1000.0 AS bonus_plays FROM bonus_events WHERE revoked_at IS NULL AND award_local_date <= ? GROUP BY track_id, rule_type", [asOf])
            let lastPlayedRows = queryRows("SELECT track_id, MAX(play_date) AS last_play_date FROM plays WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date <= ? GROUP BY track_id", [asOf])
            let formula = allTimeFormula()
            let rev = scalar("SELECT CAST(COALESCE((SELECT value FROM local_sync_state WHERE key='cursor'), '0') AS INTEGER)")

            var bonusByTrack: [String: [String: Double]] = [:]
            var availableRules: Set<String> = []
            for r in bonusRows {
                guard let tid = r["track_id"] as? String, let rid = r["rule_id"] as? String else { continue }
                let v = (r["bonus_plays"] as? NSNumber)?.doubleValue ?? 0
                if v > 0 {
                    availableRules.insert(rid)
                    var m = bonusByTrack[tid] ?? [:]
                    m[rid] = (m[rid] ?? 0) + v
                    bonusByTrack[tid] = m
                }
            }
            var lastPlayedMap: [String: String] = [:]
            for r in lastPlayedRows {
                if let tid = r["track_id"] as? String, let lp = r["last_play_date"] as? String {
                    lastPlayedMap[tid] = lp
                }
            }
            let asOfDay = affinityDayNumber(asOf)
            let tracks: [[String: Any]] = chartRows.map { r in
                let tid = r["track_id"] as? String ?? ""
                let rawPlays = (r["rawPlays"] as? NSNumber)?.doubleValue ?? (r["plays"] as? NSNumber)?.doubleValue ?? 0
                let rawDurMs = (r["rawDurationMs"] as? NSNumber)?.doubleValue ?? 0
                let durSec = (rawPlays > 0 && rawDurMs > 0) ? Int((rawDurMs / rawPlays / 1000.0).rounded()) : 0
                let daysSince: Any = lastPlayedMap[tid].flatMap { lp in
                    guard let a = asOfDay, let b = affinityDayNumber(lp) else { return nil }
                    return max(0, a - b)
                } ?? NSNull()
                return [
                    "trackId": tid,
                    "title": r["title"] as? String ?? "",
                    "artist": r["artist"] as? String ?? "",
                    "durationSeconds": durSec,
                    "officialRank": (r["rank"] as? NSNumber)?.intValue ?? 0,
                    "rawPlays": rawPlays,
                    "bonusPlays": (r["bonusPlays"] as? NSNumber)?.doubleValue ?? 0,
                    "bonusByRule": bonusByTrack[tid] ?? [:],
                    "inactivityPlays": (r["inactivityPlays"] as? NSNumber)?.doubleValue ?? 0,
                    "sleepPlays": (r["sleepPlays"] as? NSNumber)?.doubleValue ?? 0,
                    "rankWeight": (r["rank_weight"] as? NSNumber)?.doubleValue ?? 1.0,
                    "rawDurationMs": rawDurMs,
                    "bonusDurationMs": (r["bonusDurationMs"] as? NSNumber)?.doubleValue ?? 0,
                    "inactivityDurationMs": (r["inactivityDurationMs"] as? NSNumber)?.doubleValue ?? 0,
                    "sleepDurationMs": (r["sleepDurationMs"] as? NSNumber)?.doubleValue ?? 0,
                    "effectiveLogMs": (r["effectiveDurationMs"] as? NSNumber)?.doubleValue ?? 0,
                    "sleepLogMs": (r["sleepDurationMs"] as? NSNumber)?.doubleValue ?? 0,
                    "daysSinceLastPlay": daysSince,
                ]
            }
            let formulaDict: [String: Any] = [
                "shortMinutes": formula.shortMinutes,
                "eligibilityPlays": formula.eligibility,
                "shortLevelStepPlays": formula.shortLevelStepPlays,
                "longLevelStepMinutes": formula.longLevelStep,
                "shortLevel12": formula.shortLevel12,
                "shortLevel15": formula.shortLevel15,
                "shortLevel20": formula.shortLevel20,
                "longLevel12": formula.longLevel12,
                "longLevel15": formula.longLevel15,
                "longLevel20": formula.longLevel20,
                "scoreBase": formula.scoreBase,
            ]
            return [
                "mode": mode, "asOf": asOf, "revision": rev, "formula": formulaDict,
                "availableRules": availableRules.sorted(), "tracks": tracks,
            ]
        }
    }

    /// 13. /insights/world-map
    func localWorldMap(from: String?, to: String?) -> [String: Any] {
        localQueue.sync {
            let cleanFrom = (from ?? "").trimmingCharacters(in: .whitespaces)
            let cleanTo = (to ?? "").trimmingCharacters(in: .whitespaces)
            let bounded = !cleanFrom.isEmpty && !cleanTo.isEmpty
            guard sqlite != nil else {
                return ["from": NSNull(), "to": NSNull(), "artists": [], "countryState": ["version": 1, "byArtist": [:]]]
            }
            let rows: [[String: Any]]
            if bounded {
                rows = queryRows("""
                    WITH \(canonicalPlaysCTE(whereClause: "p.play_date >= ? AND p.play_date <= ?"))
                    SELECT COALESCE(t.album_artist, t.artist, c.artist) AS artist,
                           COUNT(*) AS plays,
                           SUM(COALESCE(t.duration_s, 0)) AS duration_s,
                           COUNT(DISTINCT COALESCE(c.track_id, COALESCE(t.album_artist, t.artist, c.artist))) AS track_count,
                           COUNT(DISTINCT CASE WHEN COALESCE(t.my_rating, 0) >= 90 AND c.track_id IS NOT NULL THEN c.track_id END) AS five_star_count
                    FROM canonical c LEFT JOIN tracks t ON t.id = c.track_id
                    WHERE COALESCE(t.album_artist, t.artist, c.artist) IS NOT NULL
                      AND trim(COALESCE(t.album_artist, t.artist, c.artist)) <> ''
                    GROUP BY 1
                    ORDER BY plays DESC, artist ASC
                """, [cleanFrom, cleanTo])
            } else {
                rows = queryRows("""
                    WITH \(canonicalPlaysCTE(whereClause: "1=1")),
                    logged AS (
                      SELECT COALESCE(t.album_artist, t.artist, c.artist) AS artist,
                             COUNT(*) AS logged_plays,
                             SUM(COALESCE(t.duration_s, 0)) AS logged_dur
                      FROM canonical c LEFT JOIN tracks t ON t.id = c.track_id
                      WHERE COALESCE(t.album_artist, t.artist, c.artist) IS NOT NULL
                        AND trim(COALESCE(t.album_artist, t.artist, c.artist)) <> ''
                      GROUP BY 1
                    ),
                    lib AS (
                      SELECT COALESCE(album_artist, artist) AS artist,
                             SUM(COALESCE(plays_to_12_2024, 0)) AS base_plays,
                             SUM(COALESCE(plays_to_12_2024, 0) * COALESCE(duration_s, 0)) AS base_dur,
                             COUNT(*) AS track_count,
                             SUM(CASE WHEN COALESCE(my_rating, 0) >= 90 THEN 1 ELSE 0 END) AS five_star_count
                      FROM tracks
                      WHERE COALESCE(album_artist, artist) IS NOT NULL AND trim(COALESCE(album_artist, artist)) <> ''
                      GROUP BY COALESCE(album_artist, artist)
                    )
                    SELECT COALESCE(lib.artist, logged.artist) AS artist,
                           COALESCE(lib.base_plays, 0) + COALESCE(logged.logged_plays, 0) AS plays,
                           COALESCE(lib.base_dur, 0) + COALESCE(logged.logged_dur, 0) AS duration_s,
                           COALESCE(lib.track_count, 1) AS track_count,
                           COALESCE(lib.five_star_count, 0) AS five_star_count
                    FROM lib
                    LEFT JOIN logged ON logged.artist = lib.artist
                    WHERE COALESCE(lib.base_plays, 0) + COALESCE(logged.logged_plays, 0) > 0
                    ORDER BY plays DESC, artist ASC
                """)
            }
            var countryState: [String: Any] = ["version": 1, "byArtist": [:]]
            if let raw = queryRows("SELECT value FROM settings WHERE key = 'artist-countries:v1'").first?["value"] as? String,
               let data = raw.data(using: .utf8),
               let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                countryState = obj
            }
            let artists: [[String: Any]] = rows.map { r in
                [
                    "artist": (r["artist"] as? String ?? "").trimmingCharacters(in: .whitespaces),
                    "plays": (r["plays"] as? NSNumber)?.intValue ?? 0,
                    "durationSeconds": (r["duration_s"] as? NSNumber)?.intValue ?? 0,
                    "trackCount": (r["track_count"] as? NSNumber)?.intValue ?? 0,
                    "fiveStarCount": (r["five_star_count"] as? NSNumber)?.intValue ?? 0,
                ]
            }
            return [
                "from": bounded ? cleanFrom : NSNull(),
                "to": bounded ? cleanTo : NSNull(),
                "artists": artists,
                "countryState": countryState,
            ]
        }
    }

    /// 14. /history/track-hours
    func localTrackHours(asOf: String, lastfmFrom: String) -> [String: Any] {
        localQueue.sync {
            guard sqlite != nil else { return ["from": lastfmFrom, "asOf": asOf, "rows": []] }
            let raw = queryRows("""
                WITH \(canonicalPlaysCTE(whereClause: "p.track_id IS NOT NULL AND p.hour IS NOT NULL AND p.hour BETWEEN 0 AND 23 AND p.play_date BETWEEN ? AND ?"))
                SELECT track_id AS tid, hour, COUNT(*) AS plays
                FROM canonical
                GROUP BY 1, 2
            """, [lastfmFrom, asOf])
            let rows: [[Any]] = raw.compactMap { r in
                guard let tid = r["tid"] as? String,
                      let hr = (r["hour"] as? NSNumber)?.intValue,
                      let p = (r["plays"] as? NSNumber)?.intValue else { return nil }
                return [tid, hr, p]
            }
            return ["from": lastfmFrom, "asOf": asOf, "rows": rows]
        }
    }

    func localArtistHistory(asOf: String, lastfmFrom: String, months: Int, top: Int) -> [String: Any] {
        let rankExclusions = localQueue.sync { artistRankExclusions() }
        let boundedMonths = max(1, min(60, months))
        let boundedTop = max(1, min(300, top))
        func previousMonth(_ ym: String) -> String {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(secondsFromGMT: 0)!
            let formatter = DateFormatter()
            formatter.calendar = calendar; formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone(secondsFromGMT: 0); formatter.dateFormat = "yyyy-MM-dd"
            guard let date = formatter.date(from: "\(ym)-01"),
                  let previous = calendar.date(byAdding: .month, value: -1, to: date) else { return ym }
            return String(formatter.string(from: previous).prefix(7))
        }
        func monthLabel(_ ym: String) -> String { "T\(ym.suffix(2))/\(ym.dropFirst(2).prefix(2))" }
        func yearMonth(_ label: String) -> String { "20\(label.dropFirst(4).prefix(2))-\(label.dropFirst().prefix(2))" }

        var periods: [String] = []
        var ym = String(asOf.prefix(7))
        for _ in 0...boundedMonths {
            if ym < String(lastfmFrom.prefix(7)) { break }
            periods.insert(ym, at: 0)
            ym = previousMonth(ym)
        }
        guard !periods.isEmpty else { return ["asOf": asOf, "periods": [], "rising": [], "rows": []] }
        let base: (baseline: [[String: Any]], since: [[String: Any]], legacy: [[String: Any]]) = localQueue.sync {
            let baseline = queryRows("""
                SELECT COALESCE(album_artist,artist) artist,
                  SUM(COALESCE(duration_s,0)*plays_to_12_2024)/3600.0 hours FROM tracks GROUP BY 1
            """)
            let since = queryRows("""
                SELECT COALESCE(t.album_artist,t.artist) artist,substr(p.play_date,1,7) month,
                  SUM(COALESCE(t.duration_s,0))/3600.0 hours,COUNT(*) plays
                FROM plays p JOIN tracks t ON t.id=p.track_id
                WHERE p.deleted_at IS NULL AND p.play_date BETWEEN ? AND ? GROUP BY 1,2
            """, [lastfmFrom, asOf])
            let legacy = queryRows("""
                SELECT label artist,period month,rank FROM rank_snapshots
                WHERE kind='artist' AND source='artists_rank_old_at' AND rank>0 AND label IS NOT NULL
            """)
            return (baseline, since, legacy)
        }

        var cumulative: [String: Double] = [:]
        for row in base.baseline {
            guard let artist = row["artist"] as? String, !artist.isEmpty else { continue }
            cumulative[artist] = (row["hours"] as? NSNumber)?.doubleValue ?? 0
        }
        var byMonth: [String: [[String: Any]]] = [:]
        for row in base.since {
            guard let artist = row["artist"] as? String, !artist.isEmpty,
                  let month = row["month"] as? String else { continue }
            byMonth[month, default: []].append(row)
        }
        for (month, rows) in byMonth where month < periods[0] {
            for row in rows {
                guard let artist = row["artist"] as? String else { continue }
                cumulative[artist, default: 0] += (row["hours"] as? NSNumber)?.doubleValue ?? 0
            }
        }

        typealias RankValue = (rank: Int, hours: Double)
        typealias MonthValue = (plays: Int, hours: Double, rank: Int)
        typealias Snapshot = (label: String, ranks: [String: RankValue], sorted: [(artist: String, hours: Double)], month: [String: MonthValue])
        var snapshots: [Snapshot] = []
        for period in periods {
            for row in byMonth[period] ?? [] {
                guard let artist = row["artist"] as? String else { continue }
                cumulative[artist, default: 0] += (row["hours"] as? NSNumber)?.doubleValue ?? 0
            }
            let sorted = cumulative.filter { $0.value > 0 && !rankExclusions.contains($0.key.lowercased()) }.map { (artist: $0.key, hours: $0.value) }
                .sorted { lhs, rhs in
                    if lhs.hours != rhs.hours { return lhs.hours > rhs.hours }
                    return lhs.artist < rhs.artist
                }
            var ranks: [String: RankValue] = [:]
            for (index, entry) in sorted.enumerated() {
                let rank: Int
                if index > 0, abs(sorted[index - 1].hours - entry.hours) < 1e-9 {
                    rank = ranks[sorted[index - 1].artist]!.rank
                } else { rank = index + 1 }
                ranks[entry.artist] = (rank, (entry.hours * 10).rounded() / 10)
            }
            let inMonth = (byMonth[period] ?? []).compactMap { row -> (artist: String, plays: Int, hours: Double)? in
                guard let artist = row["artist"] as? String, !rankExclusions.contains(artist.lowercased()) else { return nil }
                return (artist, (row["plays"] as? NSNumber)?.intValue ?? 0, (row["hours"] as? NSNumber)?.doubleValue ?? 0)
            }.sorted { lhs, rhs in
                if lhs.hours != rhs.hours { return lhs.hours > rhs.hours }
                return lhs.artist < rhs.artist
            }
            var monthValues: [String: MonthValue] = [:]
            for (index, entry) in inMonth.enumerated() {
                let rank: Int
                if index > 0, abs(inMonth[index - 1].hours - entry.hours) < 1e-9 {
                    rank = monthValues[inMonth[index - 1].artist]!.rank
                } else { rank = index + 1 }
                monthValues[entry.artist] = (entry.plays, (entry.hours * 10).rounded() / 10, rank)
            }
            snapshots.append((monthLabel(period), ranks, sorted, monthValues))
        }
        guard let now = snapshots.last else { return ["asOf": asOf, "periods": [], "rising": [], "rows": []] }
        let previous = snapshots.dropLast().last

        var rising: [[String: Any]] = []
        let startIndex = max(0, snapshots.count - 2)
        for index in startIndex..<snapshots.count {
            let current = snapshots[index]
            let before = index > 0 ? snapshots[index - 1] : nil
            var rows: [[String: Any]] = []
            for entry in current.sorted.prefix(boundedTop) {
                guard let value = current.ranks[entry.artist], let old = before?.ranks[entry.artist]?.rank,
                      old > value.rank else { continue }
                let month = current.month[entry.artist]
                rows.append([
                    "artist": entry.artist, "rank": value.rank, "previous": old, "rise": old - value.rank,
                    "monthPlays": month?.plays ?? 0, "monthHours": month?.hours ?? 0,
                    "monthRank": month?.rank ?? NSNull(),
                ])
            }
            rows.sort {
                let leftRise = ($0["rise"] as? NSNumber)?.intValue ?? 0
                let rightRise = ($1["rise"] as? NSNumber)?.intValue ?? 0
                if leftRise != rightRise { return leftRise > rightRise }
                return (($0["rank"] as? NSNumber)?.intValue ?? 0) < (($1["rank"] as? NSNumber)?.intValue ?? 0)
            }
            rising.append(["period": current.label, "rows": rows])
        }
        rising.reverse()

        var start = String(asOf.prefix(7))
        if boundedMonths > 1 { for _ in 1..<boundedMonths { start = previousMonth(start) } }
        let shown = snapshots.filter { yearMonth($0.label) >= start }
        var historical: [String: [String: Int]] = [:]
        for row in base.legacy {
            guard let period = row["month"] as? String, let artist = row["artist"] as? String,
                  let rank = (row["rank"] as? NSNumber)?.intValue else { continue }
            let legacyMonth = yearMonth(period)
            if legacyMonth < start || legacyMonth >= String(lastfmFrom.prefix(7)) || legacyMonth > String(asOf.prefix(7)) { continue }
            historical[period, default: [:]][artist] = min(historical[period]?[artist] ?? Int.max, rank)
        }
        let oldPeriods = historical.keys.sorted { yearMonth($0) < yearMonth($1) }
        let outputPeriods = oldPeriods + shown.map(\.label)
        let rows: [[String: Any]] = now.sorted.prefix(boundedTop).compactMap { entry in
            guard let current = now.ranks[entry.artist] else { return nil }
            let old = previous?.ranks[entry.artist]?.rank
            let oldHistory: [[String: Any]] = oldPeriods.map { period in
                ["period": period, "rank": historical[period]?[entry.artist] ?? NSNull(),
                 "monthPlays": NSNull(), "monthHours": NSNull(), "monthRank": NSNull()]
            }
            let currentHistory: [[String: Any]] = shown.map { snapshot in
                let value = snapshot.ranks[entry.artist]
                let month = snapshot.month[entry.artist]
                return [
                    "period": snapshot.label, "rank": value?.rank ?? NSNull(),
                    "monthPlays": month?.plays ?? 0, "monthHours": month?.hours ?? 0,
                    "monthRank": month?.rank ?? NSNull(),
                ]
            }
            return [
                "rank": current.rank, "artist": entry.artist, "hours": current.hours,
                "previous": old ?? NSNull(), "rise": old.map { $0 - current.rank } ?? NSNull(),
                "history": oldHistory + currentHistory,
            ]
        }
        return ["asOf": asOf, "periods": outputPeriods, "rising": rising, "rows": rows]
    }

    private func localRating(trackID: String, asOf: String, lastfmFrom: String) -> [String: Any]? {
        localRatingRows(asOf: asOf, lastfmFrom: lastfmFrom, trackID: trackID).first
    }

    private func localRatingRows(asOf: String, lastfmFrom: String, trackID: String? = nil) -> [[String: Any]] {
        func tiers(_ value: String, _ steps: [(Int, Int)]) -> String {
            "CASE " + steps.map { "WHEN \(value)>=\($0.0) THEN \($0.1)" }.joined(separator: " ") + " ELSE 0 END"
        }
        let shortOld = tiers("pc", [(240,10),(220,9),(200,8),(180,7),(150,6),(100,5),(70,4),(50,3),(30,2),(10,1)])
        let shortMid = tiers("pc", [(150,7),(100,6),(80,5),(60,4),(40,3),(20,2),(10,1)])
        let shortNew = tiers("pc", [(50,4),(30,3),(20,2),(10,1)])
        let longOld = tiers("h", [(24,10),(22,9),(20,8),(18,7),(15,6),(10,5),(7,4),(5,3),(3,2),(1,1)])
        let longMid = tiers("h", [(15,7),(10,6),(8,5),(6,4),(4,3),(2,2),(1,1)])
        let longNew = tiers("h", [(5,4),(3,3),(2,2),(1,1)])
        // Legacy `rating` (/10) is an audit value based only on the Apple
        // baseline plus canonical plays. Bonus contributions affect effective
        // ranks and automatic stars, but must not move this historical tier.
        let rawShortOld = tiers("raw_pc", [(240,10),(220,9),(200,8),(180,7),(150,6),(100,5),(70,4),(50,3),(30,2),(10,1)])
        let rawShortMid = tiers("raw_pc", [(150,7),(100,6),(80,5),(60,4),(40,3),(20,2),(10,1)])
        let rawShortNew = tiers("raw_pc", [(50,4),(30,3),(20,2),(10,1)])
        let rawLongOld = tiers("raw_h", [(24,10),(22,9),(20,8),(18,7),(15,6),(10,5),(7,4),(5,3),(3,2),(1,1)])
        let rawLongMid = tiers("raw_h", [(15,7),(10,6),(8,5),(6,4),(4,3),(2,2),(1,1)])
        let rawLongNew = tiers("raw_h", [(5,4),(3,3),(2,2),(1,1)])
        let autoShortOld = tiers("star_pc", [(100,5),(78,4),(50,3),(30,2),(10,1)])
        let autoShortMid = tiers("star_pc", [(80,5),(60,4),(40,3),(20,2),(10,1)])
        let autoShortNew = tiers("star_pc", [(50,4),(30,3),(20,2),(10,1)])
        let autoShortBest = tiers("star_pc", [(120,5),(90,4),(60,3),(40,2),(20,1)])
        let autoLongOld = tiers("star_h", [(10,5),(7,4),(5,3),(3,2),(1,1)])
        let autoLongMid = tiers("star_h", [(8,5),(6,4),(4,3),(2,2),(1,1)])
        let autoLongNew = tiers("star_h", [(5,4),(3,3),(2,2),(1,1)])
        let autoLongBest = tiers("star_h", [(12,5),(9,4),(6,3),(4,2),(2,1)])
        let trackFilter = trackID == nil ? "" : " WHERE t.id=?3"
        let rows = queryRows("""
            WITH latest AS (SELECT track_id,MAX(played_at) lastPlayedAt FROM plays WHERE deleted_at IS NULL AND play_date<=?1 GROUP BY track_id), c AS (
              SELECT p.track_id,COUNT(*) n FROM plays p JOIN tracks cutoff ON cutoff.id=p.track_id
              WHERE p.deleted_at IS NULL AND p.track_id IS NOT NULL AND p.play_date>=?2 AND p.play_date<=?1
                AND (cutoff.stop_rating_at IS NULL OR p.play_date<substr(cutoff.stop_rating_at,1,10)
                  OR (p.play_date=substr(cutoff.stop_rating_at,1,10) AND (p.played_at IS NULL
                    OR p.played_at<=CAST(strftime('%s',replace(cutoff.stop_rating_at,'T',' '),'-7 hours') AS INTEGER))))
              GROUP BY p.track_id
            ), b AS (
              SELECT b.track_id,
                SUM(CASE WHEN s.enabled=1 THEN b.bonus_milli_plays ELSE 0 END)/1000.0 bonus_pc,
                SUM(CASE WHEN s.enabled=1 THEN b.bonus_duration_ms ELSE 0 END)/3600000.0 bonus_h
              FROM bonus_events b JOIN bonus_rule_settings s ON s.rule_type=b.rule_type
              WHERE b.revoked_at IS NULL AND b.award_local_date BETWEEN ?2 AND ?1 GROUP BY b.track_id
            ), raw AS (
              SELECT t.id,latest.lastPlayedAt,COALESCE(t.comments,'') comments,t.my_rating,COALESCE(t.duration_s,0) dur,
                lower(COALESCE(t.album_artist,t.artist,'')) rating_artist,
                t.plays_to_12_2024+COALESCE(c.n,0) raw_pc,
                COALESCE(t.duration_s,0)*(t.plays_to_12_2024+COALESCE(c.n,0))/3600.0 raw_h,
                t.plays_to_12_2024+COALESCE(c.n,0)+COALESCE(b.bonus_pc,0) pc,
                COALESCE(t.duration_s,0)*(t.plays_to_12_2024+COALESCE(c.n,0))/3600.0+COALESCE(b.bonus_h,0) h,
                COALESCE(t.rank_weight_override,t.rank_weight_custom,t.rank_weight,1) rank_weight,
                julianday(?1)-julianday(date(t.date_added)) age
              FROM tracks t LEFT JOIN c ON c.track_id=t.id LEFT JOIN b ON b.track_id=t.id LEFT JOIN latest ON latest.track_id=t.id\(trackFilter)
            ), r AS (
              SELECT raw.*,pc*rank_weight star_pc,h*rank_weight star_h FROM raw
            ) SELECT id track_id,lastPlayedAt,raw_pc plays,ROUND(raw_h,1) hours,CAST(age AS INTEGER) days_in_library,
              CASE WHEN comments LIKE '%Archive%' THEN 0
                WHEN comments LIKE '%Stop rating%' THEN COALESCE(my_rating,0)/20.0
                WHEN age IS NULL OR age<=0 THEN NULL
                WHEN dur<360 THEN CASE WHEN age>90 THEN \(rawShortOld) WHEN age>30 THEN \(rawShortMid) ELSE \(rawShortNew) END
                ELSE CASE WHEN age>90 THEN \(rawLongOld) WHEN age>30 THEN \(rawLongMid) ELSE \(rawLongNew) END END rating,
              CASE WHEN comments LIKE '%Archive%' OR age IS NULL OR age<=0 THEN 0
                WHEN (rating_artist LIKE '%wintersun%' OR rating_artist LIKE '%mono%' OR rating_artist LIKE '%no clear mind%')
                  AND ((dur<360 AND star_pc>=50) OR (dur>=360 AND star_h>=5))
                  THEN CASE WHEN dur<360 THEN \(autoShortBest) ELSE \(autoLongBest) END
                WHEN dur<360 THEN CASE WHEN age>90 THEN \(autoShortOld) WHEN age>30 THEN \(autoShortMid) ELSE \(autoShortNew) END
                ELSE CASE WHEN age>90 THEN \(autoLongOld) WHEN age>30 THEN \(autoLongMid) ELSE \(autoLongNew) END END auto_stars
            FROM r
        """, trackID == nil ? [asOf, lastfmFrom] : [asOf, lastfmFrom, trackID!])
        return withEffectiveMetrics(rows, from: lastfmFrom, to: asOf, grouping: .track)
    }

    private func localLibraryGenerationValue() -> String {
        "local-tracks-v2-\(stateValue("tracks_cursor") ?? "0")"
    }

    func localLibraryGeneration() -> [String: Any] {
        localQueue.sync { ["generation": localLibraryGenerationValue()] }
    }

    func localLibraryMetadata(offset: Int, limit: Int) -> [String: Any] {
        localQueue.sync {
            let boundedOffset = max(0, offset)
            let boundedLimit = max(1, min(1_000, limit))
            let rows = queryRows("""
                SELECT id,title,artist,album_artist,album,genre,duration_s,year,date_added,comments,
                  apple_plays,apple_skips,my_rating,last_played,plays_to_12_2024,artist_id,album_id,
                  genre_id,in_library,apple_pid,library_metadata,stop_rating_at,no_rating,
                  COALESCE(rank_weight_override,rank_weight_custom,rank_weight,1) rank_weight
                FROM tracks ORDER BY id LIMIT ?1 OFFSET ?2
            """, [boundedLimit, boundedOffset])
            return ["generation": localLibraryGenerationValue(), "rows": rows]
        }
    }

    private func localLibraryRules() -> [String: Any] {
        guard let raw = string("SELECT value FROM settings WHERE key='rules'", []),
              let data = raw.data(using: .utf8),
              let saved = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return ["mergeRemaster": true]
        }
        return ["mergeRemaster": saved["mergeRemaster"] as? Bool ?? true]
    }

    private func localUnmatchedSummary() -> [String: Any] {
        let row = queryRows("""
            SELECT COUNT(*) plays,
              COUNT(DISTINCT lower(artist) || '|' || lower(title)) songs
            FROM plays p
            WHERE p.deleted_at IS NULL AND p.track_id IS NULL
              AND EXISTS (
                SELECT 1 FROM play_observations o
                WHERE o.play_id=p.play_id AND o.deleted_at IS NULL
                  AND o.server_play_id=p.server_id AND json_valid(o.raw_json)=1
                  AND json_extract(o.raw_json,'$.source')='lastfm'
              )
        """).first ?? [:]
        return ["plays": row["plays"] ?? 0, "songs": row["songs"] ?? 0]
    }

    /// Factual `/library` fields that are authoritative in the local mirror.
    /// Worker usage and sync-request progress remain optional cloud status; do
    /// not manufacture them when this device is offline.
    func localLibrarySummary() -> [String: Any] {
        localQueue.sync {
            let row = queryRows("""
                SELECT COALESCE(SUM(in_library),0) tracks,MAX(date_added) last_added,
                  MAX(updated_at) updated_at FROM tracks
            """).first ?? [:]
            return [
                "library": [
                    "tracks": row["tracks"] ?? 0,
                    "last_added": row["last_added"] ?? NSNull(),
                    "updated_at": row["updated_at"] ?? NSNull(),
                ],
                "sync": [[String: Any]](),
                "unmatched": localUnmatchedSummary(),
                "rules": localLibraryRules(),
            ]
        }
    }

    private func localMatchKey(_ value: String?) -> String {
        (value ?? "").precomposedStringWithCanonicalMapping
            .trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// Cross-device canonical last-played lookup (plays + local play_events + tracks.last_played)
    /// so "Last played first" matches the exact ▷ timestamps shown in the UI across iPhone and Mac.
    func canonicalLastPlayedLookup() -> CanonicalLastPlayedLookup {
        localQueue.sync {
            guard sqlite != nil else { return CanonicalLastPlayedLookup(byPersistentID: [:], byArtistTitle: [:]) }
            var byPID: [String: Date] = [:]
            var byMeta: [String: Date] = [:]
            func record(_ map: inout [String: Date], key: String, date: Date) {
                guard !key.isEmpty else { return }
                if let existing = map[key], existing >= date { return }
                map[key] = date
            }
            let rows = queryRows("""
                WITH play_last AS (
                  SELECT track_id, MAX(COALESCE(played_at, completed_at,
                    CAST(strftime('%s', play_date || ' ' || printf('%02d:%02d:00', COALESCE(hour, 0), COALESCE(minute, 0)), '-7 hours') AS INTEGER)
                  )) ts FROM plays WHERE deleted_at IS NULL AND track_id IS NOT NULL GROUP BY track_id
                ),
                event_last AS (
                  SELECT track_id, MAX(completed_at) ts FROM play_events
                  WHERE deleted_at IS NULL AND track_id IS NOT NULL GROUP BY track_id
                )
                SELECT t.apple_pid, COALESCE(t.key_artist, '') key_artist,
                  COALESCE(t.key_album_artist, '') key_album_artist,
                  COALESCE(t.key_title, '') key_title,
                  NULLIF(MAX(
                    COALESCE(p.ts, 0),
                    COALESCE(e.ts, 0),
                    COALESCE(CASE WHEN t.last_played IS NOT NULL AND t.last_played <> ''
                      THEN CAST(strftime('%s', replace(t.last_played, 'T', ' '), '-7 hours') AS INTEGER) END, 0)
                  ), 0) lastPlayedAt
                FROM tracks t
                LEFT JOIN play_last p ON p.track_id = t.id
                LEFT JOIN event_last e ON e.track_id = t.id
                WHERE p.ts IS NOT NULL OR e.ts IS NOT NULL OR (t.last_played IS NOT NULL AND t.last_played <> '')
            """)
            for row in rows {
                guard let ts = (row["lastPlayedAt"] as? NSNumber)?.doubleValue, ts > 0 else { continue }
                let date = Date(timeIntervalSince1970: ts)
                if let pid = (row["apple_pid"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased(), !pid.isEmpty {
                    record(&byPID, key: pid, date: date)
                }
                let title = CanonicalLastPlayedLookup.normalizedPart(row["key_title"] as? String)
                if !title.isEmpty {
                    let artist = CanonicalLastPlayedLookup.normalizedPart(row["key_artist"] as? String)
                    if !artist.isEmpty { record(&byMeta, key: "\(artist)\u{1f}\(title)", date: date) }
                    let albumArtist = CanonicalLastPlayedLookup.normalizedPart(row["key_album_artist"] as? String)
                    if !albumArtist.isEmpty, albumArtist != artist {
                        record(&byMeta, key: "\(albumArtist)\u{1f}\(title)", date: date)
                    }
                }
            }
            let eventRows = queryRows("""
                SELECT UPPER(persistent_id) pid, MAX(completed_at) ts
                FROM play_events
                WHERE deleted_at IS NULL AND persistent_id IS NOT NULL AND persistent_id <> ''
                GROUP BY UPPER(persistent_id)
            """)
            for row in eventRows {
                guard let pid = row["pid"] as? String, !pid.isEmpty,
                      let ts = (row["ts"] as? NSNumber)?.doubleValue, ts > 0 else { continue }
                record(&byPID, key: pid, date: Date(timeIntervalSince1970: ts))
            }
            return CanonicalLastPlayedLookup(byPersistentID: byPID, byArtistTitle: byMeta)
        }
    }

    private func localStripRemaster(_ key: String) -> String {
        var result = key
        for pattern in [#"\s*(?:\(|\[)[^)\]]*remaster[^)\]]*(?:\)|\])\s*$"#,
                        #"\s+-\s+[^-]*remaster(ed)?(\s+\d{4})?$"#] {
            guard let expression = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { continue }
            result = expression.stringByReplacingMatches(
                in: result, range: NSRange(result.startIndex..., in: result), withTemplate: ""
            ).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return result
    }

    func localUnmatched(limit: Int, offset: Int) -> [String: Any] {
        localQueue.sync {
            let boundedLimit = max(1, min(100, limit)), boundedOffset = max(0, offset)
            var groups = queryRows("""
                SELECT p.artist,p.title,MIN(p.album) album,COUNT(*) plays,MAX(p.play_date) last
                FROM plays p
                WHERE p.deleted_at IS NULL AND p.track_id IS NULL
                  AND EXISTS (
                    SELECT 1 FROM play_observations o
                    WHERE o.play_id=p.play_id AND o.deleted_at IS NULL
                      AND o.server_play_id=p.server_id AND json_valid(o.raw_json)=1
                      AND json_extract(o.raw_json,'$.source')='lastfm'
                  )
                GROUP BY lower(p.artist),lower(p.title)
                ORDER BY plays DESC,last DESC LIMIT ?1 OFFSET ?2
            """, [boundedLimit, boundedOffset])
            guard !groups.isEmpty else { return ["rows": groups] }
            let tracks = queryRows("""
                SELECT id,title,COALESCE(album_artist,artist,'') artist,album,
                  COALESCE(key_title,'') key_title,COALESCE(key_artist,'') key_artist,
                  COALESCE(key_album_artist,'') key_album_artist FROM tracks ORDER BY id
            """)
            for index in groups.indices {
                let title = localMatchKey(groups[index]["title"] as? String)
                let bare = localStripRemaster(title)
                let artist = localMatchKey(groups[index]["artist"] as? String)
                let prefix = String(title.prefix(8))
                let suggestions = tracks.compactMap { track -> (Int, String, [String: Any])? in
                    let keyTitle = track["key_title"] as? String ?? ""
                    let sameArtist = (track["key_artist"] as? String) == artist
                        || (track["key_album_artist"] as? String) == artist
                    guard keyTitle == title || keyTitle == bare || sameArtist && keyTitle.hasPrefix(prefix) else { return nil }
                    let id = track["id"] as? String ?? ""
                    return ((sameArtist ? 2 : 0) + (keyTitle == title ? 1 : 0), id, [
                        "id": id, "title": track["title"] ?? "", "artist": track["artist"] ?? "",
                        "album": track["album"] ?? NSNull(),
                    ])
                }.sorted { left, right in
                    left.0 == right.0 ? left.1 < right.1 : left.0 > right.0
                }.prefix(3).map { $0.2 }
                groups[index]["suggestions"] = suggestions
            }
            return ["rows": groups]
        }
    }

    func localSongRankingSetting(trackID: String) -> [String: Any]? {
        localQueue.sync {
            queryRows("""
                SELECT id track_id,
                  COALESCE(rank_weight_override,rank_weight_custom,rank_weight,1) weight,
                  comments LIKE '%Stop rating%' stop_rating,stop_rating_at,
                  COALESCE(no_rating,0) no_rating
                FROM tracks WHERE id=?1
            """, [trackID]).first
        }
    }

    func localRatings(asOf: String, lastfmFrom: String) -> [String: Any] {
        localQueue.sync { ["rows": localRatingRows(asOf: asOf, lastfmFrom: lastfmFrom)] }
    }

    /// Raw Star Up inputs. The pure rule engine and local playlist rules run in
    /// the web bundle so Worker and native clients cannot drift.
    ///
    /// A merged native play has both native and Last.fm observations, but its
    /// canonical D1 `plays.source` remains `native`. Every server observation
    /// stores that canonical row in raw_json, so use it instead of inferring
    /// source from reconciliation_status or observation co-presence.
    func localStarUpInputs(asOf: String, lastfmFrom: String) -> [String: Any] {
        localQueue.sync {
            let rows = queryRows("""
                WITH lf AS (
                  SELECT p.track_id,COUNT(*) n
                  FROM plays p
                  WHERE p.deleted_at IS NULL AND p.server_id IS NOT NULL
                    AND p.track_id IS NOT NULL AND p.play_date BETWEEN ?2 AND ?1
                    AND EXISTS (
                      SELECT 1 FROM play_observations o
                      WHERE o.play_id=p.play_id AND o.deleted_at IS NULL
                        AND o.server_play_id=p.server_id AND json_valid(o.raw_json)=1
                        AND json_extract(o.raw_json,'$.source')='lastfm'
                    )
                  GROUP BY p.track_id
                )
                SELECT t.id track_id,t.title,COALESCE(t.album_artist,t.artist) artist,t.album,
                  t.album_artist,t.artist track_artist,t.apple_pid,t.library_metadata,
                  COALESCE(t.duration_s,0) duration_s,t.date_added,
                  COALESCE(t.my_rating,0)/20.0 current_stars,
                  COALESCE(t.plays_to_12_2024,0) baseline_plays,
                  COALESCE(lf.n,0) lastfm_plays,
                  COALESCE(t.duration_s,0)*COALESCE(lf.n,0)/3600.0 lastfm_hours,
                  COALESCE(t.comments,'') comments
                FROM tracks t LEFT JOIN lf ON lf.track_id=t.id
                WHERE t.in_library=1 AND COALESCE(t.duration_s,0)>0 AND t.date_added IS NOT NULL
            """, [asOf, lastfmFrom])
            return ["asOf": asOf, "rows": rows]
        }
    }

    func localSetting(_ key: String) -> [String: Any] {
        localQueue.sync {
            guard let raw = string("SELECT value FROM settings WHERE key=?", [key]),
                  let data = raw.data(using: .utf8),
                  let value = try? JSONSerialization.jsonObject(with: data) else {
                return ["value": NSNull()]
            }
            return ["value": value]
        }
    }

    /// Raw chunk strings are reassembled and checksum-verified in TypeScript.
    /// Do not JSON-decode individual parts here: each one is only a fragment
    /// of the canonical projection document.
    func localPlaylistProjectionSettings() -> [String: Any] {
        localQueue.sync {
            let indexKey = "playlist_local_projection_v1"
            let partPattern = "playlist_local_projection_v1:part:*"
            return ["rows": queryRows(
                "SELECT key,value FROM settings WHERE key=? OR key GLOB ? ORDER BY key",
                [indexKey, partPattern]
            )]
        }
    }

    /// Hash the actual rows, including partial imports. The advertised index alone
    /// cannot detect a missing or replaced chunk during recovery.
    func conditionalPlaylistProjectionSettings(knownRevision: String) -> [String: Any] {
        var payload = localPlaylistProjectionSettings()
        guard let rows = payload["rows"] as? [[String: String]] else { return payload }
        var hash = SHA256()
        for row in rows {
            for field in ["key", "value"] {
                guard let value = row[field] else { return payload }
                let bytes = Data(value.utf8)
                var length = UInt64(bytes.count).bigEndian
                withUnsafeBytes(of: &length) { hash.update(bufferPointer: $0) }
                hash.update(data: bytes)
            }
        }
        let revision = Data(hash.finalize()).base64EncodedString()
        if revision == knownRevision { return ["unchanged": true, "revision": revision] }
        payload["revision"] = revision
        return payload
    }

    func localBoard(kind: String?, limit: Int) -> [String: Any] {
        localQueue.sync {
            let boundedLimit = max(1, min(200, limit))
            let rows = queryRows("""
                SELECT bp.period,bp.kind,bp.from_date,bp.to_date,bp.source,b.slot,b.pos,b.entity,
                  t.title song_title,COALESCE(t.album_artist,t.artist) song_artist
                FROM (SELECT * FROM board_periods WHERE ?1 IS NULL OR kind=?1 ORDER BY to_date DESC LIMIT ?2) bp
                JOIN board b ON b.period=bp.period LEFT JOIN tracks t ON b.slot='song' AND t.id=b.entity
                ORDER BY bp.to_date DESC,bp.kind,b.slot,b.pos
            """, [kind, boundedLimit])
            var order: [String] = []
            var periods: [String: [String: Any]] = [:]
            for row in rows {
                guard let period = row["period"] as? String,
                      let slot = row["slot"] as? String,
                      let entity = row["entity"] as? String else { continue }
                if periods[period] == nil {
                    order.append(period)
                    periods[period] = [
                        "period": period, "kind": row["kind"] ?? "",
                        "from": row["from_date"] ?? "", "to": row["to_date"] ?? "",
                        "source": row["source"] ?? "", "artist": [[String: Any]](),
                        "song": [[String: Any]](), "album": [[String: Any]](), "pc50": [String](),
                    ]
                }
                let position = (row["pos"] as? NSNumber)?.intValue ?? 0
                if slot == "song" {
                    var values = periods[period]?["song"] as? [[String: Any]] ?? []
                    values.append([
                        "pos": position, "track_id": entity,
                        "title": row["song_title"] ?? NSNull(), "artist": row["song_artist"] ?? NSNull(),
                    ])
                    periods[period]?["song"] = values
                } else if slot == "album" {
                    let parts = entity.split(separator: "\u{1f}", maxSplits: 1, omittingEmptySubsequences: false)
                    var values = periods[period]?["album"] as? [[String: Any]] ?? []
                    values.append([
                        "pos": position, "album": parts.count > 1 ? String(parts[1]) : "",
                        "artist": parts.first.map(String.init) ?? "",
                    ])
                    periods[period]?["album"] = values
                } else if slot == "artist" {
                    var values = periods[period]?["artist"] as? [[String: Any]] ?? []
                    values.append(["pos": position, "artist": entity])
                    periods[period]?["artist"] = values
                } else {
                    var values = periods[period]?["pc50"] as? [String] ?? []
                    values.append(entity)
                    periods[period]?["pc50"] = values
                }
            }
            return ["periods": order.compactMap { periods[$0] }]
        }
    }

    private func localArtistPoints(asOf: String, lastfmFrom: String) -> (artists: [String], rows: [[String: Any]]) {
        guard let rawArtists = localQueue.sync(execute: { string("SELECT value FROM settings WHERE key=?", ["r_all_artists"]) }),
              let data = rawArtists.data(using: .utf8),
              let allArtists = try? JSONSerialization.jsonObject(with: data) as? [String], !allArtists.isEmpty else {
            return ([], [])
        }
        let rankExclusions = localQueue.sync { artistRankExclusions() }
        let artists = allArtists.filter { !rankExclusions.contains($0.lowercased()) }
        let atRows = localArtistAllTime(asOf: asOf, lastfmFrom: lastfmFrom, limit: 10_000)
        let ftRows = (localArtistChart(window: "ft0424", asOf: asOf, lastfmFrom: lastfmFrom, limit: 10_000)["rows"] as? [[String: Any]]) ?? []
        let songRows = localAllTime(asOf: asOf, lastfmFrom: lastfmFrom, mode: "at", limit: 10_000)
        let albumRows = localAlbumAllTime(asOf: asOf, lastfmFrom: lastfmFrom, limit: 10_000)
        let raw: (monoSongs: Int, tracks: [[String: Any]], ratings: [[String: Any]], board: [[String: Any]]) = localQueue.sync {
            let monoSongs = scalar("""
                WITH s AS (SELECT track_id,COUNT(*) n FROM plays
                  WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date>=? AND play_date<=? GROUP BY track_id)
                SELECT COUNT(*) FROM tracks t LEFT JOIN s ON s.track_id=t.id
                WHERE t.album_artist='MONO'
                  AND COALESCE(t.duration_s,0)*(t.plays_to_12_2024+COALESCE(s.n,0))/60.0>360
                  AND NOT EXISTS (SELECT 1 FROM plays p WHERE p.deleted_at IS NULL AND p.track_id=t.id AND p.play_date<=?
                    AND COALESCE((p.album LIKE '%Archive%'
                      OR (t.album_artist='No Clear Mind' AND (p.album LIKE '%Mets%' OR p.album LIKE '%Dream%'))
                      OR lower(p.title) IN (SELECT lower(p2.title) FROM tracks t2 CROSS JOIN plays p2 ON p2.track_id=t2.id
                        WHERE p2.deleted_at IS NULL AND (t2.genre LIKE '%NHAC%' OR t2.genre LIKE '%PIANO%' OR t2.genre LIKE '%SOUNDTRACK%'))),0)=1)
            """, [lastfmFrom, asOf, asOf])
            let tracks = queryRows("SELECT id,album_artist,COALESCE(comments,'') comments FROM tracks")
            let ratings = localRatingRows(asOf: asOf, lastfmFrom: lastfmFrom)
            let board = queryRows("""
                SELECT owner,kind,SUM(w*f) pts FROM (
                  SELECT CASE b.slot WHEN 'song' THEN t.album_artist
                    WHEN 'album' THEN substr(b.entity,1,instr(b.entity,char(31))-1) ELSE b.entity END owner,
                    bp.kind,CASE WHEN b.slot='pc50' THEN 1 WHEN bp.kind='ww' THEN b.pos=1
                      WHEN bp.kind='mm' THEN 4-b.pos ELSE CASE b.pos WHEN 1 THEN 5 WHEN 2 THEN 3 ELSE 1 END END w,
                    CASE b.slot WHEN 'song' THEN 1/3.0 WHEN 'album' THEN 0.5 ELSE 1 END f
                  FROM board b JOIN board_periods bp ON bp.period=b.period
                  LEFT JOIN tracks t ON b.slot='song' AND t.id=b.entity WHERE bp.to_date<=?
                ) GROUP BY owner,kind
            """, [asOf])
            return (monoSongs, tracks, ratings, board)
        }
        let atRank = Dictionary(uniqueKeysWithValues: atRows.compactMap { row -> (String, Int)? in
            guard let artist = row["artist"] as? String, let rank = (row["rank"] as? NSNumber)?.intValue else { return nil }
            return (artist, rank)
        })
        let ftRank = Dictionary(uniqueKeysWithValues: ftRows.compactMap { row -> (String, Int)? in
            guard let artist = row["artist"] as? String, let rank = (row["rank"] as? NSNumber)?.intValue else { return nil }
            return (artist, rank)
        })
        let ratings = Dictionary(uniqueKeysWithValues: raw.ratings.compactMap { row -> (String, Double)? in
            guard let id = row["track_id"] as? String else { return nil }
            return (id, (row["rating"] as? NSNumber)?.doubleValue ?? 0)
        })
        var library: [String: (tracks: Int, rated: Int, ratingSum: Double)] = [:]
        for track in raw.tracks {
            guard let artist = track["album_artist"] as? String else { continue }
            let id = track["id"] as? String ?? ""
            let rating = ratings[id] ?? 0
            var value = library[artist] ?? (0, 0, 0)
            value.tracks += 1
            if rating > 0 && !((track["comments"] as? String) ?? "").contains("Stop rating") { value.rated += 1 }
            value.ratingSum += rating
            library[artist] = value
        }
        var topSongs: [String: Int] = [:]
        for row in songRows {
            guard ((row["rank"] as? NSNumber)?.intValue ?? Int.max) <= 100,
                  let artist = row["artist"] as? String else { continue }
            topSongs[artist, default: 0] += 1
        }
        var topAlbums: [String: Int] = [:]
        for row in albumRows {
            guard ((row["rank"] as? NSNumber)?.intValue ?? Int.max) <= 30,
                  let artist = row["album_artist"] as? String else { continue }
            topAlbums[artist, default: 0] += 1
        }
        var boardPoints: [String: [String: Double]] = [:]
        for row in raw.board {
            guard let artist = row["owner"] as? String, let kind = row["kind"] as? String else { continue }
            boardPoints[artist, default: [:]][kind] = (row["pts"] as? NSNumber)?.doubleValue ?? 0
        }
        struct BasePoint {
            let index: Int, artist: String, at: Int?, ft: Int?, ww: Double, mm: Double, yy: Double
            let tracks: Int, rated: Int, ratingSum: Double, ratingAT: Double, rAlbum: Int, rSong: Int
        }
        let base: [BasePoint] = artists.enumerated().map { index, artist in
            let lib = library[artist] ?? (0, 0, 0)
            let points = boardPoints[artist] ?? [:]
            let ratingAT = (lib.tracks > 0 ? Double(lib.rated) / Double(lib.tracks) : 0)
                + (lib.rated > 0 ? lib.ratingSum / Double(lib.rated) : 0) + Double(lib.rated) / 5.0
            return BasePoint(
                index: index, artist: artist, at: atRank[artist], ft: ftRank[artist],
                ww: points["ww"] ?? 0, mm: points["mm"] ?? 0, yy: points["yy"] ?? 0,
                tracks: lib.tracks, rated: lib.rated, ratingSum: lib.ratingSum, ratingAT: ratingAT,
                rAlbum: topAlbums[artist] ?? 0, rSong: artist == "MONO" ? raw.monoSongs : (topSongs[artist] ?? 0)
            )
        }
        let ranked = base.filter { $0.ft != nil }
        func lowerPointCount(_ own: Double, _ value: (BasePoint) -> Double) -> Int {
            ranked.filter { value($0) > 0 && value($0) < own }.count
        }
        var computed: [(index: Int, row: [String: Any], points: Double, rAT: Double)] = []
        for item in base {
            let rAT = item.at == nil ? 0 : Double(base.filter { $0.at != nil && $0.at! > item.at! }.count) / 3.0
            let rFT = item.ft == nil ? 0 : Double(base.filter { $0.ft != nil && $0.ft! > item.ft! }.count) / 2.0
            let parts: [String: Double] = [
                "ratingAT": item.ratingAT, "rAT": rAT, "rFT0424": rFT,
                "ptWW": Double(lowerPointCount(item.ww) { $0.ww }),
                "ptMM": Double(lowerPointCount(item.mm) { $0.mm }),
                "ptYY": Double(lowerPointCount(item.yy) { $0.yy }),
                "rAlbum": Double(item.rAlbum), "rSong": Double(item.rSong),
            ]
            // Keep JavaScript's insertion-order addition exactly; summing a Swift
            // dictionary changes the final IEEE-754 bit for a few artists.
            let points = item.ratingAT + rAT + rFT
                + Double(lowerPointCount(item.ww) { $0.ww })
                + Double(lowerPointCount(item.mm) { $0.mm })
                + Double(lowerPointCount(item.yy) { $0.yy })
                + Double(item.rAlbum) + Double(item.rSong)
            let rawValues: [String: Any] = [
                "atRank": item.at ?? NSNull(), "ft0424Rank": item.ft ?? NSNull(),
                "weekPoints": item.ww, "monthPoints": item.mm, "yearPoints": item.yy,
                "tracks": item.tracks, "ratedTracks": item.rated, "ratingSum": item.ratingSum,
            ]
            computed.append((item.index, ["rank": 0, "artist": item.artist, "points": points, "parts": parts, "raw": rawValues], points, rAT))
        }
        for index in computed.indices {
            let own = computed[index]
            let rank = 1 + computed.filter { other in
                other.points > own.points + 1e-9 || (abs(other.points - own.points) <= 1e-9 && other.rAT > own.rAT + 1e-9)
            }.count
            computed[index].row["rank"] = rank
        }
        computed.sort {
            let left = ($0.row["rank"] as? NSNumber)?.intValue ?? 0
            let right = ($1.row["rank"] as? NSNumber)?.intValue ?? 0
            return left != right ? left < right : $0.index < $1.index
        }
        return (artists, computed.map(\.row))
    }

    func localArtistPointsResponse(asOf: String, lastfmFrom: String) -> [String: Any] {
        let value = localArtistPoints(asOf: asOf, lastfmFrom: lastfmFrom)
        return ["asOf": asOf, "artists": value.artists, "rows": value.rows]
    }

    func localArtistsAllTime(asOf: String, lastfmFrom: String, sort: String, limit: Int) -> [String: Any] {
        let at = localArtistAllTime(asOf: asOf, lastfmFrom: lastfmFrom, limit: 10_000)
        let pointsValue = localArtistPoints(asOf: asOf, lastfmFrom: lastfmFrom)
        func chartRanks(_ window: String) -> [String: Int] {
            let rows = (localArtistChart(window: window, asOf: asOf, lastfmFrom: lastfmFrom, limit: 10_000)["rows"] as? [[String: Any]]) ?? []
            return Dictionary(uniqueKeysWithValues: rows.compactMap { row -> (String, Int)? in
                guard let artist = row["artist"] as? String,
                      let rank = (row["rank"] as? NSNumber)?.intValue else { return nil }
                return (artist, rank)
            })
        }
        let ft = chartRanks("ft0424"), d7 = chartRanks("7d"), m1 = chartRanks("1m"), d100 = chartRanks("100d")
        let points = Dictionary(uniqueKeysWithValues: pointsValue.rows.compactMap { row -> (String, [String: Any])? in
            guard let artist = row["artist"] as? String else { return nil }
            return (artist, row)
        })
        let lastPlayed: [String: String] = localQueue.sync {
            Dictionary(uniqueKeysWithValues: queryRows("""
                SELECT COALESCE(t.album_artist,t.artist) artist,MAX(p.play_date) last
                FROM plays p JOIN tracks t ON t.id=p.track_id
                WHERE p.deleted_at IS NULL AND p.play_date<=? GROUP BY 1
            """, [asOf]).compactMap { row -> (String, String)? in
                guard let artist = row["artist"] as? String, let last = row["last"] as? String else { return nil }
                return (artist, last)
            })
        }
        func flag(_ artist: String) -> String {
            func le(_ value: Int?, _ threshold: Int) -> Bool { value != nil && value! <= threshold }
            func out15(_ value: Int?) -> Bool { value == nil || value! > 15 }
            let hot = (le(d100[artist], 12) && le(m1[artist], 8)) || (le(d7[artist], 4) && le(m1[artist], 8))
            let forgotten = le(ft[artist], 10) && out15(d7[artist]) && out15(m1[artist]) && out15(d100[artist])
            return (hot ? "*" : "") + (forgotten ? "!!!" : "")
        }
        var rows: [[String: Any]] = at.compactMap { source -> [String: Any]? in
            guard let artist = source["artist"] as? String else { return nil }
            let point = points[artist]
            var row: [String: Any] = [
                "rank": source["rank"] ?? 0, "artist": artist,
                "plays": source["plays"] ?? 0, "hours": source["hours"] ?? 0,
                "rawPlays": source["rawPlays"] ?? source["plays"] ?? 0,
                "bonusPlays": source["bonusPlays"] ?? 0,
                "effectivePlays": source["effectivePlays"] ?? source["plays"] ?? 0,
                "rawDurationMs": source["rawDurationMs"] ?? 0,
                "bonusDurationMs": source["bonusDurationMs"] ?? 0,
                "effectiveDurationMs": source["effectiveDurationMs"] ?? 0,
                "points": point?["points"].map { value in
                    let number = (value as? NSNumber)?.doubleValue ?? 0
                    return (number * 100).rounded() / 100
                } ?? NSNull(),
                "pointsRank": point?["rank"] ?? NSNull(),
                "ranks": [
                    "at": source["rank"] ?? NSNull(), "ft0424": ft[artist] ?? NSNull(),
                    "d7": d7[artist] ?? NSNull(), "m1": m1[artist] ?? NSNull(), "d100": d100[artist] ?? NSNull(),
                ],
                "flag": flag(artist), "lastPlayed": lastPlayed[artist] ?? NSNull(),
            ]
            row.removeValue(forKey: "tracks")
            return row
        }
        if sort == "plays" {
            rows.sort {
                let lp = ($0["effectivePlays"] as? NSNumber)?.doubleValue ?? 0
                let rp = ($1["effectivePlays"] as? NSNumber)?.doubleValue ?? 0
                if lp != rp { return lp > rp }
                return (($0["effectiveDurationMs"] as? NSNumber)?.int64Value ?? 0)
                    > (($1["effectiveDurationMs"] as? NSNumber)?.int64Value ?? 0)
            }
        } else if sort == "points" {
            rows = rows.filter { !($0["points"] is NSNull) }
            rows.sort {
                let lp = ($0["pointsRank"] as? NSNumber)?.intValue ?? Int.max
                let rp = ($1["pointsRank"] as? NSNumber)?.intValue ?? Int.max
                if lp != rp { return lp < rp }
                return (($0["rank"] as? NSNumber)?.intValue ?? 0) < (($1["rank"] as? NSNumber)?.intValue ?? 0)
            }
        }
        if sort != "points" { rows = Array(rows.prefix(max(1, min(5_000, limit)))) }
        return ["sort": sort, "asOf": asOf, "rows": rows]
    }

    func localArtistsWeek(asOf: String, lastfmFrom: String, limit: Int) -> [String: Any] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let formatter = DateFormatter()
        formatter.calendar = calendar; formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0); formatter.dateFormat = "yyyy-MM-dd"
        guard let date = formatter.date(from: asOf) else { return [:] }
        func day(_ value: Date) -> String { formatter.string(from: value) }
        let offset = (calendar.component(.weekday, from: date) + 5) % 7
        let mondayDate = calendar.date(byAdding: .day, value: -offset, to: date)!
        let days = (0..<7).map { day(calendar.date(byAdding: .day, value: $0, to: mondayDate)!) }
        let monday = days[0], sunday = days[6]
        let top = (localArtistChart(window: "week", asOf: asOf, lastfmFrom: lastfmFrom, limit: max(1, min(50, limit)))["rows"] as? [[String: Any]]) ?? []
        let daily: [String: Int] = localQueue.sync {
            let dailyRows = queryRows("""
                SELECT COALESCE(t.album_artist,t.artist) artist,p.play_date day,COUNT(*) n
                FROM plays p JOIN tracks t ON t.id=p.track_id
                WHERE p.deleted_at IS NULL AND p.play_date BETWEEN ? AND ? GROUP BY 1,2
            """, [monday, sunday])
            return Dictionary(uniqueKeysWithValues: dailyRows.compactMap { row -> (String, Int)? in
                guard let artist = row["artist"] as? String, let date = row["day"] as? String else { return nil }
                return (artist + "|" + date, (row["n"] as? NSNumber)?.intValue ?? 0)
            })
        }
        let rows: [[String: Any]] = top.compactMap { source -> [String: Any]? in
            guard let artist = source["artist"] as? String else { return nil }
            return [
                "rank": source["rank"] ?? 0, "artist": artist,
                "plays": source["plays"] ?? 0, "hours": source["hours"] ?? 0,
                "rawPlays": source["rawPlays"] ?? source["plays"] ?? 0,
                "bonusPlays": source["bonusPlays"] ?? 0,
                "effectivePlays": source["effectivePlays"] ?? source["plays"] ?? 0,
                "rawDurationMs": source["rawDurationMs"] ?? 0,
                "bonusDurationMs": source["bonusDurationMs"] ?? 0,
                "effectiveDurationMs": source["effectiveDurationMs"] ?? 0,
                "tracks": source["tracks"] ?? 0,
                "byDay": days.map { value -> Any in value > asOf ? NSNull() : (daily[artist + "|" + value] ?? 0) },
            ]
        }
        return ["from": monday, "to": sunday, "days": days, "rows": rows]
    }

    func localNewAdditions(scope: String, asOf: String, limit: Int) -> [String: Any] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let formatter = DateFormatter()
        formatter.calendar = calendar; formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0); formatter.dateFormat = "yyyy-MM-dd"
        guard let date = formatter.date(from: asOf) else { return [:] }
        func day(_ value: Date) -> String { formatter.string(from: value) }
        let range: (from: String, to: String)
        if scope.range(of: #"^\d{4}-\d{2}$"#, options: .regularExpression) != nil,
           let start = formatter.date(from: scope + "-01"),
           let next = calendar.date(byAdding: .month, value: 1, to: start),
           let end = calendar.date(byAdding: .day, value: -1, to: next) {
            range = (scope + "-01", day(end))
        } else if scope.range(of: #"^\d{4}$"#, options: .regularExpression) != nil {
            range = (scope + "-01-01", scope + "-12-31")
        } else {
            range = (day(date), day(date))
        }
        let end = min(range.to, asOf), boundedLimit = max(1, min(5_000, limit))
        return localQueue.sync {
            let base = """
                WITH pc AS (
                  SELECT track_id,COUNT(*) plays FROM plays
                  WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date BETWEEN ?1 AND ?2 GROUP BY track_id
                ), x AS (
                  SELECT t.*,COALESCE(t.album_artist,t.artist) name,
                    COALESCE(pc.plays,0) plays,COALESCE(t.duration_s,0)*COALESCE(pc.plays,0)/3600.0 hours
                  FROM tracks t LEFT JOIN pc ON pc.track_id=t.id
                )
            """
            let artists = queryRows("""
                \(base), first_added AS (
                  SELECT name,MIN(NULLIF(substr(date_added,1,10),'')) added FROM x
                  WHERE name IS NOT NULL AND name NOT IN ('','0') GROUP BY name
                ), current_artists AS (
                  SELECT DISTINCT COALESCE(album_artist,artist) name FROM tracks WHERE in_library=1
                ) SELECT x.name,a.added,SUM(x.plays) plays,ROUND(SUM(x.hours),1) hours,
                    SUM(CASE WHEN x.in_library=1 THEN 1 ELSE 0 END) tracks
                  FROM x JOIN first_added a ON a.name=x.name JOIN current_artists current ON current.name=x.name
                  WHERE a.added BETWEEN ?1 AND ?2 AND (x.date_added IS NULL OR substr(x.date_added,1,10)<=?2)
                  GROUP BY x.name ORDER BY SUM(x.hours) DESC,x.name LIMIT ?3
            """, [range.from, end, boundedLimit])
            let songs = queryRows("""
                \(base) SELECT id track_id,title,name artist,substr(date_added,1,10) added,
                    plays,ROUND(hours,1) hours
                  FROM x WHERE in_library=1 AND substr(date_added,1,10) BETWEEN ?1 AND ?2
                  ORDER BY plays DESC,duration_s DESC,id LIMIT ?3
            """, [range.from, end, boundedLimit])
            return [
                "scope": scope, "from": range.from, "to": end,
                "artists": rerankEffectiveGroups(
                    withEffectiveMetrics(artists, from: range.from, to: end, grouping: .artist), limit: boundedLimit),
                "songs": rerankEffectiveSongs(
                    withEffectiveMetrics(songs, from: range.from, to: end, grouping: .track), limit: boundedLimit),
            ]
        }
    }

    func localPeriodHistory(scope: String, asOf: String, lastfmFrom: String, kind: String, sort: String, limit: Int) -> [String: Any] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let formatter = DateFormatter()
        formatter.calendar = calendar; formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0); formatter.dateFormat = "yyyy-MM-dd"
        guard let asOfDate = formatter.date(from: asOf) else { return [:] }
        func day(_ value: Date) -> String { formatter.string(from: value) }
        let range: (from: String, to: String)
        if scope == "week" {
            let offset = (calendar.component(.weekday, from: asOfDate) + 5) % 7
            range = (day(calendar.date(byAdding: .day, value: -offset, to: asOfDate)!), asOf)
        } else if scope.range(of: #"^\d{4}-\d{2}$"#, options: .regularExpression) != nil,
                  let start = formatter.date(from: scope + "-01"),
                  let next = calendar.date(byAdding: .month, value: 1, to: start),
                  let end = calendar.date(byAdding: .day, value: -1, to: next) {
            range = (scope + "-01", day(end))
        } else if scope.range(of: #"^\d{4}$"#, options: .regularExpression) != nil {
            range = (scope + "-01-01", scope + "-12-31")
        } else { range = ("0000-01-01", asOf) }
        let end = min(range.to, asOf), daily = scope == "week" || scope.count == 7
        var dates: [String] = []
        if daily, var date = formatter.date(from: range.from), let final = formatter.date(from: end) {
            while date <= final {
                dates.append(day(date)); date = calendar.date(byAdding: .day, value: 1, to: date)!
            }
        } else {
            let endMonth = String(end.prefix(7))
            var month: String
            if scope.count == 4 { month = String(range.from.prefix(7)) }
            else {
                let start = calendar.date(byAdding: .month, value: -11,
                    to: calendar.date(from: calendar.dateComponents([.year, .month], from: asOfDate))!)!
                month = String(day(start).prefix(7))
            }
            while month <= endMonth {
                let start = formatter.date(from: month + "-01")!
                let next = calendar.date(byAdding: .month, value: 1, to: start)!
                let monthEnd = day(calendar.date(byAdding: .day, value: -1, to: next)!)
                dates.append(min(monthEnd, end))
                month = String(day(next).prefix(7))
            }
        }
        guard !dates.isEmpty else { return ["dates": dates, "daily": daily, "rows": [], "to": end] }
        let count = max(1, min(5_000, limit))
        var snapshots: [[[String: Any]]] = []
        let excluded = """
            (p.album LIKE '%Archive%'
              OR (t.album_artist='No Clear Mind' AND (p.album LIKE '%Mets%' OR p.album LIKE '%Dream%'))
              OR lower(p.title) IN (SELECT lower(p2.title) FROM tracks t2 CROSS JOIN plays p2 ON p2.track_id=t2.id
                WHERE p2.deleted_at IS NULL AND (t2.genre LIKE '%NHAC%' OR t2.genre LIKE '%PIANO%' OR t2.genre LIKE '%SOUNDTRACK%')))
        """
        for checkpoint in dates {
            if kind == "songs" && scope == "ft0424" {
                snapshots.append(localAllTime(asOf: checkpoint, lastfmFrom: lastfmFrom, mode: "ft0424", limit: count).map {
                    var row = $0
                    row["id"] = $0["track_id"] ?? ""
                    row["name"] = $0["title"] ?? ""
                    return row
                })
                continue
            }
            let rows: [[String: Any]] = localQueue.sync {
                if kind == "monthSongs" {
                    let candidates = queryRows("""
                        WITH m AS (
                          SELECT 'p' per,p.track_id,COALESCE(p.lark_record,1000000000+p.played_at,2000000000+p.server_id) seq,
                            t.duration_s dur,lower(t.title) kt,lower(COALESCE(t.album_artist,'')) ka,
                            CASE WHEN \(excluded) THEN 1 ELSE 0 END excl
                          FROM plays p JOIN tracks t ON t.id=p.track_id
                          WHERE p.deleted_at IS NULL AND p.play_date BETWEEN ? AND ?
                            AND (t.stop_rating_at IS NULL OR p.play_date<substr(t.stop_rating_at,1,10)
                              OR (p.play_date=substr(t.stop_rating_at,1,10) AND (p.played_at IS NULL
                                OR p.played_at<=CAST(strftime('%s',replace(t.stop_rating_at,'T',' '),'-7 hours') AS INTEGER))))
                        ), pc AS (SELECT per,track_id,COUNT(*) pc FROM m GROUP BY per,track_id),
                        reps AS (SELECT m.per,m.track_id,m.dur,m.seq,m.excl FROM m JOIN (
                          SELECT per,kt,ka,MIN(seq) seq FROM m GROUP BY per,kt,ka
                        ) f ON f.per=m.per AND f.kt=m.kt AND f.ka=m.ka AND f.seq=m.seq),
                        raw AS (
                          SELECT reps.track_id,t.title name,pc.pc plays,reps.dur duration_s,
                            COALESCE(t.rank_weight_override,t.rank_weight_custom,t.rank_weight,1) rank_weight
                          FROM reps JOIN pc ON pc.per=reps.per AND pc.track_id=reps.track_id
                          JOIN tracks t ON t.id=reps.track_id WHERE reps.excl=0 AND t.no_rating=0
                        ) SELECT * FROM raw
                    """, [range.from, checkpoint])
                    return rerankEffectiveSongs(
                        withEffectiveMetrics(candidates, from: range.from, to: checkpoint, grouping: .track),
                        limit: count
                    ).map { source in
                        var row = source
                        row["id"] = source["track_id"] ?? ""
                        return row
                    }
                }
                let artist = kind == "artists"
                let tail = artist
                    ? "WHERE COALESCE(t.album_artist,t.artist) IS NOT NULL AND COALESCE(t.album_artist,t.artist) NOT IN ('','0') GROUP BY COALESCE(t.album_artist,t.artist)"
                    : "WHERE t.no_rating=0"
                let select = artist
                    ? "COALESCE(t.album_artist,t.artist) artist,COALESCE(t.album_artist,t.artist) name,SUM(pc) plays,ROUND(SUM(COALESCE(duration_s,0)*pc)/3600.0,3) hours"
                    : "t.id track_id,t.title name,pc plays,t.duration_s,COALESCE(t.rank_weight_override,t.rank_weight_custom,t.rank_weight,1) rank_weight"
                let candidates = queryRows("""
                    WITH counts AS (SELECT track_id,COUNT(*) pc FROM plays
                      WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date BETWEEN ? AND ? GROUP BY track_id),
                    raw AS (SELECT \(select) FROM counts c JOIN tracks t ON t.id=c.track_id \(tail))
                    SELECT * FROM raw
                """, [range.from, checkpoint])
                if artist {
                    return rerankEffectiveGroups(
                        withEffectiveMetrics(candidates, from: range.from, to: checkpoint, grouping: .artist),
                        limit: count, sortByPlays: sort == "plays"
                    ).map { source in
                        var row = source
                        row["id"] = source["artist"] ?? ""
                        return row
                    }
                }
                return rerankEffectiveSongs(
                    withEffectiveMetrics(candidates, from: range.from, to: checkpoint, grouping: .track),
                    limit: count
                ).map { source in
                    var row = source
                    row["id"] = source["track_id"] ?? ""
                    return row
                }
            }
            snapshots.append(rows)
        }
        let current = snapshots.last ?? []
        let rankMaps: [[String: Int]] = snapshots.map { rows in
            Dictionary(rows.compactMap { row -> (String, Int)? in
                guard let id = row["id"] as? String, let rank = (row["rank"] as? NSNumber)?.intValue else { return nil }
                return (id, rank)
            }, uniquingKeysWith: { _, latest in latest })
        }
        let rows = current.compactMap { source -> [String: Any]? in
            guard let id = source["id"] as? String else { return nil }
            var row = source
            row["ranks"] = rankMaps.map { ranks -> Any in
                if let rank = ranks[id] { return rank }
                return NSNull()
            }
            row["checkpoints"] = snapshots.enumerated().map { index, rows -> Any in
                guard let point = rows.first(where: { ($0["id"] as? String) == id }) else { return NSNull() }
                return [
                    "date": dates[index],
                    "rank": point["rank"] ?? NSNull(),
                    "plays": point["rawPlays"] ?? point["plays"] ?? 0,
                    "rawPlays": point["rawPlays"] ?? 0,
                    "bonusPlays": point["bonusPlays"] ?? 0,
                    "effectivePlays": point["effectivePlays"] ?? 0,
                    "rawDurationMs": point["rawDurationMs"] ?? 0,
                    "bonusDurationMs": point["bonusDurationMs"] ?? 0,
                    "effectiveDurationMs": point["effectiveDurationMs"] ?? 0,
                ] as [String: Any]
            }
            return row
        }
        return ["dates": dates, "daily": daily, "to": end, "rows": rows]
    }

    func localLibrarySearch(query: String, lastfmFrom: String, limit: Int) -> [String: Any] {
        let boundedLimit = max(1, min(50, limit))
        func folded(_ value: String) -> String {
            value.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "vi_VN"))
                .replacingOccurrences(of: "đ", with: "d").replacingOccurrences(of: "Đ", with: "d")
                .lowercased().split(whereSeparator: \.isWhitespace).joined(separator: " ")
        }
        let needle = folded(query)
        return localQueue.sync {
            let rows = queryRows("""
                WITH c AS (SELECT track_id,COUNT(*) n FROM plays
                  WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date>=? GROUP BY track_id)
                SELECT t.id,t.title,COALESCE(t.album_artist,t.artist,'') artist,t.album,t.year,
                  t.plays_to_12_2024+COALESCE(c.n,0) plays,t.apple_pid,t.in_library,
                  COALESCE(t.rank_weight_override,t.rank_weight_custom,t.rank_weight,1) rank_weight,
                  t.stop_rating_at,COALESCE(t.no_rating,0) no_rating,COALESCE(t.comments,'') comments
                FROM tracks t LEFT JOIN c ON c.track_id=t.id ORDER BY plays DESC
            """, [lastfmFrom])
            var songs: [[String: Any]] = []
            var artists: [String: [String: Any]] = [:], artistOrder: [String] = []
            var albums: [String: [String: Any]] = [:], albumOrder: [String] = []
            for row in rows {
                let id = row["id"] as? String ?? "", title = row["title"] as? String ?? ""
                let artist = row["artist"] as? String ?? "", album = row["album"] as? String
                let plays = (row["plays"] as? NSNumber)?.intValue ?? 0
                if folded("\(title) \(artist) \(album ?? "")").contains(needle) {
                    songs.append(["track_id": id, "title": title, "artist": artist,
                                  "album": album ?? NSNull(), "year": row["year"] ?? NSNull(), "plays": plays,
                                  "apple_pid": row["apple_pid"] ?? NSNull(), "in_library": row["in_library"] ?? NSNull(),
                                  "rank_weight": row["rank_weight"] ?? 1, "stop_rating_at": row["stop_rating_at"] ?? NSNull(),
                                  "no_rating": row["no_rating"] ?? 0, "comments": row["comments"] ?? ""])
                }
                if !artist.isEmpty && folded(artist).contains(needle) {
                    if artists[artist] == nil {
                        artists[artist] = ["artist": artist, "tracks": 0, "plays": 0]; artistOrder.append(artist)
                    }
                    artists[artist]!["tracks"] = ((artists[artist]!["tracks"] as? NSNumber)?.intValue ?? 0) + 1
                    artists[artist]!["plays"] = ((artists[artist]!["plays"] as? NSNumber)?.intValue ?? 0) + plays
                }
                if let album, !album.isEmpty, folded(album).contains(needle) {
                    let key = artist + "\u{1f}" + album
                    if albums[key] == nil {
                        albums[key] = ["album": album, "artist": artist, "tracks": 0,
                                       "year": row["year"] ?? NSNull()]; albumOrder.append(key)
                    }
                    albums[key]!["tracks"] = ((albums[key]!["tracks"] as? NSNumber)?.intValue ?? 0) + 1
                }
            }
            let artistRows = artistOrder.compactMap { artists[$0] }.sorted {
                (($0["plays"] as? NSNumber)?.intValue ?? 0) > (($1["plays"] as? NSNumber)?.intValue ?? 0)
            }
            let albumRows = albumOrder.compactMap { albums[$0] }.sorted {
                (($0["tracks"] as? NSNumber)?.intValue ?? 0) > (($1["tracks"] as? NSNumber)?.intValue ?? 0)
            }
            return [
                "q": query,
                "artists": withEffectiveMetrics(Array(artistRows.prefix(boundedLimit)), from: lastfmFrom, to: "9999-12-31", grouping: .artist),
                "songs": withEffectiveMetrics(Array(songs.prefix(boundedLimit)), from: lastfmFrom, to: "9999-12-31", grouping: .track),
                "albums": withEffectiveMetrics(Array(albumRows.prefix(boundedLimit)), from: lastfmFrom, to: "9999-12-31", grouping: .album),
            ]
        }
    }

    func localTitleRules() -> [String: Any] {
        localQueue.sync {
            ["rules": queryRows("""
                SELECT a.key_title from_key,MIN(a.key_artist) artist_key,a.track_id,t.title,
                  COALESCE(t.album_artist,t.artist) artist
                FROM aliases a JOIN tracks t ON t.id=a.track_id WHERE a.origin='rule'
                GROUP BY a.key_title,a.track_id ORDER BY a.key_title
            """)]
        }
    }

    func localArtistDetail(artist: String, asOf: String, lastfmFrom: String) -> [String: Any]? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let formatter = DateFormatter()
        formatter.calendar = calendar; formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0); formatter.dateFormat = "yyyy-MM-dd"
        guard let asOfDate = formatter.date(from: asOf) else { return nil }
        func day(_ date: Date) -> String { formatter.string(from: date) }
        let weekdayOffset = (calendar.component(.weekday, from: asOfDate) + 5) % 7
        let mondayDate = calendar.date(byAdding: .day, value: -weekdayOffset, to: asOfDate)!
        let sunday = day(calendar.date(byAdding: .day, value: 6, to: mondayDate)!)
        let monthStart = String(asOf.prefix(8)) + "01"
        let monthStartDate = formatter.date(from: monthStart)!
        let monthEnd = day(calendar.date(byAdding: .day, value: -1,
            to: calendar.date(byAdding: .month, value: 1, to: monthStartDate)!)!)

        let atRows = localArtistAllTime(asOf: asOf, lastfmFrom: lastfmFrom, limit: 10_000)
        func chart(_ window: String, _ date: String = "") -> [[String: Any]] {
            (localArtistChart(window: window, asOf: date.isEmpty ? asOf : date,
                lastfmFrom: lastfmFrom, limit: 10_000)["rows"] as? [[String: Any]]) ?? []
        }
        let ftRows = chart("ft0424"), d7Rows = chart("7d"), m1Rows = chart("1m"), d100Rows = chart("100d")
        let weekRows = chart("week", sunday), monthRows = chart("month", monthEnd)
        let songRows = localAllTime(asOf: asOf, lastfmFrom: lastfmFrom, mode: "at", limit: 10_000)
        func own(_ rows: [[String: Any]]) -> [String: Any]? { rows.first { ($0["artist"] as? String) == artist } }
        func rank(_ rows: [[String: Any]]) -> Int? { (own(rows)?["rank"] as? NSNumber)?.intValue }
        let at = own(atRows)

        let raw: (life: [String: Any], months: [[String: Any]], totals: [[String: Any]], weeks: [[String: Any]], library: [String: Any]) = localQueue.sync {
            var life = queryRows("""
                SELECT COUNT(*) plays,MIN(p.play_date) first,MAX(p.play_date) last,COUNT(DISTINCT p.play_date) days,
                  SUM(COALESCE(t.duration_s,0))/3600.0 hours
                FROM tracks t CROSS JOIN plays p ON p.track_id=t.id
                WHERE p.deleted_at IS NULL AND COALESCE(t.album_artist,t.artist)=? AND p.play_date<=?
            """, [artist, asOf]).first ?? [:]
            life["artist"] = artist
            life = withEffectiveMetrics([life], from: "0000-01-01", to: asOf, grouping: .artist).first ?? life
            let rawMonths = queryRows("""
                SELECT substr(p.play_date,1,7) month,COUNT(*) plays,
                  ROUND(SUM(COALESCE(t.duration_s,0))/3600.0,2) hours
                FROM tracks t CROSS JOIN plays p ON p.track_id=t.id
                WHERE p.deleted_at IS NULL AND COALESCE(t.album_artist,t.artist)=? AND p.play_date<=?
                GROUP BY 1 ORDER BY 1
            """, [artist, asOf])
            let months = rawMonths.map { source -> [String: Any] in
                guard let month = source["month"] as? String,
                      let start = formatter.date(from: month + "-01"),
                      let next = calendar.date(byAdding: .month, value: 1, to: start),
                      let end = calendar.date(byAdding: .day, value: -1, to: next) else { return source }
                var row = source; row["artist"] = artist
                return withEffectiveMetrics([row], from: month + "-01", to: min(day(end),asOf), grouping: .artist).first ?? row
            }
            let totals = queryRows("""
                SELECT substr(p.play_date,1,7) month,ROUND(SUM(COALESCE(t.duration_s,0))/3600.0,2) hours
                FROM plays p JOIN tracks t ON t.id=p.track_id
                WHERE p.deleted_at IS NULL AND p.play_date<=? GROUP BY 1 ORDER BY 1
            """, [asOf])
            let weekFrom = day(calendar.date(byAdding: .day, value: -7 * 25, to: mondayDate)!)
            let rawWeeks = queryRows("""
                SELECT date(p.play_date,'-'||((CAST(strftime('%w',p.play_date) AS INTEGER)+6)%7)||' days') week,
                  COUNT(*) plays,SUM(COALESCE(t.duration_s,0))/3600.0 hours FROM tracks t CROSS JOIN plays p ON p.track_id=t.id
                WHERE p.deleted_at IS NULL AND COALESCE(t.album_artist,t.artist)=?
                  AND p.play_date BETWEEN ? AND ? GROUP BY 1 ORDER BY 1
            """, [artist, weekFrom, asOf])
            let weeks = rawWeeks.map { source -> [String: Any] in
                guard let week = source["week"] as? String,
                      let start = formatter.date(from: week),
                      let end = calendar.date(byAdding: .day, value: 6, to: start) else { return source }
                var row = source; row["artist"] = artist
                return withEffectiveMetrics([row], from: week, to: min(day(end),asOf), grouping: .artist).first ?? row
            }
            let library = queryRows("""
                SELECT COUNT(*) tracks,COUNT(DISTINCT album) albums,MIN(date_added) first_added,
                  GROUP_CONCAT(DISTINCT genre) genres FROM tracks
                WHERE COALESCE(album_artist,artist)=? AND in_library=1
            """, [artist]).first ?? [:]
            return (life, months, totals, weeks, library)
        }
        let lifePlays = (raw.life["plays"] as? NSNumber)?.intValue ?? 0
        guard at != nil || lifePlays > 0 else { return nil }
        let ft = rank(ftRows), d7 = rank(d7Rows), m1 = rank(m1Rows), d100 = rank(d100Rows)
        func atMost(_ value: Int?, _ maximum: Int) -> Bool { value != nil && value! <= maximum }
        func outside15(_ value: Int?) -> Bool { value == nil || value! > 15 }
        let hot = (atMost(d100, 12) && atMost(m1, 8)) || (atMost(d7, 4) && atMost(m1, 8))
        let forgotten = atMost(ft, 10) && outside15(d7) && outside15(m1) && outside15(d100)
        var mine: [String: [String: Any]] = [:]
        for row in raw.months { if let month = row["month"] as? String { mine[month] = row } }
        let months: [[String: Any]] = raw.totals.compactMap { total in
            guard let month = total["month"] as? String else { return nil }
            let own = mine[month]
            var row = own ?? ["month":month,"plays":0,"hours":0]
            row["month"] = month
            row["totalHours"] = total["hours"] ?? 0
            for key in ["rawPlays","bonusPlays","effectivePlays","rawDurationMs","bonusDurationMs","effectiveDurationMs"] where row[key] == nil {
                row[key] = 0
            }
            return row
        }
        var avgGap: Any = NSNull()
        if ((raw.life["days"] as? NSNumber)?.intValue ?? 0) > 1,
           let first = raw.life["first"] as? String, let last = raw.life["last"] as? String,
           let firstDate = formatter.date(from: first), let lastDate = formatter.date(from: last) {
            let days = (raw.life["days"] as? NSNumber)?.doubleValue ?? 1
            avgGap = (((lastDate.timeIntervalSince(firstDate) / 86_400.0 / (days - 1)) * 10).rounded() / 10)
        }
        let allTime: Any = at.map {
            [
                "plays": $0["plays"] ?? 0, "hours": $0["hours"] ?? 0,
                "rawPlays": $0["rawPlays"] ?? $0["plays"] ?? 0,
                "bonusPlays": $0["bonusPlays"] ?? 0,
                "effectivePlays": $0["effectivePlays"] ?? $0["plays"] ?? 0,
                "rawDurationMs": $0["rawDurationMs"] ?? 0,
                "bonusDurationMs": $0["bonusDurationMs"] ?? 0,
                "effectiveDurationMs": $0["effectiveDurationMs"] ?? 0,
            ] as [String: Any]
        } ?? NSNull()
        func nullableRank(_ value: Int?) -> Any { value.map { $0 as Any } ?? NSNull() }
        let ranks: [String: Any] = [
            "week": nullableRank(rank(weekRows)),
            "month": nullableRank(rank(monthRows)),
            "at": nullableRank(rank(atRows)),
            "ft0424": nullableRank(ft),
            "d7": nullableRank(d7),
            "m1": nullableRank(m1),
            "d100": nullableRank(d100),
        ]
        let topSongs: [[String: Any]] = Array(songRows
            .filter { ($0["artist"] as? String) == artist }
            .prefix(10))
        var result: [String: Any] = [:]
        result["artist"] = artist
        result["asOf"] = asOf
        result["ranks"] = ranks
        result["flag"] = (hot ? "*" : "") + (forgotten ? "!!!" : "")
        result["allTime"] = allTime
        result["logged"] = raw.life
        result["avgGapDays"] = avgGap
        result["library"] = raw.library
        result["months"] = months
        result["weeks"] = raw.weeks
        result["topSongs"] = topSongs
        return result
    }

    private func allTimeRankingCTE(mode: String, formula: AllTimeFormula) -> String {
        let pc = mode == "ft0424" ? "pc_log" : "pc_at"
        return """
            WITH RECURSIVE \(inactivityInputs(mode: mode)),\(inactivityCTEs(formula)), counts AS (
              SELECT p.track_id,COUNT(*) pc_log,SUM(p.play_date>=?2) pc_since,
                SUM((1000-\(sleepCreditSQL()))/1000.0) sleep_log,
                SUM(CASE WHEN p.play_date>=?2 THEN (1000-\(sleepCreditSQL()))/1000.0 ELSE 0 END) sleep_since
              FROM plays p JOIN tracks cutoff ON cutoff.id=p.track_id
              WHERE p.deleted_at IS NULL AND p.track_id IS NOT NULL AND p.play_date<=?1
                AND (cutoff.stop_rating_at IS NULL OR p.play_date<substr(cutoff.stop_rating_at,1,10)
                  OR (p.play_date=substr(cutoff.stop_rating_at,1,10)
                    AND (p.played_at IS NULL OR p.played_at<=CAST(strftime('%s',replace(cutoff.stop_rating_at,'T',' '),'-7 hours') AS INTEGER))))
              GROUP BY p.track_id
            ), bonus AS (
              SELECT b.track_id,
                SUM(CASE WHEN s.enabled=1 THEN b.bonus_milli_plays ELSE 0 END)/1000.0 bonus_pc,
                SUM(CASE WHEN s.enabled=1 THEN b.bonus_duration_ms ELSE 0 END)/1000.0 bonus_seconds
              FROM bonus_events b JOIN bonus_rule_settings s ON s.rule_type=b.rule_type
              WHERE b.revoked_at IS NULL AND b.award_local_date BETWEEN ?2 AND ?1 GROUP BY b.track_id
            ), base AS (
              SELECT t.id,t.title,COALESCE(t.album_artist,t.artist) artist,
                COALESCE(t.album_artist,'') album_artist,COALESCE(t.album,'') album,
                COALESCE(t.comments,'') comments,t.no_rating,COALESCE(t.genre,'') genre,
                COALESCE(t.duration_s,0) dur,COALESCE(c.pc_log,0) pc_log,COALESCE(c.sleep_log,0) sleep_log,
                COALESCE(c.\(mode == "ft0424" ? "sleep_log" : "sleep_since"),0) sleep_plays,
                COALESCE(t.rank_weight_override,t.rank_weight_custom,t.rank_weight,1) rank_weight,
                t.plays_to_12_2024+COALESCE(c.pc_since,0) pc_at,
                COALESCE(b.bonus_pc,0) bonus_pc,COALESCE(b.bonus_seconds,0) bonus_seconds
              FROM tracks t LEFT JOIN counts c ON c.track_id=t.id LEFT JOIN bonus b ON b.track_id=t.id
              WHERE t.title NOT LIKE '%archive%' AND COALESCE(t.album,'') NOT LIKE '%archive%'
            ), m AS (
              SELECT base.*,COALESCE(d.inactivity_milli,0)/1000.0 inactivity_plays,COALESCE(d.inactivity_ms,0) inactivity_ms,
                \(pc) pc,(\(pc)+bonus_pc) effective_pc,MAX(0,(\(pc)+bonus_pc-sleep_plays)*rank_weight-COALESCE(d.inactivity_milli,0)/1000.0) rank_pc,
                dur*\(pc)/60.0 ts,MAX(0,(dur*(\(pc)-sleep_plays)+bonus_seconds)*rank_weight-COALESCE(d.inactivity_ms,0)/1000.0)/60.0 rank_ts,
                dur*pc_log/60.0 ts_log,(dur*(pc_log-sleep_log)+bonus_seconds)*rank_weight/60.0 rank_ts_log
              FROM base LEFT JOIN decay_totals d ON d.track_id=base.id
            ), lv AS (
              SELECT *,CASE WHEN dur<\(formula.shortMinutes*60) THEN
                CASE WHEN rank_pc>=\(formula.shortLevel20) THEN 20 WHEN rank_pc>=\(formula.shortLevel15) THEN 15
                  WHEN rank_pc>=\(formula.shortLevel12) THEN 12 WHEN rank_pc>0 THEN CAST(rank_pc/\(formula.shortLevelStepPlays) AS INTEGER)+1 END
                ELSE CASE WHEN rank_ts>=\(formula.longLevel20) THEN 20 WHEN rank_ts>=\(formula.longLevel15) THEN 15
                  WHEN rank_ts>=\(formula.longLevel12) THEN 12 WHEN rank_ts>0 THEN CAST(rank_ts/\(formula.longLevelStep) AS INTEGER)+1 END END lv,
                (comments LIKE '%Archive%' OR no_rating=1 OR genre LIKE '%NHAC%' OR genre LIKE '%PIANO%') excluded
              FROM m WHERE effective_pc>=\(formula.eligibility)
            ), scored AS (
              SELECT *,lv*\(formula.scoreBase)+RANK() OVER(PARTITION BY lv ORDER BY rank_ts) score FROM lv WHERE lv IS NOT NULL
            )
            SELECT ROW_NUMBER() OVER(ORDER BY score DESC,rank_ts_log DESC,pc DESC,dur DESC) rank,
              id track_id,title,artist,lv level,pc plays,ROUND(ts) minutes,rank_weight,
              inactivity_plays inactivityPlays,inactivity_ms inactivityDurationMs,rank_pc rankingPlays,rank_ts*60000.0 rankingDurationMs
            FROM scored WHERE excluded=0
        """
    }

    private func rankingSnapshotFingerprint(mode: String, asOf: String, lastfmFrom: String) -> String {
        guard let sqlite else { return "" }
        let sql = """
            SELECT
              (SELECT COUNT(*) FROM plays WHERE deleted_at IS NULL) || ':' ||
              COALESCE((SELECT MAX(modified_at) FROM plays), 0) || ':' ||
              COALESCE((SELECT MAX(server_id) FROM plays), 0) || ':' ||
              (SELECT COUNT(*) FROM play_events WHERE sleep_context IS NOT NULL) || ':' ||
              (SELECT COUNT(*) FROM bonus_events WHERE revoked_at IS NULL) || ':' ||
              COALESCE((SELECT SUM(bonus_milli_plays) FROM bonus_events WHERE revoked_at IS NULL), 0) || ':' ||
              COALESCE((SELECT GROUP_CONCAT(rule_type || '=' || enabled, ',') FROM (SELECT rule_type, enabled FROM bonus_rule_settings ORDER BY rule_type)), '') || ':' ||
              (SELECT COUNT(*) FROM tracks) || ':' ||
              COALESCE((SELECT SUM(COALESCE(plays_to_12_2024,0) + COALESCE(no_rating,0)*100000 + COALESCE(duration_s,0) + CAST(ROUND(COALESCE(rank_weight_override,rank_weight_custom,rank_weight,1)*100) AS INTEGER) + LENGTH(COALESCE(stop_rating_at,'')) + LENGTH(COALESCE(comments,''))) FROM tracks), 0) || ':' ||
              COALESCE((SELECT MAX(updated_at) FROM tracks), '') || ':' ||
              COALESCE((SELECT value FROM settings WHERE key='all_time_ranking_formula_v1'), '') || ':' ||
              COALESCE((SELECT value FROM settings WHERE key='inactivity_enabled_v1'), '') || ':' ||
              COALESCE((SELECT value FROM settings WHERE key='sleep_enabled_v1'), '') || ':' ||
              (SELECT COUNT(*) FROM settings WHERE key GLOB 'sleep-play:v1:*' OR key GLOB 'inactivity-revoke:v1:*') || ':' ||
              (SELECT COUNT(*) FROM settings WHERE (key GLOB 'sleep-play:v1:*' OR key GLOB 'inactivity-revoke:v1:*') AND json_extract(value,'$.revokedAt') IS NOT NULL) || ':' ||
              COALESCE((SELECT value FROM local_sync_state WHERE key='cursor'), '0')
        """
        var stmt: OpaquePointer?
        defer { sqlite3_finalize(stmt) }
        guard sqlite3_prepare_v2(sqlite, sql, -1, &stmt, nil) == SQLITE_OK,
              sqlite3_step(stmt) == SQLITE_ROW,
              let fp = text(stmt, 0) else { return "" }
        return "trs-v1|\(mode)|\(asOf)|\(lastfmFrom)|\(fp)"
    }

    private var rankingSnapshotFastStamp: [String: (changes: Int32, dataVersion: Int, asOf: String, lastfmFrom: String)] = [:]

    private func ensureTrackRankingSnapshot(mode: String, asOf: String, lastfmFrom: String) -> Bool {
        guard let sqlite else { return false }
        let currentChanges = sqlite3_total_changes(sqlite)
        let currentDataVersion = scalar("PRAGMA data_version")
        if let stamp = rankingSnapshotFastStamp[mode],
           stamp.changes == currentChanges,
           stamp.dataVersion == currentDataVersion,
           stamp.asOf == asOf,
           stamp.lastfmFrom == lastfmFrom {
            return true
        }
        let fp = rankingSnapshotFingerprint(mode: mode, asOf: asOf, lastfmFrom: lastfmFrom)
        guard !fp.isEmpty else { return false }
        var checkStmt: OpaquePointer?
        if sqlite3_prepare_v2(sqlite, "SELECT fingerprint FROM track_ranking_snapshot_meta WHERE mode=?1", -1, &checkStmt, nil) == SQLITE_OK {
            bind(mode, at: 1, to: checkStmt)
            if sqlite3_step(checkStmt) == SQLITE_ROW, text(checkStmt, 0) == fp {
                sqlite3_finalize(checkStmt)
                rankingSnapshotFastStamp[mode] = (sqlite3_total_changes(sqlite), scalar("PRAGMA data_version"), asOf, lastfmFrom)
                return true
            }
        }
        sqlite3_finalize(checkStmt)

        let formula = allTimeFormula()
        let cteSql = allTimeRankingCTE(mode: mode, formula: formula)
        guard let selectRange = cteSql.range(of: "SELECT ROW_NUMBER()", options: .backwards) else { return false }
        let withClause = String(cteSql[..<selectRange.lowerBound])
        let finalSelect = String(cteSql[selectRange.lowerBound...]).replacingOccurrences(
            of: "SELECT ROW_NUMBER()",
            with: "SELECT ?3, ROW_NUMBER()"
        )
        let insertSql = """
            \(withClause)
            INSERT INTO track_ranking_snapshot (
              mode,rank,track_id,title,artist,level,plays,minutes,rank_weight,
              inactivity_plays,inactivity_duration_ms,ranking_plays,ranking_duration_ms
            )
            \(finalSelect)
        """
        execute("BEGIN IMMEDIATE")
        var delStmt: OpaquePointer?
        var insStmt: OpaquePointer?
        var metaStmt: OpaquePointer?
        defer {
            sqlite3_finalize(delStmt)
            sqlite3_finalize(insStmt)
            sqlite3_finalize(metaStmt)
        }
        guard sqlite3_prepare_v2(sqlite, "DELETE FROM track_ranking_snapshot WHERE mode=?1", -1, &delStmt, nil) == SQLITE_OK else {
            execute("ROLLBACK"); return false
        }
        bind(mode, at: 1, to: delStmt)
        guard sqlite3_step(delStmt) == SQLITE_DONE else {
            execute("ROLLBACK"); return false
        }
        guard sqlite3_prepare_v2(sqlite, insertSql, -1, &insStmt, nil) == SQLITE_OK else {
            execute("ROLLBACK"); return false
        }
        bind(asOf, at: 1, to: insStmt)
        bind(lastfmFrom, at: 2, to: insStmt)
        bind(mode, at: 3, to: insStmt)
        guard sqlite3_step(insStmt) == SQLITE_DONE else {
            execute("ROLLBACK"); return false
        }
        let metaSql = """
            INSERT OR REPLACE INTO track_ranking_snapshot_meta (mode,fingerprint,as_of,lastfm_from,row_count,rebuilt_at)
            VALUES (?1,?2,?3,?4,(SELECT COUNT(*) FROM track_ranking_snapshot WHERE mode=?1),?5)
        """
        guard sqlite3_prepare_v2(sqlite, metaSql, -1, &metaStmt, nil) == SQLITE_OK else {
            execute("ROLLBACK"); return false
        }
        bind(mode, at: 1, to: metaStmt)
        bind(fp, at: 2, to: metaStmt)
        bind(asOf, at: 3, to: metaStmt)
        bind(lastfmFrom, at: 4, to: metaStmt)
        sqlite3_bind_int64(metaStmt, 5, Int64(Date().timeIntervalSince1970))
        guard sqlite3_step(metaStmt) == SQLITE_DONE else {
            execute("ROLLBACK"); return false
        }
        execute("COMMIT")
        rankingSnapshotFastStamp[mode] = (sqlite3_total_changes(sqlite), scalar("PRAGMA data_version"), asOf, lastfmFrom)
        return true
    }

    private var historicalMonthFastStamp: [String: (changes: Int32, dataVersion: Int, lastfmFrom: String)] = [:]

    private func historicalMonthStructuralFingerprintOnQueue(lastfmFrom: String) -> String {
        guard let sqlite else { return "" }
        let sql = """
            SELECT
              COALESCE((SELECT GROUP_CONCAT(rule_type || '=' || enabled, ',') FROM (SELECT rule_type, enabled FROM bonus_rule_settings ORDER BY rule_type)), '') || ':' ||
              (SELECT COUNT(*) FROM tracks) || ':' ||
              COALESCE((SELECT SUM(
                COALESCE(plays_to_12_2024,0) + COALESCE(no_rating,0)*100000 + COALESCE(duration_s,0) +
                CAST(ROUND(COALESCE(rank_weight_override,rank_weight_custom,rank_weight,1)*100) AS INTEGER) +
                LENGTH(COALESCE(stop_rating_at,'')) + LENGTH(COALESCE(comments,'')) +
                LENGTH(COALESCE(genre,'')) + LENGTH(COALESCE(title,'')) + LENGTH(COALESCE(album,''))
              ) FROM tracks), 0) || ':' ||
              COALESCE((SELECT value FROM settings WHERE key='all_time_ranking_formula_v1'), '') || ':' ||
              COALESCE((SELECT value FROM settings WHERE key='inactivity_enabled_v1'), '') || ':' ||
              COALESCE((SELECT value FROM settings WHERE key='sleep_enabled_v1'), '') || ':' ||
              (SELECT COUNT(*) FROM settings WHERE key GLOB 'inactivity-revoke:v1:*') || ':' ||
              (SELECT COUNT(*) FROM settings WHERE key GLOB 'inactivity-revoke:v1:*' AND json_extract(value,'$.revokedAt') IS NOT NULL)
        """
        var stmt: OpaquePointer?
        defer { sqlite3_finalize(stmt) }
        guard sqlite3_prepare_v2(sqlite, sql, -1, &stmt, nil) == SQLITE_OK,
              sqlite3_step(stmt) == SQLITE_ROW,
              let fp = text(stmt, 0) else { return "" }
        return "hmrc-v1|\(lastfmFrom)|\(fp)"
    }

    private func historicalMonthFingerprintOnQueue(ym: String, monthEndDate: String, baseFp: String) -> String {
        guard let sqlite else { return "" }
        let monthEndUnix = fastMonthEndUnixVN(monthEndDate)
        let sql = """
            SELECT
              (SELECT COUNT(*) FROM plays WHERE deleted_at IS NULL AND play_date <= ?1) || ':' ||
              COALESCE((SELECT MAX(modified_at) FROM plays WHERE deleted_at IS NULL AND play_date <= ?1), 0) || ':' ||
              COALESCE((SELECT MAX(server_id) FROM plays WHERE deleted_at IS NULL AND play_date <= ?1), 0) || ':' ||
              (SELECT COUNT(*) FROM play_events WHERE sleep_context IS NOT NULL AND completed_at <= ?2) || ':' ||
              (SELECT COUNT(*) FROM bonus_events WHERE revoked_at IS NULL AND award_local_date <= ?1) || ':' ||
              COALESCE((SELECT SUM(bonus_milli_plays) FROM bonus_events WHERE revoked_at IS NULL AND award_local_date <= ?1), 0) || ':' ||
              (SELECT COUNT(*) FROM plays p JOIN settings s ON s.key='sleep-play:v1:'||p.server_id WHERE p.deleted_at IS NULL AND p.play_date <= ?1) || ':' ||
              (SELECT COUNT(*) FROM plays p JOIN settings s ON s.key='sleep-play:v1:'||p.server_id WHERE p.deleted_at IS NULL AND p.play_date <= ?1 AND json_extract(s.value,'$.revokedAt') IS NOT NULL)
        """
        var stmt: OpaquePointer?
        defer { sqlite3_finalize(stmt) }
        guard sqlite3_prepare_v2(sqlite, sql, -1, &stmt, nil) == SQLITE_OK else { return "" }
        bind(monthEndDate, at: 1, to: stmt)
        sqlite3_bind_int64(stmt, 2, Int64(monthEndUnix))
        guard sqlite3_step(stmt) == SQLITE_ROW, let periodFp = text(stmt, 0) else { return "" }
        return "\(baseFp)|\(ym)|\(periodFp)"
    }

    private func loadHistoricalMonthRanksOnQueue(
        months: [String],
        focusIDs: [String],
        lastfmFrom: String
    ) -> [(period: String, trackID: String, rank: Int)] {
        guard let sqlite, !months.isEmpty, !focusIDs.isEmpty else { return [] }
        let uniqueMonths = Array(Set(months)).sorted()
        let currentChanges = sqlite3_total_changes(sqlite)
        let currentDataVersion = scalar("PRAGMA data_version")

        let monthsNeedingCheck = uniqueMonths.filter { ym in
            guard let stamp = historicalMonthFastStamp[ym] else { return true }
            return !(stamp.changes == currentChanges && stamp.dataVersion == currentDataVersion && stamp.lastfmFrom == lastfmFrom)
        }

        if !monthsNeedingCheck.isEmpty {
            let baseFp = historicalMonthStructuralFingerprintOnQueue(lastfmFrom: lastfmFrom)
            let placeholders = monthsNeedingCheck.map { _ in "?" }.joined(separator: ",")
            let metaRows = queryRows(
                "SELECT period, fingerprint FROM historical_month_rank_meta WHERE period IN (\(placeholders))",
                monthsNeedingCheck
            )
            var metaByYm: [String: String] = [:]
            for r in metaRows {
                if let p = r["period"] as? String, let fp = r["fingerprint"] as? String {
                    metaByYm[p] = fp
                }
            }

            var staleMonths: [(ym: String, monthEndDate: String, fp: String)] = []
            for ym in monthsNeedingCheck {
                let endDate = fastMonthEnd(ym)
                let fp = historicalMonthFingerprintOnQueue(ym: ym, monthEndDate: endDate, baseFp: baseFp)
                if !fp.isEmpty && metaByYm[ym] == fp {
                    historicalMonthFastStamp[ym] = (currentChanges, currentDataVersion, lastfmFrom)
                } else {
                    staleMonths.append((ym, endDate, fp))
                }
            }

            if !staleMonths.isEmpty {
                let formula = allTimeFormula()
                let cteSql = allTimeRankingCTE(mode: "at", formula: formula)
                if let selectRange = cteSql.range(of: "SELECT ROW_NUMBER()", options: .backwards) {
                    let withClause = String(cteSql[..<selectRange.lowerBound])
                    let insertSql = """
                        \(withClause)
                        INSERT INTO historical_month_rank_cache (period, track_id, rank)
                        SELECT ?3, id, ROW_NUMBER() OVER(ORDER BY score DESC,rank_ts_log DESC,pc DESC,dur DESC)
                        FROM scored WHERE excluded=0
                    """
                    let nowSec = Int64(Date().timeIntervalSince1970)
                    for item in staleMonths {
                        let ok = checkedLocalTransaction {
                            var delStmt: OpaquePointer?
                            var insStmt: OpaquePointer?
                            var metaStmt: OpaquePointer?
                            defer {
                                sqlite3_finalize(delStmt)
                                sqlite3_finalize(insStmt)
                                sqlite3_finalize(metaStmt)
                            }
                            guard sqlite3_prepare_v2(sqlite, "DELETE FROM historical_month_rank_cache WHERE period=?1", -1, &delStmt, nil) == SQLITE_OK else {
                                return false
                            }
                            bind(item.ym, at: 1, to: delStmt)
                            guard sqlite3_step(delStmt) == SQLITE_DONE else { return false }

                            guard sqlite3_prepare_v2(sqlite, insertSql, -1, &insStmt, nil) == SQLITE_OK else {
                                return false
                            }
                            bind(item.monthEndDate, at: 1, to: insStmt)
                            bind(lastfmFrom, at: 2, to: insStmt)
                            bind(item.ym, at: 3, to: insStmt)
                            guard sqlite3_step(insStmt) == SQLITE_DONE else { return false }

                            let metaSql = """
                                INSERT OR REPLACE INTO historical_month_rank_meta (period,fingerprint,row_count,rebuilt_at)
                                VALUES (?1,?2,(SELECT COUNT(*) FROM historical_month_rank_cache WHERE period=?1),?3)
                            """
                            guard sqlite3_prepare_v2(sqlite, metaSql, -1, &metaStmt, nil) == SQLITE_OK else {
                                return false
                            }
                            bind(item.ym, at: 1, to: metaStmt)
                            bind(item.fp, at: 2, to: metaStmt)
                            sqlite3_bind_int64(metaStmt, 3, nowSec)
                            return sqlite3_step(metaStmt) == SQLITE_DONE
                        }
                        if ok {
                            let postChanges = sqlite3_total_changes(sqlite)
                            let postDataVersion = scalar("PRAGMA data_version")
                            historicalMonthFastStamp[item.ym] = (postChanges, postDataVersion, lastfmFrom)
                        }
                    }
                    let finalChanges = sqlite3_total_changes(sqlite)
                    let finalDataVersion = scalar("PRAGMA data_version")
                    for ym in uniqueMonths {
                        if historicalMonthFastStamp[ym] != nil {
                            historicalMonthFastStamp[ym] = (finalChanges, finalDataVersion, lastfmFrom)
                        }
                    }
                }
            }
        }

        let mPlaceholders = uniqueMonths.map { _ in "?" }.joined(separator: ",")
        let tPlaceholders = focusIDs.map { _ in "?" }.joined(separator: ",")
        let rows = queryRows("""
            SELECT period, track_id, rank FROM historical_month_rank_cache
            WHERE period IN (\(mPlaceholders)) AND track_id IN (\(tPlaceholders))
        """, uniqueMonths + focusIDs)
        return rows.compactMap { r in
            guard let period = r["period"] as? String,
                  let tid = r["track_id"] as? String,
                  let rank = (r["rank"] as? NSNumber)?.intValue else { return nil }
            return (period, tid, rank)
        }
    }

    func localAllTimeTrack(trackID: String, asOf: String, lastfmFrom: String, mode: String) -> [String: Any]? {
        let fastRow: [String: Any]? = localQueue.sync {
            guard let sqlite else { return nil }
            let isLiveToday = asOf == Self.vietnamDate(Int(Date().timeIntervalSince1970))
            guard isLiveToday && ensureTrackRankingSnapshot(mode: mode, asOf: asOf, lastfmFrom: lastfmFrom) else {
                return nil
            }
            let snapSql = """
                SELECT rank,track_id,title,artist,level,plays,minutes,rank_weight,
                  inactivity_plays,inactivity_duration_ms,ranking_plays,ranking_duration_ms
                FROM track_ranking_snapshot WHERE mode=?1 AND track_id=?2 LIMIT 1
            """
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            guard sqlite3_prepare_v2(sqlite, snapSql, -1, &statement, nil) == SQLITE_OK else { return nil }
            bind(mode, at: 1, to: statement)
            bind(trackID, at: 2, to: statement)
            guard sqlite3_step(statement) == SQLITE_ROW else { return ["__not_found": true] }
            let row: [String: Any] = [
                "rank": integer(statement, 0) ?? 0, "track_id": text(statement, 1) ?? "",
                "title": text(statement, 2) ?? "", "artist": (text(statement, 3) as Any?) ?? NSNull(),
                "level": integer(statement, 4) ?? 0, "plays": integer(statement, 5) ?? 0,
                "minutes": integer(statement, 6) ?? 0,
                "rank_weight": sqlite3_column_double(statement, 7),
                "inactivityPlays": sqlite3_column_double(statement, 8),
                "inactivityDurationMs": sqlite3_column_double(statement, 9),
                "rankingPlays": sqlite3_column_double(statement, 10),
                "rankingDurationMs": sqlite3_column_double(statement, 11),
            ]
            return withEffectiveMetrics([row], from: lastfmFrom, to: asOf, grouping: .track).first
        }
        if let fastRow {
            if fastRow["__not_found"] != nil { return nil }
            return fastRow
        }
        return localAllTime(asOf: asOf, lastfmFrom: lastfmFrom, mode: mode, limit: 10_000)
            .first { ($0["track_id"] as? String) == trackID }
    }

    func localAllTime(asOf: String, lastfmFrom: String, mode: String, limit: Int, rankOnly: Bool = false) -> [[String: Any]] {
        localQueue.sync {
            guard let sqlite else { return [] }
            let boundedLimit = Int32(max(1, min(10_000, limit)))
            let isLiveToday = asOf == Self.vietnamDate(Int(Date().timeIntervalSince1970))
            if isLiveToday && ensureTrackRankingSnapshot(mode: mode, asOf: asOf, lastfmFrom: lastfmFrom) {
                let snapSql = rankOnly
                    ? "SELECT rank,track_id FROM track_ranking_snapshot WHERE mode=?1 ORDER BY rank LIMIT ?2"
                    : """
                        SELECT rank,track_id,title,artist,level,plays,minutes,rank_weight,
                          inactivity_plays,inactivity_duration_ms,ranking_plays,ranking_duration_ms
                        FROM track_ranking_snapshot WHERE mode=?1 ORDER BY rank LIMIT ?2
                      """
                var statement: OpaquePointer?
                defer { sqlite3_finalize(statement) }
                if sqlite3_prepare_v2(sqlite, snapSql, -1, &statement, nil) == SQLITE_OK {
                    bind(mode, at: 1, to: statement)
                    sqlite3_bind_int(statement, 2, boundedLimit)
                    var rows: [[String: Any]] = []
                    while sqlite3_step(statement) == SQLITE_ROW {
                        if rankOnly {
                            rows.append(["rank": integer(statement, 0) ?? 0, "track_id": text(statement, 1) ?? ""])
                            continue
                        }
                        rows.append([
                            "rank": integer(statement, 0) ?? 0, "track_id": text(statement, 1) ?? "",
                            "title": text(statement, 2) ?? "", "artist": (text(statement, 3) as Any?) ?? NSNull(),
                            "level": integer(statement, 4) ?? 0, "plays": integer(statement, 5) ?? 0,
                            "minutes": integer(statement, 6) ?? 0,
                            "rank_weight": sqlite3_column_double(statement, 7),
                            "inactivityPlays": sqlite3_column_double(statement, 8),
                            "inactivityDurationMs": sqlite3_column_double(statement, 9),
                            "rankingPlays": sqlite3_column_double(statement, 10),
                            "rankingDurationMs": sqlite3_column_double(statement, 11),
                        ])
                    }
                    return rankOnly ? rows : withEffectiveMetrics(rows, from: lastfmFrom, to: asOf, grouping: .track)
                }
            }
            let formula = allTimeFormula()
            let sql = "\(allTimeRankingCTE(mode: mode, formula: formula)) ORDER BY rank LIMIT ?3"
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            guard sqlite3_prepare_v2(sqlite, sql, -1, &statement, nil) == SQLITE_OK else { return [] }
            bind(asOf, at: 1, to: statement)
            bind(lastfmFrom, at: 2, to: statement)
            sqlite3_bind_int(statement, 3, boundedLimit)
            var rows: [[String: Any]] = []
            while sqlite3_step(statement) == SQLITE_ROW {
                if rankOnly {
                    rows.append(["rank": integer(statement, 0) ?? 0, "track_id": text(statement, 1) ?? ""])
                    continue
                }
                rows.append([
                    "rank": integer(statement, 0) ?? 0, "track_id": text(statement, 1) ?? "",
                    "title": text(statement, 2) ?? "", "artist": (text(statement, 3) as Any?) ?? NSNull(),
                    "level": integer(statement, 4) ?? 0, "plays": integer(statement, 5) ?? 0,
                    "minutes": integer(statement, 6) ?? 0,
                    "rank_weight": sqlite3_column_double(statement, 7),
                    "inactivityPlays": sqlite3_column_double(statement, 8),
                    "inactivityDurationMs": sqlite3_column_double(statement, 9),
                    "rankingPlays": sqlite3_column_double(statement, 10),
                    "rankingDurationMs": sqlite3_column_double(statement, 11),
                ])
            }
            return rankOnly ? rows : withEffectiveMetrics(rows, from: lastfmFrom, to: asOf, grouping: .track)
        }
    }

    func localArtistAllTime(asOf: String, lastfmFrom: String, limit: Int) -> [[String: Any]] {
        localQueue.sync {
            guard let sqlite else { return [] }
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            guard sqlite3_prepare_v2(sqlite, """
                WITH since AS (
                  SELECT track_id,COUNT(*) n FROM plays
                  WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date>=?2 AND play_date<=?1 GROUP BY track_id
                ), a AS (
                  SELECT COALESCE(t.album_artist,t.artist) artist,
                    SUM(COALESCE(t.plays_to_12_2024,0)+COALESCE(s.n,0)) plays,
                    SUM(COALESCE(t.duration_s,0)*(COALESCE(t.plays_to_12_2024,0)+COALESCE(s.n,0)))/3600.0 hours,
                    SUM(COALESCE(t.plays_to_12_2024,0)+COALESCE(s.n,0)>0) tracks
                  FROM tracks t LEFT JOIN since s ON s.track_id=t.id
                  WHERE \(artistRankEligibleSQL("COALESCE(t.album_artist,t.artist)")) AND COALESCE(t.album_artist,t.artist) IS NOT NULL GROUP BY 1
                )
                SELECT RANK() OVER(ORDER BY hours DESC) rank,artist,plays,ROUND(hours,1) hours,tracks
                FROM a WHERE hours>0 AND plays>=30 ORDER BY rank LIMIT ?3
            """, -1, &statement, nil) == SQLITE_OK else { return [] }
            bind(asOf, at: 1, to: statement)
            bind(lastfmFrom, at: 2, to: statement)
            sqlite3_bind_int(statement, 3, 10_000)
            var rows: [[String: Any]] = []
            while sqlite3_step(statement) == SQLITE_ROW {
                rows.append([
                    "rank": integer(statement, 0) ?? 0, "artist": text(statement, 1) ?? "",
                    "plays": integer(statement, 2) ?? 0, "hours": sqlite3_column_double(statement, 3),
                    "tracks": integer(statement, 4) ?? 0,
                ])
            }
            return rerankEffectiveGroups(
                withEffectiveMetrics(rows, from: lastfmFrom, to: asOf, grouping: .artist),
                limit: limit
            )
        }
    }

    func localAlbumAllTime(asOf: String, lastfmFrom: String, limit: Int) -> [[String: Any]] {
        localQueue.sync {
            struct AlbumState {
                var artist: String
                var album: String
                var tracks = 0
                var duration = 0
                var plays = 0
                var seconds = 0.0
                var excluded = false
            }
            let resolver = albumGroupResolver()
            let excludedWords = ["archive", "sopor aeternus collect", "valkyrja", "gone - a collection", "walking cloud", "one step more", "rays of darkness"]
            let excludedGenres = ["nhac", "piano", "classical instru."]
            var albums: [String: AlbumState] = [:]
            for track in queryRows("""
                WITH since AS (
                  SELECT track_id,COUNT(*) n FROM plays
                  WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date>=? AND play_date<=? GROUP BY track_id
                )
                SELECT t.id,t.album_artist artist,t.album,COALESCE(t.duration_s,0) duration_s,
                  COALESCE(t.plays_to_12_2024,0)+COALESCE(s.n,0) plays,COALESCE(t.genre,'') genre
                FROM tracks t LEFT JOIN since s ON s.track_id=t.id
                WHERE t.album_artist IS NOT NULL AND t.album IS NOT NULL
            """, [lastfmFrom, asOf]) {
                guard let artist = track["artist"] as? String,
                      let album = track["album"] as? String else { continue }
                let key = resolver.canonicalKey(artist: artist, album: album)
                let duration = (track["duration_s"] as? NSNumber)?.intValue ?? 0
                let plays = (track["plays"] as? NSNumber)?.intValue ?? 0
                let genre = ((track["genre"] as? String) ?? "").lowercased()
                var state = albums[key] ?? AlbumState(
                    artist: artist,
                    album: resolver.canonicalTitle(artist: artist, album: album)
                )
                // One count per canonical Stats track ID. Editions are a union;
                // duplicate-looking titles are not collapsed or reassigned.
                state.tracks += 1
                state.duration += duration
                state.plays += plays
                state.seconds += Double(duration * plays)
                let lowerAlbum = album.lowercased()
                state.excluded = state.excluded
                    || excludedWords.contains { lowerAlbum.contains($0) }
                    || excludedGenres.contains { genre.contains($0) }
                albums[key] = state
            }
            let activeBonus = localBonusMetrics(from: lastfmFrom, to: asOf).albums
            let ranked = albums.values.compactMap { state -> (AlbumState, Int, Double, Double)? in
                let rawHours = state.seconds / 3_600.0
                let key = resolver.canonicalKey(artist: state.artist, album: state.album)
                let effectiveHours = rawHours + Double(activeBonus[key]?.enabledDurationMs ?? 0) / 3_600_000.0
                guard effectiveHours > 0, state.plays >= 15, !state.excluded else { return nil }
                let level: Int
                if effectiveHours >= 24 { level = 3 }
                else if state.duration >= 2_700 && effectiveHours >= 5 { level = 2 }
                else if (state.duration > 900 && state.duration < 2_700 && effectiveHours >= 2)
                    || (state.duration >= 2_700 && effectiveHours < 5) { level = 1 }
                else { level = 1 }
                return (state, level, rawHours, effectiveHours)
            }.sorted {
                let leftScore = $0.3 * sqrt(Double(min($0.0.tracks, 12)) / 12.0)
                let rightScore = $1.3 * sqrt(Double(min($1.0.tracks, 12)) / 12.0)
                if leftScore != rightScore { return leftScore > rightScore }
                if $0.3 != $1.3 { return $0.3 > $1.3 }
                if $0.0.artist != $1.0.artist { return $0.0.artist < $1.0.artist }
                return $0.0.album < $1.0.album
            }
            var rank = 0
            let rows: [[String: Any]] = ranked.prefix(max(1, min(10_000, limit))).enumerated().map { index, value in
                if index == 0 || value.3 * sqrt(Double(min(value.0.tracks, 12)) / 12.0) != ranked[index - 1].3 * sqrt(Double(min(ranked[index - 1].0.tracks, 12)) / 12.0) || value.3 != ranked[index - 1].3 { rank = index + 1 }
                return [
                    "rank": rank, "album_artist": value.0.artist, "album": value.0.album,
                    "level": value.1, "plays": value.0.plays,
                    "hours": (value.2 * 10).rounded() / 10, "tracks": value.0.tracks,
                ]
            }
            return withEffectiveMetrics(rows, from: lastfmFrom, to: asOf, grouping: .album)
        }
    }

    func localAlbumHistory(asOf: String, lastfmFrom: String, artist: String, album: String, months: Int) -> [String: Any] {
        localQueue.sync {
            struct AlbumState {
                var artist: String
                var album: String
                var tracks: Int
                var duration: Int
                var seconds: Double
                var plays: Int
                var excluded: Bool
            }
            struct RankedAlbum {
                let key: String
                let artist: String
                let album: String
                let seconds: Double
                let score: Double
            }
            let resolver = albumGroupResolver()
            let canonical: (String, String) -> String = { resolver.canonicalTitle(artist: $0, album: $1) }
            let key: (String, String) -> String = { resolver.canonicalKey(artist: $0, album: $1) }
            let excludedWords = ["archive", "sopor aeternus collect", "valkyrja", "gone - a collection", "walking cloud", "one step more", "rays of darkness"]
            let excludedGenres = ["nhac", "piano", "classical instru."]
            var albums: [String: AlbumState] = [:]
            var trackAlbums: [String: String] = [:]
            var trackDurations: [String: Int] = [:]
            for track in queryRows("""
                SELECT id,COALESCE(album_artist,artist) artist,album,COALESCE(duration_s,0) duration_s,
                  COALESCE(plays_to_12_2024,0) plays_to_12_2024,COALESCE(genre,'') genre
                FROM tracks WHERE album IS NOT NULL AND COALESCE(album_artist,artist) IS NOT NULL
            """) {
                guard let trackID = track["id"] as? String,
                      let trackArtist = track["artist"] as? String,
                      let trackAlbum = track["album"] as? String else { continue }
                let albumKey = key(trackArtist, trackAlbum)
                let duration = (track["duration_s"] as? NSNumber)?.intValue ?? 0
                let baseline = (track["plays_to_12_2024"] as? NSNumber)?.intValue ?? 0
                let genre = ((track["genre"] as? String) ?? "").lowercased()
                var state = albums[albumKey] ?? AlbumState(
                    artist: trackArtist, album: canonical(trackArtist, trackAlbum), tracks: 0,
                    duration: 0, seconds: 0, plays:0, excluded: false
                )
                state.tracks += 1
                state.duration += duration
                state.seconds += Double(duration * baseline)
                state.plays += baseline
                let lowerAlbum = trackAlbum.lowercased()
                state.excluded = state.excluded
                    || excludedWords.contains { lowerAlbum.contains($0) }
                    || excludedGenres.contains { genre.contains($0) }
                albums[albumKey] = state
                trackAlbums[trackID] = albumKey
                trackDurations[trackID] = duration
            }
            let targetKey = key(artist, album)
            guard albums[targetKey] != nil else {
                return [
                    "asOf": asOf, "artist": artist, "album": album,
                    "rows": [], "currentRank": NSNull(),
                ]
            }
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(secondsFromGMT: 0)!
            let monthFormatter = DateFormatter()
            monthFormatter.calendar = calendar
            monthFormatter.locale = Locale(identifier: "en_US_POSIX")
            monthFormatter.timeZone = TimeZone(secondsFromGMT: 0)
            monthFormatter.dateFormat = "yyyy-MM"
            let fromMonth = String(lastfmFrom.prefix(7))
            let toMonth = String(asOf.prefix(7))
            var changes: [String: [(key: String, seconds: Double, plays: Int)]] = [:]
            for play in queryRows("""
                SELECT track_id,substr(play_date,1,7) month,COUNT(*) plays
                FROM plays WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date BETWEEN ? AND ?
                GROUP BY track_id,month
            """, [lastfmFrom, asOf]) {
                guard let trackID = play["track_id"] as? String,
                      let period = play["month"] as? String,
                      let albumKey = trackAlbums[trackID] else { continue }
                let count = (play["plays"] as? NSNumber)?.intValue ?? 0
                let seconds = Double((trackDurations[trackID] ?? 0) * count)
                changes[period, default: []].append((albumKey, seconds, count))
            }
            var history: [[String: Any]] = []
            var cumulativeBonusSeconds: [String: Double] = [:]
            var period = fromMonth
            while period <= toMonth {
                var monthSeconds = 0.0, monthPlays = 0
                for change in changes[period] ?? [] {
                    guard var state = albums[change.key] else { continue }
                    state.seconds += change.seconds
                    state.plays += change.plays
                    albums[change.key] = state
                    if change.key == targetKey { monthSeconds += change.seconds; monthPlays += change.plays }
                }
                let periodStart = period + "-01"
                let periodEnd: String
                if let periodDate = monthFormatter.date(from: period),
                   let next = calendar.date(byAdding: .month, value: 1, to: periodDate),
                   let endDate = calendar.date(byAdding: .day, value: -1, to: next) {
                    let dayFormatter = DateFormatter()
                    dayFormatter.calendar = calendar; dayFormatter.locale = Locale(identifier: "en_US_POSIX")
                    dayFormatter.timeZone = TimeZone(secondsFromGMT: 0); dayFormatter.dateFormat = "yyyy-MM-dd"
                    periodEnd = min(dayFormatter.string(from: endDate), asOf)
                } else { periodEnd = asOf }
                let monthBonus = localBonusMetrics(from: periodStart, to: periodEnd).albums
                for (albumKey, metric) in monthBonus {
                    cumulativeBonusSeconds[albumKey, default: 0] += Double(metric.enabledDurationMs) / 1000.0
                }
                var ranked: [RankedAlbum] = []
                for (albumKey, state) in albums where state.seconds > 0 && !state.excluded {
                    let effectiveSeconds = state.seconds + (cumulativeBonusSeconds[albumKey] ?? 0)
                    let level: Int
                    if effectiveSeconds >= 86_400 { level = 3 }
                    else if state.duration >= 2_700 && effectiveSeconds >= 18_000 { level = 2 }
                    else if (state.duration > 900 && state.duration < 2_700 && effectiveSeconds >= 7_200)
                        || (state.duration >= 2_700 && effectiveSeconds < 18_000) { level = 1 }
                    else { level = 0 }
                    if state.plays < 15 { continue }
                    let factor = sqrt(Double(min(state.tracks, 12)) / 12.0)
                    ranked.append(RankedAlbum(
                        key: albumKey, artist: state.artist, album: state.album,
                        seconds: effectiveSeconds, score: effectiveSeconds / 3_600.0 * factor
                    ))
                }
                ranked.sort {
                    if $0.score != $1.score { return $0.score > $1.score }
                    if $0.seconds != $1.seconds { return $0.seconds > $1.seconds }
                    if $0.artist != $1.artist { return $0.artist < $1.artist }
                    return $0.album < $1.album
                }
                var currentRank = 0
                var targetRank: Int?
                for (index, row) in ranked.enumerated() {
                    if index == 0 || row.score != ranked[index - 1].score || row.seconds != ranked[index - 1].seconds {
                        currentRank = index + 1
                    }
                    if row.key == targetKey { targetRank = currentRank }
                }
                let contribution = monthBonus[targetKey] ?? LocalBonusMetric()
                let rawDurationMs = Int((monthSeconds * 1000).rounded())
                history.append([
                    "period": period,
                    "hours": (monthSeconds / 36.0).rounded() / 100.0,
                    "rawPlays": Double(monthPlays), "bonusPlays": Double(contribution.auditMilli) / 1000.0,
                    "effectivePlays": Double(monthPlays) + Double(contribution.enabledMilli) / 1000.0,
                    "rawDurationMs": rawDurationMs, "bonusDurationMs": contribution.auditDurationMs,
                    "effectiveDurationMs": rawDurationMs + contribution.enabledDurationMs,
                    "rank": targetRank.map { $0 as Any } ?? NSNull(),
                ])
                guard let date = monthFormatter.date(from: period),
                      let next = calendar.date(byAdding: .month, value: 1, to: date) else { break }
                period = monthFormatter.string(from: next)
            }
            let rows = Array(history.suffix(max(1, min(60, months))))
            let currentRank: Any = rows.last?["rank"] ?? NSNull()
            return [
                "asOf": asOf, "artist": artist, "album": album,
                "rows": rows, "currentRank": currentRank,
            ]
        }
    }

    func localAlbumHistorySummary(asOf: String, lastfmFrom: String, limit: Int) -> [String: Any] {
        localQueue.sync {
            struct AlbumState {
                var artist: String
                var album: String
                var tracks: Int
                var duration: Int
                var seconds: Double
                var plays: Int
                var excluded: Bool
            }
            struct RankedAlbum {
                let key: String
                let artist: String
                let album: String
                let seconds: Double
                let score: Double
            }
            let resolver = albumGroupResolver()
            let canonical: (String, String) -> String = { resolver.canonicalTitle(artist: $0, album: $1) }
            let albumKey: (String, String) -> String = { resolver.canonicalKey(artist: $0, album: $1) }
            let excludedWords = ["archive", "sopor aeternus collect", "valkyrja", "gone - a collection", "walking cloud", "one step more", "rays of darkness"]
            let excludedGenres = ["nhac", "piano", "classical instru."]
            var albums: [String: AlbumState] = [:]
            var trackAlbums: [String: String] = [:]
            var trackDurations: [String: Int] = [:]
            for track in queryRows("""
                SELECT id,COALESCE(album_artist,artist) artist,album,COALESCE(duration_s,0) duration_s,
                  COALESCE(plays_to_12_2024,0) plays_to_12_2024,COALESCE(genre,'') genre
                FROM tracks WHERE album IS NOT NULL AND COALESCE(album_artist,artist) IS NOT NULL
            """) {
                guard let trackID = track["id"] as? String,
                      let artist = track["artist"] as? String,
                      let album = track["album"] as? String else { continue }
                let key = albumKey(artist, album)
                let duration = (track["duration_s"] as? NSNumber)?.intValue ?? 0
                let baseline = (track["plays_to_12_2024"] as? NSNumber)?.intValue ?? 0
                let genre = ((track["genre"] as? String) ?? "").lowercased()
                var state = albums[key] ?? AlbumState(
                    artist: artist, album: canonical(artist, album), tracks: 0,
                    duration: 0, seconds: 0, plays:0, excluded: false
                )
                state.tracks += 1
                state.duration += duration
                state.seconds += Double(duration * baseline)
                state.plays += baseline
                let lowerAlbum = album.lowercased()
                state.excluded = state.excluded
                    || excludedWords.contains { lowerAlbum.contains($0) }
                    || excludedGenres.contains { genre.contains($0) }
                albums[key] = state
                trackAlbums[trackID] = key
                trackDurations[trackID] = duration
            }
            var changes: [String: [(key: String, seconds: Double, plays:Int)]] = [:]
            for play in queryRows("""
                SELECT track_id,substr(play_date,1,7) month,COUNT(*) plays
                FROM plays WHERE deleted_at IS NULL AND track_id IS NOT NULL AND play_date BETWEEN ? AND ?
                GROUP BY track_id,month
            """, [lastfmFrom, asOf]) {
                guard let trackID = play["track_id"] as? String,
                      let period = play["month"] as? String,
                      let key = trackAlbums[trackID] else { continue }
                let count = (play["plays"] as? NSNumber)?.intValue ?? 0
                changes[period, default: []].append((key, Double((trackDurations[trackID] ?? 0) * count),count))
            }
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = TimeZone(secondsFromGMT: 0)!
            let formatter = DateFormatter()
            formatter.calendar = calendar
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone(secondsFromGMT: 0)
            formatter.dateFormat = "yyyy-MM"
            let currentPeriod = String(asOf.prefix(7))
            var period = String(lastfmFrom.prefix(7))
            var previousRanks: [String: [Int: String]] = [:]
            var current: [(row: RankedAlbum, rank: Int)] = []
            var cumulativeBonusSeconds: [String: Double] = [:]
            while period <= currentPeriod {
                for change in changes[period] ?? [] {
                    guard var state = albums[change.key] else { continue }
                    state.seconds += change.seconds
                    state.plays += change.plays
                    albums[change.key] = state
                }
                if let periodDate = formatter.date(from: period),
                   let next = calendar.date(byAdding: .month, value: 1, to: periodDate),
                   let endDate = calendar.date(byAdding: .day, value: -1, to: next) {
                    let dayFormatter = DateFormatter()
                    dayFormatter.calendar = calendar; dayFormatter.locale = Locale(identifier: "en_US_POSIX")
                    dayFormatter.timeZone = TimeZone(secondsFromGMT: 0); dayFormatter.dateFormat = "yyyy-MM-dd"
                    let periodEnd = min(dayFormatter.string(from: endDate), asOf)
                    for (key, metric) in localBonusMetrics(from: period + "-01", to: periodEnd).albums {
                        cumulativeBonusSeconds[key, default: 0] += Double(metric.enabledDurationMs) / 1000.0
                    }
                }
                var ranked: [RankedAlbum] = []
                for (key, state) in albums where state.seconds > 0 && !state.excluded {
                    let effectiveSeconds = state.seconds + (cumulativeBonusSeconds[key] ?? 0)
                    let level: Int
                    if effectiveSeconds >= 86_400 { level = 3 }
                    else if state.duration >= 2_700 && effectiveSeconds >= 18_000 { level = 2 }
                    else if (state.duration > 900 && state.duration < 2_700 && effectiveSeconds >= 7_200)
                        || (state.duration >= 2_700 && effectiveSeconds < 18_000) { level = 1 }
                    else { level = 0 }
                    if state.plays < 15 { continue }
                    let factor = sqrt(Double(min(state.tracks, 12)) / 12.0)
                    ranked.append(RankedAlbum(
                        key: key, artist: state.artist, album: state.album,
                        seconds: effectiveSeconds, score: effectiveSeconds / 3_600.0 * factor
                    ))
                }
                ranked.sort {
                    if $0.score != $1.score { return $0.score > $1.score }
                    if $0.seconds != $1.seconds { return $0.seconds > $1.seconds }
                    if $0.artist != $1.artist { return $0.artist < $1.artist }
                    return $0.album < $1.album
                }
                var rank = 0
                for (index, row) in ranked.enumerated() {
                    if index == 0 || row.score != ranked[index - 1].score || row.seconds != ranked[index - 1].seconds {
                        rank = index + 1
                    }
                    if period < currentPeriod {
                        if previousRanks[row.key]?[rank] == nil {
                            previousRanks[row.key, default: [:]][rank] = period
                        }
                    } else {
                        current.append((row, rank))
                    }
                }
                guard let date = formatter.date(from: period),
                      let next = calendar.date(byAdding: .month, value: 1, to: date) else { break }
                period = formatter.string(from: next)
            }
            let boundedLimit = max(1, min(500, limit))
            let rows: [[String: Any]] = current.prefix(boundedLimit).map { value in
                let previous = previousRanks[value.row.key]?
                    .filter { $0.key != value.rank }
                    .min { $0.key < $1.key }
                let label = previous.map { rank in
                    let pieces = rank.value.split(separator: "-")
                    return pieces.count == 2 ? "T\(pieces[1])/\(pieces[0].suffix(2))" : rank.value
                }
                return [
                    "key": value.row.artist + "\u{1f}" + value.row.album,
                    "bestRank": previous?.key ?? NSNull(),
                    "bestPeriod": label ?? NSNull(),
                ]
            }
            return ["asOf": asOf, "rows": rows]
        }
    }

    func localReleaseYears() -> [[String: Any]] {
        localQueue.sync {
            guard let sqlite else { return [] }
            var statement: OpaquePointer?
            defer { sqlite3_finalize(statement) }
            guard sqlite3_prepare_v2(sqlite, """
                WITH top_genres AS (
                  SELECT genre FROM tracks
                  WHERE genre IS NOT NULL AND genre NOT IN ('', '0') AND genre NOT LIKE '%NHAC%'
                  GROUP BY genre ORDER BY COUNT(*) DESC LIMIT 8
                )
                SELECT year,
                  CASE WHEN genre IN (SELECT genre FROM top_genres) THEN genre ELSE 'Khác' END genre,
                  COUNT(*) songs
                FROM tracks WHERE year IS NOT NULL AND year > 1900
                GROUP BY 1,2 ORDER BY 1,2
            """, -1, &statement, nil) == SQLITE_OK else { return [] }
            var rows: [[String: Any]] = []
            while sqlite3_step(statement) == SQLITE_ROW {
                rows.append([
                    "year": integer(statement, 0) ?? 0,
                    "genre": text(statement, 1) ?? "Khác",
                    "songs": integer(statement, 2) ?? 0,
                ])
            }
            return rows
        }
    }

    private struct ValidatedPlaylistRoster {
        let schemaVersion: Int
        let generation: String
        let payload: String
        let checksum: String
        let playlistCount: Int
        let itemCount: Int
        let savedAt: Int64
    }

    private struct StoredPlaylistRoster {
        let schemaVersion: Int
        let generation: String
        let payload: String?
        let checksum: String
        let playlistCount: Int
        let itemCount: Int
        let savedAt: Int64
        let totalBytes: Int
    }

    private static func validateLocalPlaylistRoster(_ data: Data) -> ValidatedPlaylistRoster? {
        guard !data.isEmpty, data.count <= localPlaylistRosterMaximumBytes,
              let payload = String(data: data, encoding: .utf8),
              Data(payload.utf8) == data,
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              (root["version"] as? NSNumber)?.intValue == 2,
              let generation = root["generation"] as? String,
              generation == localPlaylistRosterGeneration,
              let savedAtNumber = root["savedAt"] as? NSNumber,
              savedAtNumber.int64Value > 0,
              let snapshot = root["snapshot"] as? [String: Any],
              let source = snapshot["source"] as? String, !source.isEmpty,
              let playlists = snapshot["playlists"] as? [[String: Any]],
              let tracks = snapshot["tracks"] as? [String: Any] else { return nil }

        var itemCount = 0
        for playlist in playlists {
            guard let id = playlist["id"] as? String, !id.isEmpty,
                  let name = playlist["name"] as? String, !name.isEmpty,
                  let items = playlist["items"] as? [String] else { return nil }
            for item in items {
                guard !item.isEmpty, tracks[item] is [String: Any] else { return nil }
            }
            let (next, overflow) = itemCount.addingReportingOverflow(items.count)
            guard !overflow else { return nil }
            itemCount = next
        }
        for (_, rawTrack) in tracks {
            guard let track = rawTrack as? [String: Any],
                  let title = track["title"] as? String, !title.isEmpty else { return nil }
        }
        let checksum = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        return ValidatedPlaylistRoster(
            schemaVersion: 2, generation: generation, payload: payload,
            checksum: checksum, playlistCount: playlists.count,
            itemCount: itemCount, savedAt: savedAtNumber.int64Value
        )
    }

    private func localPlaylistRosterRow(includePayload: Bool) -> StoredPlaylistRoster? {
        guard let sqlite else { return nil }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        let payloadColumn = includePayload ? "payload" : "NULL"
        guard sqlite3_prepare_v2(sqlite, """
            SELECT schema_version,generation,\(payloadColumn),checksum,
              playlist_count,item_count,saved_at,length(CAST(payload AS BLOB))
            FROM local_playlist_roster WHERE singleton=1
        """, -1, &statement, nil) == SQLITE_OK,
              sqlite3_step(statement) == SQLITE_ROW,
              let generation = text(statement, 1),
              let checksum = text(statement, 3) else { return nil }
        return StoredPlaylistRoster(
            schemaVersion: Int(sqlite3_column_int64(statement, 0)),
            generation: generation,
            payload: includePayload ? text(statement, 2) : nil,
            checksum: checksum,
            playlistCount: Int(sqlite3_column_int64(statement, 4)),
            itemCount: Int(sqlite3_column_int64(statement, 5)),
            savedAt: sqlite3_column_int64(statement, 6),
            totalBytes: Int(sqlite3_column_int64(statement, 7))
        )
    }

    private func inactivityMonths(before currentMonth: String) -> Set<String> {
        var result = Set<String>(), year = 2026, month = 7
        while String(format: "%04d-%02d",year,month) < currentMonth {
            result.insert(String(format: "%04d-%02d",year,month))
            month += 1
            if month == 13 { month = 1; year += 1 }
        }
        return result
    }

    private func sleepCreditSQL(_ alias: String = "p", applied: Bool = true) -> String {
        let original = """
        COALESCE((SELECT json_extract(value,'$.creditMilli') FROM settings WHERE key='sleep-play:v1:'||\(alias).server_id),
          (SELECT CASE
            WHEN json_extract(e.sleep_context,'$.mode')='read' THEN CASE
              WHEN CAST(COALESCE(json_extract(e.sleep_context,'$.sessionPosition'),0) AS INTEGER)=1 THEN 700
              WHEN CAST(COALESCE(json_extract(e.sleep_context,'$.sessionPosition'),0) AS INTEGER)=2 THEN 600
              WHEN CAST(COALESCE(json_extract(e.sleep_context,'$.sessionPosition'),0) AS INTEGER)>=3 THEN 500
              ELSE 600 END
            WHEN json_extract(e.sleep_context,'$.mode')='work' THEN CASE
              WHEN CAST(COALESCE(json_extract(e.sleep_context,'$.sessionPosition'),0) AS INTEGER)=1 THEN 500
              WHEN CAST(COALESCE(json_extract(e.sleep_context,'$.sessionPosition'),0) AS INTEGER)=2 THEN 400
              WHEN CAST(COALESCE(json_extract(e.sleep_context,'$.sessionPosition'),0) AS INTEGER)>=3 THEN 300
              ELSE 400 END
            WHEN CAST(COALESCE(json_extract(e.sleep_context,'$.queueCount'),0) AS INTEGER)=3
              AND CAST(COALESCE(json_extract(e.sleep_context,'$.sessionPosition'),0) AS INTEGER)>=1 THEN CASE
              WHEN CAST(json_extract(e.sleep_context,'$.sessionPosition') AS INTEGER)=1 THEN 500
              WHEN CAST(json_extract(e.sleep_context,'$.sessionPosition') AS INTEGER)=2 THEN 300
              ELSE 100 END
            WHEN CAST(COALESCE(json_extract(e.sleep_context,'$.queueCount'),0) AS INTEGER)=5
              AND CAST(COALESCE(json_extract(e.sleep_context,'$.sessionPosition'),0) AS INTEGER)>=1 THEN CASE
              WHEN CAST(json_extract(e.sleep_context,'$.sessionPosition') AS INTEGER)=1 THEN 400
              WHEN CAST(json_extract(e.sleep_context,'$.sessionPosition') AS INTEGER)=2 THEN 300
              ELSE 100 END
            ELSE MAX(100,CAST(ROUND(10.0/json_extract(e.sleep_context,'$.queueCount')) AS INTEGER)*100) END
           FROM play_events e WHERE e.event_id=\(alias).play_id AND json_valid(e.sleep_context)=1),1000)
        """
        guard applied else { return original }
        return """
        CASE WHEN \(sleepDisabledSQL) OR EXISTS(SELECT 1 FROM settings WHERE key='sleep-play:v1:'||\(alias).server_id
          AND json_extract(value,'$.revokedAt') IS NOT NULL) THEN 1000 ELSE \(original) END
        """
    }
    private func sleepProjection(trackID: String, from: Int, to: Int) -> [String: Any] {
        let pending = pendingBonusRevokeEventIDsOnQueue()
        var pendingSessions = Set<String>()
        for event in pending where event.hasPrefix("sleep-native:") {
            let nativeID = String(event.dropFirst("sleep-native:".count))
            let sessions = queryRows("""
              SELECT json_extract(value,'$.sessionId') sessionId FROM settings
              WHERE key GLOB 'sleep-play:v1:*' AND json_extract(value,'$.eventId')=?
              UNION ALL SELECT json_extract(sleep_context,'$.sessionId') FROM play_events WHERE event_id=?
              LIMIT 1
            """, [nativeID,nativeID])
            if let session = sessions.first?["sessionId"] as? String, !session.isEmpty { pendingSessions.insert(session) }
        }
        let rows = queryRows("""
          SELECT 'sleep-native:'||COALESCE((SELECT json_extract(value,'$.eventId') FROM settings WHERE key='sleep-play:v1:'||p.server_id),p.play_id) eventId,
            'sleep' ruleType,p.completed_at awardCompletedAt,
            COALESCE((SELECT json_extract(value,'$.sessionId') FROM settings WHERE key='sleep-play:v1:'||p.server_id),
              (SELECT json_extract(sleep_context,'$.sessionId') FROM play_events WHERE event_id=p.play_id)) sessionId,
            (SELECT json_extract(value,'$.revokedAt') FROM settings WHERE key='sleep-play:v1:'||p.server_id) revokedAt,
            (SELECT json_extract(value,'$.revokeReason') FROM settings WHERE key='sleep-play:v1:'||p.server_id) revokeReason,
            1000-(\(sleepCreditSQL())) appliedMilliPlays,
            1000-\(sleepCreditSQL(applied: false)) deductionMilliPlays,(1000-\(sleepCreditSQL(applied: false)))*p.duration deductionDurationMs,
            COALESCE((SELECT json_extract(value,'$.queueCount') FROM settings WHERE key='sleep-play:v1:'||p.server_id),
              (SELECT json_extract(sleep_context,'$.queueCount') FROM play_events WHERE event_id=p.play_id)) queueCount,
            COALESCE((SELECT json_extract(value,'$.mode') FROM settings WHERE key='sleep-play:v1:'||p.server_id),
              (SELECT json_extract(sleep_context,'$.mode') FROM play_events WHERE event_id=p.play_id)) sleepMode,
            COALESCE((SELECT json_extract(value,'$.sessionPosition') FROM settings WHERE key='sleep-play:v1:'||p.server_id),
              (SELECT json_extract(sleep_context,'$.sessionPosition') FROM play_events WHERE event_id=p.play_id)) sessionPosition
          FROM plays p WHERE p.track_id=? AND p.deleted_at IS NULL AND p.completed_at BETWEEN ? AND ?
            AND \(sleepCreditSQL(applied: false))<1000 ORDER BY p.completed_at DESC
        """, [trackID,from,to]).map { source -> [String: Any] in
            var row = source
            if let id = row["eventId"] as? String, pending.contains(id) { row["pendingRevoke"] = true }
            if let session = row["sessionId"] as? String, pendingSessions.contains(session),
               !(row["revokedAt"] is String) { row["pendingRevoke"] = true }
            return row
        }
        return ["sleepPlays": rows.reduce(0.0) { $0 + (($1["appliedMilliPlays"] as? NSNumber)?.doubleValue ?? 0) } / 1000,
                "sleepDurationMs": rows.reduce(0.0) { $0 + ((($1["appliedMilliPlays"] as? NSNumber)?.doubleValue ?? 0) > 0 ? (($1["deductionDurationMs"] as? NSNumber)?.doubleValue ?? 0) : 0) },
                "sleepEvents": rows]
    }

    private func inactivityInputs(mode: String = "at", trackFilter: String = "") -> String {
        return """
        decay_tracks AS MATERIALIZED (
          SELECT id track_id,COALESCE(duration_s,0) dur,
            COALESCE(rank_weight_override,rank_weight_custom,rank_weight,1) weight,
            \(mode == "ft0424" ? "0" : "COALESCE(plays_to_12_2024,0)") baseline,
            MAX('2024-04-01',COALESCE(substr(date_added,1,10),'2024-04-01')) start_day,
            MIN(?1,COALESCE(substr(stop_rating_at,1,10),?1)) end_day
          FROM tracks WHERE COALESCE(no_rating,0)=0 AND COALESCE(comments,'') NOT LIKE '%Archive%'
            AND title NOT LIKE '%archive%' AND COALESCE(album,'') NOT LIKE '%archive%'
            AND COALESCE(genre,'') NOT LIKE '%NHAC%' AND COALESCE(genre,'') NOT LIKE '%PIANO%' \(trackFilter)
        ), decay_activity AS MATERIALIZED (
          SELECT p.track_id,p.play_date day,
            \(mode == "ft0424" ? sleepCreditSQL() : "CASE WHEN p.play_date<?2 THEN 0 ELSE \(sleepCreditSQL()) END") milli,
            \(mode == "ft0424" ? "t.dur*\(sleepCreditSQL())" : "CASE WHEN p.play_date<?2 THEN 0 ELSE t.dur*\(sleepCreditSQL()) END") duration_ms,
            1 is_play
          FROM plays p JOIN decay_tracks t USING(track_id)
          WHERE p.deleted_at IS NULL AND p.play_date<=t.end_day AND p.play_date>='2024-04-01'
          UNION ALL
          SELECT b.track_id,b.award_local_date,b.bonus_milli_plays,b.bonus_duration_ms,0
          FROM bonus_events b JOIN bonus_rule_settings s ON s.rule_type=b.rule_type AND s.enabled=1
          JOIN decay_tracks t USING(track_id)
          WHERE b.revoked_at IS NULL AND b.award_local_date<=t.end_day \(mode == "ft0424" ? "" : "AND b.award_local_date>=?2")
        ), decay_global_days AS MATERIALIZED (
          SELECT DISTINCT p.play_date day
          FROM plays p
          WHERE p.deleted_at IS NULL AND p.play_date IS NOT NULL
            AND COALESCE(p.play_id,'') NOT LIKE 'apple-music:count:%'
        )
        """
    }

    // Caller owns localQueue. Query is read-only; revocations live in synced settings.
    private func inactivityProjection(trackID: String, to: Int?) -> [String: Any] {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 7 * 3600)
        formatter.dateFormat = "yyyy-MM-dd"
        let asOf = formatter.string(from: Date(timeIntervalSince1970: Double(min(to ?? Int(Date().timeIntervalSince1970),Int(Date().timeIntervalSince1970)))))
        let pending = pendingBonusRevokeEventIDsOnQueue()
        let rows = queryRows("""
          WITH RECURSIVE \(inactivityInputs(trackFilter: "AND id=?3")),\(inactivityCTEs(allTimeFormula()))
          SELECT 'inactivity:v1:'||l.track_id||':'||l.day eventId,'inactivity' ruleType,
            l.day awardLocalDate,CAST(strftime('%s',l.day||' 00:00:00','-7 hours') AS INTEGER) awardCompletedAt,
            l.level,l.anchor anchorDay,l.prev_day periodStart,l.k periodIndex,l.active_days activeDays,
            l.base_milli baseMilli,t.dur durationSeconds,l.policy_version policyVersion,
            COALESCE(json_extract(s.value,'$.amountMilli'),l.assessed_milli) deductionMilliPlays,
            l.amount_milli*CASE WHEN \(inactivityDisabledSQL) THEN 0 ELSE 1 END appliedMilliPlays,
            CAST(l.amount_milli*t.dur AS INTEGER) deductionDurationMs,
            json_extract(s.value,'$.revokedAt') revokedAt,json_extract(s.value,'$.reason') revokeReason
          FROM decay_ledger l JOIN decay_tracks t USING(track_id)
          LEFT JOIN settings s ON s.key='inactivity:v1:'||l.track_id||':'||l.day
          WHERE l.seq>0 AND (l.assessed_milli>0 OR s.key IS NOT NULL) ORDER BY l.day DESC
        """, [asOf,stateValue("lastfm_from") ?? "2024-12-02",trackID]).map { source -> [String: Any] in
            var row = source
            if let id = row["eventId"] as? String, pending.contains(id) { row["pendingRevoke"] = true }
            return row
        }
        return [
            "inactivityPlays": rows.reduce(0.0) { $0 + (($1["appliedMilliPlays"] as? NSNumber)?.doubleValue ?? 0) } / 1000,
            "inactivityDurationMs": rows.reduce(0.0) { $0 + ((($1["appliedMilliPlays"] as? NSNumber)?.doubleValue ?? 0) > 0 ? (($1["deductionDurationMs"] as? NSNumber)?.doubleValue ?? 0) : 0) },
            "deductionEvents": rows,
        ]
    }

    // BEGIN GENERATED INACTIVITY SQL
    private func inactivityCTEs(_ formula: AllTimeFormula, v2From: String = "2024-04-01") -> String {
        let pc = "MAX(0,d.available_milli-l.total_milli)/1000.0"
        let minutes = "MAX(0,d.available_ms-l.total_ms)/60000.0"
        let level = """
        CASE WHEN d.dur<\(formula.shortMinutes * 60) THEN CASE
          WHEN \(pc)>=\(formula.shortLevel20) THEN 20 WHEN \(pc)>=\(formula.shortLevel15) THEN 15
          WHEN \(pc)>=\(formula.shortLevel12) THEN 12 WHEN \(pc)>0 THEN CAST((\(pc))/\(formula.shortLevelStepPlays) AS INTEGER)+1 ELSE 0 END
          ELSE CASE WHEN \(minutes)>=\(formula.longLevel20) THEN 20 WHEN \(minutes)>=\(formula.longLevel15) THEN 15
          WHEN \(minutes)>=\(formula.longLevel12) THEN 12 WHEN \(minutes)>0 THEN CAST((\(minutes))/\(formula.longLevelStep) AS INTEGER)+1 ELSE 0 END END
        """
        let rate = "CASE WHEN (\(level))>=20 THEN 700 WHEN (\(level))>=15 THEN 600 WHEN (\(level))>=12 THEN 500 WHEN (\(level))>=10 THEN 400 WHEN (\(level))=9 THEN 300 WHEN (\(level))=8 THEN 200 WHEN (\(level))>=5 THEN 100 ELSE 0 END"
        let t4 = "CASE WHEN d.k<=0 OR d.k>=37 THEN 0 WHEN d.k<=6 THEN 4 WHEN d.k<=12 THEN 3 WHEN d.k<=24 THEN 2 ELSE 1 END"
        let a4 = "CASE WHEN d.active_days<=0 THEN 0 WHEN d.active_days<=4 THEN 1 WHEN d.active_days<=9 THEN 2 WHEN d.active_days<=14 THEN 3 ELSE 4 END"
        let durMs = "CAST(ROUND(d.dur*1000) AS INTEGER)"
        let denom = "(16*MAX(600000,\(durMs)))"
        let num = "((\(rate))*(\(t4))*(\(a4))*600000)"
        let v2Requested = "CASE WHEN d.dur<=0 THEN 0 ELSE CAST((2*\(num)+\(denom))/(2*\(denom)) AS INTEGER) END"
        let requested = "CASE WHEN d.day>='\(v2From)' THEN (\(v2Requested)) ELSE (\(rate)) END"
        let capRemain = "MAX(0,CAST(d.available_milli*0.10 AS INTEGER)-l.total_milli)"
        let amount = "MAX(0,MIN((\(requested)),\(capRemain),d.available_milli-l.total_milli,CASE WHEN d.dur>0 THEN (d.available_ms-l.total_ms)/d.dur ELSE 0 END))"
        let applied = "CASE WHEN EXISTS(SELECT 1 FROM settings WHERE key='inactivity:v1:'||d.track_id||':'||d.day) THEN 0 ELSE \(amount) END"
        let shortSec = formula.shortMinutes * 60
        let minShortMilli = 4 * formula.shortLevelStepPlays * 1000
        let minLongMs = 4 * formula.longLevelStep * 60000
        return """
        decay_track_totals AS (
          SELECT track_id,SUM(milli) m,SUM(duration_ms) ms FROM decay_activity GROUP BY track_id
        ), decay_elig AS MATERIALIZED (
          SELECT t.* FROM decay_tracks t LEFT JOIN decay_track_totals a USING(track_id)
          WHERE (t.dur<\(shortSec) AND (t.baseline*1000+COALESCE(a.m,0))*t.weight>=\(minShortMilli))
             OR (t.dur>=\(shortSec) AND (t.baseline*t.dur*1000+COALESCE(a.ms,0))*t.weight>=\(minLongMs))
        ), decay_play_counts AS (
          SELECT a.track_id,a.day,COUNT(*) cnt FROM decay_activity a JOIN decay_elig t USING(track_id) WHERE a.is_play=1 GROUP BY a.track_id,a.day
        ), decay_anchors AS (
          SELECT track_id,start_day day FROM decay_elig WHERE start_day<=end_day
          UNION
          SELECT a.track_id,a.day FROM decay_play_counts a JOIN decay_elig t USING(track_id)
          WHERE a.day>t.start_day AND a.day<=t.end_day
        ), decay_burst_days AS (
          SELECT track_id,day,MAX(is_anchor) is_anchor,SUM(cnt) cnt FROM (
            SELECT track_id,day,1 is_anchor,0 cnt FROM decay_anchors
            UNION ALL
            SELECT c.track_id,c.day,0 is_anchor,c.cnt FROM decay_play_counts c JOIN decay_elig t USING(track_id)
            WHERE c.day>=date(t.start_day,'-29 days') AND c.day<=t.end_day
          ) GROUP BY track_id,day
        ), decay_burst_win AS (
          SELECT track_id,day,is_anchor,
            SUM(cnt) OVER(PARTITION BY track_id ORDER BY CAST(julianday(day) AS INTEGER) RANGE BETWEEN 29 PRECEDING AND CURRENT ROW) burst_plays
          FROM decay_burst_days
        ), decay_gaps AS MATERIALIZED (
          SELECT track_id,day anchor,
            LEAD(day) OVER(PARTITION BY track_id ORDER BY day) next_play,
            CASE WHEN burst_plays>=10 THEN 0 WHEN burst_plays>=4 THEN 1 WHEN burst_plays>=2 THEN 2 ELSE 3 END grace_months
          FROM decay_burst_win WHERE is_anchor=1
        ), decay_months(track_id,anchor,next_play,grace_months,n,month_start) AS (
          SELECT g.track_id,g.anchor,g.next_play,g.grace_months,1,date(g.anchor,'start of month','+1 month')
          FROM decay_gaps g JOIN decay_elig t USING(track_id)
          WHERE date(g.anchor,'start of month','+1 month')<=t.end_day
          UNION ALL
          SELECT m.track_id,m.anchor,m.next_play,m.grace_months,m.n+1,date(m.month_start,'+1 month')
          FROM decay_months m JOIN decay_elig t USING(track_id)
          WHERE m.n<36 AND date(m.month_start,'+1 month')<=t.end_day
            AND (m.next_play IS NULL OR date(m.month_start,'+1 month')<=m.next_play)
        ), decay_dates AS (
          SELECT m.*,date(month_start,'+'||(MIN(CAST(substr(anchor,9,2) AS INTEGER),
            CAST(strftime('%d',date(month_start,'+1 month','-1 day')) AS INTEGER))-1)||' days') day
          FROM decay_months m
        ), decay_dates_with_prev AS (
          SELECT d.*,LAG(d.day,1,d.anchor) OVER(PARTITION BY d.track_id,d.anchor ORDER BY d.n) prev_day
          FROM decay_dates d
        ), decay_valid_dates AS MATERIALIZED (
          SELECT d.track_id,d.anchor,d.prev_day,d.day,d.n k FROM decay_dates_with_prev d JOIN decay_elig t USING(track_id)
          WHERE d.n>d.grace_months AND d.n<=36 AND d.day<=t.end_day AND (d.next_play IS NULL OR d.day<d.next_play)
        ), decay_global_bounds AS MATERIALIZED (
          SELECT date(MIN(prev_day),'-1 day') min_d, MAX(day) max_d FROM decay_valid_dates
        ), decay_global_cal(day) AS (
          SELECT min_d FROM decay_global_bounds WHERE min_d IS NOT NULL AND max_d IS NOT NULL
          UNION ALL
          SELECT date(day,'+1 day') FROM decay_global_cal,decay_global_bounds WHERE day<max_d
        ), decay_global_prefix AS MATERIALIZED (
          SELECT c.day,SUM(CASE WHEN g.day IS NOT NULL THEN 1 ELSE 0 END) OVER(ORDER BY c.day) cum
          FROM decay_global_cal c LEFT JOIN decay_global_days g ON g.day=c.day
        ), decay_daily AS (
          SELECT track_id,day,SUM(milli) milli,SUM(duration_ms) duration_ms FROM (
            SELECT a.track_id,a.day,a.milli,a.duration_ms FROM decay_activity a JOIN decay_elig t USING(track_id)
            UNION ALL SELECT track_id,day,0,0 FROM decay_valid_dates
          ) GROUP BY track_id,day
        ), decay_running AS MATERIALIZED (
          SELECT track_id,day,SUM(milli) OVER(PARTITION BY track_id ORDER BY day) milli,
            SUM(duration_ms) OVER(PARTITION BY track_id ORDER BY day) duration_ms FROM decay_daily
        ), decay_due AS MATERIALIZED (
          SELECT d.track_id,d.anchor,d.prev_day,d.day,d.k,t.dur,t.weight,
            COALESCE(p1.cum,0)-COALESCE(p0.cum,0) active_days,
            ROW_NUMBER() OVER(PARTITION BY d.track_id ORDER BY d.day) seq,
            (t.baseline*1000+r.milli)*t.weight available_milli,
            (t.baseline*t.dur*1000+r.duration_ms)*t.weight available_ms
          FROM decay_valid_dates d JOIN decay_elig t USING(track_id)
          JOIN decay_running r ON r.track_id=d.track_id AND r.day=d.day
          LEFT JOIN decay_global_prefix p1 ON p1.day=date(d.day,'-1 day')
          LEFT JOIN decay_global_prefix p0 ON p0.day=date(d.prev_day,'-1 day')
        ), decay_ledger(track_id,seq,day,anchor,prev_day,k,active_days,level,base_milli,assessed_milli,amount_milli,total_milli,total_ms,policy_version) AS (
          SELECT track_id,0,start_day,start_day,start_day,0,0,0,0,0,0,0.0,0.0,1 FROM decay_elig
          UNION ALL
          SELECT d.track_id,d.seq,d.day,d.anchor,d.prev_day,d.k,d.active_days,\(level),\(rate),\(amount),\(applied),
            l.total_milli+(\(applied)),l.total_ms+CAST((\(applied))*d.dur AS INTEGER),
            CASE WHEN d.day>='\(v2From)' THEN 2 ELSE 1 END
          FROM decay_ledger l JOIN decay_due d ON d.track_id=l.track_id AND d.seq=l.seq+1
        ), decay_totals AS (
          SELECT track_id,MAX(total_milli)*CASE WHEN \(inactivityDisabledSQL) THEN 0 ELSE 1 END inactivity_milli,MAX(total_ms)*CASE WHEN \(inactivityDisabledSQL) THEN 0 ELSE 1 END inactivity_ms
          FROM decay_ledger GROUP BY track_id
        )
        """
    }
    // END GENERATED INACTIVITY SQL

    private struct AllTimeFormula {
        var shortMinutes = 6, eligibility = 3, shortLevelStepPlays = 10, longLevelStep = 60
        var shortLevel12 = 100, shortLevel15 = 120, shortLevel20 = 150
        var longLevel12 = 600, longLevel15 = 720, longLevel20 = 900, scoreBase = 10_000
    }

    private func allTimeFormula() -> AllTimeFormula {
        var formula = AllTimeFormula()
        guard let raw = string("SELECT value FROM settings WHERE key=?", ["all_time_ranking_formula_v1"]),
              let data = raw.data(using: .utf8),
              let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return formula }
        func int(_ key: String, _ fallback: Int) -> Int { (value[key] as? NSNumber)?.intValue ?? fallback }
        formula.shortMinutes = int("shortMinutes", formula.shortMinutes)
        formula.eligibility = int("eligibilityPlays", formula.eligibility)
        formula.shortLevelStepPlays = int("shortLevelStepPlays", formula.shortLevelStepPlays)
        formula.longLevelStep = int("longLevelStepMinutes", formula.longLevelStep)
        formula.shortLevel12 = int("shortLevel12", formula.shortLevel12)
        formula.shortLevel15 = int("shortLevel15", formula.shortLevel15)
        formula.shortLevel20 = int("shortLevel20", formula.shortLevel20)
        formula.longLevel12 = int("longLevel12Minutes", formula.longLevel12)
        formula.longLevel15 = int("longLevel15Minutes", formula.longLevel15)
        formula.longLevel20 = int("longLevel20Minutes", formula.longLevel20)
        formula.scoreBase = int("levelScoreBase", formula.scoreBase)
        return formula
    }

    private func run(_ sql: String, _ values: [Any?] = []) -> Bool {
        guard let sqlite else { return false }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, sql, -1, &statement, nil) == SQLITE_OK else { return false }
        for (offset, value) in values.enumerated() {
            bindAny(value, at: Int32(offset + 1), to: statement)
        }
        return sqlite3_step(statement) == SQLITE_DONE
    }

    private func scalar(_ sql: String, _ values: [Any?]) -> Int {
        guard let sqlite else { return -1 }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, sql, -1, &statement, nil) == SQLITE_OK else { return -1 }
        for (offset, value) in values.enumerated() {
            bindAny(value, at: Int32(offset + 1), to: statement)
        }
        return sqlite3_step(statement) == SQLITE_ROW ? Int(sqlite3_column_int64(statement, 0)) : -1
    }

    private func setLocalSyncState(_ key: String, _ value: String) -> Bool {
        run("INSERT OR REPLACE INTO local_sync_state(key,value) VALUES (?,?)", [key, value])
    }

    private func mirrorKey(entity: String, row: [String: Any]) -> String? {
        func part(_ key: String) -> String { String(describing: row[key] ?? "") }
        switch entity {
        case "tracks": return row["id"] as? String
        case "plays": return part("id")
        case "aliases": return [part("key_artist"), part("key_title"), part("key_album")].joined(separator: "\u{1f}")
        case "rank_snapshots": return [part("kind"), part("period"), part("rank"), part("source")].joined(separator: "\u{1f}")
        case "board_periods": return row["period"] as? String
        case "board": return [part("period"), part("slot"), part("pos"), part("entity")].joined(separator: "\u{1f}")
        case "settings": return row["key"] as? String
        case "notification_events": return row["id"] as? String
        case "bonus_events": return row["event_id"] as? String
        case "bonus_rule_settings": return row["rule_type"] as? String
        default: return nil
        }
    }

    private func stagedRows(snapshotID: String, entity: String) -> [[String: Any]] {
        guard let sqlite else { return [] }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(
            sqlite,
            "SELECT row_json FROM local_snapshot_rows WHERE snapshot_id=? AND entity=? ORDER BY entity_key",
            -1, &statement, nil
        ) == SQLITE_OK else { return [] }
        bind(snapshotID, at: 1, to: statement)
        bind(entity, at: 2, to: statement)
        var rows: [[String: Any]] = []
        while sqlite3_step(statement) == SQLITE_ROW, let json = text(statement, 0),
              let data = json.data(using: .utf8),
              let row = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            rows.append(row)
        }
        return rows
    }

    private func clearServerMirror() -> Bool {
        let commands = [
            "DELETE FROM aliases", "DELETE FROM rank_snapshots", "DELETE FROM board",
            "DELETE FROM board_periods", "DELETE FROM settings", "DELETE FROM notification_events",
            "DELETE FROM bonus_events", "DELETE FROM bonus_rule_settings",
            "DELETE FROM play_observations WHERE play_id IN (SELECT play_id FROM plays WHERE server_managed=1)",
            "DELETE FROM plays WHERE server_managed=1", "DELETE FROM tracks"
        ]
        return setLocalSyncState(Self.playlistRankingServerBaseKey,"{}") && commands.allSatisfy { run($0) }
    }

    private func replace(_ table: String, columns: [String], row: [String: Any]) -> Bool {
        let names = columns.joined(separator: ",")
        let placeholders = Array(repeating: "?", count: columns.count).joined(separator: ",")
        return run(
            "INSERT OR REPLACE INTO \(table)(\(names)) VALUES (\(placeholders))",
            columns.map { row[$0] }
        )
    }

    private func applyMirrorRow(entity: String, row: [String: Any]) -> Bool {
        switch entity {
        case "tracks":
            return replace("tracks", columns: [
                "id","apple_pid","title","artist","album_artist","album","genre","duration_s","year",
                "date_added","comments","apple_plays","apple_skips","my_rating","last_played","plays_to_12_2024",
                "artist_id","album_id","genre_id","updated_at","key_title","key_artist","key_album_artist","key_album",
                "in_library","library_metadata","rank_weight","rank_weight_custom","stop_rating_at","rank_weight_override","no_rating"
            ], row: row)
        case "plays": return applyServerPlay(row)
        case "aliases": return replace("aliases", columns: ["key_artist","key_title","key_album","track_id","origin"], row: row)
        case "rank_snapshots": return replace("rank_snapshots", columns: ["kind","period","rank","entity_id","label","source"], row: row)
        case "board_periods": return replace("board_periods", columns: ["period","kind","from_date","to_date","source"], row: row)
        case "board": return replace("board", columns: ["period","slot","pos","entity"], row: row)
        case "settings":
            if row["key"] as? String == Self.playlistRankingSettingsKey,
               let value = row["value"] as? String,
               !setLocalSyncState(Self.playlistRankingServerBaseKey,value) { return false }
            return replace("settings", columns: ["key","value"], row: row)
        case "notification_events":
            return replace("notification_events", columns: [
                "id","fingerprint","type","entity_kind","entity_id","title","body","priority","route","payload","event_at","created_at","read_at"
            ], row: row)
        case "bonus_events":
            return replace("bonus_events", columns: [
                "event_id","rule_type","epoch_id","award_key","track_id","award_completed_at","award_local_date",
                "bonus_milli_plays","bonus_duration_ms","evidence_json","created_at","revoked_at","revoke_reason"
            ], row: row)
        case "bonus_rule_settings":
            return replace("bonus_rule_settings", columns: [
                "rule_type","enabled","config_json","config_version","updated_at"
            ], row: row)
        default: return false
        }
    }

    private func applyServerPlay(_ row: [String: Any]) -> Bool {
        guard let serverID = (row["id"] as? NSNumber)?.intValue,
              let title = row["title"] as? String,
              let artist = row["artist"] as? String,
              let source = row["source"] as? String else { return false }
        let eventID = (row["native_event_id"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        let playID = eventID ?? "server:\(serverID)"
        let playedAt = (row["played_at"] as? NSNumber)?.intValue
        let completedAt = (row["completed_at"] as? NSNumber)?.intValue ?? playedAt ?? 0
        let trackID = row["track_id"] as? String
        let duration = trackID.map {
            scalar("SELECT COALESCE(duration_s,0) FROM tracks WHERE id=?", [$0])
        } ?? 0
        let merged = row["lastfm_uts"] is NSNumber
        let status = merged ? "merged" : source == "native" ? "native_only" : source == "lastfm" ? "lastfm_only" : "legacy"
        let now = Int(Date().timeIntervalSince1970)
        let observationPlayIDs = strings("SELECT DISTINCT play_id FROM play_observations WHERE server_play_id=?", [serverID])
        let ownerPlayIDs = strings("SELECT play_id FROM plays WHERE server_id=?", [serverID])
        let previousPlayIDs = Array(Set(observationPlayIDs + ownerPlayIDs))
        guard run("DELETE FROM play_observations WHERE server_play_id=?", [serverID]) else { return false }
        // A Last.fm-only server row is initially mirrored as `server:<id>`. If
        // that same server row later becomes native, its logical key changes to
        // the native event ID while server_id stays unchanged. Release the old
        // owner before the upsert so the UNIQUE(server_id) constraint cannot
        // abort the entire delta transaction.
        guard run("UPDATE plays SET server_id=NULL WHERE server_id=? AND play_id<>?", [serverID, playID]) else { return false }
        guard run("""
            INSERT INTO plays(play_id,server_id,track_id,title,artist,album,play_date,played_at,started_at,completed_at,duration,
              hour,minute,lark_record,not_in_library,reconciliation_status,modified_at,server_managed)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)
            ON CONFLICT(play_id) DO UPDATE SET server_id=excluded.server_id,track_id=COALESCE(excluded.track_id,plays.track_id),
              title=excluded.title,artist=excluded.artist,album=excluded.album,play_date=excluded.play_date,
              played_at=excluded.played_at,started_at=COALESCE(plays.started_at,excluded.started_at),
              completed_at=excluded.completed_at,duration=MAX(plays.duration,excluded.duration),
              hour=excluded.hour,minute=excluded.minute,lark_record=excluded.lark_record,
              not_in_library=excluded.not_in_library,reconciliation_status=excluded.reconciliation_status,
              modified_at=excluded.modified_at,server_managed=1,deleted_at=NULL
        """, [
            playID, serverID, trackID, title, artist, row["album"], row["play_date"], playedAt,
            playedAt, completedAt, duration, row["hour"], row["minute"], row["lark_record"],
            row["not_in_library"] ?? 0, status, now
        ]) else { return false }

        let rawData = try? JSONSerialization.data(withJSONObject: row, options: [.sortedKeys])
        let raw = rawData.flatMap { String(data: $0, encoding: .utf8) }
        let sourceEventID = eventID ?? (source == "lastfm" ? String(describing: row["lastfm_uts"] ?? serverID) : String(serverID))
        // Last.fm can legitimately contain several scrobbles with the same
        // second timestamp. Include the canonical server row ID so one
        // observation never replaces another; native keeps its event ID to
        // collapse the pending local observation into the server-confirmed one.
        let observationID = source == "native" && eventID != nil
            ? "native:\(sourceEventID)"
            : "\(source):\(sourceEventID):\(serverID)"
        guard run("""
            INSERT OR REPLACE INTO play_observations(observation_id,play_id,source,source_event_id,observed_at,lastfm_uts,device,
              server_play_id,reconciliation_status,raw_json,modified_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)
        """, [
            observationID, playID, source, sourceEventID, completedAt, row["lastfm_uts"], row["native_device"],
            serverID, status, raw, now
        ]) else { return false }
        if source == "native", let lastfm = (row["lastfm_uts"] as? NSNumber)?.intValue {
            guard run("""
                INSERT OR REPLACE INTO play_observations(observation_id,play_id,source,source_event_id,observed_at,lastfm_uts,
                  server_play_id,reconciliation_status,raw_json,modified_at)
                VALUES (?,?,?,?,?,?,?,?,?,?)
            """, ["lastfm:\(lastfm):\(serverID)", playID, "lastfm", String(lastfm), lastfm, lastfm, serverID, "merged", raw, now]) else { return false }
        }
        for oldPlayID in previousPlayIDs where oldPlayID != playID {
            guard run("UPDATE play_observations SET play_id=? WHERE play_id=?", [playID, oldPlayID])
                && run("DELETE FROM plays WHERE play_id=?", [oldPlayID]) else { return false }
        }
        return true
    }

    private func deleteMirrorRow(entity: String, key: String) -> Bool {
        switch entity {
        case "tracks": return run("DELETE FROM tracks WHERE id=?", [key])
        case "plays":
            guard let serverID = Int(key) else { return false }
            let playIDs = strings("SELECT DISTINCT play_id FROM play_observations WHERE server_play_id=?", [serverID])
            guard run("DELETE FROM play_observations WHERE server_play_id=?", [serverID]) else { return false }
            for playID in playIDs where scalar("SELECT COUNT(*) FROM play_observations WHERE play_id=?", [playID]) == 0 {
                guard run("DELETE FROM plays WHERE play_id=?", [playID]) else { return false }
            }
            return true
        case "aliases":
            guard let parts = jsonKey(key), parts.count == 3 else { return false }
            return run("DELETE FROM aliases WHERE key_artist=? AND key_title=? AND key_album=?", parts)
        case "rank_snapshots":
            guard let parts = jsonKey(key), parts.count == 4 else { return false }
            return run("DELETE FROM rank_snapshots WHERE kind=? AND period=? AND rank=? AND source=?", parts)
        case "board_periods": return run("DELETE FROM board_periods WHERE period=?", [key])
        case "board":
            guard let parts = jsonKey(key), parts.count == 4 else { return false }
            return run("DELETE FROM board WHERE period=? AND slot=? AND pos=? AND entity=?", parts)
        case "settings":
            if key == Self.playlistRankingSettingsKey,
               !setLocalSyncState(Self.playlistRankingServerBaseKey,"{}") { return false }
            return run("DELETE FROM settings WHERE key=?", [key])
        case "notification_events": return run("DELETE FROM notification_events WHERE id=?", [key])
        case "bonus_events": return run("DELETE FROM bonus_events WHERE event_id=?", [key])
        case "bonus_rule_settings": return run("DELETE FROM bonus_rule_settings WHERE rule_type=?", [key])
        default: return false
        }
    }

    private func jsonKey(_ key: String) -> [Any?]? {
        guard let data = key.data(using: .utf8),
              let values = try? JSONSerialization.jsonObject(with: data) as? [Any] else { return nil }
        return values.map { $0 is NSNull ? nil : $0 }
    }

    private func strings(_ sql: String, _ values: [Any?]) -> [String] {
        guard let sqlite else { return [] }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, sql, -1, &statement, nil) == SQLITE_OK else { return [] }
        for (offset, value) in values.enumerated() { bindAny(value, at: Int32(offset + 1), to: statement) }
        var result: [String] = []
        while sqlite3_step(statement) == SQLITE_ROW {
            if let value = text(statement, 0) { result.append(value) }
        }
        return result
    }

    private func queryRows(_ sql: String, _ values: [Any?] = []) -> [[String: Any]] {
        guard let sqlite else { return [] }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, sql, -1, &statement, nil) == SQLITE_OK else { return [] }
        for (offset, value) in values.enumerated() { bindAny(value, at: Int32(offset + 1), to: statement) }
        var rows: [[String: Any]] = []
        while sqlite3_step(statement) == SQLITE_ROW {
            var row: [String: Any] = [:]
            for index in 0..<sqlite3_column_count(statement) {
                let key = String(cString: sqlite3_column_name(statement, index))
                switch sqlite3_column_type(statement, index) {
                case SQLITE_INTEGER: row[key] = Int(sqlite3_column_int64(statement, index))
                case SQLITE_FLOAT: row[key] = sqlite3_column_double(statement, index)
                case SQLITE_TEXT: row[key] = text(statement, index) ?? ""
                default: row[key] = NSNull()
                }
            }
            rows.append(row)
        }
        return rows
    }

    private func string(_ sql: String, _ values: [Any?]) -> String? {
        guard let sqlite else { return nil }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(sqlite, sql, -1, &statement, nil) == SQLITE_OK else { return nil }
        for (offset, value) in values.enumerated() { bindAny(value, at: Int32(offset + 1), to: statement) }
        return sqlite3_step(statement) == SQLITE_ROW ? text(statement, 0) : nil
    }

    private func markUploaded(_ eventIDs: [String]) {
        guard let sqlite, !eventIDs.isEmpty else { return }
        var statement: OpaquePointer?
        defer { sqlite3_finalize(statement) }
        guard sqlite3_prepare_v2(
            sqlite,
            "UPDATE play_events SET cloud_uploaded = 1 WHERE event_id = ?",
            -1,
            &statement,
            nil
        ) == SQLITE_OK else { return }
        for eventID in eventIDs {
            sqlite3_reset(statement)
            sqlite3_clear_bindings(statement)
            bind(eventID, at: 1, to: statement)
            _ = sqlite3_step(statement)
        }
    }

    private func prepareZone(_ completion: @escaping (Result<Void, Error>) -> Void) {
        cloudQueue.async {
            guard let database = self.database else {
                completion(.failure(NSError(
                    domain: "CloudPlayStore",
                    code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "CloudKit entitlement is unavailable"]
                )))
                return
            }
            if self.zoneReady { completion(.success(())); return }
            self.zoneWaiters.append(completion)
            guard !self.zonePreparationRunning else { return }
            self.zonePreparationRunning = true
            database.fetch(withRecordZoneID: self.zoneID) { _, fetchError in
                if fetchError == nil {
                    self.finishZonePreparation(.success(()))
                    return
                }
                database.save(CKRecordZone(zoneID: self.zoneID)) { _, saveError in
                    if let saveError { self.finishZonePreparation(.failure(saveError)) }
                    else { self.finishZonePreparation(.success(())) }
                }
            }
        }
    }

    private func finishZonePreparation(_ result: Result<Void, Error>) {
        cloudQueue.async {
            if case .success = result { self.zoneReady = true }
            self.zonePreparationRunning = false
            let waiters = self.zoneWaiters
            self.zoneWaiters.removeAll()
            waiters.forEach { $0(result) }
        }
    }

    private func uploadPending(completion: (() -> Void)? = nil) {
        let events = localQueue.sync { loadEvents(limit: 200, pendingOnly: true) }
        guard !events.isEmpty else { completion?(); return }
        prepareZone { result in
            guard case .success = result else { completion?(); return }
            let records = events.map(self.record(from:))
            let operation = CKModifyRecordsOperation(recordsToSave: records, recordIDsToDelete: nil)
            operation.savePolicy = .changedKeys
            operation.isAtomic = false
            operation.modifyRecordsCompletionBlock = { saved, _, error in
                let savedIDs = (saved ?? []).compactMap(self.eventID(from:))
                self.localQueue.async { self.markUploaded(savedIDs) }
                if let error { NSLog("CloudPlayStore upload deferred: %@", error.localizedDescription) }
                completion?()
                if events.count == 200 { self.uploadPending() }
            }
            self.database?.add(operation)
        }
    }

    private func downloadAll() {
        prepareZone { result in
            guard case .success = result else { return }
            self.runQuery(cursor: nil)
        }
    }

    private func runQuery(cursor: CKQueryOperation.Cursor?) {
        guard let database else { return }
        let operation: CKQueryOperation
        if let cursor { operation = CKQueryOperation(cursor: cursor) }
        else {
            operation = CKQueryOperation(query: CKQuery(
                recordType: Self.recordType,
                predicate: NSPredicate(value: true)
            ))
            operation.zoneID = zoneID
        }
        operation.resultsLimit = 200
        operation.recordFetchedBlock = { record in
            guard let event = self.event(from: record) else { return }
            self.localQueue.async { _ = self.transaction { self.saveLocalEvent(event, uploaded: true) } }
        }
        operation.queryCompletionBlock = { cursor, error in
            if let error { NSLog("CloudPlayStore download deferred: %@", error.localizedDescription) }
            if let cursor { self.runQuery(cursor: cursor) }
        }
        database.add(operation)
    }

    private func record(from event: CloudPlayEvent) -> CKRecord {
        let recordID = CKRecord.ID(recordName: "play-\(event.eventId)", zoneID: zoneID)
        let record = CKRecord(recordType: Self.recordType, recordID: recordID)
        record["eventId"] = event.eventId as CKRecordValue
        record["persistentId"] = event.persistentId as CKRecordValue?
        record["trackId"] = event.trackId as CKRecordValue?
        record["title"] = event.title as CKRecordValue
        record["artist"] = event.artist as CKRecordValue
        record["album"] = event.album as CKRecordValue?
        record["startedAt"] = NSNumber(value: event.startedAt)
        record["completedAt"] = NSNumber(value: event.completedAt)
        record["duration"] = NSNumber(value: event.duration)
        record["device"] = event.device as CKRecordValue
        record["source"] = event.source as CKRecordValue
        record["lastfmUts"] = event.lastfmUts.map(NSNumber.init(value:))
        record["reconciliationStatus"] = event.reconciliationStatus as CKRecordValue
        record["deletedAt"] = event.deletedAt.map(NSNumber.init(value:))
        record["modifiedAt"] = NSNumber(value: event.modifiedAt)
        record["intentId"] = event.intentId as CKRecordValue?
        record["intentOrdinal"] = event.intentOrdinal.map(NSNumber.init(value:))
        record["startReason"] = event.startReason as CKRecordValue?
        record["sourcePosition"] = event.sourcePosition.map(NSNumber.init(value:))
        record["sleepContext"] = event.sleepContext?.json
        return record
    }

    private func event(from record: CKRecord) -> CloudPlayEvent? {
        guard let eventID = record["eventId"] as? String,
              let title = record["title"] as? String,
              let artist = record["artist"] as? String else { return nil }
        return CloudPlayEvent(
            eventId: eventID,
            persistentId: record["persistentId"] as? String,
            trackId: record["trackId"] as? String,
            title: title,
            artist: artist,
            album: record["album"] as? String,
            startedAt: (record["startedAt"] as? NSNumber)?.intValue ?? 0,
            completedAt: (record["completedAt"] as? NSNumber)?.intValue ?? 0,
            duration: (record["duration"] as? NSNumber)?.intValue ?? 0,
            device: record["device"] as? String ?? "unknown",
            source: record["source"] as? String ?? "native",
            lastfmUts: (record["lastfmUts"] as? NSNumber)?.intValue,
            reconciliationStatus: record["reconciliationStatus"] as? String ?? "pending",
            deletedAt: (record["deletedAt"] as? NSNumber)?.intValue,
            modifiedAt: (record["modifiedAt"] as? NSNumber)?.intValue,
            intentId: record["intentId"] as? String,
            intentOrdinal: (record["intentOrdinal"] as? NSNumber)?.intValue,
            startReason: record["startReason"] as? String,
            sourcePosition: (record["sourcePosition"] as? NSNumber)?.intValue,
            sleepContext: SleepListeningContext.decode(record["sleepContext"] as? String)
        )
    }

    private func eventID(from record: CKRecord) -> String? {
        (record["eventId"] as? String) ?? record.recordID.recordName.removingPrefix("play-")
    }
}

private extension String {
    func removingPrefix(_ prefix: String) -> String {
        hasPrefix(prefix) ? String(dropFirst(prefix.count)) : self
    }
}
