//
//  SharedModels.swift
//  Nova Extension
//
//  Shared models for Nova extension
//

import Foundation

// MARK: - Search Result
struct SearchResult: Identifiable, Equatable, Sendable {
    let id: UUID
    let query: String
    let answer: String
    let sources: [SearchSource]
    let suggestions: [String]
    let timestamp: Date

    init(
        id: UUID = UUID(),
        query: String,
        answer: String,
        sources: [SearchSource],
        suggestions: [String],
        timestamp: Date = Date()
    ) {
        self.id = id
        self.query = query
        self.answer = answer
        self.sources = sources
        self.suggestions = suggestions
        self.timestamp = timestamp
    }

    /// Number of whitespace-separated words in the answer.
    var wordCount: Int {
        answer.split(whereSeparator: \.isWhitespace).count
    }

    /// Human-readable reading-time estimate at 200 words per minute.
    var readingTimeLabel: String {
        let count = wordCount
        guard count > 0 else { return "" }
        let minutes = max(1, (count + 199) / 200)
        return "\(minutes) min read"
    }

    /// Markdown export suitable for clipboard copy, including any cited sources.
    var markdownText: String {
        var sections: [String] = [answer.trimmingCharacters(in: .whitespacesAndNewlines)]
        if !sources.isEmpty {
            let sourceLines = sources.map { "- [\($0.title)](\($0.url.absoluteString))" }
            sections.append("### Sources\n" + sourceLines.joined(separator: "\n"))
        }
        return sections.joined(separator: "\n\n")
    }
}

struct SearchSource: Identifiable, Equatable, Sendable {
    let id: UUID
    let title: String
    let url: URL
    let domain: String

    init(id: UUID = UUID(), title: String, url: URL) {
        self.id = id
        self.title = title
        self.url = url
        self.domain = url.host ?? ""
    }
}

// MARK: - Recent Search Filtering
enum ExtensionSearchFilter {
    /// Filters recent search queries case-insensitively. Returns all items when `query` is blank.
    static func filterRecentSearches(_ searches: [String], matching query: String) -> [String] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return searches }
        return searches.filter { $0.localizedCaseInsensitiveContains(trimmed) }
    }
}
