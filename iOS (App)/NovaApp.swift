//
//  NovaApp.swift
//  Nova
//
//  SwiftUI App for iOS
//

import SwiftUI

@main
struct NovaApp: App {
    @StateObject private var viewModel = NovaViewModel()

    init() {
        #if DEBUG && targetEnvironment(simulator)
        // UI tests start each journey from a first launch regardless of test order.
        if ProcessInfo.processInfo.environment["NOVA_UI_TEST_RESET"] == "1" {
            if let domain = Bundle.main.bundleIdentifier {
                UserDefaults.standard.removePersistentDomain(forName: domain)
            }
            AIProviderConfig.clearAllKeys()
        }
        #endif
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(viewModel)
        }
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("New Search") {
                    viewModel.startNewSearch()
                }
                .keyboardShortcut("n", modifiers: .command)

                Button("Focus Search") {
                    viewModel.requestSearchFocus()
                }
                .keyboardShortcut("k", modifiers: .command)
            }

            CommandMenu("Search") {
                Button("Smart Mode") {
                    viewModel.pickMode(.smart)
                }
                .keyboardShortcut("1", modifiers: .command)

                Button("AI Mode") {
                    viewModel.pickMode(.ai)
                }
                .keyboardShortcut("2", modifiers: .command)

                Button("Web Mode") {
                    viewModel.pickMode(.web)
                }
                .keyboardShortcut("3", modifiers: .command)

                Divider()

                Button("Copy Answer") {
                    viewModel.copyCurrentAnswer()
                }
                .keyboardShortcut("c", modifiers: [.command, .shift])
                .disabled(viewModel.currentResult == nil)
            }
        }
    }
}
