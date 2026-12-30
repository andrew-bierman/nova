//
//  NovaViewModel.swift
//  Nova
//
//  Main ViewModel and app UX diagnostics for Nova
//

import Combine
import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

// MARK: - Provider UX Metadata & Diagnostics

extension AIProvider {
    /// Suggestions for the model field, which also takes any other name.
    /// Perplexity has none: its Agent API request carries no model.
    var modelPresets: [String] {
        switch self {
        case .perplexity:
            return []
        case .openai:
            return ["gpt-4o-mini", "gpt-4.1-mini", "gpt-5.4-mini"]
        case .anthropic:
            return ["claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-6"]
        case .google:
            return ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.1-pro-preview"]
        case .openrouter:
            return ["openai/gpt-4o-mini", "anthropic/claude-sonnet-5.6", "google/gemini-3.8-flash", "perplexity/sonar"]
        case .custom:
            return ["llama3.2", "qwen2.5", "mistral"]
        }
    }
}

struct ProviderDiagnostic: Equatable {
    enum Readiness: Equatable {
        case ready
        case warning
        case incomplete
    }

    let provider: AIProvider
    let readiness: Readiness
    let hasAPIKey: Bool
    let isBaseURLValid: Bool
    let isModelValid: Bool
    let effectiveBaseURL: String
    let effectiveModel: String
    let headline: String
    let detail: String

    var isReady: Bool { readiness == .ready }

    var symbolName: String {
        switch readiness {
        case .ready: return "checkmark.shield.fill"
        case .warning: return "exclamationmark.triangle.fill"
        case .incomplete: return "key.fill"
        }
    }
}

extension AIProviderConfig {
    static func isValidHTTPBaseURL(_ rawURL: String) -> Bool {
        let trimmed = rawURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed),
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = url.host,
              !host.isEmpty else {
            return false
        }
        return true
    }

    /// Strips credentials, query parameters, and fragments so diagnostics never leak secrets.
    static func sanitizedEndpointDisplay(_ rawURL: String) -> String {
        let trimmed = rawURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard isValidHTTPBaseURL(trimmed), var components = URLComponents(string: trimmed) else {
            return ""
        }
        components.user = nil
        components.password = nil
        components.query = nil
        components.fragment = nil
        while components.path.last == "/" {
            components.path.removeLast()
        }
        return components.string ?? ""
    }

    static func diagnose(_ config: AIProviderConfig) -> ProviderDiagnostic {
        let trimmedKey = config.apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasAPIKey = !trimmedKey.isEmpty

        let trimmedBaseURL = config.baseURL.trimmingCharacters(in: .whitespacesAndNewlines)
        let isBaseURLValid: Bool
        let effectiveBaseURL: String
        if !trimmedBaseURL.isEmpty {
            let sanitized = sanitizedEndpointDisplay(trimmedBaseURL)
            isBaseURLValid = !sanitized.isEmpty
            effectiveBaseURL = sanitized
        } else if config.provider == .custom {
            isBaseURLValid = false
            effectiveBaseURL = ""
        } else {
            isBaseURLValid = true
            effectiveBaseURL = config.provider.defaultBaseURL
        }

        let trimmedModel = config.model.trimmingCharacters(in: .whitespacesAndNewlines)
        let effectiveModel = trimmedModel.isEmpty ? config.provider.defaultModel : trimmedModel
        let isModelValid = config.provider != .custom || !effectiveModel.isEmpty

        let readiness: ProviderDiagnostic.Readiness
        let headline: String
        let detail: String

        if !hasAPIKey {
            readiness = .incomplete
            headline = "\(config.provider.displayName): API key missing"
            detail = "Add a \(config.provider.displayName) API key to enable AI search."
        } else if !isBaseURLValid {
            readiness = .warning
            headline = "\(config.provider.displayName): Invalid Base URL"
            detail = config.provider == .custom && trimmedBaseURL.isEmpty
                ? "Enter an http:// or https:// Base URL for Custom provider."
                : "Base URL must be a valid http:// or https:// address."
        } else if !isModelValid {
            readiness = .warning
            headline = "\(config.provider.displayName): Model required"
            detail = "Enter or choose a model name for Custom provider."
        } else {
            readiness = .ready
            headline = "\(config.provider.displayName) ready"
            detail = config.provider == .perplexity
                ? "Endpoint \(effectiveBaseURL)"
                : "Model \(effectiveModel) · Endpoint \(effectiveBaseURL)"
        }

        return ProviderDiagnostic(
            provider: config.provider,
            readiness: readiness,
            hasAPIKey: hasAPIKey,
            isBaseURLValid: isBaseURLValid,
            isModelValid: isModelValid,
            effectiveBaseURL: effectiveBaseURL,
            effectiveModel: effectiveModel,
            headline: headline,
            detail: detail
        )
    }

    static func configuredProviders(
        loadKey: (String) -> String? = { KeychainHelper.load(forKey: $0) }
    ) -> [AIProvider: Bool] {
        var result: [AIProvider: Bool] = [:]
        for provider in AIProvider.allCases {
            let key = loadKey(provider.keychainKey)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            result[provider] = !key.isEmpty
        }
        return result
    }

    static func clearAllKeys(
        deleteKey: (String) -> Void = { _ = KeychainHelper.delete($0) }
    ) {
        for provider in AIProvider.allCases {
            deleteKey(provider.keychainKey)
        }
    }
}

