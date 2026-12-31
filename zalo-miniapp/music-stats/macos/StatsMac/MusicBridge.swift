import AppKit
import Foundation
import iTunesLibrary
import Network
import os.signpost

private let nativePlaybackSignpostLog = OSLog(
    subsystem: "com.minlab.musicstats", category: "NativePlayback"
)

extension Notification.Name {
    static let statsNativePlayOutboxChanged = Notification.Name("stats.native-play-outbox.changed")
}

private struct BridgeResponse {
    let status: String
    let contentType: String
    let body: Data

    static func json(_ value: Any, status: String = "200 OK") -> BridgeResponse {
        // Several local read routes intentionally return a top-level JSON null when
        // no matching SQLite row exists.  NSJSONSerialization rejects JSON fragments
        // by default (and raises an Objective-C exception for NSNull), which must not
        // be allowed to terminate the native bridge process.
        let normalized = normalizedJSONValue(value)
        guard isSupportedJSONValue(normalized),
              let body = try? JSONSerialization.data(withJSONObject: normalized, options: [.fragmentsAllowed]) else {
            return BridgeResponse(
                status: "500 Internal Server Error",
                contentType: "application/json",
                body: Data(#"{"error":"Native bridge returned an invalid JSON value."}"#.utf8)
            )
        }
        return BridgeResponse(status: status, contentType: "application/json", body: body)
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

    static func error(_ message: String, status: String = "400 Bad Request") -> BridgeResponse {
        json(["error": message], status: status)
    }
}

private func persistentID(_ value: NSNumber) -> String {
    String(format: "%016llX", value.uint64Value)
}

private func isoDate(_ value: Date?) -> String? {
    guard let value else { return nil }
    return ISO8601DateFormatter().string(from: value)
}

private func scriptString(_ value: String) -> String {
    value.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
}

private func appleMusicCatalogURL(_ rawValue: String, storeID: String) -> String? {
    guard !rawValue.isEmpty,
          let components = URLComponents(string: rawValue),
          components.scheme?.lowercased() == "https",
          components.host?.lowercased() == "music.apple.com",
          components.user == nil,
          components.password == nil,
          components.port == nil else { return nil }
    let queryID = components.queryItems?.first(where: { $0.name == "i" })?.value
    let pathID = components.path.split(separator: "/").last.map(String.init)
    guard let resolvedID = [queryID, pathID, storeID].compactMap({ $0 }).first(where: { !$0.isEmpty && $0.allSatisfy(\.isNumber) }) else { return nil }
    if !storeID.isEmpty, resolvedID != storeID { return nil }
    return components.url?.absoluteString
}

private func axValue(_ element: AXUIElement, attribute: CFString) -> AnyObject? {
    var value: AnyObject?
    return AXUIElementCopyAttributeValue(element, attribute, &value) == .success ? value : nil
}

private func catalogTrackElement(_ element: AXUIElement, storeID: String, title: String, depth: Int = 0) -> AXUIElement? {
    if depth > 18 { return nil }
    let identifier = axValue(element, attribute: kAXIdentifierAttribute as CFString) as? String ?? ""
    let description = axValue(element, attribute: kAXDescriptionAttribute as CFString) as? String ?? ""
    if (identifier.contains("track-lockup-") && identifier.contains("-\(storeID)"))
        || (!title.isEmpty && description == title) {
        return element
    }
    for child in axValue(element, attribute: kAXChildrenAttribute as CFString) as? [AXUIElement] ?? [] {
        if let match = catalogTrackElement(child, storeID: storeID, title: title, depth: depth + 1) { return match }
    }
    return nil
}

private func axPoint(_ element: AXUIElement) -> CGPoint? {
    guard let rawPosition = axValue(element, attribute: kAXPositionAttribute as CFString),
          let rawSize = axValue(element, attribute: kAXSizeAttribute as CFString) else { return nil }
    let positionValue = rawPosition as! AXValue
    let sizeValue = rawSize as! AXValue
    var position = CGPoint.zero
    var size = CGSize.zero
    guard AXValueGetValue(positionValue, .cgPoint, &position),
          AXValueGetValue(sizeValue, .cgSize, &size), size.width > 0, size.height > 0 else { return nil }
    return CGPoint(x: position.x + size.width * 0.46, y: position.y + size.height * 0.5)
}

private func postDoubleClick(at point: CGPoint) {
    for clickState in 1...2 {
        guard let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left),
              let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left) else { return }
        down.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
        up.setIntegerValueField(.mouseEventClickState, value: Int64(clickState))
        down.post(tap: .cghidEventTap)
        up.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.06)
    }
}

private func postRightClick(at point: CGPoint) {
    guard let down = CGEvent(mouseEventSource: nil, mouseType: .rightMouseDown, mouseCursorPosition: point, mouseButton: .right),
          let up = CGEvent(mouseEventSource: nil, mouseType: .rightMouseUp, mouseCursorPosition: point, mouseButton: .right) else { return }
    down.post(tap: .cghidEventTap)
    up.post(tap: .cghidEventTap)
}

private enum CatalogLibraryMenuAction { case add(AXUIElement), alreadyAdded }

private func catalogLibraryMenuAction(_ element: AXUIElement, depth: Int = 0) -> CatalogLibraryMenuAction? {
    if depth > 20 { return nil }
    let role = axValue(element, attribute: kAXRoleAttribute as CFString) as? String ?? ""
    let title = axValue(element, attribute: kAXTitleAttribute as CFString) as? String ?? ""
    let description = axValue(element, attribute: kAXDescriptionAttribute as CFString) as? String ?? ""
    let label = normalizedText(title.isEmpty ? description : title)
    if role == (kAXMenuItemRole as String) {
        if label.contains("remove from library") || label.contains("xoa khoi thu vien") { return .alreadyAdded }
        if label.contains("add to library") || label.contains("them vao thu vien") { return .add(element) }
    }
    for child in axValue(element, attribute: kAXChildrenAttribute as CFString) as? [AXUIElement] ?? [] {
        if let action = catalogLibraryMenuAction(child, depth: depth + 1) { return action }
    }
    return nil
}

private func dismissContextMenu() {
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: false) else { return }
    down.post(tap: .cghidEventTap)
    up.post(tap: .cghidEventTap)
}

// Automated Music operations return to Stats on success and failure. Explicit
// Open in Music links intentionally do not use this helper.
private func returnToStatsAfterMusic() {
    DispatchQueue.main.async {
        guard let front = NSWorkspace.shared.frontmostApplication,
              front.bundleIdentifier == "com.apple.Music" || front.processIdentifier == ProcessInfo.processInfo.processIdentifier else { return }
        NSRunningApplication.current.activate(options: [.activateAllWindows, .activateIgnoringOtherApps])
        NSApp.windows.first(where: { $0.isVisible && $0.canBecomeMain })?.makeKeyAndOrderFront(nil)
    }
}

private func playAppleMusicCatalogTrack(url: String, storeID: String, title: String) throws {
    let promptKey = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
    guard AXIsProcessTrustedWithOptions([promptKey: true] as CFDictionary) else {
        throw NSError(domain: "MusicBridge", code: 401, userInfo: [NSLocalizedDescriptionKey: "Hãy bật Sổ Nghe Nhạc trong Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Trợ năng, rồi thử lại."])
    }
    guard let target = URL(string: url.replacingOccurrences(of: "https:", with: "music:", options: [.anchored])) else {
        throw NSError(domain: "MusicBridge", code: 400, userInfo: [NSLocalizedDescriptionKey: "Liên kết Apple Music không hợp lệ."])
    }
    defer { returnToStatsAfterMusic() }
    _ = DispatchQueue.main.sync { NSWorkspace.shared.open(target) }
    let deadline = Date().addingTimeInterval(8)
    var clicked = false
    while Date() < deadline {
        if let music = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.Music").first {
            music.activate(options: [.activateAllWindows])
            let root = AXUIElementCreateApplication(music.processIdentifier)
        _ = AXUIElementSetAttributeValue(root, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
        _ = AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, kCFBooleanTrue)
            if let row = catalogTrackElement(root, storeID: storeID, title: title), let point = axPoint(row) {
                postDoubleClick(at: point)
                clicked = true
                break
            }
        }
        Thread.sleep(forTimeInterval: 0.15)
    }
    guard clicked else {
        throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Music.app đã mở album nhưng chưa tìm thấy đúng bài để phát."])
    }
    Thread.sleep(forTimeInterval: 0.35)
    // A double-click on the row that is already Music's current track can
    // leave that track selected but paused. Make the requested action
    // deterministic: after selecting the exact catalog row, explicitly play
    // the resulting current track.
    _ = try runMusicScript("tell application \"Music\" to play")
}

private func addAppleMusicCatalogTrackToLibrary(url: String, storeID: String, title: String) throws -> Bool {
    let promptKey = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
    guard AXIsProcessTrustedWithOptions([promptKey: true] as CFDictionary) else {
        throw NSError(domain: "MusicBridge", code: 401, userInfo: [NSLocalizedDescriptionKey: "Hãy bật Sổ Nghe Nhạc trong Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Trợ năng, rồi thử lại."])
    }
    guard let target = URL(string: url.replacingOccurrences(of: "https:", with: "music:", options: [.anchored])) else {
        throw NSError(domain: "MusicBridge", code: 400, userInfo: [NSLocalizedDescriptionKey: "Liên kết Apple Music không hợp lệ."])
    }
    defer { returnToStatsAfterMusic() }
    _ = DispatchQueue.main.sync { NSWorkspace.shared.open(target) }
    let rowDeadline = Date().addingTimeInterval(8)
    var musicRoot: AXUIElement?
    var clicked = false
    while Date() < rowDeadline {
        if let music = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.Music").first {
            music.activate(options: [.activateAllWindows])
            let root = AXUIElementCreateApplication(music.processIdentifier)
        _ = AXUIElementSetAttributeValue(root, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
        _ = AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, kCFBooleanTrue)
            musicRoot = root
            if let row = catalogTrackElement(root, storeID: storeID, title: title), let point = axPoint(row) {
                postRightClick(at: point)
                clicked = true
                break
            }
        }
        Thread.sleep(forTimeInterval: 0.15)
    }
    guard clicked, let musicRoot else {
        throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Music.app đã mở album nhưng chưa tìm thấy đúng bài để thêm."])
    }
    let menuDeadline = Date().addingTimeInterval(3)
    while Date() < menuDeadline {
        if let action = catalogLibraryMenuAction(musicRoot) {
            switch action {
            case .alreadyAdded:
                dismissContextMenu()
                return true
            case .add(let element):
                guard AXUIElementPerformAction(element, kAXPressAction as CFString) == .success else { break }
                Thread.sleep(forTimeInterval: 0.25)
                return false
            }
        }
        Thread.sleep(forTimeInterval: 0.1)
    }
    dismissContextMenu()
    throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Chưa tìm thấy lệnh Add to Library trong Music.app."])
}

enum MusicQueueDisplayEvidence {
    static func parse(_ row: [String]) -> (title: String, artist: String, album: String, duration: Double)? {
        guard row.count == 3, !row[0].isEmpty, let separator = row[1].range(of: " — "),
              row[2].range(of: "^\\d+:\\d{2}$", options: .regularExpression) != nil else { return nil }
        let parts = row[2].split(separator: ":").compactMap { Double($0) }
        guard parts.count == 2, parts[1] < 60 else { return nil }
        return (row[0], String(row[1][..<separator.lowerBound]), String(row[1][separator.upperBound...]), parts[0] * 60 + parts[1])
    }
}

enum CatalogQueueTailEvidence {
    static func isExactRow(identifier: String, storeID: String) -> Bool {
        !storeID.isEmpty && storeID.allSatisfy(\.isNumber)
            && identifier.contains("track-lockup-") && identifier.contains("-\(storeID),")
    }
    static func confirmsInsertion(before: [[String]], after: [[String]], index: Int, title: String, subtitle: String) -> Bool {
        guard index >= 0, index <= before.count, after.count == before.count + 1 else { return false }
        var remaining = after
        let added = remaining.remove(at: index)
        return remaining == before && added.count == 3 && added[0] == title && added[1] == subtitle
    }
    static func confirmsAppend(before: [[String]], after: [[String]], title: String, subtitle: String) -> Bool {
        after.count == before.count + 1 && Array(after.dropLast()) == before
            && after.last?.count == 3 && after.last?[0] == title && after.last?[1] == subtitle
    }
}

// Catalogue insertion is isolated from the library/PID queue implementation.
// Never use title-only matching: editions with identical names are common.
private func appendAppleMusicCatalogTrack(url: String, storeID: String, title: String, artist: String, album: String, action: String = "last") throws -> (songs: [[String]], priority: Int) {
    func failure(_ message: String) -> NSError { NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: message]) }
    guard AXIsProcessTrusted() else { throw failure("Hãy cho phép Sổ Nghe Nhạc trong Trợ năng để thêm bài vào hàng chờ Music.") }
    guard !storeID.isEmpty, storeID.allSatisfy(\.isNumber), !title.isEmpty, !artist.isEmpty, !album.isEmpty,
          let target = URL(string: url.replacingOccurrences(of: "https:", with: "music:", options: [.anchored])) else {
        throw failure("Bài hát chưa có đủ thông tin Apple Music để thêm chính xác.")
    }
    _ = DispatchQueue.main.sync { NSWorkspace.shared.open(target) }
    guard let music = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.Music").first else { throw failure("Chưa mở được Music.") }
    let root = AXUIElementCreateApplication(music.processIdentifier)
    AXUIElementSetMessagingTimeout(root, 0.3)
    _ = AXUIElementSetAttributeValue(root, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
    _ = AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    music.activate(options: [.activateAllWindows])
    var menu: AXUIElement?
    var openedQueue: AXUIElement?
    defer {
        if let menu { _ = AXUIElementPerformAction(menu, kAXCancelAction as CFString) }
        if let openedQueue { _ = AXUIElementPerformAction(openedQueue, kAXPressAction as CFString) }
        returnToStatsAfterMusic()
    }
    func children(_ e: AXUIElement) -> [AXUIElement] { axValue(e, attribute: kAXChildrenAttribute as CFString) as? [AXUIElement] ?? [] }
    func label(_ e: AXUIElement) -> String {
        (axValue(e, attribute: kAXTitleAttribute as CFString) as? String).flatMap { $0.isEmpty ? nil : $0 }
            ?? (axValue(e, attribute: kAXDescriptionAttribute as CFString) as? String) ?? ""
    }
    func find(_ e: AXUIElement, depth: Int = 0, match: (AXUIElement) -> Bool) -> AXUIElement? {
        guard depth < 18 else { return nil }
        if match(e) { return e }
        let role = axValue(e, attribute: kAXRoleAttribute as CFString) as? String ?? ""
        if ["AXMenuBar", "AXMenu", "AXOutline"].contains(role) { return nil }
        for child in children(e) { if let found = find(child, depth: depth + 1, match: match) { return found } }
        return nil
    }
    func texts(_ e: AXUIElement, depth: Int = 0) -> [String] {
        guard depth < 5 else { return [] }
        let own = (axValue(e, attribute: kAXValueAttribute as CFString) as? String).flatMap { $0.isEmpty ? nil : [$0] } ?? []
        return own + children(e).flatMap { texts($0, depth: depth + 1) }
    }
    func queueRows() -> (songs: [[String]], priority: Int, groups: Int)? {
        if find(root, match: { axValue($0, attribute: kAXValueAttribute as CFString) as? String == "No upcoming songs." }) != nil { return ([], 0, 0) }
        guard let table = find(root, match: { axValue($0, attribute: kAXRoleAttribute as CFString) as? String == "AXTable" && label($0).lowercased() == "playing next" }) else { return nil }
        var songs: [[String]] = []
        var headers: [String] = []
        var priority = 0
        for row in children(table).map({ texts($0) }).filter({ !$0.isEmpty }) {
            if row.count == 3, row[2].range(of: "^\\d+:\\d{2}$", options: .regularExpression) != nil { songs.append(row); continue }
            guard let header = row.first(where: { ["Manually Added", "Playing Next", "Continue Playing"].contains($0) }) else { return nil }
            if headers.isEmpty { headers.append(header) }
            else if headers == ["Manually Added"], header != "Manually Added" { priority = songs.count; headers.append(header) }
            else { return nil }
        }
        guard !headers.isEmpty else { return nil }
        if headers == ["Manually Added"] { priority = songs.count }
        return (songs, priority, headers.count)
    }
    func exactRow() -> AXUIElement? {
        find(root, match: {
            let identifier = axValue($0, attribute: kAXIdentifierAttribute as CFString) as? String ?? ""
            return CatalogQueueTailEvidence.isExactRow(identifier: identifier, storeID: storeID) && normalizedText(label($0)) == normalizedText(title)
        })
    }
    let deadline = Date().addingTimeInterval(8)
    var more: AXUIElement?
    repeat {
        if let row = exactRow() {
            more = find(row, match: { axValue($0, attribute: kAXRoleAttribute as CFString) as? String == "AXButton" && ["More", "Thêm"].contains(label($0)) })
        }
        if more != nil { break }
        Thread.sleep(forTimeInterval: 0.1)
    } while Date() < deadline
    guard let more else { throw failure("Music chưa hiển thị menu đúng phiên bản bài hát.") }
    if let toggle = find(root, match: { axValue($0, attribute: kAXIdentifierAttribute as CFString) as? String == "ITID:4002" }),
       (axValue(toggle, attribute: kAXValueAttribute as CFString) as? NSNumber)?.intValue == 0 {
        guard AXUIElementPerformAction(toggle, kAXPressAction as CFString) == .success else { throw failure("Chưa mở được hàng chờ Music.") }
        openedQueue = toggle
        Thread.sleep(forTimeInterval: 0.2)
    }
    guard let before = queueRows(), action != "last" || before.groups <= 1 else { throw failure("Chưa xác minh được cuối hàng chờ Music; chưa thêm bài. Hàng chờ có thể đang có nhiều nhóm hoặc danh sách gốc.") }
    // Music can enter its menu tracking loop before acknowledging AXPress.
    // A timeout is not evidence that opening failed; observe the menu instead.
    AXUIElementSetMessagingTimeout(more, 0.3)
    let menuPress = AXUIElementPerformAction(more, kAXPressAction as CFString)
    guard menuPress == .success || menuPress == .cannotComplete else { throw failure("Chưa mở được menu bài hát.") }
    let english = action == "next" ? "Play Next" : "Play Last"
    let localized = music.bundleURL.flatMap(Bundle.init(url:))?.localizedString(forKey: action == "next" ? "sw0xqz8030" : "jza4sh07as", value: english, table: nil) ?? english
    for _ in 0..<30 {
        // The catalog view may replace the More AX object as the menu opens.
        let freshMore = exactRow().flatMap { row in
            find(row, match: { axValue($0, attribute: kAXRoleAttribute as CFString) as? String == "AXButton" && ["More", "Thêm"].contains(label($0)) })
        }
        // Catalog menus are siblings of More under the exact track row.
        menu = [exactRow(), freshMore, more].compactMap { $0 }.compactMap { button in
            children(button).first { axValue($0, attribute: kAXRoleAttribute as CFString) as? String == "AXMenu" }
        }.first
        if let menu, let command = children(menu).first(where: { [english, localized, action == "next" ? "Phát tiếp theo" : "Phát cuối cùng"].contains(label($0)) }), axValue(command, attribute: kAXEnabledAttribute as CFString) as? Bool != false {
            // Dispatch once only. An ambiguous acknowledgement must never retry.
            AXUIElementSetMessagingTimeout(command, 0.3)
            let result = AXUIElementPerformAction(command, kAXPressAction as CFString)
            guard result == .success || result == .cannotComplete else { throw failure("Music chưa nhận lệnh thêm bài.") }
            for _ in 0..<30 {
                if let after = queueRows(), CatalogQueueTailEvidence.confirmsInsertion(
                    before: before.songs.map { $0.map(normalizedText) }, after: after.songs.map { $0.map(normalizedText) },
                    index: action == "next" ? 0 : action == "after" && before.groups > 1 ? before.priority : before.songs.count,
                    title: normalizedText(title), subtitle: normalizedText(artist + " — " + album)) { return (after.songs, after.priority) }
                Thread.sleep(forTimeInterval: 0.1)
            }
            throw failure("Đã gửi lệnh một lần nhưng chưa xác nhận được bài ở cuối queue. Kiểm tra Music trước khi thử lại.")
        }
        Thread.sleep(forTimeInterval: 0.1)
    }
    throw failure("Chưa tìm thấy lệnh hàng chờ đã chọn cho bài này trong Music.")
}

private func runMusicScript(_ source: String) throws -> NSAppleEventDescriptor? {
    var result: NSAppleEventDescriptor?
    var failure: Error?
    let block = {
        var details: NSDictionary?
        result = NSAppleScript(source: source)?.executeAndReturnError(&details)
        if let details {
            failure = NSError(
                domain: "MusicAppleScript",
                code: details[NSAppleScript.errorNumber] as? Int ?? -1,
                userInfo: [NSLocalizedDescriptionKey: details[NSAppleScript.errorMessage] as? String ?? "Music.app không phản hồi."]
            )
        }
    }
    if Thread.isMainThread { block() } else { DispatchQueue.main.sync(execute: block) }
    if let failure { throw failure }
    return result
}

private func appleEventStrings(_ descriptor: NSAppleEventDescriptor?) -> [String] {
    guard let descriptor else { return [] }
    if descriptor.numberOfItems == 0 {
        return descriptor.stringValue.map { [$0] } ?? []
    }
    return (1...descriptor.numberOfItems).compactMap { descriptor.atIndex($0)?.stringValue }
}

private func normalizedText(_ value: String) -> String {
    value.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current)
        .trimmingCharacters(in: .whitespacesAndNewlines)
        .lowercased()
}

private func albumTitleMatches(_ candidate: String, wanted: String, artist: String, resolver: NativeAlbumGroupResolver) -> Bool {
    let candidate = normalizedText(resolver.canonicalTitle(artist: artist, album: candidate))
    let wanted = normalizedText(resolver.canonicalTitle(artist: artist, album: wanted))
    guard !candidate.isEmpty, !wanted.isEmpty else { return false }
    return candidate == wanted || candidate.hasPrefix(wanted + " (") || wanted.hasPrefix(candidate + " (")
}

private func persistentIDMatches(_ value: NSNumber, raw: String) -> Bool {
    let raw = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        .replacingOccurrences(of: "0x", with: "", options: [.caseInsensitive, .anchored])
        .uppercased()
    guard !raw.isEmpty else { return false }
    if persistentID(value) == raw { return true }
    if let decimal = UInt64(raw, radix: 10), decimal == value.uint64Value { return true }
    if let hexadecimal = UInt64(raw, radix: 16), hexadecimal == value.uint64Value { return true }
    return false
}

private let musicStatsTemporaryQueueNames: Set<String> = [
    "Sổ Nghe Nhạc Queue", "Sổ Nghe Nhạc Queue 2",
]

private func isMusicStatsTemporaryQueue(_ playlist: ITLibPlaylist) -> Bool {
    musicStatsTemporaryQueueNames.contains(playlist.name)
}

struct MacQueueEntry: Decodable {
    var persistentId: String?
    var artist: String?
    var title: String?
    var album: String?

    static func decode(items: String?, ids: [String]) throws -> [Self] {
        guard let items else { return ids.map { Self(persistentId: $0) } }
        return try JSONDecoder().decode([Self].self, from: Data(items.utf8))
    }
}

private final class MusicLibraryStore {
    private let lock = NSLock()
    private var bridgePort: UInt16 = 8765
    private var library: ITLibrary?
    private var historyCache: [[String: Any]] = []
    private var historyCacheDate = Date.distantPast
    private var playlistSnapshotCache: [String: Any]?
    private var playlistSnapshotCacheDate = Date.distantPast
    private var dislikedIDsCache: Set<String> = []
    private var dislikedIDsCacheDate = Date.distantPast

