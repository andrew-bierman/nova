//
//  MinimalSettingsView.swift
//  Nova
//
//  Minimal settings for host app mode
//

import SwiftUI

struct MinimalSettingsView: View {
    @StateObject private var extensionStatus = ExtensionStatus()
    
    var body: some View {
        Form {
            Section("About") {
                HStack {
                    Text("Version")
                    Spacer()
                    Text(AppConfig.shared.app.version)
                        .foregroundColor(.secondary)
                }
                
                HStack {
                    Text("Safari Extension")
                    Spacer()
                    Label(extensionStatus.state.title, systemImage: extensionStatus.state.symbol)
                        .foregroundColor(extensionStatus.state.color)
                }
                
                Link("Privacy Policy", destination: URL(string: AppConfig.shared.urls.privacyPolicy)!)
                    .foregroundColor(.accentColor)
                
                Link("Support", destination: URL(string: "https://github.com/andrew-bierman/nova/issues")!)
                    .foregroundColor(.accentColor)
            }
        }
        .formStyle(.grouped)
        #if os(macOS)
        .frame(width: 450, height: 220)
        #endif
        .navigationTitle("Nova Settings")
        .task { await extensionStatus.refresh() }
    }
}

#Preview {
    MinimalSettingsView()
}