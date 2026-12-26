import Foundation

protocol PlaylistRosterDatabase: AnyObject {
    func saveLocalPlaylistRoster(_ data: Data) -> [String: Any]
    func localPlaylistRosterMetadata() -> [String: Any]
    func localPlaylistRosterChunk(offset: Int, maximumBytes: Int) -> [String: Any]
}

extension PlaylistRosterDatabase {
    /// Test/legacy adapters can derive metadata from the first bounded chunk.
    /// CloudPlayStore overrides this with a payload-free SQLite query.
    func localPlaylistRosterMetadata() -> [String: Any] {
        var value = localPlaylistRosterChunk(offset: 0, maximumBytes: 1)
        value.removeValue(forKey: "dataBase64")
        return value
    }
}

/// Fixed-path, chunk-safe storage for the complete device playlist roster.
/// No caller-controlled path ever crosses the native bridge.
final class PlaylistRosterStore {
    static let generation = "same-device-complete-v1"
    static let maximumBytes = 8 * 1024 * 1024
    static let maximumChunkBytes = 36 * 1024

    private struct Upload {
        let id: String
        let expectedBytes: Int
        var receivedBytes: Int
        var nextIndex: Int
        let handle: FileHandle
    }

    private let fileManager: FileManager
    private let rootURL: URL
    private let database: PlaylistRosterDatabase
    private var upload: Upload?

    init(database: PlaylistRosterDatabase, rootURL: URL? = nil, fileManager: FileManager = .default) {
        self.database = database
        self.fileManager = fileManager
        if let rootURL {
            self.rootURL = rootURL
        } else {
            let documents = fileManager.urls(for: .documentDirectory, in: .userDomainMask).first!
            self.rootURL = documents.appendingPathComponent("music-stats", isDirectory: true)
        }
    }

    private var rosterURL: URL { rootURL.appendingPathComponent("playlist-device-roster-v2.json") }
    private var temporaryURL: URL { rootURL.appendingPathComponent("playlist-device-roster-v2.json.tmp") }
    private var backupURL: URL { rootURL.appendingPathComponent("playlist-device-roster-v2.json.bak") }
    private var statusURL: URL { rootURL.appendingPathComponent("playlist-device-roster-v2.status.json") }

    private func prepareDirectory() throws {
        try fileManager.createDirectory(at: rootURL, withIntermediateDirectories: true)
    }

    func beginWrite(expectedBytes: Int) throws -> [String: Any] {
        guard expectedBytes > 0, expectedBytes <= Self.maximumBytes else {
            throw NSError(domain: "PlaylistRosterStore", code: 1, userInfo: [NSLocalizedDescriptionKey: "invalid roster size"])
        }
        try prepareDirectory()
        try? upload?.handle.close()
        upload = nil
        try? fileManager.removeItem(at: temporaryURL)
        guard fileManager.createFile(atPath: temporaryURL.path, contents: nil) else {
            throw NSError(domain: "PlaylistRosterStore", code: 2, userInfo: [NSLocalizedDescriptionKey: "cannot create roster temporary file"])
        }
        let id = UUID().uuidString
        upload = Upload(id: id, expectedBytes: expectedBytes, receivedBytes: 0, nextIndex: 0,
                        handle: try FileHandle(forWritingTo: temporaryURL))
        return ["uploadId": id, "maximumChunkBytes": Self.maximumChunkBytes]
    }

    func appendChunk(uploadID: String, index: Int, base64: String) throws -> [String: Any] {
        guard var current = upload, current.id == uploadID, current.nextIndex == index,
              let data = Data(base64Encoded: base64), !data.isEmpty,
              data.count <= Self.maximumChunkBytes,
              current.receivedBytes + data.count <= current.expectedBytes else {
            throw NSError(domain: "PlaylistRosterStore", code: 3, userInfo: [NSLocalizedDescriptionKey: "invalid roster chunk"])
        }
        try current.handle.write(contentsOf: data)
        current.receivedBytes += data.count
        current.nextIndex += 1
        upload = current
        return ["receivedBytes": current.receivedBytes, "nextIndex": current.nextIndex]
    }

    func commitWrite(uploadID: String) throws -> [String: Any] {
        guard let current = upload, current.id == uploadID,
              current.receivedBytes == current.expectedBytes else {
            throw NSError(domain: "PlaylistRosterStore", code: 4, userInfo: [NSLocalizedDescriptionKey: "incomplete roster upload"])
        }
        try current.handle.synchronize()
        try current.handle.close()
        upload = nil
        let data = try Data(contentsOf: temporaryURL, options: [.mappedIfSafe])
        guard validRoster(data) else {
            try? fileManager.removeItem(at: temporaryURL)
            throw NSError(domain: "PlaylistRosterStore", code: 5, userInfo: [NSLocalizedDescriptionKey: "invalid roster schema"])
        }

        let saved = database.saveLocalPlaylistRoster(data)
        try? fileManager.removeItem(at: temporaryURL)
        guard saved["ok"] as? Bool == true else {
            throw NSError(domain: "PlaylistRosterStore", code: 10, userInfo: [NSLocalizedDescriptionKey: "playlist roster SQLite write failed"])
        }
        return saved
    }

