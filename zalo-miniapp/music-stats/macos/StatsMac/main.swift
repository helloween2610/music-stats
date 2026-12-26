import AppKit
import iTunesLibrary
import Network
import WebKit

private final class AssetHTTPServer {
    private let root: URL
    private let queue = DispatchQueue(label: "com.minlab.musicstats.mac.assets")
    private var listener: NWListener?
    private let mimeTypes: [String: String] = [
        "css": "text/css",
        "html": "text/html",
        "ico": "image/x-icon",
        "jpeg": "image/jpeg",
        "jpg": "image/jpeg",
        "js": "text/javascript",
        "json": "application/json",
        "mp4": "video/mp4",
        "wav": "audio/wav",
        "png": "image/png",
        "svg": "image/svg+xml",
        "webp": "image/webp",
        "woff": "font/woff",
        "woff2": "font/woff2",
    ]

    init(root: URL) {
        self.root = root.standardizedFileURL
    }

    func start(ready: @escaping (UInt16) -> Void) throws {
        let port = NWEndpoint.Port(rawValue: 8766)!
        let listener = try NWListener(using: .tcp, on: port)
        listener.newConnectionHandler = { [weak self] connection in
            self?.serve(connection)
        }
        listener.stateUpdateHandler = { state in
            guard case .ready = state, let port = listener.port else { return }
            DispatchQueue.main.async { ready(port.rawValue) }
        }
        self.listener = listener
        listener.start(queue: queue)
    }

    private func serve(_ connection: NWConnection) {
        connection.start(queue: queue)
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { [weak self] data, _, _, _ in
            guard let self, let data, let request = String(data: data, encoding: .utf8) else {
                connection.cancel()
                return
            }
            let target = request.split(separator: " ").dropFirst().first.map(String.init) ?? "/"
            let requestPath = target.split(separator: "?", maxSplits: 1).first.map(String.init) ?? "/"
            // WebKit can reload a History API URL without first visiting the app root.
            let isDocument = request.components(separatedBy: "\r\n").contains {
                $0.lowercased().hasPrefix("accept:") && $0.lowercased().contains("text/html")
            }
            let pageRoutes = ["mac","player","trend","trend-month","trend-year","overview","releases","saved-releases","settings","library","notifications","search","recent","reconciliation","best-albums","loved-playlists","playlists","playlist","top-playlists","period-top","top100","artists","unmatched","rules","rising","album","song","artist","artist-songs","widget-preview","release-years","last-month","this-month","this-year","all-time"]
            let firstSegment = requestPath.split(separator: "/").first.map(String.init) ?? ""
            let shell = requestPath == "/" || (isDocument && pageRoutes.contains(firstSegment))
            let path = shell ? "/mac.html" : requestPath
            let relativePath = path.removingPercentEncoding?.trimmingCharacters(in: CharacterSet(charactersIn: "/")) ?? ""
            let fileURL = self.root.appendingPathComponent(relativePath).standardizedFileURL
            guard fileURL.path.hasPrefix(self.root.path + "/"),
                  let attrs = try? FileManager.default.attributesOfItem(atPath: fileURL.path),
                  let fileSize = (attrs[.size] as? NSNumber)?.intValue else {
                fputs("Asset 404: \(path)\n", stderr)
                self.send(status: "404 Not Found", mimeType: "text/plain", body: Data("Not found".utf8), over: connection)
                return
            }
            let ext = fileURL.pathExtension.lowercased()
            let mimeType = self.mimeTypes[ext] ?? "application/octet-stream"
            let cacheControl = ["mp4", "png", "jpg", "jpeg", "webp", "wav", "woff", "woff2"].contains(ext)
                ? "public, max-age=3600"
                : "no-cache"
            // WebKit requests byte ranges when loading/looping HTML video.
            // Stream only the requested byte range via FileHandle instead of loading the entire MP4 into RAM.
            if ext == "mp4" {
                let rangeHeader = request.components(separatedBy: "\r\n").first { $0.lowercased().hasPrefix("range:") }
                if let rangeHeader {
                    let value = String(rangeHeader.dropFirst(6)).trimmingCharacters(in: .whitespaces)
                    let parts = value.lowercased().hasPrefix("bytes=") ? String(value.dropFirst(6)).split(separator: "-", omittingEmptySubsequences: false) : []
                    var lower = -1, upper = -1
                    if parts.count == 2 {
                        if parts[0].isEmpty, let suffix = Int(parts[1]), suffix > 0 {
                            lower = max(0, fileSize - suffix); upper = fileSize - 1
                        } else if let start = Int(parts[0]), start >= 0 {
                            lower = start
                            upper = parts[1].isEmpty ? fileSize - 1 : min(Int(parts[1]) ?? -1, fileSize - 1)
                        }
                    }
                    guard lower >= 0, lower < fileSize, upper >= lower,
                          let handle = try? FileHandle(forReadingFrom: fileURL) else {
                        self.send(status: "416 Range Not Satisfiable", mimeType: mimeType, body: Data(), extraHeaders: "Content-Range: bytes */\(fileSize)\r\n", cacheControl: cacheControl, over: connection)
                        return
                    }
                    defer { try? handle.close() }
                    let length = upper - lower + 1
                    try? handle.seek(toOffset: UInt64(lower))
                    let slice = (try? handle.read(upToCount: length)) ?? Data()
                    self.send(status: "206 Partial Content", mimeType: mimeType, body: slice, extraHeaders: "Accept-Ranges: bytes\r\nContent-Range: bytes \(lower)-\(lower + slice.count - 1)/\(fileSize)\r\n", cacheControl: cacheControl, over: connection)
                    return
                }
                guard let body = try? Data(contentsOf: fileURL) else {
                    self.send(status: "404 Not Found", mimeType: "text/plain", body: Data("Not found".utf8), over: connection)
                    return
                }
                self.send(status: "200 OK", mimeType: mimeType, body: body, extraHeaders: "Accept-Ranges: bytes\r\n", cacheControl: cacheControl, over: connection)
                return
            }
            guard let body = try? Data(contentsOf: fileURL) else {
                self.send(status: "404 Not Found", mimeType: "text/plain", body: Data("Not found".utf8), over: connection)
                return
            }
            self.send(status: "200 OK", mimeType: mimeType, body: body, cacheControl: cacheControl, over: connection)
        }
    }