    func rememberPlaylistDescription(id: String, description: String) {
        var descriptions = UserDefaults.standard.dictionary(forKey: "statsManagedPlaylistDescriptions") as? [String: String] ?? [:]
        descriptions[id] = description
        UserDefaults.standard.set(descriptions, forKey: "statsManagedPlaylistDescriptions")
        playlistSnapshotCache = nil
    }

    func setBridgePort(_ port: UInt16) {
        bridgePort = port
    }

    private func loadedLibrary() throws -> ITLibrary {
        lock.lock()
        defer { lock.unlock() }
        if let library { return library }
        let loaded = try ITLibrary(apiVersion: "1.0")
        library = loaded
        return loaded
    }

    func reload() {
        lock.lock()
        _ = library?.reloadData()
        historyCache = []
        historyCacheDate = .distantPast
        playlistSnapshotCache = nil
        playlistSnapshotCacheDate = .distantPast
        dislikedIDsCache = []
        dislikedIDsCacheDate = .distantPast
        lock.unlock()
    }

    func invalidatePlaylistUsageSnapshot() {
        lock.lock()
        playlistSnapshotCache = nil
        playlistSnapshotCacheDate = .distantPast
        lock.unlock()
    }

    private func dislikedPersistentIDs() -> Set<String> {
        if Date().timeIntervalSince(dislikedIDsCacheDate) < 60 { return dislikedIDsCache }
        let source = """
        tell application "Music"
          set matches to every track of library playlist 1 whose disliked is true
          set ids to {}
          repeat with t in matches
            set end of ids to persistent ID of t
          end repeat
          return ids
        end tell
        """
        do {
            dislikedIDsCache = Set(try appleEventStrings(runMusicScript(source)).map { $0.uppercased() })
            dislikedIDsCacheDate = Date()
        } catch {
            // Keep the last successful snapshot when Music automation is temporarily unavailable.
        }
        return dislikedIDsCache
    }

    private func cachedDislikedPersistentIDs() -> Set<String> {
        dislikedIDsCache
    }

    func item(id rawID: String, artist: String = "", title: String = "", album: String = "") throws -> ITLibMediaItem? {
        let library = try loadedLibrary()
        if let match = library.allMediaItems.first(where: { persistentIDMatches($0.persistentID, raw: rawID) }) {
            if title.isEmpty || normalizedText(match.title) == normalizedText(title),
                  artist.isEmpty || normalizedText(match.artist?.name ?? "") == normalizedText(artist)
                    || normalizedText(match.album.albumArtist ?? "") == normalizedText(artist),
                  album.isEmpty || albumTitleMatches(match.album.title ?? "", wanted: album,
                    artist: match.album.albumArtist ?? match.artist?.name ?? artist,
                    resolver: CloudPlayStore.shared.localAlbumGroupResolver()) { return match }
        }
        let wantedArtist = normalizedText(artist)
        let wantedTitle = normalizedText(title)
        guard !wantedTitle.isEmpty else { return nil }
        let titleMatches = library.allMediaItems.filter { item in
            normalizedText(item.title) == wantedTitle
        }
        let artistMatches = titleMatches.filter { item in
            let itemArtist = normalizedText(item.artist?.name ?? "")
            let albumArtist = normalizedText(item.album.albumArtist ?? "")
            return wantedArtist.isEmpty || itemArtist == wantedArtist || albumArtist == wantedArtist
        }
        let matches = artistMatches
        if album.isEmpty { return matches.count == 1 ? matches[0] : nil }
        let groups = CloudPlayStore.shared.localAlbumGroupResolver()
        let albumMatches = matches.filter {
            albumTitleMatches($0.album.title ?? "", wanted: album, artist: $0.album.albumArtist ?? $0.artist?.name ?? artist, resolver: groups)
        }
        return albumMatches.count == 1 ? albumMatches[0] : nil
    }

    func queueItems(_ ids: [String]) throws -> [ITLibMediaItem] {
        let wanted = Set(ids)
        var items: [String: ITLibMediaItem] = [:]
        for item in try loadedLibrary().allMediaItems {
            let id = persistentID(item.persistentID)
            if wanted.contains(id) { items[id] = item }
        }
        return ids.compactMap { items[$0] }
    }

    func playlist(id rawID: String) throws -> ITLibPlaylist? {
        try loadedLibrary().allPlaylists.first { persistentIDMatches($0.persistentID, raw: rawID) }
    }

    func albumItem(artist: String, album: String) throws -> ITLibMediaItem? {
        let wantedArtist = normalizedText(artist)
        let groups = CloudPlayStore.shared.localAlbumGroupResolver()
        return try loadedLibrary().allMediaItems.first { item in
            let itemArtist = normalizedText(item.artist?.name ?? "")
            let albumArtist = normalizedText(item.album.albumArtist ?? "")
            return albumTitleMatches(item.album.title ?? "", wanted: album, artist: item.album.albumArtist ?? item.artist?.name ?? artist, resolver: groups)
                && (wantedArtist.isEmpty || itemArtist == wantedArtist || albumArtist == wantedArtist)
        }
    }

    func albumItems(artist: String, album: String, startID: String = "", startTitle: String = "") throws -> [ITLibMediaItem] {
        let startItem = try item(id: startID, artist: artist, title: startTitle, album: album)
        let resolvedAlbum = startItem?.album.title ?? album
        let resolvedArtist = startItem?.album.albumArtist ?? startItem?.artist?.name ?? artist
        let wantedArtist = normalizedText(resolvedArtist)
        let groups = CloudPlayStore.shared.localAlbumGroupResolver()
        return try loadedLibrary().allMediaItems.filter { item in
            guard item.mediaKind.rawValue == 2 else { return false }
            let itemArtist = normalizedText(item.artist?.name ?? "")
            let albumArtist = normalizedText(item.album.albumArtist ?? "")
            return albumTitleMatches(item.album.title ?? "", wanted: resolvedAlbum, artist: item.album.albumArtist ?? item.artist?.name ?? resolvedArtist, resolver: groups)
                && (wantedArtist.isEmpty || itemArtist == wantedArtist || albumArtist == wantedArtist)
        }.sorted {
            $0.album.discNumber == $1.album.discNumber
                ? $0.trackNumber < $1.trackNumber
                : $0.album.discNumber < $1.album.discNumber
        }
    }

    private func primaryLibraryPersistentIDs(_ library: ITLibrary) throws -> Set<String> {
        let primary = library.allPlaylists.first { playlist in
            if #available(macOS 12.0, *), playlist.isPrimary { return true }
            return playlist.isMaster
        }
        guard let primary else {
            // allMediaItems also contains Apple Music catalogue rows referenced
            // only by playlists. Without the primary Library playlist their
            // membership is unknown, so fail instead of marking every row as
            // owned and replacing the last verified local state.
            throw NSError(domain: "StatsMac.Library", code: 1,
                          userInfo: [NSLocalizedDescriptionKey: "Primary Music library is unavailable"])
        }
        return Set(primary.items.compactMap { item -> String? in
            guard item.mediaKind.rawValue == 2 else { return nil }
            return persistentID(item.persistentID)
        })
    }

    func localLibraryJSON() throws -> [[String: Any]] {
        // Library identity is needed during app startup. Do not block it behind
        // Music.app's expensive AppleScript dislike scan; playlist snapshots
        // refresh that cache separately and subsequent reads still reuse it.
        let library = try loadedLibrary()
        let primaryIDs = try primaryLibraryPersistentIDs(library)
        let dislikedIDs = cachedDislikedPersistentIDs()
        return library.allMediaItems.compactMap { item -> [String: Any]? in
            guard item.mediaKind.rawValue == 2, !item.title.isEmpty else { return nil }
            let id = persistentID(item.persistentID)
            // /library-local is the complete current-library identity source.
            // Playlist-only catalogue rows stay available through the separate
            // playlist snapshot, but must never be promoted into this route by
            // older clients that do not understand an explicit false flag.
            guard primaryIDs.contains(id) else { return nil }
            var row: [String: Any] = [
                "id": id, "apple_pid": id, "persistentId": id,
                "title": item.title, "artist": item.artist?.name ?? "",
                "album": item.album.title ?? "", "album_artist": item.album.albumArtist ?? item.artist?.name ?? "",
                "duration_s": Double(item.totalTime) / 1000.0, "year": item.year,
                "apple_plays": item.playCount, "my_rating": item.rating,
                "in_library": 1, "inLibrary": true,
                "disliked": dislikedIDs.contains(id),
            ]
            if let date = isoDate(item.addedDate) { row["date_added"] = date }
            if let date = isoDate(item.lastPlayedDate) { row["last_played"] = date }
            return row
        }
    }

    /// Primitive, exact-PID snapshot used by the bounded Mac foreground
    /// recovery pass. ITLibrary is refreshed once, then only counters and
    /// timestamps cross into the SQLite queue.
    func nativePlaySamples(
        intent: NativeBonusPlayIntent?, observedStartedAt: Double?
    ) throws -> [NativeLibraryPlaySample] {
        reload()
        let library = try loadedLibrary()
        let primaryIDs = try primaryLibraryPersistentIDs(library)
        return library.allMediaItems.compactMap { item -> NativeLibraryPlaySample? in
            guard item.mediaKind.rawValue == 2, !item.title.isEmpty else { return nil }
            let id = persistentID(item.persistentID)
            guard primaryIDs.contains(id) else { return nil }
            let matchingIntent: NativeBonusPlayIntent? = intent.flatMap { value -> NativeBonusPlayIntent? in
                guard value.matches(persistentId: id, trackId: nil),
                      let acceptedAt = observedStartedAt,
                      let lastPlayedAt = item.lastPlayedDate?.timeIntervalSince1970,
                      lastPlayedAt >= acceptedAt - 5,
                      lastPlayedAt - acceptedAt <= 86_400 else { return nil }
                return value
            }
            return NativeLibraryPlaySample(
                persistentId: id,
                playCount: item.playCount,
                lastPlayedAt: item.lastPlayedDate?.timeIntervalSince1970,
                trackId: matchingIntent?.trackId,
                title: item.title,
                artist: item.artist?.name ?? "",
                album: item.album.title,
                duration: max(0, Int((Double(item.totalTime) / 1_000.0).rounded())),
                observedStartedAt: matchingIntent == nil ? nil : observedStartedAt,
                intentId: matchingIntent?.intentId,
                intentAction: matchingIntent?.action,
                sourcePosition: matchingIntent?.source.sourceIndex
            )
        }
    }

    func playlistSnapshotJSON() throws -> [String: Any] {
        if let playlistSnapshotCache,
           Date().timeIntervalSince(playlistSnapshotCacheDate) < 60 {
            return playlistSnapshotCache
        }
        // This route is used by the post-paint roster seed. Never synchronously
        // hop to AppKit's main thread for AppleScript enrichment here: the
        // verified server/SQLite roster supplies descriptions, while the last
        // successful dislike cache remains valid for immediate track rows.
        _ = cachedDislikedPersistentIDs()
        let library = try loadedLibrary()
        let primaryIDs = try primaryLibraryPersistentIDs(library)
        let allPlaylists = library.allPlaylists
        let playlistByID = Dictionary(allPlaylists.map { ($0.persistentID.uint64Value, $0) }, uniquingKeysWith: { first, _ in first })
        func folderPath(for playlist: ITLibPlaylist) -> String {
            var parts: [String] = []
            var visited: Set<UInt64> = [playlist.persistentID.uint64Value]
            var parentID = playlist.parentID?.uint64Value
            while let id = parentID, visited.insert(id).inserted, let parent = playlistByID[id] {
                parts.insert(parent.name, at: 0)
                parentID = parent.parentID?.uint64Value
            }
            return parts.isEmpty ? "Apple Music" : parts.joined(separator: " / ")
        }
        let playlists = allPlaylists.filter {
            $0.isVisible && $0.kind.rawValue != 3 && !isMusicStatsTemporaryQueue($0)
        }
        let usageByID = CloudPlayStore.shared.playlistUsageMetrics()
        var tracks: [String: [String: Any]] = [:]
        let playlistRows: [[String: Any]] = playlists.map { playlist in
            let ids = playlist.items.compactMap { item -> String? in
                guard item.mediaKind.rawValue == 2 else { return nil }
                let id = persistentID(item.persistentID)
                if tracks[id] == nil { tracks[id] = trackJSON(item, inLibrary: primaryIDs.contains(id)) }
                return id
            }
            let folder = folderPath(for: playlist)
            var row: [String: Any] = [
                "id": persistentID(playlist.persistentID), "name": playlist.name,
                "favourite": playlist.distinguishedKind == .kindLovedSongs,
                "folder": folder, "path": folder, "items": ids,
            ]
            if let description = (UserDefaults.standard.dictionary(forKey: "statsManagedPlaylistDescriptions") as? [String: String])?[persistentID(playlist.persistentID)] {
                row["description"] = description
            }
            if let usage = usageByID[persistentID(playlist.persistentID)] {
                row["usageDays"] = usage.days
                row["usageTrackDays"] = usage.trackDays
                row["usageTrackKeysByDay"] = usage.trackKeysByDay
                row["usageActivity"] = usage.activity
                row["usageSessions"] = usage.validSessions
                row["usageDepthSum"] = usage.depthSum
                if let lastPlayedAt = usage.lastPlayedAt { row["usageLastPlayedAt"] = lastPlayedAt }
            }
            return row
        }
        let snapshot: [String: Any] = [
            "exportedAt": ISO8601DateFormatter().string(from: Date()),
            "source": "macOS Media Library", "folderTreeVersion": 1,
            "folders": Array(Set(playlistRows.compactMap { $0["folder"] as? String } + allPlaylists.filter { $0.kind.rawValue == 3 }.map { p in
                let parent = folderPath(for: p)
                return parent == "Apple Music" ? p.name : parent + " / " + p.name
            })).sorted(),
            "playlists": playlistRows, "tracks": tracks,
        ]
        playlistSnapshotCache = snapshot
        playlistSnapshotCacheDate = Date()
        return snapshot
    }

    func playlistTracksJSON(id: String) throws -> [[String: Any]] {
        guard let playlist = try playlist(id: id) else { return [] }
        let dislikedIDs = dislikedPersistentIDs()
        let primaryIDs = try primaryLibraryPersistentIDs(loadedLibrary())
        return playlist.items.filter { $0.mediaKind.rawValue == 2 }.map { item in
            let id = persistentID(item.persistentID)
            var row: [String: Any] = [
                "id": id, "persistentID": id,
                "title": item.title, "subtitle": item.artist?.name ?? "", "year": String(item.year),
                "inLibrary": primaryIDs.contains(id), "disliked": dislikedIDs.contains(id),
            ]
            if let date = isoDate(item.lastPlayedDate) { row["lastPlayed"] = date }
            return row
        }
    }

    func systemHistoryJSON(excluding currentID: String, limit: Int = 30) throws -> [[String: Any]] {
        if historyCache.isEmpty || Date().timeIntervalSince(historyCacheDate) >= 60 {
            let rows = try loadedLibrary().allMediaItems.compactMap { item -> (Date, [String: Any])? in
                guard item.mediaKind.rawValue == 2,
                      !item.title.isEmpty,
                      let lastPlayed = item.lastPlayedDate else { return nil }
                let id = persistentID(item.persistentID)
                var row = trackJSON(item)
                row["id"] = id
                row["statsLine"] = ""
                row["current"] = false
                row["lastPlayed"] = isoDate(lastPlayed)
                return (lastPlayed, row)
            }
            historyCache = rows.sorted { $0.0 > $1.0 }.prefix(max(limit + 1, 31)).map(\.1)
            historyCacheDate = Date()
        }
        return historyCache
            .filter { ($0["id"] as? String) != currentID }
            .prefix(limit)
            .reversed()
            .map { $0 }
    }

    func artwork(id: String) throws -> (Data, String)? {
        guard let requestedItem = try item(id: id) else { return nil }
        let sourceItem: ITLibMediaItem
        if requestedItem.artwork?.imageData != nil {
            sourceItem = requestedItem
        } else {
            let wantedAlbum = requestedItem.album.title ?? ""
            let wantedArtist = normalizedText(requestedItem.album.albumArtist ?? requestedItem.artist?.name ?? "")
            let groups = CloudPlayStore.shared.localAlbumGroupResolver()
            sourceItem = try loadedLibrary().allMediaItems.first { candidate in
                guard candidate.mediaKind.rawValue == 2, candidate.artwork?.imageData != nil else { return false }
                let candidateArtist = normalizedText(candidate.album.albumArtist ?? candidate.artist?.name ?? "")
                return albumTitleMatches(
                    candidate.album.title ?? "",
                    wanted: wantedAlbum,
                    artist: candidate.album.albumArtist ?? candidate.artist?.name ?? "",
                    resolver: groups
                ) && (wantedArtist.isEmpty || candidateArtist == wantedArtist)
            } ?? requestedItem
        }
        guard let artwork = sourceItem.artwork, let data = artwork.imageData else { return nil }
        let contentType: String
        switch artwork.imageDataFormat {
        case let format where format.rawValue == 6: contentType = "image/png"
        case let format where format.rawValue == 4: contentType = "image/gif"
        case let format where format.rawValue == 8: contentType = "image/tiff"
        default: contentType = "image/jpeg"
        }
        return (data as Data, contentType)
    }

    func albumTracksJSON(artist: String, album: String) throws -> [String: Any] {
        let wantedArtist = artist.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current)
        let wantedAlbum = album.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current)
        let items = try loadedLibrary().allMediaItems.filter { item in
            guard item.mediaKind.rawValue == 2 else { return false }
            let itemArtist = (item.artist?.name ?? "").folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current)
            let albumArtist = (item.album.albumArtist ?? "").folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current)
            let itemAlbum = (item.album.title ?? "").folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current)
            return itemAlbum == wantedAlbum && (wantedArtist.isEmpty || itemArtist == wantedArtist || albumArtist == wantedArtist)
        }.sorted {
            $0.album.discNumber == $1.album.discNumber
                ? $0.trackNumber < $1.trackNumber
                : $0.album.discNumber < $1.album.discNumber
        }
        guard !items.isEmpty else { return ["status": "not_found", "tracks": []] }
        let tracks: [[String: Any]] = items.map { item in
            [
                "id": persistentID(item.persistentID), "title": item.title,
                "artist": item.artist?.name ?? artist,
                "disc": max(1, item.album.discNumber), "trackNumber": max(1, item.trackNumber),
                "duration_s": Double(item.totalTime) / 1000.0,
            ]
        }
        let coverItem = items.first { $0.artwork?.imageData != nil }
        var result: [String: Any] = ["status": "found", "tracks": tracks, "sourceUrl": ""]
        if let coverItem {
            result["cover"] = "http://127.0.0.1:\(bridgePort)/artwork?pid=\(persistentID(coverItem.persistentID))"
        }
        return result
    }

    func trackJSON(_ item: ITLibMediaItem, inLibrary: Bool? = nil) -> [String: Any] {
        let id = persistentID(item.persistentID)
        var row: [String: Any] = [
            "title": item.title, "artist": item.artist?.name ?? "", "album": item.album.title ?? "",
            "albumArtist": item.album.albumArtist ?? item.artist?.name ?? "",
            "duration": Double(item.totalTime) / 1000.0, "year": item.year,
            "persistentId": id, "disliked": dislikedIDsCache.contains(id),
        ]
        if let inLibrary { row["inLibrary"] = inLibrary }
        if let grouping = item.grouping?.trimmingCharacters(in: .whitespacesAndNewlines), !grouping.isEmpty {
            row["grouping"] = grouping
        }
        if let date = isoDate(item.lastPlayedDate) { row["lastPlayed"] = date }
        return row
    }
}

struct MacNativePlaybackSample: Equatable {
    let persistentID: String
    let title: String
    let artist: String
    let album: String
    let duration: Double
    let elapsed: Double
    let playing: Bool
    var stopped = false
}

struct MacNativePlaybackCheckpoint: Codable, Equatable {
    let persistentID: String
    let title: String
    let artist: String
    let album: String
    let duration: Double
    let startedAt: Double
    let firstElapsed: Double
    let latestElapsed: Double
    let observedAt: Double
    let accumulatedProgress: Double
    let wasPlaying: Bool
    let startedNearBeginning: Bool
    let disqualifiedBySeek: Bool
    let armed: Bool
    let intentID: String?
    let intentAction: String?
    let intentTrackID: String?
    let sourcePosition: Int?
}

struct MacNativePlaybackCompletion: Equatable {
    let checkpoint: MacNativePlaybackCheckpoint
    let completedAt: Int

    var eventID: String {
        let boundary = Int64(((checkpoint.startedAt + checkpoint.duration) * 1_000).rounded())
        let macOSMajor = ProcessInfo.processInfo.operatingSystemVersion.majorVersion
        return "native-library:macos\(macOSMajor)-\(checkpoint.persistentID.lowercased()):\(boundary)"
    }
}

enum MacNativePlaybackTracker {
    private static let maximumContinuousObservationGap: Double = 6

    private static func requiredProgress(duration: Double) -> Double {
        min(15, max(7, duration * 0.08))
    }

    private static func newCheckpoint(
        sample: MacNativePlaybackSample,
        now: Double,
        intent: NativeBonusPlayIntent?
    ) -> MacNativePlaybackCheckpoint {
        let nearBeginning = sample.elapsed <= max(5, min(12, sample.duration * 0.1))
        return MacNativePlaybackCheckpoint(
            persistentID: sample.persistentID, title: sample.title, artist: sample.artist,
            album: sample.album, duration: sample.duration,
            startedAt: max(0, now - sample.elapsed), firstElapsed: sample.elapsed,
            latestElapsed: sample.elapsed, observedAt: now, accumulatedProgress: 0,
            wasPlaying: sample.playing, startedNearBeginning: nearBeginning,
            disqualifiedBySeek: false, armed: false,
            intentID: intent?.intentId, intentAction: intent?.action,
            intentTrackID: intent?.trackId, sourcePosition: intent?.source.sourceIndex
        )
    }

    private static func completion(
        _ checkpoint: MacNativePlaybackCheckpoint,
        now: Double
    ) -> MacNativePlaybackCompletion? {
        guard checkpoint.armed, !checkpoint.disqualifiedBySeek, checkpoint.duration > 0 else { return nil }
        let observationGap = max(0, now - checkpoint.observedAt)
        // The process-owned timer normally observes every two seconds. Never
        // extrapolate an armed checkpoint across a process death, long sleep,
        // or a blocked automation gap; the exact-PID play-count recovery pass
        // is the only authority for those discontinuities.
        guard observationGap <= maximumContinuousObservationGap else { return nil }
        let elapsedSinceSample = checkpoint.wasPlaying ? observationGap : 0
        let estimatedElapsed = checkpoint.latestElapsed + elapsedSinceSample
        guard estimatedElapsed >= checkpoint.duration - 2.5 else { return nil }
        // Reaching a near-end timestamp is not enough: Music can briefly
        // publish a terminal-looking position when a partially played item is
        // changed. Require almost the whole track to have been observed as
        // continuous forward progress before creating a durable play.
        let minimumObservedProgress = checkpoint.duration - max(8, checkpoint.duration * 0.05)
        guard checkpoint.accumulatedProgress + elapsedSinceSample >= minimumObservedProgress else { return nil }
        return MacNativePlaybackCompletion(
            checkpoint: checkpoint,
            // `startedAt + duration` is not a completion clock when a user
            // pauses. The observed terminal transition is authoritative and
            // remains within one monitor interval of the Music event.
            completedAt: max(Int(checkpoint.startedAt.rounded()), Int(now.rounded()))
        )
    }

    // A near-end identity change may precede Music's library update. Only
    // corroborate this exact occurrence against Music after reaching the end.
    // Seeking changes observed progress, but does not cancel a completed listen.
    static func expectedLibraryEnd(_ checkpoint: MacNativePlaybackCheckpoint) -> Double? {
        let remaining = checkpoint.duration - checkpoint.latestElapsed
        guard checkpoint.armed, checkpoint.wasPlaying,
              remaining >= -2.5, remaining <= 15,
              checkpoint.accumulatedProgress >= requiredProgress(duration: checkpoint.duration)
        else { return nil }
        return checkpoint.observedAt + max(0, remaining)
    }

