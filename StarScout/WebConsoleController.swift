import SwiftUI
import UIKit
import WebKit

/// SwiftUI bridge for the 1.1.4 native console.
struct WebConsoleRepresentable: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> WebConsoleController {
        WebConsoleController()
    }

    func updateUIViewController(_ uiViewController: WebConsoleController, context: Context) {}
}

/// StarScout's native shell, rewritten from scratch for the 1.1.4 clean-room.
///
/// The controller only hosts a persistent WKWebView pointed at the bundled Web/index.html. It
/// injects a marker at document start and hands http(s) links that leave the local document to the
/// system browser. All application logic lives in the original JavaScript layer.
final class WebConsoleController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private enum Surface {
        static let night = UIColor(red: 14.0 / 255.0, green: 15.0 / 255.0, blue: 19.0 / 255.0, alpha: 1)
        static let marker = "window.__STAR_NATIVE__ = true; window.__STAR_BRIDGE__ = true;"
    }

    private var consoleView: WKWebView!

    override func loadView() {
        let root = UIView()
        root.backgroundColor = Surface.night
        view = root
        mountConsole(in: root)
    }

    private func mountConsole(in parent: UIView) {
        let pagePolicy = WKWebpagePreferences()
        pagePolicy.allowsContentJavaScript = true

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.defaultWebpagePreferences = pagePolicy
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = true

        let bootstrap = WKUserScript(source: Surface.marker, injectionTime: .atDocumentStart, forMainFrameOnly: false)
        configuration.userContentController.addUserScript(bootstrap)
        // Translation fallback requests: on-device Apple engine after the online channel.
        configuration.userContentController.add(TranslationBridge.shared, name: TranslationBridge.handlerName)
        // App-lock settings toggle from the bundled page.
        configuration.userContentController.add(LockBridge.shared, name: LockBridge.handlerName)

        let web = WKWebView(frame: .zero, configuration: configuration)
        web.translatesAutoresizingMaskIntoConstraints = false
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = Surface.night
        web.scrollView.backgroundColor = Surface.night
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.keyboardDismissMode = .interactive
        // This is a self-laid-out native shell page, not a Safari document: block double-tap and pinch zoom.
        web.scrollView.minimumZoomScale = 1
        web.scrollView.maximumZoomScale = 1
        web.scrollView.pinchGestureRecognizer?.isEnabled = false
        web.allowsBackForwardNavigationGestures = false
        parent.addSubview(web)
        let pinned = [
            web.leadingAnchor.constraint(equalTo: parent.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: parent.trailingAnchor),
            web.topAnchor.constraint(equalTo: parent.topAnchor),
            web.bottomAnchor.constraint(equalTo: parent.bottomAnchor)
        ]
        NSLayoutConstraint.activate(pinned)
        consoleView = web
        TranslationBridge.shared.console = web
        LockBridge.shared.console = web
        startLocalApp()
    }

    private func startLocalApp() {
        guard let bundleFolder = Bundle.main.url(forResource: "Web", withExtension: nil) else {
            assertionFailure("StarScout: Web folder missing from bundle")
            return
        }
        let page = bundleFolder.appendingPathComponent("index.html")
        guard FileManager.default.fileExists(atPath: page.path) else {
            assertionFailure("StarScout: Web/index.html missing from bundle")
            return
        }
        consoleView.loadFileURL(page, allowingReadAccessTo: bundleFolder)
    }

    private func handOff(_ destination: URL) {
        UIApplication.shared.open(destination, options: [:]) { _ in }
    }

    private func threadIsWeb(_ candidate: URL) -> Bool {
        guard let raw = candidate.scheme else { return false }
        let lowered = raw.lowercased()
        return lowered == "https" || lowered == "http"
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let settle: (WKNavigationActionPolicy) -> Void = { verdict in decisionHandler(verdict) }
        guard let destination = navigationAction.request.url, let rawScheme = destination.scheme else {
            settle(.allow)
            return
        }
        let scheme = rawScheme.lowercased()
        let embedded: Set<String> = ["file", "about", "blob", "data"]
        if embedded.contains(scheme) {
            settle(.allow)
            return
        }
        if threadIsWeb(destination) {
            let leavesPage = navigationAction.navigationType == .linkActivated || navigationAction.targetFrame == nil
            if leavesPage {
                handOff(destination)
                settle(.cancel)
            } else {
                settle(.allow)
            }
            return
        }
        if UIApplication.shared.canOpenURL(destination) {
            handOff(destination)
        }
        settle(.cancel)
    }

    // MARK: WKUIDelegate

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // Pop-ups never create extra web views; supported destinations are delegated to the OS.
        guard let destination = navigationAction.request.url, let raw = destination.scheme else { return nil }
        let lowered = raw.lowercased()
        if threadIsWeb(destination) {
            handOff(destination)
        } else if !["about", "blob", "data"].contains(lowered), UIApplication.shared.canOpenURL(destination) {
            handOff(destination)
        }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // State lives in localStorage, so a fresh bundled page restores the session.
        startLocalApp()
    }
}
