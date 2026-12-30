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
    @State private var providerDiagnostic = AIProviderConfig.diagnose(AIProviderConfig.loadActive())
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
                .accessibilityLabel("Refresh extension and provider status")

                Link("Privacy Policy", destination: URL(string: AppConfig.shared.urls.privacyPolicy)!)
                    .foregroundColor(.accentColor)

                Link("Support", destination: URL(string: "https://github.com/andrew-bierman/nova/issues")!)
                    .foregroundColor(.accentColor)
            }

            Section("AI Provider Status") {
                HStack {
                    Text("Active Provider")
                    Spacer()
                    Text(providerDiagnostic.provider.displayName)
                        .foregroundColor(.secondary)
                }

                HStack {
                    Text("Readiness")
                    Spacer()
                    Label(
                        providerDiagnostic.isReady ? "Ready" : "Needs Setup",
                        systemImage: providerDiagnostic.symbolName
                    )
                    .foregroundColor(diagnosticColor(providerDiagnostic.readiness))
                }

                Text(providerDiagnostic.detail)
                    .font(.caption)
                    .foregroundColor(.secondary)
            }
            .accessibilityIdentifier("nova-minimal-provider-status")
        }
        .formStyle(.grouped)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.15), value: isRefreshing)
        #if os(macOS)
        .frame(width: 460, height: 340)
        #endif
        .navigationTitle("Nova Settings")
        .task { await refreshStatuses() }
    }

    private func refreshStatuses() async {
        isRefreshing = true
        await extensionStatus.refresh()
        providerDiagnostic = AIProviderConfig.diagnose(AIProviderConfig.loadActive())
        isRefreshing = false
    }

    private func diagnosticColor(_ readiness: ProviderDiagnostic.Readiness) -> Color {
        switch readiness {
        case .ready: return .green
        case .warning: return .orange
        case .incomplete: return .secondary
        }
    }
}

#Preview {
    MinimalSettingsView()
}
