import AVFoundation
import Accelerate
import CryptoKit
import Foundation
#if os(iOS)
import Security
import MediaPlayer
import UniformTypeIdentifiers
import UIKit
#else
import AppKit
import iTunesLibrary
#endif

final class NASWaveformStore: NSObject {
    static let shared = NASWaveformStore()

    private struct IndexedFile: Codable {
        let relativePath: String
        let searchKey: String
        let displayName: String
    }

    private struct LinkedTrack: Codable {
        let title: String
        let artist: String
        let album: String
        let relativePath: String
        let displayName: String
        let matchedAt: Double
    }

    private let bookmarkKey = "stats.nas-waveform.bookmark.v1"
    private let indexKey = "stats.nas-waveform.index.v1"
    private let cacheKey = "stats.nas-waveform.cache.v5-rms"
    private let legacyCacheKey = "stats.nas-waveform.cache.v3"
    private let linksKey = "stats.nas-waveform.links.v1"
    private let diagnosticKey = "stats.nas-waveform.diagnostic.v1"
    private let generationLock = NSLock()
    // Accessed only under generationLock. One compact packet for the active song.
    private var activeSpectrum: (url: URL, packet: PackedSpectrum)?
    private var lastGenerationMatch: (track: [String], bookmark: Data?, index: Data?, file: IndexedFile)?
    private var meterCacheScope = ""
    private var meterFiles: AudioMeterFileCache<Meter>?
    private func bindLegacyMeterScope() {
        guard UserDefaults.standard.data(forKey: "stats.audio-meter.v1") != nil,
              UserDefaults.standard.string(forKey: "stats.audio-meter.legacy-scope.v2") == nil else { return }
        let scope = SHA256.hash(data: bookmarkData() ?? Data()).map { String(format: "%02x", $0) }.joined()
        UserDefaults.standard.set(scope, forKey: "stats.audio-meter.legacy-scope.v2")
    }
    private func meterCache() -> AudioMeterFileCache<Meter> {
        bindLegacyMeterScope()
        let scope = SHA256.hash(data: bookmarkData() ?? Data()).map { String(format: "%02x", $0) }.joined()
        if meterFiles == nil || meterCacheScope != scope {
            let directory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("Stats/audio-meter-v2/" + scope, isDirectory: true)
            let legacyScope = UserDefaults.standard.string(forKey: "stats.audio-meter.legacy-scope.v2")
            let legacyKey = legacyScope == nil || legacyScope == scope ? "stats.audio-meter.v1" : "stats.audio-meter.no-legacy." + scope
            meterFiles = AudioMeterFileCache(directory: directory, legacyKey: legacyKey)
            meterCacheScope = scope
        }
        return meterFiles!
    }
    private var pickerCompletion: ((Result<[String: Any], Error>) -> Void)?

    private override init() {
        super.init()
        #if os(iOS)
        let defaults = UserDefaults.standard
        // Build 378 stored its remote inventory under the same keys as local folders.
        if defaults.object(forKey: "stats.vu.google-drive.v1") != nil {
            for key in [indexKey, linksKey, cacheKey, diagnosticKey, "stats.vu.drive-cache-scope", "stats.vu.google-drive.v1"] {
                defaults.removeObject(forKey: key)
            }
        }
        if !defaults.bool(forKey: "stats.vu.retired-credential-cleanup.v1") {
            let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                        kSecAttrService as String: "com.minlab.musicstats.vu-drive"]
            let status = SecItemDelete(query as CFDictionary)
            if status == errSecSuccess || status == errSecItemNotFound {
                defaults.set(true, forKey: "stats.vu.retired-credential-cleanup.v1")
            }
        }
        #endif
    }

    func configurationStatus() -> [String: Any] {
        let files = indexedFiles()
        return ["configured": bookmarkData() != nil, "fileCount": files.count]
    }

#if os(iOS)
    @MainActor func selectFolder(from viewController: UIViewController, completion: @escaping (Result<[String: Any], Error>) -> Void) {
        guard pickerCompletion == nil else {
            completion(.failure(NSError(domain: "NASWaveform", code: 1, userInfo: [NSLocalizedDescriptionKey: "Đang chọn thư mục nhạc."])))
            return
        }
        pickerCompletion = completion
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
        picker.delegate = self
        picker.allowsMultipleSelection = false
        picker.shouldShowFileExtensions = true
        viewController.present(picker, animated: true)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        pickerCompletion?(.failure(NSError(domain: "NASWaveform", code: 2, userInfo: [NSLocalizedDescriptionKey: "Đã hủy chọn thư mục."])))
        pickerCompletion = nil
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let url = urls.first else { documentPickerWasCancelled(controller); return }
        let completion = pickerCompletion
        pickerCompletion = nil
        DispatchQueue.global(qos: .utility).async { [weak self] in
            guard let self else { return }
            do {
                let accessed = url.startAccessingSecurityScopedResource()
                defer { if accessed { url.stopAccessingSecurityScopedResource() } }
                let bookmark = try url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil)
                self.bindLegacyMeterScope()
                UserDefaults.standard.set(bookmark, forKey: self.bookmarkKey)
                let files = try self.withFolder { folder in try self.buildIndex(folder: folder) }
                self.save(files, key: self.indexKey)
                self.removeStored(key: self.cacheKey)
                UserDefaults.standard.removeObject(forKey: self.legacyCacheKey)
                let links = self.rebuildLinks(files: files)
                self.save(links, key: self.linksKey)
                let payload: [String: Any] = ["configured": true, "fileCount": files.count, "linkedCount": links.count, "folder": url.lastPathComponent]
                DispatchQueue.main.async { completion?(.success(payload)) }
            } catch {
                DispatchQueue.main.async { completion?(.failure(error)) }
            }
        }
    }

