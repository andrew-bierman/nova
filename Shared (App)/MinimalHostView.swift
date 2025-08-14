//
//  MinimalHostView.swift
//  Nova
//
//  Minimal host app view for Safari Extension
//

import SwiftUI

struct MinimalHostView: View {
    @AppStorage("nova_developer_mode") private var developerMode = false
    @State private var tapCount = 0
    @State private var showingDeveloperAlert = false
    
    var body: some View {
        VStack(spacing: 30) {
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
                
                Text("Nova")
                    .font(.largeTitle)
                    .fontWeight(.semibold)
                
                Text("AI-Powered Safari Extension")
                    .font(.title3)
                    .foregroundColor(.secondary)
            }
            
            // Status Card
            VStack(alignment: .leading, spacing: 12) {
                Label {
                    Text("Safari Extension Ready")
                        .fontWeight(.medium)
                } icon: {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundColor(.green)
                }
                
                Text("To get started, enable Nova in Safari:")
                    .font(.subheadline)
                    .foregroundColor(.secondary)
            }
            .padding()
            .frame(maxWidth: 400)
            .background(Color(NSColor.controlBackgroundColor))
            .cornerRadius(12)
            
            // Instructions
            VStack(alignment: .leading, spacing: 20) {
                InstructionRow(
                    number: "1",
                    text: "Open Safari Preferences",
                    detail: "Safari → Settings (⌘,)"
                )
                
                InstructionRow(
                    number: "2",
                    text: "Go to Extensions tab",
                    detail: "Click the Extensions icon"
                )
                
                InstructionRow(
                    number: "3",
                    text: "Enable Nova",
                    detail: "Check the box next to Nova"
                )
                
                InstructionRow(
                    number: "4",
                    text: "Open a new tab",
                    detail: "Your AI search awaits!"
                )
            }
            .frame(maxWidth: 450)
            
            // Action Buttons
            HStack(spacing: 16) {
                Button("Open Safari Preferences") {
                    openSafariExtensionPreferences()
                }
                .controlSize(.large)
                
                Button("View Instructions") {
                    if let url = URL(string: "https://github.com/yourusername/nova#installation") {
                        NSWorkspace.shared.open(url)
                    }
                }
                .controlSize(.large)
                .buttonStyle(.plain)
            }
            
            Spacer()
            
            // Footer
            VStack(spacing: 8) {
                Text("Version 1.0.0")
                    .font(.caption)
                    .foregroundColor(.secondary.opacity(0.6))
                
                HStack(spacing: 16) {
                    Link("Privacy Policy", destination: URL(string: "https://nova-app.com/privacy")!)
                    Link("Support", destination: URL(string: "https://github.com/yourusername/nova/issues")!)
                }
                .font(.caption)
            }
            .padding(.bottom)
        }
        .padding(40)
        .frame(width: 600, height: 700)
        .alert("Developer Mode", isPresented: $showingDeveloperAlert) {
            Button("Cancel", role: .cancel) { }
            Button(developerMode ? "Disable" : "Enable") {
                developerMode.toggle()
                // Force app restart to load correct view
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    NSApplication.shared.terminate(nil)
                }
            }
        } message: {
            Text(developerMode ? 
                 "Disable developer mode? The app will restart to show the minimal host interface." :
                 "Enable developer mode? The app will restart to show the full Nova interface.")
        }
    }
    
    private func openSafariExtensionPreferences() {
        // Try to open Safari extension preferences directly
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Extensions") {
            NSWorkspace.shared.open(url)
        } else {
            // Fallback to opening Safari
            if let safariURL = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Safari") {
                NSWorkspace.shared.openApplication(at: safariURL, configuration: NSWorkspace.OpenConfiguration())
            }
        }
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
    }
}

#Preview {
    MinimalHostView()
}