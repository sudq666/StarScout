import Foundation
import SwiftUI
import LocalAuthentication

/// Biometric / passcode app lock.
///
/// The lock is enforced natively: while `locked` is true the web console is not mounted and a
/// plain lock screen is shown. State persists in UserDefaults; turning the lock off requires
/// re-authentication. Policy falls back to the device passcode when no biometric is enrolled.
final class AppLockManager: ObservableObject {
    static let shared = AppLockManager()

    @Published var locked: Bool = false
    @Published var enabled: Bool
    @Published var available: Bool = true

    private let defaults = UserDefaults.standard
    private let enabledKey = "appLockEnabled"

    private init() {
        enabled = defaults.bool(forKey: enabledKey)
        let context = LAContext()
        var error: NSError?
        available = context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
    }

    /// Called once when the root view appears. Re-locks immediately if the lock is enabled.
    func bootstrap() {
        if enabled { lock() }
    }

    /// Lock and present an authentication prompt. Unlocks on success.
    func lock() {
        DispatchQueue.main.async { self.locked = true }
        authenticate(reason: "解锁 StarScout") { ok in
            if ok { DispatchQueue.main.async { self.locked = false } }
        }
    }

    /// Re-lock when the app returns to the foreground while the lock is enabled.
    func handleForeground() {
        if enabled && !locked { lock() }
    }

    /// Enable/disable the lock. Disabling requires a fresh authentication.
    func setEnabled(_ on: Bool, completion: @escaping (Bool) -> Void) {
        if on {
            enabled = true
            defaults.set(true, forKey: enabledKey)
            locked = false
            completion(true)
            return
        }
        authenticate(reason: "关闭应用锁需要验证身份") { [weak self] ok in
            guard let self = self else { completion(false); return }
            if ok {
                self.enabled = false
                self.defaults.set(false, forKey: self.enabledKey)
                self.locked = false
            }
            completion(ok)
        }
    }

    /// Evaluate biometry first, falling back to the device passcode when needed.
    func authenticate(reason: String, completion: @escaping (Bool) -> Void) {
        let context = LAContext()
        context.localizedFallbackTitle = "输入密码"
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            completion(false)
            return
        }
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { success, _ in
            DispatchQueue.main.async { completion(success) }
        }
    }
}

/// Plain lock screen shown over the web console while `locked` is true.
struct LockScreenView: View {
    @EnvironmentObject var lock: AppLockManager

    var body: some View {
        ZStack {
            Color(red: 14.0 / 255.0, green: 15.0 / 255.0, blue: 19.0 / 255.0, opacity: 1)
                .ignoresSafeArea()
            VStack(spacing: 18) {
                Image(systemName: "lock.shield.fill")
                    .font(.system(size: 46))
                    .foregroundColor(.secondary)
                Text("StarScout 已锁定")
                    .font(.title2).fontWeight(.heavy)
                    .foregroundColor(.white)
                Text("验证身份后继续浏览")
                    .font(.subheadline)
                    .foregroundColor(.secondary)
                Button {
                    lock.lock()
                } label: {
                    Text("验证 Face ID / 触控 ID")
                        .font(.headline)
                        .padding(.horizontal, 22).padding(.vertical, 12)
                        .background(Color.purple.opacity(0.85))
                        .foregroundColor(.white)
                        .clipShape(Capsule())
                }
            }
            .padding(24)
        }
        .preferredColorScheme(.dark)
    }
}