#else
    func selectFolder() throws -> [String: Any] {
        var selected: URL?
        DispatchQueue.main.sync {
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.allowsMultipleSelection = false
            panel.prompt = "Chọn thư mục nhạc"
            NSApp.activate(ignoringOtherApps: true)
            if panel.runModal() == .OK { selected = panel.url }
        }
        guard let url = selected else { throw NSError(domain:"NASWaveform",code:2,userInfo:[NSLocalizedDescriptionKey:"Đã hủy chọn thư mục."]) }
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        let bookmark = try url.bookmarkData(options: [], includingResourceValuesForKeys:nil,relativeTo:nil)
        let files = try buildIndex(folder:url)
        let links = rebuildLinks(files:files)
        bindLegacyMeterScope()
        UserDefaults.standard.set(bookmark,forKey:bookmarkKey)
        save(files,key:indexKey);save(links,key:linksKey)
        UserDefaults.standard.removeObject(forKey:cacheKey)
        return ["configured":true,"fileCount":files.count,"linkedCount":links.count,"folder":url.lastPathComponent]
    }
#endif

    // Rescan the already authorized folder without reopening a modal picker.
    // Keep existing waveform/meter caches; renamed paths regenerate lazily.
    func reindexFolder() throws -> [String: Any] {
        let files = try withFolder { folder in try self.buildIndex(folder: folder) }
        let links = rebuildLinks(files: files)
        save(files, key: indexKey)
        save(links, key: linksKey)
        return ["configured": true, "fileCount": files.count, "linkedCount": links.count]
    }

    func match(title: String, artist: String, album: String) -> [String: Any] {
        guard bookmarkData() != nil else { return ["configured": false, "available": false] }
        if title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            var status = configurationStatus()
            status["available"] = false
            return status
        }
        guard let file = bestMatch(title: title, artist: artist, album: album) else {
            return ["configured": true, "available": false]
        }
        rememberLink(title: title, artist: artist, album: album, file: file)
        var result: [String: Any] = ["configured": true, "available": true, "file": file.displayName, "key": file.relativePath]
        if let bars = waveformCache()[file.relativePath] { result["bars"] = bars }
        return result
    }

    func generate(title: String, artist: String, album: String, includeMeter: Bool = false, includeSpectrum: Bool = false, spectrumAt: Double? = nil) throws -> [String: Any] {
        generationLock.lock()
        defer { generationLock.unlock() }
        recordDiagnostic(stage: "matching", file: "")
        let track = [title, artist, album]
        let bookmark = bookmarkData()
        let index = UserDefaults.standard.data(forKey: indexKey)
        let file: IndexedFile
        if let saved = lastGenerationMatch, saved.track == track, saved.bookmark == bookmark, saved.index == index {
            file = saved.file
        } else {
            guard let matched = bestMatch(title: title, artist: artist, album: album) else {
                recordDiagnostic(stage: "failed", file: "", detail: "Không tìm thấy file phù hợp")
                throw NSError(domain: "NASWaveform", code: 3, userInfo: [NSLocalizedDescriptionKey: "Không còn tìm thấy file nhạc phù hợp trên NAS."])
            }
            file = matched
            lastGenerationMatch = (track, bookmark, index, file)
            rememberLink(title: title, artist: artist, album: album, file: file)
        }
        // Waveform-only cache hits do not touch the meter cache or legacy blob.
        let savedMeter = includeMeter ? try meterCache().read(file.relativePath) : nil
        let spectrumURL = try spectrumCacheURL(file.relativePath)
        let packedURL = spectrumURL.deletingPathExtension().appendingPathExtension("packed")
        if includeSpectrum, let seconds = spectrumAt {
            let packet: PackedSpectrum?
            if activeSpectrum?.url == packedURL {
                packet = activeSpectrum?.packet
            } else {
                packet = (try? Data(contentsOf: packedURL)).flatMap { try? PropertyListDecoder().decode(PackedSpectrum.self, from: $0) }
            }
            if let packet, packet.valid, !includeMeter || savedMeter != nil {
                activeSpectrum = (packedURL, packet)
                return ["bars": [], "file": file.displayName, "cached": true, "meter": savedMeter?.json ?? [:], "spectrum": packet.window(seconds)]
            }
        }
        func spectrumResponse(_ data: AudioSpectrumData?) -> [String: Any] {
            guard let data else { return [:] }
            guard let seconds = spectrumAt else { return data.json }
            let packet = PackedSpectrum(data)
            activeSpectrum = (packedURL, packet)
            let encoder = PropertyListEncoder()
            encoder.outputFormat = .binary
            if let bytes = try? encoder.encode(packet) { try? bytes.write(to: packedURL, options: .atomic) }
            return packet.window(seconds)
        }
        let savedSpectrum = includeSpectrum ? (try? Data(contentsOf: spectrumURL)).flatMap { try? JSONDecoder().decode(AudioSpectrumData.self, from: $0) } : nil
        if let cached = waveformCache()[file.relativePath], (!includeMeter || savedMeter != nil) && (!includeSpectrum || savedSpectrum != nil) {
            recordDiagnostic(stage: "cached", file: file.relativePath)
            return ["bars": cached, "file": file.displayName, "cached": true, "meter": savedMeter?.json ?? [:], "spectrum": spectrumResponse(savedSpectrum)]
        }
        let analysis: Analysis
        do {
            recordDiagnostic(stage: "copying", file: file.relativePath)
            analysis = try withFolder { folder in
                try Self.readProviderWaveform(url: folder.appendingPathComponent(file.relativePath), count: 384, includeMeter: true, includeSpectrum: includeSpectrum) { stage, detail in
                    self.recordDiagnostic(stage: stage, file: file.relativePath, detail: detail)
                }
            }
        } catch {
            recordDiagnostic(stage: "failed", file: file.relativePath, detail: error.localizedDescription)
            throw error
        }
        if spectrumAt == nil, let spectrum = analysis.spectrum { try JSONEncoder().encode(spectrum).write(to: spectrumURL, options: .atomic) }
        let bars = analysis.bars
        // PCM is already being decoded for waveform. Accumulate the cheap
        // 50ms RMS/peak bins in that same pass; do not re-copy/re-decode the
        // entire audio file when VU is opened afterward. FFT stays opt-in.
        try meterCache().write(analysis.meter, key: file.relativePath)
        var cache = waveformCache()
        cache[file.relativePath] = bars
        save(cache, key: cacheKey)
        recordDiagnostic(stage: "cached", file: file.relativePath, detail: "\(bars.count) điểm")
        return ["bars": bars, "file": file.displayName, "cached": false, "meter": includeMeter ? analysis.meter.json : [:], "spectrum": spectrumResponse(analysis.spectrum)]
    }

    func energyMap() -> [String: Any] {
        let cache = waveformCache()
        var energies: [String: Double] = [:]
        for link in linkedTracks() {
            guard let bars = cache[link.relativePath], !bars.isEmpty else { continue }
            let avg = Double(bars.reduce(0, +)) / Double(bars.count)
            let normalized = avg > 1.0 ? min(1.0, avg / 100.0) : avg
            let key = "\(link.artist.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())\u{1f}\(link.title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())"
            energies[key] = (normalized * 1000).rounded() / 1000
        }
        return ["energies": energies, "count": energies.count]
    }

    func links(cachedOnly: Bool = false) -> [String: Any] {
        // Re-evaluate persisted links with the current matcher/library on demand.
        // This reads the saved filename index, not NAS audio or the waveform cache.
        if !cachedOnly { save(rebuildLinks(files: indexedFiles()), key: linksKey) }
        // File badges need membership only, not waveform buffers or a library rescan.
        let cache = cachedOnly ? [:] : waveformCache()
        let rows: [[String: Any]] = linkedTracks()
            .sorted { $0.matchedAt > $1.matchedAt }
            .map { link in
                [
                    "title": link.title,
                    "artist": link.artist,
                    "album": link.album,
                    "file": link.displayName,
                    "path": link.relativePath,
                    "matchedAt": link.matchedAt,
                    "generated": cache[link.relativePath] != nil
                ]
            }
        let matchedPaths = Set(linkedTracks().map { $0.relativePath })
        let unmatched = indexedFiles().filter { !matchedPaths.contains($0.relativePath) }
            .sorted { $0.relativePath.localizedStandardCompare($1.relativePath) == .orderedAscending }
            .map { ["file": $0.displayName, "path": $0.relativePath] }
        return ["links": rows, "count": rows.count, "unmatched": unmatched, "unmatchedCount": unmatched.count]
    }

    private func bookmarkData() -> Data? { UserDefaults.standard.data(forKey: bookmarkKey) }

    private func withFolder<T>(_ body: (URL) throws -> T) throws -> T {
        guard let data = bookmarkData() else {
            throw NSError(domain: "NASWaveform", code: 4, userInfo: [NSLocalizedDescriptionKey: "Chưa chọn thư mục nhạc trên NAS."])
        }
        var stale = false
        let url = try URL(resolvingBookmarkData: data, options: [.withoutUI], relativeTo: nil, bookmarkDataIsStale: &stale)
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        if stale {
            let renewed = try url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil)
            UserDefaults.standard.set(renewed, forKey: bookmarkKey)
        }
        return try body(url)
    }

    private func buildIndex(folder: URL) throws -> [IndexedFile] {
        let keys: [URLResourceKey] = [.isRegularFileKey, .nameKey]
        guard let enumerator = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { return [] }
        var files: [IndexedFile] = []
        for case let url as URL in enumerator {
            let ext = url.pathExtension.lowercased()
            guard ["aif", "aiff", "aifc", "flac", "mp3", "wav", "wave"].contains(ext), (try? url.resourceValues(forKeys: Set(keys)).isRegularFile) == true else { continue }
            let relative = String(url.path.dropFirst(folder.path.count)).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            files.append(IndexedFile(relativePath: relative, searchKey: Self.normalized(relative.replacingOccurrences(of: "/", with: " ")), displayName: url.lastPathComponent))
        }
        return files.sorted { $0.relativePath.localizedStandardCompare($1.relativePath) == .orderedAscending }
    }

    private func matchScore(file: IndexedFile, titleKey: String, artistKey: String, albumKey: String) -> Int? {
        NASFilenameMatcher.score(path: file.relativePath, title: titleKey, artist: artistKey, album: albumKey)
    }

    private func bestMatch(title: String, artist: String, album: String, files: [IndexedFile]? = nil) -> IndexedFile? {
        let titleKey = NASFilenameMatcher.titleKey(title), artistKey = NASFilenameMatcher.titleKey(artist), albumKey = NASFilenameMatcher.titleKey(album)
        guard titleKey.count >= 3 else { return nil }
        let ranked = (files ?? indexedFiles()).compactMap { file -> (IndexedFile, Int)? in
            guard let score = matchScore(file: file, titleKey: titleKey, artistKey: artistKey, albumKey: albumKey) else { return nil }
            return (file, score)
        }.sorted { $0.1 == $1.1 ? $0.0.relativePath.count < $1.0.relativePath.count : $0.1 > $1.1 }
        guard let first = ranked.first else { return nil }
        if ranked.count > 1 && ranked[1].1 == first.1 { return nil }
        return first.0
    }

    private func rebuildLinks(files: [IndexedFile]) -> [LinkedTrack] {
        var tokenIndex: [String: [IndexedFile]] = [:]
        for file in files {
            for token in Set(NASFilenameMatcher.titleKey(file.relativePath).split(separator: " ").map(String.init).filter { $0.count >= 2 }) {
                tokenIndex[token, default: []].append(file)
            }
        }

        var seenTracks = Set<String>()
        var candidatesByFile: [String: [(LinkedTrack, Int)]] = [:]
        let matchedAt = Date().timeIntervalSince1970
#if os(iOS)
        let libraryItems = (MPMediaQuery.songs().items ?? []).map { ($0.title ?? "", $0.artist ?? "", $0.albumTitle ?? "") }
#else
        let libraryItems = ((try? ITLibrary(apiVersion:"1.0"))?.allMediaItems ?? []).map { ($0.title, $0.artist?.name ?? "", $0.album.title ?? "") }
#endif
        for item in libraryItems {
            let title = item.0.trimmingCharacters(in: .whitespacesAndNewlines)
            let artist = item.1.trimmingCharacters(in: .whitespacesAndNewlines)
            let album = item.2.trimmingCharacters(in: .whitespacesAndNewlines)
            let titleKey = NASFilenameMatcher.titleKey(title), artistKey = NASFilenameMatcher.titleKey(artist), albumKey = NASFilenameMatcher.titleKey(album)
            guard titleKey.count >= 3 else { continue }
            let identity = [titleKey, artistKey, albumKey].joined(separator: "\u{1f}")
            guard seenTracks.insert(identity).inserted else { continue }
            let probe = titleKey.split(separator: " ").map(String.init).max { $0.count < $1.count } ?? titleKey
            let narrowed = tokenIndex[probe] ?? []
            guard let file = bestMatch(title: title, artist: artist, album: album, files: narrowed),
                  let score = matchScore(file: file, titleKey: titleKey, artistKey: artistKey, albumKey: albumKey) else { continue }
            let link = LinkedTrack(title: title, artist: artist, album: album, relativePath: file.relativePath, displayName: file.displayName, matchedAt: matchedAt)
            candidatesByFile[file.relativePath, default: []].append((link, score))
        }

        return candidatesByFile.values.compactMap { candidates in
            let ranked = candidates.sorted { $0.1 > $1.1 }
            guard let first = ranked.first else { return nil }
            if ranked.count > 1 && ranked[1].1 == first.1 { return nil }
            return first.0
        }.sorted {
            let left = "\($0.artist)\u{1f}\($0.album)\u{1f}\($0.title)"
            let right = "\($1.artist)\u{1f}\($1.album)\u{1f}\($1.title)"
            return left.localizedStandardCompare(right) == .orderedAscending
        }
    }

    private func indexedFiles() -> [IndexedFile] { load([IndexedFile].self, key: indexKey) ?? [] }
    private func waveformCache() -> [String: [Int]] {
        // Peak-only caches cannot recover RMS. Recompute lazily from the source file.
        load([String: [Int]].self, key: cacheKey) ?? [:]
    }

    private func linkedTracks() -> [LinkedTrack] { load([LinkedTrack].self, key: linksKey) ?? [] }

    private func rememberLink(title: String, artist: String, album: String, file: IndexedFile) {
        let identity = [Self.normalized(title), Self.normalized(artist), Self.normalized(album)].joined(separator: "\u{1f}")
        var links = linkedTracks().filter {
            [Self.normalized($0.title), Self.normalized($0.artist), Self.normalized($0.album)].joined(separator: "\u{1f}") != identity
        }
        links.append(LinkedTrack(
            title: title,
            artist: artist,
            album: album,
            relativePath: file.relativePath,
            displayName: file.displayName,
            matchedAt: Date().timeIntervalSince1970
        ))
        save(Array(links.sorted { $0.matchedAt > $1.matchedAt }.prefix(1000)), key: linksKey)
    }

    private let storeLock = NSLock()
    private var rawStoreCache: [String: Data] = [:]

    private func storeFileURL(for key: String) -> URL? {
        guard let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return nil }
        let dir = appSupport.appendingPathComponent("Stats/nas-store", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent(key + ".json")
    }

    private func removeStored(key: String) {
        storeLock.lock()
        rawStoreCache.removeValue(forKey: key)
        storeLock.unlock()
        if let url = storeFileURL(for: key) { try? FileManager.default.removeItem(at: url) }
        UserDefaults.standard.removeObject(forKey: key)
    }

    private func load<T: Decodable>(_ type: T.Type, key: String) -> T? {
        storeLock.lock()
        let cached = rawStoreCache[key]
        storeLock.unlock()
        if let cached { return try? JSONDecoder().decode(type, from: cached) }
        if let url = storeFileURL(for: key), let fileData = try? Data(contentsOf: url) {
            storeLock.lock()
            rawStoreCache[key] = fileData
            storeLock.unlock()
            return try? JSONDecoder().decode(type, from: fileData)
        }
        // One-time transparent migration from UserDefaults.standard to dedicated file storage.
        guard let legacyData = UserDefaults.standard.data(forKey: key) else { return nil }
        storeLock.lock()
        rawStoreCache[key] = legacyData
        storeLock.unlock()
        if let url = storeFileURL(for: key), (try? legacyData.write(to: url, options: .atomic)) != nil {
            UserDefaults.standard.removeObject(forKey: key)
        }
        return try? JSONDecoder().decode(type, from: legacyData)
    }

    private func save<T: Encodable>(_ value: T, key: String) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        storeLock.lock()
        rawStoreCache[key] = data
        storeLock.unlock()
        if let url = storeFileURL(for: key) {
            try? data.write(to: url, options: .atomic)
            UserDefaults.standard.removeObject(forKey: key)
        } else {
            UserDefaults.standard.set(data, forKey: key)
        }
    }

    private func recordDiagnostic(stage: String, file: String, detail: String = "") {
        // Avoid flushing UserDefaults on every 1MB chunk while staging large NAS audio files.
        if stage == "copying" { return }
        UserDefaults.standard.set([
            "stage": stage,
            "file": file,
            "detail": detail,
            "updatedAt": Date().timeIntervalSince1970
        ], forKey: diagnosticKey)
    }

    private static func normalized(_ value: String) -> String {
        NASFilenameMatcher.normalized(value)
    }

    private struct Meter: Codable {
        let interval: Double
        let rms: [[Float]]
        let peak: [[Float]]
        var json: [String: Any] { ["interval": interval, "rms": rms, "peak": peak] }
    }
    private func spectrumCacheURL(_ path: String) throws -> URL {
        let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("audio-spectrum-v3", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let key = SHA256.hash(data: (bookmarkData() ?? Data()) + Data(path.utf8)).map { String(format: "%02x", $0) }.joined()
        return folder.appendingPathComponent(key + ".json")
    }
    private struct Analysis { let bars: [Int]; let meter: Meter; let spectrum: AudioSpectrumData? }

    private static func readProviderWaveform(url: URL, count: Int, includeMeter: Bool, includeSpectrum: Bool, progress: (String, String) -> Void) throws -> Analysis {
        progress("coordinating", "")
        var coordinationError: NSError?
        var result: Result<Analysis, Error>?
        NSFileCoordinator(filePresenter: nil).coordinate(readingItemAt: url, options: [], error: &coordinationError) { readableURL in
            result = Result { try stageAndReadWaveform(url: readableURL, count: count, includeMeter: includeMeter, includeSpectrum: includeSpectrum, progress: progress) }
        }
        if let coordinationError { throw coordinationError }
        guard let result else { throw NSError(domain: "NASWaveform", code: 7, userInfo: [NSLocalizedDescriptionKey: "Không nhận được file từ trình quản lý tệp."]) }
        return try result.get()
    }

    private static func stageAndReadWaveform(url: URL, count: Int, includeMeter: Bool, includeSpectrum: Bool, progress: (String, String) -> Void) throws -> Analysis {
        progress("staging", "")
        let stagingFolder = FileManager.default.temporaryDirectory.appendingPathComponent("nas-waveform-staging", isDirectory: true)
        try FileManager.default.createDirectory(at: stagingFolder, withIntermediateDirectories: true)
        let stagedURL = stagingFolder.appendingPathComponent(UUID().uuidString).appendingPathExtension(url.pathExtension)
        FileManager.default.createFile(atPath: stagedURL.path, contents: nil)
        defer { try? FileManager.default.removeItem(at: stagedURL) }

        progress("opening-source", "")
        let source = try FileHandle(forReadingFrom: url)
        defer { try? source.close() }
        progress("opening-destination", "")
        let destination = try FileHandle(forWritingTo: stagedURL)
        defer {
            try? destination.close()
        }
        var copied = 0
        while let chunk = try source.read(upToCount: 1_048_576), !chunk.isEmpty {
            try destination.write(contentsOf: chunk)
            copied += chunk.count
            progress("copying", "\(copied) byte")
        }
        try destination.synchronize()
        progress("decoding", "\(copied) byte")
        let bars = try readWaveform(url: stagedURL, count: count, includeMeter: includeMeter, includeSpectrum: includeSpectrum)
        progress("decoded", "\(bars.bars.count) điểm")
        return bars
    }

    private static func readWaveform(url: URL, count: Int, includeMeter: Bool, includeSpectrum: Bool) throws -> Analysis {
        let file = try AVAudioFile(forReading: url)
        let format = file.processingFormat
        let total = max(1, Int(file.length))
        let spectrum = includeSpectrum ? try StereoSpectrumAnalyzer(sampleRate: format.sampleRate) : nil
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 65_536) else {
            throw NSError(domain: "NASWaveform", code: 5, userInfo: [NSLocalizedDescriptionKey: "Không đọc được dữ liệu PCM của file nhạc."])
        }
        let meterFrames = max(1, Int(format.sampleRate * 0.05))
        let meterCount = includeMeter ? (total + meterFrames - 1) / meterFrames : 0
        var squares = Array(repeating: Array(repeating: Float(0), count: meterCount), count: 2)
        var meterPeaks = squares
        var counts = Array(repeating: 0, count: meterCount)
        var waveformSquares = Array(repeating: Double(0), count: count)
        var waveformCounts = Array(repeating: 0, count: count), offset = 0
        while file.framePosition < file.length {
            let remaining = file.length - file.framePosition
            try file.read(into: buffer, frameCount: AVAudioFrameCount(min(Int64(buffer.frameCapacity), remaining)))
            let frames = Int(buffer.frameLength)
            if frames == 0 { break }
            guard let channels = buffer.floatChannelData else {
                throw NSError(domain: "NASWaveform", code: 6, userInfo: [NSLocalizedDescriptionKey: "File nhạc phải giải mã được sang PCM float."])
            }
            if let spectrum {
                spectrum.append(left: Array(UnsafeBufferPointer(start: channels[0], count: frames)), right: Array(UnsafeBufferPointer(start: channels[min(1, Int(format.channelCount) - 1)], count: frames)))
            }
            var meterStart = 0
            while includeMeter && meterStart < frames {
                let bin = min(meterCount - 1, (offset + meterStart) / meterFrames)
                let n = min(frames - meterStart, meterFrames - (offset + meterStart) % meterFrames)
                for channel in 0..<2 {
                    let data = channels[min(channel, Int(format.channelCount) - 1)].advanced(by: meterStart)
                    var sum: Float = 0, peak: Float = 0
                    vDSP_svesq(data, 1, &sum, vDSP_Length(n))
                    vDSP_maxmgv(data, 1, &peak, vDSP_Length(n))
                    squares[channel][bin] += sum
                    meterPeaks[channel][bin] = max(meterPeaks[channel][bin], peak)
                }
                counts[bin] += n
                meterStart += n
            }
            var localStart = 0
            while localStart < frames {
                let globalStart = offset + localStart
                let bin = min(count - 1, globalStart * count / total)
                let nextBoundary = min(total, ((bin + 1) * total + count - 1) / count)
                let segmentCount = min(frames - localStart, max(1, nextBoundary - globalStart))
                for channel in 0..<Int(format.channelCount) {
                    var sum: Float = 0
                    vDSP_svesq(channels[channel].advanced(by: localStart), 1, &sum, vDSP_Length(segmentCount))
                    waveformSquares[bin] += Double(sum)
                    waveformCounts[bin] += segmentCount
                }
                localStart += segmentCount
            }
            offset += frames
        }
        let waveformRMS = waveformSquares.enumerated().map { i, sum in sqrt(sum / Double(max(1, waveformCounts[i]))) }
        let ceiling = max(waveformRMS.max() ?? 0, 0.0001)
        let rms = squares.map { channel in channel.enumerated().map { i, value in sqrt(value / Float(max(1, counts[i]))) } }
        return Analysis(bars: waveformRMS.map { Int((100 * $0 / ceiling).rounded()) }, meter: Meter(interval: Double(meterFrames) / format.sampleRate, rms: rms, peak: meterPeaks), spectrum: spectrum?.finish())
    }
}

