import Capacitor
import CryptoKit
import WebKit
import Darwin
import AudioToolbox
import AVFoundation
import MediaPlayer


// Bounded, process-owned diagnostics survive WebContent reloads and app crashes.
final class StatsPlayerDiagnostics {
    static let shared = StatsPlayerDiagnostics()
    private let queue = DispatchQueue(label: "stats.player.diagnostics", qos: .utility)
    // Serial-queue-owned rings: avoid parsing the entire on-disk history for
    // every event. Coalesce routine telemetry; crash breadcrumbs stay immediate.
    private var rings: [String: [[String: Any]]] = [:]
    private var pending = Set<String>()
    private func flush(_ name: String) {
        guard let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
              let rows = rings[name], let data = try? JSONSerialization.data(withJSONObject: rows) else { return }
        try? data.write(to: folder.appendingPathComponent(name), options: .atomic)
    }
    // One bounded crash breadcrumb, written before entering MediaPlayer. Do not
    // enqueue one full diagnostic-ring rewrite for every playlist in a scan.
    func playlistCheckpoint(_ detail: [String: Any]) {
        guard let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
              let data = try? JSONSerialization.data(withJSONObject: [
                "at": ISO8601DateFormatter().string(from: Date()), "detail": detail,
                "build": Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
              ]) else { return }
        try? data.write(to: folder.appendingPathComponent("playlist-snapshot-checkpoint.json"), options: .atomic)
    }
    func record(_ event: String, _ detail: [String: Any] = [:]) {
        queue.async {
            guard let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
            let health = event == "ui-health" || event == "ui-health-pending"
            let name = event == "memory-route" ? "memory-diagnostics.json" : health ? "player-health.json" : "player-diagnostics.json"
            let limit = health ? 60 : 300
            if self.rings[name] == nil {
                let old = (try? Data(contentsOf: folder.appendingPathComponent(name))).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [[String: Any]] } ?? []
                self.rings[name] = Array(old.suffix(limit))
            }
            self.rings[name, default: []].append(["at": ISO8601DateFormatter().string(from: Date()), "event": event,
                         "build": Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "", "detail": detail])
            self.rings[name] = Array(self.rings[name, default: []].suffix(limit))
            let urgent = event.contains("error") || event.contains("failed") || event.contains("termination") || event.contains("terminated") || event == "native-view-load"
            if urgent { self.flush(name) }
            else if self.pending.insert(name).inserted {
                self.queue.asyncAfter(deadline: .now() + 2) {
                    self.pending.remove(name)
                    self.flush(name)
                }
            }
        }
    }
}

// Aggregated transport volume, not payload contents or WebContent RSS.
@MainActor private enum StatsBridgeTraffic {
    static var rows: [String: [String: Double]] = [:]
    static func record(path: String, bytes: Int, duration: Double, sourceBytes: Int? = nil, unchanged: Bool = false) {
        let key = rows[path] != nil || rows.count < 24 ? path : "other"
        var value = rows[key] ?? ["calls": 0, "bytes": 0, "maxBytes": 0, "durationMs": 0]
        value["sourceBytes", default: 0] += Double(sourceBytes ?? bytes)
        if unchanged { value["unchanged", default: 0] += 1 }
        value["calls", default: 0] += 1
        value["bytes", default: 0] += Double(bytes)
        value["maxBytes"] = max(value["maxBytes"] ?? 0, Double(bytes))
        value["durationMs", default: 0] += duration * 1000
        rows[key] = value
    }
    static func drain() -> [String: [String: Double]] {
        let snapshot = rows; rows.removeAll(keepingCapacity: true); return snapshot
    }
}

