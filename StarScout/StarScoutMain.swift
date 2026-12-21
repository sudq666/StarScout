import SwiftUI

/// Entry point for the clean-room 1.1.1 native shell.
/// The entire interface is rendered by the bundled local web layer inside a WKWebView.
@main
struct StarScoutApplication: App {
    // Single-expression scene keeps the entry file deliberately tiny.
    var body: some Scene {
        WindowGroup {
            WebConsoleRepresentable()
                .ignoresSafeArea()
                .preferredColorScheme(.dark)
                .modifier(TranslationHarness())   // keeps an on-device TranslationSession available
        }
    }
}
