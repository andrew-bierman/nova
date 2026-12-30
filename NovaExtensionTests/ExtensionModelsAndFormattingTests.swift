//
//  ExtensionModelsAndFormattingTests.swift
//  NovaExtensionTests
//
//  Unit tests for PageSummary formatting/search/export, SharedModels helpers,
//  AIProvider presets/validation, and StorageService Markdown export.
//

import XCTest

final class ExtensionModelsAndFormattingTests: XCTestCase {

    // MARK: - PageSummary Formatting, Reading Time, Filtering & Export

    func testPageSummaryDisplayTitleAndHostFallbacks() {
        let titled = PageSummary(
            url: "https://developer.apple.com/documentation/swift",
            title: "  Swift Docs  ",
            summary: "Overview"
        )
        XCTAssertEqual(titled.displayTitle, "Swift Docs")
        XCTAssertEqual(titled.displayHost, "developer.apple.com")

        let untitled = PageSummary(
            url: "https://example.org/guide",
            title: "   ",
            summary: "Guide"
        )
        XCTAssertEqual(untitled.displayTitle, "https://example.org/guide")
        XCTAssertEqual(untitled.displayHost, "example.org")

        let empty = PageSummary(url: "", title: "", summary: "")
        XCTAssertEqual(empty.displayTitle, "Untitled")
        XCTAssertNil(empty.displayHost)
    }

    func testPageSummaryWordCountAndReadingTime() {
        let empty = PageSummary(url: "https://a.example", title: "Empty", summary: "   \n ")
        XCTAssertEqual(empty.wordCount, 0)
        XCTAssertEqual(empty.estimatedReadingMinutes, 0)
        XCTAssertEqual(empty.readingTimeLabel, "")

        let short = PageSummary(url: "https://a.example", title: "Short", summary: "One two three four five")
        XCTAssertEqual(short.wordCount, 5)
        XCTAssertEqual(short.estimatedReadingMinutes, 1)
        XCTAssertEqual(short.readingTimeLabel, "1 min read")

        let longBody = Array(repeating: "swift", count: 401).joined(separator: " ")
        let long = PageSummary(url: "https://a.example", title: "Long", summary: longBody)
        XCTAssertEqual(long.wordCount, 401)
        XCTAssertEqual(long.estimatedReadingMinutes, 3)
        XCTAssertEqual(long.readingTimeLabel, "3 min read")
    }

    func testPageSummaryFilterMatchesTitleURLAndBody() {
        let s1 = PageSummary(url: "https://swift.org/concurrency", title: "Concurrency", summary: "Actors and tasks")
        let s2 = PageSummary(url: "https://webkit.org/blog", title: "Safari Extensions", summary: "Manifest V3 guide")
        let list = [s1, s2]

        XCTAssertEqual(PageSummary.filter(list, query: "   "), list)
        XCTAssertEqual(PageSummary.filter(list, query: "actors"), [s1])
        XCTAssertEqual(PageSummary.filter(list, query: "WEBKIT.ORG"), [s2])
        XCTAssertEqual(PageSummary.filter(list, query: "safari"), [s2])
        XCTAssertTrue(PageSummary.filter(list, query: "nonexistent").isEmpty)
    }

    func testPageSummaryMarkdownDocumentAndBatchExport() {
        let date = Date(timeIntervalSince1970: 1_700_000_000)
        let s1 = PageSummary(
            url: "https://swift.org",
            title: "Swift",
            summary: "Fast and safe language.",
            createdAt: date
        )
        let s2 = PageSummary(
            url: "",
            title: "Local Note",
            summary: "Offline summary.",
            createdAt: date
        )

        let doc = s1.markdownDocument
        XCTAssertTrue(doc.contains("# Swift"))
        XCTAssertTrue(doc.contains("- **Source:** https://swift.org"))
        XCTAssertTrue(doc.contains("- **Length:** 4 words (1 min read)"))
        XCTAssertTrue(doc.contains("Fast and safe language."))

        let batch = PageSummary.exportMarkdown([s1, s2])
        XCTAssertTrue(batch.contains("\n\n---\n\n"))
        XCTAssertTrue(batch.contains("# Local Note"))
        XCTAssertFalse(s2.markdownDocument.contains("**Source:**"))
    }

    // MARK: - SharedModels & Recent Search Filtering

    func testSearchResultMarkdownTextAndReadingTime() throws {
        let url = try XCTUnwrap(URL(string: "https://example.com/docs"))
        let source = SearchSource(title: "Example Docs", url: url)
        let result = SearchResult(
            query: "How does Nova work?",
            answer: "Nova summarizes pages cleanly.",
            sources: [source],
            suggestions: ["Next"]
        )

        XCTAssertEqual(result.wordCount, 4)
        XCTAssertEqual(result.readingTimeLabel, "1 min read")
        XCTAssertTrue(result.markdownText.contains("Nova summarizes pages cleanly."))
        XCTAssertTrue(result.markdownText.contains("### Sources"))
        XCTAssertTrue(result.markdownText.contains("- [Example Docs](https://example.com/docs)"))
    }

