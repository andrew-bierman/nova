//
//  NovaApp.swift
//  Nova
//
//  SwiftUI App for macOS
//

import SwiftUI

@main
struct NovaApp: App {
    @StateObject private var viewModel = NovaViewModel()
    @AppStorage("nova_developer_mode") private var developerMode = false

    var body: some Scene {
        WindowGroup {
            if developerMode {
                // Full app interface for development
                ContentView()
                    .environmentObject(viewModel)
                    .frame(minWidth: 900, minHeight: 600)
            } else {
                // Minimal host interface for App Store
                MinimalHostView()
            }
        }
        #if os(macOS)
        .windowStyle(.titleBar)
        .windowToolbarStyle(.unified(showsTitle: true))
        #endif
        .commands {
            if developerMode {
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

                CommandGroup(after: .sidebar) {
                    Button("Clear History") {
                        viewModel.clearHistory()
                    }
                }
            }
        }

        #if os(macOS)
        Settings {
            if developerMode {
                SettingsView()
                    .environmentObject(viewModel)
            } else {
                MinimalSettingsView()
            }
        }
        #endif
    }
}