// MARK: - Per-track meter cache
// Serialized by NASWaveformStore.generationLock. Each track is independent;
// the small RAM LRU does not retain the old aggregate after migration.
final class AudioMeterFileCache<Value: Codable> {
    private let directory: URL
    private let defaults: UserDefaults
    private let legacyKey: String
    private var migrated = false
    private var memory: [String: Value] = [:]
    private var order: [String] = []
    init(directory: URL, defaults: UserDefaults = .standard, legacyKey: String = "stats.audio-meter.v1") {
        self.directory = directory; self.defaults = defaults; self.legacyKey = legacyKey
    }
    private func file(_ key: String) -> URL {
        let hash = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
        return directory.appendingPathComponent(hash + ".json")
    }
    private func remember(_ value: Value, key: String) {
        memory[key] = value; order.removeAll { $0 == key }; order.append(key)
        while order.count > 4 { memory.removeValue(forKey: order.removeFirst()) }
    }
    func write(_ value: Value, key: String) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let data = try JSONEncoder().encode(value)
        try data.write(to: file(key), options: .atomic)
        let stored = try Data(contentsOf: file(key))
        guard stored == data else { throw CocoaError(.fileWriteUnknown) }
        _ = try JSONDecoder().decode(Value.self, from: stored)
        remember(value, key: key)
    }
    func migrateLegacyIfNeeded() throws {
        guard !migrated else { return }
        guard let original = defaults.data(forKey: legacyKey) else { migrated = true; return }
        let legacy = try JSONDecoder().decode([String: Value].self, from: original)
        // Preserve newer per-track entries. A failed/partial migration retains
        // the entire original blob and can be resumed without losing a track.
        for (key, value) in legacy {
            if let data = try? Data(contentsOf: file(key)),
               (try? JSONDecoder().decode(Value.self, from: data)) != nil { continue }
            try write(value, key: key)
        }
        guard defaults.data(forKey: legacyKey) == original else { return }
        defaults.removeObject(forKey: legacyKey)
        migrated = true
    }
    func read(_ key: String) throws -> Value? {
        // A damaged legacy blob must not make valid new files unusable or
        // prevent re-analysis. Failed migration leaves the original untouched.
        try? migrateLegacyIfNeeded()
        if let value = memory[key] { remember(value, key: key); return value }
        guard let data = try? Data(contentsOf: file(key)),
              let value = try? JSONDecoder().decode(Value.self, from: data) else { return nil }
        remember(value, key: key)
        return value
    }
}

