import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var wakeSplash: UIView?
    private var wakeGeneration = 0

    private func showWakeSplash() {
        guard UIDevice.current.userInterfaceIdiom == .phone, let window,
              let splash = UIStoryboard(name: "LaunchScreen", bundle: nil).instantiateInitialViewController()?.view else { return }
        wakeSplash?.removeFromSuperview()
        splash.frame = window.bounds
        splash.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        window.addSubview(splash)
        wakeSplash = splash
    }

    private func finishWakeSplash(in scene: UIScene, completion: @escaping () -> Void) {
        let generation = wakeGeneration
        var finished = false
        let dismiss = { [weak self] in
            guard let self, !finished, generation == self.wakeGeneration,
                  scene.activationState == .foregroundActive else { return }
            finished = true
            self.wakeSplash?.removeFromSuperview()
            self.wakeSplash = nil
            completion()
        }
        // Give the resumed WebView a paint after the local bridge is ready.
        // A suspended or reloading web process must never trap the user here.
        guard let webView = (window?.rootViewController as? AppBridgeViewController)?.webView else {
            dismiss()
            return
        }
        webView.callAsyncJavaScript(
            "await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
            arguments: [:], in: nil, in: .page
        ) { _ in dismiss() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2, execute: dismiss)
    }

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.backgroundColor = .black
        window?.rootViewController = AppBridgeViewController()
        window?.makeKeyAndVisible()
        // Construct the WebView/window before library enumeration and recovery.
        // Keep native capture startup on the next main-loop turn, without a timer.
        DispatchQueue.main.async { PebbleMusicBridge.shared.start() }

        if UIDevice.current.userInterfaceIdiom == .pad {
            if #available(iOS 16.0, *) {
                windowScene.requestGeometryUpdate(
                    .iOS(interfaceOrientations: [.landscapeLeft, .landscapeRight])
                )
            }
        }

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        wakeGeneration += 1
        (window?.rootViewController as? AppBridgeViewController)?.updateVUIdleTimer(active: true)
        PebbleMusicBridge.shared.resumeBridge()
        finishWakeSplash(in: scene) { PebbleMusicBridge.shared.finishBridgeResume() }
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        wakeGeneration += 1
        showWakeSplash()
        (window?.rootViewController as? AppBridgeViewController)?.updateVUIdleTimer(active: false)
        PebbleMusicBridge.shared.prepareForBackground()
    }
}
