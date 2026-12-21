import SwiftUI

/// Entry point for the clean-room 1.1.4 native shell.
/// The entire interface is rendered by the bundled local web layer inside a WKWebView,
/// behind an optional biometric/passcode lock.
@main
struct StarScoutApplication: App {
    @StateObject private var lock = AppLockManager.shared
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            ZStack {
                if lock.locked {
                    LockScreenView()
                } else {
                    WebConsoleRepresentable()
                }
            }
            .ignoresSafeArea()
            .preferredColorScheme(.dark)
            .environmentObject(lock)
            .modifier(TranslationHarness())   // keeps an on-device TranslationSession available
            .onAppear { lock.bootstrap() }
            .onChange(of: scenePhase) { phase in
                if phase == .active { lock.handleForeground() }
            }
        }
    }
}