    static func confirmedLibraryEnd(_ checkpoint: MacNativePlaybackCheckpoint, playedAt: Double) -> MacNativePlaybackCompletion? {
        guard let expected = expectedLibraryEnd(checkpoint), abs(expected - playedAt) <= 4,
              playedAt >= checkpoint.startedAt else { return nil }
        return MacNativePlaybackCompletion(checkpoint: checkpoint, completedAt: Int(playedAt.rounded()))
    }

    static func observe(
        checkpoint: MacNativePlaybackCheckpoint?,
        sample: MacNativePlaybackSample?,
        now: Double,
        intent: NativeBonusPlayIntent?
    ) -> (checkpoint: MacNativePlaybackCheckpoint?, completion: MacNativePlaybackCompletion?) {
        guard let sample, !sample.persistentID.isEmpty, sample.duration > 0 else {
            return (nil, checkpoint.flatMap { completion($0, now: now) })
        }
        guard let previous = checkpoint else {
            return (newCheckpoint(sample: sample, now: now, intent: intent), nil)
        }
        guard previous.persistentID.caseInsensitiveCompare(sample.persistentID) == .orderedSame else {
            return (
                newCheckpoint(sample: sample, now: now, intent: intent),
                completion(previous, now: now)
            )
        }

        let wall = max(0, now - previous.observedAt)
        let forward = sample.elapsed - previous.latestElapsed
        // At the end of a queue Music may retain the PID but reset position to zero.
        // Evaluate the last playing checkpoint before replacing its elapsed position.
        if sample.stopped, sample.elapsed < 1, previous.wasPlaying,
           previous.latestElapsed + wall >= previous.duration,
           let finished = completion(previous, now: now) {
            return (nil, finished)
        }
        let repeated = sample.playing && sample.elapsed <= 5
            && previous.latestElapsed >= previous.duration - 2.5
        if repeated {
            return (
                newCheckpoint(sample: sample, now: now, intent: intent),
                completion(previous, now: now)
            )
        }
        let seekedForward = forward > wall + 4
        let validForward = previous.wasPlaying && sample.playing && forward > 0 && !seekedForward
            ? min(forward, wall + 1) : 0
        // Rewinding within one track keeps the selected intent. Re-observing
        // the same seconds must not inflate progress toward a completion.
        let progress = max(0, previous.accumulatedProgress + min(0, forward)) + validForward
        let disqualified = previous.disqualifiedBySeek || seekedForward
        let armed = previous.armed || (
            progress >= requiredProgress(duration: previous.duration)
        )
        let updated = MacNativePlaybackCheckpoint(
            persistentID: previous.persistentID, title: previous.title, artist: previous.artist,
            album: previous.album, duration: previous.duration, startedAt: previous.startedAt,
            firstElapsed: previous.firstElapsed, latestElapsed: sample.elapsed,
            observedAt: now, accumulatedProgress: progress, wasPlaying: sample.playing,
            startedNearBeginning: previous.startedNearBeginning,
            disqualifiedBySeek: disqualified, armed: armed,
            intentID: previous.intentID, intentAction: previous.intentAction,
            intentTrackID: previous.intentTrackID, sourcePosition: previous.sourcePosition
        )
        let stoppedAtEnd = previous.wasPlaying && !sample.playing
            && sample.elapsed >= sample.duration - 2.5
        return stoppedAtEnd ? (nil, completion(updated, now: now)) : (updated, nil)
    }
}

enum MacBonusIntentLifetime {
    static let maximumAge: Double = 24 * 3_600

    static func isActive(acceptedAt: Int, now: Double = Date().timeIntervalSince1970) -> Bool {
        let age = now - Double(acceptedAt)
        return age >= -5 && age < maximumAge
    }
}

// Display-only history fed by durable completions, independent of WebView polling.
final class MacQueueCompletionHistory {
    private let lock = NSLock()
    private var entries: [(String, [String: Any])] = []
    private let defaults: UserDefaults?
    private let storageKey = "statsMacQueueCompletionHistoryV1"
    init(defaults: UserDefaults? = nil) {
        self.defaults = defaults
        if let saved = defaults?.array(forKey: storageKey) as? [[String: Any]] {
            entries = saved.suffix(30).compactMap { value in
                guard let id = value["eventID"] as? String, let row = value["row"] as? [String: Any] else { return nil }
                return (id, row)
            }
        }
    }
    private func persist() {
        defaults?.set(entries.map { ["eventID": $0.0, "row": $0.1] as [String: Any] }, forKey: storageKey)
    }
    func append(eventID: String, row: [String: Any]) {
        lock.lock(); defer { lock.unlock() }
        guard !entries.contains(where: { $0.0 == eventID }) else { return }
        entries.append((eventID, row))
        if entries.count > 30 { entries.removeFirst(entries.count - 30) }
        persist()
    }
    func snapshot() -> [[String: Any]] {
        lock.lock(); defer { lock.unlock() }
        return entries.map { $0.1 }
    }
    func reset() {
        lock.lock(); defer { lock.unlock() }
        entries.removeAll()
        persist()
    }
}

// Persist the chosen icon even while repeat is disabled. Stop is scoped to one track.
private struct MacRepeatSelection: Codable {
    var mode = "all"
    var enabled = false
    var anchorID: String?
    var onceApplied = false
    var clearOncePending = false
    var isStopEnabled: Bool { mode == "stop-after-current" && enabled }

    mutating func choose(_ mode: String, enabled: Bool, currentID: String?) {
        let retainsStop = isStopEnabled && mode == self.mode && enabled && anchorID == currentID
        if onceApplied && !retainsStop { clearOncePending = true }
        self.mode = mode; self.enabled = enabled
        anchorID = isStopEnabled ? currentID : nil
        if !retainsStop { onceApplied = false }
    }

    mutating func observe(currentID: String?, stopped: Bool) {
        guard isStopEnabled else { return }
        // Pause keeps the mode armed. Natural stop or choosing another track consumes it.
        if stopped || currentID != anchorID {
            clearOncePending = clearOncePending || onceApplied
            mode = "all"; enabled = false; anchorID = nil; onceApplied = false
        }
    }
}

private final class MusicController {
    private let repeatSelectionLock = NSRecursiveLock()
    private let repeatSelectionKey = "statsMacRepeatSelectionV1"
    private var repeatSelectionState: MacRepeatSelection = {
        guard let data = UserDefaults.standard.data(forKey: "statsMacRepeatSelectionV1"),
              let state = try? JSONDecoder().decode(MacRepeatSelection.self, from: data) else { return MacRepeatSelection() }
        return state
    }()

    private func saveRepeatSelection() {
        if let data = try? JSONEncoder().encode(repeatSelectionState) {
            UserDefaults.standard.set(data, forKey: repeatSelectionKey)
        }
    }

    // No track argument: Music resumes the same occurrence without rebuilding its queue.
    // Never issue play while paused; deferred arming is applied when playback resumes.
    private func setPlayOnce(_ once: Bool, expectedID: String) throws -> Bool {
        let result = try run("""
        tell application "Music"
          if player state is not playing then return false
          if (persistent ID of current track) is not "\(scriptString(expectedID))" then return false
          play once \(once ? "true" : "false")
          return true
        end tell
        """)
        return result?.booleanValue == true
    }

