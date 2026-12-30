//
//  ContentView.swift
//  Nova
//
//  Main content view for Nova app
//

import SwiftUI

struct ContentView: View {
    @EnvironmentObject var viewModel: NovaViewModel
    #if !os(macOS)
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    #endif

    var body: some View {
        Group {
            #if os(macOS)
            NavigationSplitView {
                SidebarView()
                    .navigationSplitViewColumnWidth(min: 220, ideal: 260, max: 320)
            } detail: {
                MainView()
            }
            #else
            if horizontalSizeClass == .regular {
                NavigationSplitView {
                    SidebarView()
                } detail: {
                    MainView()
                        .modifier(AppToolbarModifier(showLibraryButton: false))
                }
            } else {
                NavigationStack {
                    MainView()
                        .modifier(AppToolbarModifier(showLibraryButton: true))
                }
            }
            #endif
        }
        .onAppear {
            viewModel.refreshProviderStatus()
        }
    }
}

#if !os(macOS)
private struct AppToolbarModifier: ViewModifier {
    let showLibraryButton: Bool

    private var trailingPlacement: ToolbarItemPlacement {
        if #available(iOS 17.0, *) {
            return .topBarTrailing
        } else {
            return .primaryAction
        }
    }

    private var leadingPlacement: ToolbarItemPlacement {
        if #available(iOS 17.0, *) {
            return .topBarLeading
        } else {
            return .navigationBarLeading
        }
    }

    func body(content: Content) -> some View {
        content.toolbar {
            if showLibraryButton {
                ToolbarItem(placement: leadingPlacement) {
                    NavigationLink {
                        LibraryView()
                    } label: {
                        Label("Library", systemImage: "books.vertical")
                    }
                    .accessibilityIdentifier("nova-library")
                    .accessibilityLabel("Library")
                    .accessibilityHint("Opens favorites, collections, and search history")
                }
            }

            ToolbarItem(placement: trailingPlacement) {
                NavigationLink {
                    SettingsView()
                } label: {
                    Label("Settings", systemImage: "gear")
                }
                .accessibilityIdentifier("nova-settings")
                .accessibilityLabel("Settings")
                .accessibilityHint("Opens AI provider and search preferences")
            }
        }
    }
}
#endif

// MARK: - Sidebar & Library
struct SidebarView: View {
    var body: some View {
        LibraryList(onSelectSearch: {})
            .listStyle(.sidebar)
            .navigationTitle("Nova")
    }
}

struct LibraryView: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        LibraryList(onSelectSearch: { dismiss() })
            .navigationTitle("Library")
    }
}

struct LibraryList: View {
    @EnvironmentObject var viewModel: NovaViewModel
    @State private var showingNewCollection = false
    @State private var selectedCollection: Collection?
    let onSelectSearch: () -> Void

