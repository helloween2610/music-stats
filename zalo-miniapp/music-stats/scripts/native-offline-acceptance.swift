import Foundation

func integer(_ value: Any?, _ fallback: Int) -> Int {
    if let value = value as? NSNumber { return value.intValue }
    if let value = value as? String, let parsed = Int(value) { return parsed }
    return fallback
}

func call(_ action: String, _ p: [String: Any]) -> Any {
    let store = CloudPlayStore.shared
    let asOf = p["asOf"] as? String ?? "2026-11-26"
    let lastfmFrom = p["lastfmFrom"] as? String ?? "2024-12-02"
    let limit = integer(p["limit"], 100)
    switch action {
    case "delta": return store.applyLocalDelta(p)
    case "snapshot-begin": return store.beginLocalSnapshot(p)
    case "snapshot-page":
        return store.stageLocalSnapshotPage(snapshotID: p["snapshotId"] as? String ?? "", entity: p["entity"] as? String ?? "", rows: p["rows"] as? [[String: Any]] ?? [])
    case "snapshot-finalize": return store.finalizeLocalSnapshot(p)
    case "readiness": return store.recordLocalReadiness(p)
    case "status":
        let status = store.status()
        let result: [String: Any] = [
            "tracks": status["tracks"] ?? 0, "plays": status["plays"] ?? 0,
            "observations": status["observations"] ?? 0, "syncCursor": status["syncCursor"] ?? 0,
            "schemaVersion": status["schemaVersion"] ?? "0",
            "manifestChecksum": status["manifestChecksum"] ?? "",
            "lastfmFrom": status["lastfmFrom"] ?? "",
            "rankingEngineVersion": status["rankingEngineVersion"] ?? "",
            "mirrorReady": status["mirrorReady"] ?? false, "rankReady": status["rankReady"] ?? false,
        ]
        return result
    case "summary": return store.localSummary(asOf: asOf, lastfmFrom: lastfmFrom)
    case "daily": return store.localDaily(asOf: asOf)
    case "overview": return store.localOverview(scope: p["scope"] as? String ?? "all", asOf: asOf, lastfmFrom: lastfmFrom, limit: limit)
    case "recent", "recent-api": return store.localRecentAPI(limit: limit)
    case "reconciliation": return store.localRecentAPI(limit: limit, pendingOnly: true)
    case "notifications": return store.localNotifications(limit: limit, before: p["before"] as? String)
    case "song-chart": return store.localSongChart(window: p["window"] as? String ?? "1m", asOf: asOf, limit: limit)
    case "artist-chart": return store.localArtistChart(window: p["window"] as? String ?? "1m", asOf: asOf, lastfmFrom: lastfmFrom, limit: limit)
    case "period-history": return store.localPeriodHistory(scope: p["scope"] as? String ?? "", asOf: asOf, lastfmFrom: lastfmFrom, kind: p["kind"] as? String ?? "songs", sort: p["sort"] as? String ?? "hours", limit: limit)
    case "song-history": return store.localSongHistory(asOf: asOf, lastfmFrom: lastfmFrom, top: limit, months: integer(p["months"], 36))
    case "song-rank-history":
        let ids = (p["ids"] as? String ?? "").split(separator: ",").map(String.init)
        return store.localScopedSongHistory(trackIDs: ids, months: integer(p["months"], 60), asOf: asOf, lastfmFrom: lastfmFrom)
    case "song-detail": return store.localSongDetail(trackID: p["id"] as? String ?? "", asOf: asOf, lastfmFrom: lastfmFrom) ?? NSNull()
    case "artist-history": return store.localArtistHistory(asOf: asOf, lastfmFrom: lastfmFrom, months: integer(p["months"], 12), top: limit)
    case "artist-detail": return store.localArtistDetail(artist: p["artist"] as? String ?? "", asOf: asOf, lastfmFrom: lastfmFrom) ?? NSNull()
    case "album-history": return store.localAlbumHistory(asOf: asOf, lastfmFrom: lastfmFrom, artist: p["artist"] as? String ?? "", album: p["album"] as? String ?? "", months: integer(p["months"], 36))
    case "album-history-summary": return store.localAlbumHistorySummary(asOf: asOf, lastfmFrom: lastfmFrom, limit: limit)
    case "library-summary": return store.localLibrarySummary()
    case "unmatched", "library-unmatched": return store.localUnmatched(limit: limit, offset: integer(p["offset"], 0))
    case "library-generation": return store.localLibraryGeneration()
    case "library-metadata": return store.localLibraryMetadata(offset: integer(p["offset"], 0), limit: limit)
    case "song-ranking-setting":
        let setting: Any = store.localSongRankingSetting(trackID: p["trackId"] as? String ?? "") ?? NSNull()
        return ["setting": setting]
    case "setting": return store.localSetting(p["key"] as? String ?? "")
    case "playlist-projection-settings": return store.localPlaylistProjectionSettings()
    case "board": return store.localBoard(kind: p["kind"] as? String, limit: limit)
    case "star-up-inputs": return store.localStarUpInputs(asOf: asOf, lastfmFrom: lastfmFrom)
    case "ratings": return store.localRatings(asOf: asOf, lastfmFrom: lastfmFrom)
    case "artist-points": return store.localArtistPointsResponse(asOf: asOf, lastfmFrom: lastfmFrom)
    case "artists-alltime": return store.localArtistsAllTime(asOf: asOf, lastfmFrom: lastfmFrom, sort: p["sort"] as? String ?? "hours", limit: limit)
    case "artists-alltime-detail": return store.localArtistsAllTime(asOf: asOf, lastfmFrom: lastfmFrom, sort: p["sort"] as? String ?? "hours", limit: limit)
    case "artists-week": return store.localArtistsWeek(asOf: asOf, lastfmFrom: lastfmFrom, limit: limit)
    case "new-additions": return store.localNewAdditions(scope: p["scope"] as? String ?? String(asOf.prefix(7)), asOf: asOf, limit: limit)
    case "library-search": return store.localLibrarySearch(query: p["q"] as? String ?? "", lastfmFrom: lastfmFrom, limit: limit)
    case "title-rules": return store.localTitleRules()
    case "alltime": return ["rows": store.localAllTime(asOf: asOf, lastfmFrom: lastfmFrom, mode: p["mode"] as? String ?? "at", limit: limit)]
    case "artist-alltime": return ["rows": store.localArtistAllTime(asOf: asOf, lastfmFrom: lastfmFrom, limit: limit)]
    case "album-alltime": return ["rows": store.localAlbumAllTime(asOf: asOf, lastfmFrom: lastfmFrom, limit: limit)]
    case "release-years": return ["rows": store.localReleaseYears()]
    default: return ["error": "unsupported_action", "action": action]
    }
}

func elapsed(_ body: () -> Any) -> (Any, Double) {
    let start = DispatchTime.now().uptimeNanoseconds
    let value = body()
    return (value, Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000)
}

guard CommandLine.arguments.count > 1,
      let data = CommandLine.arguments[1].data(using: .utf8),
      let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let action = request["action"] as? String else { exit(2) }
let params = request["params"] as? [String: Any] ?? [:]
let (first, firstMs) = elapsed { call(action, params) }
let measureTwice = request["measureTwice"] as? Bool ?? true
let (warm, warmMs) = measureTwice ? elapsed { call(action, params) } : (first, firstMs)
let firstData = try! JSONSerialization.data(withJSONObject: first, options: [.sortedKeys])
let warmData = try! JSONSerialization.data(withJSONObject: warm, options: [.sortedKeys])
let output: [String: Any] = [
    "action": action, "firstMs": firstMs, "warmMs": warmMs,
    "stable": firstData == warmData, "value": warm,
]
let encoded = try! JSONSerialization.data(withJSONObject: output, options: [.sortedKeys])
FileHandle.standardOutput.write(encoded)