private enum StatsConditionalRead {
    static let actions: Set<String> = ["library-metadata", "artist-history", "song-history", "song-streaks", "current-streaks", "collection-streaks", "ratings", "alltime", "artists-alltime", "albums-alltime", "overview", "album-history-summary", "song-rank-history", "album-history"]
    static func payload(response: HTTPResponse, query: [String: String]) -> [String: Any]? {
        guard response.status == 200, query["__conditional"] == "1", actions.contains(query["action"] ?? ""),
              let object = try? JSONSerialization.jsonObject(with: response.body, options: [.fragmentsAllowed]),
              let canonical = try? JSONSerialization.data(withJSONObject: object, options: [.fragmentsAllowed, .sortedKeys]) else { return nil }
        let tag = SHA256.hash(data: canonical).map { String(format: "%02x", $0) }.joined()
        if query["__ifNoneMatch"] == tag { return ["status": 200, "etag": tag, "notModified": true, "body": ""] }
        return ["status": 200, "etag": tag, "body": String(data: canonical, encoding: .utf8) ?? "null"]
    }
}

private final class StatsNavigationDiagnostics: NSObject, WKNavigationDelegate {
    let downstream: WKNavigationDelegate
    var onTermination: (() -> Void)?
    init(_ downstream: WKNavigationDelegate) { self.downstream = downstream }
    override func responds(to selector: Selector!) -> Bool { super.responds(to: selector) || downstream.responds(to: selector) }
    override func forwardingTarget(for selector: Selector!) -> Any? { downstream.responds(to: selector) ? downstream : super.forwardingTarget(for: selector) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        StatsPlayerDiagnostics.shared.record("webcontent-terminated", ["path": webView.url?.path ?? ""])
        onTermination?()
        downstream.webViewWebContentProcessDidTerminate?(webView)
    }
}

// Short mechanical feedback via AVAudioPlayer (.playback + .mixWithOthers) so
// clicks are audible on iPhone even when the Ring/Silent switch is muted, while
// automatically deactivating AVAudioSession ~1.2s after playback so iOS can sleep
// audio hardware and never cause background thermal/battery drain.
private final class StatsCassetteButtonSound: NSObject, WKScriptMessageHandler {
    private var player: AVAudioPlayer?
    private var sessionActive = false
    private var deactivateWorkItem: DispatchWorkItem?

    override init() {
        super.init()
        guard let assets = Bundle.main.resourceURL?.appendingPathComponent("public/assets"),
              let files = try? FileManager.default.contentsOfDirectory(at: assets, includingPropertiesForKeys: nil),
              let sample = files.first(where: { $0.lastPathComponent.hasPrefix("cassette-button-") && $0.pathExtension == "wav" }) else {
            StatsPlayerDiagnostics.shared.record("button-sound-missing")
            return
        }
        do {
            let p = try AVAudioPlayer(contentsOf: sample)
            p.volume = 0.55
            p.prepareToPlay()
            player = p
            StatsPlayerDiagnostics.shared.record("button-sound-loaded", ["engine": "AVAudioPlayer", "ready": true])
        } catch {
            StatsPlayerDiagnostics.shared.record("button-sound-load-failed", ["error": error.localizedDescription])
        }
        NotificationCenter.default.addObserver(self, selector: #selector(deactivateSessionNow), name: UIApplication.willResignActiveNotification, object: nil)
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        deactivateWorkItem?.cancel()
        deactivateSessionNow()
    }

    @objc private func deactivateSessionNow() {
        deactivateWorkItem?.cancel()
        deactivateWorkItem = nil
        guard sessionActive else { return }
        sessionActive = false
        if player?.isPlaying == true { player?.stop() }
        if !AVAudioSession.sharedInstance().isOtherAudioPlaying {
            try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let host = message.frameInfo.securityOrigin.host
        guard message.frameInfo.isMainFrame, (host == "localhost" || host == "127.0.0.1"),
              message.body as? String == "play",
              let player,
              UIApplication.shared.applicationState == .active,
              MPMusicPlayerController.systemMusicPlayer.playbackState != .playing,
              !AVAudioSession.sharedInstance().isOtherAudioPlaying else { return }
        deactivateWorkItem?.cancel()
        if !sessionActive {
            let session = AVAudioSession.sharedInstance()
            try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            try? session.setActive(true)
            sessionActive = true
        }
        if player.isPlaying { player.stop() }
        player.currentTime = 0
        player.play()
        let work = DispatchWorkItem { [weak self] in
            self?.deactivateSessionNow()
        }
        deactivateWorkItem = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2, execute: work)
    }
}

final class AppBridgeViewController: CAPBridgeViewController {
    private var navigationDiagnostics: StatsNavigationDiagnostics?
    private var healthTimer: Timer?
    private var healthRequest: UUID?
    private var healthRequestedAt: TimeInterval = 0

