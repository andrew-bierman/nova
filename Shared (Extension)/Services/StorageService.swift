import Foundation

class StorageService {
    static let shared = StorageService()

    private let searchHistoryKey = "searchHistory"
    private let summariesKey = "savedSummaries"
    private let maxSearchHistory = 5
    let defaults: UserDefaults

    private init() {
        self.defaults = .standard
    }

    init(defaults: UserDefaults) {
        self.defaults = defaults
    }

    func saveSearch(_ query: String) {
        var history = getSearchHistory()

        if let index = history.firstIndex(of: query) {
            history.remove(at: index)
        }

        history.insert(query, at: 0)

        if history.count > maxSearchHistory {
            history = Array(history.prefix(maxSearchHistory))
        }

        defaults.set(history, forKey: searchHistoryKey)
    }

    func getSearchHistory() -> [String] {
        return defaults.stringArray(forKey: searchHistoryKey) ?? []
    }

    func clearSearchHistory() {
        defaults.removeObject(forKey: searchHistoryKey)
    }

    func saveSummary(_ summary: PageSummary) {
        var summaries = getSummaries()
        summaries.append(summary)

        if let encoded = try? JSONEncoder().encode(summaries) {
            defaults.set(encoded, forKey: summariesKey)
        }
    }

    func getSummaries() -> [PageSummary] {
        guard let data = defaults.data(forKey: summariesKey),
              let summaries = try? JSONDecoder().decode([PageSummary].self, from: data) else {
            return []
        }
        return summaries
    }
}