    func repeatSelection(mode: String? = nil, enabled: Bool = false) throws -> [String: Any] {
        repeatSelectionLock.lock(); defer { repeatSelectionLock.unlock() }
        if let mode {
            guard ["all", "one", "stop-after-current"].contains(mode) else {
                throw NSError(domain: "MusicBridge", code: 400, userInfo: [NSLocalizedDescriptionKey: "Chế độ lặp không hợp lệ."])
            }
            let sample = try currentNativePlaybackSample()
            if mode == "stop-after-current" && enabled && sample == nil {
                throw NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "Chưa có bài hiện tại để dừng sau khi phát."])
            }
            var next = repeatSelectionState
            next.choose(mode, enabled: enabled, currentID: sample?.persistentID)
            let musicRepeat = enabled && mode != "stop-after-current" ? mode : "off"
            _ = try run("tell application \"Music\" to set song repeat to \(musicRepeat)")
            // Publish only after Music accepts the setting. Selection while off is retained.
            repeatSelectionState = next
            saveRepeatSelection()
        }
        try reconcileStopAfterCurrent()
        if !repeatSelectionState.isStopEnabled {
            let actual = try run("tell application \"Music\" to get song repeat as text")?.stringValue ?? "off"
            repeatSelectionState.enabled = actual == "all" || actual == "one"
            if repeatSelectionState.enabled { repeatSelectionState.mode = actual }
            saveRepeatSelection()
        }
        return ["mode": repeatSelectionState.mode, "enabled": repeatSelectionState.enabled,
                "held": repeatSelectionState.isStopEnabled, "supportsStop": true]
    }

    private func reconcileStopAfterCurrent() throws {
        repeatSelectionLock.lock(); defer { repeatSelectionLock.unlock() }
        guard repeatSelectionState.isStopEnabled || repeatSelectionState.clearOncePending else { return }
        // Read inside the lock; an old monitor sample must not consume a newer selection.
        let sample = try currentNativePlaybackSample()
        repeatSelectionState.observe(currentID: sample?.persistentID, stopped: sample?.stopped ?? true)
        saveRepeatSelection()
        guard let sample, sample.playing else { return }
        if repeatSelectionState.isStopEnabled && !repeatSelectionState.onceApplied {
            if try setPlayOnce(true, expectedID: sample.persistentID) {
                repeatSelectionState.onceApplied = true
                repeatSelectionState.clearOncePending = false
                saveRepeatSelection()
            }
        } else if repeatSelectionState.clearOncePending {
            if try setPlayOnce(false, expectedID: sample.persistentID) {
                repeatSelectionState.clearOncePending = false
                saveRepeatSelection()
            }
        }
    }


    private struct ActiveBonusIntent: Codable {
        let intent: NativeBonusPlayIntent
        let acceptedAt: Int
        let selectedQueueIndex: Int?
    }
    private let library: MusicLibraryStore
    private var currentTrack: [String: Any]?
    private var currentTrackID = ""
    private var sessionHistory: [[String: Any]] = []
    private var managedQueue: [ITLibMediaItem] = []
    private var managedQueuePreservedOnClear: [Bool] = []
    private let queueCompletionHistory = MacQueueCompletionHistory(defaults: .standard)
    private var managedQueueIndex = 0
    private var managedQueueTitle = ""
    private var managedQueueApplePlaylistID = ""
    private var virtualShuffle = false
    private let activeBonusIntentKey = "statsMacActiveBonusPlayIntentV1"
    private let nativePlaybackCheckpointKey = "statsMacNativePlaybackCheckpointV1"
    private let nativeMonitorQueue = DispatchQueue(
        label: "com.minlab.musicstats.native-playback-monitor", qos: .utility
    )
    private var nativeMonitorStarted = false
    private var nativeMonitorGeneration = UUID()
    private var nativeRecoveryScheduled = false
    private var lastNativeRecoveryAt = Date.distantPast
    private var activeTemporaryQueueSlot = -1
    private let temporaryQueueMarkers = ["com.minlab.musicstats.queue.a", "com.minlab.musicstats.queue.b"]
    private let temporaryQueueNames = ["Sổ Nghe Nhạc Queue", "Sổ Nghe Nhạc Queue 2"]
    init(library: MusicLibraryStore) {
        self.library = library
    }

    func acceptBonusIntent(_ intent: NativeBonusPlayIntent, selectedQueueIndex: Int? = nil) -> Bool {
        guard intent.isEligible else { return false }
        if let previous = activeBonusIntent(), previous.intent.intentId != intent.intentId {
            _ = CloudPlayStore.shared.updateBonusIntent(previous.intent.intentId, status: "superseded")
        }
        let active = ActiveBonusIntent(intent: intent, acceptedAt: Int(Date().timeIntervalSince1970),
                                       selectedQueueIndex: selectedQueueIndex)
        guard let data = try? JSONEncoder().encode(active) else { return false }
        UserDefaults.standard.set(data, forKey: activeBonusIntentKey)
        return CloudPlayStore.shared.updateBonusIntent(intent.intentId, status: "accepted")
    }

    func cancelBonusIntent(_ intentID: String) {
        if activeBonusIntent()?.intent.intentId == intentID {
            UserDefaults.standard.removeObject(forKey: activeBonusIntentKey)
        }
        _ = CloudPlayStore.shared.updateBonusIntent(intentID, status: "cancelled")
    }

    func clearQueueWideBonusIntentIfNeeded() {
        if let active = activeBonusIntent(), active.intent.isQueueWide {
            UserDefaults.standard.removeObject(forKey: activeBonusIntentKey)
            _ = CloudPlayStore.shared.updateBonusIntent(active.intent.intentId, status: "superseded")
        }
    }

    func reconcileTemporaryQueuesOnStartup() {
        let source = """
        tell application "Music"
          set activeMarker to ""
          set activePlaylistID to ""
          try
            set activeMarker to description of current playlist
            set activePlaylistID to persistent ID of current playlist
          end try
          if activePlaylistID is "" or activeMarker is missing value then return {"", "", 0}
          set removedCount to 0
          repeat with queueMarker in {"\(scriptString(temporaryQueueMarkers[0]))", "\(scriptString(temporaryQueueMarkers[1]))"}
            if (queueMarker as text) is not activeMarker then
              set staleQueues to (every user playlist whose description is (queueMarker as text))
              repeat with staleQueue in staleQueues
                delete staleQueue
                set removedCount to removedCount + 1
              end repeat
            end if
          end repeat
          return {activeMarker, activePlaylistID, removedCount}
        end tell
        """
        guard let result = try? run(source) else { return }
        let activeMarker = result.atIndex(1)?.stringValue ?? ""
        if let slot = temporaryQueueMarkers.firstIndex(of: activeMarker) {
            activeTemporaryQueueSlot = slot
            managedQueueApplePlaylistID = result.atIndex(2)?.stringValue ?? ""
        } else {
            activeTemporaryQueueSlot = -1
            managedQueueApplePlaylistID = ""
            virtualShuffle = false
        }
        if (result.atIndex(3)?.int32Value ?? 0) > 0 { library.reload() }
    }

    func currentManagedQueueIndex() -> Int? { managedQueue.isEmpty ? nil : managedQueueIndex }

    private func activeBonusIntent() -> ActiveBonusIntent? {
        guard let data = UserDefaults.standard.data(forKey: activeBonusIntentKey) else { return nil }
        guard let value = try? JSONDecoder().decode(ActiveBonusIntent.self, from: data) else {
            UserDefaults.standard.removeObject(forKey: activeBonusIntentKey)
            return nil
        }
        guard MacBonusIntentLifetime.isActive(acceptedAt: value.acceptedAt) else {
            UserDefaults.standard.removeObject(forKey: activeBonusIntentKey)
            _ = CloudPlayStore.shared.updateBonusIntent(value.intent.intentId, status: "expired")
            return nil
        }
        return value
    }

    private func nativePlaybackCheckpoint() -> MacNativePlaybackCheckpoint? {
        guard let data = UserDefaults.standard.data(forKey: nativePlaybackCheckpointKey) else { return nil }
        return try? JSONDecoder().decode(MacNativePlaybackCheckpoint.self, from: data)
    }

    private func saveNativePlaybackCheckpoint(_ checkpoint: MacNativePlaybackCheckpoint?) {
        guard let checkpoint, let data = try? JSONEncoder().encode(checkpoint) else {
            UserDefaults.standard.removeObject(forKey: nativePlaybackCheckpointKey)
            return
        }
        UserDefaults.standard.set(data, forKey: nativePlaybackCheckpointKey)
    }

    private func currentNativePlaybackSample() throws -> MacNativePlaybackSample? {
        let source = """
        tell application "Music"
          set playbackState to player state
          try
            set t to current track
            return {name of t, artist of t, album of t, persistent ID of t, duration of t, player position, (playbackState is playing), (playbackState is stopped)}
          on error
            return {"", "", "", "", 0, 0, (playbackState is playing), (playbackState is stopped)}
          end try
        end tell
        """
        guard let descriptor = try run(source) else { throw NSError(domain: "MusicAppleScript", code: -1) }
        func text(_ index: Int) -> String { descriptor.atIndex(index)?.stringValue ?? "" }
        let persistentID = text(4)
        guard !persistentID.isEmpty, (descriptor.atIndex(5)?.doubleValue ?? 0) > 0 else {
            if descriptor.atIndex(8)?.booleanValue == true { return nil }
            throw NSError(domain: "MusicPlaybackSampleUnavailable", code: 1)
        }
        return MacNativePlaybackSample(
            persistentID: persistentID, title: text(1), artist: text(2), album: text(3),
            duration: max(0, descriptor.atIndex(5)?.doubleValue ?? 0),
            elapsed: max(0, descriptor.atIndex(6)?.doubleValue ?? 0),
            playing: descriptor.atIndex(7)?.booleanValue == true,
            stopped: descriptor.atIndex(8)?.booleanValue == true
        )
    }

    private func persistNativeCompletion(_ completion: MacNativePlaybackCompletion) -> Bool {
        let checkpoint = completion.checkpoint
        guard (try? library.item(id: checkpoint.persistentID)) != nil else { return false }
        let event = CloudPlayEvent(
            eventId: completion.eventID, persistentId: checkpoint.persistentID,
            trackId: checkpoint.intentTrackID, title: checkpoint.title, artist: checkpoint.artist,
            album: checkpoint.album, startedAt: max(0, Int(checkpoint.startedAt.rounded())),
            completedAt: completion.completedAt, duration: max(0, Int(checkpoint.duration.rounded())),
            device: "mac", intentId: checkpoint.intentID,
            intentOrdinal: checkpoint.intentID == nil ? nil : 0,
            startReason: checkpoint.intentAction.map { $0 == "era-journey" ? "era_journey" : ($0 == "play" ? "selected_play" : "selected_play_from_here") },
            sourcePosition: checkpoint.sourcePosition,
            sleepContext: SleepListeningMode.capture(completedAt: completion.completedAt, persistentID: checkpoint.persistentID)
        )
        guard CloudPlayStore.shared.saveMacNativeCompletion(event) else { return false }
        queueCompletionHistory.append(eventID: event.eventId, row: [
            "id": checkpoint.persistentID, "title": checkpoint.title, "artist": checkpoint.artist,
            "album": checkpoint.album, "duration": checkpoint.duration, "current": false,
            "inLibrary": true,
            "lastPlayed": ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: Double(completion.completedAt)))
        ])
        SleepListeningMode.completed(eventID: event.eventId, context: event.sleepContext)
        let playlistUsageChanged = CloudPlayStore.shared.recordPlaylistUsageCompletion(
            device: "mac", eventID: event.eventId,
            persistentID: event.persistentId, completedAt: event.completedAt
        )
        if playlistUsageChanged { library.invalidatePlaylistUsageSnapshot() }
        if let id = checkpoint.intentID,
           let active = activeBonusIntent(),
           active.intent.intentId == id,
           !active.intent.isQueueWide {
            UserDefaults.standard.removeObject(forKey: activeBonusIntentKey)
        }
        signalNativePlayPending()
        return true
    }

    /// Wake the WebView drain immediately after the SQLite event/export/intent
    /// transaction commits.  A single delayed reminder covers a notification
    /// delivered before the page listener is ready or while WebKit is suspended;
    /// the durable native outbox remains the source of truth on relaunch.
    private func signalNativePlayPending() {
        NotificationCenter.default.post(name: .statsNativePlayOutboxChanged, object: nil)
        nativeMonitorQueue.asyncAfter(deadline: .now() + 30) {
            let hasPending = !CloudPlayStore.shared.pendingBonusIntentEvents(limit: 1).isEmpty
                || !CloudPlayStore.shared.pendingInferredNativeEvents(limit: 1).isEmpty
            if hasPending {
                NotificationCenter.default.post(name: .statsNativePlayOutboxChanged, object: nil)
            }
        }
    }

    private let pendingEndKey = "statsMacPendingLibraryEndsV1"
    private func pendingLibraryEnds() -> [MacNativePlaybackCheckpoint] {
        guard let data = UserDefaults.standard.data(forKey: pendingEndKey) else { return [] }
        return (try? JSONDecoder().decode([MacNativePlaybackCheckpoint].self, from: data)) ?? []
    }

    private func storePendingEnds(_ checkpoints: [MacNativePlaybackCheckpoint]) {
        if checkpoints.isEmpty { UserDefaults.standard.removeObject(forKey: pendingEndKey) }
        else if let data = try? JSONEncoder().encode(checkpoints) { UserDefaults.standard.set(data, forKey: pendingEndKey) }
    }

    private func checkPendingLibraryEnds() {
        let pending = pendingLibraryEnds()
        guard !pending.isEmpty else { return }
        let now = Date().timeIntervalSince1970
        let remaining = pending.filter { checkpoint in
            let script = """
            tell application "Music"
              set t to first track of library playlist 1 whose persistent ID is "\(scriptString(checkpoint.persistentID))"
              return played date of t
            end tell
            """
            let date = (try? run(script))?.dateValue
            if let date, let finished = MacNativePlaybackTracker.confirmedLibraryEnd(checkpoint, playedAt: date.timeIntervalSince1970) {
                return !persistNativeCompletion(finished)
            }
            if now - checkpoint.observedAt <= 90 { return true }
            if let id = checkpoint.intentID { cancelBonusIntent(id) }
            return false
        }
        if remaining.count != pending.count { storePendingEnds(remaining) }
    }

    private func observeNativePlayback(_ sample: MacNativePlaybackSample?, now: Double = Date().timeIntervalSince1970) {
        if let sample, sample.playing { SleepListeningMode.noteTrackStarted(persistentID: sample.persistentID) }
        let previous = nativePlaybackCheckpoint()
        let active = activeBonusIntent()
        let matchingIntent = sample.flatMap { sample in
            active.flatMap { value in
                value.intent.matches(persistentId: sample.persistentID, trackId: nil) ? value.intent : nil
            }
        }
        let result = MacNativePlaybackTracker.observe(
            checkpoint: previous, sample: sample, now: now, intent: matchingIntent
        )
        let identityChanged = previous.map { old in
            sample.map { old.persistentID.caseInsensitiveCompare($0.persistentID) != .orderedSame } ?? true
        } ?? false
        let resetAtStop = sample.map { $0.stopped && $0.elapsed < 1 } ?? false
        let reachedBoundary = previous.map { old in
            sample.map { value in
                (!value.playing && value.elapsed >= value.duration - 2.5)
                    || (value.playing && value.elapsed <= 5 && old.latestElapsed >= old.duration - 2.5)
            } ?? false
        } ?? false
        if result.completion == nil, identityChanged || resetAtStop || reachedBoundary, let previous,
           MacNativePlaybackTracker.expectedLibraryEnd(previous) != nil {
            var pending = pendingLibraryEnds()
            if !pending.contains(previous) {
                pending.append(previous)
                storePendingEnds(pending)
                os_log("Checking library end for %{public}@ at %.1f/%.1f", log: nativePlaybackSignpostLog, type: .info,
                       previous.persistentID, previous.latestElapsed, previous.duration)
            }
            if resetAtStop {
                saveNativePlaybackCheckpoint(nil)
                return
            }
        } else if result.completion == nil,
           let abandonedIntent = previous?.intentID,
           identityChanged,
           previous?.intentAction != "era-journey" {
            os_log("Abandoned playback intent for %{public}@; next=%{public}@ elapsed=%.1f progress=%.1f", log: nativePlaybackSignpostLog, type: .info,
                   previous?.persistentID ?? "", sample?.persistentID ?? "no-track", previous?.latestElapsed ?? 0, previous?.accumulatedProgress ?? 0)
            _ = CloudPlayStore.shared.updateBonusIntent(abandonedIntent, status: "cancelled")
            if active?.intent.intentId == abandonedIntent {
                UserDefaults.standard.removeObject(forKey: activeBonusIntentKey)
            }
        }
        if let completion = result.completion {
            if persistNativeCompletion(completion) {
                saveNativePlaybackCheckpoint(result.checkpoint)
                scheduleNativeRecovery(after: 3)
            } else {
                // Keep the exact deterministic checkpoint for a crash-safe retry.
                saveNativePlaybackCheckpoint(completion.checkpoint)
            }
        } else {
            saveNativePlaybackCheckpoint(result.checkpoint)
        }
    }

    private func nativeMonitorTick() -> TimeInterval {
        let signpostID = OSSignpostID(log: nativePlaybackSignpostLog)
        os_signpost(.begin, log: nativePlaybackSignpostLog, name: "MacPlaybackPoll", signpostID: signpostID)
        defer {
            os_signpost(.end, log: nativePlaybackSignpostLog, name: "MacPlaybackPoll", signpostID: signpostID)
        }
        guard !NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.Music").isEmpty else {
            observeNativePlayback(nil)
            return nativePlaybackCheckpoint() == nil ? 15 : 3
        }
        // Poll independent library evidence even when native capture missed
        // a completion. Bound full-library refresh to once a minute.
        if Date().timeIntervalSince(lastNativeRecoveryAt) >= 60 { scheduleNativeRecovery(after: 0) }
        checkPendingLibraryEnds()
        do {
            let sample = try currentNativePlaybackSample()
            observeNativePlayback(sample)
            try reconcileStopAfterCurrent()
            // Two-second observation is only needed while Music is actually
            // advancing. A paused checkpoint is durable and can wait for the
            // low-energy idle probe without occupying the command queue.
            return sample?.playing == true ? 2 : 10
        } catch {
            return nativePlaybackCheckpoint() == nil ? 10 : 3
        }
    }

    private func scheduleNativeMonitor(after delay: TimeInterval) {
        let generation = nativeMonitorGeneration
        nativeMonitorQueue.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, self.nativeMonitorGeneration == generation else { return }
            self.scheduleNativeMonitor(after: self.nativeMonitorTick())
        }
    }

    func startNativePlaybackMonitor() {
        guard !nativeMonitorStarted else { return }
        nativeMonitorStarted = true
        nativeMonitorGeneration = UUID()
        scheduleNativeMonitor(after: 1)
        scheduleNativeRecovery(after: 8)
    }

    func applicationDidBecomeActive() {
        let hasPending = !CloudPlayStore.shared.pendingBonusIntentEvents(limit: 1).isEmpty
            || !CloudPlayStore.shared.pendingInferredNativeEvents(limit: 1).isEmpty
        if hasPending { signalNativePlayPending() }
        scheduleNativeRecovery(after: 2.5)
    }

    private func scheduleNativeRecovery(after delay: TimeInterval) {
        guard !nativeRecoveryScheduled,
              Date().timeIntervalSince(lastNativeRecoveryAt) >= 5 else { return }
        nativeRecoveryScheduled = true
        nativeMonitorQueue.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self else { return }
            self.nativeRecoveryScheduled = false
            self.runNativeRecovery(settled: false)
        }
    }

    private func runNativeRecovery(settled: Bool) {
        let signpostID = OSSignpostID(log: nativePlaybackSignpostLog)
        os_signpost(.begin, log: nativePlaybackSignpostLog, name: "MacPlaybackRecovery", signpostID: signpostID,
                    "settled=%{public}d", settled ? 1 : 0)
        lastNativeRecoveryAt = Date()
        let active = activeBonusIntent()
        let samples: [NativeLibraryPlaySample]
        do {
            samples = try library.nativePlaySamples(
                intent: active?.intent,
                observedStartedAt: active.map { Double($0.acceptedAt) }
            )
        } catch {
            os_signpost(.end, log: nativePlaybackSignpostLog, name: "MacPlaybackRecovery", signpostID: signpostID,
                        "error=library")
            return
        }
        // Keep Apple library evidence independent of native capture for review.
        CloudPlayStore.shared.reconcileNativePlayBaselines(
            samples, settled: settled, device: "mac", emitEvents: true
        ) { [weak self] result in
            os_signpost(.end, log: nativePlaybackSignpostLog, name: "MacPlaybackRecovery", signpostID: signpostID,
                        "changed=%{public}d events=%{public}d durationMs=%{public}.1f",
                        result.changed, result.events.count, result.durationMs)
            guard let self else { return }
            if result.events.contains(where: { $0.sample.intentId != nil }),
               active?.intent.isQueueWide != true {
                UserDefaults.standard.removeObject(forKey: self.activeBonusIntentKey)
            }
            if !result.events.isEmpty { self.signalNativePlayPending() }
            if !settled && result.deferred > 0 {
                self.nativeMonitorQueue.asyncAfter(deadline: .now() + 3) { [weak self] in self?.runNativeRecovery(settled: true) }
            }
            let durationText = String(format: "%.1f", result.durationMs)
            fputs("Mac native play recovery changed=\(result.changed) events=\(result.events.count) residual=\(result.residual) durationMs=\(durationText)\n", stderr)
        }
    }

    private func run(_ source: String) throws -> NSAppleEventDescriptor? {
        try runMusicScript(source)
    }

    private func descriptorStrings(_ descriptor: NSAppleEventDescriptor?) -> [String] {
        appleEventStrings(descriptor)
    }

    // Display-only evidence from Music. Never used to rebuild a playlist or dispatch playback.
    private var catalogQueueDisplay: [[String: Any]]?
    private var catalogQueueAnchor = ""
    private var catalogQueueIdentity: [String: (String, String)] = [:]

    private func displayQueueRows(_ songs: [[String]], priority: Int) -> (rows: [[String: Any]], items: [ITLibMediaItem]?)? {
        var rows: [[String: Any]] = []
        var items: [ITLibMediaItem] = []
        for (index, song) in songs.enumerated() {
            guard let parsed = MusicQueueDisplayEvidence.parse(song) else { return nil }
            var row: [String: Any]
            if let item = try? library.item(id: "", artist: parsed.artist, title: parsed.title, album: parsed.album),
               abs(Double(item.totalTime) / 1000 - parsed.duration) <= 3 {
                row = library.trackJSON(item)
                row["id"] = persistentID(item.persistentID)
                items.append(item)
            } else {
                row = ["id": "music-catalog-row-\(index)", "title": parsed.title, "artist": parsed.artist,
                       "album": parsed.album, "duration": parsed.duration, "inLibrary": false]
                if let identity = catalogQueueIdentity[song[0] + "\n" + song[1]] {
                    row["storeId"] = identity.0
                    row["catalogUrl"] = identity.1
                }
            }
            row["current"] = false
            row["preservedOnClear"] = index < priority
            rows.append(row)
        }
        return (rows, items.count == rows.count ? items : nil)
    }

    private func requireManagedQueueDisplay() throws {
        guard catalogQueueDisplay == nil else {
            throw NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "Hãy sửa thứ tự hoặc xoá bài trong hàng chờ Music khi có bài ngoài thư viện."])
        }
    }

    private var lastFullState: [String: Any]?
    private var lastFullTrack = ""
    private var lastFullPlaylist = ""
    private var lastFullStateTime = Date.distantPast

    func state(includeQueue: Bool = true) throws -> [String: Any] {
        let source = """
        tell application "Music"
          set stateName to player state as text
          set repeatName to song repeat as text
          set shuffled to shuffle enabled
          set playlistID to ""
          set playlistDescription to ""
          try
            set playlistID to persistent ID of current playlist
            set playlistDescription to description of current playlist
          end try
          try
            set t to current track
            set trackIndex to 0
            try
              set trackIndex to index of t
            end try
            return {name of t, artist of t, album of t, persistent ID of t, year of t as text, duration of t, player position, stateName, shuffled, repeatName, playlistID, playlistDescription, trackIndex}
          on error
            return {"", "", "", "", "", 0, 0, stateName, shuffled, repeatName, playlistID, playlistDescription}
          end try
        end tell
        """
        guard let descriptor = try run(source) else { throw NSError(domain: "MusicAppleScript", code: -1) }
        func text(_ index: Int) -> String { descriptor.atIndex(index)?.stringValue ?? "" }
        func number(_ index: Int) -> Double { descriptor.atIndex(index)?.doubleValue ?? 0 }
        let id = text(4)
        let title = text(1)
        let artist = text(2)
        let album = text(3)
        let duration = number(6)
        let playing = text(8) == "playing"
        // Between full queue reads, poll Music directly for keyboard transport and seeks.
        // A playlist or track change always rebuilds queue membership and history.
        if !includeQueue, id == lastFullTrack, text(11) == lastFullPlaylist,
           Date().timeIntervalSince(lastFullStateTime) < 10,
           var result = lastFullState, var now = result["nowPlaying"] as? [String: Any] {
            now["elapsed"] = number(7)
            now["elapsedPrecise"] = number(7)
            now["sampledAt"] = Date().timeIntervalSince1970
            now["playing"] = playing
            result["nowPlaying"] = now
            result["shuffleMode"] = (virtualShuffle || descriptor.atIndex(9)?.booleanValue == true) ? "songs" : "off"
            result["repeatMode"] = repeatMode(text(10))
            currentTrack?["elapsed"] = number(7)
            return result
        }
        let inLibrary = !id.isEmpty && (try? library.item(id: id, artist: artist, title: title, album: album)) != nil
        if let slot = temporaryQueueMarkers.firstIndex(of: text(12)) {
            if !id.isEmpty && (managedQueue.isEmpty || managedQueueApplePlaylistID != text(11)) {
                // Music keeps playing when Stats restarts. Restore the full playlist
                // so the current occurrence and every upcoming index still align.
                let live = try run("""
                tell application "Music"
                  set q to current playlist
                  if persistent ID of q is not "\(scriptString(text(11)))" then error "Music đã chuyển hàng chờ."
                  return {name of q, persistent ID of tracks of q}
                end tell
                """)
                let ids = descriptorStrings(live?.atIndex(2))
                let items = try library.queueItems(ids)
                if !ids.isEmpty, items.count == ids.count {
                    setManagedQueue(items, startIndex: 0, title: live?.atIndex(1)?.stringValue ?? "Music", applePlaylistID: text(11), startsNewSession: false)
                }
            }
            activeTemporaryQueueSlot = slot
            managedQueueApplePlaylistID = text(11)
        } else {
            // Music may have moved to a user playlist or its own queue since
            // the last app command. Never edit a stale temporary playlist and
            // report success while the active Music Up Next remains unchanged.
            activeTemporaryQueueSlot = -1
            managedQueueApplePlaylistID = ""
            virtualShuffle = false
        }
        let now: [String: Any] = [
            "title": title, "subtitle": artist, "album": album, "persistentID": id,
            "year": text(5), "statsLine": "", "duration": duration,
            "elapsed": number(7), "elapsedPrecise": number(7), "durationPrecise": duration, "sampledAt": Date().timeIntervalSince1970, "playing": playing, "inLibrary": inLibrary,
        ]
        let current: [String: Any] = [
            "id": id, "title": title, "artist": artist, "album": album, "year": text(5),
            "statsLine": "", "duration": duration, "elapsed": number(7), "current": true, "inLibrary": inLibrary,
        ]
        if !id.isEmpty {
            currentTrack = current
            currentTrackID = id
        }
        let liveIndex = Int(descriptor.atIndex(13)?.int32Value ?? 0) - 1
        if !virtualShuffle, activeTemporaryQueueSlot >= 0, managedQueue.indices.contains(liveIndex),
           persistentID(managedQueue[liveIndex].persistentID) == id {
            managedQueueIndex = liveIndex
        } else if let index = managedQueue.firstIndex(where: { persistentID($0.persistentID) == id }) {
            managedQueueIndex = index
        }
        if catalogQueueAnchor != id {
            if let first = catalogQueueDisplay?.first,
               first["title"] as? String == title, first["artist"] as? String == artist,
               first["album"] as? String == album {
                catalogQueueDisplay?.removeFirst()
                catalogQueueAnchor = id
            } else { catalogQueueDisplay = nil }
        }
        if includeQueue, !virtualShuffle, let actualUpcoming = visibleManualMusicQueue() {
            if let items = actualUpcoming.items, let currentItem = try? library.item(id: id) {
                catalogQueueDisplay = nil
                managedQueue = [currentItem] + items
                managedQueuePreservedOnClear = [false] + items.indices.map { $0 < actualUpcoming.priorityCount }
                managedQueueIndex = 0
            } else {
                catalogQueueDisplay = actualUpcoming.rows
                catalogQueueAnchor = id
            }
        }
        var systemHistory = try library.systemHistoryJSON(excluding: id)
        for row in sessionHistory where (row["id"] as? String) != id {
            let rowID = row["id"] as? String
            systemHistory.removeAll { ($0["id"] as? String) == rowID }
            systemHistory.append(row)
        }
        let managedQueueHistory = queueCompletionHistory.snapshot()
        let managedHistoryIDs = Set(managedQueueHistory.compactMap { $0["id"] as? String })
        systemHistory.removeAll { row in
            guard let rowID = row["id"] as? String else { return false }
            return managedHistoryIDs.contains(rowID)
        }
        if systemHistory.count > 30 { systemHistory.removeFirst(systemHistory.count - 30) }
        let queue: [[String: Any]]
        let currentIndex: Int
        if let display = catalogQueueDisplay {
            queue = [current] + display
            currentIndex = 0
        } else if managedQueue.isEmpty {
            queue = id.isEmpty ? [] : [current]
            currentIndex = id.isEmpty ? -1 : 0
        } else {
            queue = managedQueue.enumerated().map { index, item in
                var row = library.trackJSON(item)
                row["id"] = persistentID(item.persistentID)
                row["current"] = index == managedQueueIndex && persistentID(item.persistentID) == id
                row["preservedOnClear"] = managedQueuePreservedOnClear.indices.contains(index) && managedQueuePreservedOnClear[index]
                return row
            }
            currentIndex = managedQueueIndex
        }
        let result: [String: Any] = [
            "nowPlaying": now, "queue": queue, "history": managedQueueHistory, "systemHistory": systemHistory,
            "currentIndex": currentIndex, "queueTitle": managedQueueTitle.isEmpty ? "Music trên Mac" : managedQueueTitle,
            "queueEditable": catalogQueueDisplay == nil && !managedQueueApplePlaylistID.isEmpty && !managedQueue.isEmpty, "repeatMode": repeatMode(text(10)),
            "shuffleMode": (virtualShuffle || descriptor.atIndex(9)?.booleanValue == true) ? "songs" : "off",
        ]
        lastFullState = result
        lastFullTrack = id
        lastFullPlaylist = text(11)
        lastFullStateTime = Date()
        return result
    }

    func control(_ action: String) throws {
        if action == "repeat" {
            let current = try repeatSelection()
            let enabled = current["enabled"] as? Bool == true
            let mode = current["mode"] as? String ?? "all"
            _ = try repeatSelection(mode: enabled && mode == "all" ? "one" : "all",
                                    enabled: !(enabled && mode == "one"))
            return
        }
        if action == "next", managedQueueIndex + 1 < managedQueue.count {
            _ = try run("tell application \"Music\" to next track")
            managedQueueIndex += 1
            try reconcileStopAfterCurrent()
            return
        }
        if action == "previous", managedQueueIndex > 0 {
            _ = try run("tell application \"Music\" to previous track")
            managedQueueIndex -= 1
            try reconcileStopAfterCurrent()
            return
        }
        let command: String
        switch action {
        case "playpause", "play", "pause": command = action
        case "next": command = "next track"
        case "previous": command = "previous track"
        case "shuffle": command = "set shuffle enabled to not shuffle enabled"
        case "repeat": command = "if song repeat is off then\nset song repeat to all\nelse if song repeat is all then\nset song repeat to one\nelse\nset song repeat to off\nend if"
        default: throw NSError(domain: "MusicBridge", code: 400, userInfo: [NSLocalizedDescriptionKey: "Lệnh trình phát không hợp lệ."])
        }
        _ = try run("tell application \"Music\"\n\(command)\nend tell")
        try reconcileStopAfterCurrent()
    }

    func seek(_ position: Double) throws {
        _ = try run("tell application \"Music\" to set player position to \(max(0, position))")
    }

    func playTrack(id: String, artist: String, title: String, album: String, storeID: String = "", catalogURL: String = "", revealOnly: Bool = false) throws -> String {
        guard let item = try library.item(id: id, artist: artist, title: title, album: album) else {
            if !revealOnly, let url = appleMusicCatalogURL(catalogURL, storeID: storeID) {
                CloudPlayStore.shared.endPlaylistUsageSession(device: "mac")
                try playAppleMusicCatalogTrack(url: url, storeID: storeID, title: title)
                managedQueue = []
                managedQueuePreservedOnClear = []
                queueCompletionHistory.reset()
                managedQueueIndex = 0
                managedQueueTitle = title.isEmpty ? "Apple Music" : title
                managedQueueApplePlaylistID = ""
                return storeID.isEmpty ? url : storeID
            }
            throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Không tìm thấy bài trong Music Library trên Mac."])
        }
        let resolvedID = persistentID(item.persistentID)
        let verb = revealOnly ? "reveal targetTrack\nactivate" : ""
        let source = """
        tell application "Music"
          set matches to (every track of library playlist 1 whose persistent ID is "\(scriptString(resolvedID))")
          if (count of matches) is 0 then error "Không tìm thấy bài trong Music.app"
          set targetTrack to item 1 of matches
          \(verb)
        end tell
        """
        if revealOnly {
            _ = try run(source)
        } else {
            CloudPlayStore.shared.endPlaylistUsageSession(device: "mac")
            setManagedQueue([item], startIndex: 0, title: item.album.title ?? "Một bài")
            try activateTemporaryManagedQueue()
        }
        return resolvedID
    }

    func addCatalogTrackToLibrary(storeID: String, catalogURL: String, title: String) throws -> Bool {
        guard let url = appleMusicCatalogURL(catalogURL, storeID: storeID) else {
            throw NSError(domain: "MusicBridge", code: 400, userInfo: [NSLocalizedDescriptionKey: "Bài hát chưa có liên kết Apple Music chính xác."])
        }
        let alreadyAdded = try addAppleMusicCatalogTrackToLibrary(url: url, storeID: storeID, title: title)
        library.reload()
        return alreadyAdded
    }

    // Read-only recovery of Music's manually added group. AppleScript's
    // current playlist omits this group, including after a Stats restart.
    private func visibleManualMusicQueue() -> (rows: [[String: Any]], items: [ITLibMediaItem]?, priorityCount: Int)? {
        guard AXIsProcessTrusted(), let music = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.Music").first else { return nil }
        let root = AXUIElementCreateApplication(music.processIdentifier)
        AXUIElementSetMessagingTimeout(root, 0.15)
        guard let rawWindow = axValue(root, attribute: kAXMainWindowAttribute as CFString), CFGetTypeID(rawWindow) == AXUIElementGetTypeID() else { return nil }
        let window = rawWindow as! AXUIElement
        func children(_ element: AXUIElement) -> [AXUIElement] { axValue(element, attribute: kAXChildrenAttribute as CFString) as? [AXUIElement] ?? [] }
        func find(_ element: AXUIElement, depth: Int = 0) -> AXUIElement? {
            guard depth < 9 else { return nil }
            let role = axValue(element, attribute: kAXRoleAttribute as CFString) as? String ?? ""
            if ["AXOutline", "AXMenu", "AXMenuBar"].contains(role) { return nil }
            if role == "AXTable" {
                let label = axValue(element, attribute: kAXTitleAttribute as CFString) as? String
                    ?? axValue(element, attribute: kAXDescriptionAttribute as CFString) as? String ?? ""
                return label.lowercased() == "playing next" ? element : nil
            }
            for child in children(element) { if let found = find(child, depth: depth + 1) { return found } }
            return nil
        }
        guard let table = find(window) else { return nil }
        func texts(_ element: AXUIElement, depth: Int = 0) -> [String] {
            guard depth < 5 else { return [] }
            let own = (axValue(element, attribute: kAXValueAttribute as CFString) as? String).flatMap { $0.isEmpty ? nil : [$0] } ?? []
            return own + children(element).flatMap { texts($0, depth: depth + 1) }
        }
        let rows = children(table).map { texts($0) }.filter { !$0.isEmpty }
        let manual = rows.first?.contains("Manually Added") == true
        guard manual || rows.first?.contains("Playing Next") == true || rows.first?.contains("Continue Playing") == true else { return nil }
        var songs: [[String]] = []
        var priorityCount: Int?
        for row in rows.dropFirst() {
            if row.contains("Playing Next") || row.contains("Continue Playing") {
                guard priorityCount == nil else { return nil }
                priorityCount = songs.count
                continue
            }
            guard MusicQueueDisplayEvidence.parse(row) != nil else { return nil }
            songs.append(row)
        }
        let priority = manual ? (priorityCount ?? songs.count) : 0
        guard let parsed = displayQueueRows(songs, priority: priority), manual || parsed.items == nil else { return nil }
        return (parsed.rows, parsed.items, priority)
    }

    private func addToMusicUpNext(_ id: String, playLast: Bool, requireManualOnly: Bool = false) throws {
        guard AXIsProcessTrusted() else {
            throw NSError(domain: "MusicBridge", code: 401, userInfo: [NSLocalizedDescriptionKey: "Hãy cho phép Sổ Nghe Nhạc trong Trợ năng để thêm bài vào hàng chờ Music."])
        }
        let unavailable = NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "Không thể thêm bài vào hàng chờ Music. Thao tác chưa thành công."])
        guard let music = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.Music").first else { throw unavailable }
        defer { returnToStatsAfterMusic() }
        func revealTarget() throws {
            // Activate before reveal: a background reveal can acknowledge the
            // scripting selection before Music creates its visible track table.
            if Thread.isMainThread { _ = music.activate(options: [.activateIgnoringOtherApps]) }
            else { DispatchQueue.main.sync { _ = music.activate(options: [.activateIgnoringOtherApps]) } }
            for _ in 0..<20 {
                if NSWorkspace.shared.frontmostApplication?.processIdentifier == music.processIdentifier { break }
                Thread.sleep(forTimeInterval: 0.05)
            }
            let selected = try run("""
            tell application "Music"
              reveal (first track of library playlist 1 whose persistent ID is "\(scriptString(id))")
              set chosen to selection
              if (count of chosen) is not 1 then return ""
              return persistent ID of item 1 of chosen
            end tell
            """)
            guard selected?.stringValue?.uppercased() == id.uppercased() else {
                throw NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "Music chưa chọn đúng bài để thêm vào hàng chờ."])
            }
        }
        try revealTarget()

        let root = AXUIElementCreateApplication(music.processIdentifier)
        AXUIElementSetMessagingTimeout(root, 1.0)
        _ = AXUIElementSetAttributeValue(root, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
        _ = AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        func children(_ element: AXUIElement) -> [AXUIElement] {
            axValue(element, attribute: kAXChildrenAttribute as CFString) as? [AXUIElement] ?? []
        }
        func title(_ element: AXUIElement) -> String {
            (axValue(element, attribute: kAXTitleAttribute as CFString) as? String).flatMap { $0.isEmpty ? nil : $0 }
                ?? (axValue(element, attribute: kAXDescriptionAttribute as CFString) as? String) ?? ""
        }
        let bundle = music.bundleURL.flatMap(Bundle.init(url:))
        let english = playLast ? "Play Last" : "Play Next"
        let label = bundle?.localizedString(forKey: playLast ? "jza4sh07as" : "sw0xqz8030", value: english, table: nil) ?? english
        let labels = [label, english, playLast ? "Phát cuối cùng" : "Phát tiếp theo"]
        // Reveal the selected track before inspecting its context menu.
        if Thread.isMainThread { _ = music.activate(options: [.activateIgnoringOtherApps]) }
        else { DispatchQueue.main.sync { _ = music.activate(options: [.activateIgnoringOtherApps]) } }
        for _ in 0..<20 {
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == music.processIdentifier { break }
            Thread.sleep(forTimeInterval: 0.05)
        }
        Thread.sleep(forTimeInterval: 0.1)
        // Reveal selects a row but can leave keyboard focus on the album
        // summary. Song-menu commands then remain disabled. Use the selected
        // row's own More menu, whose commands belong to that exact occurrence.
        func find(_ element: AXUIElement, identifier: String, depth: Int = 0) -> AXUIElement? {
            guard depth < 12 else { return nil }
            let role = axValue(element, attribute: kAXRoleAttribute as CFString) as? String ?? ""
            if ["AXMenuBar", "AXMenu", "AXOutline"].contains(role) { return nil }
            if axValue(element, attribute: kAXIdentifierAttribute as CFString) as? String == identifier { return element }
            if identifier == "stats-upnext-table", role == "AXTable", title(element).lowercased() == "playing next" { return element }
            if role == "AXTable", identifier != "actionButton", identifier != "stats-empty-upnext" { return nil }
            if identifier == "stats-empty-upnext", axValue(element, attribute: kAXValueAttribute as CFString) as? String == "No upcoming songs." { return element }
            for child in children(element) {
                if let found = find(child, identifier: identifier, depth: depth + 1) { return found }
            }
            return nil
        }
        func windows() -> [AXUIElement] {
            var result = axValue(root, attribute: kAXWindowsAttribute as CFString) as? [AXUIElement] ?? []
            // During view transitions AXWindows and AXMainWindow can briefly
            // disagree. Include the focused window and deduplicate identities.
            for attribute in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] {
                if let value = axValue(root, attribute: attribute as CFString), CFGetTypeID(value) == AXUIElementGetTypeID() {
                    let window = value as! AXUIElement
                    if !result.contains(where: { CFEqual($0, window) }) { result.insert(window, at: 0) }
                }
            }
            return result
        }
        var openedQueue: AXUIElement?
        defer { if let openedQueue { _ = AXUIElementPerformAction(openedQueue, kAXPressAction as CFString) } }
        do {
            if let toggle = windows().compactMap({ find($0, identifier: "ITID:4002") }).first,
               (axValue(toggle, attribute: kAXValueAttribute as CFString) as? NSNumber)?.intValue == 0 {
                guard AXUIElementPerformAction(toggle, kAXPressAction as CFString) == .success else { throw unavailable }
                openedQueue = toggle
                Thread.sleep(forTimeInterval: 0.1)
            }
        }
        if requireManualOnly {
            let table = windows().compactMap({ find($0, identifier: "stats-upnext-table") }).first
            let empty = windows().contains { find($0, identifier: "stats-empty-upnext") != nil }
            func textValues(_ element: AXUIElement, depth: Int = 0) -> [String] {
                guard depth < 5 else { return [] }
                let own = (axValue(element, attribute: kAXValueAttribute as CFString) as? String).map { [$0] } ?? []
                return own + children(element).flatMap { textValues($0, depth: depth + 1) }
            }
            let rowTexts = table.map { children($0).map { textValues($0) } } ?? []
            let headers = rowTexts.filter { $0.contains(where: { !$0.isEmpty }) && !$0.contains(where: { $0.range(of: "^\\d+:\\d{2}$", options: .regularExpression) != nil }) }
            // With a source-playlist continuation, Music's Play Last would insert
            // before that source. Never report that as the absolute queue tail.
            guard empty || (table != nil && headers.count == 1 && headers[0].contains("Manually Added")) else {
                throw NSError(domain: "MusicBridge", code: 412, userInfo: [NSLocalizedDescriptionKey: "Hàng chờ Music có danh sách gốc bên ngoài Stats. Dùng Phát sau, hoặc mở hàng chờ từ Stats để Phát sau cùng."])
            }
        }
        guard let target = try library.item(id: id) else { throw unavailable }
        func values(_ element: AXUIElement, depth: Int = 0) -> [String] {
            guard depth < 5 else { return [] }
            let own = [kAXValueAttribute, kAXTitleAttribute].compactMap {
                axValue(element, attribute: $0 as CFString) as? String
            }.filter { !$0.isEmpty }
            return own + children(element).flatMap { values($0, depth: depth + 1) }
        }
        func occurrenceCount() -> Int? {
            guard let table = windows().compactMap({ find($0, identifier: "stats-upnext-table") }).first else { return nil }
            let subtitle = normalizedText((target.artist?.name ?? "") + " — " + (target.album.title ?? ""))
            return children(table).filter { row in
                let text = values(row).map(normalizedText)
                return text.contains(normalizedText(target.title)) && text.contains(subtitle)
            }.count
        }
        let countBefore = occurrenceCount() ?? 0
        var rowReadiness = "table"
        func selectedMore() -> AXUIElement? {
            rowReadiness = "table"
            guard let table = windows().compactMap({ find($0, identifier: "trackTable") }).first else { return nil }
            let explicit = axValue(table, attribute: kAXSelectedRowsAttribute as CFString) as? [AXUIElement] ?? []
            let rows = explicit.isEmpty ? children(table).filter { axValue($0, attribute: kAXSelectedAttribute as CFString) as? Bool == true } : explicit
            rowReadiness = "selection:\(rows.count)"
            guard rows.count == 1 else { return nil }
            rowReadiness = "title"
            guard values(rows[0]).map(normalizedText).contains(normalizedText(target.title)) else { return nil }
            rowReadiness = "more"
            return find(rows[0], identifier: "actionButton")
        }
        func openMenu(_ button: AXUIElement) -> AXUIElement? {
            children(button).first { axValue($0, attribute: kAXRoleAttribute as CFString) as? String == "AXMenu" }
        }
        // Music replaces row/menu AX objects after reveal and after a queue
        // insertion. Never retain the previous operation's menu or toggle it
        // closed by pressing More while it is already open.
        var activeMenu: AXUIElement?
        defer {
            if let activeMenu { _ = AXUIElementPerformAction(activeMenu, kAXCancelAction as CFString) }
        }
        for attempt in 0..<3 {
            var more: AXUIElement?
            let readinessDeadline = Date().addingTimeInterval(8)
            var nextReveal = Date().addingTimeInterval(1.5)
            var revealRetries = 0
            repeat {
                more = selectedMore()
                if more != nil { break }
                // No queue mutation has been dispatched yet. Re-reveal rather
                // than spending the whole deadline polling a missing view.
                if Date() >= nextReveal, revealRetries < 2 {
                    try revealTarget()
                    revealRetries += 1
                    nextReveal = Date().addingTimeInterval(1.5)
                }
                Thread.sleep(forTimeInterval: 0.1)
            } while Date() < readinessDeadline
            guard let more else {
                throw NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "Music chưa hiển thị menu của bài đã chọn (\(rowReadiness))."])
            }
            AXUIElementSetMessagingTimeout(more, 0.3)
            if openMenu(more) == nil {
                let pressed = AXUIElementPerformAction(more, kAXPressAction as CFString)
                guard pressed == .success || pressed == .cannotComplete else { throw unavailable }
            }
            for _ in 0..<30 {
                // Reacquire after each asynchronous Music UI update.
                let fresh = selectedMore() ?? more
                if let menu = openMenu(fresh) ?? openMenu(more) {
                    activeMenu = menu
                    if let entry = children(menu).first(where: { labels.contains(title($0)) }),
                       axValue(entry, attribute: kAXEnabledAttribute as CFString) as? Bool != false {
                        AXUIElementSetMessagingTimeout(entry, 0.3)
                        let pressed = AXUIElementPerformAction(entry, kAXPressAction as CFString)
                        guard pressed == .success || pressed == .cannotComplete else { throw unavailable }
                        // Past this point the mutation may have succeeded. Never
                        // return to the menu-opening retry loop or send it twice.
                        for _ in 0..<30 {
                            if let count = occurrenceCount(), count == countBefore + 1 { return }
                            Thread.sleep(forTimeInterval: 0.1)
                        }
                        throw NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "Chưa xác nhận được bài đã vào hàng chờ Music. Hãy kiểm tra hàng chờ trước khi thử lại."])
                    }
                }
                Thread.sleep(forTimeInterval: 0.05)
            }
            if let activeMenu { _ = AXUIElementPerformAction(activeMenu, kAXCancelAction as CFString) }
            activeMenu = nil
            if attempt < 2 { Thread.sleep(forTimeInterval: 0.1) }
        }
        throw NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "Music chưa mở được lệnh thêm bài trong menu. Hãy thử lại."])
    }

    // False means no mutation was attempted and the menu path is still safe.
    // Once duplicate is sent, any uncertainty throws rather than adding twice.
    private func appendManagedTailInBackground(_ targetID: String, liveID: String) throws -> Bool {
        guard !managedQueueApplePlaylistID.isEmpty, !liveID.isEmpty,
              temporaryQueueMarkers.indices.contains(activeTemporaryQueueSlot),
              managedQueue.indices.contains(managedQueueIndex),
              !managedQueuePreservedOnClear[managedQueueIndex] else { return false }
        let expected = managedQueue.indices.filter { $0 > managedQueueIndex && !managedQueuePreservedOnClear[$0] }
            .map { persistentID(managedQueue[$0].persistentID) }
        guard !expected.isEmpty else { return false }
        let expectedList = expected.map { "\"\(scriptString($0))\"" }.joined(separator: ", ")
        let source = """
        tell application "Music"
          set q to current playlist
          if class of q is not user playlist then return false
          if persistent ID of q is not "\(scriptString(managedQueueApplePlaylistID))" then return false
          if description of q is not "\(scriptString(temporaryQueueMarkers[activeTemporaryQueueSlot]))" then return false
          if shuffle enabled then return false
          set n to index of current track
          set beforeIDs to persistent ID of tracks of q
          if n < 1 or n >= count of beforeIDs then return false
          if persistent ID of current track is not "\(scriptString(liveID))" then return false
          if item n of beforeIDs is not "\(scriptString(liveID))" then return false
          if items (n + 1) thru -1 of beforeIDs is not {\(expectedList)} then return false
          set t to first track of library playlist 1 whose persistent ID is "\(scriptString(targetID))"
          duplicate t to q
          set afterIDs to persistent ID of tracks of q
          if (count of afterIDs) is not ((count of beforeIDs) + 1) then error "Đã gửi lệnh thêm một lần; chưa xác nhận được queue. Không tự thử lại."
          if items 1 thru -2 of afterIDs is not beforeIDs then error "Queue đã thay đổi sau khi thêm. Kiểm tra Music trước khi thử lại."
          if last item of afterIDs is not "\(scriptString(targetID))" then error "Chưa xác nhận được bài ở cuối queue. Kiểm tra Music trước khi thử lại."
          return true
        end tell
        """
        guard let result = try run(source) else {
            throw NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "Chưa nhận được xác nhận thêm bài từ Music. Kiểm tra queue trước khi thử lại."])
        }
        return result.booleanValue
    }

    func queueTrack(id: String, artist: String, title: String, album: String, action: String, storeID: String = "", catalogURL: String = "") throws -> String {
        guard let item = try library.item(id: id, artist: artist, title: title, album: album) else {
            if ["next", "after", "last"].contains(action), let url = appleMusicCatalogURL(catalogURL, storeID: storeID) {
                let before = try state()
                let snapshot = try appendAppleMusicCatalogTrack(url: url, storeID: storeID, title: title, artist: artist, album: album, action: action)
                if catalogQueueIdentity.count >= 100 { catalogQueueIdentity.removeAll() }
                catalogQueueIdentity[title + "\n" + artist + " — " + album] = (storeID, url)
                if let parsed = displayQueueRows(snapshot.songs, priority: snapshot.priority) {
                    catalogQueueDisplay = parsed.rows
                    catalogQueueAnchor = (before["nowPlaying"] as? [String: Any])?["persistentID"] as? String ?? ""
                }
                lastFullState = nil
                return storeID
            }
            throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Không tìm thấy bài trong Music Library trên Mac."])
        }
        // Queue actions can arrive before the next UI poll after a track change.
        // Always align against Music.app's live item so rebuilding Up Next never
        // jumps back to the previously cached track.
        let liveState = try state()
        let liveNow = liveState["nowPlaying"] as? [String: Any]
        let liveID = liveNow?["persistentID"] as? String ?? ""
        // After Stats restarts, the Music playlist can outlive the in-memory queue.
        if !liveID.isEmpty && !managedQueue.contains(where: { persistentID($0.persistentID) == liveID }) {
            let remaining = try? run("""
            tell application "Music"
              set p to current playlist
              if class of p is not user playlist or shuffle enabled then error "Chưa đọc được thứ tự hàng chờ đang phát trong Music."
              set n to index of current track
              if persistent ID of track n of p is not "\(scriptString(liveID))" then error "Music đã chuyển bài."
              return {name of p, (persistent ID of tracks n thru -1 of p)}
            end tell
            """)
            let ids = descriptorStrings(remaining?.atIndex(2))
            let items = try library.queueItems(ids)
            if !items.isEmpty, items.count == ids.count {
                setManagedQueue(items, startIndex: 0, title: remaining?.atIndex(1)?.stringValue ?? "Music", applePlaylistID: managedQueueApplePlaylistID, startsNewSession: false)
            }
            // Priority commands do not require a readable source playlist.
            // Music can be playing an inserted item from its library queue.
        }
        try alignManagedQueueWithCurrentTrack()
        alignManagedQueuePreservation()

        let insertion: Int
        let preservedOnClear: Bool
        switch action {
        case "next":
            insertion = min(max(managedQueueIndex + 1, 0), managedQueue.count)
            preservedOnClear = true
        case "after":
            var target = min(max(managedQueueIndex + 1, 0), managedQueue.count)
            while target < managedQueue.count, managedQueuePreservedOnClear[target] {
                target += 1
            }
            insertion = target
            preservedOnClear = true
        case "last":
            insertion = managedQueue.count
            preservedOnClear = false
        default:
            throw NSError(domain: "MusicBridge", code: 400, userInfo: [NSLocalizedDescriptionKey: "Lệnh hàng chờ không hợp lệ."])
        }
        var nextQueue = managedQueue
        var nextFlags = managedQueuePreservedOnClear
        nextQueue.insert(item, at: insertion)
        nextFlags.insert(preservedOnClear, at: insertion)
        if action == "next" || action == "after" {
            // Music's Play Last ends the priority group, before the original
            // playlist. It corresponds to Phát sau, not Phát sau cùng.
            try addToMusicUpNext(persistentID(item.persistentID), playLast: action == "after")
        } else if try appendManagedTailInBackground(persistentID(item.persistentID), liveID: liveID) {
            // Confirmed source tail: no reveal, activation or menu interaction.
            nextFlags[insertion] = false
        } else {
            do {
                // An exhausted source playlist no longer receives appended rows
                // in Up Next. Prefer the real priority tail when it is the tail.
                try addToMusicUpNext(persistentID(item.persistentID), playLast: true, requireManualOnly: true)
                nextFlags[insertion] = true
            } catch let error as NSError {
                guard error.code == 412, !managedQueueApplePlaylistID.isEmpty, !liveID.isEmpty else { throw error }
                // A source continuation remains: append only to our playlist.
                _ = try run("""
                tell application "Music"
                  set q to current playlist
                  if persistent ID of q is not "\(scriptString(managedQueueApplePlaylistID))" then error "Music đã chuyển hàng chờ."
                  set t to first track of library playlist 1 whose persistent ID is "\(persistentID(item.persistentID))"
                  duplicate t to q
                end tell
                """)
            }
        }
        if var display = catalogQueueDisplay {
            var row = library.trackJSON(item)
            row["id"] = persistentID(item.persistentID)
            row["current"] = false
            row["preservedOnClear"] = action != "last"
            let position = action == "next" ? 0 : action == "after" ? (display.firstIndex { $0["preservedOnClear"] as? Bool != true } ?? display.count) : display.count
            display.insert(row, at: position)
            catalogQueueDisplay = display
        }
        managedQueue = nextQueue
        managedQueuePreservedOnClear = nextFlags
        lastFullState = nil
        return persistentID(item.persistentID)
    }

    func reorderPlaylist(playlistID: String, expected: [String], from: Int, to: Int, selected: [Int]? = nil) throws {
        func fail(_ message: String) -> NSError { NSError(domain: "PlaylistReorder", code: 409, userInfo: [NSLocalizedDescriptionKey: message]) }
        let hex = CharacterSet(charactersIn: "0123456789ABCDEF")
        let pid = playlistID.uppercased(), ids = expected.map { $0.uppercased() }
        guard !pid.isEmpty, pid.count <= 16, pid.unicodeScalars.allSatisfy(hex.contains),
              ids.count >= 2, ids.count <= 500, ids.allSatisfy({ !$0.isEmpty && $0.count <= 16 && $0.unicodeScalars.allSatisfy(hex.contains) }),
              ids.indices.contains(from), ids.indices.contains(to) else { throw fail("Danh sách bài chưa đủ hoặc vị trí chưa hợp lệ.") }
        let moving = Array(Set(selected ?? [from])).sorted()
        guard !moving.isEmpty, moving.contains(from), moving.allSatisfy(ids.indices.contains) else { throw fail("Nhóm bài được chọn chưa hợp lệ.") }
        if moving.contains(to) { return }
        let chosen = Set(moving), remaining = ids.indices.filter { !chosen.contains($0) }
        let boundary = to + (to > from ? 1 : 0), insertion = remaining.filter { $0 < boundary }.count
        let order = Array(remaining.prefix(insertion)) + moving + Array(remaining.dropFirst(insertion))
        let ordered = order.map { ids[$0] }
        if ordered == ids { return }
        let folder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Stats/PlaylistReorderBackups", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let journal = folder.appendingPathComponent("\(pid)-pending.json")
        guard !FileManager.default.fileExists(atPath: journal.path) else { throw fail("Playlist còn bản phục hồi chưa xử lý. Chưa ghi thêm để tránh mất thứ tự cũ.") }
        let backup: [String: Any] = ["playlist": pid, "before": ids, "after": ordered, "createdAt": ISO8601DateFormatter().string(from: Date())]
        try JSONSerialization.data(withJSONObject: backup, options: [.prettyPrinted, .sortedKeys]).write(to: journal, options: .atomic)
        let list: ([String]) -> String = { "{" + $0.map { "\"\($0)\"" }.joined(separator: ",") + "}" }
        let source = """
        with timeout of 240 seconds
          tell application "Music"
            set matches to every user playlist whose persistent ID is "\(pid)"
            if (count matches) is not 1 then return "rejected:Không tìm thấy đúng playlist."
            set p to item 1 of matches
            if smart of p then return "rejected:Không đổi thứ tự Smart Playlist."
            try
              if persistent ID of current playlist is "\(pid)" and player state is not stopped then return "rejected:Playlist này đang phát trong Music. Hãy dừng phát trước khi đổi thứ tự."
            end try
            set originalIDs to \(list(ids))
            set wantedIDs to \(list(ordered))
            if (get persistent ID of every track of p) is not originalIDs then return "rejected:Thứ tự playlist đã thay đổi. Hãy tải lại rồi kéo lại."
            repeat with tid in originalIDs
              if (count (every track of library playlist 1 whose persistent ID is (contents of tid))) is not 1 then return "rejected:Có bài chưa sẵn sàng trong thư viện Music."
            end repeat
            set partialIDs to {}
            try
              delete every track of p
              repeat with tid in wantedIDs
                duplicate (first track of library playlist 1 whose persistent ID is (contents of tid)) to p
                set end of partialIDs to contents of tid
              end repeat
              if (get persistent ID of every track of p) is not wantedIDs then error "Music chưa lưu đúng thứ tự."
              return "ok"
            on error msg
              if (get persistent ID of every track of p) is not partialIDs then return "pending:Music thay đổi trong lúc ghi; đã giữ bản phục hồi. " & msg
              try
                delete every track of p
                repeat with tid in originalIDs
                  duplicate (first track of library playlist 1 whose persistent ID is (contents of tid)) to p
                end repeat
                if (get persistent ID of every track of p) is not originalIDs then error "Thứ tự phục hồi chưa khớp."
                return "restored:Không ghi được; đã khôi phục thứ tự cũ. " & msg
              on error restoreMessage
                return "pending:Chưa khôi phục xong; đã giữ bản phục hồi. " & restoreMessage
              end try
            end try
          end tell
        end timeout
        """
        // Keep the pending journal on timeout/process failure; never retry a destructive write blindly.
        let result = try run(source)?.stringValue ?? "pending:Music không phản hồi; đã giữ bản phục hồi."
        library.reload()
        if result == "ok" || result.hasPrefix("rejected:") || result.hasPrefix("restored:") {
            let archive = folder.appendingPathComponent("\(pid)-\(UUID().uuidString).json")
            try FileManager.default.moveItem(at: journal, to: archive)
        }
        guard result == "ok" else { throw fail(String(result.split(separator: ":", maxSplits: 1).last ?? Substring(result))) }
    }


    func playlistMetadata(id: String) throws -> [String: String] {
        guard let playlist = try library.playlist(id: id) else { throw NSError(domain: "PlaylistManagement", code: 404, userInfo: [NSLocalizedDescriptionKey: "Không tìm thấy playlist."]) }
        let pid = persistentID(playlist.persistentID)
        let value = try run("""
        tell application "Music"
          set matches to every user playlist whose persistent ID is "\(scriptString(pid))"
          if (count matches) is not 1 then error "Không tìm thấy đúng playlist."
          set p to item 1 of matches
          return {name of p, description of p}
        end tell
        """)
        let description = value?.atIndex(2)?.stringValue ?? ""
        library.rememberPlaylistDescription(id: pid, description: description)
        return ["name": value?.atIndex(1)?.stringValue ?? playlist.name, "description": description]
    }

    func playlistFolders() throws -> [[String: String]] {
        let result = try run("""
        tell application "Music"
          set rows to {}
          repeat with f in folder playlists
            set folderPath to name of f
            set ancestor to f
            repeat 30 times
              try
                set ancestor to parent of ancestor
                if ancestor is missing value then exit repeat
                set folderPath to (name of ancestor) & " / " & folderPath
              on error
                exit repeat
              end try
            end repeat
            set end of rows to {persistent ID of f, folderPath}
          end repeat
          return rows
        end tell
        """)
        guard let result = result, result.numberOfItems > 0 else { return [] }
        return (1...result.numberOfItems).compactMap { index in
            guard let row = result.atIndex(index), let id = row.atIndex(1)?.stringValue, let name = row.atIndex(2)?.stringValue else { return nil }
            return ["id": id, "name": name]
        }
    }

    func managePlaylist(_ params: [String: String]) throws -> String {
        func fail(_ message: String) -> NSError { NSError(domain: "PlaylistManagement", code: 409, userInfo: [NSLocalizedDescriptionKey: message]) }
        let action = params["action"] ?? ""
        guard ["create", "folder", "update", "duplicate", "move", "remove"].contains(action) else { throw fail("Thao tác không hợp lệ.") }
        let name = (params["name"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let description = params["description"] ?? ""
        guard name.count <= 1000, description.count <= 10000 else { throw fail("Tên hoặc mô tả quá dài.") }
        if ["create", "folder", "update", "duplicate"].contains(action) && name.isEmpty { throw fail("Nhập tên playlist hoặc thư mục.") }
        let pid: String
        if ["create", "folder"].contains(action) { pid = "" }
        else {
            guard let p = try library.playlist(id: params["playlist"] ?? "") else { throw fail("Không tìm thấy playlist trên Mac.") }
            pid = persistentID(p.persistentID)
        }
        let folder = params["folder"] ?? ""
        guard folder.isEmpty || (folder.count == 16 && folder.allSatisfy({ $0.isHexDigit })) else { throw fail("Thư mục chưa hợp lệ.") }
        var setup = ""
        if !pid.isEmpty {
            setup += """
            set matches to every user playlist whose persistent ID is "\(scriptString(pid))"
            if (count matches) is not 1 then error "Không tìm thấy đúng playlist."
            set p to item 1 of matches
            if smart of p then error "Không sửa Smart Playlist."
            if special kind of p is not none then error "Không sửa playlist hệ thống."
            if name of p is not "\(scriptString(params["expectedName"] ?? ""))" then error "Tên playlist đã thay đổi. Hãy mở lại."
            
            """
        }
        if !folder.isEmpty {
            setup += """
            set destinations to every folder playlist whose persistent ID is "\(scriptString(folder))"
            if (count destinations) is not 1 then error "Thư mục đã thay đổi."
            set destination to item 1 of destinations
            
            """
        }
        let destination = folder.isEmpty ? "source 1" : "destination"
        var body = ""
        switch action {
        case "create", "folder":
            body = "set p to make new \(action == "folder" ? "folder playlist" : "user playlist") at \(destination) with properties {name:\"\(scriptString(name))\"}\n"
            // Music.app can accept `at destination` yet leave a newly-created
            // user playlist at the root in some library states. Move it again
            // explicitly so the selected folder is authoritative.
            if !folder.isEmpty { body += "move p to destination\n" }
            if action == "create" { body += "set description of p to \"\(scriptString(description))\"\n" }
        case "update":
            body = """
            if description of p is not "\(scriptString(params["expectedDescription"] ?? ""))" then error "Mô tả đã thay đổi. Hãy mở lại."
            set name of p to "\(scriptString(name))"
            set description of p to "\(scriptString(description))"
            if name of p is not "\(scriptString(name))" or description of p is not "\(scriptString(description))" then error "Music chưa xác nhận thay đổi."
            """
        case "move":
            body = "move p to \(destination)\n"
        case "duplicate":
            body = """
            set originalIDs to persistent ID of every track of p
            set copyPlaylist to make new user playlist at \(destination) with properties {name:"\(scriptString(name))"}
            if !folder.isEmpty then move copyPlaylist to destination
            set description of copyPlaylist to "\(scriptString(description))"
            repeat with t in tracks of p
              duplicate t to copyPlaylist
            end repeat
            if (persistent ID of every track of copyPlaylist) is not originalIDs then error "Bản sao chưa đủ bài; hãy kiểm tra playlist vừa tạo."
            set p to copyPlaylist
            """
        case "remove":
            guard let data = params["expected"]?.data(using: .utf8), let expected = try JSONSerialization.jsonObject(with: data) as? [String],
                  let selectionData = params["selected"]?.data(using: .utf8), let selected = try JSONSerialization.jsonObject(with: selectionData) as? [Int],
                  !selected.isEmpty, !expected.isEmpty, expected.count <= 2000,
                  selected.allSatisfy(expected.indices.contains), Set(selected).count == selected.count,
                  expected.allSatisfy({ $0.count == 16 && $0.allSatisfy({ $0.isHexDigit }) }) else { throw fail("Danh sách gỡ bài chưa hợp lệ.") }
            let indexes = selected.sorted(by: >), remaining = expected.enumerated().filter { !selected.contains($0.offset) }.map { $0.element }
            func list(_ ids: [String]) -> String { "{" + ids.map { "\"\($0.uppercased())\"" }.joined(separator: ",") + "}" }
            let backupFolder = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Stats/PlaylistRemovalBackups", isDirectory: true)
            try FileManager.default.createDirectory(at: backupFolder, withIntermediateDirectories: true)
            try JSONSerialization.data(withJSONObject: ["playlist": pid, "before": expected, "selected": selected, "after": remaining], options: .prettyPrinted).write(to: backupFolder.appendingPathComponent(UUID().uuidString + ".json"), options: .atomic)
            body = """
            if (persistent ID of every track of p) is not \(list(expected)) then error "Danh sách bài đã thay đổi. Hãy mở lại và chọn lại."
            try
              if persistent ID of current playlist is "\(pid)" and player state is not stopped then error number 9001
            on error messageText number errorNumber
              if errorNumber is 9001 then error "Hãy dừng phát playlist này trước khi gỡ bài."
            end try
            \(indexes.map { "delete track \($0 + 1) of p" }.joined(separator: "\n"))
            if (persistent ID of every track of p) is not \(list(remaining)) then error "Music chưa xác nhận đủ thao tác gỡ bài. Hãy tải lại trước khi thử tiếp."
            """
        default: throw fail("Thao tác không hợp lệ.")
        }
        defer { library.reload() }
        let result = try run("with timeout of 240 seconds\ntell application \"Music\"\n" + setup + body + "\nreturn persistent ID of p\nend tell\nend timeout")
        guard let value = result?.stringValue, !value.isEmpty else { throw fail("Music chưa xác nhận thao tác.") }
        library.reload()
        if action == "update" || action == "create" || action == "duplicate" { library.rememberPlaylistDescription(id: value, description: description) }
        else if action == "duplicate" { _ = try? playlistMetadata(id: value) }
        return value
    }

    func addTrackToPlaylist(playlistID: String, id: String, artist: String, title: String, album: String) throws -> Bool {
        guard let item = try library.item(id: id, artist: artist, title: title, album: album) else {
            throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Không tìm thấy bài trong Music Library trên Mac."])
        }
        let resolvedID = persistentID(item.persistentID)
        let source = """
        tell application "Music"
          set playlistMatches to (every user playlist whose persistent ID is "\(scriptString(playlistID))")
          if (count of playlistMatches) is 0 then error "Không tìm thấy playlist trong Music.app"
          set targetPlaylist to item 1 of playlistMatches
          set existingMatches to (every track of targetPlaylist whose persistent ID is "\(scriptString(resolvedID))")
          if (count of existingMatches) > 0 then return true
          set trackMatches to (every track of library playlist 1 whose persistent ID is "\(scriptString(resolvedID))")
          if (count of trackMatches) is 0 then error "Music.app không nhận bài hát này"
          duplicate item 1 of trackMatches to targetPlaylist
          return false
        end tell
        """
        guard let result = try run(source) else {
            throw NSError(domain: "MusicBridge", code: 500, userInfo: [NSLocalizedDescriptionKey: "Music.app không phản hồi khi thêm bài vào playlist."])
        }
        library.reload()
        return result.booleanValue
    }

    func playPlaylist(id: String, shuffle: Bool, startID: String = "", startArtist: String = "", startTitle: String = "", excludedIDs: Set<String> = [], fullList: Bool = false, randomStart: Bool = false, sessionMode: String = "", sleepCount: Int = 3, minutes: Double? = nil, oldestFirst: Bool = false) throws -> String {
        guard let playlist = try library.playlist(id: id) else {
            throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Không tìm thấy playlist trong Music Library trên Mac."])
        }
        var items = playlist.items.filter { item in
            item.mediaKind.rawValue == 2 && !excludedIDs.contains(where: { persistentIDMatches(item.persistentID, raw: $0) })
        }
        // Prioritize the playlist's own playback mode first (oldestFirst / shuffle / sequential),
        // then apply the session mode's cap (Sleep 3/5 songs or Work <= 45 min).
        let oldestLookup = oldestFirst ? CloudPlayStore.shared.canonicalLastPlayedLookup() : nil
        if oldestFirst { items = sortOldestFirst(items, lookup: oldestLookup) }
        items = RandomSessionSelection.select(items, mode: sessionMode, sleepCount: sleepCount, shuffle: shuffle && !oldestFirst) { Double($0.totalTime) / 1000.0 }
        guard !items.isEmpty else { throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Playlist không có bài hát."]) }
        let wantedArtist = normalizedText(startArtist)
        let wantedTitle = normalizedText(startTitle)
        var startIndex = items.firstIndex { persistentIDMatches($0.persistentID, raw: startID) }
            ?? items.firstIndex { normalizedText($0.title) == wantedTitle && (wantedArtist.isEmpty || normalizedText($0.artist?.name ?? "") == wantedArtist) }
            ?? 0
        // Keep the source order; Music selects the next unplayed song randomly.
        // Shuffle includes the entire collection, with the selected occurrence first.
        startIndex = RandomCollectionStart.index(count: items.count, selected: startIndex, random: shuffle && randomStart)
        if shuffle || fullList { let selected = items.remove(at: startIndex); items.insert(selected, at: 0); startIndex = 0 }
        if oldestFirst { items = sortOldestFirst(items, lookup: oldestLookup); startIndex = 0 }
        if minutes != nil {
            items = try QueueDurationLimit.select(Array(items.dropFirst(startIndex)), minutes: minutes, shuffle: shuffle && !oldestFirst) { Double($0.totalTime) / 1000.0 }
            startIndex = 0
        }
        setManagedQueue(items, startIndex: startIndex, title: playlist.name)
        let bounded = sessionMode == "sleep" || sessionMode == "work"
        try activateTemporaryManagedQueue(shuffle: shuffle && !oldestFirst, bounded: bounded || minutes != nil, sourcePlaylistID: persistentID(playlist.persistentID))
        if bounded {
            let sleepMode = sessionMode == "work" ? "work" : "sleep"
            _ = SleepListeningMode.configure(enabled: false, queueCount: 0)
            _ = SleepListeningMode.configure(enabled: true, queueCount: items.count, persistentIDs: items.map { persistentID($0.persistentID) }, mode: sleepMode)
        }
        guard let firstAccepted = managedQueue.first else {
            throw NSError(domain: "MusicBridge", code: 500, userInfo: [NSLocalizedDescriptionKey: "Hàng chờ Music.app đang trống."])
        }
        _ = CloudPlayStore.shared.beginPlaylistUsageSession(
            device: "mac", localID: persistentID(playlist.persistentID), name: playlist.name,
            memberPersistentIDs: playlist.items.filter { $0.mediaKind.rawValue == 2 }.map { persistentID($0.persistentID) }
        )
        return persistentID(firstAccepted.persistentID)
    }

    @discardableResult
    func beginPlaylistUsageSession(id: String, selectedID: String) throws -> Bool {
        guard !id.isEmpty, !selectedID.isEmpty, let playlist = try library.playlist(id: id) else { return false }
        let items = playlist.items.filter { $0.mediaKind.rawValue == 2 }
        guard items.contains(where: { persistentIDMatches($0.persistentID, raw: selectedID) }) else { return false }
        return CloudPlayStore.shared.beginPlaylistUsageSession(
            device: "mac", localID: persistentID(playlist.persistentID), name: playlist.name,
            memberPersistentIDs: items.map { persistentID($0.persistentID) }
        ) != nil
    }

    func revealPlaylist(id: String) throws {
        guard let playlist = try library.playlist(id: id) else {
            throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Không tìm thấy playlist trong Music Library trên Mac."])
        }
        let playlistID = persistentID(playlist.persistentID)
        _ = try run("tell application \"Music\"\nset matches to (every playlist whose persistent ID is \"\(scriptString(playlistID))\")\nif (count of matches) is 0 then error \"Không tìm thấy playlist\"\nreveal item 1 of matches\nactivate\nend tell")
    }

    private func sortOldestFirst(_ items: [ITLibMediaItem], lookup: CanonicalLastPlayedLookup? = nil) -> [ITLibMediaItem] {
        let resolved = lookup ?? CloudPlayStore.shared.canonicalLastPlayedLookup()
        return QueueLastPlayedOrder.oldestFirst(items) { item in
            resolved.effectiveLastPlayed(
                persistentID: persistentID(item.persistentID),
                artist: item.artist?.name ?? item.album.albumArtist,
                title: item.title,
                deviceDate: item.lastPlayedDate
            )
        }
    }

    func playAlbum(artist: String, album: String, shuffle: Bool, startID: String = "", startTitle: String = "", excludedIDs: Set<String> = [], fullList: Bool = false, randomStart: Bool = false, minutes: Double? = nil, oldestFirst: Bool = false) throws -> String {
        var items = try library.albumItems(artist: artist, album: album, startID: startID, startTitle: startTitle).filter { item in
            !excludedIDs.contains(where: { persistentIDMatches(item.persistentID, raw: $0) })
        }
        guard !items.isEmpty else {
            throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Không tìm thấy album trong Music Library trên Mac."])
        }
        var startIndex = 0
        if !startID.isEmpty || !startTitle.isEmpty {
            guard let selected = try library.item(id: startID, artist: artist, title: startTitle, album: album),
                  let index = items.firstIndex(where: { $0.persistentID == selected.persistentID }) else {
                throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Không tìm thấy đúng bài đã chọn trong album."])
            }
            startIndex = index
        }
        // Shuffle includes the entire collection, with the selected occurrence first.
        startIndex = RandomCollectionStart.index(count: items.count, selected: startIndex, random: shuffle && randomStart)
        if shuffle || fullList { let selected = items.remove(at: startIndex); items.insert(selected, at: 0); startIndex = 0 }
        if oldestFirst { items = sortOldestFirst(items); startIndex = 0 }
        if minutes != nil {
            items = try QueueDurationLimit.select(Array(items.dropFirst(startIndex)), minutes: minutes, shuffle: shuffle && !oldestFirst) { Double($0.totalTime) / 1000.0 }
            startIndex = 0
        }
        setManagedQueue(items, startIndex: startIndex, title: album)
        CloudPlayStore.shared.endPlaylistUsageSession(device: "mac")
        try activateTemporaryManagedQueue(shuffle: shuffle && !oldestFirst, bounded: minutes != nil)
        guard let firstAccepted = managedQueue.first else {
            throw NSError(domain: "MusicBridge", code: 500, userInfo: [NSLocalizedDescriptionKey: "Hàng chờ Music.app đang trống."])
        }
        return persistentID(firstAccepted.persistentID)
    }

    func playQueue(entries: [MacQueueEntry], shuffle: Bool, readSession: Bool = false, minutes: Double? = nil, oldestFirst: Bool = false, playlistID: String = "", excludedIDs: Set<String> = [], queueTitle: String = "") throws -> String {
        var displayItems: [ITLibMediaItem] = []
        var resolvedTitle = queueTitle
        var resolvedPlaylistID = ""
        if !playlistID.isEmpty, let playlist = try? library.playlist(id: playlistID) {
            resolvedPlaylistID = persistentID(playlist.persistentID)
            let playlistItems = playlist.items.filter { item in
                item.mediaKind.rawValue == 2 && !excludedIDs.contains(where: { persistentIDMatches(item.persistentID, raw: $0) })
            }
            if !playlistItems.isEmpty {
                displayItems = playlistItems
                if resolvedTitle.isEmpty { resolvedTitle = playlist.name }
            }
        }
        var items: [ITLibMediaItem] = []
        for (index, entry) in entries.enumerated() {
            let pid = entry.persistentId ?? ""
            let matchedFromPlaylist = !pid.isEmpty
                ? displayItems.first(where: { persistentIDMatches($0.persistentID, raw: pid) })
                : displayItems.first(where: {
                    let wantTitle = normalizedText(entry.title ?? "")
                    let wantArtist = normalizedText(entry.artist ?? "")
                    return !wantTitle.isEmpty && normalizedText($0.title) == wantTitle && (wantArtist.isEmpty || normalizedText($0.artist?.name ?? "") == wantArtist)
                })
            let resolvedItem: ITLibMediaItem? = if let m = matchedFromPlaylist { m } else {
                try library.item(id: pid, artist: entry.artist ?? "", title: entry.title ?? "", album: entry.album ?? "")
            }
            guard let item = resolvedItem,
                  item.mediaKind.rawValue == 2 else {
                if index == 0 || minutes != nil || oldestFirst { throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Không tìm thấy đúng bài đã chọn trong Music Library trên Mac."]) }
                continue
            }
            if minutes != nil || oldestFirst || !items.contains(where: { $0.persistentID == item.persistentID }) { items.append(item) }
        }
        // If playing a Smart/Group shuffled playlist, append any tracks >200 or unmatched by snapshot IDs
        // so Mac never drops tracks from the playlist.
        if !displayItems.isEmpty, minutes == nil, !oldestFirst, !readSession {
            let includedIDs = Set(items.map { $0.persistentID })
            var leftovers = displayItems.filter { !includedIDs.contains($0.persistentID) }
            if !leftovers.isEmpty {
                leftovers.shuffle()
                items.append(contentsOf: leftovers)
            }
        }
        guard !items.isEmpty else { throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Hàng chờ trống."]) }
        if readSession && items.count != entries.count {
            throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Có bài Read không còn trong thư viện."])
        }
        if oldestFirst { items = sortOldestFirst(items) }
        items = try QueueDurationLimit.select(items, minutes: minutes, shuffle: shuffle && !oldestFirst) { Double($0.totalTime) / 1000.0 }
        CloudPlayStore.shared.endPlaylistUsageSession(device: "mac")
        let titleToUse = readSession ? "Read" : (!resolvedTitle.isEmpty ? resolvedTitle : "Danh sách hiện tại")
        setManagedQueue(items, startIndex: 0, title: titleToUse)
        try activateTemporaryManagedQueue(shuffle: readSession || oldestFirst ? false : shuffle, bounded: readSession || minutes != nil, sourcePlaylistID: resolvedPlaylistID)
        guard let firstAccepted = managedQueue.first else {
            throw NSError(domain: "MusicBridge", code: 500, userInfo: [NSLocalizedDescriptionKey: "Hàng chờ Music.app đang trống."])
        }
        if !displayItems.isEmpty, !readSession, minutes == nil, !oldestFirst {
            managedQueue = displayItems
            managedQueuePreservedOnClear = Array(repeating: false, count: displayItems.count)
            managedQueueIndex = displayItems.firstIndex(where: { $0.persistentID == firstAccepted.persistentID }) ?? 0
            managedQueueTitle = titleToUse
            virtualShuffle = true
        }
        if readSession {
            _ = SleepListeningMode.configure(enabled: false, queueCount: 0)
            _ = SleepListeningMode.configure(enabled: true, queueCount: managedQueue.count, persistentIDs: managedQueue.map { persistentID($0.persistentID) }, mode: "read")
        }
        return persistentID(firstAccepted.persistentID)
    }

    func playQueueItem(at index: Int) throws {
        try requireManagedQueueDisplay()
        guard managedQueue.indices.contains(index) else {
            throw NSError(domain: "MusicBridge", code: 404, userInfo: [NSLocalizedDescriptionKey: "Bài hát không còn trong hàng chờ."])
        }
        try playManagedItem(at: index)
    }

    func clearUpcomingQueue() throws {
        _ = try state()
        try requireManagedQueueDisplay()
        try alignManagedQueueWithCurrentTrack()
        alignManagedQueuePreservation()
        guard managedQueue.indices.contains(managedQueueIndex) else { return }
        let indexes = managedQueue.indices.filter { $0 > managedQueueIndex && !managedQueuePreservedOnClear[$0] }
        if !indexes.isEmpty { try removeQueueItems(at: indexes) }
    }

    func moveQueueItem(from: Int, to: Int) throws {
        let live = try state()
        let now = live["nowPlaying"] as? [String: Any]
        guard let id = now?["persistentID"] as? String, !id.isEmpty,
              live["queueEditable"] as? Bool == true,
              managedQueue.indices.contains(managedQueueIndex),
              persistentID(managedQueue[managedQueueIndex].persistentID) == id,
              managedQueue.indices.contains(from), managedQueue.indices.contains(to),
              from > managedQueueIndex, to > managedQueueIndex else {
            throw NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "Hàng chờ đã thay đổi. Chỉ có thể kéo các bài sắp phát."])
        }
        guard from != to else { return }
        alignManagedQueuePreservation()
        var nextQueue = managedQueue
        var nextFlags = managedQueuePreservedOnClear
        let item = nextQueue.remove(at: from)
        let preserved = nextFlags.remove(at: from)
        nextQueue.insert(item, at: to)
        nextFlags.insert(preserved, at: to)
        try editUpcomingQueue(nextQueue, flags: nextFlags)
    }

    func removeQueueItems(at requestedIndexes: [Int]) throws {
        _ = try state()
        try requireManagedQueueDisplay()
        alignManagedQueuePreservation()
        let indexes = Set(requestedIndexes)
        guard !indexes.isEmpty,
              indexes.allSatisfy({ managedQueue.indices.contains($0) && $0 > managedQueueIndex }) else {
            throw NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "Chỉ có thể xoá các bài sắp tới."])
        }
        let kept = managedQueue.indices.filter { !indexes.contains($0) }
        try editUpcomingQueue(kept.map { managedQueue[$0] }, flags: kept.map { managedQueuePreservedOnClear[$0] })
    }

    func removeQueueItem(at index: Int) throws {
        try removeQueueItems(at: [index])
    }

    private func setManagedQueue(_ items: [ITLibMediaItem], startIndex: Int, title: String, applePlaylistID: String = "", startsNewSession: Bool = true) {
        catalogQueueDisplay = nil
        virtualShuffle = false
        let safeStart = min(max(0, startIndex), max(0, items.count - 1))
        managedQueue = items.isEmpty ? [] : Array(items[safeStart...])
        managedQueuePreservedOnClear = Array(repeating: false, count: managedQueue.count)
        if startsNewSession { queueCompletionHistory.reset() }
        managedQueueIndex = 0
        managedQueueTitle = title
        managedQueueApplePlaylistID = applePlaylistID
    }

    private func alignManagedQueuePreservation() {
        if managedQueuePreservedOnClear.count < managedQueue.count {
            managedQueuePreservedOnClear.append(contentsOf: Array(repeating: false, count: managedQueue.count - managedQueuePreservedOnClear.count))
        } else if managedQueuePreservedOnClear.count > managedQueue.count {
            managedQueuePreservedOnClear.removeLast(managedQueuePreservedOnClear.count - managedQueue.count)
        }
    }

    private func alignManagedQueueWithCurrentTrack() throws {
        if managedQueue.indices.contains(managedQueueIndex),
           persistentID(managedQueue[managedQueueIndex].persistentID) == currentTrackID { return }
        if let index = managedQueue.firstIndex(where: { persistentID($0.persistentID) == currentTrackID }) {
            managedQueueIndex = index
            return
        }
        guard !currentTrackID.isEmpty, let current = try library.item(id: currentTrackID) else { return }
        managedQueue = [current]
        managedQueuePreservedOnClear = [false]
        // Recovering a queue for Next/Last is not a new listening session.
        managedQueueIndex = 0
        managedQueueTitle = "Danh sách hiện tại"
        managedQueueApplePlaylistID = ""
    }

    private func playManagedItem(at index: Int) throws {
        guard managedQueue.indices.contains(index) else { return }
        managedQueueIndex = index
        try activateTemporaryManagedQueue()
    }

    private func editUpcomingQueue(_ next: [ITLibMediaItem], flags: [Bool]) throws {
        let stale = NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "Hàng chờ trong Music đã thay đổi. Hãy kiểm tra lại danh sách sắp phát."])
        guard !managedQueueApplePlaylistID.isEmpty, managedQueue.indices.contains(managedQueueIndex),
              next.indices.contains(managedQueueIndex), flags.count == next.count else { throw stale }
        let start = managedQueueIndex + 1
        let oldIDs = managedQueue.dropFirst(start).map { persistentID($0.persistentID) }
        let newIDs = next.dropFirst(start).map { persistentID($0.persistentID) }
        let currentID = persistentID(managedQueue[managedQueueIndex].persistentID)
        func list(_ ids: [String]) -> String { "{" + ids.map { "\"" + $0 + "\"" }.joined(separator: ",") + "}" }
        // Retain the longest prefix of the desired order already present as a
        // subsequence. Append the missing suffix before removing obsolete rows.
        var keep = 0
        var removals: [Int] = []
        for (offset, id) in oldIDs.enumerated() {
            if keep < newIDs.count, newIDs[keep] == id { keep += 1 }
            else { removals.append(offset + 1) }
        }
        let appended = Array(newIDs.dropFirst(keep))
        let source = """
        tell application "Music"
          set q to current playlist
          if persistent ID of q is not "\(scriptString(managedQueueApplePlaylistID))" then error "Music đã chuyển hàng chờ."
          set n to index of current track
          if persistent ID of current track is not "\(currentID)" then error "Music đã chuyển bài."
          set ids to persistent ID of every track of q
          set prefixIDs to items 1 thru n of ids
          if ids is not (prefixIDs & \(list(oldIDs))) then error "Thứ tự hàng chờ đã thay đổi."
          set originalCount to count of ids
          set appendIDs to \(list(appended))
          set deletingRows to false
          try
            repeat with newID in appendIDs
              set t to first track of library playlist 1 whose persistent ID is (contents of newID)
              duplicate t to q
            end repeat
            if (persistent ID of every track of q) is not (ids & \(list(appended))) then error "Music chưa nhận đủ bài."
            if (index of current track is not n) or (persistent ID of current playlist is not persistent ID of q) then error "Music đã chuyển bài."
            set deletingRows to true
            repeat with rowOffset in {\(removals.reversed().map(String.init).joined(separator: ","))}
              set rowNumber to n + (contents of rowOffset)
              if index of current track >= rowNumber then error "Music đã chuyển bài."
              delete track rowNumber of q
            end repeat
            if (persistent ID of every track of q) is not (prefixIDs & \(list(newIDs))) then error "Music chưa cập nhật đúng thứ tự."
          on error msg
            if not deletingRows then
              repeat while (count tracks of q) > originalCount
                set presentIDs to persistent ID of tracks of q
                set appendedCount to (count of presentIDs) - originalCount
                if appendedCount > (count of appendIDs) then exit repeat
                if presentIDs is not (ids & (items 1 thru appendedCount of appendIDs)) then exit repeat
                if index of current track >= (count of presentIDs) then exit repeat
                delete last track of q
              end repeat
            end if
            error msg
          end try
        end tell
        """
        do { _ = try run(source) }
        catch {
            // Re-read the live playlist on the next edit after a concurrent
            // transition or partial Music edit instead of retaining stale rows.
            if let live = try? run("tell application \"Music\" to return {persistent ID of current playlist, index of current track, persistent ID of tracks of current playlist}"),
               live.atIndex(1)?.stringValue == managedQueueApplePlaylistID {
                let ids = descriptorStrings(live.atIndex(3))
                let items = try library.queueItems(ids)
                if items.count == ids.count {
                    let previous = managedQueue.map { persistentID($0.persistentID) }
                    if previous != ids {
                        managedQueue = items
                        managedQueuePreservedOnClear = Array(repeating: false, count: items.count)
                    }
                    managedQueueIndex = max(0, Int(live.atIndex(2)?.int32Value ?? 1) - 1)
                }
            }
            lastFullState = nil
            throw error
        }
        managedQueue = next
        managedQueuePreservedOnClear = flags
        lastFullState = nil
    }

    private func activateTemporaryManagedQueue(shuffle: Bool = false, bounded: Bool = false, sourcePlaylistID: String = "") throws {
        guard !managedQueue.isEmpty else { return }
        alignManagedQueuePreservation()
        if managedQueueIndex > 0 {
            let start = min(managedQueueIndex, managedQueue.count - 1)
            managedQueue.removeFirst(start)
            managedQueuePreservedOnClear.removeFirst(start)
            managedQueueIndex = 0
        }
        let targetSlot = activeTemporaryQueueSlot == 0 ? 1 : 0
        let targetName = temporaryQueueNames[targetSlot]
        let targetMarker = temporaryQueueMarkers[targetSlot]
        let sourcePlaylistSetup = sourcePlaylistID.isEmpty
            ? "set sourcePlaylists to {}"
            : "set sourcePlaylists to (every playlist whose persistent ID is \"\(scriptString(sourcePlaylistID))\")"
        let duplicateTracks = managedQueue.map { item in
            let itemID = scriptString(persistentID(item.persistentID))
            return """
            set exactMatches to (every track of library playlist 1 whose persistent ID is "\(itemID)")
            if (count of exactMatches) is 0 and (count of sourcePlaylists) > 0 then set exactMatches to (every track of item 1 of sourcePlaylists whose persistent ID is "\(itemID)")
            if (count of exactMatches) > 0 then duplicate item 1 of exactMatches to queuePlaylist
            """
        }.joined(separator: "\n")
        let source = """
        tell application "Music"
          set activeMarker to ""
          try
            set activeMarker to description of current playlist
          end try
          if activeMarker is "\(scriptString(targetMarker))" then error "Music đã đổi hàng chờ."
          try
            delete every user playlist whose description is "\(scriptString(targetMarker))"
          end try
          set queuePlaylist to make new user playlist with properties {name:"\(scriptString(targetName))", description:"\(scriptString(targetMarker))"}
          set archiveFolders to (every folder playlist whose name is "Archive")
          if (count of archiveFolders) is 0 then
            set archiveFolder to make new folder playlist with properties {name:"Archive"}
          else
            set archiveFolder to item 1 of archiveFolders
          end if
          move queuePlaylist to archiveFolder
          \(sourcePlaylistSetup)
          \(duplicateTracks)
          if (count of tracks of queuePlaylist) is 0 then error "Không tạo được hàng chờ Music.app"
          if persistent ID of track 1 of queuePlaylist is not "\(scriptString(persistentID(managedQueue[0].persistentID)))" then error "Music.app chưa thêm đúng bài đã chọn vào đầu hàng chờ."
          set expectedIDs to {\(managedQueue.map { "\"" + scriptString(persistentID($0.persistentID)) + "\"" }.joined(separator: ","))}
          if (persistent ID of every track of queuePlaylist) is not expectedIDs then error "Music chưa nhận đủ các bài trong hàng chờ."
          set activeQueueID to persistent ID of queuePlaylist
          set shuffle enabled to false
          \(bounded ? "set song repeat to off" : "")
          play queuePlaylist once false
          -- Play is asynchronous. Deleting the previous source while Music is
          -- switching can discard its continuation. Recycle only the inactive
          -- staging slot on the NEXT explicit playback request, never here.
          set didActivate to false
          repeat 50 times
            try
              if (persistent ID of current playlist is activeQueueID) and (persistent ID of current track is item 1 of expectedIDs) then
                set didActivate to true
                exit repeat
              end if
            end try
            delay 0.1
          end repeat
          if not didActivate then error "Music chưa xác nhận phát từ playlist mới."
          set shuffle enabled to \(shuffle ? "true" : "false")
          return {persistent ID of queuePlaylist, (persistent ID of every track of queuePlaylist)}
        end tell
        """
        let activationResult: NSAppleEventDescriptor?
        do { activationResult = try run(source) }
        catch {
            managedQueue = []
            managedQueuePreservedOnClear = []
            managedQueueIndex = 0
            managedQueueApplePlaylistID = ""
            lastFullState = nil
            throw error
        }
        guard let result = activationResult,
              let playlistID = result.atIndex(1)?.stringValue,
              !playlistID.isEmpty else {
            throw NSError(domain: "MusicBridge", code: 500, userInfo: [NSLocalizedDescriptionKey: "Không tạo được hàng chờ Music.app."])
        }
        let acceptedIDs = descriptorStrings(result.atIndex(2))
        var acceptedQueue: [ITLibMediaItem] = []
        var acceptedPreservation: [Bool] = []
        var searchStart = 0
        for acceptedID in acceptedIDs {
            guard searchStart < managedQueue.count,
                  let index = managedQueue.indices.dropFirst(searchStart).first(where: {
                      persistentIDMatches(managedQueue[$0].persistentID, raw: acceptedID)
                  }) else { continue }
            acceptedQueue.append(managedQueue[index])
            acceptedPreservation.append(managedQueuePreservedOnClear[index])
            searchStart = index + 1
        }
        guard !acceptedQueue.isEmpty, acceptedQueue.count == acceptedIDs.count else {
            throw NSError(domain: "MusicBridge", code: 500, userInfo: [NSLocalizedDescriptionKey: "Không đồng bộ được hàng chờ với Music.app."])
        }
        managedQueue = acceptedQueue
        managedQueuePreservedOnClear = acceptedPreservation
        managedQueueIndex = 0
        managedQueueApplePlaylistID = playlistID
        activeTemporaryQueueSlot = targetSlot
    }

    private func repeatMode(_ value: String) -> String {
        switch value { case "one": return "one"; case "all": return "all"; default: return "none" }
    }
}