    deinit { healthTimer?.invalidate() }

    private func recordUIHealth() {
        guard UIApplication.shared.applicationState == .active, let webView else { return }
        let now = ProcessInfo.processInfo.systemUptime
        var vm = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
        let result = withUnsafeMutablePointer(to: &vm) { pointer in
            pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        // This is the native host footprint, NOT WebContent memory. iOS has no
        // public API to read another sandboxed process's physical footprint.
        var detail: [String: Any] = ["nativePID": ProcessInfo.processInfo.processIdentifier,
            "uptime": now, "thermal": ProcessInfo.processInfo.thermalState.rawValue,
            "vuActive": vuPresentationActive, "bridgeSinceLastSample": StatsBridgeTraffic.drain()]
        if result == KERN_SUCCESS { detail["nativeFootprintMiB"] = Double(vm.phys_footprint) / 1_048_576 }
        guard healthRequest == nil else {
            detail["pendingSeconds"] = now - healthRequestedAt
            StatsPlayerDiagnostics.shared.record("ui-health-pending", detail)
            return
        }
        let request = UUID(); healthRequest = request; healthRequestedAt = now
        webView.evaluateJavaScript("""
        (()=>{
          if(!window.__statsHealthErrors){
            window.__statsHealthErrors=[];
            const add=(kind,message)=>{const q=window.__statsHealthErrors;q.push({kind,message:String(message).slice(0,240),at:Date.now()});if(q.length>8)q.shift();};
            window.addEventListener('error',e=>add('error',e.message));
            window.addEventListener('unhandledrejection',e=>add('rejection',e.reason?.message||e.reason));
          }
          window.__statsMemorySession ||= Date.now();
          const images=Array.from(document.images).slice(0,256),canvases=Array.from(document.getElementsByTagName('canvas')).slice(0,64);
          return {session:window.__statsMemorySession,caches:window.__statsMemoryDiagnostics?.()||{},
            imagePixelUpperBytes:images.reduce((n,i)=>n+i.naturalWidth*i.naturalHeight*4,0),
            canvasPixelUpperBytes:canvases.reduce((n,c)=>n+c.width*c.height*4,0),
            sampledImages:images.length,sampledCanvases:canvases.length,
            path:document.documentElement.dataset.statsRoute||location.pathname,hidden:document.hidden,ready:document.readyState,
            nodes:document.getElementsByTagName('*').length,images:document.images.length,
            animations:document.getAnimations?document.getAnimations().length:0,
            jsHeapBytes:performance.memory?.usedJSHeapSize||null,
            errors:window.__statsHealthErrors.splice(0),sampledAt:Date.now()};
        })()
        """) { [weak self] value, error in
            guard let self, self.healthRequest == request else { return }
            self.healthRequest = nil
            detail["responseMs"] = (ProcessInfo.processInfo.systemUptime - now) * 1000
            if let value = value as? [String: Any] { detail["web"] = value }
            if let error { detail["evaluationError"] = error.localizedDescription }
            StatsPlayerDiagnostics.shared.record("ui-health", detail)
        }
    }

    private var vuPresentationActive = false
    private var landscapePresentationActive = false
    private var cyclingPresentationActive = false
    private var cyclingDimmed = false
    private var previousIdleTimerDisabled: Bool?
    private var previousCyclingIdleTimerDisabled: Bool?
    private var previousCyclingBrightness: CGFloat?
    private var cyclingLifecycleObservers: [NSObjectProtocol] = []
    private var previousOrientation: UIInterfaceOrientation = .portrait

    private var shouldPreferLandscape: Bool {
        vuPresentationActive || landscapePresentationActive || UIDevice.current.userInterfaceIdiom == .pad
    }

    func updateVUIdleTimer(active: Bool) {
        guard vuPresentationActive else { return }
        UIApplication.shared.isIdleTimerDisabled = active ? true : (previousIdleTimerDisabled ?? false)
    }

    private func applyOrientationPreference(wasLandscape: Bool) {
        let wantsLandscape = shouldPreferLandscape
        if wantsLandscape && !wasLandscape {
            previousOrientation = view.window?.windowScene?.interfaceOrientation ?? .portrait
        }
        guard wantsLandscape != wasLandscape else { return }
        let restoreMask: UIInterfaceOrientationMask
        switch previousOrientation {
        case .landscapeLeft: restoreMask = .landscapeLeft
        case .landscapeRight: restoreMask = .landscapeRight
        default: restoreMask = UIDevice.current.userInterfaceIdiom == .pad ? .landscape : .portrait
        }
        if #available(iOS 16.0, *) {
            setNeedsUpdateOfSupportedInterfaceOrientations()
            view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: wantsLandscape ? .landscape : restoreMask)) { error in
                NSLog("Orientation request failed: %@", error.localizedDescription)
            }
        } else {
            UIDevice.current.setValue((wantsLandscape ? UIInterfaceOrientation.landscapeRight : previousOrientation).rawValue, forKey: "orientation")
            UIViewController.attemptRotationToDeviceOrientation()
        }
    }

    func setVUPresentation(_ enabled: Bool) {
        guard enabled != vuPresentationActive else { return }
        let wasLandscape = shouldPreferLandscape
        if enabled {
            previousIdleTimerDisabled = UIApplication.shared.isIdleTimerDisabled
        }
        StatsPlayerDiagnostics.shared.record("vu-presentation", ["enabled": enabled])
        vuPresentationActive = enabled
        UIApplication.shared.isIdleTimerDisabled = enabled ? true : (cyclingPresentationActive ? true : (previousIdleTimerDisabled ?? false))
        if !enabled { previousIdleTimerDisabled = nil }
        applyOrientationPreference(wasLandscape: wasLandscape)
    }

    private func installCyclingLifecycleObserversIfNeeded() {
        guard cyclingLifecycleObservers.isEmpty else { return }
        let resign = NotificationCenter.default.addObserver(
            forName: UIApplication.willResignActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self, self.cyclingPresentationActive else { return }
            if let saved = self.previousCyclingBrightness {
                UIScreen.main.brightness = saved
            }
        }
        let becomeActive = NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self, self.cyclingPresentationActive else { return }
            UIApplication.shared.isIdleTimerDisabled = true
            if self.cyclingDimmed {
                self.previousCyclingBrightness = UIScreen.main.brightness
                UIScreen.main.brightness = 0.0
            }
        }
        let terminate = NotificationCenter.default.addObserver(
            forName: UIApplication.willTerminateNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self, self.cyclingPresentationActive else { return }
            if let saved = self.previousCyclingBrightness {
                UIScreen.main.brightness = saved
            }
        }
        cyclingLifecycleObservers = [resign, becomeActive, terminate]
    }

    func setCyclingPresentation(_ enabled: Bool, dimmed: Bool) {
        installCyclingLifecycleObserversIfNeeded()
        if enabled {
            if !cyclingPresentationActive {
                previousCyclingIdleTimerDisabled = UIApplication.shared.isIdleTimerDisabled
                previousCyclingBrightness = UIScreen.main.brightness
                cyclingPresentationActive = true
                StatsPlayerDiagnostics.shared.record("cycling-presentation", ["enabled": true, "dimmed": dimmed])
            }
            UIApplication.shared.isIdleTimerDisabled = true
            if dimmed {
                if !cyclingDimmed {
                    previousCyclingBrightness = UIScreen.main.brightness
                }
                cyclingDimmed = true
                UIScreen.main.brightness = 0.0
            } else {
                cyclingDimmed = false
                if let saved = previousCyclingBrightness {
                    UIScreen.main.brightness = saved
                }
            }
        } else if cyclingPresentationActive {
            StatsPlayerDiagnostics.shared.record("cycling-presentation", ["enabled": false])
            if let saved = previousCyclingBrightness {
                UIScreen.main.brightness = saved
            }
            cyclingPresentationActive = false
            cyclingDimmed = false
            UIApplication.shared.isIdleTimerDisabled = vuPresentationActive ? true : (previousCyclingIdleTimerDisabled ?? false)
            previousCyclingIdleTimerDisabled = nil
            previousCyclingBrightness = nil
        }
    }

    func setLandscapePresentation(_ enabled: Bool) {
        guard enabled != landscapePresentationActive else { return }
        let wasLandscape = shouldPreferLandscape
        StatsPlayerDiagnostics.shared.record("landscape-presentation", ["enabled": enabled])
        landscapePresentationActive = enabled
        applyOrientationPreference(wasLandscape: wasLandscape)
    }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        shouldPreferLandscape ? [.landscapeLeft, .landscapeRight] : .portrait
    }

    override var preferredInterfaceOrientationForPresentation: UIInterfaceOrientation {
        shouldPreferLandscape ? .landscapeRight : .portrait
    }

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(StatsMusicPlugin())
        webView?.configuration.userContentController.add(StatsCassetteButtonSound(), name: "cassetteButton")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        StatsPlayerDiagnostics.shared.record("native-view-load", ["pid": ProcessInfo.processInfo.processIdentifier])
        healthTimer = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in self?.recordUIHealth() }
        healthTimer?.tolerance = 2
        if let delegate = webView?.navigationDelegate {
            let proxy = StatsNavigationDiagnostics(delegate)
            proxy.onTermination = { [weak self] in
                guard let self else { return }
                StatsPlayerDiagnostics.shared.record("webcontent-recovery-context", ["vuActive": self.vuPresentationActive,
                    "pendingHealthSeconds": self.healthRequest == nil ? 0 : ProcessInfo.processInfo.systemUptime - self.healthRequestedAt])
                self.healthRequest = nil
            }
            navigationDiagnostics = proxy
            webView?.navigationDelegate = proxy
        }
        view.backgroundColor = UIColor(red: 9/255, green: 10/255, blue: 13/255, alpha: 1)
        // A non-interactive background, below the transparent WebView. HTML
        // paints over it naturally: no overlay, timer or readiness race.
        let openingLogo = UIImageView(image: UIImage(named: "MonoLaunch"))
        openingLogo.contentMode = .scaleAspectFit
        openingLogo.isUserInteractionEnabled = false
        openingLogo.isAccessibilityElement = false
        openingLogo.translatesAutoresizingMaskIntoConstraints = false
        view.insertSubview(openingLogo, at: 0)
        NSLayoutConstraint.activate([
            openingLogo.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            openingLogo.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            openingLogo.widthAnchor.constraint(equalToConstant: 120),
            openingLogo.heightAnchor.constraint(equalToConstant: 120)
        ])
        webView?.isOpaque = false
        webView?.backgroundColor = .clear
        webView?.scrollView.backgroundColor = .clear
        lockWebViewZoom()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        lockWebViewZoom()
    }

    override func didReceiveMemoryWarning() {
        super.didReceiveMemoryWarning()
        StatsPlayerDiagnostics.shared.record("memory-warning", ["vuActive": vuPresentationActive])
    }

    private func lockWebViewZoom() {
        guard let scrollView = webView?.scrollView else { return }
        scrollView.minimumZoomScale = 1
        scrollView.maximumZoomScale = 1
        scrollView.zoomScale = 1
        scrollView.bouncesZoom = false
        scrollView.pinchGestureRecognizer?.isEnabled = false
    }
}