    var body: some View {
        let filteredHistory = viewModel.filteredSearchHistory
        List {
            Section("Search Modes") {
                ForEach(SearchMode.allCases) { mode in
                    Button {
                        viewModel.pickMode(mode)
                    } label: {
                        HStack {
                            Label(mode.displayName, systemImage: mode.iconName)
                            Spacer()
                            if viewModel.searchMode == mode {
                                Image(systemName: "checkmark")
                                    .font(.caption)
                                    .accessibilityHidden(true)
                            }
                        }
                    }
                    .buttonStyle(.plain)
                    .foregroundColor(viewModel.searchMode == mode ? .accentColor : .primary)
                    .accessibilityLabel("\(mode.displayName) search mode")
                    .accessibilityHint("Switches search mode to \(mode.displayName)")
                    .accessibilityAddTraits(viewModel.searchMode == mode ? .isSelected : [])
                }
            }

            Section("Favorites") {
                if viewModel.favorites.isEmpty {
                    Text("No favorites yet")
                        .font(.caption)
                        .foregroundColor(.secondary)
                } else {
                    ForEach(viewModel.favorites) { favorite in
                        HStack {
                            if let emoji = favorite.emoji {
                                Text(emoji)
                            } else {
                                Image(systemName: "star")
                                    .accessibilityHidden(true)
                            }
                            VStack(alignment: .leading) {
                                Text(favorite.title)
                                    .lineLimit(1)
                                Text(favorite.url.host ?? "")
                                    .font(.caption)
                                    .foregroundColor(.secondary)
                            }
                        }
                        .accessibilityElement(children: .combine)
                        .accessibilityLabel("\(favorite.title), \(favorite.url.host ?? favorite.url.absoluteString)")
                        .contextMenu {
                            Button(role: .destructive) {
                                viewModel.removeFavorite(favorite)
                            } label: {
                                Label("Remove", systemImage: "trash")
                            }
                        }
                        .swipeActions(edge: .trailing) {
                            Button(role: .destructive) {
                                viewModel.removeFavorite(favorite)
                            } label: {
                                Label("Remove", systemImage: "trash")
                            }
                        }
                    }
                }
            }

            Section("Collections") {
                ForEach(viewModel.collections) { collection in
                    Button {
                        selectedCollection = collection
                    } label: {
                        HStack {
                            Text(collection.emoji)
                                .accessibilityHidden(true)
                            Text(collection.name)
                                .foregroundColor(.primary)
                            Spacer()
                            Text("\(collection.queries.count)")
                                .font(.caption)
                                .foregroundColor(.secondary)
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("nova-collection-\(collection.name)")
                    .accessibilityLabel("\(collection.name), \(collection.queries.count) saved \(collection.queries.count == 1 ? "query" : "queries")")
                    .accessibilityHint("Opens saved queries in \(collection.name)")
                    .contextMenu {
                        Button(role: .destructive) {
                            viewModel.removeCollection(collection)
                        } label: {
                            Label("Delete Collection", systemImage: "trash")
                        }
                    }
                    .swipeActions(edge: .trailing) {
                        Button(role: .destructive) {
                            viewModel.removeCollection(collection)
                        } label: {
                            Label("Delete", systemImage: "trash")
                        }
                    }
                }

                Button {
                    showingNewCollection = true
                } label: {
                    Label("New Collection", systemImage: "plus.circle")
                }
                .accessibilityIdentifier("nova-new-collection")
                .accessibilityLabel("New Collection")
                .accessibilityHint("Creates a new search collection")
            }

            Section("Search History") {
                HStack(spacing: 6) {
                    Image(systemName: "line.3.horizontal.decrease.circle")
                        .foregroundColor(.secondary)
                        .accessibilityHidden(true)
                    TextField("Filter history...", text: $viewModel.historyFilterQuery)
                        .textFieldStyle(.plain)
                        .accessibilityIdentifier("nova-history-filter")
                        .accessibilityLabel("Filter search history")
                    if !viewModel.historyFilterQuery.isEmpty {
                        Button {
                            viewModel.historyFilterQuery = ""
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundColor(.secondary)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("nova-history-filter-clear")
                        .accessibilityLabel("Clear history filter")
                    }
                }

                if viewModel.searchHistory.isEmpty {
                    Text("No recent searches")
                        .font(.caption)
                        .foregroundColor(.secondary)
                } else if filteredHistory.isEmpty {
                    Text("No matching history")
                        .font(.caption)
                        .foregroundColor(.secondary)
                } else {
                    ForEach(filteredHistory) { result in
                        HStack(spacing: 8) {
                            Button {
                                viewModel.selectHistoryResult(result)
                                onSelectSearch()
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(result.query)
                                        .lineLimit(1)
                                        .foregroundColor(.primary)
                                    Text(result.timestamp, style: .relative)
                                        .font(.caption)
                                        .foregroundColor(.secondary)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(result.query)
                            .accessibilityHint("Opens this saved search result")

                            Button(role: .destructive) {
                                viewModel.removeHistoryItem(result)
                            } label: {
                                Image(systemName: "trash")
                                    .font(.caption)
                                    .foregroundColor(.secondary)
                            }
                            .buttonStyle(.borderless)
                            .accessibilityLabel("Delete \(result.query) from history")
                            .accessibilityHint("Removes this item from search history")
                        }
                        .contextMenu {
                            Button(role: .destructive) {
                                viewModel.removeHistoryItem(result)
                            } label: {
                                Label("Delete", systemImage: "trash")
                            }
                        }
                        .swipeActions(edge: .trailing) {
                            Button(role: .destructive) {
                                viewModel.removeHistoryItem(result)
                            } label: {
                                Label("Delete", systemImage: "trash")
                            }
                        }
                    }

                    Button(role: .destructive) {
                        viewModel.clearHistory()
                    } label: {
                        Label("Clear History", systemImage: "trash")
                    }
                    .accessibilityIdentifier("nova-clear-history")
                    .accessibilityHint("Clears all saved search history")
                }
            }
        }
        .sheet(isPresented: $showingNewCollection) {
            NewCollectionView()
        }
        .sheet(item: $selectedCollection) { collection in
            CollectionDetailView(
                collectionID: collection.id,
                onRunQuery: { query in
                    viewModel.searchQuery = query
                    viewModel.performSearch()
                    onSelectSearch()
                }
            )
        }
    }
}

struct CollectionDetailView: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject var viewModel: NovaViewModel
    let collectionID: UUID
    let onRunQuery: (String) -> Void

    private var collection: Collection? {
        viewModel.collections.first { $0.id == collectionID }
    }

    var body: some View {
        NavigationStack {
            Group {
                if let collection {
                    List {
                        if collection.queries.isEmpty {
                            Text("No saved queries yet. Save a search result to add it here.")
                                .font(.subheadline)
                                .foregroundColor(.secondary)
                        } else {
                            Section("Saved Queries") {
                                ForEach(collection.queries, id: \.self) { query in
                                    Button {
                                        dismiss()
                                        onRunQuery(query)
                                    } label: {
                                        HStack {
                                            Text(query)
                                                .foregroundColor(.primary)
                                            Spacer()
                                            Image(systemName: "magnifyingglass")
                                                .foregroundColor(.secondary)
                                                .accessibilityHidden(true)
                                        }
                                    }
                                    .accessibilityHint("Runs this query again")
                                }
                            }
                        }

                        Section {
                            Button(role: .destructive) {
                                viewModel.removeCollection(collection)
                                dismiss()
                            } label: {
                                Label("Delete Collection", systemImage: "trash")
                            }
                            .accessibilityIdentifier("nova-delete-collection")
                        }
                    }
                    .navigationTitle("\(collection.emoji) \(collection.name)")
                } else {
                    Text("Collection not found")
                        .foregroundColor(.secondary)
                }
            }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        dismiss()
                    }
                    .keyboardShortcut(.escape, modifiers: [])
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 360, minHeight: 280)
        #endif
    }
}

// MARK: - Main View
struct MainView: View {
    @EnvironmentObject var viewModel: NovaViewModel
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(spacing: 0) {
            // Search Bar
            SearchBar()
                .padding()

            Divider()

            // Content
            if viewModel.isLoading {
                VStack(spacing: 16) {
                    ProgressView("Searching...")
                    Button("Cancel") {
                        viewModel.cancelSearch()
                    }
                    .buttonStyle(.bordered)
                    .keyboardShortcut(.escape, modifiers: [])
                    .accessibilityIdentifier("nova-cancel-search")
                    .accessibilityLabel("Cancel search")
                    .accessibilityHint("Stops the active search request")
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let result = viewModel.currentResult {
                SearchResultView(result: result)
            } else if let error = viewModel.errorMessage {
                ErrorView(message: error)
            } else {
                WelcomeView()
            }
        }
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.15), value: viewModel.isLoading)
        .navigationTitle("")
        #if os(macOS)
        .navigationSubtitle(viewModel.searchMode.displayName)
        .onExitCommand {
            viewModel.handleEscape()
        }
        #else
        .background(
            KeyboardShortcutProxy(viewModel: viewModel)
        )
        #endif
    }
}

#if !os(macOS)
/// Escape has no menu item on iOS, so a hidden button carries the shortcut.
private struct KeyboardShortcutProxy: View {
    @ObservedObject var viewModel: NovaViewModel