final class MacMusicBridgeServer {
    // A single URL-encoded local-sync settings row can exceed 64 KiB.
    private static let maximumHTTPRequestBytes = 1_048_576
    // Accept connections independently from Music.app commands. Player-state
    // polling can be slower than its 1.5-second cadence and used to build a
    // backlog on this single serial queue, starving local SQLite/sync reads
    // until WebKit aborted them. Music commands stay serialized, while the
    // thread-safe CloudPlayStore and remote sync transport use a data queue.
    private let listenerQueue = DispatchQueue(label: "com.minlab.musicstats.mac.listener", qos: .userInitiated)
    private let connectionQueue = DispatchQueue(label: "com.minlab.musicstats.mac.connections", qos: .userInitiated, attributes: .concurrent)
    private var vuActivity: NSObjectProtocol?
    private let audioQueue = DispatchQueue(label:"com.minlab.musicstats.mac.audio",qos:.utility)
    private let musicQueue = DispatchQueue(label: "com.minlab.musicstats.mac.music", qos: .userInitiated)
    private let dataQueue = DispatchQueue(label: "com.minlab.musicstats.mac.data", qos: .userInitiated, attributes: .concurrent)
    // PlaylistRosterStore owns one in-flight chunk upload. Keep its begin/chunk/
    // commit sequence serialized even though unrelated SQLite reads may run on
    // the concurrent data queue.
    private let playlistRosterQueue = DispatchQueue(label: "com.minlab.musicstats.mac.playlist-roster", qos: .userInitiated)
    private let playlistRosterStore = PlaylistRosterStore(database: CloudPlayStore.shared)
    private var listener: NWListener?
    private let library = MusicLibraryStore()
    private lazy var controller = MusicController(library: library)

