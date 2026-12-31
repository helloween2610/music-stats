import Foundation
import Network

@MainActor
final class LocalMusicServer {
    private static let playlistRosterStore = PlaylistRosterStore(database: CloudPlayStore.shared)
    private let model: PebbleMusicBridge
    private var listener: NWListener?
    private var ready = false
    private var restartWorkItem: DispatchWorkItem?
    private let port: NWEndpoint.Port = 8765

    init(model: PebbleMusicBridge) {
        self.model = model
    }

    func start() {
        guard listener == nil else {
            if !ready {
                restart()
            }
            return
        }

        do {
            let listener = try NWListener(using: .tcp, on: port)
            listener.newConnectionHandler = { [weak self] connection in
                Task { @MainActor in
                    self?.handle(connection)
                }
            }
            listener.stateUpdateHandler = { [weak self, weak listener] state in
                Task { @MainActor in
                    guard let listener else { return }
                    self?.handleListenerState(state, for: listener)
                }
            }
            listener.start(queue: .main)
            self.listener = listener
        } catch {
            listener = nil
            ready = false
            scheduleRestart(after: 1)
        }
    }

    func restart() {
        restartWorkItem?.cancel()
        let oldListener = listener
        listener = nil
        ready = false
        oldListener?.cancel()
        start()
    }

    func stop() {
        restartWorkItem?.cancel()
        restartWorkItem = nil
        let oldListener = listener
        listener = nil
        ready = false
        oldListener?.cancel()
    }

    func ensureRunning() {
        if listener == nil || !ready {
            restart()
        }
    }

    private func handleListenerState(_ state: NWListener.State, for currentListener: NWListener) {
        guard listener === currentListener else { return }

        switch state {
        case .ready:
            restartWorkItem?.cancel()
            restartWorkItem = nil
            ready = true
        case .failed, .cancelled:
            self.listener = nil
            ready = false
            scheduleRestart(after: 1)
        case .waiting:
            ready = false
            scheduleRestart(after: 2)
        default:
            break
        }
    }