    var body: some View {
        HStack(spacing: 0) {
            Button("Escape Action") { viewModel.handleEscape() }
                .keyboardShortcut(.escape, modifiers: [])
        }
        .frame(width: 0, height: 0)
        .opacity(0)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
#endif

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
        .onChange(of: viewModel.focusSearchTrigger) { _ in
            isFocused = true
        }
    }

    private var searchInputRow: some View {
        HStack {
            Image(systemName: "magnifyingglass")
                .foregroundColor(.secondary)
                .accessibilityHidden(true)

            TextField("Search or enter URL...", text: $viewModel.searchQuery)
                .accessibilityIdentifier("nova-search")
                .accessibilityLabel("Search or enter URL")
                .accessibilityHint("Enter a search query, question, or web address")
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
                .accessibilityHint("Clears the search field")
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
        .accessibilityIdentifier("nova-mode-picker")
        .accessibilityLabel("Search mode")
        .accessibilityHint("Switches between Smart, AI, and Web search")
    }
}

// MARK: - Search Result View
struct SearchResultView: View {
    let result: SearchResult
    @EnvironmentObject var viewModel: NovaViewModel
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var showingNewCollection = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                // Answer
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 8) {
                        Label("Answer", systemImage: "text.quote")
                            .font(.headline)

                        Spacer()

                        if viewModel.collections.isEmpty {
                            Button {
                                showingNewCollection = true
                            } label: {
                                Label("Save", systemImage: "folder.badge.plus")
                                    .font(.subheadline)
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                            .accessibilityIdentifier("nova-save-to-collection")
                            .accessibilityLabel("Save to collection")
                            .accessibilityHint("Creates a collection and saves this query")
                        } else {
                            Menu {
                                ForEach(viewModel.collections) { collection in
                                    let alreadySaved = collection.queries.contains(result.query)
                                    Button {
                                        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.15)) {
                                            viewModel.saveResultToCollection(result, collection: collection)
                                        }
                                    } label: {
                                        if alreadySaved {
                                            Label("\(collection.emoji) \(collection.name) (Saved)", systemImage: "checkmark")
                                        } else {
                                            Text("\(collection.emoji) \(collection.name)")
                                        }
                                    }
                                }
                                Divider()
                                Button {
                                    showingNewCollection = true
                                } label: {
                                    Label("New Collection...", systemImage: "plus")
                                }
                            } label: {
                                Label("Save", systemImage: "folder.badge.plus")
                                    .font(.subheadline)
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                            .accessibilityIdentifier("nova-save-to-collection")
                            .accessibilityLabel("Save to collection")
                            .accessibilityHint("Saves this search query to a collection")
                        }

                        Button {
                            withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.15)) {
                                viewModel.copyAnswer(for: result)
                            }
                        } label: {
                            Label(
                                viewModel.copiedResultID == result.id ? "Copied" : "Copy",
                                systemImage: viewModel.copiedResultID == result.id ? "checkmark" : "doc.on.doc"
                            )
                            .font(.subheadline)
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                        .accessibilityIdentifier("nova-copy-answer")
                        .accessibilityLabel(viewModel.copiedResultID == result.id ? "Answer copied" : "Copy answer")
                        .accessibilityHint("Copies the answer and sources to the clipboard")
                    }