    func start(ready: @escaping (UInt16) -> Void) throws {
        controller.startNativePlaybackMonitor()
        let listener = try NWListener(using: .tcp, on: .any)
        listener.newConnectionHandler = { [weak self] connection in self?.serve(connection) }
        listener.stateUpdateHandler = { state in
            if case .ready = state, let port = listener.port {
                self.library.setBridgePort(port.rawValue)
                DispatchQueue.main.async { ready(port.rawValue) }
            }
            if case let .failed(error) = state { fputs("Music bridge failed: \(error)\n", stderr) }
        }
        self.listener = listener
        listener.start(queue: listenerQueue)
        // Queue cleanup is maintenance, not a launch prerequisite. Run it on
        // the existing serialized Music queue after the bridge is already up
        // so AppleScript/Music availability can never extend startup latency.
        musicQueue.asyncAfter(deadline: .now() + 2) { [weak self] in
            self?.controller.reconcileTemporaryQueuesOnStartup()
        }
    }

    func applicationDidBecomeActive(completion: (() -> Void)? = nil) {
        musicQueue.async { [weak self] in
            self?.controller.applicationDidBecomeActive()
            if let completion { DispatchQueue.main.async(execute: completion) }
        }
    }

    private func serve(_ connection: NWConnection) {
        connection.start(queue: connectionQueue)
        receiveRequest(over: connection, buffer: Data())
    }