    private func send(status: String, mimeType: String, body: Data, extraHeaders: String = "", cacheControl: String = "no-cache", over connection: NWConnection) {
        let header = "HTTP/1.1 \(status)\r\nContent-Type: \(mimeType)\r\nContent-Length: \(body.count)\r\n\(extraHeaders)Cache-Control: \(cacheControl)\r\nConnection: close\r\n\r\n"
        var response = Data(header.utf8)
        response.append(body)
        connection.send(content: response, completion: .contentProcessed { _ in connection.cancel() })
    }
}

private final class WebNavigationDelegate: NSObject, WKNavigationDelegate, WKUIDelegate {
    var navigationFinished: (() -> Void)?
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { navigationFinished?() }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        if url.scheme == "http" && (url.host == "localhost" || url.host == "127.0.0.1") {
            decisionHandler(.allow)
        } else {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
        }
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        navigationFinished?()
        fputs("WKWebView navigation failed: \(error)\n", stderr)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        fputs("WKWebView WebContent process terminated; reloading.\n", stderr)
        webView.reload()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        navigationFinished?()
        fputs("WKWebView provisional navigation failed: \(error)\n", stderr)
    }
}

private final class JavaScriptConsole: NSObject, WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        fputs("WKWebView JavaScript: \(message.body)\n", stderr)
    }
}

// Native feedback avoids WKWebView audio activation/suspended-context failures.
// Only the fixed bundled cassette sample is exposed, never an arbitrary file/URL.
private final class CassetteButtonSound: NSObject, WKScriptMessageHandler {
    private let sound: NSSound? = Bundle.main.url(forResource: "CassetteButton", withExtension: "wav")
        .flatMap { NSSound(contentsOf: $0, byReference: false) }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.host == "localhost",
              message.body as? String == "play", let sound else { return }
        sound.stop()
        sound.volume = 0.35
        if !sound.play() { fputs("Cassette button sound could not start\n", stderr) }
    }
}

private final class MacTrackpadBridge: NSObject, NSGestureRecognizerDelegate {
    private weak var webView: WKWebView?
    private var magnification: CGFloat = 0

    init(webView: WKWebView) {
        self.webView = webView
        super.init()
        let recognizer = NSMagnificationGestureRecognizer(target: self, action: #selector(handleMagnification(_:)))
        recognizer.delegate = self
        webView.addGestureRecognizer(recognizer)
    }

    @objc private func handleMagnification(_ recognizer: NSMagnificationGestureRecognizer) {
        switch recognizer.state {
        case .began:
            magnification = 0
        case .changed:
            magnification += recognizer.magnification
            recognizer.magnification = 0
        case .ended:
            if magnification <= -0.08 {
                dispatch("two_finger_pinch")
            } else if magnification >= 0.08 {
                dispatch("two_finger_spread")
            }
            magnification = 0
        case .cancelled, .failed:
            magnification = 0
        default:
            break
        }
    }

    private func dispatch(_ gesture: String) {
        let script = "window.dispatchEvent(new CustomEvent('stats:mac-trackpad-gesture',{detail:{gesture:'\(gesture)'}}))"
        webView?.evaluateJavaScript(script)
    }

    func gestureRecognizer(
        _ gestureRecognizer: NSGestureRecognizer,
        shouldRecognizeSimultaneouslyWith otherGestureRecognizer: NSGestureRecognizer
    ) -> Bool {
        true
    }
}

private final class AppDelegate: NSObject, NSApplicationDelegate {
    private var window: NSWindow?
    private var assetServer: AssetHTTPServer?
    private var musicBridgeServer: MacMusicBridgeServer?
    private var navigationDelegate: WebNavigationDelegate?
    private var javaScriptConsole: JavaScriptConsole?
    private var trackpadBridge: MacTrackpadBridge?
    private var nativePlayOutboxObserver: NSObjectProtocol?
    private weak var playerWebView: WKWebView?
    private var openingView: NSView?