// MARK: - Stereo frequency analysis (also compiled by the DSP regression test)
struct AudioSpectrumData: Codable {
    let interval: Double
    let windowDuration: Double
    let duration: Double
    let frequencies: [Double]
    let levels: [[[UInt8]]]
    var json: [String: Any] { ["interval": interval, "windowDuration": windowDuration, "duration": duration, "frequencies": frequencies, "levels": levels] }
}

// Row-major bytes preserve every native FFT band. Bridge only the window near
// the playhead, while the complete offline analysis stays on the device.
private struct PackedSpectrum: Codable {
    let interval: Double
    let windowDuration: Double
    let duration: Double
    let frequencies: [Double]
    let channels: [Data]

    init(_ data: AudioSpectrumData) {
        interval = data.interval
        windowDuration = data.windowDuration
        duration = data.duration
        frequencies = data.frequencies
        channels = data.levels.map { rows in
            var bytes = Data(capacity: rows.count * data.frequencies.count)
            for row in rows { bytes.append(contentsOf: row) }
            return bytes
        }
    }

    var valid: Bool {
        !frequencies.isEmpty && interval.isFinite && interval > 0 && duration.isFinite && duration > 0 &&
        channels.count == 2 && !channels[0].isEmpty && channels[0].count == channels[1].count &&
        channels[0].count % frequencies.count == 0
    }

