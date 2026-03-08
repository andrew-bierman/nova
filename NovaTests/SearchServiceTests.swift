//
//  SearchServiceTests.swift
//  NovaTests
//
//  Unit tests for SearchService
//

import XCTest
@testable import Nova


final class SearchServiceTests: XCTestCase {

    private let apiKeyName = "nova_api_key"

    override func setUp() {
        super.setUp()
        // Ensure no API key is set so AI-mode tests get predictable errors
        UserDefaults.standard.removeObject(forKey: apiKeyName)
    }

    override func tearDown() {
        UserDefaults.standard.removeObject(forKey: apiKeyName)
        super.tearDown()
    }

    // MARK: - URL Detection Tests

    /// URL inputs should be handled locally (no network call) by returning a navigation result.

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

    func testSearchResultQueryIsPreserved() async throws {
        let result = try await SearchService.shared.search(
            query: "https://example.com",
            mode: .smart
        )
        XCTAssertEqual(result.query, "https://example.com")
    }

    func testBareWordIsNotTreatedAsURL() async throws {
        // "weather" should NOT be treated as URL navigation (issue #20)
        let result = try await SearchService.shared.search(
            query: "weather",
            mode: .smart
        )
        XCTAssertFalse(
            result.answer.starts(with: "Navigating to"),
            "Bare word 'weather' should not be treated as a URL"
        )
    }

    func testDomainWithTLDIsTreatedAsURL() async throws {
        let result = try await SearchService.shared.search(
            query: "example.com",
            mode: .smart
        )
        XCTAssertTrue(result.answer.starts(with: "Navigating to"))
        XCTAssertEqual(result.sources.first?.url.absoluteString, "https://example.com")
    }

    // MARK: - Search Error Tests

    func testSearchErrorDescriptions() {
        XCTAssertEqual(
            SearchService.SearchError.noAPIKey.errorDescription,
            "Please configure your API key in settings"
        )
        XCTAssertEqual(
            SearchService.SearchError.invalidURL.errorDescription,
            "Invalid URL format"
        )
        XCTAssertEqual(
            SearchService.SearchError.networkError("timeout").errorDescription,
            "Network error: timeout"
        )
    }

    func testSearchErrorLocalizedDescription() {
        let error: Error = SearchService.SearchError.noAPIKey
        XCTAssertFalse(error.localizedDescription.isEmpty)
    }

    // MARK: - AI Search Without API Key

    func testAISearchWithoutAPIKeyThrows() async {
        UserDefaults.standard.removeObject(forKey: apiKeyName)

        do {
            _ = try await SearchService.shared.search(query: "test", mode: .ai)
            XCTFail("Expected noAPIKey error")
        } catch let error as SearchService.SearchError {
            switch error {
            case .noAPIKey:
                break // Expected
            default:
                XCTFail("Expected .noAPIKey, got \(error)")
            }
        } catch {
            XCTFail("Unexpected error type: \(error)")
        }
    }

    // MARK: - Smart Search Mode Routing Tests
    // Without an API key, queries that route to AI search must throw .noAPIKey.
    // This validates the routing logic without making network calls.

    func testSmartModeRoutesQuestionToAI() async {
        UserDefaults.standard.removeObject(forKey: apiKeyName)

        do {
            _ = try await SearchService.shared.search(query: "what is Swift?", mode: .smart)
            XCTFail("Expected noAPIKey error for question query in smart mode")
        } catch let error as SearchService.SearchError {
            switch error {
            case .noAPIKey:
                break // Correct: question was routed to AI
            default:
                XCTFail("Expected .noAPIKey, got \(error)")
            }
        } catch {
            XCTFail("Unexpected error type: \(error)")
        }
    }

    func testSmartModeRoutesHowQueryToAI() async {
        UserDefaults.standard.removeObject(forKey: apiKeyName)

        do {
            _ = try await SearchService.shared.search(query: "how to build iOS apps", mode: .smart)
            XCTFail("Expected noAPIKey error for 'how' query in smart mode")
        } catch let error as SearchService.SearchError {
            switch error {
            case .noAPIKey:
                break
            default:
                XCTFail("Expected .noAPIKey, got \(error)")
            }
        } catch {
            XCTFail("Unexpected error type: \(error)")
        }
    }

    func testSmartModeRoutesWhyQueryToAI() async {
        UserDefaults.standard.removeObject(forKey: apiKeyName)

        do {
            _ = try await SearchService.shared.search(query: "why is the sky blue", mode: .smart)
            XCTFail("Expected noAPIKey error for 'why' query in smart mode")
        } catch let error as SearchService.SearchError {
            switch error {
            case .noAPIKey:
                break
            default:
                XCTFail("Expected .noAPIKey, got \(error)")
            }
        } catch {
            XCTFail("Unexpected error type: \(error)")
        }
    }
}