                    if let banner = viewModel.savedToCollectionBanner {
                        Label(banner, systemImage: "checkmark.circle.fill")
                            .font(.caption)
                            .foregroundColor(.green)
                            .accessibilityIdentifier("nova-saved-collection-banner")
                    }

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
                                        .accessibilityHidden(true)
                                }
                                .padding(8)
                                .background(Color(platformColor: .tertiarySystemBackground))
                                .cornerRadius(8)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("\(source.title), \(source.domain)")
                            .accessibilityHint("Opens source website")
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
                                        .accessibilityHidden(true)
                                }
                                .padding(8)
                                .background(Color.accentColor.opacity(0.1))
                                .cornerRadius(8)
                            }
                            .buttonStyle(.plain)
                            .accessibilityHint("Runs related search")
                        }
                    }
                    .padding()
                }
            }
            .padding()
        }
        .sheet(isPresented: $showingNewCollection) {
            NewCollectionView(initialQuery: result.query)
        }
    }
}

// MARK: - Welcome View
struct WelcomeView: View {
    @EnvironmentObject var viewModel: NovaViewModel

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
                    .accessibilityHidden(true)

                Text("Welcome to Nova")
                    .font(.largeTitle)
                    .fontWeight(.bold)

                Text("AI-powered search at your fingertips")
                    .font(.title3)
                    .foregroundColor(.secondary)