    func window(_ seconds: Double, osMajor: Int = ProcessInfo.processInfo.operatingSystemVersion.majorVersion) -> [String: Any] {
        let bands = frequencies.count
        let frames = channels[0].count / bands
        #if os(macOS)
        // Keep an ordinary track resident in Ventura WebKit. Longer recordings
        // keep using bounded windows to avoid large bridge responses.
        if osMajor == 13,
           channels[0].count <= 4 * 1024 * 1024 {
            return ["interval": interval, "windowDuration": windowDuration, "duration": duration,
                    "frequencies": frequencies, "frameCount": frames,
                    "packed": channels.map { $0.base64EncodedString() }]
        }
        #endif
        let page = 750
        let center = min(duration, max(0, seconds.isFinite ? seconds : 0)) - windowDuration / 2
        let index = min(frames - 1, max(0, Int(floor((center + 1e-9) / interval))))
        let first = index / page * page
        let range = (first * bands)..<(min(first + page, frames) * bands)
        return ["interval": interval, "windowDuration": windowDuration, "duration": duration,
                "frequencies": frequencies, "startFrame": first, "frameCount": frames,
                "packed": channels.map { $0.subdata(in: range).base64EncodedString() }]
    }
}

final class StereoSpectrumAnalyzer {
    private let size: Int
    private let hop: Int
    private let rate: Double
    private let setup: vDSP_DFT_Setup
    private let window: [Float]
    private let scale: Float
    private let frequencies: [Double]
    private let bandWeights: [[(bin: Int, weight: Float)]]
    private var pending: [[Float]]
    private var levels: [[[UInt8]]] = [[], []]
    private var sampleCount = 0
    private var real: [Float]
    private var imaginary: [Float]
    private var outputReal: [Float]
    private var outputImaginary: [Float]

