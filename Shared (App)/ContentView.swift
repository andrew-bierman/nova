//
//  ContentView.swift
//  Nova
//
//  Main content view for Nova app
//

import SwiftUI

struct ContentView: View {
    @EnvironmentObject var viewModel: NovaViewModel
    @State private var showingSidebar = true
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    #endif
    
    var body: some View {
        #if os(macOS)
        NavigationSplitView {
            SidebarView()
                .navigationSplitViewColumnWidth(min: 200, ideal: 250, max: 300)
        } detail: {
            MainView()
        }
        #else
        if horizontalSizeClass == .regular {
            NavigationSplitView {
                SidebarView()
            } detail: {
                MainView()
                    .modifier(SettingsToolbarModifier())
            }
        } else {
            NavigationStack {
                MainView()
                    .modifier(SettingsToolbarModifier())
            }
        }
        #endif
    }
}

#if !os(macOS)
private struct SettingsToolbarModifier: ViewModifier {
    private var trailingPlacement: ToolbarItemPlacement {
        if #available(iOS 17.0, *) {
            return .topBarTrailing
        } else {
            return .primaryAction
        }
    }

    func body(content: Content) -> some View {
        content.toolbar {
            ToolbarItem(placement: trailingPlacement) {
                NavigationLink {
                    SettingsView()
                } label: {
                    Label("Settings", systemImage: "gear")
                }
                .accessibilityIdentifier("nova-settings")
            }
        }
    }
}
#endif

// MARK: - Sidebar
struct SidebarView: View {
    @EnvironmentObject var viewModel: NovaViewModel
    @State private var showingNewCollection = false
    
    var body: some View {
        List {
            Section("Search Modes") {
                ForEach(SearchMode.allCases) { mode in
                    Button {
                        viewModel.pickMode(mode)
                    } label: {
                        Label(mode.displayName, systemImage: mode.iconName)
                    }
                    .buttonStyle(.plain)
                    .foregroundColor(viewModel.searchMode == mode ? .accentColor : .primary)
                }
            }
            
            Section("Favorites") {
                ForEach(viewModel.favorites) { favorite in
                    HStack {
                        if let emoji = favorite.emoji {
                            Text(emoji)
                        } else {
                            Image(systemName: "star")
                        }
                        VStack(alignment: .leading) {
                            Text(favorite.title)
                                .lineLimit(1)
                            Text(favorite.url.host ?? "")
                                .font(.caption)
                                .foregroundColor(.secondary)
                        }
                    }
                    .contextMenu {
                        Button(role: .destructive) {
                            viewModel.removeFavorite(favorite)
                        } label: {
                            Label("Remove", systemImage: "trash")
                        }
                    }
                }
            }
            
            Section("Collections") {
                ForEach(viewModel.collections) { collection in
                    Label {
                        HStack {
                            Text(collection.name)
                            Spacer()
                            Text("\(collection.queries.count)")
                                .font(.caption)
                                .foregroundColor(.secondary)
                        }
                    } icon: {
                        Text(collection.emoji)
                    }
                }
                
                Button {
                    showingNewCollection = true
                } label: {
                    Label("New Collection", systemImage: "plus.circle")
                }
            }
            
            Section("Recent") {
                ForEach(viewModel.searchHistory.prefix(10)) { result in
                    VStack(alignment: .leading) {
                        Text(result.query)
                            .lineLimit(1)
                        Text(result.timestamp, style: .relative)
                            .font(.caption)
                            .foregroundColor(.secondary)
                    }
                }
            }
        }
        .listStyle(.sidebar)
        .navigationTitle("Nova")
        .sheet(isPresented: $showingNewCollection) {
            NewCollectionView()
        }
    }
}

// MARK: - Main View
struct MainView: View {
    @EnvironmentObject var viewModel: NovaViewModel
    @FocusState private var searchFieldFocused: Bool
    
