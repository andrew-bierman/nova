import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
import UniformTypeIdentifiers
#endif

struct SettingsView: View {
    @StateObject private var apiService = APIService.shared
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var selectedProvider: AIProvider = .perplexity
    @State private var apiKey: String = ""
    @State private var baseURL: String = ""
    @State private var model: String = ""
    @State private var showAPIKey = false
    @State private var keySaved = false
    @State private var exportSuccess = false
    @State private var configuredProviders: Set<AIProvider> = []
    @State private var recentSearchCount = 0
    @State private var savedSummaryCount = 0
    @AppStorage("appTheme") private var isDarkMode = true
    @Environment(\.presentationMode) var presentationMode

    private var baseURLValidationError: String? {
        AIProviderConfig.validateBaseURL(baseURL, for: selectedProvider)
    }

    private var configurationValidationError: String? {
        AIProviderConfig.validateConfiguration(
            provider: selectedProvider,
            apiKey: apiKey,
            baseURL: baseURL,
            model: model
        )
    }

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
        .frame(width: 400, height: 480)
        #endif
        .background(settingsBackgroundColor)
        .onAppear {
            selectedProvider = apiService.provider
            apiKey = apiService.apiKey
            baseURL = apiService.baseURL
            model = apiService.model
            refreshStatusCounts()
        }
        .onChange(of: selectedProvider) { newProvider in
            apiKey = KeychainHelper.load(forKey: newProvider.keychainKey) ?? ""
            baseURL = UserDefaults.standard.string(forKey: "nova_ai_base_url_\(newProvider.rawValue)") ?? ""
            model = UserDefaults.standard.string(forKey: "nova_ai_model_\(newProvider.rawValue)") ?? ""
        }
    }

    var headerView: some View {
        HStack {
            HStack(spacing: 6) {
                Image(systemName: "gearshape")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundColor(.accentColor)
                    .accessibilityHidden(true)
                Text("Settings")
                    .font(.system(size: 18, weight: .medium))
            }

            Spacer()

            Button("Done") {
                presentationMode.wrappedValue.dismiss()
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.small)
            .accessibilityLabel("Done")
            .accessibilityHint("Close settings")
        }
        .padding()
        .background(settingsSecondaryBackgroundColor)
    }

    var apiKeySection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("API Configuration", systemImage: "key.fill")
                    .font(.system(size: 14, weight: .semibold))
                Spacer()
                Text("\(configuredProviders.count)/\(AIProvider.allCases.count) configured")
                    .font(.system(size: 11))
                    .foregroundColor(.secondary)
                    .accessibilityLabel("\(configuredProviders.count) of \(AIProvider.allCases.count) providers have API keys configured")
            }

            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Picker("AI Provider", selection: $selectedProvider) {
                        ForEach(AIProvider.allCases) { provider in
                            Text(configuredProviders.contains(provider)
                                 ? "\(provider.displayName) ✓"
                                 : provider.displayName)
                                .tag(provider)
                        }
                    }
                    .pickerStyle(.menu)
                    .accessibilityLabel("AI Provider")

                    Spacer()

                    configuredIndicator(isConfigured: configuredProviders.contains(selectedProvider))
                }

                Text("\(selectedProvider.displayName) API Key")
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
                    .accessibilityLabel("\(selectedProvider.displayName) API key")

                    Button(action: { showAPIKey.toggle() }) {
                        Image(systemName: showAPIKey ? "eye.slash" : "eye")
                            .font(.system(size: 12))
                            .foregroundColor(.secondary)
                    }
                    .buttonStyle(PlainButtonStyle())
                    .accessibilityLabel(showAPIKey ? "Hide API key" : "Show API key")

                    Button("Save") {
                        saveAPIKey()
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                    .disabled(configurationValidationError != nil)
                    .accessibilityLabel("Save \(selectedProvider.displayName) configuration")
                }

                if selectedProvider == .custom {
                    VStack(alignment: .leading, spacing: 4) {
                        TextField("Base URL (e.g. http://localhost:11434/v1)", text: $baseURL)
                            .textFieldStyle(.roundedBorder)
                            .accessibilityLabel("Custom provider base URL")
                        if let baseError = baseURLValidationError {
                            Label(baseError, systemImage: "exclamationmark.circle")
                                .font(.system(size: 11))
                                .foregroundColor(.red)
                        }
                    }
                } else if let baseError = baseURLValidationError {
                    Label(baseError, systemImage: "exclamationmark.circle")
                        .font(.system(size: 11))
                        .foregroundColor(.red)
                }

                VStack(alignment: .leading, spacing: 6) {
                    TextField(
                        selectedProvider.defaultModel.isEmpty
                            ? "Model name (required)"
                            : "Model (optional, default: \(selectedProvider.defaultModel))",
                        text: $model
                    )
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel("Model name")

                    if !selectedProvider.presetModels.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(selectedProvider.presetModels, id: \.self) { preset in
                                    let activeModel = model.trimmingCharacters(in: .whitespacesAndNewlines)
                                    let isSelected = activeModel == preset
                                        || (activeModel.isEmpty && preset == selectedProvider.defaultModel)
                                    Button(action: { model = preset }) {
                                        Text(preset)
                                            .font(.system(size: 11, weight: isSelected ? .semibold : .regular))
                                            .padding(.horizontal, 8)
                                            .padding(.vertical, 4)
                                            .background(isSelected ? Color.accentColor.opacity(0.18) : settingsBackgroundColor)
                                            .foregroundColor(isSelected ? .accentColor : .primary)
                                            .cornerRadius(12)
                                            .overlay(
                                                RoundedRectangle(cornerRadius: 12)
                                                    .stroke(isSelected ? Color.accentColor : Color.secondary.opacity(0.25), lineWidth: 1)
                                            )
                                    }
                                    .buttonStyle(PlainButtonStyle())
                                    .accessibilityLabel("Use model preset \(preset)")
                                    .accessibilityValue(isSelected ? "Selected" : "Not selected")
                                }
                            }
                        }
                    }
                }

                if keySaved {
                    HStack {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 12))
                            .foregroundColor(.green)
                            .accessibilityHidden(true)
                        Text("API configuration saved")
                            .font(.system(size: 11))
                            .foregroundColor(.green)
                    }
                    .transition(reduceMotion ? .identity : .opacity)
                }

                if let signupURL = selectedProvider.signupURL {
                    Link("Get your API key from \(selectedProvider.displayName)",
                         destination: signupURL)
                        .font(.system(size: 11))
                        .foregroundColor(.accentColor)
                }
            }
            .padding()
            .background(settingsSecondaryBackgroundColor)
            .cornerRadius(8)
        }
    }

    private func configuredIndicator(isConfigured: Bool) -> some View {
        HStack(spacing: 4) {
            Image(systemName: isConfigured ? "checkmark.circle.fill" : "circle.dashed")
                .font(.system(size: 11))
                .foregroundColor(isConfigured ? .green : .secondary)
                .accessibilityHidden(true)
            Text(isConfigured ? "Key saved" : "No key")
                .font(.system(size: 11, weight: .medium))
                .foregroundColor(isConfigured ? .green : .secondary)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(isConfigured ? "\(selectedProvider.displayName) API key saved" : "\(selectedProvider.displayName) API key not configured")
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

                    Picker("Theme", selection: $isDarkMode) {
                        Label("Light", systemImage: "sun.max")
                            .tag(false)
                        Label("Dark", systemImage: "moon")
                            .tag(true)
                    }
                    .labelsHidden()
                    .pickerStyle(SegmentedPickerStyle())
                    .frame(width: 150)
                    .accessibilityLabel("Color theme")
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
                        Text("\(recentSearchCount) recent searches")
                            .font(.system(size: 11))
                            .foregroundColor(.secondary)
                    }

                    Spacer()

                    Button("Clear") {
                        clearSearchHistory()
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                    .disabled(recentSearchCount == 0)
                    .accessibilityLabel("Clear search history")
                }

                Divider()

                HStack {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Summaries")
                            .font(.system(size: 13))
                        Text("\(savedSummaryCount) saved summaries")
                            .font(.system(size: 11))
                            .foregroundColor(.secondary)
                    }

                    Spacer()

                    Button(exportSuccess ? "Exported" : "Export") {
                        exportSummaries()
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                    .disabled(savedSummaryCount == 0)
                    .accessibilityLabel("Export saved summaries as Markdown")
                }
            }
            .padding()
            .background(settingsSecondaryBackgroundColor)
            .cornerRadius(8)
        }
    }

    func saveAPIKey() {
        guard configurationValidationError == nil else { return }
        apiService.saveConfiguration(provider: selectedProvider, apiKey: apiKey, baseURL: baseURL, model: model)
        configuredProviders = AIProvider.configuredProviders()
        toggleFeedback { keySaved = $0 }
    }

    func clearSearchHistory() {
        StorageService.shared.clearSearchHistory()
        recentSearchCount = 0
    }

    func exportSummaries() {
        let exportText = StorageService.shared.exportSummariesMarkdown()
        guard !exportText.isEmpty else { return }

        #if os(iOS)
        UIPasteboard.general.string = exportText
        toggleFeedback { exportSuccess = $0 }
        #elseif os(macOS)
        let savePanel = NSSavePanel()
        savePanel.allowedContentTypes = [UTType(filenameExtension: "md") ?? .plainText]
        savePanel.nameFieldStringValue = "nova-summaries.md"

        savePanel.begin { response in
            if response == .OK, let url = savePanel.url {
                try? exportText.write(to: url, atomically: true, encoding: .utf8)
                DispatchQueue.main.async {
                    toggleFeedback { exportSuccess = $0 }
                }
            }
        }
        #endif
    }

    private func refreshStatusCounts() {
        configuredProviders = AIProvider.configuredProviders()
        recentSearchCount = StorageService.shared.getSearchHistory().count
        savedSummaryCount = StorageService.shared.getSummaries().count
    }

    private func toggleFeedback(_ update: @escaping (Bool) -> Void) {
        if reduceMotion {
            update(true)
        } else {
            withAnimation { update(true) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            if reduceMotion {
                update(false)
            } else {
                withAnimation { update(false) }
            }
        }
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
