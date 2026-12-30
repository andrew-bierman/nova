import Foundation

struct PageSummary: Codable, Identifiable, Equatable, Hashable, Sendable {
    let id: UUID
    let url: String
    let title: String
    let summary: String
    let createdAt: Date

    init(
        id: UUID = UUID(),
        url: String,
        title: String,
        summary: String,
        createdAt: Date = Date()
    ) {
        self.id = id
        self.url = url
        self.title = title
        self.summary = summary
        self.createdAt = createdAt
    }

    /// Preferred display title, falling back to URL and finally "Untitled".
    var displayTitle: String {
        let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedTitle.isEmpty { return trimmedTitle }
        let trimmedURL = url.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmedURL.isEmpty ? "Untitled" : trimmedURL
    }

    /// Hostname extracted from `url` when valid, or the trimmed raw URL when non-empty.
    var displayHost: String? {
        let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        if let host = URL(string: trimmed)?.host, !host.isEmpty {
            return host
        }
        return trimmed
    }

    /// Number of whitespace-separated words in the summary text.
    var wordCount: Int {
        summary.split(whereSeparator: \.isWhitespace).count
    }

    /// Estimated reading time in whole minutes at 200 words per minute (0 if empty).
    var estimatedReadingMinutes: Int {
        let count = wordCount
        guard count > 0 else { return 0 }
        return max(1, (count + 199) / 200)
    }

    /// Human-readable reading-time badge text (empty when summary has no words).
    var readingTimeLabel: String {
        let minutes = estimatedReadingMinutes
        guard minutes > 0 else { return "" }
        return "\(minutes) min read"
    }

    /// Case- and diacritic-insensitive match against title, URL, and summary text.
    func matches(query: String) -> Bool {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return true }
        return title.localizedCaseInsensitiveContains(trimmed)
            || url.localizedCaseInsensitiveContains(trimmed)
            || summary.localizedCaseInsensitiveContains(trimmed)
    }

    /// Clean Markdown document representation for sharing or export.
    var markdownDocument: String {
        var lines: [String] = ["# \(displayTitle)"]
        let trimmedURL = url.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedURL.isEmpty {
            lines.append("- **Source:** \(trimmedURL)")
        }
        lines.append("- **Saved:** \(Self.iso8601String(from: createdAt))")
        if !readingTimeLabel.isEmpty {
            lines.append("- **Length:** \(wordCount) words (\(readingTimeLabel))")
        }
        lines.append("")
        lines.append(summary.trimmingCharacters(in: .whitespacesAndNewlines))
        return lines.joined(separator: "\n")
    }

    static func filter(_ summaries: [PageSummary], query: String) -> [PageSummary] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return summaries }
        return summaries.filter { $0.matches(query: trimmed) }
    }

    static func exportMarkdown(_ summaries: [PageSummary]) -> String {
        summaries.map(\.markdownDocument).joined(separator: "\n\n---\n\n")
    }

    private static func iso8601String(from date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.string(from: date)
    }
}
