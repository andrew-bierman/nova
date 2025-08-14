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
                        viewModel.searchQuery = ""
                    }
                    .keyboardShortcut("n", modifiers: .command)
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