extension SearchResult {
    func formattedAnswerForCopy() -> String {
        guard !sources.isEmpty else { return answer }
        let sourceLines = sources.map { "- \($0.title): \($0.url.absoluteString)" }.joined(separator: "\n")
        return "\(answer)\n\nSources:\n\(sourceLines)"
    }
}

// MARK: - ViewModel

@MainActor
class NovaViewModel: ObservableObject {
    @Published var searchQuery = ""
    @Published private(set) var searchMode: SearchMode = .smart
    @Published var isLoading = false
    @Published var currentResult: SearchResult?
    @Published var searchHistory: [SearchResult] = [] {
        didSet { rebuildFilteredSearchHistory() }
    }
    @Published var historyFilterQuery = "" {
        didSet { rebuildFilteredSearchHistory() }
    }
    @Published var favorites: [Favorite] = []
    @Published var collections: [Collection] = []
    @Published var errorMessage: String?
    @Published private(set) var focusSearchTrigger = 0
    @Published private(set) var copiedResultID: UUID?
    @Published private(set) var savedToCollectionBanner: String?
    @Published private(set) var activeProviderDiagnostic: ProviderDiagnostic
    @Published private(set) var configuredProviders: [AIProvider: Bool]
    private(set) var filteredSearchHistory: [SearchResult] = []

    private static let jsonEncoder = JSONEncoder()
    private static let jsonDecoder = JSONDecoder()

    private var searchTask: Task<Void, Never>?
    private var copyFeedbackTask: Task<Void, Never>?
    private var collectionFeedbackTask: Task<Void, Never>?
    private var searchGeneration = 0
    /// Whether the person picked a mode since launch. The default no longer applies then.
    private var hasPickedMode = false
    private let defaults: UserDefaults
    private let searchRunner: @Sendable (String, SearchMode) async throws -> SearchResult
    private let loadProviderConfig: () -> AIProviderConfig
    private let loadKey: (String) -> String?
    private let copyToClipboard: (String) -> Void

    var activeSearchTask: Task<Void, Never>? { searchTask }

    private func rebuildFilteredSearchHistory() {
        let filter = historyFilterQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !filter.isEmpty else {
            filteredSearchHistory = searchHistory
            return
        }
        filteredSearchHistory = searchHistory.filter { result in
            result.query.localizedCaseInsensitiveContains(filter)
                || result.answer.localizedCaseInsensitiveContains(filter)
                || result.sources.contains { source in
                    source.title.localizedCaseInsensitiveContains(filter)
                        || source.domain.localizedCaseInsensitiveContains(filter)
                }
        }
    }

