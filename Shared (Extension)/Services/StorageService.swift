import Foundation
import OSLog

struct SummaryExportPayload: Codable, Equatable {
    let version: Int
    let exportedAt: Date
    let count: Int
    let summaries: [PageSummary]
}

class StorageService {
    static let shared = StorageService()
    static let defaultMaxSummaries = 50
    static let defaultMaxSearchHistory = 5

    private let logger = Logger(subsystem: "andrewbierman.nova", category: "StorageService")
    private let searchHistoryKey = "searchHistory"
    private let summariesKey = "savedSummaries"
    let maxSearchHistory: Int
    let maxSummaries: Int
    let defaults: UserDefaults

    private init() {
        self.defaults = .standard
        self.maxSummaries = StorageService.defaultMaxSummaries
        self.maxSearchHistory = StorageService.defaultMaxSearchHistory
    }

    init(
        defaults: UserDefaults,
        maxSummaries: Int = StorageService.defaultMaxSummaries,
        maxSearchHistory: Int = StorageService.defaultMaxSearchHistory
    ) {
        self.defaults = defaults
        self.maxSummaries = max(1, maxSummaries)
        self.maxSearchHistory = max(1, maxSearchHistory)
    }

    // MARK: - Search History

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

    func filterSearchHistory(matching query: String) -> [String] {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let history = getSearchHistory()
        guard !term.isEmpty else { return history }
        return history.filter { $0.lowercased().contains(term) }
    }

    func removeSearch(_ query: String) {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let updated = getSearchHistory().filter { $0 != trimmed }
        defaults.set(updated, forKey: searchHistoryKey)
    }

    func clearSearchHistory() {
        defaults.removeObject(forKey: searchHistoryKey)
    }

    // MARK: - Saved Summaries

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

    @discardableResult
    func pruneSummaries(to limit: Int? = nil) -> [PageSummary] {
        let cap = max(1, limit ?? maxSummaries)
        var summaries = loadDecodedSummaries()
        if summaries.count > cap {
            summaries = Array(summaries.suffix(cap))
            persistSummaries(summaries)
        }
        return summaries
    }

    func getSummaries() -> [PageSummary] {
        let decoded = loadDecodedSummaries()
        if decoded.count > maxSummaries {
            let trimmed = Array(decoded.suffix(maxSummaries))
            persistSummaries(trimmed)
            return trimmed
        }
        return decoded
    }

    func searchSummaries(matching query: String, host: String? = nil) -> [PageSummary] {
        let trimmedQuery = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let normalizedHost = Self.normalizeHost(host)

        return getSummaries().filter { summary in
            if let normalizedHost {
                guard let summaryHost = Self.extractNormalizedHost(from: summary.url),
                      summaryHost == normalizedHost || summaryHost.hasSuffix(".\(normalizedHost)") else {
                    return false
                }
            }
            guard !trimmedQuery.isEmpty else { return true }
            return summary.title.lowercased().contains(trimmedQuery)
                || summary.url.lowercased().contains(trimmedQuery)
                || summary.summary.lowercased().contains(trimmedQuery)
        }
    }

    // MARK: - Export

    func exportSummariesAsMarkdown(_ summaries: [PageSummary]? = nil) -> String {
        let items = summaries ?? getSummaries()
        guard !items.isEmpty else {
            return "# Nova Saved Summaries\n\nNo saved summaries."
        }

        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]

        let sections = items.map { item -> String in
            let title = item.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? "Untitled"
                : item.title.trimmingCharacters(in: .whitespacesAndNewlines)
            let safeURL = Self.sanitizedHTTPURL(item.url)
            let urlLine = safeURL.map { "- **URL**: <\($0)>" } ?? "- **URL**: (unavailable)"
            let dateLine = "- **Saved**: \(formatter.string(from: item.createdAt))"
            let body = item.summary.trimmingCharacters(in: .whitespacesAndNewlines)
            return "## \(title)\n\(urlLine)\n\(dateLine)\n\n\(body)"
        }

        return "# Nova Saved Summaries\n\n" + sections.joined(separator: "\n\n---\n\n")
    }

    func exportSummariesAsJSON(
        _ summaries: [PageSummary]? = nil,
        prettyPrinted: Bool = true,
        exportedAt: Date = Date()
    ) throws -> Data {
        let items = summaries ?? getSummaries()
        let payload = SummaryExportPayload(
            version: 1,
            exportedAt: exportedAt,
            count: items.count,
            summaries: items
        )
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = prettyPrinted ? [.prettyPrinted, .sortedKeys] : [.sortedKeys]
        return try encoder.encode(payload)
    }

    func exportSummariesAsJSONString(
        _ summaries: [PageSummary]? = nil,
        prettyPrinted: Bool = true,
        exportedAt: Date = Date()
    ) throws -> String {
        let data = try exportSummariesAsJSON(summaries, prettyPrinted: prettyPrinted, exportedAt: exportedAt)
        return String(decoding: data, as: UTF8.self)
    }

    // MARK: - Private Helpers

    private func persistSummaries(_ summaries: [PageSummary]) {
        do {
            let encoded = try JSONEncoder().encode(summaries)
            defaults.set(encoded, forKey: summariesKey)
        } catch {
            logger.error("Failed to encode saved summaries: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func loadDecodedSummaries() -> [PageSummary] {
        guard let data = defaults.data(forKey: summariesKey) else {
            return []
        }

        do {
            return try JSONDecoder().decode([PageSummary].self, from: data)
        } catch {
            logger.error("Failed to decode saved summaries, clearing corrupted data: \(error.localizedDescription, privacy: .public)")
            defaults.removeObject(forKey: summariesKey)
            return []
        }
    }

    private static func normalizeHost(_ rawHost: String?) -> String? {
        guard let rawHost else { return nil }
        let trimmed = rawHost.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !trimmed.isEmpty else { return nil }
        return trimmed.hasPrefix("www.") ? String(trimmed.dropFirst(4)) : trimmed
    }

    private static func extractNormalizedHost(from rawURL: String) -> String? {
        guard let url = URL(string: rawURL.trimmingCharacters(in: .whitespacesAndNewlines)),
              let host = url.host else {
            return nil
        }
        return normalizeHost(host)
    }

    private static func sanitizedHTTPURL(_ rawURL: String) -> String? {
        guard var components = URLComponents(string: rawURL.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = components.scheme?.lowercased(),
              ["http", "https"].contains(scheme),
              let host = components.host, !host.isEmpty else {
            return nil
        }
        components.user = nil
        components.password = nil
        return components.url?.absoluteString
    }
}
