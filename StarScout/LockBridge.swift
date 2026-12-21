import Foundation
import WebKit

/// Settings-page bridge for the app lock.
///
/// The bundled page posts `{action: "status"}` or `{action: "set", value: Bool}` to the
/// `starLock` handler and receives one plain object per answer through
/// `window.__STAR_NATIVE_LOCK__`. The actual enforcement lives in `AppLockManager`.
final class LockBridge: NSObject, WKScriptMessageHandler {
    static let shared = LockBridge()
    static let handlerName = "starLock"

    weak var console: WKWebView?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
        switch action {
        case "status":
            publishStatus()
        case "set":
            let on = body["value"] as? Bool ?? false
            AppLockManager.shared.setEnabled(on) { [weak self] _ in
                self?.publishStatus()
            }
        default:
            break
        }
    }

    private func publishStatus() {
        let manager = AppLockManager.shared
        emit([
            "type": "status",
            "enabled": manager.enabled,
            "available": manager.available,
            "locked": manager.locked
        ])
    }

    private func emit(_ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              var json = String(data: data, encoding: .utf8) else { return }
        json = json.replacingOccurrences(of: "\u{2028}", with: "\\u2028")
            .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
        let script = "window.__STAR_NATIVE_LOCK__ && window.__STAR_NATIVE_LOCK__(\(json));"
        DispatchQueue.main.async { [weak self] in
            self?.console?.evaluateJavaScript(script, completionHandler: nil)
        }
    }
}