    // NWConnection may split even a request smaller than maximumLength across
    // callbacks. Playlist-roster writes use a bounded GET query, so collect the
    // complete HTTP header before parsing it instead of treating the first TCP
    // fragment as the whole request. The hard cap prevents an unbounded client
    // from retaining memory while still fitting a 32 KiB binary roster chunk.
    private func receiveRequest(over connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, isComplete, error in
            guard let self else { connection.cancel(); return }
            var requestData = buffer
            if let data { requestData.append(data) }
            if requestData.count > Self.maximumHTTPRequestBytes {
                self.send(.error("Yêu cầu native quá lớn.", status: "413 Payload Too Large"), over: connection)
                return
            }
            guard requestData.range(of: Data("\r\n\r\n".utf8)) != nil else {
                if isComplete || error != nil { connection.cancel(); return }
                self.receiveRequest(over: connection, buffer: requestData)
                return
            }
            guard let request = String(data: requestData, encoding: .utf8) else { connection.cancel(); return }
            let requestLine = request.components(separatedBy: "\r\n").first ?? "GET / HTTP/1.1"
            let parts = requestLine.split(separator: " ")
            let method = parts.first.map(String.init) ?? "GET"
            let target = parts.count > 1 ? String(parts[1]) : "/"
            if method == "OPTIONS" { self.send(BridgeResponse(status: "204 No Content", contentType: "text/plain", body: Data()), over: connection); return }
            // URLSearchParams uses application/x-www-form-urlencoded rules:
            // a space is `+`, while a literal plus is `%2B`. Normalize the
            // former before URLComponents percent-decodes the latter so both
            // values survive snapshot/delta payloads exactly.
            let formEncodedTarget = target.replacingOccurrences(of: "+", with: "%20")
            let url = URLComponents(string: "http://localhost\(formEncodedTarget)")
            let path = url?.path ?? "/"
            let params = Dictionary(uniqueKeysWithValues: (url?.queryItems ?? []).map { ($0.name, $0.value ?? "") })
            let routeQueue = path.hasPrefix("/waveform-") ? self.audioQueue : path == "/local-sync-fetch" || path == "/local-stats"
                ? self.dataQueue
                : self.musicQueue
            routeQueue.async {
                self.send(self.route(path: path, params: params), over: connection)
            }
        }
    }

    private func beginBonusIntent(_ raw: String?) throws -> NativeBonusPlayIntent? {
        guard let raw else {
            controller.clearQueueWideBonusIntentIfNeeded()
            return nil
        }
        guard let intent = NativeBonusPlayIntent.decode(raw) else {
            throw NSError(domain: "MusicBridge", code: 400, userInfo: [NSLocalizedDescriptionKey: "bonus intent chưa hợp lệ"])
        }
        guard CloudPlayStore.shared.stageBonusIntent(intent, device: "mac"),
              controller.acceptBonusIntent(intent) else {
            throw NSError(domain: "MusicBridge", code: 500, userInfo: [NSLocalizedDescriptionKey: "không lưu được bonus intent"])
        }
        return intent
    }

    private func finishBonusIntent(_ intent: NativeBonusPlayIntent?, succeeded: Bool) {
        guard let intent else { return }
        if succeeded { _ = controller.acceptBonusIntent(intent, selectedQueueIndex: controller.currentManagedQueueIndex()) }
        else { controller.cancelBonusIntent(intent.intentId) }
    }

    private func withBonusIntent(
        _ raw: String?, operation: () throws -> [String: Any]
    ) throws -> [String: Any] {
        let intent = try beginBonusIntent(raw)
        do {
            var response = try operation()
            let resolved = response["persistentID"] as? String
            let matches: Bool
            if let intent, intent.isQueueWide {
                matches = resolved.map { intent.matches(persistentId: $0, trackId: nil) } ?? true
            } else {
                matches = intent?.persistentId.map { expected in
                    resolved.map { expected.caseInsensitiveCompare($0) == .orderedSame } ?? false
                } ?? true
            }
            finishBonusIntent(intent, succeeded: matches)
            if intent != nil && !matches {
                throw NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "Bonus intent không khớp bài đã phát."])
            }
            if let intent { response["intentId"] = intent.intentId; response["intentStatus"] = "accepted" }
            return response
        } catch {
            finishBonusIntent(intent, succeeded: false)
            throw error
        }
    }

    private func route(path: String, params: [String: String]) -> BridgeResponse {
        do {
            switch path {
            case "/local-sync-fetch":
                guard let remotePath = params["path"], let token = params["token"] else {
                    return .error("Thiếu dữ liệu đồng bộ.")
                }
                return fetchLocalSync(remotePath: remotePath, token: token)
            case "/local-stats":
                let action = params["action"] ?? "status"
                if action == "bonus-command-sync" {
                    guard let api = params["api"], let token = params["token"] else {
                        return .error("Thiếu cấu hình đồng bộ bonus.")
                    }
                    let semaphore = DispatchSemaphore(value: 0)
                    var result: [String: Any] = ["error":"bonus_sync_timeout"]
                    CloudPlayStore.shared.syncBonusCommands(apiBase: api, token: token) {
                        result = $0; semaphore.signal()
                    }
                    _ = semaphore.wait(timeout: .now() + 20)
                    return .json(result)
                }
                if action == "playlist-preference-command-sync" {
                    guard let api = params["api"], let token = params["token"] else {
                        return .error("Thiếu cấu hình đồng bộ playlist.")
                    }
                    let semaphore = DispatchSemaphore(value: 0)
                    var result: [String: Any] = ["error":"playlist_preference_sync_timeout"]
                    CloudPlayStore.shared.syncPlaylistPreferenceCommands(apiBase: api, token: token) {
                        result = $0; semaphore.signal()
                    }
                    _ = semaphore.wait(timeout: .now() + 20)
                    return .json(result)
                }
                if action.hasPrefix("playlist-roster-") {
                    return playlistRosterQueue.sync {
                        do {
                            switch action {
                            case "playlist-roster-status":
                                return .json(playlistRosterStore.status())
                            case "playlist-roster-read":
                                return .json(try playlistRosterStore.readChunk(
                                    offset: params["offset"].flatMap(Int.init) ?? 0
                                ))
                            case "playlist-roster-write-begin":
                                return .json(try playlistRosterStore.beginWrite(
                                    expectedBytes: params["bytes"].flatMap(Int.init) ?? 0
                                ))
                            case "playlist-roster-write-chunk":
                                return .json(try playlistRosterStore.appendChunk(
                                    uploadID: params["uploadId"] ?? "",
                                    index: params["index"].flatMap(Int.init) ?? -1,
                                    base64: params["dataBase64"] ?? ""
                                ))
                            case "playlist-roster-write-commit":
                                return .json(try playlistRosterStore.commitWrite(
                                    uploadID: params["uploadId"] ?? ""
                                ))
                            case "playlist-roster-write-abort":
                                playlistRosterStore.abortWrite(uploadID: params["uploadId"])
                                return .json(["ok": true])
                            case "playlist-roster-diagnostic-read":
                                return .json(playlistRosterStore.readDiagnostic())
                            case "playlist-roster-diagnostic-write":
                                return .json(try playlistRosterStore.writeDiagnostic(
                                    base64: params["dataBase64"] ?? ""
                                ))
                            default:
                                return .error("Lệnh playlist roster không hợp lệ.")
                            }
                        } catch {
                            return .error(error.localizedDescription)
                        }
                    }
                }
                if action == "status" { return .json(CloudPlayStore.shared.status()) }
                if action == "bonus-list" {
                    return .json(CloudPlayStore.shared.localBonusList(
                        from: params["from"].flatMap(Int.init), to: params["to"].flatMap(Int.init),
                        limit: params["limit"].flatMap(Int.init) ?? 100
                    ))
                }
                if action == "bonus-song", let trackID = params["trackId"], !trackID.isEmpty {
                    return .json(CloudPlayStore.shared.localBonusSong(
                        trackID: trackID, from: params["from"].flatMap(Int.init), to: params["to"].flatMap(Int.init)
                    ))
                }
                if action == "bonus-settings" { return .json(CloudPlayStore.shared.localBonusSettings()) }
                if action == "playlist-preferences" { return .json(CloudPlayStore.shared.localPlaylistPreferences()) }
                if action == "playlist-preference-save", let commandID = params["commandId"],
                   let name = params["playlistName"], let field = params["field"],
                   let value = params["value"].flatMap(Int.init),
                   let updatedAt = params["updatedAt"].flatMap(Int64.init), let deviceID = params["deviceId"] {
                    return .json(CloudPlayStore.shared.enqueuePlaylistPreference(
                        commandID: commandID, playlistID: params["playlistId"], playlistName: name,
                        field: field, value: value != 0, updatedAt: updatedAt, deviceID: deviceID
                    ))
                }
                if action == "bonus-outbox" {
                    return .json(CloudPlayStore.shared.localBonusOutbox(limit: params["limit"].flatMap(Int.init) ?? 100))
                }
                if action == "bonus-outbox-ack", let cursor = params["cursor"].flatMap(Int.init) {
                    return .json(CloudPlayStore.shared.acknowledgeBonusOutbox(
                        intentIDs: (params["intentIds"] ?? "").split(separator: ",").map(String.init),
                        commandIDs: (params["commandIds"] ?? "").split(separator: ",").map(String.init),
                        cursor: cursor
                    ))
                }
                if action == "bonus-setting-save", let rule = params["rule"],
                   let enabled = params["enabled"].flatMap(Int.init), let commandID = params["commandId"] {
                    return .json(CloudPlayStore.shared.enqueueBonusCommand(
                        commandID: commandID, type: "setting", entityKey: rule,
                        payload: ["rule_type":rule,"enabled":enabled == 0 ? 0 : 1]
                    ))
                }
                if action == "bonus-revoke", let eventID = params["eventId"], let commandID = params["commandId"] {
                    return .json(CloudPlayStore.shared.enqueueBonusCommand(
                        commandID: commandID, type: "revoke", entityKey: eventID,
                        payload: ["event_id":eventID]
                    ))
                }
                if action == "recent" {
                    return .json(["rows": CloudPlayStore.shared.localRecent(limit: params["limit"].flatMap(Int.init) ?? 100)])
                }
                if action == "recent-api" {
                    return .json(CloudPlayStore.shared.localRecentAPI(limit: params["limit"].flatMap(Int.init) ?? 100))
                }
                if action == "reconciliation" {
                    return .json(CloudPlayStore.shared.localRecentAPI(
                        limit: params["limit"].flatMap(Int.init) ?? 0,
                        pendingOnly: true
                    ))
                }
                if action == "playlist-activity" { return .json(CloudPlayStore.shared.localPlaylistActivity()) }
                if action == "native-play-export-status" {
                    return .json(CloudPlayStore.shared.nativePlayExportStatus(
                        eventIDs: (params["ids"] ?? "").split(separator: ",").map(String.init)
                    ))
                }
                if action == "native-play-export-reconcile", let cursor = params["manifestCursor"].flatMap(Int.init) {
                    return .json(CloudPlayStore.shared.reconcileAcknowledgedNativeExports(manifestCursor: cursor))
                }
                if action == "notifications" {
                    return .json(CloudPlayStore.shared.localNotifications(
                        limit: params["limit"].flatMap(Int.init) ?? 100,
                        before: params["before"]
                    ))
                }
                if action == "summary" {
                    return .json(CloudPlayStore.shared.localSummary(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02"
                    ))
                }
                if action == "daily" {
                    return .json(CloudPlayStore.shared.localDaily(asOf: params["asOf"] ?? "9999-12-31"))
                }
                if action == "overview" {
                    return .json(CloudPlayStore.shared.localOverview(
                        scope: params["scope"] ?? "all",
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        limit: params["limit"].flatMap(Int.init) ?? 25
                    ))
                }
                if action == "song-chart" {
                    return .json(CloudPlayStore.shared.localSongChart(
                        window: params["window"] ?? "1m",
                        asOf: params["asOf"] ?? "9999-12-31",
                        limit: params["limit"].flatMap(Int.init) ?? 50
                    ))
                }
                if action == "artist-chart" {
                    return .json(CloudPlayStore.shared.localArtistChart(
                        window: params["window"] ?? "1m",
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        limit: params["limit"].flatMap(Int.init) ?? 50
                    ))
                }
                if action == "period-history" {
                    return .json(CloudPlayStore.shared.localPeriodHistory(
                        scope: params["scope"] ?? "",
                        asOf: params["asOf"] ?? "",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        kind: params["kind"] ?? "songs",
                        sort: params["sort"] ?? "hours",
                        limit: params["limit"].flatMap(Int.init) ?? 5000
                    ))
                }
                if action == "song-rank-history" {
                    return .json(CloudPlayStore.shared.localScopedSongHistory(
                        trackIDs: (params["ids"] ?? "").split(separator: ",").map(String.init),
                        months: params["months"].flatMap(Int.init) ?? 60,
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02"
                    ))
                }
                if action == "collection-streaks" {
                    return .json(CloudPlayStore.shared.localCollectionStreaks(asOf: params["asOf"] ?? "9999-12-31", albums: params["kind"] == "albums"))
                }
                if action == "current-streaks" { return .json(CloudPlayStore.shared.localCurrentStreaks(asOf: params["asOf"] ?? "9999-12-31")) }
                if action == "song-streaks" {
                    return .json(CloudPlayStore.shared.localSongStreaks(asOf: params["asOf"] ?? "9999-12-31"))
                }
                if action == "song-history" {
                    return .json(CloudPlayStore.shared.localSongHistory(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        top: params["top"].flatMap(Int.init) ?? 100,
                        months: params["months"].flatMap(Int.init) ?? 36
                    ))
                }
                if action == "song-detail" {
                    return .json(CloudPlayStore.shared.localSongDetail(
                        trackID: params["id"] ?? "",
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02"
                    ) ?? NSNull())
                }
                if action == "affinity-current" {
                    return .json(CloudPlayStore.shared.localCurrentAffinity(
                        asOf: params["asOf"] ?? "9999-12-31"
                    ))
                }
                if action == "affinity-alltime" {
                    return .json(CloudPlayStore.shared.localAllTimeAffinity(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02"
                    ))
                }
                if action == "affinity-history" {
                    return .json(CloudPlayStore.shared.localAffinityHistory(
                        trackID: params["trackId"] ?? "",
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02"
                    ))
                }
                if action == "lifecycle-data" {
                    return .json(CloudPlayStore.shared.localLifecycleData(
                        asOf: params["asOf"] ?? "9999-12-31",
                        entityId: params["entityId"]
                    ))
                }
                if action == "day-plays" {
                    return .json(CloudPlayStore.shared.localDayPlays(date: params["date"] ?? ""))
                }
                if action == "range-plays" {
                    return .json(CloudPlayStore.shared.localRangePlays(
                        from: params["from"] ?? "",
                        to: params["to"] ?? "",
                        asOf: params["asOf"] ?? "9999-12-31"
                    ))
                }
                if action == "calendar-days" {
                    return .json(CloudPlayStore.shared.localCalendarDays(
                        from: params["from"] ?? "",
                        to: params["to"] ?? "",
                        asOf: params["asOf"] ?? "9999-12-31",
                        mode: params["mode"],
                        q: params["q"],
                        artist: params["artist"],
                        trackId: params["trackId"]
                    ))
                }
                if action == "personal-records-data" {
                    return .json(CloudPlayStore.shared.localPersonalRecordsData(
                        asOf: params["asOf"] ?? "9999-12-31"
                    ))
                }
                if action == "bonus-dashboard-data" {
                    return .json(CloudPlayStore.shared.localBonusDashboardData(
                        from: params["from"] ?? "",
                        to: params["to"] ?? "",
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        trackId: params["trackId"]
                    ))
                }
                if action == "eras-input" {
                    return .json(CloudPlayStore.shared.localErasInput(
                        asOf: params["asOf"] ?? "9999-12-31"
                    ))
                }
                if action == "longevity-data" {
                    return .json(CloudPlayStore.shared.localLongevityData(
                        asOf: params["asOf"] ?? "9999-12-31"
                    ))
                }
                if action == "on-this-day" {
                    let dates = (params["targetDates"] ?? "").split(separator: ",").map(String.init)
                    return .json(CloudPlayStore.shared.localOnThisDay(
                        anchorDate: params["anchorDate"] ?? "",
                        asOf: params["asOf"] ?? "9999-12-31",
                        targetDates: dates
                    ))
                }
                if action == "on-this-month" {
                    return .json(CloudPlayStore.shared.localOnThisMonth(
                        anchorYear: params["anchorYear"].flatMap(Int.init) ?? 2026,
                        month: params["month"].flatMap(Int.init) ?? 1,
                        asOf: params["asOf"] ?? "9999-12-31"
                    ))
                }
                if action == "music-story-data" {
                    return .json(CloudPlayStore.shared.localMusicStoryData(
                        from: params["from"] ?? "",
                        to: params["to"] ?? "",
                        compareFrom: params["compareFrom"] ?? "",
                        compareTo: params["compareTo"] ?? ""
                    ))
                }
                if action == "simulator-input" {
                    return .json(CloudPlayStore.shared.localSimulatorInput(
                        mode: params["mode"] ?? "at",
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02"
                    ))
                }
                if action == "world-map" {
                    return .json(CloudPlayStore.shared.localWorldMap(
                        from: params["from"],
                        to: params["to"]
                    ))
                }
                if action == "track-hours" {
                    return .json(CloudPlayStore.shared.localTrackHours(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02"
                    ))
                }
                if action == "artist-history" {
                    return .json(CloudPlayStore.shared.localArtistHistory(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        months: params["months"].flatMap(Int.init) ?? 12,
                        top: params["top"].flatMap(Int.init) ?? 50
                    ))
                }
                if action == "artist-detail" {
                    return .json(CloudPlayStore.shared.localArtistDetail(
                        artist: params["artist"] ?? "",
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02"
                    ) ?? NSNull())
                }
                if action == "album-history" {
                    return .json(CloudPlayStore.shared.localAlbumHistory(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        artist: params["artist"] ?? "",
                        album: params["album"] ?? "",
                        months: params["months"].flatMap(Int.init) ?? 36
                    ))
                }
                if action == "album-history-summary" {
                    return .json(CloudPlayStore.shared.localAlbumHistorySummary(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        limit: params["limit"].flatMap(Int.init) ?? 500
                    ))
                }
                if action == "library-generation" {
                    return .json(CloudPlayStore.shared.localLibraryGeneration())
                }
                if action == "library-metadata" {
                    return .json(CloudPlayStore.shared.localLibraryMetadata(
                        offset: params["offset"].flatMap(Int.init) ?? 0,
                        limit: params["limit"].flatMap(Int.init) ?? 1_000
                    ))
                }
                if action == "library-summary" {
                    return .json(CloudPlayStore.shared.localLibrarySummary())
                }
                if action == "library-unmatched" {
                    return .json(CloudPlayStore.shared.localUnmatched(
                        limit: params["limit"].flatMap(Int.init) ?? 30,
                        offset: params["offset"].flatMap(Int.init) ?? 0
                    ))
                }
                if action == "song-ranking-setting" {
                    return .json(CloudPlayStore.shared.localSongRankingSetting(
                        trackID: params["trackId"] ?? ""
                    ) ?? NSNull())
                }
                if action == "ratings" {
                    return .json(CloudPlayStore.shared.localRatings(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02"
                    ))
                }
                if action == "star-up-inputs" {
                    return .json(CloudPlayStore.shared.localStarUpInputs(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02"
                    ))
                }
                if action == "setting" {
                    return .json(CloudPlayStore.shared.localSetting(params["key"] ?? ""))
                }
                if action == "playlist-projection-settings" {
                    return .json(CloudPlayStore.shared.localPlaylistProjectionSettings())
                }
                if action == "board" {
                    return .json(CloudPlayStore.shared.localBoard(
                        kind: params["kind"].flatMap { $0.isEmpty ? nil : $0 },
                        limit: params["limit"].flatMap(Int.init) ?? 20
                    ))
                }
                if action == "artist-points" {
                    return .json(CloudPlayStore.shared.localArtistPointsResponse(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02"
                    ))
                }
                if action == "artists-alltime-detail" {
                    return .json(CloudPlayStore.shared.localArtistsAllTime(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        sort: params["sort"] ?? "hours",
                        limit: params["limit"].flatMap(Int.init) ?? 100
                    ))
                }
                if action == "artists-week" {
                    return .json(CloudPlayStore.shared.localArtistsWeek(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        limit: params["limit"].flatMap(Int.init) ?? 10
                    ))
                }
                if action == "new-additions" {
                    return .json(CloudPlayStore.shared.localNewAdditions(
                        scope: params["scope"] ?? "",
                        asOf: params["asOf"] ?? "9999-12-31",
                        limit: params["limit"].flatMap(Int.init) ?? 25
                    ))
                }
                if action == "library-search" {
                    return .json(CloudPlayStore.shared.localLibrarySearch(
                        query: params["q"] ?? "",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        limit: params["limit"].flatMap(Int.init) ?? 15
                    ))
                }
                if action == "title-rules" { return .json(CloudPlayStore.shared.localTitleRules()) }
                if action == "alltime" {
                    return .json(["rows": CloudPlayStore.shared.localAllTime(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        mode: params["mode"] ?? "at",
                        limit: params["limit"].flatMap(Int.init) ?? 5000
                    )])
                }
                if action == "artists-alltime" {
                    return .json(["rows": CloudPlayStore.shared.localArtistAllTime(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        limit: params["limit"].flatMap(Int.init) ?? 5000
                    )])
                }
                if action == "albums-alltime" {
                    return .json(["rows": CloudPlayStore.shared.localAlbumAllTime(
                        asOf: params["asOf"] ?? "9999-12-31",
                        lastfmFrom: params["lastfmFrom"] ?? "2024-12-02",
                        limit: params["limit"].flatMap(Int.init) ?? 5000
                    )])
                }
                if action == "release-years" {
                    return .json(["rows": CloudPlayStore.shared.localReleaseYears()])
                }
                guard let raw = params["payload"], let data = raw.data(using: .utf8),
                      let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    return .error("Dữ liệu local stats không hợp lệ.")
                }
                switch action {
                case "snapshot-begin": return .json(CloudPlayStore.shared.beginLocalSnapshot(payload))
                case "snapshot-page":
                    guard let snapshotID = payload["snapshotId"] as? String,
                          let entity = payload["entity"] as? String,
                          let rows = payload["rows"] as? [[String: Any]] else {
                        return .error("Trang snapshot không hợp lệ.")
                    }
                    return .json(CloudPlayStore.shared.stageLocalSnapshotPage(snapshotID: snapshotID, entity: entity, rows: rows))
                case "snapshot-finalize": return .json(CloudPlayStore.shared.finalizeLocalSnapshot(payload))
                case "delta": return .json(CloudPlayStore.shared.applyLocalDelta(payload))
                case "readiness": return .json(CloudPlayStore.shared.recordLocalReadiness(payload))
                default: return .error("Lệnh local stats không hợp lệ.")
                }
            case "/cloud-play":
                if params["action"] == "sync" {
                    CloudPlayStore.shared.sync()
                    return .json(CloudPlayStore.shared.status())
                }
                if params["action"] == "status" {
                    return .json(CloudPlayStore.shared.status())
                }
                guard let eventID = params["eventId"],
                      let startedAt = params["startedAt"].flatMap(Int.init),
                      let completedAt = params["completedAt"].flatMap(Int.init) else {
                    return .error("Thiếu dữ liệu lượt nghe CloudKit.")
                }
                let saved = CloudPlayStore.shared.save(CloudPlayEvent(
                    eventId: eventID,
                    persistentId: params["persistentId"], trackId: params["trackId"],
                    title: params["title"] ?? "", artist: params["artist"] ?? "",
                    album: params["album"], startedAt: startedAt, completedAt: completedAt,
                    duration: params["duration"].flatMap(Int.init) ?? 0,
                    device: params["device"] ?? "mac",
                    intentId: params["intentId"], intentOrdinal: params["intentOrdinal"].flatMap(Int.init),
                    startReason: params["startReason"], sourcePosition: params["sourcePosition"].flatMap(Int.init),
                    sleepContext: SleepListeningContext.decode(params["sleepContext"])
                ))
                return .json(["ok": saved])
            case "/native-play-outbox":
                if params["action"] == "ack" {
                    let eventIDs = Set((params["ids"] ?? "").split(separator: ",").map(String.init))
                    let intentIDs = Set((params["intentIds"] ?? "").split(separator: ",").map(String.init))
                    let removed = CloudPlayStore.shared.acknowledgeInferredNativeEvents(eventIDs)
                        + CloudPlayStore.shared.acknowledgePlayIntents(intentIDs)
                    return .json(["ok":true,"removed":removed])
                }
                let events = CloudPlayStore.shared.pendingInferredNativeEvents()
                    + CloudPlayStore.shared.pendingBonusIntentEvents()
                let encoded = ((try? JSONEncoder().encode(events))
                    .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [[String: Any]] } ?? [])
                    .map { row -> [String: Any] in
                        var next = row
                        if let pid = row["persistentId"] as? String, !pid.isEmpty,
                           (try? self.library.item(id: pid)) != nil {
                            next["inLibrary"] = true
                        }
                        return next
                    }
                return .json(["events":encoded,"pending":encoded.count,"dropped":0])
            case "/waveform-reindex": return .json(try NASWaveformStore.shared.reindexFolder())
            case "/waveform-folder": return .json(try NASWaveformStore.shared.selectFolder())
            case "/waveform-status":
                var result = NASWaveformStore.shared.configurationStatus()
                result.merge(NASWaveformStore.shared.match(title:params["title"] ?? "",artist:params["artist"] ?? "",album:params["album"] ?? "")) { _, new in new }
                return .json(result)
            case "/waveform-links": return .json(NASWaveformStore.shared.links())
            case "/waveform-energies": return .json(NASWaveformStore.shared.energyMap())
            case "/waveform-generate": return .json(try NASWaveformStore.shared.generate(title:params["title"] ?? "",artist:params["artist"] ?? "",album:params["album"] ?? "",includeMeter:params["includeMeter"] == "1",includeSpectrum:params["includeSpectrum"] == "1", spectrumAt:params["spectrumAt"].flatMap(Double.init)))
            case "/vu-presentation":
                if params["enabled"] == "1" && vuActivity == nil { vuActivity = ProcessInfo.processInfo.beginActivity(options:[.idleDisplaySleepDisabled],reason:"Đang hiển thị VU") }
                if params["enabled"] != "1", let activity = vuActivity { ProcessInfo.processInfo.endActivity(activity);vuActivity=nil }
                return .json(["ok":true])
            case "/sleep-mode":
                if let enabled = params["enabled"] {
                    let rawMode = params["mode"] ?? "sleep"
                    let mode = (rawMode == "read" || rawMode == "work") ? rawMode : "sleep"
                    let expectedMode: String? = (mode == "read" || mode == "work") ? mode : nil
                    if enabled == "0" { _ = SleepListeningMode.configure(enabled: false, queueCount: 0) }
                    else if SleepListeningMode.current()?.mode != expectedMode || SleepListeningMode.current() == nil {
                        let snapshot = try controller.state(includeQueue: true)
                        let queueRows = (snapshot["queue"] as? [[String: Any]]) ?? []
                        let count = queueRows.count
                        guard count > 0 else { return .error("Không đọc được queue để bật chế độ.") }
                        let ids = queueRows.compactMap { $0["id"] as? String }
                        _ = SleepListeningMode.configure(enabled: true, queueCount: count, persistentIDs: ids, mode: mode)
                    }
                }
                return .json(SleepListeningMode.response())
            case "/repeat-mode": return .json(try controller.repeatSelection(mode: params["mode"], enabled: params["enabled"] == "1"))
            case "/player-state": return .json(try controller.state(includeQueue: params["queue"] != "0"))
            case "/control": try controller.control(params["action"] ?? ""); return .json(["ok": true])
            case "/seek": try controller.seek(Double(params["position"] ?? "0") ?? 0); return .json(["ok": true])
            case "/track-action":
                let action = params["action"] ?? "play"
                if ["next", "after", "last"].contains(action) {
                    let id = try controller.queueTrack(id: params["pid"] ?? "", artist: params["artist"] ?? "", title: params["title"] ?? "", album: params["album"] ?? "", action: action, storeID: params["sid"] ?? "", catalogURL: params["url"] ?? "")
                    return .json(["ok": true, "persistentID": id])
                }
                return .json(try withBonusIntent(params["bonusIntent"]) {
                    let id = try controller.playTrack(id: params["pid"] ?? "", artist: params["artist"] ?? "", title: params["title"] ?? "", album: params["album"] ?? "", storeID: params["sid"] ?? "", catalogURL: params["url"] ?? "")
                    let playlistUsageSession = try controller.beginPlaylistUsageSession(
                        id: params["sourcePlaylist"] ?? "", selectedID: id
                    )
                    return ["ok": true, "persistentID": id, "playlistUsageSession": playlistUsageSession]
                })
            case "/open-library-music":
                _ = try controller.playTrack(id: params["pid"] ?? "", artist: params["artist"] ?? "", title: params["title"] ?? "", album: params["album"] ?? "", revealOnly: true)
                return .json(["opened": true])
            case "/artwork":
                guard let artwork = try library.artwork(id: params["pid"] ?? "") else { return .error("Không có artwork.", status: "404 Not Found") }
                return BridgeResponse(status: "200 OK", contentType: artwork.1, body: artwork.0)
            case "/apple-album-tracks":
                return .json(try library.albumTracksJSON(artist: params["artist"] ?? "", album: params["title"] ?? ""))
            case "/library-local": return .json(try library.localLibraryJSON())
            case "/playlist-mode-tags":
                // ITLibrary omits descriptions. Query Music only on a mode request, never during roster seeding.
                let fields = try runMusicScript("""
                tell application "Music"
                  return {persistent ID of every user playlist, description of every user playlist}
                end tell
                """)
                guard let ids = fields?.atIndex(1), let descriptions = fields?.atIndex(2),
                      ids.numberOfItems == descriptions.numberOfItems else {
                    throw NSError(domain: "MusicBridge", code: 409, userInfo: [NSLocalizedDescriptionKey: "Không đọc được mô tả playlist từ Music."])
                }
                var tags: [String: String] = [:]
                // Keep the original indices: a missing description still occupies a slot.
                for index in 0..<ids.numberOfItems {
                    guard let id = ids.atIndex(index + 1)?.stringValue,
                          let value = descriptions.atIndex(index + 1)?.stringValue, !value.isEmpty else { continue }
                    tags[id.uppercased()] = value
                }
                return .json(["tags":tags])
            case "/playlist-snapshot":
                if params["fresh"] == "1" { library.reload() }
                return .json(try library.playlistSnapshotJSON())
            case "/tracks": return .json(try library.playlistTracksJSON(id: params["playlist"] ?? ""))
            case "/playlist-reorder":
                guard let raw = params["expected"]?.data(using: .utf8),
                      let expected = try JSONSerialization.jsonObject(with: raw) as? [String],
                      let from = params["from"].flatMap(Int.init), let to = params["to"].flatMap(Int.init) else {
                    return .json(["error": "Thiếu thứ tự playlist."], status: "400 Bad Request")
                }
                var selected: [Int]? = nil
                if let value = params["selected"] {
                    guard let data = value.data(using: .utf8), let indices = try JSONSerialization.jsonObject(with: data) as? [Int] else {
                        return .json(["error": "Nhóm bài được chọn chưa hợp lệ."], status: "400 Bad Request")
                    }
                    selected = indices
                }
                try controller.reorderPlaylist(playlistID: params["playlist"] ?? "", expected: expected, from: from, to: to, selected: selected)
                return .json(["ok": true])
            case "/playlist-metadata": return .json(try controller.playlistMetadata(id: params["playlist"] ?? ""))
            case "/playlist-folders": return .json(["folders": try controller.playlistFolders()])
            case "/playlist-manage": return .json(["ok": true, "id": try controller.managePlaylist(params)])
            case "/playlist-add-track":
                let alreadyInPlaylist = try controller.addTrackToPlaylist(
                    playlistID: params["playlist"] ?? "", id: params["pid"] ?? "",
                    artist: params["artist"] ?? "", title: params["title"] ?? "", album: params["album"] ?? ""
                )
                return .json(["ok": true, "alreadyInPlaylist": alreadyInPlaylist])
            case "/library-add":
                let alreadyInLibrary = try controller.addCatalogTrackToLibrary(
                    storeID: params["sid"] ?? "", catalogURL: params["url"] ?? "", title: params["title"] ?? ""
                )
                return .json(["ok": true, "alreadyInLibrary": alreadyInLibrary])
            case "/play":
                let excludedIDs = Set((params["exclude"] ?? "").split(separator: ",").map(String.init))
                return .json(try withBonusIntent(params["bonusIntent"]) {
                    let id = try controller.playPlaylist(id: params["playlist"] ?? "", shuffle: params["action"] == "shuffle", startID: params["track"] ?? "", startArtist: params["artist"] ?? "", startTitle: params["title"] ?? "", excludedIDs: excludedIDs, fullList: params["fullList"] == "1", randomStart: params["randomStart"] == "1", sessionMode: params["sessionMode"] ?? "", sleepCount: params["sleepCount"] == "5" ? 5 : 3, minutes: params["minutes"].flatMap(Double.init), oldestFirst: params["oldestFirst"] == "1")
                    return ["ok": true, "persistentID": id]
                })
            case "/open-playlist": try controller.revealPlaylist(id: params["playlist"] ?? ""); return .json(["opened": true])
            case "/album-action":
                let excludedIDs = Set((params["exclude"] ?? "").split(separator: ",").map(String.init))
                return .json(try withBonusIntent(params["bonusIntent"]) {
                    let id = try controller.playAlbum(artist: params["artist"] ?? "", album: params["album"] ?? "", shuffle: params["action"] == "shuffle", startID: params["track"] ?? "", startTitle: params["title"] ?? "", excludedIDs: excludedIDs, fullList: params["fullList"] == "1", randomStart: params["randomStart"] == "1", minutes: params["minutes"].flatMap(Double.init), oldestFirst: params["oldestFirst"] == "1")
                    return ["ok": true, "persistentID": id]
                })
            case "/queue-action":
                let ids = (params["ids"] ?? "").split(separator: ",").map(String.init)
                let entries = try MacQueueEntry.decode(items: params["items"], ids: ids)
                let excludedIDs = Set((params["exclude"] ?? "").split(separator: ",").map(String.init))
                return .json(try withBonusIntent(params["bonusIntent"]) {
                    let resolved = try controller.playQueue(entries: entries, shuffle: params["action"] == "shuffle", readSession: params["sessionMode"] == "read", minutes: params["minutes"].flatMap(Double.init), oldestFirst: params["oldestFirst"] == "1", playlistID: params["playlist"] ?? "", excludedIDs: excludedIDs, queueTitle: params["title"] ?? "")
                    return ["ok": true, "persistentID": resolved]
                })
            case "/queue-play":
                try controller.playQueueItem(at: Int(params["index"] ?? "-1") ?? -1)
                return .json(["ok": true])
            case "/queue-clear-upcoming": try controller.clearUpcomingQueue(); return .json(["ok": true])
            case "/queue-remove":
                try controller.removeQueueItem(at: Int(params["index"] ?? "-1") ?? -1)
                return .json(["ok": true])
            case "/queue-remove-many":
                let indexes = (params["indexes"] ?? "").split(separator: ",").compactMap { Int($0) }
                try controller.removeQueueItems(at: indexes)
                return .json(["ok": true])
            case "/queue-move":
                guard let from = params["from"].flatMap(Int.init), let to = params["to"].flatMap(Int.init) else {
                    return .error("Thiếu vị trí trong hàng chờ.")
                }
                try controller.moveQueueItem(from: from, to: to)
                return .json(["ok": true])
            default: return .error("Không tìm thấy native endpoint.", status: "404 Not Found")
            }
        } catch {
            return .error(error.localizedDescription, status: "500 Internal Server Error")
        }
    }

    private func fetchLocalSync(remotePath: String, token: String) -> BridgeResponse {
        let allowedPaths = Set([
            "/local-sync/manifest", "/local-sync/snapshot", "/local-sync/delta",
            "/charts/songs", "/charts/artists", "/charts/albums"
        ])
        guard let relative = URLComponents(string: remotePath),
              allowedPaths.contains(relative.path),
              !token.isEmpty,
              let url = URL(string: "https://stats.helloween2610.workers.dev" + remotePath) else {
            return .error("Đường dẫn đồng bộ không hợp lệ.")
        }
        var request = URLRequest(url: url)
        request.timeoutInterval = 40
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let semaphore = DispatchSemaphore(value: 0)
        var result = BridgeResponse.error("Server đồng bộ chưa phản hồi.", status: "504 Gateway Timeout")
        URLSession.shared.dataTask(with: request) { data, response, error in
            defer { semaphore.signal() }
            if let error {
                result = .error(error.localizedDescription, status: "502 Bad Gateway")
                return
            }
            let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 502
            let status = (200..<300).contains(statusCode) ? "\(statusCode) OK" : "\(statusCode) Error"
            result = BridgeResponse(
                status: status,
                contentType: "application/json",
                body: data ?? Data("{\"error\":\"empty sync response\"}".utf8)
            )
        }.resume()
        if semaphore.wait(timeout: .now() + 42) == .timedOut {
            return .error("Server đồng bộ quá thời gian phản hồi.", status: "504 Gateway Timeout")
        }
        return result
    }

    private func send(_ response: BridgeResponse, over connection: NWConnection) {
        let header = "HTTP/1.1 \(response.status)\r\nContent-Type: \(response.contentType)\r\nContent-Length: \(response.body.count)\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n"
        var data = Data(header.utf8)
        data.append(response.body)
        connection.send(content: data, completion: .contentProcessed { _ in connection.cancel() })
    }
}