    var body: some View {
        VStack(spacing: 0) {
            // Search Bar
            SearchBar()
                .padding()
            
            Divider()
            
            // Content
            if viewModel.isLoading {
                ProgressView("Searching...")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let result = viewModel.currentResult {
                SearchResultView(result: result)
            } else if let error = viewModel.errorMessage {
                ErrorView(message: error)
            } else {
                WelcomeView()
            }
        }
        .navigationTitle("")
        #if os(macOS)
        .navigationSubtitle(viewModel.searchMode.displayName)
        #endif
    }
}

// MARK: - Search Bar
struct SearchBar: View {
    @EnvironmentObject var viewModel: NovaViewModel
    @FocusState private var isFocused: Bool
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    #endif

    private var isCompactWidth: Bool {
        #if os(macOS)
        return false
        #else
        return horizontalSizeClass == .compact
        #endif
    }

    var body: some View {
        Group {
            if isCompactWidth {
                VStack(spacing: 8) {
                    searchInputRow
                    modePicker
                }
            } else {
                HStack {
                    searchInputRow
                    modePicker
                        .frame(width: 200)
                }
            }
        }
        .padding(8)
        .background(Color(platformColor: .secondarySystemBackground))
        .cornerRadius(8)
        .onAppear {
            isFocused = true
        }
    }

    private var searchInputRow: some View {
        HStack {
            Image(systemName: "magnifyingglass")
                .foregroundColor(.secondary)

            TextField("Search or enter URL...", text: $viewModel.searchQuery)
                .accessibilityIdentifier("nova-search")
                .textFieldStyle(.plain)
                .focused($isFocused)
                .onSubmit {
                    viewModel.performSearch()
                }

            if !viewModel.searchQuery.isEmpty {
                Button {
                    viewModel.searchQuery = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundColor(.secondary)
                }
                .accessibilityLabel("Clear search")
                .accessibilityIdentifier("nova-search-clear")
                .buttonStyle(.plain)
            }
        }
    }

    private var modePicker: some View {
        Picker("Mode", selection: Binding(get: { viewModel.searchMode }, set: { viewModel.pickMode($0) })) {
            ForEach(SearchMode.allCases) { mode in
                Text(mode.displayName).tag(mode)
            }
        }
        .pickerStyle(.segmented)
    }
}

// MARK: - Search Result View
struct SearchResultView: View {
    let result: SearchResult
    @EnvironmentObject var viewModel: NovaViewModel
    
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                // Answer
                VStack(alignment: .leading, spacing: 12) {
                    Label("Answer", systemImage: "text.quote")
                        .font(.headline)
                    
                    Text(result.answer)
                        .textSelection(.enabled)
                }
                .padding()
                .background(Color(platformColor: .secondarySystemBackground))
                .cornerRadius(12)
                
                // Sources
                if !result.sources.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        Label("Sources", systemImage: "link")
                            .font(.headline)
                        
                        ForEach(result.sources) { source in
                            Link(destination: source.url) {
                                HStack {
                                    VStack(alignment: .leading) {
                                        Text(source.title)
                                            .font(.subheadline)
                                        Text(source.domain)
                                            .font(.caption)
                                            .foregroundColor(.secondary)
                                    }
                                    Spacer()
                                    Image(systemName: "arrow.up.right.square")
                                        .foregroundColor(.accentColor)
                                }
                                .padding(8)
                                .background(Color(platformColor: .tertiarySystemBackground))
                                .cornerRadius(8)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding()
                }
                
                // Suggestions
                if !result.suggestions.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        Label("Related Questions", systemImage: "questionmark.circle")
                            .font(.headline)
                        
                        ForEach(result.suggestions, id: \.self) { suggestion in
                            Button {
                                viewModel.searchQuery = suggestion
                                viewModel.performSearch()
                            } label: {
                                HStack {
                                    Text(suggestion)
                                    Spacer()
                                    Image(systemName: "arrow.right")
                                }
                                .padding(8)
                                .background(Color.accentColor.opacity(0.1))
                                .cornerRadius(8)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding()
                }
            }
            .padding()
        }
    }
}

