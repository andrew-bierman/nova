//
//  MinimalSettingsView.swift
//  Nova
//
//  Minimal settings for host app mode
//

import SwiftUI

struct MinimalSettingsView: View {
    @AppStorage("nova_check_for_updates") private var checkForUpdates = true
    @AppStorage("nova_launch_at_login") private var launchAtLogin = false
    
    var body: some View {
        Form {
            Section("General") {
                Toggle("Check for updates automatically", isOn: $checkForUpdates)
                Toggle("Launch at login", isOn: $launchAtLogin)
                    .disabled(true) // Not implemented for simplicity
            }
            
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
                    Text("Enabled")
                        .foregroundColor(.green)
                }
                
                Link("Privacy Policy", destination: URL(string: "https://biermancollective.com/privacy")!)
                    .foregroundColor(.accentColor)
                
                Link("Support", destination: URL(string: "https://github.com/andrew-bierman/nova/issues")!)
                    .foregroundColor(.accentColor)
            }
        }
        .formStyle(.grouped)
        #if os(macOS)
        .frame(width: 450, height: 300)
        #endif
        .navigationTitle("Nova Settings")
    }
}

#Preview {
    MinimalSettingsView()
}