@objc(StatsMusicPlugin)
final class StatsMusicPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "StatsMusicPlugin"
    let jsName = "StatsMusic"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "recordPlayerDiagnostic", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "selectWaveformFolder", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reindexWaveformFolder", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "waveformStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "waveformLinks", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "waveformEnergies", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVUPresentation", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setLandscapePresentation", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCyclingPresentation", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "generateWaveform", returnType: CAPPluginReturnPromise)
    ]
    private let allowedPaths: Set<String> = [
        "/repeat-mode", "/sleep-mode", "/player-state", "/native-play-outbox", "/native-play-refresh", "/control", "/seek", "/queue-play", "/queue-move", "/queue-remove", "/queue-clear-upcoming",
        "/tracks", "/open-library-music", "/track-action", "/play", "/album-action", "/queue-action", "/library-change-state", "/library-local", "/library-sync", "/playlist-add-track", "/playlist-snapshot", "/all-playlists", "/apple-artist", "/apple-search", "/apple-album-tracks", "/artwork", "/cloud-play", "/local-stats"
    ]
    private var diagnosticEvents: [[String: Any]] = []
    private var recordedInitialState = false
    private var libraryChangeObserver: NSObjectProtocol?
    private let localStatsQueue = DispatchQueue(
        label: "com.minlab.musicstats.local-stats.bridge",
        qos: .userInitiated
    )

    override func load() {
        libraryChangeObserver = NotificationCenter.default.addObserver(
            forName: .statsLibraryChangeReady,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            let revision = notification.userInfo?["revision"] as? String ?? ""
            self?.notifyListeners("libraryChange", data: ["revision": revision])
        }
    }

    deinit {
        if let libraryChangeObserver {
            NotificationCenter.default.removeObserver(libraryChangeObserver)
        }
    }

    @objc func recordPlayerDiagnostic(_ call: CAPPluginCall) {
        let event = String((call.getString("event") ?? "unknown").prefix(80))
        let detail = call.getObject("detail") ?? [:]
        if let bytes = try? JSONSerialization.data(withJSONObject: detail), bytes.count <= 4096 {
            StatsPlayerDiagnostics.shared.record(event, detail)
        }
        call.resolve()
    }

    @objc func request(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), allowedPaths.contains(path),
              let params = call.getObject("params") else {
            call.reject("Lệnh trình phát không hợp lệ.")
            return
        }
        // Capacitor exposes JS objects as [String: Any], even when every value
        // is a string. Do the conversion explicitly so player commands are not
        // rejected before reaching the local music server.
        let query = params.compactMapValues { $0 as? String }
        let action = query["action"] ?? "status"
        let asynchronousLocalAction = action == "playlist-preference-command-sync" || action == "bonus-command-sync"
        if path == "/local-stats", !action.hasPrefix("playlist-roster-"), !asynchronousLocalAction {
            let started = Date()
            localStatsQueue.async { [self] in
                let response = LocalMusicServer.localStatsResponse(query: query)
                let conditional = StatsConditionalRead.payload(response: response, query: query)
                DispatchQueue.main.async {
                    self.finish(call: call, path: path, query: query, response: response, started: started, conditional: conditional)
                }
            }
            return
        }
        Task { @MainActor in
            let handler = LocalMusicServer(model: PebbleMusicBridge.shared)
            let started = Date()
            let response = await handler.response(path: path, query: query)
            finish(call: call, path: path, query: query, response: response, started: started)
        }
    }

    @objc func selectWaveformFolder(_ call: CAPPluginCall) {
        guard let viewController = bridge?.viewController else {
            call.reject("Không mở được trình chọn thư mục.")
            return
        }
        Task { @MainActor in
            NASWaveformStore.shared.selectFolder(from: viewController) { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let value): call.resolve(value)
                    case .failure(let error): call.reject(error.localizedDescription)
                    }
                }
            }
        }
    }

    @objc func reindexWaveformFolder(_ call: CAPPluginCall) {
        DispatchQueue.global(qos: .userInitiated).async {
            do { call.resolve(try NASWaveformStore.shared.reindexFolder()) }
            catch { call.reject(error.localizedDescription) }
        }
    }

    @objc func waveformStatus(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? ""
        let artist = call.getString("artist") ?? ""
        let album = call.getString("album") ?? ""
        call.resolve(NASWaveformStore.shared.match(title: title, artist: artist, album: album))
    }

    @objc func waveformLinks(_ call: CAPPluginCall) {
        call.resolve(NASWaveformStore.shared.links(cachedOnly: call.getBool("cachedOnly") ?? false))
    }

    @objc func waveformEnergies(_ call: CAPPluginCall) {
        call.resolve(NASWaveformStore.shared.energyMap())
    }

    @objc func setVUPresentation(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? false
        DispatchQueue.main.async { [weak self] in
            guard let controller = self?.bridge?.viewController as? AppBridgeViewController else {
                call.reject("Không mở được chế độ VU ngang.")
                return
            }
            controller.setVUPresentation(enabled)
            call.resolve()
        }
    }

    @objc func setLandscapePresentation(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? false
        DispatchQueue.main.async { [weak self] in
            guard let controller = self?.bridge?.viewController as? AppBridgeViewController else {
                call.reject("Không đổi được hướng màn hình ngang.")
                return
            }
            controller.setLandscapePresentation(enabled)
            call.resolve()
        }
    }

    @objc func setCyclingPresentation(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? false
        let dimmed = call.getBool("dimmed") ?? false
        DispatchQueue.main.async { [weak self] in
            guard let controller = self?.bridge?.viewController as? AppBridgeViewController else {
                call.reject("Không mở được chế độ Đạp xe.")
                return
            }
            controller.setCyclingPresentation(enabled, dimmed: dimmed)
            call.resolve()
        }
    }

    @objc func generateWaveform(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? ""
        let artist = call.getString("artist") ?? ""
        let album = call.getString("album") ?? ""
        let includeMeter = call.getBool("includeMeter") ?? false
        let includeSpectrum = call.getBool("includeSpectrum") ?? false
        let spectrumAt = call.getDouble("spectrumAt")
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let value = try NASWaveformStore.shared.generate(title: title, artist: artist, album: album, includeMeter: includeMeter, includeSpectrum: includeSpectrum, spectrumAt: spectrumAt)
                DispatchQueue.main.async { call.resolve(value) }
            } catch {
                DispatchQueue.main.async { call.reject(error.localizedDescription) }
            }
        }
    }

    @MainActor private func finish(
        call: CAPPluginCall,
        path: String,
        query: [String: String],
        response: HTTPResponse,
        started: Date,
        conditional: [String: Any]? = nil
    ) {
        StatsBridgeTraffic.record(path: path == "/local-stats" ? path + ":" + String((query["action"] ?? "unknown").prefix(48)) : path, bytes: (conditional?["notModified"] as? Bool) == true ? 0 : response.body.count, duration: Date().timeIntervalSince(started), sourceBytes: response.body.count, unchanged: (conditional?["notModified"] as? Bool) == true)
        recordDiagnostic(path: path, query: query, response: response, started: started)
        let payload: [String: Any]
        if let conditional {
            payload = conditional
        } else if path == "/artwork", (200..<300).contains(response.status) {
            payload = ["status": response.status, "contentType": "image/jpeg", "bodyBase64": response.body.base64EncodedString()]
        } else {
            payload = ["status": response.status, "body": String(data: response.body, encoding: .utf8) ?? "null"]
        }
        // Capacitor's default resolve embeds the entire payload in a new source
        // string passed to evaluateJavaScript. Catalog/history responses are
        // large; transfer them as arguments to one constant function instead.
        guard let webView = bridge?.webView else {
            call.reject("Màn hình Stats chưa sẵn sàng nhận dữ liệu.")
            return
        }
        let message: [String: Any] = [
            "callbackId": call.callbackId ?? "", "pluginId": jsName,
            "methodName": call.methodName ?? "request", "save": false,
            "success": true, "data": payload
        ]
        webView.callAsyncJavaScript(
            "window.Capacitor.fromNative(message)",
            arguments: ["message": message], in: nil, in: .page
        ) { [weak self] result in
            if case .failure(let error) = result {
                // Delivery failed, never retry the underlying player command.
                call.reject("Không chuyển được phản hồi tới màn hình Stats.", nil, error)
            }
            self?.bridge?.releaseCall(call)
        }
    }

    private static let diagnosticISOFormatter = ISO8601DateFormatter()
    private static let diagnosticWriteQueue = DispatchQueue(label: "com.minlab.musicstats.diagnostic-write", qos: .utility)
    private var diagnosticWriteWorkItem: DispatchWorkItem?

    @MainActor private func recordDiagnostic(path: String, query: [String: String], response: HTTPResponse, started: Date) {
        // Local-sync diagnostics are always retained on device. Other bridge
        // diagnostics stay limited to preview builds so normal playback does
        // not continuously write a log file.
        if path == "/seek" || path == "/library-sync" || path == "/playlist-snapshot" || path == "/all-playlists" {
            StatsPlayerDiagnostics.shared.record("bridge-response", ["path": path, "status": response.status, "durationMs": Date().timeIntervalSince(started) * 1000])
        }
        if path != "/local-stats" && path != "/library-local" && path != "/track-action" {
            guard Bundle.main.url(forResource: "menu-motion", withExtension: "js", subdirectory: "public") != nil else { return }
        }
        if path == "/player-state" && recordedInitialState && response.status == 200 { return }
        if path == "/player-state" { recordedInitialState = true }
        var event: [String: Any] = [
            "at": Self.diagnosticISOFormatter.string(from: started), "path": path,
            "status": response.status, "durationMs": Date().timeIntervalSince(started) * 1000
        ]
        if path == "/local-stats" { event["action"] = query["action"] ?? "status" }
        if path == "/library-local" {
            event.merge(PebbleMusicBridge.shared.localLibraryDiagnosticSummary()) { _, new in new }
        }
        if path == "/track-action" {
            let identity = [query["pid"], query["sid"], query["artist"], query["title"], query["album"]]
                .compactMap { $0 }
                .joined(separator: "\u{1f}")
            event["action"] = query["action"] ?? "play"
            event["identityHash"] = SHA256.hash(data: Data(identity.utf8)).prefix(6).map { String(format: "%02x", $0) }.joined()
            event["hasPersistentID"] = !(query["pid"] ?? "").isEmpty
            event["hasStoreID"] = !(query["sid"] ?? "").isEmpty
            event["hasMetadata"] = !(query["artist"] ?? "").isEmpty && !(query["title"] ?? "").isEmpty
            if let object = try? JSONSerialization.jsonObject(with: response.body) as? [String: Any] {
                event["resolved"] = object["ok"] as? Bool == true
                event["resolvedPersistentID"] = object["persistentID"] != nil
            }
        }
        diagnosticEvents.append(event)
        diagnosticEvents = Array(diagnosticEvents.suffix(40))
        let snapshot = diagnosticEvents
        diagnosticWriteWorkItem?.cancel()
        let work = DispatchWorkItem {
            guard let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first,
                  let data = try? JSONSerialization.data(withJSONObject: snapshot) else { return }
            try? data.write(to: folder.appendingPathComponent("bridge-actions.json"), options: .atomic)
        }
        diagnosticWriteWorkItem = work
        Self.diagnosticWriteQueue.asyncAfter(deadline: .now() + 1.5, execute: work)
    }
}
