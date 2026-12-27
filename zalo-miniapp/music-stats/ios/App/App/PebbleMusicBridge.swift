import CryptoKit
import Darwin
import Foundation
import MediaPlayer
import MusicKit
import Network
import os
import Security
import UIKit
import WidgetKit

// Saved membership is playback evidence only, never a fresh sync/export.
private struct StatsStoredPlaylistMembership: Decodable {
    struct Snapshot: Decodable {
        struct Playlist: Decodable { let id: String; let items: [String] }
        let playlists: [Playlist]
    }
    let version: Int
    let generation: String
    let snapshot: Snapshot

    func resolve<Item>(playlistID: String, lookup: (String) -> Item?) -> [Item]? {
        guard version == 2, generation == "same-device-complete-v1" else { return nil }
        let matches = snapshot.playlists.filter { $0.id == playlistID }
        guard matches.count == 1 else { return nil }
        var result: [Item] = []
        for id in matches[0].items {
            guard let item = lookup(id) else { return nil }
            result.append(item) // Preserve duplicate occurrences and exact order.
        }
        return result
    }
}

private enum StatsMusicKitIdentity {
    static func persistentID(_ raw: String) -> UInt64? {
        let value: UInt64?
        if raw.hasPrefix("-"), let signed = Int64(raw) { value = UInt64(bitPattern: signed) }
        else { value = UInt64(raw) }
        guard let value, value != 0 else { return nil }
        return value
    }
}

// The bridge size parameter is a pixel budget (web callers already request
// retina thumbnails). MediaPlayer may return a much larger original image.
private enum StatsArtworkPixelSize {
    static func target(width: CGFloat, height: CGFloat, requested: CGFloat) -> CGSize? {
        guard width.isFinite, height.isFinite, width > 0, height > 0 else { return nil }
        let limit = requested.isFinite ? min(720, max(64, requested.rounded())) : 360
        let factor = min(1, limit / max(width, height))
        return CGSize(width: max(1, floor(width * factor)), height: max(1, floor(height * factor)))
    }
}

extension Notification.Name {
    static let statsLibraryChangeReady = Notification.Name("StatsLibraryChangeReady")
}

private typealias QueueItemCountFunction = @convention(c) (AnyObject, Selector) -> UInt
private typealias QueueItemAtIndexFunction = @convention(c) (AnyObject, Selector, UInt) -> Unmanaged<AnyObject>?
private typealias QueueContextAtIndexFunction = @convention(c) (AnyObject, Selector, Int) -> Unmanaged<AnyObject>?
private typealias MediaRemoteSendCommandFunction = @convention(c) (Int, CFDictionary?) -> Bool

struct BridgePlaylistSummary: Codable {
    let id: String
    let name: String
    let trackCount: Int
    let favorite: Bool
}

struct BridgeTrackSummary: Codable {
    let id: String
    let persistentID: String
    let title: String
    let subtitle: String
    let year: String
    let lastPlayed: String?
    let inLibrary: Bool
    let auditionState: String
}

struct BridgeNowPlaying: Codable {
    var adjustmentMilli: Int? = nil
    let title: String
    let subtitle: String
    let album: String
    let persistentID: String
    let trackID: String?
    let year: String
    let statsLine: String
    let rankComparison: String?
    let inLibrary: Bool
    let scrobbles: Int?
    let listeners: Int?
    let plays: Int
    let minutes: Int
    let duration: Int
    let elapsed: Int
    let durationPrecise: Double
    let elapsedPrecise: Double
    let sampledAt: Double
    let playing: Bool
}

struct BridgeQueueItem: Codable {
    let id: String
    let trackID: String?
    let title: String
    let artist: String
    let album: String
    let year: String
    let statsLine: String
    let rankComparison: String?
    let lastPlayed: String?
    let dateAdded: String?
    let inLibrary: Bool
    let scrobbles: Int?
    let listeners: Int?
    let plays: Int
    let minutes: Int
    let duration: Int
    let current: Bool
    let preservedOnClear: Bool
}

struct BridgePlayerState: Codable {
    let nowPlaying: BridgeNowPlaying
    let queue: [BridgeQueueItem]
    let history: [BridgeQueueItem]
    let systemHistory: [BridgeQueueItem]
    let currentIndex: Int
    let queueTitle: String
    let queueEditable: Bool
    let repeatMode: String
    let shuffleMode: String
    let recentPlayStarts: [String: String]
}

private struct RecordedPlaybackHistoryItem: Codable {
    let id: String
    let title: String
    let artist: String
    let album: String
    let year: String
    let duration: Int
    let playedAt: String?
}

struct NativeCompletedPlayEvent: Codable {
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
    var sleepContext: SleepListeningContext? = nil
    var timestampProvenance: String? = nil
    var startReason: String? = nil
    var startIntentId: String? = nil
    var sourcePosition: Int? = nil
    var inLibrary: Bool? = nil
}

struct DurablePlaybackObservation: Codable {
    let persistentId: String
    let trackId: String?
    let title: String
    let artist: String
    let album: String?
    let startedAt: TimeInterval
    let observedAt: TimeInterval
    let elapsed: TimeInterval
    let duration: TimeInterval
    let baselineLastPlayedAt: TimeInterval?
    let baselinePlayCount: Int
    var intentId: String? = nil
    var intentOrdinal: Int? = nil

    func matchesNativePlay(persistentId otherPersistentId: String, startedAt: Int, completedAt: Int) -> Bool {
        guard persistentId.caseInsensitiveCompare(otherPersistentId) == .orderedSame else { return false }
        let observedCompletion = max(observedAt, self.startedAt + min(elapsed, duration))
        let distances = [
            abs(Double(startedAt) - self.startedAt),
            abs(Double(startedAt) - observedAt),
            abs(Double(completedAt) - observedCompletion),
            abs(Double(completedAt) - (self.startedAt + duration)),
        ]
        return distances.min() ?? .infinity <= 180
    }
}

// Evidence only: retaining this record must never itself emit a play.
enum PendingPlaybackEvidence {
    static func retaining(_ observations: [DurablePlaybackObservation], adding observation: DurablePlaybackObservation?, now: Double) -> [DurablePlaybackObservation] {
        var rows = observations.filter { now - $0.observedAt <= 7 * 86400 && $0.observedAt <= now + 1 }
        if let observation, observation.duration > 0, observation.elapsed.isFinite,
           observation.elapsed >= max(0, observation.duration - 15),
           observation.observedAt <= now + 1, now - observation.observedAt <= 7 * 86400 {
            rows.removeAll { $0.persistentId == observation.persistentId && abs($0.startedAt - observation.startedAt) < 1 }
            rows.append(observation)
        }
        return Array(rows.sorted { $0.observedAt < $1.observedAt }.suffix(32))
    }
}

private struct ActiveBonusPlayIntent: Codable {
    let intent: NativeBonusPlayIntent
    let acceptedAt: TimeInterval
    let selectedQueueIndex: Int?
}

enum NativePlayBaselineRetryPolicy {
    static func needsSettledRetry(hasDurableObservation: Bool, isPlaying: Bool) -> Bool {
        hasDurableObservation || isPlaying
    }
}

struct SuspendedPlaybackRecovery: Equatable {
    let completedAt: Int
    let eventId: String
}

struct PlaybackCompletionArmState: Equatable {
    private(set) var observedForwardProgress: TimeInterval = 0
    private(set) var armed = false

    mutating func reset() {
        observedForwardProgress = 0
        armed = false
    }

    mutating func observe(
        previousElapsed: TimeInterval,
        elapsed: TimeInterval,
        duration: TimeInterval,
        previouslyPlaying: Bool,
        continuouslyObserved: Bool
    ) {
        guard continuouslyObserved else {
            reset()
            return
        }
        guard !armed else { return }
        guard previouslyPlaying, duration > 1.25 else { return }
        let delta = elapsed - previousElapsed
        guard delta.isFinite, delta > 0 else { return }
        observedForwardProgress += delta
        // A freshly attached process can first see Music already at the end.
        // Require meaningful forward movement after that first snapshot before
        // the ordinary state machine may emit a completion. Short tracks use a
        // proportional floor; normal songs require six observed seconds.
        let threshold = min(6, max(2, duration * 0.1))
        armed = observedForwardProgress >= threshold
    }
}

enum SuspendedPlaybackReconciler {
    static func alreadyRecorded(
        observation: DurablePlaybackObservation,
        recovery: SuspendedPlaybackRecovery,
        nativeOverlap: (
            _ persistentId: String,
            _ trackId: String?,
            _ startedAt: Int,
            _ completedAt: Int
        ) -> Bool
    ) -> Bool {
        nativeOverlap(
            observation.persistentId,
            observation.trackId,
            Int(observation.startedAt.rounded()),
            recovery.completedAt
        )
    }

    static func recovery(
        observation: DurablePlaybackObservation,
        currentPersistentId: String?,
        currentIsPlaying: Bool,
        lastPlayedAt: TimeInterval?,
        playCount: Int,
        now: TimeInterval
    ) -> SuspendedPlaybackRecovery? {
        // Counts cannot supply a completion timestamp. The library scan retains
        // count-only evidence independently of this single checkpoint.
        _ = playCount
        let lastPlayedReachedEnd = lastPlayedAt.map {
            $0 >= observation.startedAt + observation.duration - 1.25
        } ?? false
        guard observation.duration > 1.25,
              observation.elapsed >= 0,
              observation.elapsed <= observation.duration + 1.25,
              !(currentIsPlaying && currentPersistentId?.caseInsensitiveCompare(observation.persistentId) == .orderedSame),
              let lastPlayedAt,
              lastPlayedAt.isFinite,
              observation.startedAt.isFinite, observation.duration.isFinite,
              lastPlayedAt <= now,
              lastPlayedAt > (observation.baselineLastPlayedAt ?? 0) + 0.5,
              lastPlayedReachedEnd else {
            return nil
        }
        // Never move Apple's timestamp to fit a checkpoint. A conflicting
        // checkpoint is not evidence of another completed play.
        let completedAt = max(0, Int(lastPlayedAt.rounded()))
        let eventId = "native-recovered:\(observation.persistentId.lowercased()):\(completedAt)"
        return SuspendedPlaybackRecovery(completedAt: completedAt, eventId: eventId)
    }
}

private struct LastfmTrackStats: Codable {
    let status: String
    let listeners: Int?
    let scrobbles: Int?
}

// BEGIN NATIVE PLAYER CACHE MODELS
private struct SongChartResponse: Codable {
    let rows: [SongChartRow]
}

private struct SongChartRow: Codable {
    let track_id: String?
    let rank: Int?
    let plays: Int?
    let minutes: Int?
}

private struct SongHistoryResponse: Codable {
    let rows: [SongHistoryRow]
}

private struct SongHistoryRow: Codable {
    let track_id: String?
    let best: SongHistoryBest?
    var history: [SongHistoryBest]? = nil

    func priorBest(excluding rank: Int) -> SongHistoryBest? {
        ([best].compactMap { $0 } + (history ?? []))
            .filter { ($0.rank ?? 0) > 0 && $0.rank != rank }
            .sorted { a, b in a.rank != b.rank ? a.rank! < b.rank! : a.monthIndex > b.monthIndex }.first
    }
}

private struct SongHistoryBest: Codable {
    let rank: Int?
    var period: String? = nil
    var monthIndex: Int {
        let value = period ?? ""
        if value.hasPrefix("T") {
            let parts = value.dropFirst().split(separator: "/")
            if parts.count == 2, let month = Int(parts[0]), let year = Int(parts[1]), (1...12).contains(month) {
                return (year < 100 ? year + 2000 : year) * 12 + month - 1
            }
        } else {
            let parts = value.split(separator: "-")
            if parts.count >= 2, let year = Int(parts[0]), let month = Int(parts[1]), (1...12).contains(month) { return year * 12 + month - 1 }
        }
        return -1
    }
}

private struct LibraryTracksResponse: Codable {
    let revision: String
    let rows: [LibraryTrackRow]
}

private struct NativePlayerVersion: Codable, Equatable {
    let day: String
    let ranks: String
    let identity: String
}

private struct NativePlayerSnapshot: Codable {
    let schema: Int
    let owner: String
    let version: NativePlayerVersion
    let charts: SongChartResponse
    let history: SongHistoryResponse
    let libraryRows: [LibraryTrackRow]

    static let owner = "https://stats.helloween2610.workers.dev"
    static func read(from url: URL) -> NativePlayerSnapshot? {
        guard let data = try? Data(contentsOf: url),
              let saved = try? JSONDecoder().decode(Self.self, from: data),
              (1...3).contains(saved.schema), saved.owner == owner else { return nil }
        return saved
    }
    func write(to url: URL) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(self).write(to: url, options: .atomic)
    }
    func needsRanks(_ next: NativePlayerVersion) -> Bool { schema < 3 || version.ranks != next.ranks }
    func needsIdentity(_ next: NativePlayerVersion) -> Bool { version.identity != next.identity }
}

private struct LibraryTrackRow: Codable {
    let id: String
    let title: String
    let artist: String
    let album: String?
    let apple_pid: String?
}

// END NATIVE PLAYER CACHE MODELS

private struct AllTimeSongRank {
    let comparison: String?
    let rank: Int
    let change: Int?
    let plays: Int?
    let minutes: Int?
}

private struct StatsWidgetSnapshot: Codable {
    let title: String
    let artist: String
    let album: String
    let year: String
    let statsLine: String
    let plays: Int
    let minutes: Int
    let duration: Int?
    let elapsed: Int?
    let playing: Bool
    let repeatMode: String
    let queueTitle: String
    let queuePosition: Int
    let queueCount: Int
    let queueUpcomingDuration: Int
    let queue: [StatsWidgetQueueItem]
}

private struct StatsWidgetPlaylistItem: Codable {
    let id: String
    let name: String
    let path: String
    let rank: Int
    let plays: Int
    let trackCount: Int
    let hue: Double
}

private struct StatsWidgetQueueItem: Codable {
    let title: String
    let artist: String
    let year: String
    let statsLine: String
    let plays: Int
    let duration: Int
    let lastPlayed: String?
}

private struct BridgeRequestEvent {
    let path: String
    let at: Date
}

struct BridgeMarkedTrack: Codable {
    let id: String
    let action: String
    let title: String
    let artist: String
    let album: String
    let year: String
    let statsLine: String
    let persistentID: String
    let inLibrary: Bool?
    let createdAt: String
}

struct NativeLibraryMetadata: Codable {
    let persistentId: String?
    let playbackStoreId: String?
    let releaseDate: String?
    let disc: Int?
    let discCount: Int?
    let trackCount: Int?
    let trackNumber: Int?
    let loved: Bool?
    let disliked: Bool?
    let albumRating: Int?
    let bpm: Int?
    let composer: String?
    let grouping: String?
    let artworkCount: Int?
    let isCloudItem: Bool?
    let hasProtectedAsset: Bool?
    let albumPersistentID: String?
    let artistPersistentID: String?
    let albumArtistPersistentID: String?
    let genrePersistentID: String?
}

struct NativeLibraryTrack: Codable {
    let title: String
    let artist: String?
    let album: String?
    let albumArtist: String?
    let genre: String?
    let duration_s: Int?
    let year: Int?
    let date_added: String?
    let comments: String?
    let apple_plays: Int
    let apple_skips: Int
    let my_rating: Int?
    let last_played: String?
    let apple_pid: String?
    let catalog_id: String?
    let metadata: NativeLibraryMetadata
}

struct NativePlaylistTrack: Codable {
    let title: String
    let artist: String?
    let album: String?
    let albumArtist: String?
    let duration: Int?
    let year: Int?
    let persistentId: String?
    let inLibrary: Bool?
    let dateAdded: String?
    let lastPlayed: String?
    let grouping: String?
    let disc: Int?
    let trackNumber: Int?
}

struct NativePlaylist: Codable {
    let id: String
    let name: String
    let description: String?
    let folder: String
    let favourite: Bool
    let path: String
    let items: [String]
    let dateModified: String?
    let usageSessions: Int?
    let usageDepthSum: Double?
    let usageLastPlayedAt: Int?
    var usageDays: [String: Double]? = nil
    var usageTrackDays: [String: Int]? = nil
    var usageTrackKeysByDay: [String: [String]]? = nil
    var usageActivity: [Int]? = nil
}

struct NativePlaylistSnapshot: Codable {
    let source = "iOS Music Library"
    let exportedAt: String?
    let folders: [String]
    let playlists: [NativePlaylist]
    let tracks: [String: NativePlaylistTrack]
    var refreshedPlaylistIds: [String]? = nil
}

struct NativeLibrarySyncPayload: Codable {
    let source: String
    let exportedAt: String
    let mode: String
    let tracks: [NativeLibraryTrack]
    let removedApplePids: [String]
    let totalTracks: Int
    let playlists: NativePlaylistSnapshot?
}

// A durable escrow of the full ordered queue. Duplicate occurrences are intentional.
private struct StopAfterQueue: Codable {
    var ids: [String]
    var index: Int
    var title: String
    var preserved: [Bool]
    var completed: [Bool]
    var elapsed: Double
    var preparing: Bool
    var shuffle: Bool? = nil // Optional for existing durable escrows.
}

@MainActor
final class PebbleMusicBridge {
    static let shared = PebbleMusicBridge()

