//
//  MinimalHostView.swift
//  Nova
//
//  Minimal host app view for Safari Extension
//

import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

struct MinimalHostView: View {
    @AppStorage("nova_developer_mode") private var developerMode = false
    @StateObject private var extensionStatus = ExtensionStatus()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var tapCount = 0
    @State private var showingDeveloperAlert = false
    @State private var isRefreshingStatus = false
    @State private var providerDiagnostic = AIProviderConfig.diagnose(AIProviderConfig.loadActive())
    @State private var configuredProviderCount = AIProviderConfig.configuredProviders().values.filter { $0 }.count

    var body: some View {
        ScrollView {
            VStack(spacing: 24) {
                // Logo and Title
                VStack(spacing: 16) {
                    Image(systemName: "star.fill")
                        .font(.system(size: 80))
                        .foregroundStyle(
                            LinearGradient(
                                colors: [Color(red: 0.4, green: 0.3, blue: 0.9),
                                        Color(red: 0.6, green: 0.4, blue: 0.95)],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                        .accessibilityHidden(true)
                        .onTapGesture {
                            // Secret tap gesture - tap logo 7 times to toggle developer mode
                            tapCount += 1
                            if tapCount >= 7 {
                                showingDeveloperAlert = true
                                tapCount = 0
                            }

                            // Reset tap count after 2 seconds
                            DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                                tapCount = 0
                            }
                        }

                    Text(AppConfig.shared.app.name)
                        .font(.largeTitle)
                        .fontWeight(.semibold)

                    Text(AppConfig.shared.app.tagline)
                        .font(.title3)
                        .foregroundColor(.secondary)
                }

                // Safari Extension Status Card
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Label {
                            Text(extensionStatus.state.title)
                                .fontWeight(.medium)
                        } icon: {
                            Image(systemName: extensionStatus.state.symbol)
                                .foregroundColor(extensionStatus.state.color)
                        }

                        Spacer()

                        Button {
                            Task { await refreshStatuses() }
                        } label: {
                            Label(isRefreshingStatus ? "Checking..." : "Refresh", systemImage: "arrow.clockwise")
                                .font(.caption)
                        }
                        .buttonStyle(.borderless)
                        .disabled(isRefreshingStatus)
                        .accessibilityIdentifier("nova-host-refresh-status")
                        .accessibilityLabel("Refresh extension and provider status")
                        .accessibilityHint("Re-checks Safari extension status and AI provider readiness")
                    }

                    Text(extensionStatus.state.advice)
                        .font(.subheadline)
                        .foregroundColor(.secondary)
                }
                .padding()
                .frame(maxWidth: 400)
                #if canImport(UIKit)
                .background(Color(uiColor: .secondarySystemBackground))
                #else
                .background(Color(nsColor: .controlBackgroundColor))
                #endif
                .cornerRadius(12)
                .accessibilityIdentifier("nova-host-extension-status")

                // Provider Readiness Indicator Card
                VStack(alignment: .leading, spacing: 8) {
                    Label {
                        Text(providerDiagnostic.headline)
                            .fontWeight(.medium)
                    } icon: {
                        Image(systemName: providerDiagnostic.symbolName)
                            .foregroundColor(diagnosticColor(providerDiagnostic.readiness))
                    }

                    Text(providerDiagnostic.detail)
                        .font(.subheadline)
                        .foregroundColor(.secondary)

                    Text("Configured providers in app: \(configuredProviderCount) of \(AIProvider.allCases.count)")
                        .font(.caption)
                        .foregroundColor(.secondary)
                }
                .padding()
                .frame(maxWidth: 400, alignment: .leading)
                #if canImport(UIKit)
                .background(Color(uiColor: .secondarySystemBackground))
                #else
                .background(Color(nsColor: .controlBackgroundColor))
                #endif
                .cornerRadius(12)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("nova-host-provider-readiness")

                // Instructions
                VStack(alignment: .leading, spacing: 20) {
                    ForEach(AppConfig.shared.instructions.enableExtension, id: \.step) { step in
                        InstructionRow(
                            number: "\(step.step)",
                            text: step.title,
                            detail: step.detail
                        )
                    }
                }
                .frame(maxWidth: 450)

                // Action Buttons
                HStack(spacing: 16) {
                    Button("Open Safari Preferences") {
                        openSafariExtensionPreferences()
                    }
                    .controlSize(.large)
                    .accessibilityHint("Opens Safari extension settings to enable Nova")

                    Button("View Instructions") {
                        if let url = URL(string: AppConfig.shared.urls.github) {
                            #if os(iOS)
                            UIApplication.shared.open(url)
                            #else
                            NSWorkspace.shared.open(url)
                            #endif
                        }
                    }
                    .controlSize(.large)
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens Nova documentation in your browser")
                }

                Spacer()

                // Footer
                VStack(spacing: 8) {
                    Text("Version \(AppConfig.shared.app.version)")
                        .font(.caption)
                        .foregroundColor(.secondary.opacity(0.6))

                    HStack(spacing: 16) {
                        if let privacyURL = URL(string: AppConfig.shared.urls.privacyPolicy) {
                            Link("Privacy Policy", destination: privacyURL)
                        }
                        if let supportURL = URL(string: AppConfig.shared.urls.support) {
                            Link("Support", destination: supportURL)
                        }
                    }
                    .font(.caption)
                }
                .padding(.bottom)
            }
            .frame(maxWidth: .infinity)
            .padding(40)
        }
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.15), value: isRefreshingStatus)
        #if os(macOS)
        .frame(width: 600, height: 760)
        #endif
        .task { await refreshStatuses() }
        .alert("Developer Mode", isPresented: $showingDeveloperAlert) {
            Button("Cancel", role: .cancel) { }
            Button(developerMode ? "Disable" : "Enable") {
                developerMode.toggle()
                // Force app restart to load correct view
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    #if os(iOS)
                    exit(0)
                    #else
                    NSApplication.shared.terminate(nil)
                    #endif
                }
            }
        } message: {
            Text(developerMode ?
                 "Disable developer mode? The app will restart to show the minimal host interface." :
                 "Enable developer mode? The app will restart to show the full Nova interface.")
        }
    }

    private func refreshStatuses() async {
        isRefreshingStatus = true
        await extensionStatus.refresh()
        providerDiagnostic = AIProviderConfig.diagnose(AIProviderConfig.loadActive())
        configuredProviderCount = AIProviderConfig.configuredProviders().values.filter { $0 }.count
        isRefreshingStatus = false
    }

    private func diagnosticColor(_ readiness: ProviderDiagnostic.Readiness) -> Color {
        switch readiness {
        case .ready: return .green
        case .warning: return .orange
        case .incomplete: return .secondary
        }
    }

    private func openSafariExtensionPreferences() {
        // Try to open Safari extension preferences directly
        #if os(iOS)
        // For iOS, we can't directly open Safari extension preferences
        // Fallback to opening Safari app
        if let url = URL(string: "x-apple.systempreferences:com.apple.Safari") {
            UIApplication.shared.open(url)
        }
        #else
        // macOS implementation
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Extensions") {
            NSWorkspace.shared.open(url)
        } else {
            // Fallback to opening Safari
            if let safariURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Safari") {
                NSWorkspace.shared.openApplication(at: safariURL, configuration: NSWorkspace.OpenConfiguration())
            }
        }
        #endif
    }
}

struct InstructionRow: View {
    let number: String
    let text: String
    let detail: String

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Text(number)
                .font(.title2)
                .fontWeight(.bold)
                .foregroundStyle(
                    LinearGradient(
                        colors: [Color(red: 0.4, green: 0.3, blue: 0.9),
                                Color(red: 0.6, green: 0.4, blue: 0.95)],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                )
                .frame(width: 30)

            VStack(alignment: .leading, spacing: 4) {
                Text(text)
                    .fontWeight(.medium)
                Text(detail)
                    .font(.caption)
                    .foregroundColor(.secondary)
            }

            Spacer()
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Step \(number): \(text). \(detail)")
    }
}

#Preview {
    MinimalHostView()
}