    private func showOpeningView() -> NSView? {
        guard let content = window?.contentView else { return nil }
        openingView?.removeFromSuperview()
        let panel = NSView(frame: content.bounds)
        panel.autoresizingMask = [.width, .height]
        panel.wantsLayer = true
        panel.layer?.backgroundColor = NSColor(srgbRed: 9/255, green: 10/255, blue: 13/255, alpha: 1).cgColor
        let logo = NSImageView()
        logo.image = Bundle.main.url(forResource: "MonoLaunch", withExtension: "png").flatMap { NSImage(contentsOf: $0) }
        logo.imageScaling = .scaleProportionallyUpOrDown
        panel.addSubview(logo)
        logo.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            logo.widthAnchor.constraint(equalToConstant: 120), logo.heightAnchor.constraint(equalToConstant: 120),
            logo.centerXAnchor.constraint(equalTo: panel.centerXAnchor), logo.centerYAnchor.constraint(equalTo: panel.centerYAnchor)
        ])
        content.addSubview(panel)
        openingView = panel
        return panel
    }

    private func dismissOpeningView(_ panel: NSView?) {
        guard let panel, openingView === panel else { return }
        panel.removeFromSuperview()
        openingView = nil
    }

    private var rosterRefresh: DispatchWorkItem?
    private var rosterDirty = false

    @objc private func musicLibraryChanged() {
        rosterDirty = true
        scheduleRosterRefresh()
    }

    private func scheduleRosterRefresh() {
        guard rosterDirty, NSApp.isActive else { return }
        rosterRefresh?.cancel()
        let item = DispatchWorkItem { [weak self] in
            guard let self, NSApp.isActive else { return }
            self.rosterDirty = false
            self.playerWebView?.evaluateJavaScript("window.dispatchEvent(new Event('stats:music-library-changed'))")
        }
        rosterRefresh = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 1, execute: item)
    }

    @objc private func didWake() {
        guard NSApp.isActive else { return }
        musicBridgeServer?.applicationDidBecomeActive()
        guard let web = playerWebView, let panel = showOpeningView() else { return }
        web.callAsyncJavaScript("await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))",
                                arguments: [:], in: nil, in: .page) { [weak self, weak panel] _ in
            self?.dismissOpeningView(panel)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self, weak panel] in self?.dismissOpeningView(panel) }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        guard let webRoot = Bundle.main.resourceURL?.appendingPathComponent("Web", isDirectory: true) else {
            NSApp.terminate(nil)
            return
        }

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.preferences.setValue(true, forKey: "developerExtrasEnabled")
        let javaScriptConsole = JavaScriptConsole()
        configuration.userContentController.add(javaScriptConsole, name: "console")
        configuration.userContentController.add(CassetteButtonSound(), name: "cassetteButton")
        configuration.userContentController.addUserScript(WKUserScript(
            source: """
            window.statsMacOSMajor = \(ProcessInfo.processInfo.operatingSystemVersion.majorVersion);
            for (const level of ['error', 'warn']) {
              const original = console[level].bind(console);
              console[level] = (...args) => {
                window.webkit.messageHandlers.console.postMessage('Console ' + level + ': ' + args.map(value => value?.stack || value?.message || String(value)).join(' '));
                original(...args);
              };
            }
            window.addEventListener('error', event => window.webkit.messageHandlers.console.postMessage(event.message + ' @ ' + event.filename + ':' + event.lineno));
            window.addEventListener('unhandledrejection', event => {
              const reason = event.reason;
              const details = reason && typeof reason === 'object'
                ? JSON.stringify(Object.fromEntries(Object.getOwnPropertyNames(reason).map(key => [key, reason[key]])))
                : String(reason);
              window.webkit.messageHandlers.console.postMessage('Unhandled promise: ' + String(reason?.stack || reason?.message || details));
            });
            """,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: false
        ))
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.customUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
        let navigationDelegate = WebNavigationDelegate()
        webView.navigationDelegate = navigationDelegate
        webView.uiDelegate = navigationDelegate
        webView.allowsMagnification = false
        webView.setValue(false, forKey: "drawsBackground")
        let trackpadBridge = MacTrackpadBridge(webView: webView)

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1400, height: 900),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = "Sổ Nghe Nhạc"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.backgroundColor = NSColor(calibratedWhite: 0.055, alpha: 1)
        window.minSize = NSSize(width: 960, height: 640)
        let content = NSView(frame: window.contentView?.bounds ?? .zero)
        webView.frame = content.bounds
        webView.autoresizingMask = [.width, .height]
        content.addSubview(webView)
        window.contentView = content
        self.window = window
        self.playerWebView = webView
        let startupPanel = showOpeningView()
        navigationDelegate.navigationFinished = { [weak self, weak startupPanel] in self?.dismissOpeningView(startupPanel) }
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(didWake), name: NSWorkspace.didWakeNotification, object: nil)
        if #available(macOS 13, *) {
            DistributedNotificationCenter.default().addObserver(self, selector: #selector(musicLibraryChanged),
                name: .ITLibraryDidChange, object: nil, suspensionBehavior: .coalesce)
        }
        window.center()
        window.makeKeyAndOrderFront(nil)

        self.navigationDelegate = navigationDelegate
        self.javaScriptConsole = javaScriptConsole
        self.trackpadBridge = trackpadBridge
        self.window = window
        let musicBridgeServer = MacMusicBridgeServer()
        self.musicBridgeServer = musicBridgeServer
        nativePlayOutboxObserver = NotificationCenter.default.addObserver(
            forName: .statsNativePlayOutboxChanged,
            object: nil,
            queue: .main
        ) { [weak webView] _ in
            webView?.evaluateJavaScript("window.dispatchEvent(new Event('stats:native-play-outbox'))")
        }
        let assetServer = AssetHTTPServer(root: webRoot)
        self.assetServer = assetServer
        do {
            try musicBridgeServer.start { bridgePort in
                do {
                    try assetServer.start { assetPort in
                        webView.configuration.userContentController.addUserScript(WKUserScript(
                            source: "if(location.origin==='http://localhost:\(assetPort)')window.statsMacBridgePort=\(bridgePort);",
                            injectionTime: .atDocumentStart, forMainFrameOnly: true
                        ))
                        webView.load(URLRequest(url: URL(string: "http://localhost:\(assetPort)/?desktop=1&mac=1&native=1&bridgePort=\(bridgePort)")!))
                    }
                } catch {
                    let alert = NSAlert(error: error)
                    alert.runModal()
                }
            }
        } catch {
            let alert = NSAlert(error: error)
            alert.runModal()
        }
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        scheduleRosterRefresh()
        musicBridgeServer?.applicationDidBecomeActive()
    }

    func applicationWillTerminate(_ notification: Notification) {
        rosterRefresh?.cancel()
        DistributedNotificationCenter.default().removeObserver(self)
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        if let nativePlayOutboxObserver {
            NotificationCenter.default.removeObserver(nativePlayOutboxObserver)
            self.nativePlayOutboxObserver = nil
        }
    }
}

