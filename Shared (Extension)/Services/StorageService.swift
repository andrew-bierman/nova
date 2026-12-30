import Foundation
import OSLog

class StorageService {
    static let shared = StorageService()
    static let defaultMaxSummaries = 50

    private static let jsonEncoder = JSONEncoder()
    private static let jsonDecoder = JSONDecoder()

    private let logger = Logger(subsystem: "andrewbierman.nova", category: "StorageService")
    private let searchHistoryKey = "searchHistory"
    private let summariesKey = "savedSummaries"
    private let maxSearchHistory = 5
    let maxSummaries: Int
    let defaults: UserDefaults

    private init() {
        self.defaults = .standard
        self.maxSummaries = StorageService.defaultMaxSummaries
    }

    init(defaults: UserDefaults, maxSummaries: Int = StorageService.defaultMaxSummaries) {
        self.defaults = defaults
        self.maxSummaries = max(1, maxSummaries)
    }

    func saveSearch(_ query: String) {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        var history = getSearchHistory()

        if let index = history.firstIndex(of: trimmed) {
            history.remove(at: index)
        }

        history.insert(trimmed, at: 0)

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
        if let index = summaries.firstIndex(where: { $0.id == summary.id }) {
            summaries[index] = summary
        } else {
            summaries.append(summary)
        }
        if summaries.count > maxSummaries {
            summaries = Array(summaries.suffix(maxSummaries))
        }
        persistSummaries(summaries)
    }

    func deleteSummary(id: UUID) {
        var summaries = getSummaries()
        summaries.removeAll { $0.id == id }
        persistSummaries(summaries)
    }

    func clearSummaries() {
        defaults.removeObject(forKey: summariesKey)
    }

    func exportSummariesMarkdown() -> String {
        PageSummary.exportMarkdown(getSummaries())
    }

    private func persistSummaries(_ summaries: [PageSummary]) {
        do {
            let encoded = try Self.jsonEncoder.encode(summaries)
            defaults.set(encoded, forKey: summariesKey)
        } catch {
            logger.error("Failed to encode saved summaries: \(error.localizedDescription, privacy: .public)")
        }
    }

    func getSummaries() -> [PageSummary] {
        guard let data = defaults.data(forKey: summariesKey) else {
            return []
        }

        do {
            return try Self.jsonDecoder.decode([PageSummary].self, from: data)
        } catch {
            logger.error("Failed to decode saved summaries, clearing corrupted data: \(error.localizedDescription, privacy: .public)")
            defaults.removeObject(forKey: summariesKey)
            return []
        }
    }
}
