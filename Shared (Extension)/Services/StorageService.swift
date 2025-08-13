import Foundation

class StorageService {
    static let shared = StorageService()
    
    private let searchHistoryKey = "searchHistory"
    private let maxSearchHistory = 5
    
    private init() {}
    
    func saveSearch(_ query: String) {
        var history = getSearchHistory()
        
        if let index = history.firstIndex(of: query) {
            history.remove(at: index)
        }
        
        history.insert(query, at: 0)
        
        if history.count > maxSearchHistory {
            history = Array(history.prefix(maxSearchHistory))
        }
        
        UserDefaults.standard.set(history, forKey: searchHistoryKey)
    }
    
    func getSearchHistory() -> [String] {
        return UserDefaults.standard.stringArray(forKey: searchHistoryKey) ?? []
    }
    
    func clearSearchHistory() {
        UserDefaults.standard.removeObject(forKey: searchHistoryKey)
    }
    
    func saveSummary(_ summary: PageSummary) {
        var summaries = getSummaries()
        summaries.append(summary)
        
        if let encoded = try? JSONEncoder().encode(summaries) {
            UserDefaults.standard.set(encoded, forKey: "savedSummaries")
        }
    }
    
    func getSummaries() -> [PageSummary] {
        guard let data = UserDefaults.standard.data(forKey: "savedSummaries"),
              let summaries = try? JSONDecoder().decode([PageSummary].self, from: data) else {
            return []
        }
        return summaries
    }
}