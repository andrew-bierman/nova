//
//  NovaModels.swift
//  Nova
//
//  Shared models for Nova app
//

import Foundation

// MARK: - Search Mode
enum SearchMode: String, CaseIterable, Identifiable, Equatable, Sendable {
    case smart = "smart"
    case ai = "ai"
    case web = "web"

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .smart: return "Smart"
        case .ai: return "AI"
        case .web: return "Web"
        }
    }

    var iconName: String {
        switch self {
        case .smart: return "sparkles"
        case .ai: return "brain"
        case .web: return "globe"
        }
    }

    var shortDescription: String {
        switch self {
        case .smart: return "Automatically routes addresses, questions, and web searches"
        case .ai: return "Direct answers powered by your configured AI provider"
        case .web: return "Traditional web search without sending prompts to AI"
        }
    }
}

// MARK: - Search Result
struct SearchResult: Identifiable, Codable, Equatable, Sendable {
    let id: UUID
    let query: String
    let answer: String
    let sources: [SearchSource]
    let suggestions: [String]
    let timestamp: Date

    init(query: String, answer: String, sources: [SearchSource], suggestions: [String]) {
        self.id = UUID()
        self.query = query
        self.answer = answer
        self.sources = sources
        self.suggestions = suggestions
        self.timestamp = Date()
    }

    /// Number of whitespace-separated words in `answer`.
    var wordCount: Int {
        answer.split(whereSeparator: \.isWhitespace).count
    }

    /// Estimated reading time in whole minutes at 200 words per minute (0 if empty).
    var estimatedReadingMinutes: Int {
        let count = wordCount
        guard count > 0 else { return 0 }
        return max(1, (count + 199) / 200)
    }

    /// Human-readable reading-time badge (empty when `answer` has no words).
    var readingTimeLabel: String {
        let minutes = estimatedReadingMinutes
        guard minutes > 0 else { return "" }
        return "\(minutes) min read"
    }

    /// Clean Markdown document representation of the search query, answer, and sources.
    var markdownDocument: String {
        var sections: [String] = []
        let trimmedQuery = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedQuery.isEmpty {
            sections.append("# \(trimmedQuery)")
        }
        let trimmedAnswer = answer.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedAnswer.isEmpty {
            sections.append(trimmedAnswer)
        }
        if !sources.isEmpty {
            let lines = sources.map { "- [\($0.title)](\($0.url.absoluteString))" }
            sections.append("## Sources\n" + lines.joined(separator: "\n"))
        }
        return sections.joined(separator: "\n\n")
    }

    /// Case-insensitive filter across query, answer, and source metadata.
    func matches(query filter: String) -> Bool {
        let trimmed = filter.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return true }
        return query.localizedCaseInsensitiveContains(trimmed)
            || answer.localizedCaseInsensitiveContains(trimmed)
            || sources.contains {
                $0.title.localizedCaseInsensitiveContains(trimmed)
                    || $0.domain.localizedCaseInsensitiveContains(trimmed)
            }
    }
}

struct SearchSource: Identifiable, Codable, Equatable, Sendable {
    let id: UUID
    let title: String
    let url: URL
    let domain: String

    init(title: String, url: URL) {
        self.id = UUID()
        self.title = title
        self.url = url
        self.domain = url.host ?? ""
    }
}

// MARK: - Collection
struct Collection: Identifiable, Codable, Equatable, Sendable {
    let id: UUID
    var name: String
    var emoji: String
    var queries: [String]
    var createdAt: Date

    init(name: String, emoji: String, queries: [String] = [], createdAt: Date = Date()) {
        self.id = UUID()
        self.name = name
        self.emoji = emoji
        self.queries = queries
        self.createdAt = createdAt
    }

    var itemCountLabel: String {
        queries.count == 1 ? "1 item" : "\(queries.count) items"
    }

    func matches(query filter: String) -> Bool {
        let trimmed = filter.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return true }
        return name.localizedCaseInsensitiveContains(trimmed)
            || queries.contains { $0.localizedCaseInsensitiveContains(trimmed) }
    }
}

// MARK: - Favorite
struct Favorite: Identifiable, Codable, Equatable, Sendable {
    let id: UUID
    var title: String
    var url: URL
    var emoji: String?
    var addedAt: Date

    init(title: String, url: URL, emoji: String? = nil, addedAt: Date = Date()) {
        self.id = UUID()
        self.title = title
        self.url = url
        self.emoji = emoji
        self.addedAt = addedAt
    }

    /// Hostname with leading `www.` stripped, falling back to the full URL string.
    var displayDomain: String {
        guard let host = url.host, !host.isEmpty else {
            return url.absoluteString
        }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    func matches(query filter: String) -> Bool {
        let trimmed = filter.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return true }
        return title.localizedCaseInsensitiveContains(trimmed)
            || url.absoluteString.localizedCaseInsensitiveContains(trimmed)
    }
}
