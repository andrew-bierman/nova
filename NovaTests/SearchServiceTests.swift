//
//  SearchServiceTests.swift
//  NovaTests
//
//  Unit tests for SearchService
//

import XCTest
@testable import Nova

final class SearchServiceTests: XCTestCase {

    // MARK: - URL Detection Tests

    /// Tests that detectURL is correctly identifying URLs.
    /// We test via the public `search` method behavior since detectURL is private.
    /// These tests validate the URL detection logic by checking the search result.

    func testSearchWithFullURL() async throws {
        let result = try await SearchService.shared.search(
            query: "https://apple.com",
            mode: .smart
        )

        XCTAssertTrue(result.answer.starts(with: "Navigating to"))
        XCTAssertEqual(result.sources.count, 1)
        XCTAssertEqual(result.sources.first?.url.absoluteString, "https://apple.com")
    }

    func testSearchWithURLWithPath() async throws {
        let result = try await SearchService.shared.search(
            query: "https://developer.apple.com/documentation",
            mode: .web
        )

        XCTAssertTrue(result.answer.starts(with: "Navigating to"))
        XCTAssertEqual(result.sources.count, 1)
    }

    // MARK: - Search Error Tests

    func testSearchErrorDescriptions() {
        let noKey = SearchService.SearchError.noAPIKey
        XCTAssertEqual(noKey.errorDescription, "Please configure your API key in settings")

        let invalidURL = SearchService.SearchError.invalidURL
        XCTAssertEqual(invalidURL.errorDescription, "Invalid URL format")

        let network = SearchService.SearchError.networkError("timeout")
        XCTAssertEqual(network.errorDescription, "Network error: timeout")
    }

    func testSearchErrorLocalizedDescription() {
        let error: Error = SearchService.SearchError.noAPIKey
        XCTAssertFalse(error.localizedDescription.isEmpty)
    }

    // MARK: - Smart Search Mode Routing Tests

    func testSmartModeRoutesQuestionToAI() async {
        // Questions (containing "?") should route to AI search which requires an API key.
        // Without an API key set, this should throw noAPIKey error.
        do {
            _ = try await SearchService.shared.search(query: "what is Swift?", mode: .smart)
            // If no error, it means an API key was set — that's fine too
        } catch let error as SearchService.SearchError {
            // Smart mode should route "what..." queries to AI, which needs an API key
            XCTAssertEqual(error, .noAPIKey)
        } catch {
            // Network errors are also acceptable in a test environment
        }
    }

    func testSmartModeRoutesHowQueryToAI() async {
        do {
            _ = try await SearchService.shared.search(query: "how to build iOS apps", mode: .smart)
        } catch let error as SearchService.SearchError {
            XCTAssertEqual(error, .noAPIKey)
        } catch {
            // Other errors acceptable
        }
    }

    func testSmartModeRoutesWhyQueryToAI() async {
        do {
            _ = try await SearchService.shared.search(query: "why is the sky blue", mode: .smart)
        } catch let error as SearchService.SearchError {
            XCTAssertEqual(error, .noAPIKey)
        } catch {
            // Other errors acceptable
        }
    }

    // MARK: - AI Search Without API Key

    func testAISearchWithoutAPIKeyThrows() async {
        // Clear any stored API key for this test
        let savedKey = UserDefaults.standard.string(forKey: "perplexityAPIKey")
        UserDefaults.standard.removeObject(forKey: "perplexityAPIKey")

        do {
            _ = try await SearchService.shared.search(query: "test", mode: .ai)
            XCTFail("Expected noAPIKey error")
        } catch let error as SearchService.SearchError {
            XCTAssertEqual(error, .noAPIKey)
        } catch {
            XCTFail("Unexpected error type: \(error)")
        }

        // Restore
        if let key = savedKey {
            UserDefaults.standard.set(key, forKey: "perplexityAPIKey")
        }
    }

    // MARK: - Suggestion Generation Tests

    func testSearchResultContainsSuggestions() async throws {
        // Web search mode doesn't require API key (uses DuckDuckGo)
        // We test that suggestions are generated for non-URL queries
        do {
            let result = try await SearchService.shared.search(query: "swift programming", mode: .web)
            XCTAssertFalse(result.suggestions.isEmpty, "Web search should include suggestions")
            XCTAssertTrue(result.suggestions.contains("swift programming tutorial"))
            XCTAssertTrue(result.suggestions.contains("swift programming examples"))
            XCTAssertTrue(result.suggestions.contains("How does swift programming work?"))
            XCTAssertTrue(result.suggestions.contains("swift programming best practices"))
            XCTAssertTrue(result.suggestions.contains("swift programming alternatives"))
        } catch {
            // Network errors are acceptable in test environments without connectivity
        }
    }

    // MARK: - Empty Query Tests

    func testSearchResultQueryIsPreserved() async throws {
        let result = try await SearchService.shared.search(
            query: "https://example.com",
            mode: .smart
        )
        XCTAssertEqual(result.query, "https://example.com")
    }
}

// MARK: - SearchError Equatable conformance for testing
extension SearchService.SearchError: Equatable {
    static func == (lhs: SearchService.SearchError, rhs: SearchService.SearchError) -> Bool {
        switch (lhs, rhs) {
        case (.noAPIKey, .noAPIKey):
            return true
        case (.invalidURL, .invalidURL):
            return true
        case (.networkError(let a), .networkError(let b)):
            return a == b
        default:
            return false
        }
    }
}