// MARK: - Welcome View
struct WelcomeView: View {
    var body: some View {
        ScrollView {
            VStack(spacing: 30) {
                Image(systemName: "star.fill")
                    .font(.system(size: 80))
                    .foregroundStyle(
                        LinearGradient(
                            colors: [.blue, .purple],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                
                Text("Welcome to Nova")
                    .font(.largeTitle)
                    .fontWeight(.bold)
                
                Text("AI-powered search at your fingertips")
                    .font(.title3)
                    .foregroundColor(.secondary)
                
                VStack(alignment: .leading, spacing: 16) {
                    FeatureRow(icon: "sparkles", title: "Smart Search", description: "Intelligently routes to the best source")
                    FeatureRow(icon: "brain", title: "AI Answers", description: "Get direct answers powered by AI")
                    FeatureRow(icon: "globe", title: "Web Search", description: "Traditional web search when you need it")
                }
                .padding(.top, 20)
            }
            .frame(maxWidth: 500)
            .frame(maxWidth: .infinity)
            .padding()
        }
    }
}

struct FeatureRow: View {
    let icon: String
    let title: String
    let description: String
    
    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.title2)
                .foregroundColor(.accentColor)
                .frame(width: 30)
            
            VStack(alignment: .leading) {
                Text(title)
                    .font(.headline)
                Text(description)
                    .font(.caption)
                    .foregroundColor(.secondary)
            }
        }
    }
}

// MARK: - Error View
struct ErrorView: View {
    let message: String
    
    var body: some View {
        ScrollView {
            VStack(spacing: 20) {
                Image(systemName: "exclamationmark.triangle")
                    .font(.system(size: 50))
                    .foregroundColor(.orange)
                
                Text("Error")
                    .font(.title)
                
                Text(message)
                    .foregroundColor(.secondary)
            }
            .frame(maxWidth: .infinity)
            .padding()
        }
    }
}

// MARK: - New Collection View
struct NewCollectionView: View {
    @Environment(\.dismiss) var dismiss
    @EnvironmentObject var viewModel: NovaViewModel
    @State private var name = ""
    @State private var emoji = "📁"
    
    let emojis = ["📁", "⭐", "🔖", "📚", "🎯", "💡", "🚀", "🔬", "🎨", "📝"]
    
