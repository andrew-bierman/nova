//
//  NovaViewModel.swift
//  Nova
//
//  Main ViewModel for Nova app
//

import SwiftUI
import Combine

@MainActor
class NovaViewModel: ObservableObject {
    @Published var searchQuery = ""
    @Published private(set) var searchMode: SearchMode = .smart
    @Published var isLoading = false
    @Published var currentResult: SearchResult?
    @Published var searchHistory: [SearchResult] = []
    @Published var favorites: [Favorite] = []
    @Published var collections: [Collection] = []
    @Published var errorMessage: String?
    
    private var cancellables = Set<AnyCancellable>()
    private var searchTask: Task<Void, Never>?
    private var searchGeneration = 0
    /// Whether the person picked a mode since launch. The default no longer applies then.
    private var hasPickedMode = false
    private let defaults: UserDefaults
    private let searchRunner: @Sendable (String, SearchMode) async throws -> SearchResult

    var activeSearchTask: Task<Void, Never>? { searchTask }

    init(
        defaults: UserDefaults = .standard,
        search: @escaping @Sendable (String, SearchMode) async throws -> SearchResult = { query, mode in
            try await SearchService.shared.search(query: query, mode: mode)
        }
    ) {
        self.defaults = defaults
        self.searchRunner = search
        if let savedMode = defaults.string(forKey: "nova_default_mode") {
            applyDefaultMode(savedMode)
        }
        loadUserData()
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
    func addCollection(name: String, emoji: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let collection = Collection(name: trimmed, emoji: emoji, queries: [])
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
           let decoded = try? JSONDecoder().decode([Favorite].self, from: data) {
            favorites = decoded
        }
    }
    
    private func saveFavorites() {
        if let encoded = try? JSONEncoder().encode(favorites) {
            defaults.set(encoded, forKey: "nova_favorites")
        }
    }
    
    private func loadCollections() {
        if let data = defaults.data(forKey: "nova_collections"),
           let decoded = try? JSONDecoder().decode([Collection].self, from: data) {
            collections = decoded
        }
    }
    
    private func saveCollections() {
        if let encoded = try? JSONEncoder().encode(collections) {
            defaults.set(encoded, forKey: "nova_collections")
        }
    }
    
    private func loadSearchHistory() {
        if let data = defaults.data(forKey: "nova_search_history"),
           let decoded = try? JSONDecoder().decode([SearchResult].self, from: data) {
            searchHistory = decoded
        }
    }

    private func saveSearchHistory() {
        // Limit to last 50 items
        if searchHistory.count > 50 {
            searchHistory = Array(searchHistory.prefix(50))
        }
        if let encoded = try? JSONEncoder().encode(searchHistory) {
            defaults.set(encoded, forKey: "nova_search_history")
        }
    }
    
    func clearHistory() {
        searchHistory.removeAll()
        defaults.removeObject(forKey: "nova_search_history")
    }
}