private func installMainMenu() {
    let mainMenu = NSMenu()
    let appMenuItem = NSMenuItem()
    mainMenu.addItem(appMenuItem)
    let appMenu = NSMenu()
    appMenu.addItem(withTitle: "Giới thiệu Sổ Nghe Nhạc", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Ẩn Sổ Nghe Nhạc", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    appMenu.addItem(withTitle: "Thoát Sổ Nghe Nhạc", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    appMenuItem.submenu = appMenu
    let editMenuItem = NSMenuItem()
    let editMenu = NSMenu(title: "Chỉnh sửa")
    editMenu.addItem(withTitle: "Hoàn tác", action: NSSelectorFromString("undo:"), keyEquivalent: "z")
    let redo = editMenu.addItem(withTitle: "Làm lại", action: NSSelectorFromString("redo:"), keyEquivalent: "z")
    redo.keyEquivalentModifierMask = [.command, .shift]
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "Cắt", action: NSSelectorFromString("cut:"), keyEquivalent: "x")
    editMenu.addItem(withTitle: "Sao chép", action: NSSelectorFromString("copy:"), keyEquivalent: "c")
    editMenu.addItem(withTitle: "Dán", action: NSSelectorFromString("paste:"), keyEquivalent: "v")
    editMenu.addItem(withTitle: "Chọn tất cả", action: NSSelectorFromString("selectAll:"), keyEquivalent: "a")
    editMenuItem.submenu = editMenu
    mainMenu.addItem(editMenuItem)
    NSApp.mainMenu = mainMenu
}

let application = NSApplication.shared
private let delegate = AppDelegate()
application.delegate = delegate
application.setActivationPolicy(.regular)
installMainMenu()
application.run()