    init(
        defaults: UserDefaults = .standard,
        search: @escaping @Sendable (String, SearchMode) async throws -> SearchResult = { query, mode in
            try await SearchService.shared.search(query: query, mode: mode)
        },
        loadProviderConfig: @escaping () -> AIProviderConfig = { AIProviderConfig.loadActive() },
        loadKey: @escaping (String) -> String? = { KeychainHelper.load(forKey: $0) },
        clipboard: @escaping (String) -> Void = NovaViewModel.defaultCopyToClipboard
    ) {
        self.defaults = defaults
        self.searchRunner = search
        self.loadProviderConfig = loadProviderConfig
        self.loadKey = loadKey
        self.copyToClipboard = clipboard
        self.activeProviderDiagnostic = AIProviderConfig.diagnose(loadProviderConfig())
        self.configuredProviders = AIProviderConfig.configuredProviders(loadKey: loadKey)
        if let savedMode = defaults.string(forKey: "nova_default_mode") {
            applyDefaultMode(savedMode)
        }
        loadUserData()
    }

    nonisolated static func defaultCopyToClipboard(_ text: String) {
        #if os(macOS)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #else
        UIPasteboard.general.string = text
        #endif
    }

    // MARK: - Search mode
    func pickMode(_ mode: SearchMode) {
        hasPickedMode = true
        searchMode = mode
    }

    func applyDefaultMode(_ rawValue: String) {
        guard !hasPickedMode, let mode = SearchMode(rawValue: rawValue) else { return }
        searchMode = mode
    }

    // MARK: - Search
    func performSearch() {
        let query = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        let mode = searchMode
        guard !query.isEmpty else { return }

        searchTask?.cancel()
        searchGeneration += 1
        let generation = searchGeneration

        isLoading = true
        currentResult = nil
        errorMessage = nil

        searchTask = Task {
            do {
                let result = try await searchRunner(query, mode)
                guard !Task.isCancelled, self.searchGeneration == generation else { return }

                self.currentResult = result
                self.searchHistory.insert(result, at: 0)
                self.isLoading = false
                self.saveSearchHistory()

                // If it's a URL navigation, open it
                if result.sources.count == 1,
                   result.answer.starts(with: "Navigating to") {
                    #if os(macOS)
                    NSWorkspace.shared.open(result.sources[0].url)
                    #else
                    if UIApplication.shared.canOpenURL(result.sources[0].url) {
                        _ = await UIApplication.shared.open(result.sources[0].url)
                    }
                    #endif
                }
            } catch {
                guard !Task.isCancelled, self.searchGeneration == generation else { return }
                self.errorMessage = error.localizedDescription
                self.isLoading = false
            }
        }
    }

    func cancelSearch() {
        searchTask?.cancel()
        searchTask = nil
        searchGeneration += 1
        isLoading = false
    }

    // MARK: - UX Actions & Shortcuts
    func requestSearchFocus() {
        focusSearchTrigger &+= 1
    }

    func startNewSearch() {
        searchQuery = ""
        requestSearchFocus()
    }

    @discardableResult
    func handleEscape() -> Bool {
        if isLoading {
            cancelSearch()
            return true
        }
        if !searchQuery.isEmpty {
            searchQuery = ""
            return true
        }
        if currentResult != nil || errorMessage != nil {
            currentResult = nil
            errorMessage = nil
            return true
        }
        return false
    }