    init(sampleRate: Double) throws {
        rate = sampleRate
        // Keep analysis latency in milliseconds, not a fixed number of samples.
        // 8 kHz files previously used a 512 ms window with the fixed 4096 FFT.
        let exponent = max(8, min(15, Int(log2(sampleRate * 0.046).rounded())))
        let n = 1 << exponent
        size = n
        hop = max(1, Int(sampleRate * 0.02))
        guard let plan = vDSP_DFT_zop_CreateSetup(nil, vDSP_Length(n), .FORWARD) else {
            throw NSError(domain: "AudioSpectrum", code: 1, userInfo: [NSLocalizedDescriptionKey: "Không khởi tạo được phân tích tần số."])
        }
        setup = plan
        window = (0..<n).map { Float(0.5 - 0.5 * cos(2 * Double.pi * Double($0) / Double(n))) }
        scale = sqrt(4 / (Float(n) * window.reduce(0) { $0 + $1 * $1 }))
        let upper = min(20_000, sampleRate / 2)
        let centers = (0..<32).map { min(upper, 30 * pow(upper / 30, Double($0) / 31)) }
        frequencies = centers
        bandWeights = centers.indices.map { band in
            let lower = band == 0 ? 20 : sqrt(centers[band - 1] * centers[band])
            let upper = band == centers.count - 1 ? sampleRate / 2 : sqrt(centers[band] * centers[band + 1])
            let lowBin = lower * Double(n) / sampleRate, highBin = upper * Double(n) / sampleRate
            let start = max(1, Int(ceil(lowBin - 0.5))), end = min(n / 2 - 1, Int(floor(highBin + 0.5)))
            guard start <= end else { return [] }
            return (start...end).map { bin in
                (bin, Float(max(0, min(highBin, Double(bin) + 0.5) - max(lowBin, Double(bin) - 0.5))))
            }
        }
        pending = Array(repeating: Array(repeating: 0, count: n / 2), count: 2)
        real = Array(repeating: 0, count: n)
        imaginary = real
        outputReal = real
        outputImaginary = real
    }
    deinit { vDSP_DFT_DestroySetup(setup) }