                HStack(spacing: 6) {
                    Image(systemName: viewModel.activeProviderDiagnostic.symbolName)
                        .foregroundColor(diagnosticColor(viewModel.activeProviderDiagnostic.readiness))
                        .accessibilityHidden(true)
                    Text(viewModel.activeProviderDiagnostic.headline)
                        .font(.caption)
                        .foregroundColor(.secondary)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .background(Color(platformColor: .secondarySystemBackground))
                .cornerRadius(16)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("nova-welcome-provider-status")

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

    private func diagnosticColor(_ readiness: ProviderDiagnostic.Readiness) -> Color {
        switch readiness {
        case .ready: return .green
        case .warning: return .orange
        case .incomplete: return .secondary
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
                .accessibilityHidden(true)

            VStack(alignment: .leading) {
                Text(title)
                    .font(.headline)
                Text(description)
                    .font(.caption)
                    .foregroundColor(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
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
                    .accessibilityHidden(true)

                Text("Error")
                    .font(.title)

                Text(message)
                    .foregroundColor(.secondary)
            }
            .frame(maxWidth: .infinity)
            .padding()
            .accessibilityElement(children: .combine)
        }
    }
}

// MARK: - New Collection View
struct NewCollectionView: View {
    @Environment(\.dismiss) var dismiss
    @EnvironmentObject var viewModel: NovaViewModel
    var initialQuery: String? = nil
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
                    .accessibilityIdentifier("nova-collection-name-field")
                    .accessibilityLabel("Collection name")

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
                            .accessibilityLabel("Emoji \(e)")
                            .accessibilityAddTraits(emoji == e ? .isSelected : [])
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
                        viewModel.addCollection(name: name, emoji: emoji, initialQuery: initialQuery)
                        dismiss()
                    }
                    .keyboardShortcut(.return)
                    .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .accessibilityIdentifier("nova-create-collection-button")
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
    @State private var lastPersistedConfig: AIProviderConfig?
    @EnvironmentObject var viewModel: NovaViewModel
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var draftConfig: AIProviderConfig {
        AIProviderConfig(
            provider: selectedProvider,
            apiKey: tempAPIKey,
            baseURL: tempBaseURL,
            model: tempModel
        )
    }

    private var currentDiagnostic: ProviderDiagnostic {
        AIProviderConfig.diagnose(draftConfig)
    }

    var body: some View {
        let diagnostic = currentDiagnostic
        Form {
            Section("AI Provider & API Configuration") {
                Picker("Provider", selection: $selectedProvider) {
                    ForEach(AIProvider.allCases) { provider in
                        Text(provider.displayName).tag(provider)
                    }
                }
                .accessibilityIdentifier("nova-ai-provider")
                .accessibilityHint("Selects the active AI search provider")

                HStack {
                    Label(
                        diagnostic.hasAPIKey ? "Key configured" : "No key configured",
                        systemImage: diagnostic.hasAPIKey ? "checkmark.circle.fill" : "key"
                    )
                    .font(.caption)
                    .foregroundColor(diagnostic.hasAPIKey ? .green : .secondary)
                    .accessibilityIdentifier("nova-key-status")

                    Spacer()

                    if diagnostic.hasAPIKey {
                        Button("Clear Key", role: .destructive) {
                            clearSelectedProviderKey()
                        }
                        .font(.caption)
                        .buttonStyle(.borderless)
                        .accessibilityIdentifier("nova-clear-api-key")
                        .accessibilityLabel("Clear \(selectedProvider.displayName) API key")
                        .accessibilityHint("Removes the saved key from Keychain")
                    }
                }

                HStack {
                    if showAPIKey {
                        TextField("Enter \(selectedProvider.displayName) API key", text: $tempAPIKey)
                            .textFieldStyle(.roundedBorder)
                            .autocorrectionDisabled(true)
                            #if !os(macOS)
                            .textInputAutocapitalization(.never)
                            #endif
                            .accessibilityIdentifier("nova-api-key")
                            .accessibilityLabel("\(selectedProvider.displayName) API key")
                    } else {
                        SecureField("Enter \(selectedProvider.displayName) API key", text: $tempAPIKey)
                            .textFieldStyle(.roundedBorder)
                            .accessibilityIdentifier("nova-api-key")
                            .accessibilityLabel("\(selectedProvider.displayName) API key")
                    }
                    Button {
                        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.15)) {
                            showAPIKey.toggle()
                        }
                    } label: {
                        Image(systemName: showAPIKey ? "eye.slash" : "eye")
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("nova-toggle-api-key")
                    .accessibilityLabel(showAPIKey ? "Hide API key" : "Show API key")
                    .accessibilityHint("Toggles API key visibility")
                }

                if selectedProvider == .custom {
                    TextField("Base URL (e.g. http://localhost:11434/v1)", text: $tempBaseURL)
                        .textFieldStyle(.roundedBorder)
                        .autocorrectionDisabled(true)
                        #if !os(macOS)
                        .textInputAutocapitalization(.never)
                        .keyboardType(.URL)
                        #endif
                        .accessibilityIdentifier("nova-base-url")
                        .accessibilityLabel("Custom provider base URL")
                }

                HStack {
                    TextField(
                        selectedProvider.defaultModel.isEmpty
                            ? "Model name (required)"
                            : "Model (optional, default: \(selectedProvider.defaultModel))",
                        text: $tempModel
                    )
                    .textFieldStyle(.roundedBorder)
                    .autocorrectionDisabled(true)
                    #if !os(macOS)
                    .textInputAutocapitalization(.never)
                    #endif
                    .accessibilityIdentifier("nova-ai-model")
                    .accessibilityLabel("Model name")

                    if !selectedProvider.modelPresets.isEmpty {
                        Menu {
                            if !selectedProvider.defaultModel.isEmpty {
                                Button {
                                    tempModel = ""
                                } label: {
                                    if tempModel.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                        Label("Default (\(selectedProvider.defaultModel))", systemImage: "checkmark")
                                    } else {
                                        Text("Default (\(selectedProvider.defaultModel))")
                                    }
                                }
                                Divider()
                            }
                            ForEach(selectedProvider.modelPresets, id: \.self) { preset in
                                Button {
                                    tempModel = preset
                                } label: {
                                    if tempModel.trimmingCharacters(in: .whitespacesAndNewlines) == preset {
                                        Label(preset, systemImage: "checkmark")
                                    } else {
                                        Text(preset)
                                    }
                                }
                            }
                        } label: {
                            Label("Presets", systemImage: "slider.horizontal.3")
                        }
                        .accessibilityIdentifier("nova-model-presets")
                        .accessibilityLabel("Model presets")
                        .accessibilityHint("Choose a model preset for \(selectedProvider.displayName)")
                    }
                }

                VStack(alignment: .leading, spacing: 4) {
                    Label(diagnostic.headline, systemImage: diagnostic.symbolName)
                        .font(.subheadline)
                        .foregroundColor(diagnosticColor(diagnostic.readiness))
                    Text(diagnostic.detail)
                        .font(.caption)
                        .foregroundColor(.secondary)
                }
                .padding(.vertical, 4)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("nova-provider-diagnostics")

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

            Section("Configured Providers") {
                ForEach(AIProvider.allCases) { provider in
                    let isConfigured = viewModel.configuredProviders[provider] ?? false
                    Button {
                        selectedProvider = provider
                    } label: {
                        HStack {
                            Text(provider.displayName)
                                .foregroundColor(.primary)
                            Spacer()
                            if provider == selectedProvider {
                                Text("Active")
                                    .font(.caption)
                                    .foregroundColor(.accentColor)
                            }
                            Label(
                                isConfigured ? "Configured" : "Not Set",
                                systemImage: isConfigured ? "checkmark.circle.fill" : "circle"
                            )
                            .font(.caption)
                            .foregroundColor(isConfigured ? .green : .secondary)
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("nova-provider-status-\(provider.rawValue)")
                    .accessibilityLabel("\(provider.displayName), \(isConfigured ? "configured" : "not configured")\(provider == selectedProvider ? ", active" : "")")
                    .accessibilityHint("Switches active provider to \(provider.displayName)")
                }
            }

            Section {
                Button("Clear Search History") {
                    viewModel.clearHistory()
                }
                .foregroundColor(.red)
                .accessibilityIdentifier("nova-settings-clear-history")
            }
        }
        .padding()
        #if os(macOS)
        .frame(width: 480, height: 540)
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

    private func diagnosticColor(_ readiness: ProviderDiagnostic.Readiness) -> Color {
        switch readiness {
        case .ready: return .green
        case .warning: return .orange
        case .incomplete: return .secondary
        }
    }

    private func loadActiveProviderConfig() {
        let active = AIProviderConfig.loadActive()
        lastPersistedConfig = active
        selectedProvider = active.provider
        tempAPIKey = active.apiKey
        tempBaseURL = active.baseURL
        tempModel = active.model
        viewModel.refreshProviderStatus()
    }

    private func loadFields(for provider: AIProvider) {
        let loaded = AIProviderConfig(
            provider: provider,
            apiKey: KeychainHelper.load(forKey: provider.keychainKey) ?? "",
            baseURL: UserDefaults.standard.string(forKey: AIProviderConfig.baseURLDefaultsKey(for: provider)) ?? "",
            model: UserDefaults.standard.string(forKey: AIProviderConfig.modelDefaultsKey(for: provider)) ?? ""
        )
        lastPersistedConfig = loaded
        tempAPIKey = loaded.apiKey
        tempBaseURL = loaded.baseURL
        tempModel = loaded.model
        viewModel.applyProviderConfig(loaded)
    }

    private func saveActiveProviderConfig() {
        let config = draftConfig
        guard config != lastPersistedConfig else { return }
        let previousTrimmedKey = lastPersistedConfig?.provider == config.provider
            ? lastPersistedConfig?.apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
            : nil
        let newTrimmedKey = config.apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        let keyChanged = previousTrimmedKey != newTrimmedKey
        lastPersistedConfig = config
        AIProviderConfig.saveActive(config) { key, keychainKey in
            guard keyChanged else { return }
            KeychainHelper.save(key, forKey: keychainKey)
        }
        viewModel.applyProviderConfig(config)
    }

    private func clearSelectedProviderKey() {
        KeychainHelper.delete(selectedProvider.keychainKey)
        let cleared = AIProviderConfig(
            provider: selectedProvider,
            apiKey: "",
            baseURL: tempBaseURL,
            model: tempModel
        )
        lastPersistedConfig = cleared
        tempAPIKey = ""
        // Keep the deleted Keychain item removed while still persisting non-key fields.
        AIProviderConfig.saveActive(cleared) { _, _ in }
        viewModel.applyProviderConfig(cleared)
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