    private static var stopAfterURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Stats/stop-after-queue-v1.json")
    }
    private var stopAfterQueue: StopAfterQueue? = (try? Data(contentsOf: PebbleMusicBridge.stopAfterURL))
        .flatMap { try? JSONDecoder().decode(StopAfterQueue.self, from: $0) }
    private var stopAfterChanging = false
    private var stopAfterAdvancePending = false
    private var stopAfterAdvanceAttempt = Date.distantPast
    private var virtualShuffle = false
    private var effectiveShuffle: Bool { stopAfterQueue?.shuffle ?? (virtualShuffle || player.shuffleMode == .songs) }
    var hasHeldQueue: Bool { stopAfterQueue != nil || stopAfterChanging }

    private func saveStopAfter(_ value: StopAfterQueue?) throws {
        if let value {
            try FileManager.default.createDirectory(at: Self.stopAfterURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(value).write(to: Self.stopAfterURL, options: .atomic)
        } else if FileManager.default.fileExists(atPath: Self.stopAfterURL.path) {
            try FileManager.default.removeItem(at: Self.stopAfterURL)
        }
        stopAfterQueue = value
        cachedPlayerState = nil
    }

    private func heldItems(_ held: StopAfterQueue) -> [MPMediaItem]? {
        guard !held.ids.isEmpty, held.ids.indices.contains(held.index),
              held.preserved.count == held.ids.count, held.completed.count == held.ids.count else { return nil }
        let items = held.ids.compactMap(Self.parsePersistentID).compactMap { libraryItem(persistentID: $0) }
        return items.count == held.ids.count ? items : nil
    }

    private func showHeldQueue() {
        guard let held = stopAfterQueue, let items = heldItems(held) else { return }
        managedQueue = items
        managedQueueIndex = held.index
        managedQueueTitle = held.title
        managedQueuePreservedOnClear = held.preserved
        managedQueueCompleted = held.completed
        managedQueueEditable = false
        managedQueueAppOwned = true
    }

    private var heldSongEnded: Bool {
        guard let held = stopAfterQueue, !held.preparing, !stopAfterChanging else { return false }
        if player.playbackState == .stopped || player.nowPlayingItem == nil { return true }
        let duration = player.nowPlayingItem?.playbackDuration ?? 0
        return player.playbackState != .playing && duration > 0 && player.currentPlaybackTime >= duration - 0.5
    }

    func repeatModeState() -> [String: Any] {
        let held = stopAfterQueue != nil
        let native = player.repeatMode == .one ? "one" : player.repeatMode == .all ? "all" : "none"
        let choice = held ? "stop-after-current" : native != "none" ? native : UserDefaults.standard.string(forKey: "statsRepeatChoice") ?? "all"
        return ["mode": choice, "enabled": held ? !heldSongEnded : native != "none", "held": held, "supportsStop": true]
    }

    // The operating system reaches the end of a one-item queue even if Stats is suspended.
    // No background timer, synthetic completion, or modification of Music library metadata.
    func configureRepeatMode(_ mode: String, enabled: Bool) async -> HTTPResponse {
        guard ["all", "one", "stop-after-current"].contains(mode), !stopAfterChanging else {
            return .json(["error": "Chế độ phát đang được cập nhật."], status: 409)
        }
        do {
            if stopAfterQueue != nil {
                if mode == "stop-after-current" && enabled { return .json(repeatModeState()) }
                guard try await restoreStopAfter(advance: heldSongEnded, play: player.playbackState == .playing) else {
                    return .json(["error": "Chưa khôi phục được queue. Các bài vẫn được giữ trong Stats."], status: 409)
                }
            }
            if mode == "stop-after-current" && enabled {
                refreshNowPlaying()
                guard let current = player.nowPlayingItem, current.persistentID != 0,
                      let snapshot = rawSystemQueueSnapshot(), snapshot.items.indices.contains(player.indexOfNowPlayingItem),
                      Self.sameMediaItem(snapshot.items[player.indexOfNowPlayingItem], current),
                      snapshot.items.count <= 1000 else {
                    return .json(["error": "Chưa đọc được đầy đủ queue hiện tại."], status: 409)
                }
                let items = snapshot.items, index = player.indexOfNowPlayingItem
                guard items.allSatisfy({ $0.persistentID != 0 && libraryItem(persistentID: $0.persistentID) != nil }) else {
                    return .json(["error": "Chế độ này hiện cần các bài trong queue có trong thư viện để lưu và khôi phục đầy đủ."], status: 409)
                }
                let elapsed = max(0, player.currentPlaybackTime.isFinite ? player.currentPlaybackTime : 0)
                let playing = player.playbackState == .playing
                let same = systemQueue(items, matches: managedQueue)
                var held = StopAfterQueue(ids: items.map { Self.persistentHex($0.persistentID) }, index: index,
                    title: managedQueueTitle,
                    preserved: same && managedQueuePreservedOnClear.count == items.count ? managedQueuePreservedOnClear : Array(repeating: false, count: items.count),
                    completed: same && managedQueueCompleted.count == items.count ? managedQueueCompleted : Array(repeating: false, count: items.count),
                    elapsed: elapsed, preparing: true, shuffle: player.shuffleMode == .songs)
                try saveStopAfter(held) // Must be durable before replacing Music's queue.
                stopAfterChanging = true
                defer { stopAfterChanging = false }
                player.pause()
                player.repeatMode = .none
                player.shuffleMode = .off
                let descriptor = MPMusicPlayerMediaItemQueueDescriptor(itemCollection: MPMediaItemCollection(items: [current]))
                player.setQueue(with: descriptor)
                let ready = await withCheckedContinuation { continuation in
                    player.prepareToPlay { error in continuation.resume(returning: error == nil) }
                }
                guard ready, player.nowPlayingItem.map({ Self.sameMediaItem($0, current) }) == true,
                      let actual = await waitForRawSystemQueue(itemCount: 1), systemQueue(actual.items, matches: [current]) else {
                    return .json(["error": "Chưa chuẩn bị được bài hiện tại. Queue đã được lưu; bấm Phát trong Stats để phục hồi."], status: 409)
                }
                player.currentPlaybackTime = elapsed
                held.preparing = false
                try saveStopAfter(held)
                showHeldQueue()
                playing ? player.play() : player.pause()
                UserDefaults.standard.set(mode, forKey: "statsRepeatChoice")
                StatsPlayerDiagnostics.shared.record("stop-after-armed", ["count": items.count, "index": index, "elapsed": elapsed])
                return .json(repeatModeState())
            }
            player.repeatMode = enabled ? (mode == "one" ? .one : .all) : .none
            UserDefaults.standard.set(mode, forKey: "statsRepeatChoice")
            return .json(repeatModeState())
        } catch {
            return .json(["error": "Không ghi được bản giữ queue: " + error.localizedDescription], status: 500)
        }
    }

    private func restoreStopAfter(advance: Bool, play: Bool) async throws -> Bool {
        guard let held = stopAfterQueue, let items = heldItems(held), !stopAfterChanging else { return false }
        stopAfterChanging = true
        defer { stopAfterChanging = false }
        let next = advance && held.index + 1 < items.count ? held.index + 1 : held.index
        let elapsed = advance ? 0 : held.preparing ? held.elapsed : max(0, player.currentPlaybackTime.isFinite ? player.currentPlaybackTime : held.elapsed)
        player.pause()
        let descriptor = MPMusicPlayerMediaItemQueueDescriptor(itemCollection: MPMediaItemCollection(items: items))
        descriptor.startItem = items[next]
        player.setQueue(with: descriptor)
        let ready = await withCheckedContinuation { continuation in
            player.prepareToPlay { error in continuation.resume(returning: error == nil) }
        }
        guard ready, player.nowPlayingItem.map({ Self.sameMediaItem($0, items[next]) }) == true,
              let actual = await waitForRawSystemQueue(itemCount: items.count), systemQueue(actual.items, matches: items),
              player.indexOfNowPlayingItem == next else { return false }
        player.repeatMode = .none
        player.shuffleMode = held.shuffle == true ? .songs : .off
        player.currentPlaybackTime = elapsed
        managedQueue = items
        managedQueueIndex = next
        managedQueueTitle = held.title
        managedQueuePreservedOnClear = held.preserved
        managedQueueCompleted = held.completed
        managedQueueEditable = true
        managedQueueAppOwned = true
        managedQueueContentItemIDs = []
        lastManagedQueueSetAt = Date()
        saveManagedQueue()
        try saveStopAfter(nil) // Only clear the escrow after Music accepted the restored queue.
        // Reconfiguration isn't a playback transition and mustn't manufacture a completion.
        trackedPlaybackItem = items[next]
        trackedPlaybackQueueIndex = next
        trackedPlaybackElapsed = elapsed
        trackedPlaybackObservedAt = Date()
        if advance { trackedPlaybackCompletionArm.reset(); trackedPlaybackCompletionRecorded = false }
        play ? player.play() : player.pause()
        StatsPlayerDiagnostics.shared.record("stop-after-restored", ["count": items.count, "index": next, "play": play])
        return true
    }

    func controlWithHeldQueue(_ action: String) async -> Bool {
        guard !stopAfterChanging else { return false }
        if var held = stopAfterQueue {
            if action == "shuffle" {
                held.shuffle = !effectiveShuffle
                do { try saveStopAfter(held); return true } catch { return false }
            }
            if action == "pause" || (action == "playpause" && player.playbackState == .playing) { return control("pause") }
            if action == "play" || action == "playpause" || action == "next" {
                return (try? await restoreStopAfter(advance: action == "next" || heldSongEnded, play: true)) == true
            }
            return false
        }
        return control(action)
    }

    func discardStopAfterQueue() {
        guard stopAfterQueue != nil, !stopAfterChanging else { return }
        try? saveStopAfter(nil)
        StatsPlayerDiagnostics.shared.record("stop-after-discarded", ["reason": "new-playback"])
    }

    private let player = MPMusicPlayerController.systemMusicPlayer
    private let favoritesKey = "statsFavoritePlaylistIDs"
    private let excludedFavoritesKey = "statsExcludedFavoritePlaylistIDs"
    private let legacyFavoritesKey = "pebbleFavoritePlaylistIDs"
    private let legacyDefaultFavoritesKey = "pebbleDefaultPlaylistIDs"
    private let legacyExcludedFavoritesKey = "pebbleExcludedPlaylistIDs"
    private let savedTracksKey = "pebbleSavedTracks"
    private let dislikedTracksKey = "pebbleDislikedTracks"
    private let managedQueueKey = "statsManagedQueuePersistentIDs"
    private let managedQueueTitleKey = "statsManagedQueueTitle"
    private let managedQueueIndexKey = "statsManagedQueueIndex"
    private let managedQueueAppOwnedKey = "statsManagedQueueAppOwned"
    private let managedQueuePreservedIndexesKey = "statsManagedQueuePreservedIndexesV1"
    private let managedQueueCompletedIndexesKey = "statsManagedQueueCompletedIndexesV1"
    private let activeBonusPlayIntentKey = "statsActiveBonusPlayIntentV1"
    private let playbackHistoryKey = "statsPlaybackHistoryV2"
    private let nativePlayOutboxKey = "statsNativePlayOutboxV1"
    private let nativePlayOutboxDroppedKey = "statsNativePlayOutboxDroppedV1"
    private let suspendedPlaybackObservationKey = "statsSuspendedPlaybackObservationV1"
    private let suspendedPlaybackRecoveredKey = "statsSuspendedPlaybackRecoveredV1"
    private let appleRecentlyPlayedKey = "statsAppleRecentlyPlayedV1"
    private let widgetKeychainService = "com.minlab.musicstats.widget"
    private let widgetKeychainAccessGroup = "AK73F5WL6J.com.minlab.musicstats.shared"
    private let widgetSnapshotKey = "statsWidgetSnapshot"
    private let widgetArtworkKey = "statsWidgetArtwork"
    private let widgetQueuePageKey = "statsWidgetQueuePage"
    private let widgetPlaylistsKey = "statsWidgetPlaylists"
    private let widgetPlaylistsBackupKey = "statsWidgetPlaylistsBackup"
    private let widgetPlaylistSelectionKey = "statsWidgetPlaylistSelection"
    private let widgetRecentPlayStartsKey = "statsRecentPlayStarts"
    private var playlistObjects: [UInt64: MPMediaPlaylist] = [:]
    private var favoriteIDs: Set<UInt64> = []
    private var excludedFavoriteIDs: Set<UInt64> = []
    private var effectiveFavoriteIDs: Set<UInt64> {
        favoriteIDs.subtracting(excludedFavoriteIDs)
    }
    private var indexedLibraryRevision: Date?
    private var libraryItemsByKey: [String: MPMediaItem] = [:]
    private var libraryTrackKeys: Set<String> = []
    private var libraryItemsByID: [UInt64: MPMediaItem] = [:]
    private var appleRecentlyPlayedRecords: [RecordedPlaybackHistoryItem] = []
    private var appleRecentlyPlayedLoading = false
    private var appleRecentlyPlayedLoadedAt = Date.distantPast
    private var localLibrarySnapshotCache: [NativeLibraryTrack]?
    private var localLibrarySnapshotDiagnostics: [String: Any] = [:]
    private var lastfmStatsCache: [String: String] = [:]
    private var lastfmStatsByKey: [String: LastfmTrackStats] = [:]
    private var lastfmStatsLoading: Set<String> = []
    private var allTimeRankByTrackID: [String: AllTimeSongRank] = [:]
    private var allTimeTrackIDByPersistentHex: [String: String] = [:]
    private var allTimeTrackIDByKey: [String: String] = [:]
    private var allTimeTrackIDByArtistTitle: [String: String] = [:]
    private var nativePlayerNetworkMonitor: NWPathMonitor?
    private var nativePlayerOnline = true
    private var nativePlayerSnapshot: NativePlayerSnapshot?
    private var nativePlayerLastCheck = Date.distantPast
    private var nativePlayerLastSongKey = ""
    private var nativePlayerCheckEpoch = 0
    private static var nativePlayerCacheURL: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Stats/native-player-v1.json")
    }
    private var allTimeRanksLoading = false
    private var allTimeRanksLoaded = false
    private var allTimeRanksRetryAfter = Date.distantPast
    private var observers: [NSObjectProtocol] = []
    private var libraryObserver: NSObjectProtocol?
    private var libraryChangeWork: DispatchWorkItem?
    private var lastLibraryReconcileAt = Date.distantPast
    private var lastLifecycleLibraryRefreshAt = Date.distantPast
    private var lastBridgeResumeAt = Date.distantPast
    private var startupMaintenanceWork: DispatchWorkItem?
    private var startupMaintenanceGeneration = 0
    private var startupMaintenanceCompleted = false
    private var wakeMaintenanceWork: DispatchWorkItem?
    private var wakeMaintenanceGeneration = 0
    private var wakeMaintenancePending = false
    private let nativePlayBaselineLog = OSLog(subsystem: "com.minlab.musicstats", category: "NativePlayBaseline")
    private var nativePlayBaselineGeneration = 0
    private var nativePlayBaselineItems: [MPMediaItem] = []
    private var nativePlayBaselineSamples: [NativeLibraryPlaySample] = []
    private var nativePlayBaselineIndex = 0
    private var nativePlayBaselineStartedAt: TimeInterval = 0
    private var nativePlayBaselineSignpost: OSSignpostID?
    private var nativePlayBaselineRetryWorkItems: [DispatchWorkItem] = []
    private var nativePlayBaselineCycle = 0
    private var nativePlayBaselineAttempt = 0
    private var nativePlayBaselineSettled = false
    private var librarySyncBusy = false
    private var storedPlaylistMembership: StatsStoredPlaylistMembership?
    private var storedPlaylistMembershipChecksum: String?

    private func storedPlaylistItems(_ playlist: MPMediaPlaylist) -> [MPMediaItem]? {
        let metadata = CloudPlayStore.shared.localPlaylistRosterMetadata()
        guard let checksum = metadata["checksum"] as? String else { return nil }
        if storedPlaylistMembershipChecksum != checksum {
            storedPlaylistMembership = CloudPlayStore.shared.storedPlaylistRosterData()
                .flatMap { try? JSONDecoder().decode(StatsStoredPlaylistMembership.self, from: $0) }
            storedPlaylistMembershipChecksum = checksum
            StatsPlayerDiagnostics.shared.record("playlist-membership-saved", [
                "playlists": storedPlaylistMembership?.snapshot.playlists.count ?? 0
            ])
        }
        refreshLibraryTrackIndex()
        return storedPlaylistMembership?.resolve(playlistID: String(playlist.persistentID)) { id in
            guard let pid = Self.parsePersistentID(id) else { return nil }
            return self.libraryItemsByID[pid]
        }
    }
    private let libraryRevisionKey = "statsLibraryRevision"
    private let librarySyncedRevisionKey = "statsLibrarySyncedRevision"
    private let libraryModifiedKey = "statsLibraryModifiedAt"
    private let libraryTrackFingerprintsKey = "statsLibraryTrackFingerprintsV1"
    private let libraryPlaylistFingerprintKey = "statsLibraryPlaylistFingerprintV1"
    private let libraryRatingScaleKey = "statsLibraryRatingScale"
    private var server: LocalMusicServer?
    private var completionSampler: Timer?
    private var serverWatchdog: Timer?
    private var requestEvents: [BridgeRequestEvent] = []

    private var nowTitle = "Nothing playing"
    private var nowSubtitle = "Choose playlist"
    private var nowYear = ""
    private var nowStatsLine = ""
    private var nowStatsKey = ""
    private var nowStatsItemInLibrary = true
    private var nowDuration = 0
    private var nowElapsed = 0
    private var isPlaying = false
    private var managedQueue: [MPMediaItem] = []
    private var managedQueueContentItemIDs: [String] = []
    private var managedQueuePreservedOnClear: [Bool] = []
    private var managedQueueCompleted: [Bool] = []
    private var managedQueueIndex = -1
    private var managedQueueTitle = "Hàng chờ"
    private var managedQueueEditable = false
    private var managedQueueAppOwned = false
    private var lastManagedQueueSetAt = Date.distantPast
    private var lastSystemQueueSignature = ""
    private var lastWidgetSignature = ""
    private var lastWidgetArtworkID = ""
    private var lastWidgetQueuePosition = -1
    private var lastRecordedPlayingPersistentID: UInt64?
    private var trackedPlaybackItem: MPMediaItem?
    private var trackedPlaybackQueueIndex = -1
    private var trackedPlaybackElapsed: TimeInterval = 0
    private var trackedPlaybackDuration: TimeInterval = 0
    private var trackedPlaybackObservedAt = Date()
    private var trackedPlaybackStartedAt = Date()
    private var trackedPlaybackWasPlaying = false
    private var trackedPlaybackCompletionRecorded = false
    private var trackedPlaybackCompletionArm = PlaybackCompletionArmState()
    private var mediaRemoteHandle: UnsafeMutableRawPointer?

    private init() {}

    func acceptBonusPlayIntent(_ intent: NativeBonusPlayIntent, selectedQueueIndex: Int? = nil) -> Bool {
        guard intent.isEligible else { return false }
        if let previous = activeBonusPlayIntent(), previous.intent.intentId != intent.intentId {
            _ = CloudPlayStore.shared.updateBonusIntent(previous.intent.intentId, status: "superseded")
        }
        let value = ActiveBonusPlayIntent(intent: intent, acceptedAt: Date().timeIntervalSince1970,
                                          selectedQueueIndex: selectedQueueIndex)
        guard let data = try? JSONEncoder().encode(value) else { return false }
        UserDefaults.standard.set(data, forKey: activeBonusPlayIntentKey)
        return CloudPlayStore.shared.updateBonusIntent(intent.intentId, status: "accepted")
    }

    func cancelBonusPlayIntent(_ intentID: String) {
        if activeBonusPlayIntent()?.intent.intentId == intentID {
            UserDefaults.standard.removeObject(forKey: activeBonusPlayIntentKey)
        }
        _ = CloudPlayStore.shared.updateBonusIntent(intentID, status: "cancelled")
    }

    func clearQueueWideBonusIntentIfNeeded() {
        if let active = activeBonusPlayIntent(), active.intent.isQueueWide {
            UserDefaults.standard.removeObject(forKey: activeBonusPlayIntentKey)
            _ = CloudPlayStore.shared.updateBonusIntent(active.intent.intentId, status: "superseded")
        }
    }

    func bonusIntentSelectedQueueIndex() -> Int? {
        managedQueueIndex >= 0 ? managedQueueIndex : nil
    }

    private func activeBonusPlayIntent() -> ActiveBonusPlayIntent? {
        guard let data = UserDefaults.standard.data(forKey: activeBonusPlayIntentKey) else { return nil }
        return try? JSONDecoder().decode(ActiveBonusPlayIntent.self, from: data)
    }

    private func intentForCompletion(_ item: MPMediaItem, queueIndex: Int) -> NativeBonusPlayIntent? {
        guard let active = activeBonusPlayIntent(),
              Date().timeIntervalSince1970 - active.acceptedAt < 24 * 3600 else { return nil }
        if !active.intent.isQueueWide, let expected = active.selectedQueueIndex, expected != queueIndex { return nil }
        let persistentID = item.persistentID == 0 ? nil : Self.persistentHex(item.persistentID)
        let key = Self.trackKey(artist: item.artist ?? "", album: item.albumTitle, title: item.title ?? "")
        guard active.intent.matches(persistentId: persistentID, trackId: trackID(for: item, key: key)) else { return nil }
        return active.intent
    }

    private var hasStarted = false

    func start() {
        guard !hasStarted else { return }
        hasStarted = true
        lastBridgeResumeAt = Date()
        startServer()
        if nativePlayerSnapshot == nil, let saved = NativePlayerSnapshot.read(from: Self.nativePlayerCacheURL) {
            nativePlayerSnapshot = saved
            applyNativePlayerSnapshot(saved)
        }
        if nativePlayerNetworkMonitor == nil {
            let monitor = NWPathMonitor()
            monitor.pathUpdateHandler = { [weak self] path in
                let available = path.status == .satisfied
                Task { @MainActor in
                    guard let self else { return }
                    let recovered = !self.nativePlayerOnline && available
                    self.nativePlayerOnline = available
                    if recovered {
                        CloudPlayStore.shared.sync()
                        self.nativePlayerCheckEpoch += 1
                        self.allTimeRanksLoaded = false
                        self.allTimeRanksRetryAfter = .distantPast
                        self.loadAllTimeRanksIfNeeded()
                    }
                }
            }
            nativePlayerNetworkMonitor = monitor
            monitor.start(queue: DispatchQueue(label: "Stats.nativePlayerNetwork"))
        }
        appleRecentlyPlayedRecords = cachedAppleRecentlyPlayedRecords()
        loadFavorites()
        setupPlaybackObservers()
        refreshNowPlaying()
        startServerWatchdog()
        scheduleStartupMaintenance()

        // Pebble background keep-alive was removed. Native recovery is now
        // explicit on foreground/manual refresh and never plays silent audio.
    }

    private func scheduleStartupMaintenance() {
        startupMaintenanceWork?.cancel()
        startupMaintenanceGeneration += 1
        let generation = startupMaintenanceGeneration
        let work = DispatchWorkItem { [weak self] in
            guard let self,
                  generation == self.startupMaintenanceGeneration,
                  UIApplication.shared.applicationState == .active else {
                if UIApplication.shared.applicationState != .background {
                    self?.scheduleStartupMaintenance()
                }
                return
            }
            self.startupMaintenanceWork = nil
            self.runStartupMaintenance()
        }
        startupMaintenanceWork = work
        // Let the first WebView frame and initial input complete before
        // touching MediaPlayer/library data or starting cloud reconciliation.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.75, execute: work)
    }

    private func runStartupMaintenance() {
        startupMaintenanceCompleted = true
        repairKnownInvalidCompletedPlaysIfNeeded()
        CloudPlayStore.shared.importEvents(nativeCompletedPlayEvents().map { event in
            CloudPlayEvent(
                eventId: event.eventId,
                persistentId: event.persistentId,
                trackId: event.trackId,
                title: event.title,
                artist: event.artist,
                album: event.album,
                startedAt: event.startedAt,
                completedAt: event.completedAt,
                duration: event.duration,
                device: event.device,
                intentId: event.startIntentId,
                intentOrdinal: event.startIntentId == nil ? nil : 0,
                sleepContext: event.sleepContext
            )
        })
        CloudPlayStore.shared.sync()
        refresh(scheduleNativeBaseline: true)
        lastLifecycleLibraryRefreshAt = Date()
        reconcileSuspendedPlaybackIfNeeded()
        requestMediaAccessIfNeeded()
        refreshAppleRecentlyPlayedIfNeeded()
    }

    func resumeBridge() {
        guard hasStarted else { return }
        if !startupMaintenanceCompleted, startupMaintenanceWork == nil {
            scheduleStartupMaintenance()
        }
        let resumedAt = Date()
        guard resumedAt.timeIntervalSince(lastBridgeResumeAt) >= 1 else { return }
        lastBridgeResumeAt = resumedAt
        let signpost = OSSignpostID(log: nativePlayBaselineLog)
        os_signpost(.begin, log: nativePlayBaselineLog, name: "WakeCritical", signpostID: signpost)
        defer { os_signpost(.end, log: nativePlayBaselineLog, name: "WakeCritical", signpostID: signpost) }
        wakeMaintenancePending = true
        // Make local reads available before asking WebKit for its first paint.
        startServer()
        startServerWatchdog()
        // Preserve capture/recovery ordering. Full-library queries, rank refresh
        // and widget/queue projection do not belong before the wake paint.
        refreshNowPlaying(refreshQueue: false, refreshStats: false)
    }

    func finishBridgeResume() {
        guard hasStarted, wakeMaintenancePending else { return }
        wakeMaintenanceWork?.cancel()
        wakeMaintenanceGeneration += 1
        let generation = wakeMaintenanceGeneration
        let work = DispatchWorkItem { [weak self] in
            guard let self, generation == self.wakeMaintenanceGeneration,
                  UIApplication.shared.applicationState == .active else { return }
            self.wakeMaintenanceWork = nil
            self.wakeMaintenancePending = false
            self.refreshAfterWake()
        }
        wakeMaintenanceWork = work
        // The splash is already gone. Leave enough time for the composited frame,
        // initial input and the WebView's local-first reads before entering
        // MediaPlayer/library maintenance.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: work)
    }

    private func refreshAfterWake() {
        let signpost = OSSignpostID(log: nativePlayBaselineLog)
        os_signpost(.begin, log: nativePlayBaselineLog, name: "WakeMaintenance", signpostID: signpost)
        defer { os_signpost(.end, log: nativePlayBaselineLog, name: "WakeMaintenance", signpostID: signpost) }
        if Date().timeIntervalSince(nativePlayerLastCheck) >= 2 {
            nativePlayerCheckEpoch += 1
            allTimeRanksLoaded = false
        }
        reconcileLibraryChangesAfterInterruption()
        reconcileSuspendedPlaybackIfNeeded()
        let now = Date()
        if now.timeIntervalSince(lastLifecycleLibraryRefreshAt) >= 30 {
            if indexedLibraryRevision == MPMediaLibrary.default().lastModifiedDate,
               MPMediaLibrary.authorizationStatus() == .authorized {
                // Counters can change independently of the structural revision.
                scheduleNativePlayBaselineScan(reusing: StatsSafeSongItems() ?? [])
                restoreManagedQueueIfNeeded()
            } else {
                refresh(scheduleNativeBaseline: true)
            }
            lastLifecycleLibraryRefreshAt = now
        }
        refreshNowPlaying()
        refreshAppleRecentlyPlayedIfNeeded()
    }

    func prepareForBackground() {
        startupMaintenanceGeneration += 1
        startupMaintenanceWork?.cancel()
        startupMaintenanceWork = nil
        wakeMaintenanceGeneration += 1
        wakeMaintenanceWork?.cancel()
        wakeMaintenanceWork = nil
        refreshNowPlaying()
        if let item = trackedPlaybackItem, trackedPlaybackWasPlaying {
            persistPlaybackObservation(item: item, elapsed: trackedPlaybackElapsed, duration: trackedPlaybackDuration, now: Date(), force: true)
        }
        serverWatchdog?.invalidate()
        serverWatchdog = nil
        server?.stop()
    }

    func noteBridgeRequest(path: String) {
        let now = Date()
        requestEvents.append(BridgeRequestEvent(path: path, at: now))
        let cutoff = now.addingTimeInterval(-300)
        requestEvents.removeAll { $0.at < cutoff }
    }

    func restartBridgeServer() {
        startServer()
        server?.restart()
        startServerWatchdog()
    }

    func health(serverReady: Bool) -> [String: Any] {
        let now = Date()
        let formatter = ISO8601DateFormatter()
        let recentRequests = requestEvents.filter { now.timeIntervalSince($0.at) <= 60 }
        let requestsByPath = Dictionary(grouping: recentRequests, by: \.path).mapValues(\.count)
        let topRequest = requestsByPath.max { lhs, rhs in
            if lhs.value == rhs.value {
                return lhs.key > rhs.key
            }
            return lhs.value < rhs.value
        }
        var payload: [String: Any] = [
            "ok": true,
            "name": "StatsMusicBridge",
            "serverReady": serverReady,
            "backgroundTaskActive": false,
            "backgroundTimeRemaining": Self.safeBackgroundTimeRemaining(),
            "requestCount60s": recentRequests.count,
            "topRequestPath60s": topRequest?.key ?? "",
            "topRequestCount60s": topRequest?.value ?? 0,
            "nativePlayerCacheReady": nativePlayerSnapshot != nil,
            "nativePlayerCachedRanks": allTimeRankByTrackID.count,
            "nativePlayerCachedIdentities": nativePlayerSnapshot?.libraryRows.count ?? 0,
            "nativePlayerRankRevision": nativePlayerSnapshot?.version.ranks ?? "",
            "nativePlayerIdentityRevision": nativePlayerSnapshot?.version.identity ?? "",
            "nowTitle": nowTitle,
            "nowArtist": nowSubtitle
        ]
        return payload
    }

    func mediaAccessError(fallback: String) -> String {
        switch MPMediaLibrary.authorizationStatus() {
        case .denied, .restricted:
            return "Stats chưa được cấp quyền Apple Music. Hãy bật quyền trong Cài đặt > Quyền riêng tư & Bảo mật > Media & Apple Music."
        case .notDetermined:
            return "Stats chưa được cấp quyền Apple Music. Hãy mở lại app và cho phép truy cập thư viện nhạc."
        case .authorized:
            return fallback
        @unknown default:
            return fallback
        }
    }

    func refresh(scheduleNativeBaseline: Bool = false) {
        guard MPMediaLibrary.authorizationStatus() == .authorized else {
            playlistObjects = [:]
            return
        }

        observeLibraryChanges()

        let collections = MPMediaQuery.playlists().collections as? [MPMediaPlaylist] ?? []
        playlistObjects = Dictionary(uniqueKeysWithValues: collections.map { ($0.persistentID, $0) })
        refreshLibraryTrackIndex(scheduleNativeBaseline: scheduleNativeBaseline)
        restoreManagedQueueIfNeeded()
    }

    func refreshNativePlaysNow() {
        guard MPMediaLibrary.authorizationStatus() == .authorized else { return }
        // Manual refresh is intentionally song-only. It avoids the expensive
        // playlist-occurrence fingerprint and forces one settled retry because
        // MediaPlayer can expose a stale play count immediately after Music.
        refreshLibraryTrackIndex(scheduleNativeBaseline: true)
        let cycle = nativePlayBaselineCycle
        let work = DispatchWorkItem { [weak self] in
            guard let self, cycle == self.nativePlayBaselineCycle else { return }
            let freshItems = StatsSafeSongItems() ?? []
            self.beginNativePlayBaselineScan(reusing: freshItems, cycle: cycle, attempt: 1, settled: true)
        }
        nativePlayBaselineRetryWorkItems.append(work)
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5, execute: work)
    }

    func allPlaylists() -> [BridgePlaylistSummary] {
        refresh()
        return playlistObjects.values
            .compactMap { playlist -> BridgePlaylistSummary? in
                return BridgePlaylistSummary(
                    id: String(playlist.persistentID),
                    name: playlist.name?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty ?? "Untitled Playlist",
                    trackCount: playlist.count,
                    favorite: effectiveFavoriteIDs.contains(playlist.persistentID)
                )
            }
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    private var livePlaylistPriorityID: UInt64?
    private var livePlaylistRead: Task<NativePlaylistSnapshot?, Never>?
    private var livePlaylistCache: NativePlaylistSnapshot?
    private var livePlaylistRevision = 0
    private var livePlaylistCacheAt: Date = .distantPast
    private var livePlaylistFailureCooldownUntil: Date = .distantPast
    private var livePlaylistVersions: [String: String] = [:]
    private var livePlaylistReadDates: [String: Date] = [:]

    // Codable PlayParameters is opaque: accept only an explicit same-device
    // identity, never infer a persistent ID from a catalog ID or song name.
    private func musicKitPersistentID(_ parameters: MusicKit.PlayParameters?) -> UInt64? {
        guard let parameters, let data = try? JSONEncoder().encode(parameters),
              let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              value["isLibrary"] as? Bool == true,
              let database = value["musicKit_databaseID"] as? String, !database.isEmpty,
              let raw = value["musicKit_persistentID"] as? String else { return nil }
        return StatsMusicKitIdentity.persistentID(raw)
    }

    private func withCurrentPlaylistUsage(_ snapshot: NativePlaylistSnapshot?) -> NativePlaylistSnapshot? {
        guard let snapshot else { return nil }
        let metrics = CloudPlayStore.shared.playlistUsageMetrics()
        let playlists = snapshot.playlists.map { row in
            let usage = metrics[row.id]
            return NativePlaylist(id: row.id, name: row.name, description: row.description,
                folder: row.folder, favourite: row.favourite, path: row.path, items: row.items,
                dateModified: row.dateModified, usageSessions: usage?.validSessions ?? 0,
                usageDepthSum: usage?.depthSum ?? 0, usageLastPlayedAt: usage?.lastPlayedAt, usageDays: usage?.days, usageTrackDays: usage?.trackDays, usageTrackKeysByDay: usage?.trackKeysByDay, usageActivity: usage?.activity)
        }
        return NativePlaylistSnapshot(exportedAt: snapshot.exportedAt, folders: snapshot.folders,
            playlists: playlists, tracks: snapshot.tracks, refreshedPlaylistIds: snapshot.refreshedPlaylistIds)
    }

    func localPlaylistSnapshot(playlistID: UInt64? = nil, completeRefresh: Bool = false) async -> NativePlaylistSnapshot? {
        guard MPMediaLibrary.authorizationStatus() == .authorized else { return nil }
        if let playlistID {
            if let pending = livePlaylistRead { _ = await pending.value }
            livePlaylistPriorityID = playlistID
            livePlaylistCacheAt = .distantPast
            livePlaylistReadDates[String(playlistID)] = nil
        }
        if let pending = livePlaylistRead { return withCurrentPlaylistUsage(await pending.value) }
        if !completeRefresh, playlistID == nil {
            if Date().timeIntervalSince(livePlaylistCacheAt) < 45, livePlaylistCache != nil {
                return withCurrentPlaylistUsage(livePlaylistCache)
            }
            if Date() < livePlaylistFailureCooldownUntil {
                return nil
            }
        }
        guard #available(iOS 16.0, *) else { return nil }
        let task = Task { @MainActor [weak self] in await self?.readMusicKitPlaylistSnapshot(onlyPlaylistID: playlistID, completeRefresh: completeRefresh) }
        livePlaylistRead = task
        let result = await task.value
        livePlaylistRead = nil
        if let result {
            livePlaylistCache = result
            livePlaylistCacheAt = Date()
            livePlaylistFailureCooldownUntil = .distantPast
        } else if playlistID == nil {
            livePlaylistFailureCooldownUntil = Date().addingTimeInterval(60)
        }
        return withCurrentPlaylistUsage(result)
    }

    @available(iOS 16.0, *)
    private func readMusicKitPlaylistSnapshot(onlyPlaylistID: UInt64? = nil, completeRefresh: Bool = false) async -> NativePlaylistSnapshot? {
        let started = Date()
        let readRevision = livePlaylistRevision
        refresh()
        refreshLibraryTrackIndex()
        // Retain unsupported/unavailable playlists, folders and metadata. A
        // failed member or page rejects that playlist, not just that member.
        var saved: NativePlaylistSnapshot?
        if let data = CloudPlayStore.shared.storedPlaylistRosterData(),
           let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           root["version"] as? Int == 2, root["generation"] as? String == "same-device-complete-v1",
           let snapshot = root["snapshot"], let encoded = try? JSONSerialization.data(withJSONObject: snapshot) {
            saved = try? JSONDecoder().decode(NativePlaylistSnapshot.self, from: encoded)
        }
        if let current = livePlaylistCache { saved = current }
        var playlists = saved?.playlists ?? []
        var tracks = saved?.tracks ?? [:]
        var acceptedIDs: [String] = []
        var versions = livePlaylistVersions
        var readDates = livePlaylistReadDates
        var seen = Set<String>()
        do {
            var offset = 0
            var catalog: [MusicKit.Playlist] = []
            while offset < 5000 {
                var request = MusicLibraryRequest<MusicKit.Playlist>()
                request.limit = 100
                request.offset = offset
                let page = try await request.response().items
                if page.isEmpty { break }
                for playlist in page {
                    guard seen.insert(playlist.id.rawValue).inserted else { return nil }
                    catalog.append(playlist)
                }
                offset += page.count
                if page.count < 100 { break }
            }
            guard offset < 5000 else { return nil }
            let catalogPersistentIDs = Set(catalog.compactMap { playlist in musicKitPersistentID(playlist.playParameters).map { String($0) } })
            // Read the open/recently edited playlists first. A large library
            // must not discard successful reads because unrelated shelves are slow.
            catalog.sort { lhs, rhs in
                let lp = musicKitPersistentID(lhs.playParameters) == livePlaylistPriorityID
                let rp = musicKitPersistentID(rhs.playParameters) == livePlaylistPriorityID
                if lp != rp { return lp }
                return (lhs.lastModifiedDate ?? .distantPast) > (rhs.lastModifiedDate ?? .distantPast)
            }
            for playlist in catalog {
                    guard let pid = musicKitPersistentID(playlist.playParameters),
                          let native = playlistObjects[pid], native.name == playlist.name else { continue }
                    if let onlyPlaylistID, pid != onlyPlaylistID { continue }
                    let id = String(pid)
                    let version = playlist.lastModifiedDate.map(Self.isoString)
                    if completeRefresh, let version,
                       playlists.first(where: { $0.id == id })?.dateModified == version {
                        acceptedIDs.append(id)
                        continue
                    }
                    if !completeRefresh, let version, livePlaylistVersions[id] == version,
                       let readAt = livePlaylistReadDates[id], Date().timeIntervalSince(readAt) < 60,
                       playlists.contains(where: { $0.id == id }) {
                        acceptedIDs.append(id)
                        continue
                    }
                    do {
                        let expanded = try await playlist.with([.entries], preferredSource: .library)
                        guard var batch = expanded.entries else { continue }
                        var members: [String] = []
                        var metadata: [String: NativePlaylistTrack] = [:]
                        var entryIDs = Set<String>()
                        var valid = true
                        while true {
                            for entry in batch {
                                guard members.count < 20000, entry.position == members.count,
                                      entryIDs.insert(entry.id.rawValue).inserted,
                                      let itemID = musicKitPersistentID(entry.item?.playParameters) else {
                                    valid = false; break
                                }
                                let id = Self.persistentHex(itemID)
                                if let item = libraryItemsByID[itemID] {
                                    guard item.title == entry.title, item.artist == entry.artistName else {
                                        valid = false; break
                                    }
                                    metadata[id] = NativePlaylistTrack(title: entry.title, artist: item.artist,
                                        album: item.albumTitle, albumArtist: item.albumArtist,
                                        duration: Int(item.playbackDuration.rounded()), year: Int(Self.releaseYear(item)),
                                        persistentId: id, inLibrary: true,
                                        dateAdded: Self.safeDateAdded(item).map(Self.isoString),
                                        lastPlayed: item.lastPlayedDate.map(Self.isoString),
                                        grouping: item.userGrouping?.nonEmpty,
                                        disc: item.discNumber > 0 ? item.discNumber : nil,
                                        trackNumber: item.albumTrackNumber > 0 ? item.albumTrackNumber : nil)
                                } else if case let .song(song)? = entry.item {
                                    // Playlist entries can exist outside the user's song library.
                                    // Keep their verified MusicKit identity and display metadata;
                                    // do not promote them into the library or invent play history.
                                    guard song.title == entry.title, song.artistName == entry.artistName else {
                                        valid = false; break
                                    }
                                    metadata[id] = NativePlaylistTrack(title: song.title, artist: song.artistName,
                                        album: song.albumTitle, albumArtist: nil,
                                        duration: song.duration.map { Int($0.rounded()) },
                                        year: song.releaseDate.map { Calendar(identifier: .gregorian).component(.year, from: $0) },
                                        persistentId: id, inLibrary: false, dateAdded: nil, lastPlayed: nil,
                                        grouping: nil, disc: nil, trackNumber: nil)
                                } else {
                                    valid = false; break
                                }
                                members.append(id)
                            }
                            if !valid || !batch.hasNextBatch { break }
                            guard members.count < 20000, let next = try await batch.nextBatch(limit: 100), !next.isEmpty else { valid = false; break }
                            batch = next
                        }
                        guard valid else {
                            StatsPlayerDiagnostics.shared.record("playlist-musickit-rejected", ["id":id,"name":playlist.name,"resolved":members.count,"entry":batch.first(where: { $0.position == members.count })?.title ?? "unknown"])
                            continue
                        }
                        let old = playlists.first { $0.id == id }
                        let row = NativePlaylist(id: id, name: playlist.name,
                            description: playlist.standardDescription ?? "",
                            folder: old?.folder ?? "Apple Music", favourite: old?.favourite ?? false,
                            path: old?.path ?? "Apple Music", items: members,
                            dateModified: playlist.lastModifiedDate.map(Self.isoString),
                            usageSessions: old?.usageSessions, usageDepthSum: old?.usageDepthSum,
                            usageLastPlayedAt: old?.usageLastPlayedAt, usageDays: old?.usageDays, usageTrackDays: old?.usageTrackDays, usageTrackKeysByDay: old?.usageTrackKeysByDay, usageActivity: old?.usageActivity)
                        if let index = playlists.firstIndex(where: { $0.id == id }) { playlists[index] = row }
                        else { playlists.append(row) }
                        tracks.merge(metadata) { _, new in new }
                        acceptedIDs.append(id)
                        StatsPlayerDiagnostics.shared.record("playlist-musickit-accepted", ["id":id,"name":playlist.name,"count":members.count])
                        if let version { versions[id] = version; readDates[id] = Date() }
                    } catch {
                        StatsPlayerDiagnostics.shared.record("playlist-musickit-rejected", ["id":id,"name":playlist.name,"error":String(describing:error)])
                    }
                    if !completeRefresh, Date().timeIntervalSince(started) > 8 { break }
            }
            // A library notification during an async read invalidates its entire result.
            guard readRevision == livePlaylistRevision, !acceptedIDs.isEmpty else { return nil }
            if completeRefresh, onlyPlaylistID == nil {
                // The MusicKit catalog was paged to completion above. Remove only
                // saved Apple Music rows whose explicit same-device ID is absent;
                // rows with unavailable identities remain protected by the roster.
                playlists.removeAll { row in
                    guard row.folder == "Apple Music", let persistentID = UInt64(row.id) else { return false }
                    return !catalogPersistentIDs.contains(row.id) && playlistObjects[persistentID] == nil
                }
            }
            livePlaylistVersions = versions
            livePlaylistReadDates = readDates
            StatsPlayerDiagnostics.shared.record("playlist-musickit-read", ["accepted":acceptedIDs.count,"retained":playlists.count-acceptedIDs.count,"seconds":Date().timeIntervalSince(started)])
            return NativePlaylistSnapshot(exportedAt: Self.isoString(Date()), folders: saved?.folders ?? ["Apple Music"], playlists: playlists, tracks: tracks, refreshedPlaylistIds: acceptedIDs)
        } catch {
            StatsPlayerDiagnostics.shared.record("playlist-musickit-failed", ["error":String(describing:error)])
            return nil
        }
    }

    @discardableResult
    func beginPlaylistUsageSession(playlistID: UInt64, selectedPersistentID: UInt64? = nil) -> Bool {
        guard let playlist = playlistObjects[playlistID]
            ?? (MPMediaQuery.playlists().collections as? [MPMediaPlaylist])?.first(where: { $0.persistentID == playlistID }),
              let items = storedPlaylistItems(playlist),
              selectedPersistentID == nil || items.contains(where: { $0.persistentID == selectedPersistentID }) else { return false }
        let members = items.compactMap { item in
            item.persistentID == 0 ? nil : Self.persistentHex(item.persistentID)
        }
        let name = playlist.name?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty ?? "Untitled Playlist"
        return CloudPlayStore.shared.beginPlaylistUsageSession(
            device: "ios", localID: String(playlistID), name: name,
            memberPersistentIDs: members
        ) != nil
    }

    func endPlaylistUsageSession() {
        CloudPlayStore.shared.endPlaylistUsageSession(device: "ios")
    }

    func tracks(playlistID: UInt64) -> [BridgeTrackSummary] {
        livePlaylistPriorityID = playlistID
        refreshNowPlaying()
        let playlist = playlistObjects[playlistID] ?? (MPMediaQuery.playlists().collections as? [MPMediaPlaylist])?
            .first(where: { $0.persistentID == playlistID })
        let starts = recentPlayStarts()
        let auditions = playlistAuditions()
        return playlist.flatMap(storedPlaylistItems)?.map { item in
            let recordedStart = starts[Self.persistentHex(item.persistentID)].flatMap(ISO8601DateFormatter().date)
            let latestPlayed = [item.lastPlayedDate, recordedStart]
                .compactMap { $0 }
                .max()
            return BridgeTrackSummary(
                id: String(item.persistentID),
                persistentID: Self.persistentHex(item.persistentID),
                title: item.title?.nonEmpty ?? "Untitled Song",
                subtitle: item.artist?.nonEmpty ?? "",
                year: Self.releaseYear(item),
                lastPlayed: latestPlayed.map(Self.isoString),
                inLibrary: isInLibrary(item, key: Self.trackKey(artist: item.artist ?? "", album: item.albumTitle, title: item.title ?? "")),
                auditionState: auditions[Self.persistentHex(item.persistentID)] ?? (latestPlayed != nil || item.playCount > 0 ? "played" : "unplayed")
            )
        } ?? []
    }

    func nowPlaying(refreshQueue: Bool = true) -> BridgeNowPlaying {
        refreshNowPlaying(refreshQueue: refreshQueue)
        let item = player.nowPlayingItem ?? stopAfterQueue.flatMap { held in heldItems(held)?[held.index] }
        let lastfm = nowStatsItemInLibrary ? nil : lastfmStatsByKey[nowStatsKey]
        let metrics = item.map { item in
            allTimeMetrics(for: item, key: Self.trackKey(artist: item.artist ?? "", album: item.albumTitle, title: item.title ?? ""))
        }
        let preciseElapsed = player.currentPlaybackTime
        let sampledAt = Date().timeIntervalSince1970
        let adjustment = item.flatMap { current -> Int? in
            guard !stopAfterChanging, player.playbackState == .playing else { return nil }
            let epoch = Int(Date().timeIntervalSince1970)
            let started = durablePlaybackObservation().flatMap { $0.persistentId.caseInsensitiveCompare(Self.persistentHex(current.persistentID)) == .orderedSame ? Int($0.startedAt) : nil } ?? epoch - max(0, Int(player.currentPlaybackTime.isFinite ? player.currentPlaybackTime : 0))
            return CloudPlayStore.shared.currentPlayAdjustment(trackID: trackID(for: current, key: Self.trackKey(artist: current.artist ?? "", album: current.albumTitle, title: current.title ?? "")), intentional: intentForCompletion(current, queueIndex: stopAfterQueue?.index ?? player.indexOfNowPlayingItem)?.isEligible == true, startedAt: started, expectedEnd: max(epoch, started + Int(current.playbackDuration)), sleep: SleepListeningMode.currentWithPosition())
        }
        return BridgeNowPlaying(
            adjustmentMilli: adjustment,
            title: nowTitle,
            subtitle: nowSubtitle,
            album: item?.albumTitle?.nonEmpty ?? "",
            persistentID: item.map { $0.persistentID == 0 ? "" : Self.persistentHex($0.persistentID) } ?? "",
            trackID: item.flatMap { trackID(for: $0, key: Self.trackKey(artist: $0.artist ?? "", album: $0.albumTitle, title: $0.title ?? "")) },
            year: nowYear,
            statsLine: nowStatsLine,
            rankComparison: item.flatMap { allTimeStats(for: $0, key: Self.trackKey(artist: $0.artist ?? "", album: $0.albumTitle, title: $0.title ?? ""))?.comparison },
            inLibrary: nowStatsItemInLibrary,
            scrobbles: lastfm?.scrobbles,
            listeners: lastfm?.listeners,
            plays: metrics?.plays ?? 0,
            minutes: metrics?.minutes ?? 0,
            duration: nowDuration,
            elapsed: nowElapsed,
            durationPrecise: item.map { $0.playbackDuration.isFinite ? max(0, $0.playbackDuration) : Double(nowDuration) } ?? Double(nowDuration),
            elapsedPrecise: preciseElapsed.isFinite ? max(0, preciseElapsed) : Double(nowElapsed),
            sampledAt: sampledAt,
            playing: isPlaying
        )
    }

    private(set) var playerStateTiming = ""
    private var cachedPlayerState: BridgePlayerState?
    private var cachedSystemQueueCount: UInt = 0
    private var cachedSystemQueueIndex = -1

    func playerState(includeQueue: Bool = true) -> BridgePlayerState {
        let timingStart = ProcessInfo.processInfo.systemUptime
        let lightweightCache = cachedPlayerState
        let now = nowPlaying(refreshQueue: false)
        let timingNow = ProcessInfo.processInfo.systemUptime
        // Polling elapsed time must not enumerate hundreds of MediaPlayer objects on the UI thread.
        if !includeQueue, let cached = cachedPlayerState ?? lightweightCache {
            let liveIndex = player.nowPlayingItem.flatMap { current in
                managedQueue.firstIndex(where: { Self.sameMediaItem($0, current) })
            } ?? cached.currentIndex
            playerStateTiming = String(format: "now;dur=%.2f, queue;dur=%.2f, rows;dur=0", (timingNow - timingStart) * 1000, (ProcessInfo.processInfo.systemUptime - timingNow) * 1000)
            return BridgePlayerState(
                nowPlaying: now, queue: cached.queue, history: cached.history, systemHistory: cached.systemHistory,
                currentIndex: stopAfterQueue?.index ?? liveIndex,
                queueTitle: cached.queueTitle, queueEditable: cached.queueEditable,
                repeatMode: player.repeatMode == .one ? "one" : player.repeatMode == .all ? "all" : "none",
                shuffleMode: effectiveShuffle ? "songs" : "off",
                recentPlayStarts: cached.recentPlayStarts
            )
        }
        refreshSystemQueueIfAvailable()
        syncManagedQueueIndex()
        let timingQueue = ProcessInfo.processInfo.systemUptime
        if indexedLibraryRevision == nil, MPMediaLibrary.authorizationStatus() == .authorized {
            refreshLibraryTrackIndex()
        }
        let starts = recentPlayStarts()
        let rows = managedQueue.enumerated().map { index, item in
            let key = Self.trackKey(artist: item.artist ?? "", album: item.albumTitle, title: item.title ?? "")
            let inLibrary = isInLibrary(item, key: key)
            if !inLibrary, let artist = item.artist?.nonEmpty, let title = item.title?.nonEmpty {
                fetchLastfmStatsIfNeeded(key: key, artist: artist, title: title)
            }
            let metrics = allTimeMetrics(for: item, key: key)
            let lastfm = inLibrary ? nil : lastfmStatsByKey[key]
            let playedStart = starts[Self.persistentHex(item.persistentID)].flatMap(Self.sharedISO8601Parser.date)
            let libraryItem = libraryItemsByID[item.persistentID]
            let lastPlayed = inLibrary
                ? [item.lastPlayedDate, libraryItem?.lastPlayedDate, playedStart].compactMap { $0 }.max()
                : nil
            return BridgeQueueItem(
                id: item.persistentID == 0 ? "" : Self.persistentHex(item.persistentID),
                trackID: trackID(for: item, key: key),
                title: item.title?.nonEmpty ?? "Untitled Song",
                artist: item.artist?.nonEmpty ?? "",
                album: item.albumTitle?.nonEmpty ?? "",
                year: Self.releaseYear(item),
                statsLine: inLibrary ? allTimeRankLine(for: item, key: key) ?? "" : "",
                rankComparison: inLibrary ? allTimeStats(for: item, key: key)?.comparison : nil,
                lastPlayed: lastPlayed.map(Self.isoString),
                dateAdded: inLibrary ? (Self.safeDateAdded(libraryItem) ?? Self.safeDateAdded(item)).map(Self.isoString) : nil,
                inLibrary: inLibrary,
                scrobbles: lastfm?.scrobbles,
                listeners: lastfm?.listeners,
                plays: metrics.plays,
                minutes: metrics.minutes,
                duration: item.playbackDuration.isFinite ? Int(item.playbackDuration) : 0,
                current: index == managedQueueIndex,
                preservedOnClear: managedQueuePreservedOnClear.indices.contains(index)
                    ? managedQueuePreservedOnClear[index]
                    : false
            )
        }
        let timingRows = ProcessInfo.processInfo.systemUptime
        playerStateTiming = String(format: "now;dur=%.2f, queue;dur=%.2f, rows;dur=%.2f", (timingNow - timingStart) * 1000, (timingQueue - timingNow) * 1000, (timingRows - timingQueue) * 1000)
        let repeatMode = player.repeatMode == .one ? "one" : player.repeatMode == .all ? "all" : "none"
        let shuffleMode = effectiveShuffle ? "songs" : "off"
        let playbackHistory = playbackHistoryItems(excluding: player.nowPlayingItem)
        let queueHistory: [BridgeQueueItem]
        if effectiveShuffle {
            // In shuffle mode (both native .songs and virtualShuffle for Smart/Group shuffle),
            // `managedQueue` is in original playlist order, NOT playback order. Never match
            // `0..<managedQueueIndex` against older Apple Music playbackHistory, which would
            // falsely mark unplayed tracks as already played and hide them from the app Queue.
            queueHistory = rows.indices.compactMap { index in
                managedQueueCompleted.indices.contains(index) && managedQueueCompleted[index] ? rows[index] : nil
            }
        } else {
            let queuePrefix = managedQueueIndex > 0
                ? Array(rows.prefix(Swift.min(managedQueueIndex, rows.count)))
                : []
            var completedQueueIndexes = Set(queuePrefix.indices.filter { index in
                managedQueueCompleted.indices.contains(index) && managedQueueCompleted[index]
            })
            var historyCursor = playbackHistory.count - 1
            for index in queuePrefix.indices.reversed() where !completedQueueIndexes.contains(index) {
                let row = queuePrefix[index]
                let key = Self.trackKey(artist: row.artist, album: row.album, title: row.title)
                guard historyCursor >= 0,
                      let match = stride(from: historyCursor, through: 0, by: -1).first(where: { candidate in
                          let item = playbackHistory[candidate]
                          return Self.trackKey(artist: item.artist, album: item.album, title: item.title) == key
                      }) else { continue }
                completedQueueIndexes.insert(index)
                historyCursor = match - 1
            }
            queueHistory = queuePrefix.indices.compactMap { index in
                completedQueueIndexes.contains(index) ? queuePrefix[index] : nil
            }
        }
        let state = BridgePlayerState(
            nowPlaying: now,
            queue: rows,
            history: queueHistory,
            systemHistory: systemPlaybackHistoryItems(
                excluding: player.nowPlayingItem,
                queueHistory: queueHistory,
                playbackHistory: playbackHistory
            ),
            currentIndex: managedQueueIndex,
            queueTitle: managedQueueTitle,
            queueEditable: managedQueueEditable,
            repeatMode: repeatMode,
            shuffleMode: shuffleMode,
            recentPlayStarts: recentPlayStarts()
        )
        cachedPlayerState = state
        publishWidgetSnapshot(item: player.nowPlayingItem)
        return state
    }

    func artworkData(persistentID: UInt64, size: CGFloat = 360) -> Data? {
        autoreleasepool {
            let requestedSize = size.isFinite ? min(720, max(64, size.rounded())) : 360
            let currentItem = player.nowPlayingItem.flatMap { item in
                item.persistentID == persistentID ? item : nil
            }
            guard let item = currentItem ?? libraryItem(persistentID: persistentID),
                  let image = item.artwork?.image(at: CGSize(width: requestedSize, height: requestedSize)) else { return nil }
            let inputWidth = image.size.width * image.scale
            let inputHeight = image.size.height * image.scale
            guard let target = StatsArtworkPixelSize.target(width: inputWidth, height: inputHeight, requested: requestedSize) else { return nil }
            let output: UIImage
            if inputWidth > target.width || inputHeight > target.height {
                let format = UIGraphicsImageRendererFormat()
                format.scale = 1 // Pixel budget, independent of the phone's screen scale.
                format.opaque = true
                format.preferredRange = .standard
                output = UIGraphicsImageRenderer(size: target, format: format).image { context in
                    let rect = CGRect(origin: .zero, size: target)
                    UIColor.black.setFill()
                    context.fill(rect)
                    image.draw(in: rect) // UIKit applies the source orientation.
                }
            } else {
                output = image // Do not enlarge small originals.
            }
            guard let data = output.jpegData(compressionQuality: 0.86) else { return nil }
            StatsPlayerDiagnostics.shared.record("artwork-size", [
                "requested": requestedSize, "sourceWidth": inputWidth, "sourceHeight": inputHeight,
                "outputWidth": output.cgImage?.width ?? Int(target.width),
                "outputHeight": output.cgImage?.height ?? Int(target.height), "bytes": data.count
            ])
            return data
        }
    }

    /// Bundles MPMediaItems sharing a non-empty Apple Music `userGrouping` (within the same album)
    /// into ordered units, shuffles the units, and flattens. Returns nil if no item has a grouping tag.
    static func groupShuffledItems(_ items: [MPMediaItem], startTrack: MPMediaItem? = nil) -> [MPMediaItem]? {
        let trimmedGroup: (MPMediaItem) -> String = { item in
            (item.userGrouping ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        }
        guard items.contains(where: { !trimmedGroup($0).isEmpty }) else { return nil }
        let albumKey: (MPMediaItem) -> String = { item in
            (item.albumTitle ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        }
        let sortGroup: ([(Int, MPMediaItem)]) -> [MPMediaItem] = { pairs in
            let sameAlbum = pairs.count > 1 && Set(pairs.map { albumKey($0.1) }).count == 1
            return pairs.sorted { a, b in
                if sameAlbum {
                    let da = max(1, a.1.discNumber), db = max(1, b.1.discNumber)
                    if da != db { return da < db }
                    let ta = a.1.albumTrackNumber > 0 ? a.1.albumTrackNumber : Int.max
                    let tb = b.1.albumTrackNumber > 0 ? b.1.albumTrackNumber : Int.max
                    if ta != tb { return ta < tb }
                }
                return a.0 < b.0
            }.map(\.1)
        }

        var pinned: [MPMediaItem] = []
        var remainingPairs: [(Int, MPMediaItem)] = Array(items.enumerated())
        if let start = startTrack, let idx = items.firstIndex(where: { $0.persistentID == start.persistentID }) {
            let g = trimmedGroup(start)
            if !g.isEmpty {
                let same = remainingPairs.filter { trimmedGroup($0.1) == g }
                let others = remainingPairs.filter { trimmedGroup($0.1) != g }
                let sortedSame = sortGroup(same)
                if let pos = sortedSame.firstIndex(where: { $0.persistentID == start.persistentID }) {
                    pinned = Array(sortedSame[pos...])
                    let pinnedIDs = Set(pinned.map(\.persistentID))
                    let leftover = same.filter { !pinnedIDs.contains($0.1.persistentID) }
                    remainingPairs = leftover + others
                } else {
                    pinned = [start]
                    remainingPairs.remove(at: idx)
                }
            } else {
                pinned = [start]
                remainingPairs.remove(at: idx)
            }
        }

        var buckets: [String: [(Int, MPMediaItem)]] = [:]
        var unitKeys: [String] = []
        for pair in remainingPairs {
            let g = trimmedGroup(pair.1)
            if g.isEmpty {
                let key = "s:\(pair.0)"
                buckets[key] = [pair]
                unitKeys.append(key)
            } else {
                let key = "g:\(g)"
                if buckets[key] == nil {
                    buckets[key] = [pair]
                    unitKeys.append(key)
                } else {
                    buckets[key]?.append(pair)
                }
            }
        }

        unitKeys.shuffle()
        var out = pinned
        out.reserveCapacity(items.count)
        for key in unitKeys {
            guard let pairs = buckets[key] else { continue }
            out.append(contentsOf: pairs.count > 1 ? sortGroup(pairs) : [pairs[0].1])
        }
        return out
    }

    private func sortOldestFirst(_ items: [MPMediaItem], lookup: CanonicalLastPlayedLookup? = nil) -> [MPMediaItem] {
        let resolved = lookup ?? CloudPlayStore.shared.canonicalLastPlayedLookup()
        return QueueLastPlayedOrder.oldestFirst(items) { item in
            resolved.effectiveLastPlayed(
                persistentID: Self.persistentHex(item.persistentID),
                artist: item.artist ?? item.albumArtist,
                title: item.title,
                deviceDate: item.lastPlayedDate
            )
        }
    }

    func play(playlistID: UInt64, trackID: UInt64?, trackArtist: String? = nil, trackTitle: String? = nil, action: String = "play", excludedPersistentIDs: Set<UInt64> = [], fullList: Bool = false, randomStart: Bool = false, sessionMode: String = "", sleepCount: Int = 3, minutes: Double? = nil, oldestFirst: Bool = false, groupByGrouping: Bool = true) async -> Bool {
        refresh()
        guard let playlist = playlistObjects[playlistID] else { return false }
        guard let snapshotItems = storedPlaylistItems(playlist) else { return false }
        let filtered = snapshotItems.filter { !excludedPersistentIDs.contains($0.persistentID) }
        // Prioritize the playlist's own playback mode first (oldestFirst / shuffle / sequential),
        // then apply the session mode's cap (Sleep 3/5 songs or Work <= 45 min).
        let oldestLookup = oldestFirst ? CloudPlayStore.shared.canonicalLastPlayedLookup() : nil
        let modeOrdered = oldestFirst ? sortOldestFirst(filtered, lookup: oldestLookup) : filtered
        let items = RandomSessionSelection.select(modeOrdered, mode: sessionMode, sleepCount: sleepCount, shuffle: action == "shuffle" && !oldestFirst) { $0.playbackDuration }
        guard !items.isEmpty else { return false }
        let collection = MPMediaItemCollection(items: items)

        let descriptor: MPMusicPlayerMediaItemQueueDescriptor
        let wantedArtist = Self.normalizedKeyPart(trackArtist ?? "")
        let wantedTitle = Self.normalizedKeyPart(trackTitle ?? "")
        let startTrack = trackID.flatMap { id in items.first(where: { $0.persistentID == id }) }
            ?? items.first(where: { item in
                guard !wantedTitle.isEmpty, Self.normalizedKeyPart(item.title ?? "") == wantedTitle else { return false }
                return wantedArtist.isEmpty || Self.normalizedKeyPart(item.artist ?? "") == wantedArtist
            })
        if let track = startTrack {
            if action == "play" {
                descriptor = MPMusicPlayerMediaItemQueueDescriptor(itemCollection: collection)
                descriptor.startItem = track
            } else {
                descriptor = MPMusicPlayerMediaItemQueueDescriptor(itemCollection: MPMediaItemCollection(items: [track]))
            }
        } else {
            descriptor = MPMusicPlayerMediaItemQueueDescriptor(itemCollection: collection)
        }

        let selectedIndex = startTrack.flatMap { track in items.firstIndex(where: { $0.persistentID == track.persistentID }) } ?? 0
        let startIndex = RandomCollectionStart.index(count: items.count, selected: selectedIndex, random: randomStart && action == "shuffle")
        let resolvedSleepMode = sessionMode == "work" ? "work" : "sleep"
        if (minutes != nil || oldestFirst) && (action == "play" || action == "shuffle") {
            var ordered = action == "shuffle" || fullList ? [items[startIndex]] + Array(items[..<startIndex]) + Array(items.dropFirst(startIndex + 1)) : Array(items.dropFirst(startIndex))
            if oldestFirst { ordered = sortOldestFirst(items, lookup: oldestLookup) }
            guard let limited = try? QueueDurationLimit.select(ordered, minutes: minutes, shuffle: action == "shuffle" && !oldestFirst, duration: { $0.playbackDuration }) else { return false }
            player.shuffleMode = action == "shuffle" && !oldestFirst ? .songs : .off
            guard await prepareAndPlayManagedQueue(limited, startIndex: 0, title: playlist.name?.nonEmpty ?? "Playlist", sleepSession: sessionMode == "sleep" || sessionMode == "work", sleepMode: resolvedSleepMode, durationBounded: minutes != nil) else { return false }
            recordRecentPlayStart(limited[0], force: true)
            return true
        }
        switch action {
        case "play":
            let ordered = fullList ? [items[startIndex]] + Array(items[..<startIndex]) + Array(items.dropFirst(startIndex + 1)) : items
            player.shuffleMode = .off
            guard await prepareAndPlayManagedQueue(ordered, startIndex: fullList ? 0 : startIndex, title: playlist.name?.nonEmpty ?? "Playlist", sleepSession: sessionMode == "sleep" || sessionMode == "work", sleepMode: resolvedSleepMode) else { return false }
        case "shuffle":
            if groupByGrouping, let grouped = Self.groupShuffledItems(items, startTrack: startTrack) {
                player.shuffleMode = .off
                guard await prepareAndPlayManagedQueue(grouped, startIndex: 0, title: playlist.name?.nonEmpty ?? "Playlist", sleepSession: sessionMode == "sleep" || sessionMode == "work", sleepMode: resolvedSleepMode, displayItems: items) else { return false }
            } else {
                player.shuffleMode = .songs
                let ordered = [items[startIndex]] + Array(items[..<startIndex]) + Array(items.dropFirst(startIndex + 1))
                guard await prepareAndPlayManagedQueue(ordered, startIndex: 0, title: playlist.name?.nonEmpty ?? "Playlist", sleepSession: sessionMode == "sleep" || sessionMode == "work", sleepMode: resolvedSleepMode) else { return false }
            }
        case "next":
            if player.nowPlayingItem == nil {
                setManagedQueue(items, startIndex: startIndex, title: playlist.name?.nonEmpty ?? "Playlist")
            } else {
                mutateSystemQueuePreservingPlayback { player.prepend(descriptor) }
                insertManagedQueue(items, afterCurrent: true)
            }
        case "after":
            if player.nowPlayingItem == nil {
                setManagedQueue(items, startIndex: startIndex, title: playlist.name?.nonEmpty ?? "Playlist")
            } else {
                guard await insertManagedQueueAfterPlayNext(items) else { return false }
            }
        case "last":
            if player.nowPlayingItem == nil {
                setManagedQueue(items, startIndex: startIndex)
            } else {
                mutateSystemQueuePreservingPlayback { player.append(descriptor) }
                insertManagedQueue(items, afterCurrent: false)
            }
        default:
            return false
        }

        if (action == "play" || action == "shuffle"), let startTrack {
            recordRecentPlayStart(startTrack, force: true)
        }
        refreshNowPlaying()
        return true
    }

    func resolvedPlaylistTrackPersistentID(playlistID: UInt64, trackID: UInt64?, artist: String?, title: String?, excludedPersistentIDs: Set<UInt64> = []) -> String? {
        guard let playlist = playlistObjects[playlistID] else { return nil }
        guard let snapshotItems = storedPlaylistItems(playlist) else { return nil }
        let items = snapshotItems.filter { !excludedPersistentIDs.contains($0.persistentID) }
        let wantedArtist = Self.normalizedKeyPart(artist ?? "")
        let wantedTitle = Self.normalizedKeyPart(title ?? "")
        let item = trackID.flatMap { id in items.first(where: { $0.persistentID == id }) }
            ?? items.first(where: { item in
                guard !wantedTitle.isEmpty, Self.normalizedKeyPart(item.title ?? "") == wantedTitle else { return false }
                return wantedArtist.isEmpty || Self.normalizedKeyPart(item.artist ?? "") == wantedArtist
            })
        guard let item, item.persistentID != 0 else { return nil }
        return Self.persistentHex(item.persistentID)
    }

    private func prepareAndPlayManagedQueue(_ items: [MPMediaItem], startIndex: Int, title: String, sleepSession: Bool = false, sleepMode: String = "sleep", durationBounded: Bool = false, displayItems: [MPMediaItem]? = nil) async -> Bool {
        guard !items.isEmpty else { return false }
        let safeIndex = min(max(startIndex, 0), items.count - 1)
        let descriptor = MPMusicPlayerMediaItemQueueDescriptor(itemCollection: MPMediaItemCollection(items: items))
        descriptor.startItem = items[safeIndex]
        let requestedShuffleMode = player.shuffleMode
        player.setQueue(with: descriptor)
        let prepared = await withCheckedContinuation { continuation in
            player.prepareToPlay { error in continuation.resume(returning: error == nil) }
        }
        guard prepared else {
            refreshNowPlaying()
            return false
        }
        let shown = (displayItems?.isEmpty == false) ? displayItems! : items
        let shownIndex = displayItems?.firstIndex(where: { $0.persistentID == items[safeIndex].persistentID }) ?? safeIndex
        managedQueue = shown
        managedQueueContentItemIDs = []
        managedQueuePreservedOnClear = Array(repeating: false, count: shown.count)
        managedQueueCompleted = Array(repeating: false, count: shown.count)
        managedQueueIndex = shownIndex
        managedQueueEditable = true
        managedQueueAppOwned = true
        managedQueueTitle = title
        virtualShuffle = (displayItems?.isEmpty == false)
        lastManagedQueueSetAt = Date()
        saveManagedQueue()
        player.shuffleMode = requestedShuffleMode
        if durationBounded { player.repeatMode = .none }
        if sleepSession {
            player.repeatMode = .none
            _ = SleepListeningMode.configure(enabled: false, queueCount: 0)
            _ = SleepListeningMode.configure(enabled: true, queueCount: items.count, persistentIDs: items.map { Self.persistentHex($0.persistentID) }, mode: sleepMode)
        }
        player.play()
        refreshNowPlaying()
        return true
    }

    func openPlaylist(playlistID: UInt64) -> Bool {
        refresh()
        guard let playlist = playlistObjects[playlistID] else { return false }
        let cloudID = playlist.cloudGlobalID?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !cloudID.isEmpty,
              let encoded = cloudID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) else {
            return false
        }
        guard let url = URL(string: "music://music.apple.com/library/playlist/\(encoded)") else {
            return false
        }
        UIApplication.shared.open(url)
        return true
    }

    func addTrackToPlaylist(playlistID: UInt64, persistentID rawPersistentID: String?, storeID rawStoreID: String?, artist: String?, title: String?, album: String?) async -> HTTPResponse {
        guard await ensureMediaAccess() else {
            return .json(["error": "Bạn chưa cấp quyền Apple Music cho app Stats."], status: 403)
        }
        refresh()
        guard let playlist = playlistObjects[playlistID] else {
            return .json(["error": "Không tìm thấy playlist này trên iPhone."], status: 404)
        }
        let item = rawPersistentID.flatMap(Self.parsePersistentID).flatMap { libraryItem(persistentID: $0) }
            ?? libraryItem(artist: artist, title: title, album: album)
        if let item {
            guard let snapshotItems = storedPlaylistItems(playlist) else {
                return .json(["error": "Playlist đang được Music cập nhật. Hãy thử lại."], status: 409)
            }
            if snapshotItems.contains(where: { $0.persistentID == item.persistentID }) {
                return .json(["ok": true, "alreadyInPlaylist": true])
            }
            return await withCheckedContinuation { continuation in
                playlist.add([item]) { [weak self] error in
                    Task { @MainActor in
                        if let error {
                            continuation.resume(returning: .json(["error": error.localizedDescription], status: 400))
                            return
                        }
                        self?.refresh()
                        self?.libraryDidChange()
                        continuation.resume(returning: .json(["ok": true, "added": 1]))
                    }
                }
            }
        }
        guard let storeID = Self.cleanStoreID(rawStoreID) else {
            return .json(["error": "Bài này chưa có ID Apple Music để thêm vào playlist."], status: 400)
        }
        guard let snapshotItems = storedPlaylistItems(playlist) else {
            return .json(["error": "Playlist đang được Music cập nhật. Hãy thử lại."], status: 409)
        }
        if snapshotItems.contains(where: { Self.cleanStoreID($0.playbackStoreID) == storeID }) {
            return .json(["ok": true, "alreadyInPlaylist": true])
        }
        return await withCheckedContinuation { continuation in
            playlist.addItem(withProductID: storeID) { [weak self] error in
                Task { @MainActor in
                    if let error {
                        continuation.resume(returning: .json(["error": error.localizedDescription], status: 400))
                        return
                    }
                    self?.refresh()
                    self?.libraryDidChange()
                    continuation.resume(returning: .json(["ok": true, "added": 1]))
                }
            }
        }
    }

    func playLibraryTrack(persistentID rawPersistentID: String?, storeID rawStoreID: String?, artist: String?, title: String?, album: String?, action: String) async -> Bool {
        guard MPMediaLibrary.authorizationStatus() == .authorized else { return false }
        let itemFromID = rawPersistentID
            .flatMap(Self.parsePersistentID)
            .flatMap { libraryItem(persistentID: $0) }
        let item = itemFromID ?? libraryItem(artist: artist, title: title, album: album)
        let descriptor: MPMusicPlayerQueueDescriptor
        if let item {
            descriptor = MPMusicPlayerMediaItemQueueDescriptor(itemCollection: MPMediaItemCollection(items: [item]))
        } else if let storeID = Self.cleanStoreID(rawStoreID) {
            descriptor = MPMusicPlayerStoreQueueDescriptor(storeIDs: [storeID])
        } else {
            return false
        }
        let wasPlayingSameItem = item.map { current in
            player.nowPlayingItem?.persistentID == current.persistentID && isPlaying
        } ?? false
        switch action {
        case "play":
            if let item {
                setManagedQueue([item], startIndex: 0, title: item.albumTitle?.nonEmpty ?? "Một bài")
            } else {
                player.setQueue(with: descriptor)
                player.play()
                managedQueue = []
                managedQueuePreservedOnClear = []
                managedQueueCompleted = []
                managedQueueIndex = -1
                saveManagedQueue()
            }
        case "playpause":
            if let item,
               let current = player.nowPlayingItem,
               current.persistentID == item.persistentID {
                isPlaying ? player.pause() : player.play()
            } else if let item {
                setManagedQueue([item], startIndex: 0, title: item.albumTitle?.nonEmpty ?? "Một bài")
            } else {
                player.setQueue(with: descriptor)
                player.play()
                managedQueue = []
                managedQueuePreservedOnClear = []
                managedQueueCompleted = []
                managedQueueIndex = -1
                saveManagedQueue()
            }
        case "next":
            if player.nowPlayingItem == nil {
                if let item {
                    setManagedQueue([item], startIndex: 0, title: item.albumTitle?.nonEmpty ?? "Một bài")
                } else {
                    player.setQueue(with: descriptor)
                    player.play()
                }
            } else {
                mutateSystemQueuePreservingPlayback { player.prepend(descriptor) }
                if let item { insertManagedQueue([item], afterCurrent: true) }
            }
        case "after":
            guard let item else { return false }
            if player.nowPlayingItem == nil {
                setManagedQueue([item], startIndex: 0, title: item.albumTitle?.nonEmpty ?? "Một bài")
            } else {
                guard await insertManagedQueueAfterPlayNext([item]) else { return false }
            }
        case "last":
            if player.nowPlayingItem == nil {
                if let item {
                    setManagedQueue([item], startIndex: 0, title: item.albumTitle?.nonEmpty ?? "Một bài")
                } else {
                    player.setQueue(with: descriptor)
                    player.play()
                }
            } else {
                mutateSystemQueuePreservingPlayback { player.append(descriptor) }
                if let item { insertManagedQueue([item], afterCurrent: false) }
            }
        default:
            return false
        }
        if action == "play" || (action == "playpause" && !wasPlayingSameItem) {
            recordRecentPlayStart(item, force: true)
        }
        refreshNowPlaying()
        return true
    }

    // Offline "Open in Music" only foregrounds Music. Do not touch its player or queue.
    func openLibraryMusic(persistentID: String?, artist: String?, title: String?, album: String?, offlineOnly: Bool) async -> Bool {
        guard !offlineOnly || !nativePlayerOnline,
              MPMediaLibrary.authorizationStatus() == .authorized,
              resolvedLibraryTrackPersistentID(persistentID: persistentID, artist: artist, title: title, album: album) != nil,
              let url = URL(string: "music://") else { return false }
        return await withCheckedContinuation { continuation in
            UIApplication.shared.open(url, options: [:]) { opened in
                continuation.resume(returning: opened)
            }
        }
    }

    func resolvedLibraryTrackPersistentID(persistentID rawPersistentID: String?, artist: String?, title: String?, album: String?) -> String? {
        let itemFromID = rawPersistentID
            .flatMap(Self.parsePersistentID)
            .flatMap { libraryItem(persistentID: $0) }
        let item = itemFromID ?? libraryItem(artist: artist, title: title, album: album)
        guard let item, item.persistentID != 0 else { return nil }
        return Self.persistentHex(item.persistentID)
    }

    func playLibraryAlbum(artist: String?, album: String, startPersistentID: UInt64? = nil, startTitle: String? = nil, action: String, excludedPersistentIDs: Set<UInt64> = [], fullList: Bool = false, randomStart: Bool = false, minutes: Double? = nil, oldestFirst: Bool = false, groupByGrouping: Bool = true) async -> Bool {
        guard MPMediaLibrary.authorizationStatus() == .authorized,
              let fullCollection = libraryAlbum(artist: artist, title: album) else { return false }
        let items = fullCollection.items.filter { !excludedPersistentIDs.contains($0.persistentID) }
        guard !items.isEmpty else { return false }
        let collection = MPMediaItemCollection(items: items)
        let descriptor = MPMusicPlayerMediaItemQueueDescriptor(itemCollection: collection)
        let wantedTitle = Self.normalizedKeyPart(startTitle ?? "")
        descriptor.startItem = startPersistentID.flatMap { id in collection.items.first(where: { $0.persistentID == id }) }
            ?? collection.items.first(where: { !wantedTitle.isEmpty && Self.normalizedKeyPart($0.title ?? "") == wantedTitle })
        if (minutes != nil || oldestFirst) && (action == "play" || action == "shuffle") {
            let selected = descriptor.startItem.flatMap { start in items.firstIndex(where: { $0.persistentID == start.persistentID }) } ?? 0
            let index = RandomCollectionStart.index(count: items.count, selected: selected, random: randomStart && action == "shuffle")
            var ordered = action == "shuffle" || fullList ? [items[index]] + Array(items[..<index]) + Array(items.dropFirst(index + 1)) : Array(items.dropFirst(index))
            if oldestFirst { ordered = sortOldestFirst(items) }
            guard let limited = try? QueueDurationLimit.select(ordered, minutes: minutes, shuffle: action == "shuffle" && !oldestFirst, duration: { $0.playbackDuration }) else { return false }
            player.shuffleMode = action == "shuffle" && !oldestFirst ? .songs : .off
            guard await prepareAndPlayManagedQueue(limited, startIndex: 0, title: album, durationBounded: minutes != nil) else { return false }
            recordRecentPlayStart(limited[0], force: true)
            return true
        }
        switch action {
        case "play":
            let startIndex = descriptor.startItem.flatMap { start in collection.items.firstIndex(where: { $0.persistentID == start.persistentID }) } ?? 0
            let ordered = fullList ? [items[startIndex]] + Array(items[..<startIndex]) + Array(items.dropFirst(startIndex + 1)) : items
            player.shuffleMode = .off
            setManagedQueue(ordered, startIndex: fullList ? 0 : startIndex, title: album)
        case "shuffle":
            let items = collection.items
            if groupByGrouping, let grouped = Self.groupShuffledItems(items, startTrack: descriptor.startItem) {
                player.shuffleMode = .off
                guard await prepareAndPlayManagedQueue(grouped, startIndex: 0, title: album, displayItems: items) else { return false }
            } else {
                player.shuffleMode = .songs
                let selectedIndex = descriptor.startItem.flatMap { start in collection.items.firstIndex(where: { $0.persistentID == start.persistentID }) } ?? 0
                let startIndex = RandomCollectionStart.index(count: collection.items.count, selected: selectedIndex, random: randomStart)
                let ordered = [items[startIndex]] + Array(items[..<startIndex]) + Array(items.dropFirst(startIndex + 1))
                guard await prepareAndPlayManagedQueue(ordered, startIndex: 0, title: album) else { return false }
            }
        case "next":
            if player.nowPlayingItem == nil {
                let startIndex = descriptor.startItem.flatMap { start in collection.items.firstIndex(where: { $0.persistentID == start.persistentID }) } ?? 0
                setManagedQueue(collection.items, startIndex: startIndex, title: album)
            } else {
                mutateSystemQueuePreservingPlayback { player.prepend(descriptor) }
                insertManagedQueue(collection.items, afterCurrent: true)
            }
        case "after":
            if player.nowPlayingItem == nil {
                let startIndex = descriptor.startItem.flatMap { start in collection.items.firstIndex(where: { $0.persistentID == start.persistentID }) } ?? 0
                setManagedQueue(collection.items, startIndex: startIndex, title: album)
            } else {
                guard await insertManagedQueueAfterPlayNext(collection.items) else { return false }
            }
        case "last":
            if player.nowPlayingItem == nil {
                let startIndex = descriptor.startItem.flatMap { start in collection.items.firstIndex(where: { $0.persistentID == start.persistentID }) } ?? 0
                setManagedQueue(collection.items, startIndex: startIndex, title: album)
            } else {
                mutateSystemQueuePreservingPlayback { player.append(descriptor) }
                insertManagedQueue(collection.items, afterCurrent: false)
            }
        default:
            return false
        }
        if (action == "play" || action == "shuffle"), let startItem = descriptor.startItem {
            recordRecentPlayStart(startItem, force: true)
        }
        refreshNowPlaying()
        return true
    }

    func resolvedAlbumTrackPersistentID(artist: String?, album: String, startPersistentID: UInt64?, startTitle: String?, excludedPersistentIDs: Set<UInt64> = []) -> String? {
        guard let collection = libraryAlbum(artist: artist, title: album) else { return nil }
        let items = collection.items.filter { !excludedPersistentIDs.contains($0.persistentID) }
        let wantedTitle = Self.normalizedKeyPart(startTitle ?? "")
        let item = startPersistentID.flatMap { id in items.first(where: { $0.persistentID == id }) }
            ?? items.first(where: { !wantedTitle.isEmpty && Self.normalizedKeyPart($0.title ?? "") == wantedTitle })
            ?? items.first
        guard let item, item.persistentID != 0 else { return nil }
        return Self.persistentHex(item.persistentID)
    }

    func playLibraryQueue(persistentIDs: [UInt64], action: String = "play", readSession: Bool = false, minutes: Double? = nil, oldestFirst: Bool = false, displayOrderIDs: [UInt64]? = nil, queueTitle: String? = nil, playlistID: UInt64? = nil, excludedPersistentIDs: Set<UInt64> = []) async -> Bool {
        guard MPMediaLibrary.authorizationStatus() == .authorized else { return false }
        var items: [MPMediaItem] = []
        var resolvedDisplay: [MPMediaItem]? = nil
        var resolvedTitle = queueTitle
        if let playlistID {
            refresh()
            if let playlist = playlistObjects[playlistID] {
                let playlistItems = playlist.items.filter { !excludedPersistentIDs.contains($0.persistentID) }
                if !playlistItems.isEmpty {
                    var bucketsByID: [UInt64: [MPMediaItem]] = [:]
                    for item in playlistItems {
                        bucketsByID[item.persistentID, default: []].append(item)
                    }
                    var ordered: [MPMediaItem] = []
                    ordered.reserveCapacity(playlistItems.count)
                    for id in persistentIDs {
                        if var list = bucketsByID[id], !list.isEmpty {
                            ordered.append(list.removeFirst())
                            bucketsByID[id] = list
                        }
                    }
                    // Append any remaining playlist items not matched by snapshot persistentIDs (e.g. >200 tracks or cross-device ID)
                    // so Smart/Group shuffle NEVER drops tracks from the playlist.
                    var leftovers: [MPMediaItem] = []
                    for item in playlistItems {
                        if var list = bucketsByID[item.persistentID], !list.isEmpty {
                            leftovers.append(list.removeFirst())
                            bucketsByID[item.persistentID] = list
                        }
                    }
                    if !leftovers.isEmpty {
                        if let groupedLeftovers = Self.groupShuffledItems(leftovers) {
                            ordered.append(contentsOf: groupedLeftovers)
                        } else {
                            leftovers.shuffle()
                            ordered.append(contentsOf: leftovers)
                        }
                    }
                    items = ordered
                    resolvedDisplay = playlistItems
                    if resolvedTitle == nil { resolvedTitle = playlist.name?.nonEmpty }
                }
            }
        }
        if items.isEmpty {
            items = persistentIDs.compactMap { libraryItem(persistentID: $0) }
            resolvedDisplay = displayOrderIDs.flatMap { ids in
                let list = ids.compactMap { libraryItem(persistentID: $0) }
                return list.isEmpty ? nil : list
            }
        }
        guard !items.isEmpty else { return false }
        if minutes != nil || oldestFirst {
            let ordered = oldestFirst ? sortOldestFirst(items) : items
            guard playlistID != nil || items.count == persistentIDs.count,
                  let limited = try? QueueDurationLimit.select(ordered, minutes: minutes, shuffle: action == "shuffle" && !oldestFirst, duration: { $0.playbackDuration }) else { return false }
            player.shuffleMode = action == "shuffle" && !oldestFirst ? .songs : .off
            guard await prepareAndPlayManagedQueue(limited, startIndex: 0, title: resolvedTitle ?? "Danh sách", durationBounded: minutes != nil, displayItems: resolvedDisplay) else { return false }
            recordRecentPlayStart(limited[0], force: true)
            return true
        }
        if readSession {
            guard items.count == persistentIDs.count else { return false }
            let previousShuffle = player.shuffleMode
            player.shuffleMode = .off
            guard await prepareAndPlayManagedQueue(items, startIndex: 0, title: "Read", sleepSession: true, sleepMode: "read") else {
                player.shuffleMode = previousShuffle
                return false
            }
            endPlaylistUsageSession()
            recordRecentPlayStart(items[0], force: true)
            return true
        }
        if let resolvedDisplay {
            player.shuffleMode = .off
            guard await prepareAndPlayManagedQueue(items, startIndex: 0, title: resolvedTitle ?? "Danh sách", displayItems: resolvedDisplay) else { return false }
            recordRecentPlayStart(items[0], force: true)
            return true
        }
        virtualShuffle = false
        player.shuffleMode = action == "shuffle" ? .songs : .off
        setManagedQueue(items, startIndex: 0, title: resolvedTitle ?? "Danh sách")
        recordRecentPlayStart(items[0], force: true)
        return true
    }

    func playManagedQueue(at index: Int) -> Bool {
        guard managedQueueEditable, managedQueue.indices.contains(index) else { return false }
        setManagedQueue(
            managedQueue,
            startIndex: index,
            preservedOnClear: managedQueuePreservedOnClear,
            completed: managedQueueCompleted
        )
        return true
    }

    private var movingQueueItem = false

    func moveManagedQueue(from: Int, to: Int) async -> Bool {
        guard !movingQueueItem else { return false }
        movingQueueItem = true
        defer { movingQueueItem = false }
        refreshNowPlaying()
        alignManagedQueuePreservation()
        alignManagedQueueCompletion()
        guard managedQueueEditable, managedQueue.indices.contains(from), managedQueue.indices.contains(to),
              from > managedQueueIndex, to > managedQueueIndex else { return false }
        guard from != to else { return true }

        // Stats can own the queue or display a window of Music's queue. Use the
        // live occurrence IDs even when the app-owned cache has none yet.
        beginSystemQueueResponseLoadingIfAvailable()
        guard let snapshot = rawSystemQueueSnapshot() else { return false }
        var ids = managedQueueContentItemIDs
        if systemQueue(snapshot.items, matches: managedQueue) {
            ids = snapshot.contentItemIDs
        }
        guard ids.count == managedQueue.count, Set(ids).count == ids.count,
              snapshot.contentItemIDs.filter(Set(ids).contains) == ids else { return false }
        let before = managedQueue
        var flags = managedQueuePreservedOnClear
        var completed = managedQueueCompleted
        var next = before
        let item = next.remove(at: from)
        next.insert(item, at: to)
        let flag = flags.remove(at: from)
        flags.insert(flag, at: to)
        let completion = completed.remove(at: from)
        completed.insert(completion, at: to)
        let moved = ids.remove(at: from)
        ids.insert(moved, at: to)
        let predecessor = ids[to - 1]
        var expected = snapshot.contentItemIDs.filter { $0 != moved }
        guard let anchor = expected.firstIndex(of: predecessor),
              let source = snapshot.contentItemIDs.firstIndex(of: moved),
              source > player.indexOfNowPlayingItem, anchor >= player.indexOfNowPlayingItem else { return false }
        expected.insert(moved, at: anchor + 1)
        guard sendMediaRemoteQueueCommand(
            commandSelector: "reorderQueueCommand",
            eventSelector: "newCommandEventWithInsertingContentItemID:afterContentItemID:",
            commandType: 0x82, contentItemID: moved, referenceContentItemID: predecessor
        ), await waitForRawSystemQueue(expectedContentItemIDs: expected) else { return false }

        guard systemQueue(managedQueue, matches: before) || systemQueue(managedQueue, matches: next) else { return false }
        managedQueue = next
        managedQueueContentItemIDs = ids
        managedQueuePreservedOnClear = flags
        managedQueueCompleted = completed
        lastManagedQueueSetAt = Date()
        syncManagedQueueIndex()
        saveManagedQueue()
        return true
    }

    func removeManagedQueueItem(at index: Int) async -> Bool {
        alignManagedQueuePreservation()
        alignManagedQueueCompletion()
        guard managedQueueEditable, managedQueue.indices.contains(index), index != managedQueueIndex else { return false }
        refreshNowPlaying()
        let current = player.nowPlayingItem
        let elapsed = player.currentPlaybackTime
        let wasPlaying = player.playbackState == .playing
        if await removeSystemQueueItem(at: index) {
            return true
        }
        let removedCurrent = current.map { Self.sameMediaItem(managedQueue[index], $0) } ?? false
        managedQueue.remove(at: index)
        if managedQueuePreservedOnClear.indices.contains(index) {
            managedQueuePreservedOnClear.remove(at: index)
        }
        if managedQueueCompleted.indices.contains(index) {
            managedQueueCompleted.remove(at: index)
        }
        managedQueueContentItemIDs = []
        guard !managedQueue.isEmpty else {
            player.stop()
            managedQueueIndex = -1
            saveManagedQueue()
            refreshNowPlaying()
            return true
        }
        let nextIndex = current.flatMap { currentItem in managedQueue.firstIndex(where: { Self.sameMediaItem($0, currentItem) }) }
            ?? min(index, managedQueue.count - 1)
        return await rebuildManagedQueue(startIndex: nextIndex, shouldPlay: wasPlaying, resumeAt: removedCurrent ? nil : elapsed)
    }

    func clearManagedQueueUpcomingItems() async -> Bool {
        alignManagedQueuePreservation()
        alignManagedQueueCompletion()
        guard managedQueueEditable,
              managedQueue.indices.contains(managedQueueIndex) else { return false }
        let removableIndexes = managedQueue.indices.filter {
            $0 > managedQueueIndex && !(managedQueuePreservedOnClear.indices.contains($0) && managedQueuePreservedOnClear[$0])
        }
        guard !removableIndexes.isEmpty else { return true }
        refreshNowPlaying()
        let current = player.nowPlayingItem
        let elapsed = player.currentPlaybackTime
        let wasPlaying = player.playbackState == .playing
        let retained = managedQueue.enumerated().filter { index, _ in
            index <= managedQueueIndex
                || (managedQueuePreservedOnClear.indices.contains(index) && managedQueuePreservedOnClear[index])
        }
        let retainedQueue = retained.map(\.element)
        let retainedPreservation = retained.map { index, _ in
            managedQueuePreservedOnClear.indices.contains(index) && managedQueuePreservedOnClear[index]
        }
        let retainedCompletion = retained.map { index, _ in
            managedQueueCompleted.indices.contains(index) && managedQueueCompleted[index]
        }

        if let snapshot = rawSystemQueueSnapshot(),
           systemQueue(snapshot.items, matches: managedQueue) {
            var expectedContentItemIDs = snapshot.contentItemIDs
            var removedInPlace = true
            for index in removableIndexes.sorted(by: >) {
                guard expectedContentItemIDs.indices.contains(index) else {
                    removedInPlace = false
                    break
                }
                let removedID = expectedContentItemIDs.remove(at: index)
                guard sendMediaRemoteQueueCommand(
                    commandSelector: "removeFromPlaybackQueueCommand",
                    eventSelector: "newCommandEventWithContentItemIdentifier:",
                    commandType: 0x81,
                    contentItemID: removedID
                ), await waitForRawSystemQueue(expectedContentItemIDs: expectedContentItemIDs) else {
                    removedInPlace = false
                    break
                }
            }
            if removedInPlace {
                managedQueue = retainedQueue
                managedQueuePreservedOnClear = retainedPreservation
                managedQueueCompleted = retainedCompletion
                managedQueueContentItemIDs = expectedContentItemIDs
                managedQueueIndex = current.flatMap { currentItem in
                    managedQueue.firstIndex(where: { Self.sameMediaItem($0, currentItem) })
                } ?? min(managedQueueIndex, managedQueue.count - 1)
                lastManagedQueueSetAt = Date()
                saveManagedQueue()
                refreshNowPlaying()
                NSLog("Stats queue clear: removed %ld items in place", removableIndexes.count)
                return true
            }
        }

        managedQueue = retainedQueue
        managedQueuePreservedOnClear = retainedPreservation
        managedQueueCompleted = retainedCompletion
        managedQueueContentItemIDs = []
        let index = current.flatMap { currentItem in managedQueue.firstIndex(where: { Self.sameMediaItem($0, currentItem) }) }
            ?? min(managedQueueIndex, managedQueue.count - 1)
        return await rebuildManagedQueue(startIndex: index, shouldPlay: wasPlaying, resumeAt: elapsed)
    }

    func seek(to seconds: Double) -> Bool {
        guard seconds.isFinite, seconds >= 0, player.nowPlayingItem != nil else { return false }
        let duration = player.nowPlayingItem?.playbackDuration ?? 0
        player.currentPlaybackTime = duration > 0 ? min(seconds, duration) : seconds
        refreshNowPlaying()
        return true
    }

    func addLibraryTrack(storeID rawStoreID: String?, artist: String?, title: String?, album: String?) async -> HTTPResponse {
        guard await ensureMediaAccess() else {
            return .json(["error": "Bạn chưa cấp quyền Apple Music cho app Stats."], status: 403)
        }
        if libraryItem(artist: artist, title: title, album: album) != nil {
            return .json(["ok": true, "alreadyInLibrary": true])
        }
        guard let storeID = Self.cleanStoreID(rawStoreID) else {
            return .json(["error": "Chưa có ID Apple Music để thêm bài này."], status: 400)
        }
        StatsPlayerDiagnostics.shared.record("library-add-begin", ["storeID": storeID])
        return await withCheckedContinuation { continuation in
            MPMediaLibrary.default().addItem(withProductID: storeID) { [weak self] entities, error in
                StatsPlayerDiagnostics.shared.record("library-add-end", ["storeID": storeID, "success": error == nil])
                Task { @MainActor in
                    if let error {
                        continuation.resume(returning: .json(["error": error.localizedDescription], status: 400))
                        return
                    }
                    self?.refresh()
                    self?.libraryDidChange()
                    continuation.resume(returning: .json(["ok": true, "added": entities.count]))
                }
            }
        }
    }

    func addCurrentTrackToLibrary() async -> HTTPResponse {
        refreshNowPlaying()
        guard let item = player.nowPlayingItem,
              let title = item.title?.nonEmpty else {
            return .json(["error": "Không có bài đang phát."], status: 400)
        }
        return await addLibraryTrack(
            storeID: item.playbackStoreID,
            artist: item.artist,
            title: title,
            album: item.albumTitle
        )
    }

    func syncLibraryToStats(apiBase: String, token: String) async -> HTTPResponse {
        guard !librarySyncBusy else {
            return .json(["error": "Thư viện đang đồng bộ."], status: 409)
        }
        librarySyncBusy = true
        defer { librarySyncBusy = false }
        guard await ensureMediaAccess() else {
            return .json(["error": "Bạn chưa cấp quyền Apple Music cho app Stats."], status: 403)
        }
        guard let base = URL(string: apiBase), ["https", "http"].contains(base.scheme?.lowercased() ?? "") else {
            return .json(["error": "API không hợp lệ"], status: 400)
        }

        guard libraryChangeWork == nil else {
            return .json(["error": "Thư viện đang cập nhật. Hãy thử lại."], status: 409)
        }
        refresh()
        let revision = UserDefaults.standard.string(forKey: libraryRevisionKey) ?? ""
        let items = StatsSafeSongItems() ?? []
        let tracks = items.compactMap(Self.nativeTrack)
        localLibrarySnapshotCache = tracks
        recordLocalLibrarySnapshotDiagnostics(items: items, tracks: tracks, source: "sync")
        guard !tracks.isEmpty else {
            return .json(["error": "Không đọc được bài hát nào trong Apple Music Library."], status: 400)
        }
        let exportedAt = Self.isoString(Date())
        let trackFingerprints = Dictionary(uniqueKeysWithValues: tracks.compactMap { track -> (String, String)? in
            guard let id = track.apple_pid else { return nil }
            return (id, Self.fingerprint(track))
        })
        let previousFingerprints = loadLibraryTrackFingerprints()
        let unidentifiedTrack = trackFingerprints.count != tracks.count
        let addedTrack = previousFingerprints.map { previous in
            trackFingerprints.keys.contains { previous[$0] == nil }
        } ?? true
        let fullSync = previousFingerprints == nil || unidentifiedTrack || addedTrack
        let changedTracks = fullSync ? tracks : tracks.filter { track in
            guard let id = track.apple_pid else { return true }
            return previousFingerprints?[id] != trackFingerprints[id]
        }
        let removedApplePids = fullSync ? [] : previousFingerprints!.keys.filter { trackFingerprints[$0] == nil }.sorted()
        // Song sync must never enumerate playlist membership. The old path can
        // abort inside Apple's dispatch queue, beyond an Objective-C catch.
        StatsPlayerDiagnostics.shared.record("library-sync-song-only", ["revision": revision])
        if !fullSync && changedTracks.isEmpty && removedApplePids.isEmpty {
            UserDefaults.standard.set(revision, forKey: librarySyncedRevisionKey)
            saveLibraryTrackFingerprints(trackFingerprints)
            return .json(["ok": true, "summary": [
                "source": "iOS Music Library", "mode": "delta", "tracks": tracks.count,
                "delta_tracks": 0, "removed": 0, "added": 0, "changed": 0,
                "missing": 0, "metadata_changed": 0, "matched": tracks.count
            ]])
        }
        let payload = NativeLibrarySyncPayload(
            source: "ios-media-library",
            exportedAt: exportedAt,
            mode: fullSync ? "full" : "delta",
            tracks: changedTracks,
            removedApplePids: removedApplePids,
            totalTracks: tracks.count,
            playlists: nil
        )

        do {
            var url = base
            url.appendPathComponent("library/native-sync")
            var request = URLRequest(url: url, timeoutInterval: 120)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            request.httpBody = try JSONEncoder().encode(payload)
            let (data, response) = try await URLSession.shared.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 502
            if (200..<300).contains(status) {
                // A change arriving during upload must remain pending for the next sync.
                UserDefaults.standard.set(revision, forKey: librarySyncedRevisionKey)
                saveLibraryTrackFingerprints(trackFingerprints)
                // Keep the last good display. Passive counters need only a cheap version check.
                nativePlayerCheckEpoch += 1
                allTimeRanksLoaded = false
                allTimeRanksRetryAfter = .distantPast
                loadAllTimeRanksIfNeeded()
                return .rawJSON(data, status: status)
            }
            if status == 409, String(data: data, encoding: .utf8)?.contains("full_sync_required") == true {
                UserDefaults.standard.removeObject(forKey: libraryTrackFingerprintsKey)
                UserDefaults.standard.removeObject(forKey: libraryPlaylistFingerprintKey)
            }
            let message = Self.serverErrorMessage(data) ?? "Không nhập được thư viện vào server Stats."
            return .json(["error": message], status: status)
        } catch {
            return .json(["error": "Không gửi được thư viện lên server Stats."], status: 502)
        }
    }

    func control(_ action: String) -> Bool {
        switch action {
        case "playpause":
            isPlaying ? player.pause() : player.play()
        case "next":
            if player.playbackState == .playing {
                recordPlaylistAudition(player.nowPlayingItem, state: "skipped")
            }
            player.skipToNextItem()
        case "previous":
            player.skipToPreviousItem()
        case "play":
            player.play()
        case "pause":
            player.pause()
        case "repeat":
            switch player.repeatMode {
            case .all: player.repeatMode = .one
            case .one: player.repeatMode = .none
            default: player.repeatMode = .all
            }
        case "shuffle":
            player.shuffleMode = player.shuffleMode == .songs ? .off : .songs
        default:
            return false
        }
        refreshNowPlaying()
        return true
    }

    func updateWidgetPlaylists(payload: String) -> Bool {
        guard let data = payload.data(using: .utf8),
              let decoded = try? JSONDecoder().decode([StatsWidgetPlaylistItem].self, from: data) else {
            return false
        }
        let playlists = Array(decoded.prefix(4)).filter {
            !$0.id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            !$0.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
        guard !playlists.isEmpty else { return true }
        guard let encoded = try? JSONEncoder().encode(playlists) else { return false }
        writeWidgetData(encoded, account: widgetPlaylistsKey)
        writeWidgetData(encoded, account: widgetPlaylistsBackupKey)
        WidgetCenter.shared.reloadTimelines(ofKind: "StatsNowPlayingWidget")
        return true
    }

    func consumeWidgetPlaylistSelection() -> String {
        let value = readWidgetData(account: widgetPlaylistSelectionKey)
            .flatMap { String(data: $0, encoding: .utf8) } ?? ""
        writeWidgetData(nil, account: widgetPlaylistSelectionKey)
        return value
    }

    func seekForward(seconds: Double) -> Bool {
        guard seconds > 0 else { return false }
        let current = player.currentPlaybackTime.isFinite ? player.currentPlaybackTime : 0
        let duration = player.nowPlayingItem?.playbackDuration ?? 0
        let target = duration > 0 ? min(current + seconds, max(duration - 1, 0)) : current + seconds
        player.currentPlaybackTime = max(target, 0)
        refreshNowPlaying()
        return true
    }

    func setFavorite(playlistID: UInt64, enabled: Bool) {
        if enabled {
            favoriteIDs.insert(playlistID)
            excludedFavoriteIDs.remove(playlistID)
        } else {
            favoriteIDs.remove(playlistID)
            excludedFavoriteIDs.insert(playlistID)
        }
        saveFavorites()
    }

    func markCurrentTrack(action: String) -> Bool {
        guard action == "save" || action == "dislike",
              let item = player.nowPlayingItem,
              let title = item.title?.nonEmpty else { return false }

        refreshNowPlaying()
        let artist = item.artist?.nonEmpty ?? ""
        let trackKey = Self.trackKey(artist: artist, album: item.albumTitle, title: title)
        let inLibrary = isInLibrary(item, key: trackKey)
        let mark = BridgeMarkedTrack(
            id: UUID().uuidString,
            action: action,
            title: title,
            artist: artist,
            album: item.albumTitle?.nonEmpty ?? "",
            year: Self.releaseYear(item),
            statsLine: nowStatsLine,
            persistentID: item.persistentID == 0 ? "" : String(item.persistentID),
            inLibrary: inLibrary,
            createdAt: ISO8601DateFormatter().string(from: Date())
        )

        let key = action == "save" ? savedTracksKey : dislikedTracksKey
        var rows = markedTracks(action: action)
        rows.removeAll { existing in
            if !mark.persistentID.isEmpty, existing.persistentID == mark.persistentID { return true }
            return Self.normalizedKeyPart(existing.artist) == Self.normalizedKeyPart(mark.artist)
                && Self.normalizedKeyPart(existing.title) == Self.normalizedKeyPart(mark.title)
        }
        rows.insert(mark, at: 0)
        if rows.count > 200 {
            rows = Array(rows.prefix(200))
        }
        saveMarkedTracks(rows, key: key)
        if action == "dislike" {
            player.skipToNextItem()
            refreshNowPlaying()
        }
        return true
    }

    func markedTracks(action: String) -> [BridgeMarkedTrack] {
        let key = action == "dislike" ? dislikedTracksKey : savedTracksKey
        guard let data = UserDefaults.standard.data(forKey: key),
              let rows = try? JSONDecoder().decode([BridgeMarkedTrack].self, from: data) else { return [] }
        return rows
    }

    func openMarkedTrack(action: String, id: String) -> Bool {
        guard let track = markedTracks(action: action).first(where: { $0.id == id }) else { return false }
        let query = [track.artist, track.title].filter { !$0.isEmpty }.joined(separator: " ")
        guard !query.isEmpty else { return false }

        var components = URLComponents()
        components.scheme = "music"
        components.host = "music.apple.com"
        components.path = "/search"
        components.queryItems = [URLQueryItem(name: "term", value: query)]

        guard let url = components.url else { return false }
        UIApplication.shared.open(url)
        return true
    }

    private func saveMarkedTracks(_ rows: [BridgeMarkedTrack], key: String) {
        if let data = try? JSONEncoder().encode(rows) {
            UserDefaults.standard.set(data, forKey: key)
        }
    }

    private func requestMediaAccessIfNeeded() {
        switch MPMediaLibrary.authorizationStatus() {
        case .authorized:
            reconcileLibraryChangesAfterInterruption()
        case .notDetermined:
            MPMediaLibrary.requestAuthorization { [weak self] status in
                guard status == .authorized else { return }
                Task { @MainActor in
                    self?.refresh()
                    self?.lastLifecycleLibraryRefreshAt = Date()
                    self?.reconcileLibraryChangesAfterInterruption()
                }
            }
        default:
            break
        }
    }

    private func ensureMediaAccess() async -> Bool {
        switch MPMediaLibrary.authorizationStatus() {
        case .authorized:
            refresh()
            return true
        case .notDetermined:
            return await withCheckedContinuation { continuation in
                MPMediaLibrary.requestAuthorization { [weak self] status in
                    Task { @MainActor in
                        if status == .authorized {
                            self?.refresh()
                            continuation.resume(returning: true)
                        } else {
                            continuation.resume(returning: false)
                        }
                    }
                }
            }
        default:
            return false
        }
    }

    // MediaPlayer exposes 0...5 stars; the statistics library stores 0...100.
    static func libraryRatingValue(_ stars: Int) -> Int? {
        guard stars > 0 else { return nil }
        return min(stars, 5) * 20
    }

    private static func nativeTrack(_ item: MPMediaItem) -> NativeLibraryTrack? {
        guard let title = item.title?.nonEmpty else { return nil }
        let releaseDate = item.releaseDate
        let metadata = NativeLibraryMetadata(
            persistentId: item.persistentID == 0 ? nil : persistentHex(item.persistentID),
            playbackStoreId: cleanStoreID(item.playbackStoreID),
            releaseDate: releaseDate.map(dayString),
            disc: positive(item.discNumber),
            discCount: positive(item.discCount),
            trackCount: positive(item.albumTrackCount),
            trackNumber: positive(item.albumTrackNumber),
            loved: nil,
            disliked: nil,
            albumRating: nil,
            bpm: positive(item.beatsPerMinute),
            composer: item.composer?.nonEmpty,
            grouping: item.userGrouping?.nonEmpty,
            artworkCount: item.artwork == nil ? 0 : 1,
            isCloudItem: item.isCloudItem,
            hasProtectedAsset: item.hasProtectedAsset,
            albumPersistentID: item.albumPersistentID == 0 ? nil : persistentHex(item.albumPersistentID),
            artistPersistentID: item.artistPersistentID == 0 ? nil : persistentHex(item.artistPersistentID),
            albumArtistPersistentID: item.albumArtistPersistentID == 0 ? nil : persistentHex(item.albumArtistPersistentID),
            genrePersistentID: item.genrePersistentID == 0 ? nil : persistentHex(item.genrePersistentID)
        )
        let year = releaseDate.map { Calendar.current.component(.year, from: $0) }.flatMap { $0 > 0 ? $0 : nil }
        let duration = item.playbackDuration.isFinite && item.playbackDuration > 0 ? Int(item.playbackDuration.rounded()) : nil
        return NativeLibraryTrack(
            title: title,
            artist: item.artist?.nonEmpty,
            album: item.albumTitle?.nonEmpty,
            albumArtist: item.albumArtist?.nonEmpty,
            genre: item.genre?.nonEmpty,
            duration_s: duration,
            year: year,
            date_added: localMinuteString(safeDateAdded(item)),
            comments: item.comments?.nonEmpty,
            apple_plays: item.playCount,
            apple_skips: item.skipCount,
            my_rating: Self.libraryRatingValue(item.rating),
            last_played: localMinuteString(item.lastPlayedDate),
            apple_pid: item.persistentID == 0 ? nil : persistentHex(item.persistentID),
            catalog_id: cleanStoreID(item.playbackStoreID),
            metadata: metadata
        )
    }

    private static func fingerprint<T: Encodable>(_ value: T) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let data = try? encoder.encode(value) else { return UUID().uuidString }
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private func loadLibraryTrackFingerprints() -> [String: String]? {
        guard let data = UserDefaults.standard.data(forKey: libraryTrackFingerprintsKey) else { return nil }
        return try? JSONDecoder().decode([String: String].self, from: data)
    }

    private func saveLibraryTrackFingerprints(_ value: [String: String]) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        UserDefaults.standard.set(data, forKey: libraryTrackFingerprintsKey)
    }

    nonisolated private static func favoritePlaylistHint(_ playlist: MPMediaPlaylist) -> Bool {
        // onTheGo describes where a playlist was created, not Loved status.
        // Shared reviewed favourites and explicit app preferences own this flag.
        return false
    }

    private static func safeBackgroundTimeRemaining() -> Int {
        let remaining = UIApplication.shared.backgroundTimeRemaining
        guard remaining.isFinite else { return -1 }
        if remaining >= 86_400 {
            return -1
        }
        return max(0, Int(remaining))
    }

    private func startServer() {
        if server == nil {
            server = LocalMusicServer(model: self)
        }
        server?.start()
    }

    private func startServerWatchdog() {
        guard serverWatchdog == nil else { return }
        let timer = Timer(timeInterval: 45, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.server?.ensureRunning()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        serverWatchdog = timer
    }

    private func observeLibraryChanges() {
        guard MPMediaLibrary.authorizationStatus() == .authorized else { return }
        let library = MPMediaLibrary.default()
        if libraryObserver == nil {
            libraryObserver = NotificationCenter.default.addObserver(forName: .MPMediaLibraryDidChange, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.libraryDidChange() }
            }
            library.beginGeneratingLibraryChangeNotifications()
        }
    }

    // Native notifications are not delivered while Stats is suspended or
    // terminated. Reconcile once when the app starts or returns to foreground,
    // instead of rebuilding the full library signature on every bridge query.
    private func reconcileLibraryChangesAfterInterruption() {
        guard MPMediaLibrary.authorizationStatus() == .authorized else { return }
        let now = Date()
        guard now.timeIntervalSince(lastLibraryReconcileAt) >= 2 else { return }
        lastLibraryReconcileAt = now
        observeLibraryChanges()
        let library = MPMediaLibrary.default()
        let defaults = UserDefaults.standard
        let modifiedAt = library.lastModifiedDate.timeIntervalSince1970
        let ratingScaleChanged = defaults.integer(forKey: libraryRatingScaleKey) != 20
        if defaults.double(forKey: libraryModifiedKey) != modifiedAt
            || ratingScaleChanged {
            libraryDidChange()
            // Retain the old fingerprints so the correction uploads only the
            // rated tracks whose serialized values changed, using delta sync.
            if ratingScaleChanged { defaults.set(20, forKey: libraryRatingScaleKey) }
        }
    }

    private func libraryDidChange() {
        guard MPMediaLibrary.authorizationStatus() == .authorized else { return }
        indexedLibraryRevision = nil
        localLibrarySnapshotCache = nil
        UserDefaults.standard.set(MPMediaLibrary.default().lastModifiedDate.timeIntervalSince1970, forKey: libraryModifiedKey)
        UserDefaults.standard.set(UUID().uuidString, forKey: libraryRevisionKey)
        libraryChangeWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.libraryChangeWork = nil
            self.livePlaylistRevision += 1
            self.livePlaylistCacheAt = .distantPast
            self.livePlaylistReadDates.removeAll()
            self.cachedPlayerState = nil
            let defaults = UserDefaults.standard
            let revision = defaults.string(forKey: self.libraryRevisionKey) ?? ""
            self.refresh()
            self.refreshNowPlaying()
            NotificationCenter.default.post(
                name: .statsLibraryChangeReady,
                object: self,
                userInfo: ["revision": revision]
            )
        }
        libraryChangeWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 8, execute: work)
    }

    func libraryChangeState() -> [String: Any] {
        let defaults = UserDefaults.standard
        let revision = defaults.string(forKey: libraryRevisionKey) ?? ""
        return [
            "revision": revision,
            "needsSync": MPMediaLibrary.authorizationStatus() == .authorized && !revision.isEmpty && revision != defaults.string(forKey: librarySyncedRevisionKey),
            "settling": libraryChangeWork != nil,
            "syncing": librarySyncBusy
        ]
    }

    private func setupPlaybackObservers() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: .MPMusicPlayerControllerNowPlayingItemDidChange, object: player, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.refreshNowPlaying() }
        })
        observers.append(center.addObserver(forName: .MPMusicPlayerControllerPlaybackStateDidChange, object: player, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.refreshNowPlaying() }
        })
        player.beginGeneratingPlaybackNotifications()
        // Capture completion independently of WebContent polling or visible route.
        let sampler = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self, UIApplication.shared.applicationState == .active else { return }
                self.updatePlaybackCompletionTracking(
                    item: self.player.nowPlayingItem, queueIndex: self.player.indexOfNowPlayingItem,
                    elapsed: self.player.currentPlaybackTime, playing: self.player.playbackState == .playing
                )
            }
        }
        sampler.tolerance = 0.15
        RunLoop.main.add(sampler, forMode: .common)
        completionSampler = sampler

    }

    private func refreshNowPlaying(refreshQueue: Bool = true, refreshStats: Bool = true) {
        let item = player.nowPlayingItem
        updatePlaybackCompletionTracking(
            item: item,
            queueIndex: player.indexOfNowPlayingItem,
            elapsed: player.currentPlaybackTime,
            playing: player.playbackState == .playing
        )
        // Completion tracking runs first. Only after Music has stopped do we prepare
        // the next occurrence paused; the durable escrow survives any failed restore.
        if heldSongEnded,
           !stopAfterAdvancePending, Date().timeIntervalSince(stopAfterAdvanceAttempt) > 5 {
            stopAfterAdvancePending = true
            stopAfterAdvanceAttempt = Date()
            Task { @MainActor [weak self] in
                guard let self else { return }
                defer { self.stopAfterAdvancePending = false }
                guard self.heldSongEnded else { return }
                if (try? await self.restoreStopAfter(advance: true, play: false)) == true {
                    // One-shot mode: completion leaves playback paused and repeat disabled,
                    // including a one-song queue or the final occurrence in the queue.
                    UserDefaults.standard.set("all", forKey: "statsRepeatChoice")
                    self.cachedPlayerState = nil
                }
                self.refreshNowPlaying()
            }
        }
        let displayItem = item ?? stopAfterQueue.flatMap { held in heldItems(held)?[held.index] }
        nowTitle = displayItem?.title?.nonEmpty ?? "Nothing playing"
        nowSubtitle = displayItem?.artist?.nonEmpty ?? "Choose playlist"
        nowYear = Self.releaseYear(displayItem)
        if refreshStats { refreshNowPlayingStats(for: item) }
        let duration = displayItem?.playbackDuration ?? 0
        nowDuration = duration.isFinite ? Int(duration) : 0
        nowElapsed = player.currentPlaybackTime.isFinite ? Int(player.currentPlaybackTime) : 0
        isPlaying = player.playbackState == .playing
        recordRecentPlayStartIfNeeded(item)
        guard refreshQueue else { return }
        if let item,
           !managedQueue.contains(where: { Self.sameMediaItem($0, item) }) {
            refreshSystemQueueIfAvailable()
        }
        syncManagedQueueIndex()
        publishWidgetSnapshot(item: item)
    }

    private func publishWidgetSnapshot(item: MPMediaItem?) {
        let key = item.map {
            Self.trackKey(artist: $0.artist ?? "", album: $0.albumTitle, title: $0.title ?? "")
        } ?? ""
        let metrics = item.map { allTimeMetrics(for: $0, key: key) } ?? (plays: 0, minutes: 0)
        let queuePosition = managedQueueIndex >= 0 ? managedQueueIndex + 1 : 0
        let queueUpcomingDuration = managedQueue.enumerated().reduce(into: 0) { total, pair in
            guard pair.offset > managedQueueIndex else { return }
            let duration = pair.element.playbackDuration
            if duration.isFinite { total += max(0, Int(duration)) }
        }
        let starts = recentPlayStarts()
        let widgetQueue = managedQueue.enumerated().filter { index, _ in
            index > managedQueueIndex
        }.prefix(40).map { _, queueItem in
            let queueKey = Self.trackKey(artist: queueItem.artist ?? "", album: queueItem.albumTitle, title: queueItem.title ?? "")
            let queueMetrics = allTimeMetrics(for: queueItem, key: queueKey)
            let recordedStart = starts[Self.persistentHex(queueItem.persistentID)].flatMap(Self.sharedISO8601Parser.date)
            let libraryItem = libraryItemsByID[queueItem.persistentID]
            let lastPlayed = [queueItem.lastPlayedDate, libraryItem?.lastPlayedDate, recordedStart]
                .compactMap { $0 }
                .max()
            return StatsWidgetQueueItem(
                title: queueItem.title?.nonEmpty ?? "Untitled Song",
                artist: queueItem.artist?.nonEmpty ?? "",
                year: Self.releaseYear(queueItem),
                statsLine: allTimeRankLine(for: queueItem, key: queueKey) ?? "",
                plays: queueMetrics.plays,
                duration: queueItem.playbackDuration.isFinite ? Int(queueItem.playbackDuration) : 0,
                lastPlayed: lastPlayed.map(Self.isoString)
            )
        }
        let snapshot = StatsWidgetSnapshot(
            title: nowTitle,
            artist: nowSubtitle,
            album: item?.albumTitle?.nonEmpty ?? "",
            year: nowYear,
            statsLine: nowStatsLine,
            plays: metrics.plays,
            minutes: metrics.minutes,
            duration: nowDuration,
            elapsed: nowElapsed,
            playing: isPlaying,
            repeatMode: player.repeatMode == .one ? "one" : player.repeatMode == .all ? "all" : "none",
            queueTitle: managedQueueTitle,
            queuePosition: queuePosition,
            queueCount: managedQueue.count,
            queueUpcomingDuration: queueUpcomingDuration,
            queue: Array(widgetQueue)
        )
        let signature = [
            snapshot.title,
            snapshot.artist,
            snapshot.album,
            snapshot.year,
            snapshot.statsLine,
            String(snapshot.plays),
            String(snapshot.minutes),
            String(snapshot.duration ?? 0),
            snapshot.playing ? "1" : "0",
            snapshot.repeatMode,
            snapshot.queueTitle,
            String(snapshot.queuePosition),
            String(snapshot.queueCount),
            String(snapshot.queueUpcomingDuration),
            snapshot.queue.map { "\($0.title)|\($0.artist)|\($0.year)|\($0.statsLine)|\($0.plays)|\($0.duration)|\($0.lastPlayed ?? "")" }.joined(separator: "\u{1E}"),
        ].joined(separator: "\u{1F}")
        guard signature != lastWidgetSignature else { return }
        lastWidgetSignature = signature

        if queuePosition != lastWidgetQueuePosition {
            lastWidgetQueuePosition = queuePosition
            writeWidgetData(Data("0".utf8), account: widgetQueuePageKey)
        }

        if let data = try? JSONEncoder().encode(snapshot) {
            writeWidgetData(data, account: widgetSnapshotKey)
        }

        let artworkID = item.map { Self.persistentHex($0.persistentID) } ?? ""
        if artworkID != lastWidgetArtworkID {
            lastWidgetArtworkID = artworkID
            let mediaArtwork = item?.artwork
            let expectedID = artworkID
            let artworkAccount = widgetArtworkKey
            DispatchQueue.global(qos: .utility).async { [weak self] in
                let data = mediaArtwork?.image(at: CGSize(width: 240, height: 240))?.jpegData(compressionQuality: 0.78)
                Task { @MainActor [weak self] in
                    guard let self, self.lastWidgetArtworkID == expectedID else { return }
                    self.writeWidgetData(data, account: artworkAccount)
                    WidgetCenter.shared.reloadTimelines(ofKind: "StatsNowPlayingWidget")
                }
            }
        }

        WidgetCenter.shared.reloadTimelines(ofKind: "StatsNowPlayingWidget")
    }

    private func recentPlayStarts() -> [String: String] {
        guard let data = readWidgetData(account: widgetRecentPlayStartsKey) else { return [:] }
        return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
    }

    func recordedPlayStart(persistentID: UInt64) -> String? {
        recentPlayStarts()[Self.persistentHex(persistentID)]
    }

    private func playlistAuditions() -> [String: String] {
        guard let data = readWidgetData(account: "statsPlaylistAuditions") else { return [:] }
        return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
    }

    private func recordPlaylistAudition(_ item: MPMediaItem?, state: String) {
        guard let item, item.persistentID != 0 else { return }
        var states = playlistAuditions()
        let id = Self.persistentHex(item.persistentID)
        guard states[id] != state else { return }
        states[id] = state
        if let data = try? JSONEncoder().encode(states) {
            writeWidgetData(data, account: "statsPlaylistAuditions")
        }
    }

    private func recordRecentPlayStartIfNeeded(_ item: MPMediaItem?) {
        guard isPlaying else {
            lastRecordedPlayingPersistentID = nil
            return
        }
        recordRecentPlayStart(item, force: false)
    }

    private func recordRecentPlayStart(_ item: MPMediaItem?, force: Bool) {
        guard let item, item.persistentID != 0 else {
            if !force { lastRecordedPlayingPersistentID = nil }
            return
        }
        if !force, lastRecordedPlayingPersistentID == item.persistentID { return }
        lastRecordedPlayingPersistentID = item.persistentID
        recordPlaylistAudition(item, state: "played")
    }

    private func recordCompletedLastPlayed(_ item: MPMediaItem, at date: Date) {
        guard item.persistentID != 0 else { return }
        var starts = recentPlayStarts()
        starts[Self.persistentHex(item.persistentID)] = ISO8601DateFormatter().string(from: date)
        starts = starts.sorted { $0.value > $1.value }.prefix(200).reduce(into: [String: String]()) {
            $0[$1.key] = $1.value
        }
        if let data = try? JSONEncoder().encode(starts) {
            writeWidgetData(data, account: widgetRecentPlayStartsKey)
        }
    }

    private func updatePlaybackCompletionTracking(
        item: MPMediaItem?,
        queueIndex: Int,
        elapsed: TimeInterval,
        playing: Bool
    ) {
        guard !stopAfterChanging else { return }
        let queueIndex = stopAfterQueue?.index ?? queueIndex
        let now = Date()
        let itemChanged: Bool
        if let trackedPlaybackItem, let item {
            itemChanged = !Self.sameMediaItem(trackedPlaybackItem, item)
                || (trackedPlaybackQueueIndex >= 0 && queueIndex >= 0 && trackedPlaybackQueueIndex != queueIndex)
        } else {
            itemChanged = (trackedPlaybackItem != nil) != (item != nil)
        }

        let tolerance: TimeInterval = 1.25
        let observationGap = max(0, now.timeIntervalSince(trackedPlaybackObservedAt))
        // The process can be suspended for minutes while Music keeps changing
        // tracks. Never turn that unobserved wall-clock gap into playback
        // progress: after foregrounding it can make a partially played old
        // item look complete. A completion inferred from an item transition is
        // accepted only while snapshots have remained continuously observed.
        let continuouslyObserved = observationGap <= 5
        if !itemChanged {
            trackedPlaybackCompletionArm.observe(
                previousElapsed: trackedPlaybackElapsed,
                elapsed: elapsed.isFinite ? max(0, elapsed) : 0,
                duration: trackedPlaybackDuration,
                previouslyPlaying: trackedPlaybackWasPlaying,
                continuouslyObserved: continuouslyObserved
            )
        }
        let estimatedElapsed = trackedPlaybackElapsed + (trackedPlaybackWasPlaying && continuouslyObserved
            ? observationGap
            : 0)
        let previousReachedEnd = trackedPlaybackDuration > 0
            && continuouslyObserved
            && estimatedElapsed >= trackedPlaybackDuration - tolerance

        var repeatedFromEnd = false
        if itemChanged || (trackedPlaybackWasPlaying != playing) {
            StatsPlayerDiagnostics.shared.record("native-capture-transition", [
                "previousPID": trackedPlaybackItem.map { Self.persistentHex($0.persistentID) } ?? "",
                "nextPID": item.map { Self.persistentHex($0.persistentID) } ?? "",
                "gapSeconds": observationGap, "previousElapsed": trackedPlaybackElapsed,
                "duration": trackedPlaybackDuration, "elapsed": elapsed.isFinite ? elapsed : -1,
                "armed": trackedPlaybackCompletionArm.armed, "playing": playing,
                "foreground": UIApplication.shared.applicationState == .active
            ])
        }
        if itemChanged, let completedItem = trackedPlaybackItem {
            if !trackedPlaybackCompletionRecorded,
               trackedPlaybackCompletionArm.armed,
               previousReachedEnd {
                recordCompletedPlayback(
                    completedItem, queueIndex: trackedPlaybackQueueIndex,
                    startedAt: trackedPlaybackStartedAt, completedAt: now
                )
            }
        } else if let completedItem = trackedPlaybackItem, !trackedPlaybackCompletionRecorded {
            let stoppedAtEnd = trackedPlaybackWasPlaying && !playing
                && continuouslyObserved
                && trackedPlaybackCompletionArm.armed
                && ((trackedPlaybackDuration > 0 && elapsed >= trackedPlaybackDuration - tolerance)
                    || (previousReachedEnd && elapsed < tolerance))
            repeatedFromEnd = trackedPlaybackWasPlaying && playing
                && trackedPlaybackCompletionArm.armed
                && previousReachedEnd && elapsed < tolerance
            if stoppedAtEnd || repeatedFromEnd {
                recordCompletedPlayback(
                    completedItem, queueIndex: trackedPlaybackQueueIndex,
                    startedAt: trackedPlaybackStartedAt, completedAt: now
                )
                trackedPlaybackCompletionRecorded = !repeatedFromEnd
                trackedPlaybackCompletionArm.reset()
            }
        }

        if itemChanged {
            trackedPlaybackItem = item
            trackedPlaybackQueueIndex = queueIndex
            trackedPlaybackCompletionRecorded = false
            trackedPlaybackCompletionArm.reset()
        }
        if let item {
            if itemChanged || repeatedFromEnd {
                trackedPlaybackStartedAt = now.addingTimeInterval(-max(0, elapsed.isFinite ? elapsed : 0))
            }
            trackedPlaybackItem = item
            trackedPlaybackQueueIndex = queueIndex
            trackedPlaybackElapsed = elapsed.isFinite ? max(0, elapsed) : 0
            let duration = item.playbackDuration
            trackedPlaybackDuration = duration.isFinite ? max(0, duration) : 0
            trackedPlaybackObservedAt = now
            trackedPlaybackWasPlaying = playing
            if playing {
                persistPlaybackObservation(item: item, elapsed: trackedPlaybackElapsed, duration: trackedPlaybackDuration, now: now)
            }
        } else {
            trackedPlaybackElapsed = 0
            trackedPlaybackDuration = 0
            trackedPlaybackObservedAt = now
            trackedPlaybackWasPlaying = false
            trackedPlaybackCompletionArm.reset()
        }
    }

    private func recordCompletedPlayback(
        _ item: MPMediaItem,
        queueIndex: Int,
        startedAt: Date,
        completedAt date: Date
    ) {
        if managedQueue.indices.contains(queueIndex),
           Self.sameMediaItem(managedQueue[queueIndex], item) {
            alignManagedQueueCompletion()
            managedQueueCompleted[queueIndex] = true
            saveManagedQueue()
        }
        StatsPlayerDiagnostics.shared.record("native-completion", ["pid": Self.persistentHex(item.persistentID),
            "startedAt": startedAt.timeIntervalSince1970, "completedAt": date.timeIntervalSince1970])
        recordCompletedLastPlayed(item, at: date)
        recordPlaybackHistory(item, at: date)
        enqueueNativeCompletedPlay(
            item, startedAt: startedAt, completedAt: date,
            intent: intentForCompletion(item, queueIndex: queueIndex)
        )
        clearPlaybackObservation(ifPersistentID: item.persistentID)
        cachedPlayerState = nil
    }

    private func durablePlaybackObservation() -> DurablePlaybackObservation? {
        guard let data = UserDefaults.standard.data(forKey: suspendedPlaybackObservationKey) else { return nil }
        return try? JSONDecoder().decode(DurablePlaybackObservation.self, from: data)
    }

    private let pendingPlaybackEvidenceKey = "statsPendingPlaybackEvidenceV1"

    private func pendingPlaybackEvidence() -> [DurablePlaybackObservation] {
        guard let data = UserDefaults.standard.data(forKey: pendingPlaybackEvidenceKey),
              let rows = try? JSONDecoder().decode([DurablePlaybackObservation].self, from: data) else { return [] }
        return PendingPlaybackEvidence.retaining(rows, adding: nil, now: Date().timeIntervalSince1970)
    }

    private func savePendingPlaybackEvidence(_ rows: [DurablePlaybackObservation]) {
        guard let data = try? JSONEncoder().encode(rows) else { return }
        UserDefaults.standard.set(data, forKey: pendingPlaybackEvidenceKey)
    }

    private func retainPendingPlaybackEvidence(_ observation: DurablePlaybackObservation?) {
        savePendingPlaybackEvidence(PendingPlaybackEvidence.retaining(
            pendingPlaybackEvidence(), adding: observation, now: Date().timeIntervalSince1970
        ))
    }

    private static let sharedISO8601Parser = ISO8601DateFormatter()
    private var lastPersistedObservationID: String = ""
    private var lastPersistedObservationAt: TimeInterval = 0
    private var lastPersistedObservationElapsed: TimeInterval = 0

    private func persistPlaybackObservation(item: MPMediaItem, elapsed: TimeInterval, duration: TimeInterval, now: Date, force: Bool = false) {
        guard item.persistentID != 0, duration > 1.25 else { return }
        let persistentId = Self.persistentHex(item.persistentID)
        let nowTimestamp = now.timeIntervalSince1970
        let safeElapsed = max(0, elapsed)
        let nearEndThreshold = max(0, duration - 15.0)
        let enteredNearEndWindow = safeElapsed >= nearEndThreshold && lastPersistedObservationElapsed < nearEndThreshold
        // Avoid flushing UserDefaults every 1 second while the same track plays;
        // persist immediately on track change, when entering the final 15s evidence window,
        // on background suspend (force: true), or at most every 15 seconds.
        if !force,
           !enteredNearEndWindow,
           persistentId.caseInsensitiveCompare(lastPersistedObservationID) == .orderedSame,
           nowTimestamp - lastPersistedObservationAt < 15.0 {
            return
        }
        let existing = durablePlaybackObservation()
        let same = existing?.persistentId.caseInsensitiveCompare(persistentId) == .orderedSame
        if !same {
            retainPendingPlaybackEvidence(existing)
            SleepListeningMode.noteTrackStarted(persistentID: persistentId)
        }
        let key = Self.trackKey(artist: item.artist ?? "", album: item.albumTitle, title: item.title ?? "")
        let resolvedTrackID = trackID(for: item, key: key)
        let matchingIntent = activeBonusPlayIntent().flatMap { active in
            active.intent.matches(persistentId: persistentId, trackId: resolvedTrackID) ? active.intent : nil
        }
        let observation = DurablePlaybackObservation(
            persistentId: persistentId,
            trackId: same ? existing?.trackId : resolvedTrackID,
            title: item.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "",
            artist: item.artist?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "",
            album: item.albumTitle?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty,
            startedAt: same ? existing!.startedAt : nowTimestamp - safeElapsed,
            observedAt: nowTimestamp,
            elapsed: safeElapsed,
            duration: duration,
            baselineLastPlayedAt: same ? existing?.baselineLastPlayedAt : item.lastPlayedDate?.timeIntervalSince1970,
            baselinePlayCount: same ? existing!.baselinePlayCount : item.playCount,
            intentId: same ? existing?.intentId : matchingIntent?.intentId,
            intentOrdinal: same ? existing?.intentOrdinal : matchingIntent.map { _ in 0 }
        )
        guard !observation.title.isEmpty, !observation.artist.isEmpty,
              let data = try? JSONEncoder().encode(observation) else { return }
        UserDefaults.standard.set(data, forKey: suspendedPlaybackObservationKey)
        lastPersistedObservationID = persistentId
        lastPersistedObservationAt = nowTimestamp
        lastPersistedObservationElapsed = safeElapsed
    }

    private func clearPlaybackObservation(ifPersistentID persistentID: UInt64? = nil) {
        if let persistentID,
           let observation = durablePlaybackObservation(),
           observation.persistentId.caseInsensitiveCompare(Self.persistentHex(persistentID)) != .orderedSame {
            return
        }
        lastPersistedObservationID = ""
        lastPersistedObservationAt = 0
        lastPersistedObservationElapsed = 0
        UserDefaults.standard.removeObject(forKey: suspendedPlaybackObservationKey)
    }

    private func consumeDurablePlaybackObservation(matching inference: NativeLibraryPlayInference) {
        savePendingPlaybackEvidence(pendingPlaybackEvidence().filter {
            !$0.matchesNativePlay(persistentId: inference.sample.persistentId,
                                  startedAt: inference.startedAt, completedAt: inference.completedAt)
        })
        guard let observation = durablePlaybackObservation(),
              observation.matchesNativePlay(
                persistentId: inference.sample.persistentId,
                startedAt: inference.startedAt,
                completedAt: inference.completedAt
              ) else { return }
        clearPlaybackObservation(ifPersistentID: Self.parsePersistentID(observation.persistentId))
    }

    private func bonusIntent(matching inference: NativeLibraryPlayInference) -> NativeBonusPlayIntent? {
        guard let active = activeBonusPlayIntent(),
              active.intent.matches(
                persistentId: inference.sample.persistentId,
                trackId: inference.sample.trackId
              ) else { return nil }
        if active.intent.isQueueWide {
            guard inference.startedAt >= active.intent.createdAt - 15,
                  inference.startedAt - active.intent.createdAt <= 24 * 3600 else { return nil }
            return active.intent
        }
        guard abs(inference.startedAt - active.intent.createdAt) <= 180 else { return nil }
        return active.intent
    }

    private func recoveredPlaybackEventIDs() -> Set<String> {
        Set(UserDefaults.standard.stringArray(forKey: suspendedPlaybackRecoveredKey) ?? [])
    }

    private func markRecoveredPlaybackEvent(_ eventID: String) {
        var ids = Array(recoveredPlaybackEventIDs())
        guard !ids.contains(eventID) else { return }
        ids.append(eventID)
        if ids.count > 500 { ids.removeFirst(ids.count - 500) }
        UserDefaults.standard.set(ids, forKey: suspendedPlaybackRecoveredKey)
    }

    private func reconcileSuspendedPlaybackIfNeeded() {
        // A checkpoint is not a completed-play observation. The independent
        // full-library baseline scan owns AP evidence after resume, including
        // songs played wholly while Stats was suspended. Do not enqueue a
        // second native event from this checkpoint or mutate last-played UI.
        guard let observation = durablePlaybackObservation() else { return }
        retainPendingPlaybackEvidence(observation)
        StatsPlayerDiagnostics.shared.record("native-recovery-deferred-to-ap", [
            "pid": observation.persistentId,
            "checkpointStartedAt": observation.startedAt,
            "checkpointObservedAt": observation.observedAt
        ])
    }

    private func repairKnownInvalidCompletedPlaysIfNeeded() {
        let repairKey = "statsCompletedPlayRepair20261125V1"
        guard !UserDefaults.standard.bool(forKey: repairKey) else { return }
        let invalidEventID = "9e6dd2c2-cb5a-4f2d-9427-f071ae8c4221"
        let invalidPersistentID = "03C96780C468CF26"
        let invalidCompletedAt = Date(timeIntervalSince1970: 1_795_622_153)

        let repairedOutbox = nativeCompletedPlayEvents().filter { $0.eventId != invalidEventID }
        saveNativeCompletedPlayEvents(repairedOutbox)

        let repairedHistory = playbackHistoryRecords().filter { record in
            guard record.id.caseInsensitiveCompare(invalidPersistentID) == .orderedSame,
                  let value = record.playedAt,
                  let date = ISO8601DateFormatter().date(from: value) else { return true }
            return abs(date.timeIntervalSince(invalidCompletedAt)) > 2
        }
        if let data = try? JSONEncoder().encode(repairedHistory) {
            UserDefaults.standard.set(data, forKey: playbackHistoryKey)
        }

        var starts = recentPlayStarts()
        if let value = starts[invalidPersistentID],
           let date = ISO8601DateFormatter().date(from: value),
           abs(date.timeIntervalSince(invalidCompletedAt)) <= 2 {
            starts.removeValue(forKey: invalidPersistentID)
            if let data = try? JSONEncoder().encode(starts) {
                writeWidgetData(data, account: widgetRecentPlayStartsKey)
            }
        }
        UserDefaults.standard.set(true, forKey: repairKey)
    }

    private func nativeCompletedPlayEvents() -> [NativeCompletedPlayEvent] {
        guard let data = UserDefaults.standard.data(forKey: nativePlayOutboxKey) else { return [] }
        return (try? JSONDecoder().decode([NativeCompletedPlayEvent].self, from: data)) ?? []
    }

    @discardableResult
    private func saveNativeCompletedPlayEvents(_ events: [NativeCompletedPlayEvent]) -> Bool {
        guard let data = try? JSONEncoder().encode(events) else { return false }
        UserDefaults.standard.set(data, forKey: nativePlayOutboxKey)
        return true
    }

    private func enqueueNativeCompletedPlay(
        _ item: MPMediaItem,
        startedAt: Date,
        completedAt: Date,
        eventID: String? = nil,
        intent: NativeBonusPlayIntent? = nil,
        recoveredSleepContext: SleepListeningContext? = nil
    ) {
        let title = item.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let artist = item.artist?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !title.isEmpty, !artist.isEmpty else { return }
        let key = Self.trackKey(artist: artist, album: item.albumTitle, title: title)
        let libraryReady = !libraryItemsByID.isEmpty || !libraryTrackKeys.isEmpty
        let itemInLibrary = isInLibrary(item, key: key)
        if libraryReady && !itemInLibrary { return }
        let duration = item.playbackDuration.isFinite ? max(0, Int(item.playbackDuration.rounded())) : 0
        let event = NativeCompletedPlayEvent(
            eventId: eventID ?? UUID().uuidString.lowercased(),
            persistentId: item.persistentID == 0 ? nil : Self.persistentHex(item.persistentID),
            trackId: trackID(for: item, key: key),
            title: title,
            artist: artist,
            album: item.albumTitle?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty,
            startedAt: max(0, Int(startedAt.timeIntervalSince1970)),
            completedAt: max(0, Int(completedAt.timeIntervalSince1970)),
            duration: duration,
            device: "ios",
            sleepContext: eventID == nil ? SleepListeningMode.capture(completedAt: Int(completedAt.timeIntervalSince1970), persistentID: item.persistentID == 0 ? nil : Self.persistentHex(item.persistentID)) : recoveredSleepContext,
            timestampProvenance: (eventID?.hasPrefix("native-library:") == true || eventID?.hasPrefix("apple-music:") == true)
                ? "mpmedia-lastPlayedDate-completion" : nil,
            startReason: intent?.startReason,
            startIntentId: intent?.intentId,
            sourcePosition: intent?.source.sourceIndex,
            inLibrary: itemInLibrary ? true : nil
        )
        var events = nativeCompletedPlayEvents()
        if !events.contains(where: { $0.eventId == event.eventId }) { events.append(event) }
        let maximum = 2_000
        if events.count > maximum {
            let dropped = events.count - maximum
            events.removeFirst(dropped)
            UserDefaults.standard.set(
                UserDefaults.standard.integer(forKey: nativePlayOutboxDroppedKey) + dropped,
                forKey: nativePlayOutboxDroppedKey
            )
            NSLog("Stats native play outbox dropped %d oldest events", dropped)
        }
        if saveNativeCompletedPlayEvents(events) {
            SleepListeningMode.completed(eventID: event.eventId, context: event.sleepContext, completedAt: event.completedAt)
        }
        _ = CloudPlayStore.shared.save(CloudPlayEvent(
            eventId: event.eventId,
            persistentId: event.persistentId,
            trackId: event.trackId,
            title: event.title,
            artist: event.artist,
            album: event.album,
            startedAt: event.startedAt,
            completedAt: event.completedAt,
            duration: event.duration,
            device: event.device,
            intentId: event.startIntentId,
            intentOrdinal: event.startIntentId == nil ? nil : 0,
            startReason: event.startReason,
            sourcePosition: event.sourcePosition,
            sleepContext: event.sleepContext
        ))
        _ = CloudPlayStore.shared.recordPlaylistUsageCompletion(
            device: "ios", eventID: event.eventId,
            persistentID: event.persistentId, completedAt: event.completedAt
        )
        if let intentID = event.startIntentId,
           CloudPlayStore.shared.attachBonusIntent(intentID: intentID, eventID: event.eventId, playID: event.eventId),
           intent?.isQueueWide != true {
            UserDefaults.standard.removeObject(forKey: activeBonusPlayIntentKey)
        }
    }

    func nativeCompletedPlayOutbox() -> [String: Any] {
        var events = nativeCompletedPlayEvents()
        let durable = CloudPlayStore.shared.pendingInferredNativeEvents()
            + CloudPlayStore.shared.pendingBonusIntentEvents()
        for inferred in durable
            where !events.contains(where: { $0.eventId == inferred.eventId }) {
            events.append(NativeCompletedPlayEvent(
                eventId: inferred.eventId, persistentId: inferred.persistentId,
                trackId: inferred.trackId, title: inferred.title, artist: inferred.artist,
                album: inferred.album, startedAt: inferred.startedAt,
                completedAt: inferred.completedAt, duration: inferred.duration,
                device: inferred.device,
                sleepContext: inferred.sleepContext,
                timestampProvenance: "mpmedia-lastPlayedDate-completion",
                startReason: inferred.startReason,
                startIntentId: inferred.intentId,
                sourcePosition: inferred.sourcePosition
            ))
        }
        let encoded = (try? JSONEncoder().encode(events))
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [[String: Any]] } ?? []
        return [
            "events": encoded,
            "pending": events.count,
            "dropped": UserDefaults.standard.integer(forKey: nativePlayOutboxDroppedKey)
        ]
    }

    func acknowledgeNativeCompletedPlays(eventIDs: Set<String>, intentIDs: Set<String> = []) -> Int {
        guard !eventIDs.isEmpty else { return 0 }
        let current = nativeCompletedPlayEvents()
        let remaining = current.filter { !eventIDs.contains($0.eventId) }
        let removed = current.count - remaining.count
        if removed > 0 { saveNativeCompletedPlayEvents(remaining) }
        let durableRemoved = CloudPlayStore.shared.acknowledgeInferredNativeEvents(eventIDs)
        let intentRemoved = CloudPlayStore.shared.acknowledgePlayIntents(intentIDs)
        return max(removed, durableRemoved, intentRemoved)
    }

    private func playbackHistoryRecords() -> [RecordedPlaybackHistoryItem] {
        guard let data = UserDefaults.standard.data(forKey: playbackHistoryKey) else { return [] }
        return (try? JSONDecoder().decode([RecordedPlaybackHistoryItem].self, from: data)) ?? []
    }

    private func cachedAppleRecentlyPlayedRecords() -> [RecordedPlaybackHistoryItem] {
        guard let data = UserDefaults.standard.data(forKey: appleRecentlyPlayedKey) else { return [] }
        return (try? JSONDecoder().decode([RecordedPlaybackHistoryItem].self, from: data)) ?? []
    }

    private func libraryPlaybackHistoryRecords() -> [RecordedPlaybackHistoryItem] {
        let formatter = ISO8601DateFormatter()
        let recent = libraryItemsByID.values.compactMap { item in item.lastPlayedDate.map { (item, $0) } }
            .sorted { $0.1 < $1.1 }.suffix(100)
        return recent.map { item, playedAt in
            return RecordedPlaybackHistoryItem(
                id: Self.persistentHex(item.persistentID),
                title: item.title?.nonEmpty ?? "Untitled Song",
                artist: item.artist?.nonEmpty ?? "",
                album: item.albumTitle?.nonEmpty ?? "",
                year: Self.releaseYear(item),
                duration: item.playbackDuration.isFinite ? Int(item.playbackDuration) : 0,
                playedAt: formatter.string(from: playedAt)
            )
        }
    }

    private func refreshAppleRecentlyPlayedIfNeeded() {
        guard Date().timeIntervalSince(appleRecentlyPlayedLoadedAt) >= 300 else { return }
        guard #available(iOS 16.0, *) else { return }
        Task { await loadAppleRecentlyPlayed() }
    }

    @available(iOS 16.0, *)
    private func loadAppleRecentlyPlayed() async {
        guard !appleRecentlyPlayedLoading else { return }
        appleRecentlyPlayedLoading = true
        defer { appleRecentlyPlayedLoading = false }

        var status = MusicAuthorization.currentStatus
        if status == .notDetermined {
            status = await MusicAuthorization.request()
        }
        guard status == .authorized else { return }

        do {
            var request = MusicRecentlyPlayedRequest<Song>()
            request.limit = 100
            let response = try await request.response()
            let records = Array(response.items).reversed().map { song in
                RecordedPlaybackHistoryItem(
                    id: "catalog:\(song.id.rawValue)",
                    title: song.title,
                    artist: song.artistName,
                    album: song.albumTitle ?? "",
                    year: song.releaseDate.map { String(Calendar.current.component(.year, from: $0)) } ?? "",
                    duration: song.duration.map { Int($0) } ?? 0,
                    playedAt: nil
                )
            }
            appleRecentlyPlayedRecords = records
            appleRecentlyPlayedLoadedAt = Date()
            if let data = try? JSONEncoder().encode(records) {
                UserDefaults.standard.set(data, forKey: appleRecentlyPlayedKey)
            }
            cachedPlayerState = nil
        } catch {
            NSLog("Stats recently played: %@", String(describing: error))
        }
    }

    private func recordPlaybackHistory(_ item: MPMediaItem, at date: Date) {
        let title = item.title?.nonEmpty ?? "Untitled Song"
        let artist = item.artist?.nonEmpty ?? ""
        var records = playbackHistoryRecords()
        records.append(RecordedPlaybackHistoryItem(
            id: Self.persistentHex(item.persistentID),
            title: title,
            artist: artist,
            album: item.albumTitle?.nonEmpty ?? "",
            year: Self.releaseYear(item),
            duration: item.playbackDuration.isFinite ? Int(item.playbackDuration) : 0,
            playedAt: ISO8601DateFormatter().string(from: date)
        ))
        records = Array(records.suffix(200))
        if let data = try? JSONEncoder().encode(records) {
            UserDefaults.standard.set(data, forKey: playbackHistoryKey)
        }
    }

    private func playbackHistoryItems(excluding current: MPMediaItem?) -> [BridgeQueueItem] {
        let localRecords = playbackHistoryRecords()
        let localKeys = Set(localRecords.map {
            Self.trackKey(artist: $0.artist, album: $0.album, title: $0.title)
        })
        let systemRecords = appleRecentlyPlayedRecords.isEmpty
            ? libraryPlaybackHistoryRecords().filter {
                !localKeys.contains(Self.trackKey(artist: $0.artist, album: $0.album, title: $0.title))
            }
            : appleRecentlyPlayedRecords
        var overlap = Swift.min(systemRecords.count, localRecords.count)
        while overlap > 0 {
            let systemSuffix = systemRecords.suffix(overlap).map {
                Self.trackKey(artist: $0.artist, album: $0.album, title: $0.title)
            }
            let localPrefix = localRecords.prefix(overlap).map {
                Self.trackKey(artist: $0.artist, album: $0.album, title: $0.title)
            }
            if systemSuffix.elementsEqual(localPrefix) { break }
            overlap -= 1
        }
        var records = systemRecords + localRecords.dropFirst(overlap)
        if let current, let latest = records.last {
            let currentID = current.persistentID == 0 ? "" : Self.persistentHex(current.persistentID)
            let currentKey = Self.trackKey(artist: current.artist ?? "", album: current.albumTitle, title: current.title ?? "")
            let latestKey = Self.trackKey(artist: latest.artist, album: latest.album, title: latest.title)
            if (!currentID.isEmpty && latest.id == currentID) || currentKey == latestKey {
                records.removeLast()
            }
        }
        return records.suffix(200).map { record in
            let persistentID = Self.parsePersistentID(record.id) ?? 0
            let key = Self.trackKey(artist: record.artist, album: record.album, title: record.title)
            let item = persistentID == 0 ? libraryItemsByKey[key] : libraryItem(persistentID: persistentID)
            let inLibrary = item.map { isInLibrary($0, key: key) } ?? libraryTrackKeys.contains(key)
            let metrics = item.map { allTimeMetrics(for: $0, key: key) } ?? (plays: 0, minutes: 0)
            return BridgeQueueItem(
                id: record.id,
                trackID: item.flatMap { trackID(for: $0, key: key) },
                title: record.title,
                artist: record.artist,
                album: record.album,
                year: record.year,
                statsLine: item.flatMap { allTimeRankLine(for: $0, key: key) } ?? "",
                rankComparison: item.flatMap { allTimeStats(for: $0, key: key)?.comparison },
                lastPlayed: record.playedAt,
                dateAdded: inLibrary ? item.flatMap(Self.safeDateAdded).map(Self.isoString) : nil,
                inLibrary: inLibrary,
                scrobbles: nil,
                listeners: nil,
                plays: metrics.plays,
                minutes: metrics.minutes,
                duration: record.duration,
                current: false,
                preservedOnClear: false
            )
        }
    }

    private func systemPlaybackHistoryItems(
        excluding current: MPMediaItem?,
        queueHistory: [BridgeQueueItem],
        playbackHistory: [BridgeQueueItem]? = nil
    ) -> [BridgeQueueItem] {
        let queueKeys = Set(queueHistory.map {
            Self.trackKey(artist: $0.artist, album: $0.album, title: $0.title)
        })
        let items = (playbackHistory ?? playbackHistoryItems(excluding: current)).filter {
            !queueKeys.contains(Self.trackKey(artist: $0.artist, album: $0.album, title: $0.title))
        }
        return Array(items.suffix(50))
    }

    private func readWidgetData(account: String) -> Data? {
        let query: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: widgetKeychainService,
            kSecAttrAccount: account,
            kSecAttrAccessGroup: widgetKeychainAccessGroup,
            kSecReturnData: true,
            kSecMatchLimit: kSecMatchLimitOne,
        ]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    private func writeWidgetData(_ data: Data?, account: String) {
        let query: [CFString: Any] = [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: widgetKeychainService,
            kSecAttrAccount: account,
            kSecAttrAccessGroup: widgetKeychainAccessGroup,
        ]
        guard let data else {
            SecItemDelete(query as CFDictionary)
            return
        }

        let attributes: [CFString: Any] = [
            kSecValueData: data,
            kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            var addQuery = query
            attributes.forEach { addQuery[$0.key] = $0.value }
            SecItemAdd(addQuery as CFDictionary, nil)
        }
    }

    private func setManagedQueue(
        _ items: [MPMediaItem],
        startIndex: Int,
        shouldPlay: Bool = true,
        resumeAt: Double? = nil,
        title: String? = nil,
        preservedOnClear: [Bool]? = nil,
        completed: [Bool]? = nil
    ) {
        guard !items.isEmpty else { return }
        let safeIndex = min(max(startIndex, 0), items.count - 1)
        managedQueue = items
        managedQueueContentItemIDs = []
        if let preservedOnClear, preservedOnClear.count == items.count {
            managedQueuePreservedOnClear = preservedOnClear
        } else {
            managedQueuePreservedOnClear = Array(repeating: false, count: items.count)
        }
        if let completed, completed.count == items.count {
            managedQueueCompleted = completed
        } else {
            managedQueueCompleted = Array(repeating: false, count: items.count)
        }
        managedQueueIndex = safeIndex
        managedQueueEditable = true
        managedQueueAppOwned = true
        if let title, !title.isEmpty { managedQueueTitle = title }
        lastManagedQueueSetAt = Date()
        saveManagedQueue()
        let descriptor = MPMusicPlayerMediaItemQueueDescriptor(itemCollection: MPMediaItemCollection(items: items))
        descriptor.startItem = items[safeIndex]
        let requestedShuffleMode = player.shuffleMode
        player.setQueue(with: descriptor)
        // MediaPlayer can accept the queue before it is ready. Starting immediately
        // here is flaky for library tracks and leaves Now Playing empty on iOS.
        player.prepareToPlay { [weak self] error in
            Task { @MainActor in
                guard let self else { return }
                guard error == nil else {
                    self.refreshNowPlaying()
                    return
                }
                if let resumeAt, resumeAt.isFinite, resumeAt > 0 {
                    self.player.currentPlaybackTime = resumeAt
                }
                self.player.shuffleMode = requestedShuffleMode
                shouldPlay ? self.player.play() : self.player.pause()
                self.refreshNowPlaying()
            }
        }
        refreshNowPlaying()
    }

    private func rebuildManagedQueue(startIndex: Int, shouldPlay: Bool, resumeAt: Double?) async -> Bool {
        guard !managedQueue.isEmpty else { return false }
        alignManagedQueuePreservation()
        alignManagedQueueCompletion()
        let items = managedQueue
        let safeIndex = min(max(startIndex, 0), items.count - 1)
        managedQueueIndex = safeIndex
        managedQueueEditable = true
        managedQueueAppOwned = true
        managedQueueContentItemIDs = []
        lastManagedQueueSetAt = Date()
        saveManagedQueue()

        let descriptor = MPMusicPlayerMediaItemQueueDescriptor(itemCollection: MPMediaItemCollection(items: items))
        descriptor.startItem = items[safeIndex]
        player.pause()
        player.setQueue(with: descriptor)
        let prepared = await withCheckedContinuation { continuation in
            player.prepareToPlay { error in continuation.resume(returning: error == nil) }
        }
        guard prepared else { return false }
        if let resumeAt, resumeAt.isFinite, resumeAt > 0 {
            player.currentPlaybackTime = resumeAt
        }
        shouldPlay ? player.play() : player.pause()
        refreshNowPlaying()
        return true
    }

    private struct PlaybackCheckpoint {
        let item: MPMediaItem
        let elapsed: TimeInterval
        let wasPlaying: Bool
        let capturedAt: Date
    }

    private func restorePlaybackCheckpoint(_ checkpoint: PlaybackCheckpoint) {
        guard let current = player.nowPlayingItem,
              Self.sameMediaItem(current, checkpoint.item) else { return }
        let expectedElapsed = checkpoint.elapsed + (checkpoint.wasPlaying ? Date().timeIntervalSince(checkpoint.capturedAt) : 0)
        if expectedElapsed > 0.5,
           player.currentPlaybackTime + 0.75 < expectedElapsed {
            player.currentPlaybackTime = expectedElapsed
        }
        // prepend/append keep playback running themselves. Calling play() while
        // their queue update is settling can restart the current item at zero.
        if !checkpoint.wasPlaying, player.playbackState == .playing {
            player.pause()
        }
    }

    private func mutateSystemQueuePreservingPlayback(_ mutation: () -> Void) {
        guard let item = player.nowPlayingItem else {
            mutation()
            return
        }
        let checkpoint = PlaybackCheckpoint(
            item: item,
            elapsed: player.currentPlaybackTime,
            wasPlaying: player.playbackState == .playing,
            capturedAt: Date()
        )
        mutation()
        // Music can publish the replacement queue well after prepend/append
        // returns on a real device. Keep correcting only the same current item
        // through that settling window, without issuing another play command.
        for delay in [80_000_000, 320_000_000, 900_000_000, 1_800_000_000, 3_200_000_000] as [UInt64] {
            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: delay)
                self?.restorePlaybackCheckpoint(checkpoint)
            }
        }
    }

    private func insertManagedQueue(_ items: [MPMediaItem], afterCurrent: Bool) {
        guard !items.isEmpty else { return }
        syncManagedQueueIndex()
        alignManagedQueuePreservation()
        alignManagedQueueCompletion()
        if managedQueue.isEmpty {
            managedQueue = items
            managedQueuePreservedOnClear = Array(repeating: afterCurrent, count: items.count)
            managedQueueCompleted = Array(repeating: false, count: items.count)
            managedQueueIndex = 0
        } else if afterCurrent {
            let insertion = min(max(managedQueueIndex + 1, 0), managedQueue.count)
            managedQueue.insert(contentsOf: items, at: insertion)
            managedQueuePreservedOnClear.insert(contentsOf: Array(repeating: true, count: items.count), at: insertion)
            managedQueueCompleted.insert(contentsOf: Array(repeating: false, count: items.count), at: insertion)
        } else {
            managedQueue.append(contentsOf: items)
            managedQueuePreservedOnClear.append(contentsOf: Array(repeating: false, count: items.count))
            managedQueueCompleted.append(contentsOf: Array(repeating: false, count: items.count))
        }
        managedQueueContentItemIDs = []
        managedQueueAppOwned = true
        lastManagedQueueSetAt = Date()
        saveManagedQueue()
    }

    private func insertManagedQueueAfterPlayNext(_ items: [MPMediaItem]) async -> Bool {
        guard !items.isEmpty else { return false }
        refreshNowPlaying()
        syncManagedQueueIndex()
        alignManagedQueuePreservation()
        alignManagedQueueCompletion()
        guard let current = player.nowPlayingItem,
              let currentIndex = managedQueue.firstIndex(where: { Self.sameMediaItem($0, current) }) else { return false }

        var insertion = currentIndex + 1
        while insertion < managedQueue.count,
              managedQueuePreservedOnClear.indices.contains(insertion),
              managedQueuePreservedOnClear[insertion] {
            insertion += 1
        }
        var insertedQueue = managedQueue
        var insertedPreservation = managedQueuePreservedOnClear
        var insertedCompletion = managedQueueCompleted
        insertedQueue.insert(contentsOf: items, at: insertion)
        insertedPreservation.insert(
            contentsOf: Array(repeating: true, count: items.count),
            at: insertion
        )
        insertedCompletion.insert(
            contentsOf: Array(repeating: false, count: items.count),
            at: insertion
        )
        let descriptor = MPMusicPlayerMediaItemQueueDescriptor(
            itemCollection: MPMediaItemCollection(items: items)
        )

        if insertion == currentIndex + 1 {
            mutateSystemQueuePreservingPlayback { player.prepend(descriptor) }
            managedQueue = insertedQueue
            managedQueuePreservedOnClear = insertedPreservation
            managedQueueCompleted = insertedCompletion
            managedQueueContentItemIDs = []
            managedQueueAppOwned = true
            lastManagedQueueSetAt = Date()
            saveManagedQueue()
            refreshNowPlaying()
            return true
        }

        if insertion == managedQueue.count {
            mutateSystemQueuePreservingPlayback { player.append(descriptor) }
            managedQueue = insertedQueue
            managedQueuePreservedOnClear = insertedPreservation
            managedQueueCompleted = insertedCompletion
            managedQueueContentItemIDs = []
            managedQueueAppOwned = true
            lastManagedQueueSetAt = Date()
            saveManagedQueue()
            refreshNowPlaying()
            return true
        }

        var appendedToSystemQueue = false
        if let beforeAppend = rawSystemQueueSnapshot(),
           systemQueue(beforeAppend.items, matches: managedQueue) {
            mutateSystemQueuePreservingPlayback { player.append(descriptor) }
            appendedToSystemQueue = true
            if let afterAppend = await waitForRawSystemQueue(itemCount: managedQueue.count + items.count),
               Array(afterAppend.contentItemIDs.prefix(managedQueue.count)) == beforeAppend.contentItemIDs,
               systemQueue(Array(afterAppend.items.prefix(managedQueue.count)), matches: managedQueue),
               systemQueue(Array(afterAppend.items.suffix(items.count)), matches: items) {
                var expectedContentItemIDs = afterAppend.contentItemIDs
                let appendedContentItemIDs = Array(afterAppend.contentItemIDs.suffix(items.count))
                var predecessorID = beforeAppend.contentItemIDs[insertion - 1]
                var reorderedInPlace = true

                for contentItemID in appendedContentItemIDs {
                    guard let from = expectedContentItemIDs.firstIndex(of: contentItemID),
                          let predecessorIndex = expectedContentItemIDs.firstIndex(of: predecessorID) else {
                        reorderedInPlace = false
                        break
                    }
                    expectedContentItemIDs.remove(at: from)
                    expectedContentItemIDs.insert(contentItemID, at: predecessorIndex + 1)
                    guard sendMediaRemoteQueueCommand(
                        commandSelector: "reorderQueueCommand",
                        eventSelector: "newCommandEventWithInsertingContentItemID:afterContentItemID:",
                        commandType: 0x82,
                        contentItemID: contentItemID,
                        referenceContentItemID: predecessorID
                    ), await waitForRawSystemQueue(expectedContentItemIDs: expectedContentItemIDs) else {
                        reorderedInPlace = false
                        break
                    }
                    predecessorID = contentItemID
                }

                if reorderedInPlace {
                    managedQueue = insertedQueue
                    managedQueuePreservedOnClear = insertedPreservation
                    managedQueueCompleted = insertedCompletion
                    managedQueueContentItemIDs = expectedContentItemIDs
                    managedQueueAppOwned = true
                    managedQueueIndex = currentIndex
                    lastManagedQueueSetAt = Date()
                    saveManagedQueue()
                    refreshNowPlaying()
                    NSLog("Stats queue after: inserted %ld items in place at %ld", items.count, insertion)
                    return true
                }
            }
        }

        // Never rebuild a playing queue merely to preserve the exact "after"
        // position. Replacing the queue restarts the current track on real
        // devices. The descriptor was already appended, so retain that actual
        // system order when private in-place reordering is unavailable.
        if !appendedToSystemQueue {
            mutateSystemQueuePreservingPlayback { player.append(descriptor) }
        }
        managedQueue.append(contentsOf: items)
        managedQueuePreservedOnClear.append(contentsOf: Array(repeating: true, count: items.count))
        managedQueueCompleted.append(contentsOf: Array(repeating: false, count: items.count))
        managedQueueContentItemIDs = []
        managedQueueAppOwned = true
        managedQueueIndex = currentIndex
        lastManagedQueueSetAt = Date()
        saveManagedQueue()
        refreshNowPlaying()
        return true
    }

    private func alignManagedQueuePreservation() {
        guard managedQueuePreservedOnClear.count != managedQueue.count else { return }
        if managedQueuePreservedOnClear.count > managedQueue.count {
            managedQueuePreservedOnClear = Array(managedQueuePreservedOnClear.prefix(managedQueue.count))
        } else {
            managedQueuePreservedOnClear.append(contentsOf: Array(
                repeating: false,
                count: managedQueue.count - managedQueuePreservedOnClear.count
            ))
        }
    }

    private func alignManagedQueueCompletion() {
        guard managedQueueCompleted.count != managedQueue.count else { return }
        if managedQueueCompleted.count > managedQueue.count {
            managedQueueCompleted = Array(managedQueueCompleted.prefix(managedQueue.count))
        } else {
            managedQueueCompleted.append(contentsOf: Array(
                repeating: false,
                count: managedQueue.count - managedQueueCompleted.count
            ))
        }
    }

    private func syncManagedQueueIndex() {
        if stopAfterQueue != nil { showHeldQueue(); return }
        guard let current = player.nowPlayingItem else {
            return
        }
        if Date().timeIntervalSince(lastManagedQueueSetAt) <= 2,
           managedQueue.indices.contains(managedQueueIndex),
           !Self.sameMediaItem(managedQueue[managedQueueIndex], current) {
            return
        }
        if let index = managedQueue.firstIndex(where: { Self.sameMediaItem($0, current) }) {
            if managedQueueIndex != index {
                managedQueueIndex = index
                saveManagedQueueIndex()
            }
            return
        }
        if Date().timeIntervalSince(lastManagedQueueSetAt) > 2 {
            managedQueue = [current]
            managedQueueContentItemIDs = []
            managedQueuePreservedOnClear = [false]
            managedQueueCompleted = [false]
            managedQueueIndex = 0
            managedQueueTitle = "Apple Music"
            managedQueueEditable = false
            managedQueueAppOwned = false
            saveManagedQueue()
        }
    }

    private func systemQueuePositionChanged() -> Bool {
        guard cachedSystemQueueIndex == player.indexOfNowPlayingItem else { return true }
        let selector = NSSelectorFromString("numberOfItems")
        guard player.responds(to: selector) else { return false }
        let count = unsafeBitCast(player.method(for: selector), to: QueueItemCountFunction.self)(player, selector)
        return count != cachedSystemQueueCount
    }

    private func refreshSystemQueueIfAvailable() {
        if stopAfterQueue != nil { showHeldQueue(); return }
        guard let current = player.nowPlayingItem else { return }
        if managedQueueAppOwned {
            if managedQueue.contains(where: { Self.sameMediaItem($0, current) }) {
                syncManagedQueueIndex()
                return
            }
            if Date().timeIntervalSince(lastManagedQueueSetAt) <= 2 {
                return
            }
            managedQueueAppOwned = false
        }
        cachedSystemQueueIndex = player.indexOfNowPlayingItem
        beginSystemQueueResponseLoadingIfAvailable()

        let countSelector = NSSelectorFromString("numberOfItems")
        let itemSelector = NSSelectorFromString("nowPlayingItemAtIndex:")
        guard player.responds(to: countSelector), player.responds(to: itemSelector) else {
            setSystemQueueFallback(current)
            return
        }

        let countImplementation = player.method(for: countSelector)
        let itemImplementation = player.method(for: itemSelector)
        let itemCount = unsafeBitCast(countImplementation, to: QueueItemCountFunction.self)(player, countSelector)
        cachedSystemQueueCount = itemCount
        if player.shuffleMode == .songs, managedQueue.count > 1 {
            syncManagedQueueIndex()
            return
        }
        guard itemCount > 0, itemCount <= 10_000 else {
            setSystemQueueFallback(current)
            return
        }

        let rawCurrentIndex = player.indexOfNowPlayingItem
        let sourceCount = Int(itemCount)
        let currentIndex = rawCurrentIndex >= 0 && rawCurrentIndex < sourceCount ? rawCurrentIndex : 0
        let itemAtIndex = unsafeBitCast(itemImplementation, to: QueueItemAtIndexFunction.self)
        let contextSelector = NSSelectorFromString("nowPlayingAtIndex:")
        let contextAtIndex: QueueContextAtIndexFunction? = player.responds(to: contextSelector)
            ? unsafeBitCast(player.method(for: contextSelector), to: QueueContextAtIndexFunction.self)
            : nil
        let contentIdentifierSelector = NSSelectorFromString("itemIdentifier")
        let lowerBound = Swift.max(0, currentIndex - 200)
        let upperBound = Swift.min(sourceCount, currentIndex + 500)
        var items: [MPMediaItem] = []
        var contentItemIDs: [String] = []
        items.reserveCapacity(upperBound - lowerBound)
        contentItemIDs.reserveCapacity(upperBound - lowerBound)

        for index in lowerBound..<upperBound {
            if let item = itemAtIndex(player, itemSelector, UInt(index))?.takeUnretainedValue() as? MPMediaItem,
               item.title?.nonEmpty != nil {
                items.append(item)
                let contentItemID: String
                if let contextAtIndex,
                   let context = contextAtIndex(player, contextSelector, index)?.takeUnretainedValue() as? NSObject,
                   context.responds(to: contentIdentifierSelector),
                   let identifier = context.perform(contentIdentifierSelector)?.takeUnretainedValue() as? String {
                    contentItemID = identifier
                } else {
                    contentItemID = ""
                }
                contentItemIDs.append(contentItemID)
            } else if index == currentIndex {
                items.append(current)
                contentItemIDs.append("")
            }
        }

        guard items.count > 1 else {
            setSystemQueueFallback(current)
            return
        }

        let previousQueue = managedQueue
        let previousCompletion = managedQueueCompleted
        managedQueue = items
        managedQueueContentItemIDs = contentItemIDs.count == items.count && contentItemIDs.allSatisfy({ !$0.isEmpty })
            ? contentItemIDs
            : []
        managedQueuePreservedOnClear = Array(repeating: false, count: items.count)
        managedQueueCompleted = items.indices.map { index in
            previousQueue.indices.contains(index)
                && previousCompletion.indices.contains(index)
                && Self.sameMediaItem(previousQueue[index], items[index])
                && previousCompletion[index]
        }
        managedQueueIndex = items.firstIndex(where: { Self.sameMediaItem($0, current) }) ?? 0
        managedQueueTitle = "Apple Music"
        managedQueueEditable = true
        managedQueueAppOwned = false
        logSystemQueueIfChanged(sourceCount: itemCount)
    }

    private func rawSystemQueueSnapshot() -> (items: [MPMediaItem], contentItemIDs: [String])? {
        let countSelector = NSSelectorFromString("numberOfItems")
        let itemSelector = NSSelectorFromString("nowPlayingItemAtIndex:")
        let contextSelector = NSSelectorFromString("nowPlayingAtIndex:")
        let contentIdentifierSelector = NSSelectorFromString("itemIdentifier")
        guard player.responds(to: countSelector),
              player.responds(to: itemSelector),
              player.responds(to: contextSelector) else { return nil }

        let itemCount = unsafeBitCast(
            player.method(for: countSelector),
            to: QueueItemCountFunction.self
        )(player, countSelector)
        guard itemCount > 0, itemCount <= 10_000 else { return nil }

        let itemAtIndex = unsafeBitCast(
            player.method(for: itemSelector),
            to: QueueItemAtIndexFunction.self
        )
        let contextAtIndex = unsafeBitCast(
            player.method(for: contextSelector),
            to: QueueContextAtIndexFunction.self
        )
        var items: [MPMediaItem] = []
        var contentItemIDs: [String] = []
        items.reserveCapacity(Int(itemCount))
        contentItemIDs.reserveCapacity(Int(itemCount))

        for index in 0..<Int(itemCount) {
            guard let item = itemAtIndex(player, itemSelector, UInt(index))?.takeUnretainedValue() as? MPMediaItem,
                  let context = contextAtIndex(player, contextSelector, index)?.takeUnretainedValue() as? NSObject,
                  context.responds(to: contentIdentifierSelector),
                  let contentItemID = context.perform(contentIdentifierSelector)?.takeUnretainedValue() as? String,
                  !contentItemID.isEmpty else { return nil }
            items.append(item)
            contentItemIDs.append(contentItemID)
        }
        guard items.count == Int(itemCount), Set(contentItemIDs).count == contentItemIDs.count else { return nil }
        return (items, contentItemIDs)
    }

    private func systemQueue(_ systemItems: [MPMediaItem], matches expectedItems: [MPMediaItem]) -> Bool {
        systemItems.count == expectedItems.count
            && zip(systemItems, expectedItems).allSatisfy { systemItem, expectedItem in
                Self.sameMediaItem(systemItem, expectedItem)
            }
    }

    private func waitForRawSystemQueue(itemCount: Int) async -> (items: [MPMediaItem], contentItemIDs: [String])? {
        for _ in 0..<12 {
            try? await Task.sleep(nanoseconds: 60_000_000)
            if let snapshot = rawSystemQueueSnapshot(), snapshot.items.count == itemCount {
                return snapshot
            }
        }
        return nil
    }

    private func waitForRawSystemQueue(expectedContentItemIDs: [String]) async -> Bool {
        for _ in 0..<12 {
            try? await Task.sleep(nanoseconds: 60_000_000)
            if rawSystemQueueSnapshot()?.contentItemIDs == expectedContentItemIDs {
                return true
            }
        }
        return false
    }

    private func beginSystemQueueResponseLoadingIfAvailable() {
        let requestControllerSelector = NSSelectorFromString("requestController")
        let beginLoadingSelector = NSSelectorFromString("beginAutomaticResponseLoading")
        guard player.responds(to: requestControllerSelector),
              let controller = player.perform(requestControllerSelector)?.takeUnretainedValue() as? NSObject,
              controller.responds(to: beginLoadingSelector) else { return }
        _ = controller.perform(beginLoadingSelector)
    }

    private func setSystemQueueFallback(_ current: MPMediaItem) {
        managedQueue = [current]
        managedQueueContentItemIDs = []
        managedQueuePreservedOnClear = [false]
        managedQueueCompleted = [false]
        managedQueueIndex = 0
        managedQueueTitle = "Apple Music"
        managedQueueEditable = false
        managedQueueAppOwned = false
    }

    private func logSystemQueueIfChanged(sourceCount: UInt) {
        let signature = managedQueue.map {
            $0.persistentID == 0
                ? Self.trackKey(artist: $0.artist ?? "", album: $0.albumTitle, title: $0.title ?? "")
                : Self.persistentHex($0.persistentID)
        }.joined(separator: "|")
        guard signature != lastSystemQueueSignature else { return }
        lastSystemQueueSignature = signature
        NSLog("Stats system queue: source=%lu visible=%ld current=%ld context=%ld", sourceCount, managedQueue.count, managedQueueIndex, managedQueueContentItemIDs.count)
    }

    private func removeSystemQueueItem(at index: Int) async -> Bool {
        guard managedQueue.indices.contains(index),
              let snapshot = rawSystemQueueSnapshot(),
              systemQueue(snapshot.items, matches: managedQueue),
              snapshot.contentItemIDs.indices.contains(index) else { return false }
        let current = player.nowPlayingItem
        var expectedContentItemIDs = snapshot.contentItemIDs
        let removedID = expectedContentItemIDs.remove(at: index)
        guard sendMediaRemoteQueueCommand(
            commandSelector: "removeFromPlaybackQueueCommand",
            eventSelector: "newCommandEventWithContentItemIdentifier:",
            commandType: 0x81,
            contentItemID: removedID
        ), await waitForRawSystemQueue(expectedContentItemIDs: expectedContentItemIDs) else {
            NSLog("Stats queue remove: in-place command was not applied; rebuilding queue")
            return false
        }

        managedQueue.remove(at: index)
        if managedQueuePreservedOnClear.indices.contains(index) {
            managedQueuePreservedOnClear.remove(at: index)
        }
        if managedQueueCompleted.indices.contains(index) {
            managedQueueCompleted.remove(at: index)
        }
        managedQueueContentItemIDs = expectedContentItemIDs
        managedQueueIndex = current.flatMap { currentItem in
            managedQueue.firstIndex(where: { Self.sameMediaItem($0, currentItem) })
        } ?? min(managedQueueIndex, managedQueue.count - 1)
        lastManagedQueueSetAt = Date()
        saveManagedQueue()
        refreshNowPlaying()
        NSLog("Stats queue remove: removed in place index=%ld", index)
        return true
    }

    private func sendMediaRemoteQueueCommand(
        commandSelector commandSelectorName: String,
        eventSelector eventSelectorName: String,
        commandType: Int,
        contentItemID: String,
        referenceContentItemID: String? = nil
    ) -> Bool {
        let center = MPRemoteCommandCenter.shared()
        let commandSelector = NSSelectorFromString(commandSelectorName)
        guard center.responds(to: commandSelector),
              let command = center.perform(commandSelector)?.takeUnretainedValue() as? NSObject else { return false }
        let eventSelector = NSSelectorFromString(eventSelectorName)
        guard command.responds(to: eventSelector) else { return false }
        let eventValue: Unmanaged<AnyObject>?
        if let referenceContentItemID {
            eventValue = command.perform(eventSelector, with: contentItemID, with: referenceContentItemID)
        } else {
            eventValue = command.perform(eventSelector, with: contentItemID)
        }
        guard let event = eventValue?.takeRetainedValue() as? NSObject else { return false }
        let optionsSelector = NSSelectorFromString("mediaRemoteOptions")
        guard event.responds(to: optionsSelector),
              let options = event.perform(optionsSelector)?.takeUnretainedValue() as? NSDictionary else { return false }
        if mediaRemoteHandle == nil {
            mediaRemoteHandle = dlopen("/System/Library/PrivateFrameworks/MediaRemote.framework/MediaRemote", RTLD_NOW)
        }
        guard let mediaRemoteHandle,
              let symbol = dlsym(mediaRemoteHandle, "MRMediaRemoteSendCommand") else { return false }
        let sendCommand = unsafeBitCast(symbol, to: MediaRemoteSendCommandFunction.self)
        return sendCommand(commandType, options as CFDictionary)
    }

    private func saveManagedQueue() {
        guard managedQueueEditable else {
            UserDefaults.standard.removeObject(forKey: managedQueueKey)
            UserDefaults.standard.removeObject(forKey: managedQueueTitleKey)
            UserDefaults.standard.removeObject(forKey: managedQueueIndexKey)
            UserDefaults.standard.removeObject(forKey: managedQueueAppOwnedKey)
            UserDefaults.standard.removeObject(forKey: managedQueuePreservedIndexesKey)
            UserDefaults.standard.removeObject(forKey: managedQueueCompletedIndexesKey)
            return
        }
        alignManagedQueuePreservation()
        alignManagedQueueCompletion()
        let ids = managedQueue.compactMap { item in item.persistentID == 0 ? nil : Self.persistentHex(item.persistentID) }
        let preservedIndexes = managedQueuePreservedOnClear.enumerated().compactMap { index, preserved in
            preserved ? index : nil
        }
        let completedIndexes = managedQueueCompleted.enumerated().compactMap { index, completed in
            completed ? index : nil
        }
        UserDefaults.standard.set(ids, forKey: managedQueueKey)
        UserDefaults.standard.set(managedQueueTitle, forKey: managedQueueTitleKey)
        UserDefaults.standard.set(managedQueueAppOwned, forKey: managedQueueAppOwnedKey)
        UserDefaults.standard.set(preservedIndexes, forKey: managedQueuePreservedIndexesKey)
        UserDefaults.standard.set(completedIndexes, forKey: managedQueueCompletedIndexesKey)
        saveManagedQueueIndex()
    }

    private func saveManagedQueueIndex() {
        guard managedQueueEditable, managedQueueIndex >= 0 else { return }
        UserDefaults.standard.set(managedQueueIndex, forKey: managedQueueIndexKey)
    }

    private func restoreManagedQueueIfNeeded() {
        if stopAfterQueue != nil { showHeldQueue(); return }
        guard managedQueue.isEmpty,
              let ids = UserDefaults.standard.stringArray(forKey: managedQueueKey),
              !ids.isEmpty else { return }
        let restored = ids.compactMap(Self.parsePersistentID).compactMap { libraryItem(persistentID: $0) }
        guard restored.count > 1 else {
            UserDefaults.standard.removeObject(forKey: managedQueueKey)
            UserDefaults.standard.removeObject(forKey: managedQueueTitleKey)
            UserDefaults.standard.removeObject(forKey: managedQueueIndexKey)
            UserDefaults.standard.removeObject(forKey: managedQueueAppOwnedKey)
            UserDefaults.standard.removeObject(forKey: managedQueuePreservedIndexesKey)
            UserDefaults.standard.removeObject(forKey: managedQueueCompletedIndexesKey)
            return
        }
        managedQueue = restored
        managedQueueContentItemIDs = []
        let preservedIndexes = Set(
            (UserDefaults.standard.array(forKey: managedQueuePreservedIndexesKey) ?? [])
                .compactMap { ($0 as? NSNumber)?.intValue }
        )
        managedQueuePreservedOnClear = restored.indices.map { preservedIndexes.contains($0) }
        let completedIndexes = Set(
            (UserDefaults.standard.array(forKey: managedQueueCompletedIndexesKey) ?? [])
                .compactMap { ($0 as? NSNumber)?.intValue }
        )
        managedQueueCompleted = restored.indices.map { completedIndexes.contains($0) }
        managedQueueEditable = true
        managedQueueAppOwned = true
        managedQueueTitle = UserDefaults.standard.string(forKey: managedQueueTitleKey)?.nonEmpty ?? "Hàng chờ"
        let savedIndex = UserDefaults.standard.object(forKey: managedQueueIndexKey) as? Int ?? 0
        managedQueueIndex = min(max(savedIndex, 0), restored.count - 1)
        syncManagedQueueIndex()
    }

    private static func sameMediaItem(_ lhs: MPMediaItem, _ rhs: MPMediaItem) -> Bool {
        if lhs.persistentID != 0, rhs.persistentID != 0 { return lhs.persistentID == rhs.persistentID }
        return normalizedKeyPart(lhs.title ?? "") == normalizedKeyPart(rhs.title ?? "")
            && normalizedKeyPart(lhs.artist ?? "") == normalizedKeyPart(rhs.artist ?? "")
    }

    private func refreshNowPlayingStats(for item: MPMediaItem?) {
        guard let item,
              let title = item.title?.nonEmpty,
              let artist = item.artist?.nonEmpty else {
            nowStatsLine = ""
            nowStatsKey = ""
            nowStatsItemInLibrary = true
            return
        }

        if indexedLibraryRevision == nil, MPMediaLibrary.authorizationStatus() == .authorized {
            refreshLibraryTrackIndex()
        }

        let key = Self.trackKey(artist: artist, album: item.albumTitle, title: title)
        let inLibrary = isInLibrary(item, key: key)
        nowStatsKey = key
        nowStatsItemInLibrary = inLibrary

        guard !inLibrary else {
            nowStatsLine = allTimeRankLine(for: item, key: key) ?? ""
            if nativePlayerLastSongKey != key {
                nativePlayerLastSongKey = key
                if Date().timeIntervalSince(nativePlayerLastCheck) >= 60 {
                    nativePlayerCheckEpoch += 1
                    allTimeRanksLoaded = false
                }
            }
            loadAllTimeRanksIfNeeded()
            return
        }

        nowStatsLine = ""
        fetchLastfmStatsIfNeeded(key: key, artist: artist, title: title)
    }

    private func allTimeRankLine(for item: MPMediaItem, key: String) -> String? {
        guard let stats = allTimeStats(for: item, key: key) else { return nil }
        return Self.formatAllTimeRankLine(stats)
    }

    private func allTimeStats(for item: MPMediaItem, key: String) -> AllTimeSongRank? {
        guard let trackID = trackID(for: item, key: key),
              let stats = allTimeRankByTrackID[trackID] else { return nil }
        return stats
    }

    private func trackID(for item: MPMediaItem, key: String) -> String? {
        if item.persistentID != 0, let id = allTimeTrackIDByPersistentHex[Self.persistentHex(item.persistentID)] { return id }
        return allTimeTrackIDByKey[key] ?? allTimeTrackIDByArtistTitle[Self.artistTitleKey(artist: item.artist ?? "", title: item.title ?? "")]
    }

    private func allTimeMetrics(for item: MPMediaItem, key: String) -> (plays: Int, minutes: Int) {
        if let stats = allTimeStats(for: item, key: key), let plays = stats.plays, let minutes = stats.minutes {
            return (max(0, plays), max(0, minutes))
        }
        let plays = max(0, item.playCount)
        let duration = item.playbackDuration.isFinite ? max(0, item.playbackDuration) : 0
        return (plays, Int((Double(plays) * duration / 60).rounded()))
    }

    nonisolated private static func fetchNativeCache<T: Decodable>(path: String) async throws -> T {
        try await withCheckedThrowingContinuation { continuation in
            fetchAPI(path: path) { (result: Result<T, Error>) in continuation.resume(with: result) }
        }
    }

    private static func rankingWindowStart(_ now: Date = Date()) -> TimeInterval {
        let t = now.timeIntervalSince1970
        let midnight = floor((t + 7 * 3600) / 86400) * 86400 - 7 * 3600
        return t >= midnight + 16 * 3600 ? midnight + 16 * 3600 : midnight
    }

    func refreshRankingBadgesNow() {
        UserDefaults.standard.removeObject(forKey: "Stats.nativeRankWindowCheckedAt.v1")
        allTimeRanksLoaded = false
        allTimeRanksRetryAfter = .distantPast
        loadAllTimeRanksIfNeeded(force: true)
    }

    private func loadAllTimeRanksIfNeeded(force: Bool = false) {
        if nativePlayerSnapshot != nil && !force { return }
        guard nativePlayerOnline, !allTimeRanksLoaded, !allTimeRanksLoading, Date() >= allTimeRanksRetryAfter else { return }
        allTimeRanksLoading = true
        let epoch = nativePlayerCheckEpoch
        Task { @MainActor in
            defer { allTimeRanksLoading = false }
            do {
                let version: NativePlayerVersion = try await Self.fetchNativeCache(path: "/native-player/version")
                let saved = nativePlayerSnapshot
                let needsRanks = saved?.needsRanks(version) ?? true
                let needsIdentity = saved?.needsIdentity(version) ?? true
                if !needsRanks && !needsIdentity {
                    allTimeRanksLoaded = epoch == nativePlayerCheckEpoch
                    nativePlayerLastCheck = Date()
                    UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: "Stats.nativeRankWindowCheckedAt.v1")
                    return
                }
                var libraryRows = saved?.libraryRows ?? []
                if needsIdentity {
                    let response: LibraryTracksResponse = try await Self.fetchNativeCache(path: "/library/identity?revision=\(version.identity)")
                    guard response.revision == version.identity else { throw URLError(.cannotParseResponse) }
                    libraryRows = response.rows
                }
                var charts = saved?.charts ?? SongChartResponse(rows: [])
                var history = saved?.history ?? SongHistoryResponse(rows: [])
                if needsRanks {
                    charts = try await Self.fetchNativeCache(path: "/charts/songs?window=at&limit=5000&asOf=\(version.day)")
                    history = try await Self.fetchNativeCache(path: "/history/songs?top=5000&months=36&history=v3&asOf=\(version.day)")
                }
                // Reject a mixed generation if sync/rules change during the download.
                let after: NativePlayerVersion = try await Self.fetchNativeCache(path: "/native-player/version")
                guard after == version else { throw URLError(.resourceUnavailable) }
                let snapshot = NativePlayerSnapshot(schema: 3, owner: NativePlayerSnapshot.owner,
                    version: version, charts: charts, history: history, libraryRows: libraryRows)
                try snapshot.write(to: Self.nativePlayerCacheURL)
                nativePlayerSnapshot = snapshot
                applyNativePlayerSnapshot(snapshot)
                UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: "Stats.nativeRankWindowCheckedAt.v1")
                allTimeRanksLoaded = epoch == nativePlayerCheckEpoch
                nativePlayerLastCheck = Date()
                allTimeRanksRetryAfter = .distantPast
                cachedPlayerState = nil
                refreshNowPlaying()
            } catch {
                // Offline/error/conflict must never erase saved ranks or ID mappings.
                allTimeRanksRetryAfter = Date().addingTimeInterval(30)
            }
        }
    }

    private func applyNativePlayerSnapshot(_ snapshot: NativePlayerSnapshot) {
        let charts = snapshot.charts, history = snapshot.history, libraryRows = snapshot.libraryRows
        var changes: [String: Int] = [:]
        var comparisons: [String: String] = [:]
        let rankRows = charts.rows.compactMap { row -> (String, Int)? in
            guard let id = row.track_id, let rank = row.rank, rank > 0 else { return nil }
            return (id, rank)
        }
        let rankByID = Dictionary(uniqueKeysWithValues: rankRows)
        let chartByID = Dictionary(uniqueKeysWithValues: charts.rows.compactMap { row in
            row.track_id.map { ($0, row) }
        })
        history.rows.forEach { row in
            guard let id = row.track_id,
                  let rank = rankByID[id],
                  let best = row.priorBest(excluding: rank), let bestRank = best.rank else { return }
            changes[id] = bestRank - rank
            comparisons[id] = best.period
        }

        self.allTimeRankByTrackID = Dictionary(uniqueKeysWithValues: rankRows.map { id, rank in
            let row = chartByID[id]
            return (id, AllTimeSongRank(comparison: comparisons[id], rank: rank, change: changes[id], plays: row?.plays, minutes: row?.minutes))
        })

        var byPersistentHex: [String: String] = [:]
        var byKey: [String: String] = [:]
        var byArtistTitle: [String: String] = [:]
        libraryRows.forEach { row in
            if let pid = row.apple_pid?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased(),
               !pid.isEmpty,
               byPersistentHex[pid] == nil {
                byPersistentHex[pid] = row.id
            }
            let key = Self.trackKey(artist: row.artist, album: row.album, title: row.title)
            if byKey[key] == nil {
                byKey[key] = row.id
            }
            let titleKey = Self.artistTitleKey(artist: row.artist, title: row.title)
            if byArtistTitle[titleKey] == nil {
                byArtistTitle[titleKey] = row.id
            }
        }
        self.allTimeTrackIDByPersistentHex = byPersistentHex
        self.allTimeTrackIDByKey = byKey
        self.allTimeTrackIDByArtistTitle = byArtistTitle
    }

    private func refreshLibraryTrackIndex(scheduleNativeBaseline: Bool = false) {
        let revision = MPMediaLibrary.default().lastModifiedDate
        guard scheduleNativeBaseline || indexedLibraryRevision != revision else { return }
        guard let items = StatsSafeSongItems() else { return }
        if indexedLibraryRevision != revision {
            libraryItemsByID.removeAll(keepingCapacity: true)
            libraryItemsByKey.removeAll(keepingCapacity: true)
            libraryTrackKeys.removeAll(keepingCapacity: true)
            for item in items {
                let id = item.persistentID
                let title = item.title ?? ""
                let artist = item.artist ?? ""
                let key = Self.trackKey(artist: artist, album: item.albumTitle, title: title)
                if id != 0 {
                    libraryItemsByID[id] = item
                    if libraryItemsByKey[key] == nil { libraryItemsByKey[key] = item }
                }
                if title.nonEmpty != nil, artist.nonEmpty != nil { libraryTrackKeys.insert(key) }
            }
            indexedLibraryRevision = revision
        }
        if scheduleNativeBaseline {
            scheduleNativePlayBaselineScan(reusing: items)
        }
    }

    /// Reuses the MediaPlayer enumeration already required by the library
    /// index. Property extraction is yielded in small MainActor slices; the
    /// baseline comparison and all SQLite I/O run on CloudPlayStore.localQueue.
    private func scheduleNativePlayBaselineScan(reusing items: [MPMediaItem]) {
        nativePlayBaselineRetryWorkItems.forEach { $0.cancel() }
        nativePlayBaselineRetryWorkItems = []
        nativePlayBaselineCycle += 1
        let cycle = nativePlayBaselineCycle
        let retryNeeded = NativePlayBaselineRetryPolicy.needsSettledRetry(
            hasDurableObservation: durablePlaybackObservation() != nil || !pendingPlaybackEvidence().isEmpty,
            isPlaying: player.playbackState == .playing
        )
        beginNativePlayBaselineScan(reusing: items, cycle: cycle, attempt: 0, settled: !retryNeeded)

        // MediaPlayer can return one stale counter snapshot immediately after
        // launch/foreground. Only a durable playback checkpoint or currently
        // playing item makes that recovery plausible; ordinary foregrounds do
        // one settled scan and schedule no delayed MediaPlayer queries.
        // A play performed wholly while Stats is force-quit with no checkpoint
        // therefore relies on this immediate scan, a later foreground, or
        // Last.fm; avoiding unconditional full-library retries is intentional.
        if retryNeeded {
            let delays: [Double] = pendingPlaybackEvidence().isEmpty ? [2.5, 7.5] : [2.5, 7.5, 30, 90]
            for (index, delay) in delays.enumerated() {
                let attempt = index + 1
                let work = DispatchWorkItem { [weak self] in
                    guard let self, cycle == self.nativePlayBaselineCycle else { return }
                    let freshItems: [MPMediaItem]
                    if attempt > 2 {
                        let ids = Set(self.pendingPlaybackEvidence().compactMap { Self.parsePersistentID($0.persistentId) })
                        guard !ids.isEmpty else { return }
                        freshItems = ids.compactMap { StatsSafeSongItem(NSNumber(value: $0)) }
                    } else {
                        freshItems = StatsSafeSongItems() ?? []
                    }
                    self.beginNativePlayBaselineScan(
                        reusing: freshItems, cycle: cycle, attempt: attempt, settled: attempt == delays.count
                    )
                }
                nativePlayBaselineRetryWorkItems.append(work)
                DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
            }
        }
    }

    private func beginNativePlayBaselineScan(
        reusing items: [MPMediaItem],
        cycle: Int,
        attempt: Int,
        settled: Bool
    ) {
        guard cycle == nativePlayBaselineCycle else { return }
        if let previous = nativePlayBaselineSignpost {
            os_signpost(.end, log: nativePlayBaselineLog, name: "ForegroundBaseline", signpostID: previous, "cancelled=1")
        }
        nativePlayBaselineGeneration += 1
        let generation = nativePlayBaselineGeneration
        nativePlayBaselineItems = items
        nativePlayBaselineSamples = []
        nativePlayBaselineSamples.reserveCapacity(items.count)
        nativePlayBaselineIndex = 0
        nativePlayBaselineStartedAt = ProcessInfo.processInfo.systemUptime
        nativePlayBaselineAttempt = attempt
        nativePlayBaselineSettled = settled
        let signpost = OSSignpostID(log: nativePlayBaselineLog)
        nativePlayBaselineSignpost = signpost
        os_signpost(.begin, log: nativePlayBaselineLog, name: "ForegroundBaseline", signpostID: signpost,
                    "items=%d attempt=%d settled=%d", items.count, attempt, settled ? 1 : 0)
        // Startup and foreground refresh happen before the WebView has painted.
        // Leave that critical path, then consume bounded slices.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.75) { [weak self] in
            self?.extractNativePlayBaselineSlice(generation: generation)
        }
    }

    private func extractNativePlayBaselineSlice(generation: Int) {
        guard generation == nativePlayBaselineGeneration else { return }
        let end = min(nativePlayBaselineItems.count, nativePlayBaselineIndex + 160)
        if nativePlayBaselineIndex < end {
            let currentObservation = durablePlaybackObservation()
            let pendingObservations = pendingPlaybackEvidence()
            let activeIntent = currentObservation?.intentId == nil ? nil : activeBonusPlayIntent()
            let deadline = ProcessInfo.processInfo.systemUptime + 0.003
            while nativePlayBaselineIndex < end {
                let item = nativePlayBaselineItems[nativePlayBaselineIndex]
                if nativePlayBaselineIndex % 4 == 0, ProcessInfo.processInfo.systemUptime >= deadline { break }
                nativePlayBaselineIndex += 1
                guard item.persistentID != 0,
                      let title = item.title?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty,
                      let artist = item.artist?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty else { continue }
                let album = item.albumTitle
                let persistentId = Self.persistentHex(item.persistentID)
                let resolvedID = allTimeTrackIDByPersistentHex[persistentId] ?? trackID(for: item, key: Self.trackKey(artist: artist, album: album, title: title))
                let durableObservation = ([currentObservation].compactMap { $0 } + pendingObservations.reversed()).first {
                    $0.persistentId.caseInsensitiveCompare(persistentId) == .orderedSame
                }
                let observedStartedAt = durableObservation.flatMap {
                    $0.persistentId.caseInsensitiveCompare(persistentId) == .orderedSame ? $0.startedAt : nil
                }
                let baselineIntent: NativeBonusPlayIntent? = activeIntent.flatMap { active in
                    guard durableObservation?.intentId == active.intent.intentId,
                          durableObservation?.persistentId.caseInsensitiveCompare(persistentId) == .orderedSame,
                          active.intent.matches(persistentId: persistentId, trackId: resolvedID) else { return nil }
                    return active.intent
                }
                nativePlayBaselineSamples.append(NativeLibraryPlaySample(
                    persistentId: persistentId,
                    playCount: max(0, item.playCount),
                    lastPlayedAt: item.lastPlayedDate?.timeIntervalSince1970,
                    trackId: resolvedID,
                    title: title,
                    artist: artist,
                    album: item.albumTitle?.trimmingCharacters(in: .whitespacesAndNewlines).nonEmpty,
                    duration: item.playbackDuration.isFinite ? max(0, Int(item.playbackDuration.rounded())) : 0,
                    observedStartedAt: observedStartedAt,
                    intentId: baselineIntent?.intentId,
                    intentAction: baselineIntent?.action,
                    sourcePosition: baselineIntent?.source.sourceIndex
                ))
            }
        }
        guard nativePlayBaselineIndex >= nativePlayBaselineItems.count else {
            DispatchQueue.main.async { [weak self] in self?.extractNativePlayBaselineSlice(generation: generation) }
            return
        }

        let samples = nativePlayBaselineSamples
        let attempt = nativePlayBaselineAttempt
        let settled = nativePlayBaselineSettled
        nativePlayBaselineItems = []
        nativePlayBaselineSamples = []
        let extractionMs = (ProcessInfo.processInfo.systemUptime - nativePlayBaselineStartedAt) * 1_000
        CloudPlayStore.shared.reconcileNativePlayBaselines(samples, settled: settled) { [weak self] result in
            guard let self, generation == self.nativePlayBaselineGeneration else { return }
            let intents = Dictionary(uniqueKeysWithValues: result.recognized.compactMap { inference in
                self.bonusIntent(matching: inference).map { (inference.eventId, $0) }
            })
            for inference in result.recognized {
                self.consumeDurablePlaybackObservation(matching: inference)
            }
            if !NativePlayBaselineRetryPolicy.needsSettledRetry(
                    hasDurableObservation: self.durablePlaybackObservation() != nil || !self.pendingPlaybackEvidence().isEmpty,
                    isPlaying: self.player.playbackState == .playing
                ) {
                self.nativePlayBaselineRetryWorkItems.forEach { $0.cancel() }
                self.nativePlayBaselineRetryWorkItems = []
            }
            for inference in result.events {
                guard let persistentID = Self.parsePersistentID(inference.sample.persistentId),
                      let item = self.libraryItemsByID[persistentID] else { continue }
                let completedAt = Date(timeIntervalSince1970: TimeInterval(inference.completedAt))
                let startedAt = Date(timeIntervalSince1970: TimeInterval(inference.startedAt))
                self.recordCompletedLastPlayed(item, at: completedAt)
                self.recordPlaybackHistory(item, at: completedAt)
                self.enqueueNativeCompletedPlay(
                    item, startedAt: startedAt, completedAt: completedAt,
                    eventID: inference.eventId, intent: intents[inference.eventId],
                    recoveredSleepContext: result.sleepContexts[inference.eventId]
                )
            }
            self.cachedPlayerState = result.events.isEmpty ? self.cachedPlayerState : nil
            if let signpost = self.nativePlayBaselineSignpost {
                os_signpost(.end, log: self.nativePlayBaselineLog, name: "ForegroundBaseline", signpostID: signpost,
                            "attempt=%d extractMs=%.2f dbMs=%.2f changed=%d deferred=%d events=%d residual=%d seeded=%d",
                            attempt, extractionMs, result.durationMs, result.changed, result.deferred,
                            result.events.count, result.residual, result.seeded ? 1 : 0)
            }
            self.nativePlayBaselineSignpost = nil
            NSLog("Stats native baseline: rows=%d attempt=%d extract=%.2fms db=%.2fms changed=%d deferred=%d events=%d residual=%d seeded=%@",
                  samples.count, attempt, extractionMs, result.durationMs, result.changed, result.deferred,
                  result.events.count, result.residual, result.seeded ? "yes" : "no")
        }
    }

    func localLibrarySnapshot() -> [NativeLibraryTrack] {
        if let localLibrarySnapshotCache {
            localLibrarySnapshotDiagnostics["cacheHit"] = true
            return localLibrarySnapshotCache
        }
        let items = StatsSafeSongItems() ?? []
        let tracks = items.compactMap(Self.nativeTrack)
        localLibrarySnapshotCache = tracks
        recordLocalLibrarySnapshotDiagnostics(items: items, tracks: tracks, source: "query")
        return tracks
    }

    func localLibraryDiagnosticSummary() -> [String: Any] {
        var result = localLibrarySnapshotDiagnostics
        switch MPMediaLibrary.authorizationStatus() {
        case .authorized: result["authorization"] = "authorized"
        case .denied: result["authorization"] = "denied"
        case .restricted: result["authorization"] = "restricted"
        case .notDetermined: result["authorization"] = "not-determined"
        @unknown default: result["authorization"] = "unknown"
        }
        return result
    }

    private func recordLocalLibrarySnapshotDiagnostics(items: [MPMediaItem], tracks: [NativeLibraryTrack], source: String) {
        localLibrarySnapshotDiagnostics = [
            "rawItems": items.count,
            "encodedItems": tracks.count,
            "droppedItems": max(0, items.count - tracks.count),
            "cloudItems": items.reduce(0) { $0 + ($1.isCloudItem ? 1 : 0) },
            "source": source,
            "cacheHit": false
        ]
    }

    private func libraryItem(persistentID: UInt64) -> MPMediaItem? {
        if let cached = libraryItemsByID[persistentID] { return cached }
        let query = MPMediaQuery.songs()
        query.addFilterPredicate(MPMediaPropertyPredicate(
            value: NSNumber(value: persistentID),
            forProperty: MPMediaItemPropertyPersistentID
        ))
        return query.items?.first
    }

    private func libraryItem(artist: String?, title: String?, album: String?) -> MPMediaItem? {
        let cleanTitle = title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !cleanTitle.isEmpty else { return nil }
        let cleanArtist = artist?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let cleanAlbum = album?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let albumGroups = CloudPlayStore.shared.localAlbumGroupResolver()

        func firstExact(_ predicates: [(String, String)]) -> MPMediaItem? {
            let query = MPMediaQuery.songs()
            predicates.forEach { value, property in
                guard !value.isEmpty else { return }
                query.addFilterPredicate(MPMediaPropertyPredicate(value: value, forProperty: property))
            }
            return query.items?.first
        }

        if let item = firstExact([
            (cleanTitle, MPMediaItemPropertyTitle),
            (cleanArtist, MPMediaItemPropertyArtist),
            (cleanAlbum, MPMediaItemPropertyAlbumTitle)
        ]) { return item }

        // When the caller supplied an album, never silently fall through to a
        // same-title track from another edition/album. This matters for real
        // duplicates such as Dead Eternity. The normalized scan below still
        // tolerates the approved Jester Race edition alias.
        if cleanAlbum.isEmpty, let item = firstExact([
            (cleanTitle, MPMediaItemPropertyTitle),
            (cleanArtist, MPMediaItemPropertyArtist)
        ]) { return item }

        let wantedTitle = Self.normalizedKeyPart(cleanTitle)
        let wantedArtist = Self.normalizedKeyPart(cleanArtist)
        let wantedAlbum = Self.canonicalLibraryAlbum(cleanAlbum, artist: cleanArtist, resolver: albumGroups)
        let matches = (StatsSafeSongItems() ?? []).filter { item in
            guard Self.normalizedKeyPart(item.title ?? "") == wantedTitle else { return false }
            let itemArtists = [item.artist, item.albumArtist]
                .compactMap { $0 }
                .map(Self.normalizedKeyPart)
            if !wantedArtist.isEmpty && !itemArtists.contains(wantedArtist) { return false }
            let itemAlbum = Self.canonicalLibraryAlbum(item.albumTitle ?? "", artist: item.albumArtist ?? item.artist, resolver: albumGroups)
            if !wantedAlbum.isEmpty && itemAlbum != wantedAlbum { return false }
            return true
        }
        if let match = matches.first { return match }

        // With no album supplied, a unique title+artist match is the safest
        // remaining fallback. Never use this branch for an album-scoped row:
        // it could silently select the same song title from another edition.
        guard cleanAlbum.isEmpty else { return nil }
        let relaxed = (StatsSafeSongItems() ?? []).filter { item in
            guard Self.normalizedKeyPart(item.title ?? "") == wantedTitle else { return false }
            guard !wantedArtist.isEmpty else { return true }
            return [item.artist, item.albumArtist]
                .compactMap { $0 }
                .map(Self.normalizedKeyPart)
                .contains(wantedArtist)
        }
        return relaxed.count == 1 ? relaxed[0] : nil
    }

    private func libraryAlbum(artist: String?, title: String) -> MPMediaItemCollection? {
        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanTitle.isEmpty else { return nil }
        let albumGroups = CloudPlayStore.shared.localAlbumGroupResolver()
        let wantedTitle = Self.canonicalLibraryAlbum(cleanTitle, artist: artist, resolver: albumGroups)
        let wantedArtist = Self.normalizedKeyPart(artist?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "")

        func matches(_ collection: MPMediaItemCollection) -> Bool {
            guard let item = collection.representativeItem,
                  Self.canonicalLibraryAlbum(item.albumTitle ?? "", artist: item.albumArtist ?? item.artist, resolver: albumGroups) == wantedTitle else { return false }
            guard !wantedArtist.isEmpty else { return true }
            return Self.normalizedKeyPart(item.albumArtist ?? "") == wantedArtist
                || Self.normalizedKeyPart(item.artist ?? "") == wantedArtist
        }

        let collections = MPMediaQuery.albums().collections?.filter(matches) ?? []
        guard !collections.isEmpty else { return nil }
        var seen = Set<UInt64>()
        let items = collections.flatMap(\.items).filter { item in
            item.persistentID != 0 && seen.insert(item.persistentID).inserted
        }.sorted { lhs, rhs in
            lhs.discNumber == rhs.discNumber
                ? lhs.albumTrackNumber < rhs.albumTrackNumber
                : lhs.discNumber < rhs.discNumber
        }
        return items.isEmpty ? nil : MPMediaItemCollection(items: items)
    }

    private static func canonicalLibraryAlbum(_ title: String, artist: String?, resolver: NativeAlbumGroupResolver) -> String {
        normalizedKeyPart(resolver.canonicalTitle(artist: artist ?? "", album: title))
    }

    private func isInLibrary(_ item: MPMediaItem, key: String) -> Bool {
        if item.persistentID != 0, libraryItemsByID[item.persistentID] != nil {
            return true
        }
        return libraryTrackKeys.contains(key)
    }

    private func fetchLastfmStatsIfNeeded(key: String, artist: String, title: String) {
        guard lastfmStatsCache[key] == nil, !lastfmStatsLoading.contains(key) else { return }
        lastfmStatsLoading.insert(key)

        var components = URLComponents(string: "https://stats.helloween2610.workers.dev/discovery/lastfm")
        components?.queryItems = [
            URLQueryItem(name: "artist", value: artist),
            URLQueryItem(name: "title", value: title)
        ]
        guard let url = components?.url else {
            lastfmStatsLoading.remove(key)
            return
        }

        var request = URLRequest(url: url, timeoutInterval: 8)
        request.setValue("Bearer read_4bME54OBq-6uTgVOi81e9c6WHZNcM1rN", forHTTPHeaderField: "Authorization")

        URLSession.shared.dataTask(with: request) { [weak self] data, _, _ in
            guard let self else { return }
            let stats = data.flatMap { try? JSONDecoder().decode(LastfmTrackStats.self, from: $0) }
            let line = Self.formatStatsLine(stats)
            Task { @MainActor in
                self.lastfmStatsLoading.remove(key)
                self.lastfmStatsCache[key] = line
                if let stats { self.lastfmStatsByKey[key] = stats }
                if self.nowStatsKey == key, !self.nowStatsItemInLibrary {
                    self.nowStatsLine = line
                }
            }
        }.resume()
    }

    private static func trackKey(artist: String, album: String?, title: String) -> String {
        [artist, album ?? "", title].map(normalizedKeyPart).joined(separator: "\u{1f}")
    }

    private static func positive(_ value: Int) -> Int? {
        value > 0 ? value : nil
    }

    private static func libraryDateFormatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Asia/Ho_Chi_Minh")
        formatter.dateFormat = format
        return formatter
    }

    private static let minuteFormatter = libraryDateFormatter("yyyy-MM-dd'T'HH:mm")
    private static let dayFormatter = libraryDateFormatter("yyyy-MM-dd")
    private static let eventFormatter = ISO8601DateFormatter()

    private static func localMinuteString(_ date: Date?) -> String? {
        date.map(minuteFormatter.string(from:))
    }

    private static func dayString(_ date: Date) -> String {
        dayFormatter.string(from: date)
    }

    private static func isoString(_ date: Date) -> String {
        eventFormatter.string(from: date)
    }

    private static func serverErrorMessage(_ data: Data) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return object["message"] as? String ?? object["error"] as? String
    }

    private static func artistTitleKey(artist: String, title: String) -> String {
        [artist, title].map(normalizedKeyPart).joined(separator: "\u{1f}")
    }

    private static func normalizedKeyPart(_ value: String) -> String {
        value.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: .current)
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
    }

    nonisolated private static func formatStatsLine(_ stats: LastfmTrackStats?) -> String {
        guard let stats,
              stats.status == "found",
              let scrobbles = stats.scrobbles,
              scrobbles >= 0 else { return "" }

        var parts = [groupedCount(scrobbles) + "x"]
        if let listeners = stats.listeners, listeners > 0 {
            let ratio = Double(scrobbles) / Double(listeners)
            if ratio.isFinite {
                parts.append(String(format: "%.1f", ratio))
            }
        }
        return parts.joined(separator: "  ")
    }

    nonisolated private static func groupedCount(_ value: Int) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .decimal
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.groupingSeparator = "."
        return formatter.string(from: NSNumber(value: value)) ?? String(value)
    }

    nonisolated private static func persistentHex(_ value: UInt64) -> String {
        String(format: "%016llX", value)
    }

    nonisolated static func parsePersistentID(_ value: String) -> UInt64? {
        let raw = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { return nil }
        let explicitHex = raw.uppercased().replacingOccurrences(of: "0X", with: "")
        if raw.uppercased().hasPrefix("0X") {
            return UInt64(explicitHex, radix: 16)
        }
        if raw.count == 16, raw.range(of: #"^[0-9A-Fa-f]+$"#, options: .regularExpression) != nil {
            return UInt64(raw, radix: 16)
        }
        if let decimal = UInt64(raw) {
            return decimal
        }
        return UInt64(explicitHex, radix: 16)
    }

    nonisolated private static func cleanStoreID(_ value: String?) -> String? {
        let raw = value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard raw.range(of: #"^\d+$"#, options: .regularExpression) != nil else { return nil }
        return raw
    }

    nonisolated private static func formatAllTimeRankLine(_ value: AllTimeSongRank) -> String {
        guard let change = value.change, change != 0 else { return String(value.rank) }
        return "\(value.rank) \(change > 0 ? "+" : "-")\(abs(change))"
    }

    nonisolated private static func fetchAPI<T: Decodable>(path: String, completion: @escaping (Result<T, Error>) -> Void) {
        guard let url = URL(string: "https://stats.helloween2610.workers.dev" + path) else {
            completion(.failure(URLError(.badURL)))
            return
        }

        var request = URLRequest(url: url, timeoutInterval: 12)
        request.setValue("Bearer read_4bME54OBq-6uTgVOi81e9c6WHZNcM1rN", forHTTPHeaderField: "Authorization")
        URLSession.shared.dataTask(with: request) { data, response, error in
            if let error {
                completion(.failure(error))
                return
            }
            if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                completion(.failure(URLError(.badServerResponse)))
                return
            }
            guard let data else {
                completion(.failure(URLError(.badServerResponse)))
                return
            }
            do {
                completion(.success(try JSONDecoder().decode(T.self, from: data)))
            } catch {
                completion(.failure(error))
            }
        }.resume()
    }

    private func loadFavorites() {
        let defaults = UserDefaults.standard
        let current = defaults.array(forKey: favoritesKey) as? [NSNumber] ?? []
        let legacy = defaults.array(forKey: legacyFavoritesKey) as? [NSNumber] ?? []
        let legacyDefaults = defaults.array(forKey: legacyDefaultFavoritesKey) as? [NSNumber] ?? []
        favoriteIDs = Set((current + legacy + legacyDefaults).map { $0.uint64Value })
        let currentExcluded = defaults.array(forKey: excludedFavoritesKey) as? [NSNumber] ?? []
        let legacyExcluded = defaults.array(forKey: legacyExcludedFavoritesKey) as? [NSNumber] ?? []
        excludedFavoriteIDs = Set((currentExcluded + legacyExcluded).map { $0.uint64Value })
        favoriteIDs.subtract(excludedFavoriteIDs)
        saveFavorites()
    }

    private func saveFavorites() {
        let defaults = UserDefaults.standard
        defaults.set(favoriteIDs.map(NSNumber.init(value:)), forKey: favoritesKey)
        defaults.set(excludedFavoriteIDs.map(NSNumber.init(value:)), forKey: excludedFavoritesKey)
        defaults.removeObject(forKey: legacyFavoritesKey)
        defaults.removeObject(forKey: legacyDefaultFavoritesKey)
        defaults.removeObject(forKey: legacyExcludedFavoritesKey)
    }

    // MediaPlayer may return nil for its nonnull dateAdded getter while a
    // catalog song is being added. Read the nullable property bag so Swift uses
    // a conditional bridge; missing evidence must stay nil, never Date().
    nonisolated private static func safeDateAdded(_ item: MPMediaItem?) -> Date? {
        item?.value(forProperty: MPMediaItemPropertyDateAdded) as? Date
    }

    private static func releaseYear(_ item: MPMediaItem?) -> String {
        guard let date = item?.releaseDate else { return "" }
        let year = Calendar.current.component(.year, from: date)
        return year > 0 ? String(year) : ""
    }
}

private extension String {
    var nonEmpty: String? {
        isEmpty ? nil : self
    }
}