    func append(left: [Float], right: [Float]) {
        sampleCount += left.count
        pending[0].append(contentsOf: left)
        pending[1].append(contentsOf: right)
        consume()
    }
    private func consume(limit: Int = Int.max) {
        var offset = 0
        while offset + size <= pending[0].count && levels[0].count < limit {
            for channel in 0..<2 {
                pending[channel].withUnsafeBufferPointer { source in
                    window.withUnsafeBufferPointer { win in
                        real.withUnsafeMutableBufferPointer { dest in
                            guard let srcBase = source.baseAddress, let winBase = win.baseAddress, let dstBase = dest.baseAddress else { return }
                            vDSP_vmul(srcBase.advanced(by: offset), 1, winBase, 1, dstBase, 1, vDSP_Length(size))
                        }
                    }
                }
                vDSP_DFT_Execute(setup, real, imaginary, &outputReal, &outputImaginary)
                let bands: [UInt8] = bandWeights.map { weights in
                    var power: Float = 0
                    for (bin, weight) in weights {
                        power += weight * (outputReal[bin] * outputReal[bin] + outputImaginary[bin] * outputImaginary[bin])
                    }
                    let db = 20 * log10(max(0.000001, sqrt(power) * scale))
                    return UInt8(max(0, min(255, ((db + 90) / 90 * 255).rounded())))
                }
                levels[channel].append(bands)
            }
            offset += hop
        }
        if offset > 0 { pending[0].removeFirst(offset); pending[1].removeFirst(offset) }
    }
    func finish() -> AudioSpectrumData {
        let count = (sampleCount + hop - 1) / hop
        for channel in 0..<2 { pending[channel].append(contentsOf: repeatElement(Float(0), count: size)) }
        consume(limit: count)
        return AudioSpectrumData(interval: Double(hop) / rate, windowDuration: Double(size) / rate, duration: Double(sampleCount) / rate, frequencies: frequencies, levels: levels)
    }
}