    func abortWrite(uploadID: String?) {
        guard uploadID == nil || upload?.id == uploadID else { return }
        try? upload?.handle.close()
        upload = nil
        try? fileManager.removeItem(at: temporaryURL)
    }

    func readChunk(offset: Int) throws -> [String: Any] {
        guard offset >= 0 else {
            throw NSError(domain: "PlaylistRosterStore", code: 6, userInfo: [NSLocalizedDescriptionKey: "invalid roster offset"])
        }
        var stored = database.localPlaylistRosterChunk(offset: offset, maximumBytes: Self.maximumChunkBytes)
        if stored["found"] as? Bool == true { return stored }
        // One-time upgrade path for a verified build-204 file. The file is
        // never written again; after import SQLite is the sole authority.
        if offset == 0, let legacy = legacyRosterData() {
            let imported = database.saveLocalPlaylistRoster(legacy)
            if imported["ok"] as? Bool == true {
                stored = database.localPlaylistRosterChunk(offset: 0, maximumBytes: Self.maximumChunkBytes)
                if stored["found"] as? Bool == true { return stored }
            }
        }
        return stored
    }

    /// Cheap startup probe. A verified roster can be several megabytes; callers
    /// that only need to know whether durable storage is ready must not transfer
    /// and JSON-decode the complete membership graph.
    func status() -> [String: Any] {
        var stored = database.localPlaylistRosterMetadata()
        if stored["found"] as? Bool == true { return stored }
        // Preserve the one-time build-204 upgrade without making every later
        // launch pay for a full roster read.
        if let legacy = legacyRosterData() {
            let imported = database.saveLocalPlaylistRoster(legacy)
            if imported["ok"] as? Bool == true {
                stored = database.localPlaylistRosterMetadata()
            }
        }
        return stored
    }

    private func legacyRosterData() -> Data? {
        let selected: (URL, Data)? = [rosterURL, backupURL].compactMap { url in
            guard let data = try? Data(contentsOf: url, options: [.mappedIfSafe]), validRoster(data) else { return nil }
            return (url, data)
        }.first
        return selected?.1
    }

    func readDiagnostic() -> [String: Any] {
        guard let data = try? Data(contentsOf: statusURL),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              (object["version"] as? NSNumber)?.intValue == 1 else { return ["found": false] }
        return ["found": true, "value": object]
    }

    func writeDiagnostic(base64: String) throws -> [String: Any] {
        guard let data = Data(base64Encoded: base64), data.count <= 16 * 1024,
              let incoming = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw NSError(domain: "PlaylistRosterStore", code: 8, userInfo: [NSLocalizedDescriptionKey: "invalid roster diagnostic"])
        }
        let allowed: Set<String> = [
            "version", "at", "stage", "nativePlaylists", "candidatePlaylists", "exactMatches",
            "rawOverlap", "canonicalOverlap", "nameMatches", "contentPlaylistMatches",
            "contentIdentityOverlap", "contentIdentityCoverage", "branch", "accepted", "error",
        ]
        var value = incoming.filter { allowed.contains($0.key) && isSafeDiagnosticValue($0.value) }
        value["version"] = 1
        value["at"] = Int(Date().timeIntervalSince1970 * 1000)
        guard value["stage"] is String else {
            throw NSError(domain: "PlaylistRosterStore", code: 9, userInfo: [NSLocalizedDescriptionKey: "missing diagnostic stage"])
        }
        try prepareDirectory()
        let output = try JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
        try output.write(to: statusURL, options: [.atomic])
        return ["ok": true]
    }

    private func validRoster(_ data: Data) -> Bool {
        guard data.count > 0, data.count <= Self.maximumBytes,
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              (object["version"] as? NSNumber)?.intValue == 2,
              let savedAt = object["savedAt"] as? NSNumber, savedAt.doubleValue > 0,
              object["generation"] as? String == Self.generation,
              let snapshot = object["snapshot"] as? [String: Any],
              snapshot["source"] is String,
              snapshot["playlists"] is [Any],
              snapshot["tracks"] is [String: Any] else { return false }
        return true
    }

    private func isSafeDiagnosticValue(_ value: Any) -> Bool {
        if value is Bool || value is NSNumber { return true }
        guard let text = value as? String else { return false }
        return text.count <= 120 && !text.contains("\n")
    }
}