    var body: some View {
        ScrollView {
            VStack(spacing: 20) {
                Text("New Collection")
                    .font(.title2)
                    .fontWeight(.bold)
                
                TextField("Collection Name", text: $name)
                    .textFieldStyle(.roundedBorder)
                
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack {
                        ForEach(emojis, id: \.self) { e in
                            Button {
                                emoji = e
                            } label: {
                                Text(e)
                                    .font(.title)
                                    .padding(8)
                                    .background(emoji == e ? Color.accentColor.opacity(0.2) : Color.clear)
                                    .cornerRadius(8)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                
                HStack {
                    Button("Cancel") {
                        dismiss()
                    }
                    .keyboardShortcut(.escape)
                    
                    Spacer()
                    
                    Button("Create") {
                        viewModel.addCollection(name: name, emoji: emoji)
                        dismiss()
                    }
                    .keyboardShortcut(.return)
                    .disabled(name.isEmpty)
                }
            }
            .padding()
        }
        #if os(macOS)
        .frame(width: 400)
        #endif
    }
}

// MARK: - Settings View
struct SettingsView: View {
    @AppStorage("nova_default_mode") private var defaultMode = SearchMode.smart.rawValue
    @State private var selectedProvider: AIProvider = .perplexity
    @State private var showAPIKey = false
    @State private var tempAPIKey = ""
    @State private var tempBaseURL = ""
    @State private var tempModel = ""
    @EnvironmentObject var viewModel: NovaViewModel
    @Environment(\.dismiss) private var dismiss
    
    var body: some View {
        Form {
            Section("AI Provider & API Configuration") {
                Picker("Provider", selection: $selectedProvider) {
                    ForEach(AIProvider.allCases) { provider in
                        Text(provider.displayName).tag(provider)
                    }
                }
                .accessibilityIdentifier("nova-ai-provider")

                HStack {
                    if showAPIKey {
                        TextField("Enter \(selectedProvider.displayName) API key", text: $tempAPIKey)
                            .textFieldStyle(.roundedBorder)
                            .accessibilityIdentifier("nova-api-key")
                    } else {
                        SecureField("Enter \(selectedProvider.displayName) API key", text: $tempAPIKey)
                            .textFieldStyle(.roundedBorder)
                             .accessibilityIdentifier("nova-api-key")
                    }
                    Button(action: { showAPIKey.toggle() }) {
                        Image(systemName: showAPIKey ? "eye.slash" : "eye")
                    }
                    .buttonStyle(.plain)
                }

                if selectedProvider == .custom {
                    TextField("Base URL (e.g. http://localhost:11434/v1)", text: $tempBaseURL)
                        .textFieldStyle(.roundedBorder)
                }

                TextField(
                    selectedProvider.defaultModel.isEmpty
                        ? "Model name (required)"
                        : "Model (optional, default: \(selectedProvider.defaultModel))",
                    text: $tempModel
                )
                .textFieldStyle(.roundedBorder)
                
                if let signupURL = selectedProvider.signupURL {
                    Link("Get your \(selectedProvider.displayName) API key →", destination: signupURL)
                        .foregroundColor(.accentColor)
                }
            }
            
            Section("Search Preferences") {
                Picker("Default Search Mode", selection: $defaultMode) {
                    ForEach(SearchMode.allCases) { mode in
                        Text(mode.displayName).tag(mode.rawValue)
                    }
                }
                .accessibilityIdentifier("nova-default-mode")
            }
            
            Section {
                Button("Clear Search History") {
                    viewModel.clearHistory()
                }
                .foregroundColor(.red)
            }
        }
        .padding()
        #if os(macOS)
        .frame(width: 450, height: 380)
        #endif
        .navigationTitle("Settings")
        .onAppear {
            loadActiveProviderConfig()
        }
        .onChange(of: selectedProvider) { newProvider in
            UserDefaults.standard.set(newProvider.rawValue, forKey: AIProviderConfig.activeProviderDefaultsKey)
            loadFields(for: newProvider)
        }
        .onChange(of: defaultMode) { newValue in
            viewModel.applyDefaultMode(newValue)
        }
        .onChange(of: tempAPIKey) { _ in
            saveActiveProviderConfig()
        }
        .onChange(of: tempBaseURL) { _ in
            saveActiveProviderConfig()
        }
        .onChange(of: tempModel) { _ in
            saveActiveProviderConfig()
        }
    }

    private func loadActiveProviderConfig() {
        let active = AIProviderConfig.loadActive()
        selectedProvider = active.provider
        tempAPIKey = active.apiKey
        tempBaseURL = active.baseURL
        tempModel = active.model
    }

    private func loadFields(for provider: AIProvider) {
        tempAPIKey = KeychainHelper.load(forKey: provider.keychainKey) ?? ""
        tempBaseURL = UserDefaults.standard.string(forKey: AIProviderConfig.baseURLDefaultsKey(for: provider)) ?? ""
        tempModel = UserDefaults.standard.string(forKey: AIProviderConfig.modelDefaultsKey(for: provider)) ?? ""
    }

    private func saveActiveProviderConfig() {
        AIProviderConfig.saveActive(AIProviderConfig(
            provider: selectedProvider,
            apiKey: tempAPIKey,
            baseURL: tempBaseURL,
            model: tempModel
        ))
    }
}

// MARK: - Platform Specific Color
extension Color {
    init(platformColor: PlatformColor) {
        #if os(macOS)
        self.init(nsColor: platformColor)
        #else
        self.init(uiColor: platformColor)
        #endif
    }
}

#if os(macOS)
typealias PlatformColor = NSColor
extension NSColor {
    static var secondarySystemBackground: NSColor { .controlBackgroundColor }
    static var tertiarySystemBackground: NSColor { .textBackgroundColor }
}
#else
typealias PlatformColor = UIColor
#endif

// MARK: - Preview
struct ContentView_Previews: PreviewProvider {
    static var previews: some View {
        ContentView()
            .environmentObject(NovaViewModel())
    }
}