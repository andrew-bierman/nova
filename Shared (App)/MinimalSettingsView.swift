//
//  MinimalSettingsView.swift
//  Nova
//
//  Minimal settings for host app mode
//

import SwiftUI

struct MinimalSettingsView: View {
    @StateObject private var extensionStatus = ExtensionStatus()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isRefreshing = false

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

                Button {
                    Task { await refreshStatuses() }
                } label: {
                    Label(isRefreshing ? "Checking Status..." : "Refresh Status", systemImage: "arrow.clockwise")
                }
                .disabled(isRefreshing)
                .accessibilityIdentifier("nova-minimal-refresh-status")
                .accessibilityLabel("Refresh extension status")

                Link("Privacy Policy", destination: URL(string: AppConfig.shared.urls.privacyPolicy)!)
                    .foregroundColor(.accentColor)

                Link("Support", destination: URL(string: "https://github.com/andrew-bierman/nova/issues")!)
                    .foregroundColor(.accentColor)
            }
        }
        .formStyle(.grouped)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.15), value: isRefreshing)
        #if os(macOS)
        .frame(width: 450, height: 260)
        #endif
        .navigationTitle("Nova Settings")
        .task { await refreshStatuses() }
    }

    private func refreshStatuses() async {
        isRefreshing = true
        await extensionStatus.refresh()
        isRefreshing = false
    }
}

#Preview {
    MinimalSettingsView()
}