    func testExtensionSearchFilter() {
        let recent = ["Swift actors", "Safari extension manifest", "Perplexity Sonar"]
        XCTAssertEqual(ExtensionSearchFilter.filterRecentSearches(recent, matching: ""), recent)
        XCTAssertEqual(ExtensionSearchFilter.filterRecentSearches(recent, matching: "   "), recent)
        XCTAssertEqual(ExtensionSearchFilter.filterRecentSearches(recent, matching: "safari"), ["Safari extension manifest"])
        XCTAssertEqual(ExtensionSearchFilter.filterRecentSearches(recent, matching: "SONAR"), ["Perplexity Sonar"])
        XCTAssertTrue(ExtensionSearchFilter.filterRecentSearches(recent, matching: "rust").isEmpty)
    }

    // MARK: - AIProvider Presets, Configured Indicators & Validation

    func testProviderModelPresetsAndConfiguredProviders() {
        for provider in AIProvider.allCases where provider != .custom {
            XCTAssertFalse(provider.presetModels.isEmpty, "\(provider.rawValue) should expose model presets")
            XCTAssertTrue(provider.presetModels.contains(provider.defaultModel), "\(provider.rawValue) presets should include default model")
        }
        XCTAssertTrue(AIProvider.custom.presetModels.isEmpty)

        let fakeKeys: [String: String] = [
            AIProvider.perplexity.keychainKey: "pplx-123",
            AIProvider.openai.keychainKey: "   ",
            AIProvider.anthropic.keychainKey: "sk-ant-456"
        ]
        let configured = AIProvider.configuredProviders { fakeKeys[$0] }
        XCTAssertEqual(configured, [.perplexity, .anthropic])
        XCTAssertTrue(AIProvider.hasConfiguredKey(for: .perplexity) { fakeKeys[$0] })
        XCTAssertFalse(AIProvider.hasConfiguredKey(for: .openai) { fakeKeys[$0] })
    }

    func testProviderConfigValidationAndTrailingSlashTrimming() {
        XCTAssertEqual(AIProviderConfig.trimTrailingSlashes("  https://api.example.com/v1///  "), "https://api.example.com/v1")
        XCTAssertTrue(AIProviderConfig.isSafeHTTPURLString("http://localhost:11434/v1"))
        XCTAssertTrue(AIProviderConfig.isSafeHTTPURLString("https://api.openai.com/v1"))
        XCTAssertFalse(AIProviderConfig.isSafeHTTPURLString("javascript:alert(1)"))
        XCTAssertFalse(AIProviderConfig.isSafeHTTPURLString("ftp://example.com"))
        XCTAssertFalse(AIProviderConfig.isSafeHTTPURLString("not a url"))

        XCTAssertNil(AIProviderConfig.validateBaseURL("", for: .openai))
        XCTAssertNotNil(AIProviderConfig.validateBaseURL("", for: .custom))
        XCTAssertNotNil(AIProviderConfig.validateBaseURL("file:///etc/passwd", for: .custom))
        XCTAssertNil(AIProviderConfig.validateBaseURL("http://localhost:11434/v1", for: .custom))

        XCTAssertNotNil(AIProviderConfig.validateConfiguration(provider: .perplexity, apiKey: " ", baseURL: "", model: ""))
        XCTAssertNil(AIProviderConfig.validateConfiguration(provider: .perplexity, apiKey: "pplx-ok", baseURL: "", model: ""))
        XCTAssertNotNil(AIProviderConfig.validateConfiguration(provider: .custom, apiKey: "key", baseURL: "http://localhost:11434/v1", model: ""))
        XCTAssertNil(AIProviderConfig.validateConfiguration(provider: .custom, apiKey: "key", baseURL: "http://localhost:11434/v1", model: "llama3"))
    }

    // MARK: - APIService Effective Model & Citation Deduplication

    func testAPIServiceEffectiveModelDisplayAndCitationDeduplication() async throws {
        let fixture = Data("""
        {
            "choices": [{"message": {"content": "Answer with duplicate citations"}}],
            "citations": [
                "https://swift.org/docs",
                "https://swift.org/docs",
                "javascript:alert(1)",
                "https://developer.apple.com"
            ]
        }
        """.utf8)

        let service = APIService(
            config: AIProviderConfig(provider: .openai, apiKey: "sk-test", baseURL: "", model: "")
        ) { request in
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            return (fixture, response)
        }

        XCTAssertEqual(service.effectiveModelDisplay, "gpt-4o-mini")
        service.model = "  gpt-4o  "
        XCTAssertEqual(service.effectiveModelDisplay, "gpt-4o")

        let result = try await service.search("swift")
        XCTAssertEqual(result.sources.map(\.url.absoluteString), [
            "https://swift.org/docs",
            "https://developer.apple.com"
        ])
    }

    // MARK: - StorageService Markdown Export & Clear

    func testStorageServiceExportMarkdownAndClearSummaries() {
        let suiteName = "com.nova.tests.ExtensionModelsAndFormattingTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let storage = StorageService(defaults: defaults)
        let s1 = PageSummary(url: "https://a.example", title: "Alpha", summary: "First body.")
        let s2 = PageSummary(url: "https://b.example", title: "Beta", summary: "Second body.")
        storage.saveSummary(s1)
        storage.saveSummary(s2)

        let markdown = storage.exportSummariesMarkdown()
        XCTAssertTrue(markdown.contains("# Alpha"))
        XCTAssertTrue(markdown.contains("# Beta"))
        XCTAssertTrue(markdown.contains("---"))

        storage.clearSummaries()
        XCTAssertTrue(storage.getSummaries().isEmpty)
        XCTAssertEqual(storage.exportSummariesMarkdown(), "")
    }
}
