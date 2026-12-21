import Foundation
import SwiftUI
import WebKit
#if canImport(Translation)
import Translation
#endif

/// On-device translation bridge.
///
/// The bundled page posts `{action, id, text}` to the `starTranslate` message handler and receives
/// one plain object per answer through `window.__STAR_NATIVE_TRANSLATION__`.
///
/// Only one engine runs here: Apple's on-device Translation framework (iOS 18+). No network, no
/// proxy, no quota; the only prerequisite is the English/Simplified-Chinese language pack being
/// installed once. All online providers are omitted, so when
/// the offline engine cannot answer the bridge reports `ok: false` and the page keeps the original
/// text instead of falling back to a remote service.
final class TranslationBridge: NSObject, WKScriptMessageHandler {
    static let shared = TranslationBridge()
    static let handlerName = "starTranslate"

    /// The hosting web view; weak because the controller owns it.
    weak var console: WKWebView?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
        switch action {
        case "status":
            publishStatus()
        case "prepare":
            Task { await runPrepare() }
        case "translate":
            let id = body["id"] as? String ?? ""
            let text = body["text"] as? String ?? ""
            Task { await runTranslate(id: id, text: text) }
        default:
            break
        }
    }

    // MARK: - Commands

    private func publishStatus() {
        Task {
            let state = await offlineState()
            emit(["type": "status", "state": state, "offline": true])
        }
    }

    private func runPrepare() async {
        var granted = false
        #if canImport(Translation)
        if #available(iOS 18.0, *) {
            granted = await OfflineTranslator.shared.prepare()
        }
        #endif
        emit(["type": "prepared", "ok": granted, "state": await offlineState()])
    }

    private func runTranslate(id: String, text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let state = await offlineState()
        if trimmed.isEmpty {
            emit(["type": "result", "id": id, "ok": true, "text": "", "engine": "inline", "state": state])
            return
        }
        if let offline = await offlineText(trimmed), !offline.isEmpty {
            emit(["type": "result", "id": id, "ok": true, "text": offline, "engine": "apple", "state": state])
            return
        }
        emit(["type": "result", "id": id, "ok": false, "text": "", "engine": "none", "state": state])
    }

    // MARK: - Offline engine

    private func offlineState() async -> String {
        #if canImport(Translation)
        if #available(iOS 18.0, *) {
            return await OfflineTranslator.shared.state()
        }
        #endif
        return "unsupported"
    }

    /// Offline translation with a hard ceiling so a pending system prompt can never stall the page.
    private func offlineText(_ text: String) async -> String? {
        #if canImport(Translation)
        if #available(iOS 18.0, *) {
            return await withTaskGroup(of: String?.self) { group in
                group.addTask { await OfflineTranslator.shared.translate(text) }
                group.addTask {
                    try? await Task.sleep(nanoseconds: 12_000_000_000)
                    return nil
                }
                let first = await group.next() ?? nil
                group.cancelAll()
                return first
            }
        }
        #endif
        return nil
    }

    // MARK: - Reply channel

    private func emit(_ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              var json = String(data: data, encoding: .utf8) else { return }
        json = json.replacingOccurrences(of: "\u{2028}", with: "\\u2028")
            .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
        let script = "window.__STAR_NATIVE_TRANSLATION__ && window.__STAR_NATIVE_TRANSLATION__(\(json));"
        DispatchQueue.main.async { [weak self] in
            self?.console?.evaluateJavaScript(script, completionHandler: nil)
        }
    }
}

// MARK: - Apple on-device translation

#if canImport(Translation)
@available(iOS 18.0, *)
@MainActor
final class OfflineTranslator: ObservableObject {
    static let shared = OfflineTranslator()

    /// Drives the invisible `.translationTask` host; changing it re-runs the action closure with a
    /// fresh session.
    @Published var configuration: TranslationSession.Configuration?

    private struct TextJob {
        let text: String
        let resume: CheckedContinuation<String?, Never>
    }

    private var textJobs: [TextJob] = []
    private var prepareWaiters: [CheckedContinuation<Bool, Never>] = []
    private var draining = false
    /// "unknown" until the first probe; then "installed" | "needs-download" | "unsupported".
    private var availability = "unknown"

    private static let english = Locale.Language(identifier: "en")
    private static let chinese = Locale.Language(identifier: "zh-Hans")

    /// Asks the system whether the English → Simplified Chinese pair is already on device.
    func refreshAvailability() async {
        let checker = LanguageAvailability()
        let status = try? await checker.status(from: Self.english, to: Self.chinese)
        switch status {
        case .some(.installed): availability = "installed"
        case .some(.supported): availability = "needs-download"
        default: availability = "unsupported"
        }
    }

    func state() async -> String {
        if availability == "unknown" { await refreshAvailability() }
        return availability
    }

    func translate(_ text: String) async -> String? {
        if availability == "unknown" { await refreshAvailability() }
        guard availability == "installed" else { return nil }
        return await withCheckedContinuation { resume in
            textJobs.append(TextJob(text: text, resume: resume))
            kick()
        }
    }

    /// Asks the system to download the pair; the system shows its own progress UI.
    func prepare() async -> Bool {
        let granted = await withCheckedContinuation { resume in
            prepareWaiters.append(resume)
            kick()
        }
        await refreshAvailability()
        return granted && availability == "installed"
    }

    private func kick() {
        guard !draining else { return } // the running closure will pick the new work up itself
        if configuration == nil {
            configuration = TranslationSession.Configuration(source: Self.english, target: Self.chinese)
        } else {
            configuration?.invalidate()
        }
    }

    /// Called by the harness view with the session the system hands out.
    func drain(_ session: TranslationSession) async {
        draining = true
        while !prepareWaiters.isEmpty {
            let waiter = prepareWaiters.removeFirst()
            do {
                try await session.prepareTranslation()
                await refreshAvailability()
                waiter.resume(returning: availability == "installed")
            } catch {
                waiter.resume(returning: false)
            }
        }
        while !textJobs.isEmpty {
            let job = textJobs.removeFirst()
            do {
                let response = try await session.translate(job.text)
                job.resume.resume(returning: response.targetText)
            } catch {
                job.resume.resume(returning: nil)
            }
        }
        draining = false
        if !textJobs.isEmpty || !prepareWaiters.isEmpty { kick() }
    }
}

/// Keeps one `TranslationSession` alive behind the web console without drawing anything.
struct TranslationHarness: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.overlay(TranslationHarnessHost().allowsHitTesting(false))
        } else {
            content
        }
    }
}

@available(iOS 18.0, *)
private struct TranslationHarnessHost: View {
    @ObservedObject private var broker = OfflineTranslator.shared

    var body: some View {
        Rectangle()
            .fill(Color(white: 0, opacity: 0.002))
            .frame(width: 1, height: 1)
            .translationTask(broker.configuration) { session in
                await broker.drain(session)
            }
    }
}
#endif