    private func scheduleRestart(after delay: TimeInterval) {
        restartWorkItem?.cancel()
        let item = DispatchWorkItem { [weak self] in
            Task { @MainActor in
                self?.ensureRunning()
            }
        }
        restartWorkItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: item)
    }

    private func handle(_ connection: NWConnection) {
        connection.start(queue: .main)
        connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, _, _ in
            guard let self else {
                connection.cancel()
                return
            }
            Task { @MainActor in
                let response = await self.response(for: data)
                self.send(response, on: connection)
            }
        }
    }

    private func response(for data: Data?) async -> HTTPResponse {
        guard let data, let request = String(data: data, encoding: .utf8) else {
            return .json(["error": "empty request"], status: 400)
        }

        let firstLine = request.components(separatedBy: "\r\n").first ?? ""
        let parts = firstLine.split(separator: " ")
        guard parts.count >= 2 else {
            return .json(["error": "bad request"], status: 400)
        }

        let method = parts.first.map(String.init) ?? "GET"
        let parsed = parsePath(String(parts[1]))
        return await response(path: parsed.path, query: parsed.query, method: method)
    }

    private func beginBonusIntent(_ raw: String?) -> (NativeBonusPlayIntent?, HTTPResponse?) {
        guard let raw else {
            model.clearQueueWideBonusIntentIfNeeded()
            return (nil, nil)
        }
        guard let intent = NativeBonusPlayIntent.decode(raw) else {
            return (nil, .json(["error": "bonus intent chưa hợp lệ"], status: 400))
        }
        guard CloudPlayStore.shared.stageBonusIntent(intent, device: "ios"),
              model.acceptBonusPlayIntent(intent) else {
            return (nil, .json(["error": "không lưu được bonus intent"], status: 500))
        }
        return (intent, nil)
    }

    private func finishBonusIntent(_ intent: NativeBonusPlayIntent?, succeeded: Bool, resolvedPersistentID: String? = nil) {
        guard let intent else { return }
        let identityMatches: Bool
        if intent.isQueueWide {
            identityMatches = resolvedPersistentID.map { intent.matches(persistentId: $0, trackId: nil) } ?? true
        } else {
            identityMatches = intent.persistentId.map { expected in
                resolvedPersistentID.map { expected.caseInsensitiveCompare($0) == .orderedSame } ?? false
            } ?? true
        }
        if succeeded && identityMatches {
            _ = model.acceptBonusPlayIntent(intent, selectedQueueIndex: model.bonusIntentSelectedQueueIndex())
        } else {
            model.cancelBonusPlayIntent(intent.intentId)
        }
    }

    // The in-app Capacitor bridge and local HTTP transport share command handling.
    func response(path: String, query: [String: String], method: String = "GET") async -> HTTPResponse {
        let parsed = (path: path, query: query)
        model.noteBridgeRequest(path: parsed.path)

        if method == "OPTIONS" {
            return .json(["ok": true])
        }

        if model.hasHeldQueue {
            let isReplacingPlayback =
                parsed.path == "/play" ||
                (["/album-action", "/queue-action", "/track-action"].contains(parsed.path) &&
                 !["next", "after"].contains(parsed.query["action"] ?? ""))
            if isReplacingPlayback {
                model.discardStopAfterQueue()
            } else if ["/album-action", "/queue-action", "/track-action", "/queue-play", "/queue-move", "/queue-remove", "/queue-clear-upcoming"].contains(parsed.path) {
                return .json(["error": "Queue đang được giữ trong Stats. Tắt Hết bài thì dừng hoặc bấm Phát để khôi phục trước."], status: 409)
            }
        }
        switch parsed.path {
        case "/status":
            return .codable(["nowPlaying": model.nowPlaying()])
        case "/open-library-music":
            let opened = await model.openLibraryMusic(
                persistentID: parsed.query["pid"], artist: parsed.query["artist"],
                title: parsed.query["title"], album: parsed.query["album"],
                offlineOnly: parsed.query["offlineOnly"] != "0"
            )
            return .json(["opened": opened])
        case "/sleep-mode":
            if let enabled = parsed.query["enabled"] {
                let rawMode = parsed.query["mode"] ?? "sleep"
                let mode = (rawMode == "read" || rawMode == "work") ? rawMode : "sleep"
                let expectedMode: String? = (mode == "read" || mode == "work") ? mode : nil
                if enabled == "0" { _ = SleepListeningMode.configure(enabled: false, queueCount: 0) }
                else if SleepListeningMode.current()?.mode != expectedMode || SleepListeningMode.current() == nil {
                    let queue = model.playerState(includeQueue: true).queue
                    let count = queue.count
                    guard count > 0 else { return .json(["error": "Không đọc được queue để bật chế độ."], status: 400) }
                    _ = SleepListeningMode.configure(enabled: true, queueCount: count, persistentIDs: queue.map { $0.id }, mode: mode)
                }
            }
            return .json(SleepListeningMode.response())
        case "/player-state":
            let state = model.playerState(includeQueue: parsed.query["queue"] != "0")
            return .codable(state, serverTiming: parsed.query["motion"] == "1" ? model.playerStateTiming : nil)
        case "/native-play-outbox":
            if parsed.query["action"] == "ack" {
                let ids = Set((parsed.query["ids"] ?? "").split(separator: ",").map(String.init))
                let intentIDs = Set((parsed.query["intentIds"] ?? "").split(separator: ",").map(String.init))
                return .json(["ok": true, "removed": model.acknowledgeNativeCompletedPlays(eventIDs: ids, intentIDs: intentIDs)])
            }
            return .json(model.nativeCompletedPlayOutbox())
        case "/ranking-refresh":
            model.refreshRankingBadgesNow()
            return .json(["ok": true])
        case "/native-play-refresh":
            model.refreshNativePlaysNow()
            return .json(["ok": true])
        case "/cloud-play":
            if parsed.query["action"] == "sync" {
                CloudPlayStore.shared.sync()
                return .json(CloudPlayStore.shared.status())
            }
            if parsed.query["action"] == "status" {
                return .json(CloudPlayStore.shared.status())
            }
            guard let eventID = parsed.query["eventId"],
                  let title = parsed.query["title"],
                  let artist = parsed.query["artist"],
                  let startedAt = parsed.query["startedAt"].flatMap(Int.init),
                  let completedAt = parsed.query["completedAt"].flatMap(Int.init) else {
                return .json(["error": "invalid cloud play"], status: 400)
            }
            let saved = CloudPlayStore.shared.save(CloudPlayEvent(
                eventId: eventID,
                persistentId: parsed.query["persistentId"],
                trackId: parsed.query["trackId"],
                title: title,
                artist: artist,
                album: parsed.query["album"],
                startedAt: startedAt,
                completedAt: completedAt,
                duration: parsed.query["duration"].flatMap(Int.init) ?? 0,
                device: parsed.query["device"] ?? "ios",
                intentId: parsed.query["intentId"],
                intentOrdinal: parsed.query["intentOrdinal"].flatMap(Int.init),
                startReason: parsed.query["startReason"],
                sourcePosition: parsed.query["sourcePosition"].flatMap(Int.init),
                sleepContext: SleepListeningContext.decode(parsed.query["sleepContext"])
            ))
            return .json(["ok": saved])
        case "/local-stats":
            let action = parsed.query["action"] ?? "status"
            if action == "bonus-command-sync" {
                guard let api = parsed.query["api"], let token = parsed.query["token"] else {
                    return .json(["error":"missing_sync_config"], status: 400)
                }
                return await withCheckedContinuation { continuation in
                    CloudPlayStore.shared.syncBonusCommands(apiBase: api, token: token) {
                        continuation.resume(returning: .json($0))
                    }
                }
            }
            if action == "playlist-preference-command-sync" {
                guard let api = parsed.query["api"], let token = parsed.query["token"] else {
                    return .json(["error":"missing_sync_config"], status: 400)
                }
                return await withCheckedContinuation { continuation in
                    CloudPlayStore.shared.syncPlaylistPreferenceCommands(apiBase: api, token: token) {
                        continuation.resume(returning: .json($0))
                    }
                }
            }
            if !action.hasPrefix("playlist-roster-") {
                return Self.localStatsResponse(query: parsed.query)
            }
            if action == "status" { return .json(CloudPlayStore.shared.status()) }
            if action == "recent" {
                return .json(["rows": CloudPlayStore.shared.localRecent(limit: parsed.query["limit"].flatMap(Int.init) ?? 100)])
            }
            if action == "recent-api" {
                return .json(CloudPlayStore.shared.localRecentAPI(limit: parsed.query["limit"].flatMap(Int.init) ?? 100))
            }
            if action == "reconciliation" {
                return .json(CloudPlayStore.shared.localRecentAPI(
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 0,
                    pendingOnly: true
                ))
            }
            if action == "notifications" {
                return .json(CloudPlayStore.shared.localNotifications(
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 100,
                    before: parsed.query["before"]
                ))
            }
            if action == "summary" {
                return .json(CloudPlayStore.shared.localSummary(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02"
                ))
            }
            if action == "daily" {
                return .json(CloudPlayStore.shared.localDaily(asOf: parsed.query["asOf"] ?? "9999-12-31"))
            }
            if action == "overview" {
                return .json(CloudPlayStore.shared.localOverview(
                    scope: parsed.query["scope"] ?? "all",
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 25
                ))
            }
            if action == "song-chart" {
                return .json(CloudPlayStore.shared.localSongChart(
                    window: parsed.query["window"] ?? "1m",
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 50
                ))
            }
            if action == "artist-chart" {
                return .json(CloudPlayStore.shared.localArtistChart(
                    window: parsed.query["window"] ?? "1m",
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 50
                ))
            }
            if action == "period-history" {
                return .json(CloudPlayStore.shared.localPeriodHistory(
                    scope: parsed.query["scope"] ?? "",
                    asOf: parsed.query["asOf"] ?? "",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    kind: parsed.query["kind"] ?? "songs",
                    sort: parsed.query["sort"] ?? "hours",
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 5000
                ))
            }
            if action == "song-rank-history" {
                return .json(CloudPlayStore.shared.localScopedSongHistory(
                    trackIDs: (parsed.query["ids"] ?? "").split(separator: ",").map(String.init),
                    months: parsed.query["months"].flatMap(Int.init) ?? 60,
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02"
                ))
            }
            if action == "collection-streaks" {
                return .json(CloudPlayStore.shared.localCollectionStreaks(asOf: parsed.query["asOf"] ?? "9999-12-31", albums: parsed.query["kind"] == "albums"))
            }
            if action == "current-streaks" { return .json(CloudPlayStore.shared.localCurrentStreaks(asOf: parsed.query["asOf"] ?? "9999-12-31")) }
            if action == "song-streaks" {
                return .json(CloudPlayStore.shared.localSongStreaks(asOf: parsed.query["asOf"] ?? "9999-12-31"))
            }
            if action == "song-history" {
                return .json(CloudPlayStore.shared.localSongHistory(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    top: parsed.query["top"].flatMap(Int.init) ?? 100,
                    months: parsed.query["months"].flatMap(Int.init) ?? 36
                ))
            }
            if action == "song-detail" {
                if let detail = CloudPlayStore.shared.localSongDetail(
                    trackID: parsed.query["id"] ?? "",
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02"
                ) {
                    return .json(detail)
                }
                return .json(NSNull())
            }
            if action == "affinity-current" {
                return .json(CloudPlayStore.shared.localCurrentAffinity(
                    asOf: parsed.query["asOf"] ?? "9999-12-31"
                ))
            }
            if action == "affinity-alltime" {
                return .json(CloudPlayStore.shared.localAllTimeAffinity(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    erasJson: parsed.query["eras"]
                ))
            }
            if action == "affinity-history" {
                return .json(CloudPlayStore.shared.localAffinityHistory(
                    trackID: parsed.query["trackId"] ?? "",
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    erasJson: parsed.query["eras"]
                ))
            }
            if action == "lifecycle-data" {
                return .json(CloudPlayStore.shared.localLifecycleData(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    entityId: parsed.query["entityId"]
                ))
            }
            if action == "day-plays" {
                return .json(CloudPlayStore.shared.localDayPlays(date: parsed.query["date"] ?? ""))
            }
            if action == "range-plays" {
                return .json(CloudPlayStore.shared.localRangePlays(
                    from: parsed.query["from"] ?? "",
                    to: parsed.query["to"] ?? "",
                    asOf: parsed.query["asOf"] ?? "9999-12-31"
                ))
            }
            if action == "calendar-days" {
                return .json(CloudPlayStore.shared.localCalendarDays(
                    from: parsed.query["from"] ?? "",
                    to: parsed.query["to"] ?? "",
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    mode: parsed.query["mode"],
                    q: parsed.query["q"],
                    artist: parsed.query["artist"],
                    trackId: parsed.query["trackId"]
                ))
            }
            if action == "personal-records-data" {
                return .json(CloudPlayStore.shared.localPersonalRecordsData(
                    asOf: parsed.query["asOf"] ?? "9999-12-31"
                ))
            }
            if action == "bonus-dashboard-data" {
                return .json(CloudPlayStore.shared.localBonusDashboardData(
                    from: parsed.query["from"] ?? "",
                    to: parsed.query["to"] ?? "",
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    trackId: parsed.query["trackId"]
                ))
            }
            if action == "eras-input" {
                return .json(CloudPlayStore.shared.localErasInput(
                    asOf: parsed.query["asOf"] ?? "9999-12-31"
                ))
            }
            if action == "longevity-data" {
                return .json(CloudPlayStore.shared.localLongevityData(
                    asOf: parsed.query["asOf"] ?? "9999-12-31"
                ))
            }
            if action == "on-this-day" {
                let dates = (parsed.query["targetDates"] ?? "").split(separator: ",").map(String.init)
                return .json(CloudPlayStore.shared.localOnThisDay(
                    anchorDate: parsed.query["anchorDate"] ?? "",
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    targetDates: dates
                ))
            }
            if action == "on-this-month" {
                return .json(CloudPlayStore.shared.localOnThisMonth(
                    anchorYear: parsed.query["anchorYear"].flatMap(Int.init) ?? 2026,
                    month: parsed.query["month"].flatMap(Int.init) ?? 1,
                    asOf: parsed.query["asOf"] ?? "9999-12-31"
                ))
            }
            if action == "music-story-data" {
                return .json(CloudPlayStore.shared.localMusicStoryData(
                    from: parsed.query["from"] ?? "",
                    to: parsed.query["to"] ?? "",
                    compareFrom: parsed.query["compareFrom"] ?? "",
                    compareTo: parsed.query["compareTo"] ?? ""
                ))
            }
            if action == "simulator-input" {
                return .json(CloudPlayStore.shared.localSimulatorInput(
                    mode: parsed.query["mode"] ?? "at",
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02"
                ))
            }
            if action == "world-map" {
                return .json(CloudPlayStore.shared.localWorldMap(
                    from: parsed.query["from"],
                    to: parsed.query["to"]
                ))
            }
            if action == "track-hours" {
                return .json(CloudPlayStore.shared.localTrackHours(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02"
                ))
            }
            if action == "artist-history" {
                return .json(CloudPlayStore.shared.localArtistHistory(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    months: parsed.query["months"].flatMap(Int.init) ?? 12,
                    top: parsed.query["top"].flatMap(Int.init) ?? 50
                ))
            }
            if action == "artist-detail" {
                if let detail = CloudPlayStore.shared.localArtistDetail(
                    artist: parsed.query["artist"] ?? "",
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02"
                ) {
                    return .json(detail)
                }
                return .json(NSNull())
            }
            if action == "album-history" {
                return .json(CloudPlayStore.shared.localAlbumHistory(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    artist: parsed.query["artist"] ?? "",
                    album: parsed.query["album"] ?? "",
                    months: parsed.query["months"].flatMap(Int.init) ?? 36
                ))
            }
            if action == "album-history-summary" {
                return .json(CloudPlayStore.shared.localAlbumHistorySummary(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 500
                ))
            }
            if action == "library-generation" {
                return .json(CloudPlayStore.shared.localLibraryGeneration())
            }
            if action == "library-metadata" {
                return .json(CloudPlayStore.shared.localLibraryMetadata(
                    offset: parsed.query["offset"].flatMap(Int.init) ?? 0,
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 1_000
                ))
            }
            if action == "library-summary" {
                return .json(CloudPlayStore.shared.localLibrarySummary())
            }
            if action == "library-unmatched" {
                return .json(CloudPlayStore.shared.localUnmatched(
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 30,
                    offset: parsed.query["offset"].flatMap(Int.init) ?? 0
                ))
            }
            if action == "song-ranking-setting" {
                return .json(CloudPlayStore.shared.localSongRankingSetting(
                    trackID: parsed.query["trackId"] ?? ""
                ) ?? NSNull())
            }
            if action == "ratings" {
                return .json(CloudPlayStore.shared.localRatings(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02"
                ))
            }
            if action == "star-up-inputs" {
                return .json(CloudPlayStore.shared.localStarUpInputs(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02"
                ))
            }
            if action == "setting" {
                return .json(CloudPlayStore.shared.localSetting(parsed.query["key"] ?? ""))
            }
            if action == "playlist-projection-settings" {
                if let revision = parsed.query["knownRevision"] {
                    return .json(CloudPlayStore.shared.conditionalPlaylistProjectionSettings(knownRevision: revision))
                }
                return .json(CloudPlayStore.shared.localPlaylistProjectionSettings())
            }
            if action == "playlist-roster-status" {
                return .json(Self.playlistRosterStore.status())
            }
            if action == "playlist-roster-read" {
                do {
                    return .json(try Self.playlistRosterStore.readChunk(
                        offset: parsed.query["offset"].flatMap(Int.init) ?? 0
                    ))
                } catch { return .json(["error": error.localizedDescription], status: 400) }
            }
            if action == "playlist-roster-write-begin" {
                do {
                    return .json(try Self.playlistRosterStore.beginWrite(
                        expectedBytes: parsed.query["bytes"].flatMap(Int.init) ?? 0
                    ))
                } catch { return .json(["error": error.localizedDescription], status: 400) }
            }
            if action == "playlist-roster-write-chunk" {
                do {
                    return .json(try Self.playlistRosterStore.appendChunk(
                        uploadID: parsed.query["uploadId"] ?? "",
                        index: parsed.query["index"].flatMap(Int.init) ?? -1,
                        base64: parsed.query["dataBase64"] ?? ""
                    ))
                } catch { return .json(["error": error.localizedDescription], status: 400) }
            }
            if action == "playlist-roster-write-commit" {
                do {
                    return .json(try Self.playlistRosterStore.commitWrite(
                        uploadID: parsed.query["uploadId"] ?? ""
                    ))
                } catch { return .json(["error": error.localizedDescription], status: 400) }
            }
            if action == "playlist-roster-write-abort" {
                Self.playlistRosterStore.abortWrite(uploadID: parsed.query["uploadId"])
                return .json(["ok": true])
            }
            if action == "playlist-roster-diagnostic-read" {
                return .json(Self.playlistRosterStore.readDiagnostic())
            }
            if action == "playlist-roster-diagnostic-write" {
                do {
                    return .json(try Self.playlistRosterStore.writeDiagnostic(
                        base64: parsed.query["dataBase64"] ?? ""
                    ))
                } catch { return .json(["error": error.localizedDescription], status: 400) }
            }
            if action == "board" {
                return .json(CloudPlayStore.shared.localBoard(
                    kind: parsed.query["kind"].flatMap { $0.isEmpty ? nil : $0 },
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 20
                ))
            }
            if action == "artist-points" {
                return .json(CloudPlayStore.shared.localArtistPointsResponse(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02"
                ))
            }
            if action == "artists-alltime-detail" {
                return .json(CloudPlayStore.shared.localArtistsAllTime(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    sort: parsed.query["sort"] ?? "hours",
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 100
                ))
            }
            if action == "artists-week" {
                return .json(CloudPlayStore.shared.localArtistsWeek(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 10
                ))
            }
            if action == "new-additions" {
                return .json(CloudPlayStore.shared.localNewAdditions(
                    scope: parsed.query["scope"] ?? "",
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 25
                ))
            }
            if action == "library-search" {
                return .json(CloudPlayStore.shared.localLibrarySearch(
                    query: parsed.query["q"] ?? "",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 15
                ))
            }
            if action == "title-rules" { return .json(CloudPlayStore.shared.localTitleRules()) }
            if action == "alltime" {
                return .json(["rows": CloudPlayStore.shared.localAllTime(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    mode: parsed.query["mode"] ?? "at",
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 5000
                )])
            }
            if action == "artists-alltime" {
                return .json(["rows": CloudPlayStore.shared.localArtistAllTime(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 5000
                )])
            }
            if action == "albums-alltime" {
                return .json(["rows": CloudPlayStore.shared.localAlbumAllTime(
                    asOf: parsed.query["asOf"] ?? "9999-12-31",
                    lastfmFrom: parsed.query["lastfmFrom"] ?? "2024-12-02",
                    limit: parsed.query["limit"].flatMap(Int.init) ?? 5000
                )])
            }
            if action == "release-years" {
                return .json(["rows": CloudPlayStore.shared.localReleaseYears()])
            }
            guard let raw = parsed.query["payload"], let data = raw.data(using: .utf8),
                  let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                return .json(["error": "invalid local stats payload"], status: 400)
            }
            switch action {
            case "snapshot-begin": return .json(CloudPlayStore.shared.beginLocalSnapshot(payload))
            case "snapshot-page":
                guard let snapshotID = payload["snapshotId"] as? String,
                      let entity = payload["entity"] as? String,
                      let rows = payload["rows"] as? [[String: Any]] else {
                    return .json(["error": "invalid snapshot page"], status: 400)
                }
                return .json(CloudPlayStore.shared.stageLocalSnapshotPage(snapshotID: snapshotID, entity: entity, rows: rows))
            case "snapshot-finalize": return .json(CloudPlayStore.shared.finalizeLocalSnapshot(payload))
            case "delta": return .json(CloudPlayStore.shared.applyLocalDelta(payload))
            case "readiness": return .json(CloudPlayStore.shared.recordLocalReadiness(payload))
            default: return .json(["error": "unknown local stats action"], status: 400)
            }
        case "/widget-playlists":
            guard let payload = parsed.query["payload"], model.updateWidgetPlaylists(payload: payload) else {
                return .json(["error": "invalid widget playlists"], status: 400)
            }
            return .json(["ok": true])
        case "/widget-playlist-selection":
            return .json(["playlist": model.consumeWidgetPlaylistSelection()])
        case "/artwork":
            guard let persistentID = parsed.query["pid"].flatMap(PebbleMusicBridge.parsePersistentID),
                  let artwork = model.artworkData(
                    persistentID: persistentID,
                    size: CGFloat(min(720, max(64, parsed.query["size"].flatMap(Double.init) ?? 360)))
                  ) else {
                return .json(["error": "artwork not found"], status: 404)
            }
            return .binary(artwork, contentType: "image/jpeg")
        case "/all-playlists":
            return .codable(model.allPlaylists())
        case "/playlist-snapshot":
            guard let snapshot = await model.localPlaylistSnapshot(
                playlistID: parsed.query["playlist"].flatMap(PebbleMusicBridge.parsePersistentID),
                completeRefresh: parsed.query["complete"] == "1"
            ) else {
                return .json(["error": "Chưa đọc được cập nhật Apple Music. Đang giữ playlist đã lưu."], status: 409)
            }
            return .codable(snapshot)
        case "/tracks":
            guard let playlistID = parsed.query["playlist"].flatMap(PebbleMusicBridge.parsePersistentID) else {
                return .json(["error": "missing playlist"], status: 400)
            }
            return .codable(model.tracks(playlistID: playlistID))
        case "/play":
            guard let playlistID = parsed.query["playlist"].flatMap(PebbleMusicBridge.parsePersistentID) else {
                return .json(["error": "missing playlist"], status: 400)
            }
            let trackID = parsed.query["track"].flatMap(PebbleMusicBridge.parsePersistentID)
            let action = parsed.query["action"] ?? "play"
            let excludedIDs = Set(parsed.query["exclude"]?.split(separator: ",").compactMap { PebbleMusicBridge.parsePersistentID(String($0)) } ?? [])
            let (bonusIntent, bonusError) = beginBonusIntent(parsed.query["bonusIntent"])
            if let bonusError { return bonusError }
            let played = await model.play(playlistID: playlistID, trackID: trackID, trackArtist: parsed.query["artist"], trackTitle: parsed.query["title"], action: action, excludedPersistentIDs: excludedIDs, fullList: parsed.query["fullList"] == "1", randomStart: parsed.query["randomStart"] == "1", sessionMode: parsed.query["sessionMode"] ?? "", sleepCount: parsed.query["sleepCount"] == "5" ? 5 : 3, minutes: parsed.query["minutes"].flatMap(Double.init), oldestFirst: parsed.query["oldestFirst"] == "1", groupByGrouping: parsed.query["groupByGrouping"] != "0")
            var resolvedPersistentID = played ? model.resolvedPlaylistTrackPersistentID(
                playlistID: playlistID, trackID: trackID, artist: parsed.query["artist"],
                title: parsed.query["title"], excludedPersistentIDs: excludedIDs
            ) : nil
            if played && (parsed.query["oldestFirst"] == "1" || action == "shuffle" && parsed.query["randomStart"] == "1") {
                resolvedPersistentID = model.nowPlaying(refreshQueue: false).persistentID
            }
            finishBonusIntent(bonusIntent, succeeded: played, resolvedPersistentID: resolvedPersistentID)
            guard played else {
                return .json(["error": model.mediaAccessError(fallback: parsed.query["minutes"] != nil ? "Không tạo được hàng chờ giới hạn. Cần đủ thời lượng bài hát và số phút đủ cho bài đầu." : "Apple Music không tải được playlist để phát.")], status: 400)
            }
            if action == "play" || action == "shuffle" {
                model.beginPlaylistUsageSession(playlistID: playlistID)
            }
            var response: [String: Any] = ["ok": true, "action": action]
            if let bonusIntent { response["intentId"] = bonusIntent.intentId; response["intentStatus"] = "accepted" }
            if let persistentID = resolvedPersistentID {
                response["persistentID"] = persistentID
                if let numericID = PebbleMusicBridge.parsePersistentID(persistentID),
                   let lastPlayed = model.recordedPlayStart(persistentID: numericID) {
                    response["lastPlayed"] = lastPlayed
                }
            }
            return .json(response)
        case "/album-action":
            guard let album = parsed.query["album"]?.trimmingCharacters(in: .whitespacesAndNewlines), !album.isEmpty else {
                return .json(["error": "missing album"], status: 400)
            }
            let action = parsed.query["action"] ?? "play"
            let excludedIDs = Set(parsed.query["exclude"]?.split(separator: ",").compactMap { PebbleMusicBridge.parsePersistentID(String($0)) } ?? [])
            let (bonusIntent, bonusError) = beginBonusIntent(parsed.query["bonusIntent"])
            if let bonusError { return bonusError }
            let played = await model.playLibraryAlbum(
                artist: parsed.query["artist"],
                album: album,
                startPersistentID: parsed.query["track"].flatMap(PebbleMusicBridge.parsePersistentID),
                startTitle: parsed.query["title"],
                action: action,
                excludedPersistentIDs: excludedIDs,
                fullList: parsed.query["fullList"] == "1", randomStart: parsed.query["randomStart"] == "1", minutes: parsed.query["minutes"].flatMap(Double.init), oldestFirst: parsed.query["oldestFirst"] == "1", groupByGrouping: parsed.query["groupByGrouping"] != "0"
            )
            var resolvedPersistentID = played ? model.resolvedAlbumTrackPersistentID(
                artist: parsed.query["artist"], album: album,
                startPersistentID: parsed.query["track"].flatMap(PebbleMusicBridge.parsePersistentID),
                startTitle: parsed.query["title"], excludedPersistentIDs: excludedIDs
            ) : nil
            if played && (parsed.query["oldestFirst"] == "1" || action == "shuffle" && parsed.query["randomStart"] == "1") {
                resolvedPersistentID = model.nowPlaying(refreshQueue: false).persistentID
            }
            finishBonusIntent(bonusIntent, succeeded: played, resolvedPersistentID: resolvedPersistentID)
            guard played else {
                return .json(["error": model.mediaAccessError(fallback: parsed.query["minutes"] != nil ? "Không tạo được hàng chờ giới hạn. Cần đủ thời lượng bài hát và số phút đủ cho bài đầu." : "Không tìm thấy album này trong thư viện Apple Music.")], status: 400)
            }
            var playlistUsageSession = false
            if action == "play",
               let playlistID = parsed.query["sourcePlaylist"].flatMap(PebbleMusicBridge.parsePersistentID),
               let selectedID = resolvedPersistentID.flatMap(PebbleMusicBridge.parsePersistentID) {
                playlistUsageSession = model.beginPlaylistUsageSession(
                    playlistID: playlistID, selectedPersistentID: selectedID
                )
            }
            if (action == "play" || action == "shuffle") && !playlistUsageSession {
                model.endPlaylistUsageSession()
            }
            var response: [String: Any] = ["ok": true, "action": action, "playlistUsageSession": playlistUsageSession]
            if let bonusIntent { response["intentId"] = bonusIntent.intentId; response["intentStatus"] = "accepted" }
            if let persistentID = resolvedPersistentID {
                response["persistentID"] = persistentID
                if let numericID = PebbleMusicBridge.parsePersistentID(persistentID),
                   let lastPlayed = model.recordedPlayStart(persistentID: numericID) {
                    response["lastPlayed"] = lastPlayed
                }
            }
            return .json(response)
        case "/queue-action":
            let persistentIDs = (parsed.query["ids"] ?? "")
                .split(separator: ",")
                .compactMap { PebbleMusicBridge.parsePersistentID(String($0)) }
            let action = parsed.query["action"] ?? "play"
            guard !persistentIDs.isEmpty, persistentIDs.count <= 200 else {
                return .json(["error": "Hàng chờ chưa hợp lệ."], status: 400)
            }
            guard action == "play" || action == "shuffle" else {
                return .json(["error": "Thao tác hàng chờ chưa hợp lệ."], status: 400)
            }
            let (bonusIntent, bonusError) = beginBonusIntent(parsed.query["bonusIntent"])
            if let bonusError { return bonusError }
            let displayOrderIDs: [UInt64]? = parsed.query["displayOrder"]?.split(separator: ",").compactMap { PebbleMusicBridge.parsePersistentID(String($0)) }
            let queueTitle = parsed.query["title"].flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
            let playlistID = parsed.query["playlist"].flatMap(PebbleMusicBridge.parsePersistentID)
            let excludedIDs = Set((parsed.query["exclude"] ?? "").split(separator: ",").compactMap { PebbleMusicBridge.parsePersistentID(String($0)) })
            let played = await model.playLibraryQueue(persistentIDs: persistentIDs, action: action, readSession: parsed.query["sessionMode"] == "read", minutes: parsed.query["minutes"].flatMap(Double.init), oldestFirst: parsed.query["oldestFirst"] == "1", displayOrderIDs: displayOrderIDs?.isEmpty == false ? displayOrderIDs : nil, queueTitle: queueTitle, playlistID: playlistID, excludedPersistentIDs: excludedIDs)
            finishBonusIntent(
                bonusIntent, succeeded: played,
                resolvedPersistentID: persistentIDs.first.map { String(format: "%016llX", $0) }
            )
            guard played else {
                return .json(["error": model.mediaAccessError(fallback: parsed.query["minutes"] != nil ? "Không tạo được hàng chờ giới hạn. Cần đủ thời lượng bài hát và số phút đủ cho bài đầu." : "Không tìm thấy các bài này trong thư viện Apple Music.")], status: 400)
            }
            model.endPlaylistUsageSession()
            var response: [String: Any] = ["ok": true, "count": persistentIDs.count, "action": action]
            if parsed.query["oldestFirst"] == "1" { response["persistentID"] = model.nowPlaying(refreshQueue: false).persistentID }
            if let bonusIntent { response["intentId"] = bonusIntent.intentId; response["intentStatus"] = "accepted" }
            return .json(response)
        case "/queue-play":
            guard let index = parsed.query["index"].flatMap(Int.init), model.playManagedQueue(at: index) else {
                return .json(["error": "Không phát được bài này trong hàng chờ."], status: 400)
            }
            return .json(["ok": true])
        case "/queue-move":
            guard let from = parsed.query["from"].flatMap(Int.init),
                  let to = parsed.query["to"].flatMap(Int.init),
                  await model.moveManagedQueue(from: from, to: to) else {
                return .json(["error": "Không đổi được thứ tự hàng chờ."], status: 400)
            }
            return .json(["ok": true])
        case "/queue-remove":
            guard let index = parsed.query["index"].flatMap(Int.init), await model.removeManagedQueueItem(at: index) else {
                return .json(["error": "Không xóa được bài khỏi hàng chờ."], status: 400)
            }
            return .json(["ok": true])
        case "/queue-clear-upcoming":
            guard await model.clearManagedQueueUpcomingItems() else {
                return .json(["error": "Không xóa được các bài sắp tới khỏi hàng chờ."], status: 400)
            }
            return .json(["ok": true])
        case "/open-playlist":
            guard let playlistID = parsed.query["playlist"].flatMap(PebbleMusicBridge.parsePersistentID) else {
                return .json(["error": "missing playlist"], status: 400)
            }
            guard model.openPlaylist(playlistID: playlistID) else {
                return .json(["error": "Không mở được playlist này trong Apple Music."], status: 400)
            }
            return .json(["ok": true])
        case "/playlist-add-track":
            guard let playlistID = parsed.query["playlist"].flatMap(PebbleMusicBridge.parsePersistentID) else {
                return .json(["error": "Thiếu playlist đích."], status: 400)
            }
            return await model.addTrackToPlaylist(
                playlistID: playlistID,
                persistentID: parsed.query["pid"],
                storeID: parsed.query["sid"],
                artist: parsed.query["artist"],
                title: parsed.query["title"],
                album: parsed.query["album"]
            )
        case "/apple-artist":
            guard let artist = parsed.query["artist"]?.trimmingCharacters(in: .whitespacesAndNewlines), !artist.isEmpty, artist.count <= 300 else {
                return .json(["error": "Tên nghệ sĩ chưa hợp lệ."], status: 400)
            }
            return await appleArtistResponse(artist)
        case "/apple-search":
            guard let query = parsed.query["q"]?.trimmingCharacters(in: .whitespacesAndNewlines), query.count >= 2, query.count <= 200 else {
                return .json(["error": "Từ khóa Apple Music chưa hợp lệ."], status: 400)
            }
            return await appleSearchResponse(query)
        case "/apple-album-tracks":
            guard let artist = parsed.query["artist"]?.trimmingCharacters(in: .whitespacesAndNewlines), !artist.isEmpty, artist.count <= 300,
                  let title = parsed.query["title"]?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty, title.count <= 300,
                  let rawReleaseId = parsed.query["id"], rawReleaseId.range(of: #"^itunes:[a-z]{2}:\d+$"#, options: [.regularExpression, .caseInsensitive]) != nil else {
                return .json(["error": "Thông tin album chưa hợp lệ."], status: 400)
            }
            let releaseId = rawReleaseId.lowercased()
            let numericId = String(releaseId.split(separator: ":").last ?? "")
            return await appleAlbumTracksResponse(artist: artist, title: title, releaseId: releaseId, numericId: numericId)
        case "/track-action":
            let action = parsed.query["action"] ?? "play"
            let (bonusIntent, bonusError) = beginBonusIntent(parsed.query["bonusIntent"])
            if let bonusError { return bonusError }
            let played = await model.playLibraryTrack(
                persistentID: parsed.query["pid"],
                storeID: parsed.query["sid"],
                artist: parsed.query["artist"],
                title: parsed.query["title"],
                album: parsed.query["album"],
                action: action
            )
            let resolvedPersistentID = played ? model.resolvedLibraryTrackPersistentID(
                persistentID: parsed.query["pid"], artist: parsed.query["artist"],
                title: parsed.query["title"], album: parsed.query["album"]
            ) : nil
            finishBonusIntent(bonusIntent, succeeded: played, resolvedPersistentID: resolvedPersistentID)
            guard played else {
                return .json(["error": model.mediaAccessError(fallback: "Không tìm thấy bài này trong thư viện Apple Music.")], status: 400)
            }
            if action == "play" || action == "shuffle" {
                model.endPlaylistUsageSession()
            }
            var response: [String: Any] = ["ok": true, "action": action]
            if let bonusIntent { response["intentId"] = bonusIntent.intentId; response["intentStatus"] = "accepted" }
            if let persistentID = resolvedPersistentID {
                response["persistentID"] = persistentID
                if let numericID = PebbleMusicBridge.parsePersistentID(persistentID),
                   let lastPlayed = model.recordedPlayStart(persistentID: numericID) {
                    response["lastPlayed"] = lastPlayed
                }
            }
            return .json(response)
        case "/library-change-state":
            return .json(model.libraryChangeState())
        case "/library-local":
            return .codable(model.localLibrarySnapshot())
        case "/library-sync":
            guard let apiBase = parsed.query["api"], let token = parsed.query["token"] else {
                return .json(["error": "missing API config"], status: 400)
            }
            return await model.syncLibraryToStats(apiBase: apiBase, token: token)
        case "/library-add":
            return await model.addLibraryTrack(
                storeID: parsed.query["sid"],
                artist: parsed.query["artist"],
                title: parsed.query["title"],
                album: parsed.query["album"]
            )
        case "/library-add-current":
            return await model.addCurrentTrackToLibrary()
        case "/repeat-mode":
            if let mode = parsed.query["mode"], let enabled = parsed.query["enabled"] {
                return await model.configureRepeatMode(mode, enabled: enabled == "1")
            }
            return .json(model.repeatModeState())
        case "/control":
            guard let action = parsed.query["action"], await model.controlWithHeldQueue(action) else {
                return .json(["error": "bad action"], status: 400)
            }
            return .json(["ok": true])
        case "/seek":
            if let position = parsed.query["position"].flatMap(Double.init) {
                guard model.seek(to: position) else {
                    return .json(["error": "bad seek"], status: 400)
                }
                return .json(["ok": true])
            }
            let seconds = parsed.query["seconds"].flatMap(Double.init) ?? 15
            guard model.seekForward(seconds: seconds) else {
                return .json(["error": "bad seek"], status: 400)
            }
            return .json(["ok": true])
        case "/mark":
            let action = parsed.query["action"] ?? "save"
            guard model.markCurrentTrack(action: action) else {
                return .json(["error": "mark failed"], status: 400)
            }
            return .json(["ok": true])
        case "/marks":
            let action = parsed.query["action"] ?? "save"
            return .codable(model.markedTracks(action: action))
        case "/open-mark":
            let action = parsed.query["action"] ?? "save"
            guard let id = parsed.query["id"], model.openMarkedTrack(action: action, id: id) else {
                return .json(["error": "open failed"], status: 400)
            }
            return .json(["ok": true])
        case "/favorite":
            guard let playlistID = parsed.query["playlist"].flatMap(PebbleMusicBridge.parsePersistentID) else {
                return .json(["error": "missing playlist"], status: 400)
            }
            let enabled = parsed.query["enabled"] != "0"
            model.setFavorite(playlistID: playlistID, enabled: enabled)
            return .json(["ok": true])
        case "/restart":
            model.restartBridgeServer()
            return .json(["ok": true, "serverReady": ready])
        case "/health":
            return .json(model.health(serverReady: ready))
        default:
            return .json(["error": "not found"], status: 404)
        }
    }

    private func appleArtistResponse(_ artist: String) async -> HTTPResponse {
        let foldedArtist = appleSearchFold(artist)
        var unavailable = false

        for country in ["vn", "us"] {
            guard var components = URLComponents(string: "https://itunes.apple.com/search") else { continue }
            components.queryItems = [
                URLQueryItem(name: "term", value: artist),
                URLQueryItem(name: "country", value: country),
                URLQueryItem(name: "media", value: "music"),
                URLQueryItem(name: "entity", value: "album"),
                URLQueryItem(name: "limit", value: "200")
            ]
            guard let url = components.url else { continue }
            var request = URLRequest(url: url, timeoutInterval: 20)
            request.setValue("application/json", forHTTPHeaderField: "Accept")

            do {
                let (data, response) = try await URLSession.shared.data(for: request)
                guard (response as? HTTPURLResponse)?.statusCode == 200,
                      let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let rows = payload["results"] as? [[String: Any]] else {
                    unavailable = true
                    continue
                }

                let albums = rows.compactMap { row -> [String: Any]? in
                    guard let rowArtist = row["artistName"] as? String,
                          appleSearchFold(rowArtist) == foldedArtist else { return nil }
                    let id = String(describing: row["collectionId"] ?? "")
                    let title = (row["collectionName"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                    let rawURL = row["collectionViewUrl"] as? String ?? ""
                    let cover = (row["artworkUrl100"] as? String ?? "").replacingOccurrences(of: "100x100bb.", with: "600x600bb.")
                    guard id.range(of: #"^\d+$"#, options: .regularExpression) != nil,
                          !title.isEmpty,
                          let parsedURL = URL(string: rawURL),
                          parsedURL.scheme == "https",
                          parsedURL.host == "music.apple.com",
                          parsedURL.user == nil,
                          parsedURL.password == nil,
                          parsedURL.port == nil,
                          !cover.isEmpty else { return nil }

                    var album: [String: Any] = [
                        "id": "itunes:\(country):\(id)",
                        "title": title,
                        "artist": rowArtist,
                        "cover": cover,
                        "url": parsedURL.absoluteString
                    ]
                    if let releaseDate = row["releaseDate"] as? String,
                       let year = Int(releaseDate.prefix(4)), year >= 1000 {
                        album["year"] = year
                    }
                    if let date = row["releaseDate"] as? String {
                        album["releaseDate"] = String(date.prefix(10))
                    }
                    if let trackCount = row["trackCount"] as? NSNumber {
                        album["trackCount"] = trackCount.intValue
                    }
                    return album
                }

                let uniqueAlbums = Dictionary(grouping: albums, by: { String(describing: $0["id"] ?? "") })
                    .compactMap { $0.value.first }
                    .sorted {
                        let leftYear = ($0["year"] as? Int) ?? 0
                        let rightYear = ($1["year"] as? Int) ?? 0
                        if leftYear != rightYear { return leftYear > rightYear }
                        return String(describing: $0["title"] ?? "").localizedCaseInsensitiveCompare(String(describing: $1["title"] ?? "")) == .orderedAscending
                    }
                if !uniqueAlbums.isEmpty {
                    return .json(["status": "found", "artist": artist, "albums": uniqueAlbums])
                }
            } catch {
                unavailable = true
            }
        }

        return .json(["status": "search", "reason": unavailable ? "unavailable" : "not_found", "artist": artist, "albums": []])
    }

    private func appleSearchResponse(_ query: String) async -> HTTPResponse {
        var artists: [String: [String: Any]] = [:]
        var songs: [String: [String: Any]] = [:]
        var unavailable = false

        for country in ["vn", "us"] {
            if var components = URLComponents(string: "https://itunes.apple.com/search") {
                components.queryItems = [
                    URLQueryItem(name: "term", value: query), URLQueryItem(name: "country", value: country),
                    URLQueryItem(name: "media", value: "music"), URLQueryItem(name: "entity", value: "musicArtist"), URLQueryItem(name: "limit", value: "25")
                ]
                if let url = components.url {
                    do {
                        let (data, response) = try await URLSession.shared.data(from: url)
                        guard (response as? HTTPURLResponse)?.statusCode == 200,
                              let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                              let rows = payload["results"] as? [[String: Any]] else { unavailable = true; continue }
                        for row in rows {
                            let id = String(describing: row["artistId"] ?? ""), name = (row["artistName"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines), rawURL = row["artistLinkUrl"] as? String ?? ""
                            guard id.range(of: #"^\d+$"#, options: .regularExpression) != nil, !name.isEmpty,
                                  let parsedURL = URL(string: rawURL), parsedURL.scheme == "https", parsedURL.host == "music.apple.com" else { continue }
                            let genre = (row["primaryGenreName"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                            var artist: [String: Any] = ["id": id, "name": name, "url": parsedURL.absoluteString]
                            if !genre.isEmpty { artist["genre"] = genre }
                            artists[id] = artist
                        }
                    } catch { unavailable = true }
                }
            }
            if var components = URLComponents(string: "https://itunes.apple.com/search") {
                components.queryItems = [
                    URLQueryItem(name: "term", value: query), URLQueryItem(name: "country", value: country),
                    URLQueryItem(name: "media", value: "music"), URLQueryItem(name: "entity", value: "song"), URLQueryItem(name: "limit", value: "50")
                ]
                if let url = components.url {
                    do {
                        let (data, response) = try await URLSession.shared.data(from: url)
                        guard (response as? HTTPURLResponse)?.statusCode == 200,
                              let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                              let rows = payload["results"] as? [[String: Any]] else { unavailable = true; continue }
                        for row in rows {
                            let id = String(describing: row["trackId"] ?? ""), title = (row["trackName"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines), artist = (row["artistName"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines), album = (row["collectionName"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines), rawURL = row["trackViewUrl"] as? String ?? ""
                            guard id.range(of: #"^\d+$"#, options: .regularExpression) != nil, !title.isEmpty, !artist.isEmpty,
                                  let parsedURL = URL(string: rawURL), parsedURL.scheme == "https", parsedURL.host == "music.apple.com" else { continue }
                            var song: [String: Any] = ["id": id, "title": title, "artist": artist, "album": album, "url": parsedURL.absoluteString]
                            if let releaseDate = row["releaseDate"] as? String, let year = Int(releaseDate.prefix(4)), year >= 1000 { song["year"] = year }
                            songs[id] = song
                        }
                    } catch { unavailable = true }
                }
            }
            if !artists.isEmpty || !songs.isEmpty { break }
        }

        if artists.isEmpty && songs.isEmpty && unavailable { return .json(["error": "Apple Music không khả dụng."], status: 503) }
        return .json(["status": "found", "query": query, "artists": Array(Array(artists.values).prefix(25)), "songs": Array(Array(songs.values).prefix(50))])
    }

    private func appleAlbumTracksResponse(artist: String, title: String, releaseId: String, numericId: String) async -> HTTPResponse {
        let country = String(releaseId.dropFirst("itunes:".count).prefix(2))
        guard ["vn", "us"].contains(country) else {
            return .json(["status": "not_found", "tracks": []])
        }
        guard var components = URLComponents(string: "https://itunes.apple.com/lookup") else {
            return .json(["status": "not_found", "tracks": []])
        }
        components.queryItems = [
            URLQueryItem(name: "id", value: numericId),
            URLQueryItem(name: "country", value: country),
            URLQueryItem(name: "entity", value: "song"),
            URLQueryItem(name: "limit", value: "200")
        ]
        guard let url = components.url else {
            return .json(["status": "not_found", "tracks": []])
        }
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200,
                  let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rows = payload["results"] as? [[String: Any]] else {
                return .json(["status": "not_found", "tracks": []])
            }
            let collection = rows.first { row in
                row["wrapperType"] as? String == "collection"
                    && String(describing: row["collectionId"] ?? "") == numericId
                    && appleSearchFold(row["artistName"] as? String ?? "") == appleSearchFold(artist)
            }
            guard let collection else {
                return .json(["status": "not_found", "tracks": []])
            }
            let tracks = rows.compactMap { row -> [String: Any]? in
                guard row["wrapperType"] as? String == "track",
                      row["kind"] as? String == "song",
                      String(describing: row["collectionId"] ?? "") == numericId,
                      appleSearchFold(row["artistName"] as? String ?? "") == appleSearchFold(artist),
                      let id = row["trackId"], let trackTitle = row["trackName"] as? String, !trackTitle.isEmpty else { return nil }
                var track: [String: Any] = [
                    "id": String(describing: id),
                    "title": trackTitle,
                    "artist": row["artistName"] as? String ?? artist,
                    "disc": (row["discNumber"] as? NSNumber)?.intValue ?? 1,
                    "trackNumber": (row["trackNumber"] as? NSNumber)?.intValue ?? 1
                ]
                if let millis = (row["trackTimeMillis"] as? NSNumber)?.intValue {
                    track["duration_s"] = Int((Double(millis) / 1000.0).rounded())
                }
                if let releaseDate = row["releaseDate"] as? String, releaseDate.count >= 10 {
                    track["releaseDate"] = String(releaseDate.prefix(10))
                }
                return track
            }.sorted {
                let leftDisc = ($0["disc"] as? Int) ?? 1, rightDisc = ($1["disc"] as? Int) ?? 1
                let leftTrack = ($0["trackNumber"] as? Int) ?? 1, rightTrack = ($1["trackNumber"] as? Int) ?? 1
                return leftDisc != rightDisc ? leftDisc < rightDisc : leftTrack < rightTrack
            }
            guard !tracks.isEmpty else {
                return .json(["status": "not_found", "tracks": []])
            }
            let cover = (collection["artworkUrl100"] as? String ?? "")
                .replacingOccurrences(of: "100x100bb.", with: "600x600bb.")
            return .json([
                "status": "found",
                "tracks": tracks,
                "sourceUrl": (collection["collectionViewUrl"] as? String) ?? "https://music.apple.com/\(country)/album/\(numericId)",
                "cover": cover
            ])
        } catch {
            return .json(["status": "not_found", "reason": "unavailable", "tracks": []])
        }
    }

    private func appleSearchFold(_ value: String) -> String {
        value.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: .current)
            .unicodeScalars
            .filter { CharacterSet.alphanumerics.contains($0) }
            .map(String.init)
            .joined()
    }

    private func send(_ response: HTTPResponse, on connection: NWConnection) {
        connection.send(content: response.data, completion: .contentProcessed { _ in
            connection.cancel()
        })
    }

    private func parsePath(_ rawPath: String) -> (path: String, query: [String: String]) {
        // Browser URLSearchParams uses form encoding, where `+` means a space.
        // URLComponents does not apply that conversion to query item values.
        let formEncodedPath = rawPath.replacingOccurrences(of: "+", with: "%20")
        guard let components = URLComponents(string: formEncodedPath) else {
            return (rawPath, [:])
        }
        let query = Dictionary(uniqueKeysWithValues: (components.queryItems ?? []).compactMap { item in
            item.value.map { (item.name, $0) }
        })
        return (components.path, query)
    }
}

struct HTTPResponse {
    let data: Data
    let status: Int
    let body: Data

    static func codable<T: Encodable>(_ value: T, status: Int = 200, serverTiming: String? = nil) -> HTTPResponse {
        let body = (try? JSONEncoder().encode(value)) ?? Data("{}".utf8)
        return make(status: status, contentType: "application/json", body: body, serverTiming: serverTiming)
    }

    static func json(_ value: Any, status: Int = 200) -> HTTPResponse {
        // Local reads use a top-level JSON null to represent a missing row. Keep
        // fragments enabled so a sparse/catalog-only identity can never abort the
        // native bridge process while it is being serialized.
        let normalized = normalizedJSONValue(value)
        guard isSupportedJSONValue(normalized),
              let body = try? JSONSerialization.data(withJSONObject: normalized, options: [.fragmentsAllowed]) else {
            return make(
                status: 500,
                contentType: "application/json",
                body: Data(#"{"error":"Native bridge returned an invalid JSON value."}"#.utf8)
            )
        }
        return make(status: status, contentType: "application/json", body: body)
    }

    private static func normalizedJSONValue(_ value: Any) -> Any {
        let mirror = Mirror(reflecting: value)
        guard mirror.displayStyle == .optional else { return value }
        return mirror.children.first?.value ?? NSNull()
    }

    private static func isSupportedJSONValue(_ value: Any) -> Bool {
        if value is NSNull || value is String { return true }
        if let number = value as? NSNumber { return number.doubleValue.isFinite }
        return JSONSerialization.isValidJSONObject(value)
    }

    static func rawJSON(_ body: Data, status: Int = 200) -> HTTPResponse {
        make(status: status, contentType: "application/json", body: body)
    }

    static func binary(_ body: Data, contentType: String, status: Int = 200) -> HTTPResponse {
        make(status: status, contentType: contentType, body: body)
    }

    private static func make(status: Int, contentType: String, body: Data, serverTiming: String? = nil) -> HTTPResponse {
        let reason = status == 200 ? "OK" : "Error"
        let timingHeaders = serverTiming.map { ["Server-Timing: \($0)", "Access-Control-Expose-Headers: Server-Timing"] } ?? []
        let headers = ([
            "HTTP/1.1 \(status) \(reason)",
            "Content-Type: \(contentType)",
            "Content-Length: \(body.count)",
            "Cache-Control: no-store, max-age=0",
            "Connection: close",
            "Access-Control-Allow-Origin: *",
            "Access-Control-Allow-Methods: GET, POST, OPTIONS",
            "Access-Control-Allow-Headers: Content-Type, Authorization",
            "Access-Control-Allow-Private-Network: true",
            "Access-Control-Max-Age: 86400"
        ] + timingHeaders + [
            "",
            ""
        ]).joined(separator: "\r\n")
        var data = Data(headers.utf8)
        data.append(body)
        return HTTPResponse(data: data, status: status, body: body)
    }
}

extension LocalMusicServer {
    nonisolated static func localStatsResponse(query: [String: String]) -> HTTPResponse {
        let action = query["action"] ?? "status"
        if action == "status" { return .json(CloudPlayStore.shared.status()) }
        if action == "bonus-list" {
            return .json(CloudPlayStore.shared.localBonusList(
                from: query["from"].flatMap(Int.init), to: query["to"].flatMap(Int.init),
                limit: query["limit"].flatMap(Int.init) ?? 100
            ))
        }
        if action == "bonus-song", let trackID = query["trackId"], !trackID.isEmpty {
            return .json(CloudPlayStore.shared.localBonusSong(
                trackID: trackID, from: query["from"].flatMap(Int.init), to: query["to"].flatMap(Int.init)
            ))
        }
        if action == "bonus-settings" { return .json(CloudPlayStore.shared.localBonusSettings()) }
        if action == "playlist-preferences" { return .json(CloudPlayStore.shared.localPlaylistPreferences()) }
        if action == "playlist-preference-save", let commandID = query["commandId"],
           let name = query["playlistName"], let field = query["field"],
           let value = query["value"].flatMap(Int.init),
           let updatedAt = query["updatedAt"].flatMap(Int64.init), let deviceID = query["deviceId"] {
            return .json(CloudPlayStore.shared.enqueuePlaylistPreference(
                commandID: commandID, playlistID: query["playlistId"], playlistName: name,
                field: field, value: value != 0, updatedAt: updatedAt, deviceID: deviceID
            ))
        }
        if action == "bonus-outbox" {
            return .json(CloudPlayStore.shared.localBonusOutbox(limit: query["limit"].flatMap(Int.init) ?? 100))
        }
        if action == "bonus-outbox-ack", let cursor = query["cursor"].flatMap(Int.init) {
            return .json(CloudPlayStore.shared.acknowledgeBonusOutbox(
                intentIDs: (query["intentIds"] ?? "").split(separator: ",").map(String.init),
                commandIDs: (query["commandIds"] ?? "").split(separator: ",").map(String.init),
                cursor: cursor
            ))
        }
        if action == "bonus-setting-save", let rule = query["rule"],
           let enabled = query["enabled"].flatMap(Int.init), let commandID = query["commandId"] {
            return .json(CloudPlayStore.shared.enqueueBonusCommand(
                commandID: commandID, type: "setting", entityKey: rule,
                payload: ["rule_type": rule, "enabled": enabled == 0 ? 0 : 1]
            ))
        }
        if action == "bonus-revoke", let eventID = query["eventId"], let commandID = query["commandId"] {
            return .json(CloudPlayStore.shared.enqueueBonusCommand(
                commandID: commandID, type: "revoke", entityKey: eventID,
                payload: ["event_id": eventID]
            ))
        }
        if action == "recent" {
            return .json(["rows": CloudPlayStore.shared.localRecent(limit: query["limit"].flatMap(Int.init) ?? 100)])
        }
        if action == "recent-api" {
            return .json(CloudPlayStore.shared.localRecentAPI(limit: query["limit"].flatMap(Int.init) ?? 100))
        }
        if action == "reconciliation" {
            return .json(CloudPlayStore.shared.localRecentAPI(
                limit: query["limit"].flatMap(Int.init) ?? 0,
                pendingOnly: true
            ))
        }
        if action == "playlist-activity" { return .json(CloudPlayStore.shared.localPlaylistActivity()) }
        if action == "native-play-export-status" {
            return .json(CloudPlayStore.shared.nativePlayExportStatus(
                eventIDs: (query["ids"] ?? "").split(separator: ",").map(String.init)
            ))
        }
        if action == "native-play-export-reconcile", let cursor = query["manifestCursor"].flatMap(Int.init) {
            return .json(CloudPlayStore.shared.reconcileAcknowledgedNativeExports(manifestCursor: cursor))
        }
        if action == "notifications" {
            return .json(CloudPlayStore.shared.localNotifications(
                limit: query["limit"].flatMap(Int.init) ?? 100,
                before: query["before"]
            ))
        }
        if action == "summary" {
            return .json(CloudPlayStore.shared.localSummary(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02"
            ))
        }
        if action == "daily" {
            return .json(CloudPlayStore.shared.localDaily(asOf: query["asOf"] ?? "9999-12-31"))
        }
        if action == "overview" {
            return .json(CloudPlayStore.shared.localOverview(
                scope: query["scope"] ?? "all",
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                limit: query["limit"].flatMap(Int.init) ?? 25
            ))
        }
        if action == "song-chart" {
            return .json(CloudPlayStore.shared.localSongChart(
                window: query["window"] ?? "1m",
                asOf: query["asOf"] ?? "9999-12-31",
                limit: query["limit"].flatMap(Int.init) ?? 50
            ))
        }
        if action == "artist-chart" {
            return .json(CloudPlayStore.shared.localArtistChart(
                window: query["window"] ?? "1m",
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                limit: query["limit"].flatMap(Int.init) ?? 50
            ))
        }
        if action == "period-history" {
            return .json(CloudPlayStore.shared.localPeriodHistory(
                scope: query["scope"] ?? "",
                asOf: query["asOf"] ?? "",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                kind: query["kind"] ?? "songs",
                sort: query["sort"] ?? "hours",
                limit: query["limit"].flatMap(Int.init) ?? 5000
            ))
        }
        if action == "song-rank-history" {
            return .json(CloudPlayStore.shared.localScopedSongHistory(
                trackIDs: (query["ids"] ?? "").split(separator: ",").map(String.init),
                months: query["months"].flatMap(Int.init) ?? 60,
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02"
            ))
        }
        if action == "collection-streaks" {
            return .json(CloudPlayStore.shared.localCollectionStreaks(asOf: query["asOf"] ?? "9999-12-31", albums: query["kind"] == "albums"))
        }
        if action == "current-streaks" { return .json(CloudPlayStore.shared.localCurrentStreaks(asOf: query["asOf"] ?? "9999-12-31")) }
        if action == "song-streaks" {
            return .json(CloudPlayStore.shared.localSongStreaks(asOf: query["asOf"] ?? "9999-12-31"))
        }
        if action == "song-history" {
            return .json(CloudPlayStore.shared.localSongHistory(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                top: query["top"].flatMap(Int.init) ?? 100,
                months: query["months"].flatMap(Int.init) ?? 36
            ))
        }
        if action == "song-detail" {
            if let detail = CloudPlayStore.shared.localSongDetail(
                trackID: query["id"] ?? "",
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02"
            ) {
                return .json(detail)
            }
            return .json(NSNull())
        }
        if action == "affinity-current" {
            return .json(CloudPlayStore.shared.localCurrentAffinity(
                asOf: query["asOf"] ?? "9999-12-31"
            ))
        }
        if action == "affinity-alltime" {
            return .json(CloudPlayStore.shared.localAllTimeAffinity(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                erasJson: query["eras"]
            ))
        }
        if action == "affinity-history" {
            return .json(CloudPlayStore.shared.localAffinityHistory(
                trackID: query["trackId"] ?? "",
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                erasJson: query["eras"]
            ))
        }
        if action == "lifecycle-data" {
            return .json(CloudPlayStore.shared.localLifecycleData(
                asOf: query["asOf"] ?? "9999-12-31",
                entityId: query["entityId"]
            ))
        }
        if action == "day-plays" {
            return .json(CloudPlayStore.shared.localDayPlays(date: query["date"] ?? ""))
        }
        if action == "range-plays" {
            return .json(CloudPlayStore.shared.localRangePlays(
                from: query["from"] ?? "",
                to: query["to"] ?? "",
                asOf: query["asOf"] ?? "9999-12-31"
            ))
        }
        if action == "calendar-days" {
            return .json(CloudPlayStore.shared.localCalendarDays(
                from: query["from"] ?? "",
                to: query["to"] ?? "",
                asOf: query["asOf"] ?? "9999-12-31",
                mode: query["mode"],
                q: query["q"],
                artist: query["artist"],
                trackId: query["trackId"]
            ))
        }
        if action == "personal-records-data" {
            return .json(CloudPlayStore.shared.localPersonalRecordsData(
                asOf: query["asOf"] ?? "9999-12-31"
            ))
        }
        if action == "bonus-dashboard-data" {
            return .json(CloudPlayStore.shared.localBonusDashboardData(
                from: query["from"] ?? "",
                to: query["to"] ?? "",
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                trackId: query["trackId"]
            ))
        }
        if action == "eras-input" {
            return .json(CloudPlayStore.shared.localErasInput(
                asOf: query["asOf"] ?? "9999-12-31"
            ))
        }
        if action == "longevity-data" {
            return .json(CloudPlayStore.shared.localLongevityData(
                asOf: query["asOf"] ?? "9999-12-31"
            ))
        }
        if action == "on-this-day" {
            let dates = (query["targetDates"] ?? "").split(separator: ",").map(String.init)
            return .json(CloudPlayStore.shared.localOnThisDay(
                anchorDate: query["anchorDate"] ?? "",
                asOf: query["asOf"] ?? "9999-12-31",
                targetDates: dates
            ))
        }
        if action == "on-this-month" {
            return .json(CloudPlayStore.shared.localOnThisMonth(
                anchorYear: query["anchorYear"].flatMap(Int.init) ?? 2026,
                month: query["month"].flatMap(Int.init) ?? 1,
                asOf: query["asOf"] ?? "9999-12-31"
            ))
        }
        if action == "music-story-data" {
            return .json(CloudPlayStore.shared.localMusicStoryData(
                from: query["from"] ?? "",
                to: query["to"] ?? "",
                compareFrom: query["compareFrom"] ?? "",
                compareTo: query["compareTo"] ?? ""
            ))
        }
        if action == "simulator-input" {
            return .json(CloudPlayStore.shared.localSimulatorInput(
                mode: query["mode"] ?? "at",
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02"
            ))
        }
        if action == "world-map" {
            return .json(CloudPlayStore.shared.localWorldMap(
                from: query["from"],
                to: query["to"]
            ))
        }
        if action == "track-hours" {
            return .json(CloudPlayStore.shared.localTrackHours(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02"
            ))
        }
        if action == "artist-history" {
            return .json(CloudPlayStore.shared.localArtistHistory(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                months: query["months"].flatMap(Int.init) ?? 12,
                top: query["top"].flatMap(Int.init) ?? 50
            ))
        }
        if action == "artist-detail" {
            if let detail = CloudPlayStore.shared.localArtistDetail(
                artist: query["artist"] ?? "",
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02"
            ) {
                return .json(detail)
            }
            return .json(NSNull())
        }
        if action == "album-history" {
            return .json(CloudPlayStore.shared.localAlbumHistory(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                artist: query["artist"] ?? "",
                album: query["album"] ?? "",
                months: query["months"].flatMap(Int.init) ?? 36
            ))
        }
        if action == "album-history-summary" {
            return .json(CloudPlayStore.shared.localAlbumHistorySummary(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                limit: query["limit"].flatMap(Int.init) ?? 500
            ))
        }
        if action == "library-generation" {
            return .json(CloudPlayStore.shared.localLibraryGeneration())
        }
        if action == "library-metadata" {
            return .json(CloudPlayStore.shared.localLibraryMetadata(
                offset: query["offset"].flatMap(Int.init) ?? 0,
                limit: query["limit"].flatMap(Int.init) ?? 1_000
            ))
        }
        if action == "library-summary" {
            return .json(CloudPlayStore.shared.localLibrarySummary())
        }
        if action == "library-unmatched" {
            return .json(CloudPlayStore.shared.localUnmatched(
                limit: query["limit"].flatMap(Int.init) ?? 30,
                offset: query["offset"].flatMap(Int.init) ?? 0
            ))
        }
        if action == "song-ranking-setting" {
            return .json(CloudPlayStore.shared.localSongRankingSetting(
                trackID: query["trackId"] ?? ""
            ) ?? NSNull())
        }
        if action == "ratings" {
            return .json(CloudPlayStore.shared.localRatings(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02"
            ))
        }
        if action == "star-up-inputs" {
            return .json(CloudPlayStore.shared.localStarUpInputs(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02"
            ))
        }
        if action == "setting" {
            return .json(CloudPlayStore.shared.localSetting(query["key"] ?? ""))
        }
        if action == "playlist-projection-settings" {
            if let revision = query["knownRevision"] {
                return .json(CloudPlayStore.shared.conditionalPlaylistProjectionSettings(knownRevision: revision))
            }
            return .json(CloudPlayStore.shared.localPlaylistProjectionSettings())
        }
        if action == "board" {
            return .json(CloudPlayStore.shared.localBoard(
                kind: query["kind"].flatMap { $0.isEmpty ? nil : $0 },
                limit: query["limit"].flatMap(Int.init) ?? 20
            ))
        }
        if action == "artist-points" {
            return .json(CloudPlayStore.shared.localArtistPointsResponse(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02"
            ))
        }
        if action == "artists-alltime-detail" {
            return .json(CloudPlayStore.shared.localArtistsAllTime(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                sort: query["sort"] ?? "hours",
                limit: query["limit"].flatMap(Int.init) ?? 100
            ))
        }
        if action == "artists-week" {
            return .json(CloudPlayStore.shared.localArtistsWeek(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                limit: query["limit"].flatMap(Int.init) ?? 10
            ))
        }
        if action == "new-additions" {
            return .json(CloudPlayStore.shared.localNewAdditions(
                scope: query["scope"] ?? "",
                asOf: query["asOf"] ?? "9999-12-31",
                limit: query["limit"].flatMap(Int.init) ?? 25
            ))
        }
        if action == "library-search" {
            return .json(CloudPlayStore.shared.localLibrarySearch(
                query: query["q"] ?? "",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                limit: query["limit"].flatMap(Int.init) ?? 15
            ))
        }
        if action == "title-rules" { return .json(CloudPlayStore.shared.localTitleRules()) }
        if action == "alltime" {
            return .json(["rows": CloudPlayStore.shared.localAllTime(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                mode: query["mode"] ?? "at",
                limit: query["limit"].flatMap(Int.init) ?? 5000
            )])
        }
        if action == "artists-alltime" {
            return .json(["rows": CloudPlayStore.shared.localArtistAllTime(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                limit: query["limit"].flatMap(Int.init) ?? 5000
            )])
        }
        if action == "albums-alltime" {
            return .json(["rows": CloudPlayStore.shared.localAlbumAllTime(
                asOf: query["asOf"] ?? "9999-12-31",
                lastfmFrom: query["lastfmFrom"] ?? "2024-12-02",
                limit: query["limit"].flatMap(Int.init) ?? 5000
            )])
        }
        if action == "release-years" {
            return .json(["rows": CloudPlayStore.shared.localReleaseYears()])
        }
        guard let raw = query["payload"], let data = raw.data(using: .utf8),
              let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return .json(["error": "invalid local stats payload"], status: 400)
        }
        switch action {
        case "snapshot-begin": return .json(CloudPlayStore.shared.beginLocalSnapshot(payload))
        case "snapshot-page":
            guard let snapshotID = payload["snapshotId"] as? String,
                  let entity = payload["entity"] as? String,
                  let rows = payload["rows"] as? [[String: Any]] else {
                return .json(["error": "invalid snapshot page"], status: 400)
            }
            return .json(CloudPlayStore.shared.stageLocalSnapshotPage(snapshotID: snapshotID, entity: entity, rows: rows))
        case "snapshot-finalize": return .json(CloudPlayStore.shared.finalizeLocalSnapshot(payload))
        case "delta": return .json(CloudPlayStore.shared.applyLocalDelta(payload))
        case "readiness": return .json(CloudPlayStore.shared.recordLocalReadiness(payload))
        default: return .json(["error": "unknown local stats action"], status: 400)
        }
    }
}
