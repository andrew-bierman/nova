import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

struct SettingsView: View {
    @StateObject private var apiService = APIService.shared
    @State private var apiKey: String = ""
    @State private var showAPIKey = false
    @State private var keySaved = false
    @AppStorage("appTheme") private var isDarkMode = true
    @Environment(\.presentationMode) var presentationMode
    
    var body: some View {
        VStack(spacing: 0) {
            headerView
            
            Divider()
            
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    apiKeySection
                    appearanceSection
                    dataSection
                }
                .padding()
            }
        }
        #if os(macOS)
        .frame(width: 400, height: 450)
        #endif
        .background(settingsBackgroundColor)
        .onAppear {
            apiKey = apiService.apiKey
        }
    }
    
    var headerView: some View {
        HStack {
            HStack(spacing: 6) {
                Image(systemName: "gearshape")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundColor(.accentColor)
                Text("Settings")
                    .font(.system(size: 18, weight: .medium))
            }
            
            Spacer()
            
            Button("Done") {
                presentationMode.wrappedValue.dismiss()
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.small)
        }
        .padding()
        .background(settingsSecondaryBackgroundColor)
    }
    
    var apiKeySection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("API Configuration", systemImage: "key.fill")
                .font(.system(size: 14, weight: .semibold))
            
            VStack(alignment: .leading, spacing: 8) {
                Text("Perplexity API Key")
                    .font(.system(size: 12))
                    .foregroundColor(.secondary)
                
                HStack {
                    Group {
                        if showAPIKey {
                            TextField("Enter your API key", text: $apiKey)
                                .textFieldStyle(.roundedBorder)
                        } else {
                            SecureField("Enter your API key", text: $apiKey)
                                .textFieldStyle(.roundedBorder)
                        }
                    }
                    
                    Button(action: { showAPIKey.toggle() }) {
                        Image(systemName: showAPIKey ? "eye.slash" : "eye")
                            .font(.system(size: 12))
                            .foregroundColor(.secondary)
                    }
                    .buttonStyle(PlainButtonStyle())
                    
                    Button("Save") {
                        saveAPIKey()
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                    .disabled(apiKey.isEmpty)
                }
                
                if keySaved {
                    HStack {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 12))
                            .foregroundColor(.green)
                        Text("API key saved successfully")
                            .font(.system(size: 11))
                            .foregroundColor(.green)
                    }
                    .transition(.opacity)
                }
                
                Link("Get your API key from Perplexity", 
                     destination: URL(string: "https://www.perplexity.ai/settings/api")!)
                    .font(.system(size: 11))
                    .foregroundColor(.accentColor)
            }
            .padding()
            .background(settingsSecondaryBackgroundColor)
            .cornerRadius(8)
        }
    }
    
    var appearanceSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Appearance", systemImage: "paintbrush.fill")
                .font(.system(size: 14, weight: .semibold))
            
            VStack(alignment: .leading, spacing: 12) {
                Toggle("Dark Mode", isOn: $isDarkMode)
                    .font(.system(size: 13))
                
                HStack {
                    Text("Theme")
                        .font(.system(size: 12))
                        .foregroundColor(.secondary)
                    
                    Spacer()
                    
                    Picker("", selection: $isDarkMode) {
                        Label("Light", systemImage: "sun.max")
                            .tag(false)
                        Label("Dark", systemImage: "moon")
                            .tag(true)
                    }
                    .pickerStyle(SegmentedPickerStyle())
                    .frame(width: 150)
                }
            }
            .padding()
            .background(settingsSecondaryBackgroundColor)
            .cornerRadius(8)
        }
    }
    
    var dataSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Data & Privacy", systemImage: "lock.fill")
                .font(.system(size: 14, weight: .semibold))
            
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Search History")
                            .font(.system(size: 13))
                        Text("\(StorageService.shared.getSearchHistory().count) recent searches")
                            .font(.system(size: 11))
                            .foregroundColor(.secondary)
                    }
                    
                    Spacer()
                    
                    Button("Clear") {
                        clearSearchHistory()
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                }
                
                Divider()
                
                HStack {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Summaries")
                            .font(.system(size: 13))
                        Text("\(StorageService.shared.getSummaries().count) saved summaries")
                            .font(.system(size: 11))
                            .foregroundColor(.secondary)
                    }
                    
                    Spacer()
                    
                    Button("Export") {
                        exportSummaries()
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                }
            }
            .padding()
            .background(settingsSecondaryBackgroundColor)
            .cornerRadius(8)
        }
    }
    
    func saveAPIKey() {
        apiService.saveAPIKey(apiKey)
        withAnimation {
            keySaved = true
        }
        
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            withAnimation {
                keySaved = false
            }
        }
    }
    
    func clearSearchHistory() {
        StorageService.shared.clearSearchHistory()
    }
    
    func exportSummaries() {
        let summaries = StorageService.shared.getSummaries()
        let exportText = summaries.map { summary in
            """
            Title: \(summary.title)
            URL: \(summary.url)
            Date: \(summary.createdAt.formatted())
            
            \(summary.summary)
            
            ---
            """
        }.joined(separator: "\n\n")
        
        #if os(iOS)
        // For iOS, we'll use a simpler approach - copy to clipboard or show share sheet
        UIPasteboard.general.string = exportText
        // In a real implementation, you would use a UIActivityViewController here
        #elseif os(macOS)
        // macOS implementation
        let savePanel = NSSavePanel()
        savePanel.allowedContentTypes = [.plainText]
        savePanel.nameFieldStringValue = "nova-summaries.txt"

        savePanel.begin { response in
            if response == .OK, let url = savePanel.url {
                try? exportText.write(to: url, atomically: true, encoding: .utf8)
            }
        }
        #endif
    }
}

// MARK: - Platform Colors
private var settingsBackgroundColor: Color {
    #if os(macOS)
    Color(nsColor: .windowBackgroundColor)
    #else
    Color(uiColor: .systemBackground)
    #endif
}

private var settingsSecondaryBackgroundColor: Color {
    #if os(macOS)
    Color(nsColor: .controlBackgroundColor)
    #else
    Color(uiColor: .secondarySystemBackground)
    #endif
}