#if os(iOS)
extension NASWaveformStore: UIDocumentPickerDelegate {}
#endif


// Pure filename matching: never treat an album/artist substring as a song title.
enum NASFilenameMatcher {
    static func normalized(_ value: String) -> String {
        value.folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: Locale(identifier: "en_US_POSIX"))
            .lowercased().replacingOccurrences(of: "đ", with: "d")
            .replacingOccurrences(of: "[^a-z0-9]+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func titleKey(_ value: String) -> String {
        var key = normalized(value)
        // Only numbered Part/Pt qualifiers are interchangeable; Chapter numerals
        // and recording/version numbers retain their identity.
        let parts = ["i": "1", "ii": "2", "iii": "3", "iv": "4", "v": "5", "vi": "6", "vii": "7", "viii": "8", "ix": "9", "x": "10"]
        key = key.replacingOccurrences(of: "\\bpart\\s+", with: "pt ", options: .regularExpression)
        for (roman, number) in parts {
            key = key.replacingOccurrences(of: "\\bpt " + roman + "\\b", with: "pt " + number, options: .regularExpression)
        }
        return key
    }

    static func score(path: String, title: String, artist: String, album: String) -> Int? {
        let wanted = titleKey(title)
        guard wanted.count >= 3 else { return nil }
        let url = URL(fileURLWithPath: path)
        let stem = url.deletingPathExtension().lastPathComponent
        let artistKey = titleKey(artist), albumKey = titleKey(album)
        let full = " " + titleKey(path) + " "
        func containsPhrase(_ key: String) -> Bool { !key.isEmpty && full.contains(" " + key + " ") }
        func stripTrack(_ text: String) -> String {
            text.replacingOccurrences(of: "^\\s*(?:(?:19|20)[0-9]{2}\\s+)?(?:[0-9]{1,2}[-.])?(?:\\([0-9]{1,3}\\)|[0-9]{1,3}[. _-]+)\\s*", with: "", options: .regularExpression)
        }
        let evidence = (containsPhrase(artistKey) ? 1000 : 0) + (containsPhrase(albumKey) ? 500 : 0)
        if titleKey(stem) == wanted { return 10000 + evidence }
        var candidate = titleKey(stripTrack(stem))
        if candidate == wanted { return 10000 + evidence }
        // Strip a known artist only at an edge, never from the middle of a title.
        if !artistKey.isEmpty && candidate.hasPrefix(artistKey + " ") {
            candidate = String(candidate.dropFirst(artistKey.count + 1))
            if !albumKey.isEmpty && candidate.hasPrefix(albumKey + " ") {
                candidate = String(candidate.dropFirst(albumKey.count + 1))
                candidate = stripTrack(candidate)
            }
        } else if !artistKey.isEmpty {
            // Historical filename annotations follow the artist, not the title.
            let annotated = candidate.replacingOccurrences(of: " (?:pre[0-9]{2,4}|prev[0-9]{2,4})(?: (?:mua|thac))?$", with: "", options: .regularExpression)
            if annotated.hasSuffix(" " + artistKey) {
                candidate = String(annotated.dropLast(artistKey.count + 1))
                candidate = candidate.replacingOccurrences(of: " (?:19|20)[0-9]{2}(?: [0-9]{2})?$", with: "", options: .regularExpression)
            }
        }
        // Album-prefixed files can omit the artist and include a release year.
        let withoutYear = candidate.replacingOccurrences(of: "^(?:19|20)[0-9]{2} ", with: "", options: .regularExpression)
        if !albumKey.isEmpty && withoutYear.hasPrefix(albumKey + " ") {
            let remainder = stripTrack(String(withoutYear.dropFirst(albumKey.count + 1)))
            if remainder == wanted { candidate = remainder }
        }
        guard candidate == wanted else { return nil }
        return 10000 + (containsPhrase(artistKey) ? 1000 : 0) + (containsPhrase(albumKey) ? 500 : 0)
    }
}