    func copyAnswer(for result: SearchResult) {
        copyToClipboard(result.formattedAnswerForCopy())
        copiedResultID = result.id
        copyFeedbackTask?.cancel()
        let resultID = result.id
        copyFeedbackTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            guard !Task.isCancelled, self?.copiedResultID == resultID else { return }
            self?.copiedResultID = nil
        }
    }

    func copyCurrentAnswer() {
        guard let currentResult else { return }
        copyAnswer(for: currentResult)
    }

    func saveResultToCollection(_ result: SearchResult, collection: Collection) {
        addToCollection(collection, query: result.query)
        let message = "Saved to \(collection.name)"
        savedToCollectionBanner = message
        collectionFeedbackTask?.cancel()
        collectionFeedbackTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            guard !Task.isCancelled, self?.savedToCollectionBanner == message else { return }
            self?.savedToCollectionBanner = nil
        }
    }

    func selectHistoryResult(_ result: SearchResult) {
        searchTask?.cancel()
        searchTask = nil
        searchGeneration += 1
        isLoading = false
        errorMessage = nil
        searchQuery = result.query
        currentResult = result
    }

    func removeHistoryItem(_ item: SearchResult) {
        searchHistory.removeAll { $0.id == item.id }
        saveSearchHistory()
    }

    func refreshProviderStatus() {
        activeProviderDiagnostic = AIProviderConfig.diagnose(loadProviderConfig())
        configuredProviders = AIProviderConfig.configuredProviders(loadKey: loadKey)
    }

    func applyProviderConfig(_ config: AIProviderConfig) {
        let diagnostic = AIProviderConfig.diagnose(config)
        activeProviderDiagnostic = diagnostic
        configuredProviders[config.provider] = diagnostic.hasAPIKey
    }

    // MARK: - Favorites
    func addFavorite(title: String, url: URL, emoji: String? = nil) {
        let favorite = Favorite(title: title, url: url, emoji: emoji)
        favorites.append(favorite)
        saveFavorites()
    }

    func removeFavorite(_ favorite: Favorite) {
        favorites.removeAll { $0.id == favorite.id }
        saveFavorites()
    }

    // MARK: - Collections
    func addCollection(name: String, emoji: String, initialQuery: String? = nil) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let trimmedQuery = initialQuery?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let initialQueries = trimmedQuery.isEmpty ? [] : [trimmedQuery]
        let collection = Collection(name: trimmed, emoji: emoji, queries: initialQueries)
        collections.append(collection)
        saveCollections()
    }

    func removeCollection(_ collection: Collection) {
        collections.removeAll { $0.id == collection.id }
        saveCollections()
    }

    func addToCollection(_ collection: Collection, query: String) {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if let index = collections.firstIndex(where: { $0.id == collection.id }),
           !collections[index].queries.contains(trimmed) {
            collections[index].queries.append(trimmed)
            saveCollections()
        }
    }

    // MARK: - Persistence
    private func loadUserData() {
        loadFavorites()
        loadCollections()
        loadSearchHistory()
    }

    private func loadFavorites() {
        if let data = defaults.data(forKey: "nova_favorites"),
           let decoded = try? Self.jsonDecoder.decode([Favorite].self, from: data) {
            favorites = decoded
        }
    }

    private func saveFavorites() {
        if let encoded = try? Self.jsonEncoder.encode(favorites) {
            defaults.set(encoded, forKey: "nova_favorites")
        }
    }

    private func loadCollections() {
        if let data = defaults.data(forKey: "nova_collections"),
           let decoded = try? Self.jsonDecoder.decode([Collection].self, from: data) {
            collections = decoded
        }
    }

    private func saveCollections() {
        if let encoded = try? Self.jsonEncoder.encode(collections) {
            defaults.set(encoded, forKey: "nova_collections")
        }
    }

    private func loadSearchHistory() {
        if let data = defaults.data(forKey: "nova_search_history"),
           let decoded = try? Self.jsonDecoder.decode([SearchResult].self, from: data) {
            searchHistory = decoded
        }
    }

    private func saveSearchHistory() {
        // Limit to last 50 items
        if searchHistory.count > 50 {
            searchHistory = Array(searchHistory.prefix(50))
        }
        if let encoded = try? Self.jsonEncoder.encode(searchHistory) {
            defaults.set(encoded, forKey: "nova_search_history")
        }
    }

    func clearHistory() {
        searchHistory.removeAll()
        defaults.removeObject(forKey: "nova_search_history")
    }
}
