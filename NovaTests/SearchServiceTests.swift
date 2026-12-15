//
//  SearchServiceTests.swift
//  NovaTests
//
//  Unit tests for SearchService
//

import XCTest
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import Nova


final class SearchServiceTests: XCTestCase {

    private let offlineSearch = SearchService(loadAPIKey: { "" }) { _ in
        XCTFail("Unexpected request")
        throw URLError(.notConnectedToInternet)
    }

    // MARK: - URL Detection Tests

    /// URL inputs should be handled locally (no network call) by returning a navigation result.

    func testSearchWithFullURL() async throws {
        let result = try await offlineSearch.search(
            query: "https://apple.com",
            mode: .smart
        )

        XCTAssertTrue(result.answer.starts(with: "Navigating to"))
        XCTAssertEqual(result.sources.count, 1)
        XCTAssertEqual(result.sources.first?.url.absoluteString, "https://apple.com")
    }

    func testSearchWithURLWithPath() async throws {
        let result = try await offlineSearch.search(
            query: "https://developer.apple.com/documentation",
            mode: .web
        )

        XCTAssertTrue(result.answer.starts(with: "Navigating to"))
        XCTAssertEqual(result.sources.count, 1)
    }

    func testSearchResultQueryIsPreserved() async throws {
        let result = try await offlineSearch.search(
            query: "https://example.com",
            mode: .smart
        )
        XCTAssertEqual(result.query, "https://example.com")
    }

    func testBareWordIsNotTreatedAsURL() async throws {
        // "weather" should NOT be treated as URL navigation (issue #20)
        let search = SearchService(loadAPIKey: { "" }) { request in
            let url = try XCTUnwrap(request.url)
            XCTAssertEqual(url.host, "api.duckduckgo.com")
            XCTAssertEqual(request.httpMethod, "GET")
            let response = try XCTUnwrap(HTTPURLResponse(
                url: url, statusCode: 200, httpVersion: nil, headerFields: nil
            ))
            return (Data(#"{"AbstractText":"Synthetic web answer"}"#.utf8), response)
        }
        let result = try await search.search(query: "weather", mode: .smart)
        XCTAssertEqual(result.answer, "Synthetic web answer")
        XCTAssertFalse(
            result.answer.starts(with: "Navigating to"),
            "Bare word 'weather' should not be treated as a URL"
        )
    }

    func testDomainWithTLDIsTreatedAsURL() async throws {
        let result = try await offlineSearch.search(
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
        do {
            _ = try await offlineSearch.search(query: "test", mode: .ai)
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

    func testAISearchUsesLatestAPIKeyOnSameService() async throws {
        var apiKey = ""
        var authorizationHeaders: [String?] = []
        let fixture = Data("""
        {"output":[{"type":"message","role":"assistant","content":[
          {"type":"output_text","text":"Synthetic Agent answer"}
        ]}]}
        """.utf8)

        let search = SearchService(loadAPIKey: { apiKey }) { request in
            authorizationHeaders.append(request.value(forHTTPHeaderField: "Authorization"))
            let url = try XCTUnwrap(request.url)
            XCTAssertEqual(url.absoluteString, "https://api.perplexity.ai/v1/agent")
            XCTAssertEqual(request.httpMethod, "POST")
            let response = try XCTUnwrap(HTTPURLResponse(
                url: url, statusCode: 200, httpVersion: nil, headerFields: nil
            ))
            return (fixture, response)
        }

        do {
            _ = try await search.search(query: "what is Nova?", mode: .ai)
            XCTFail("Expected a missing API key error")
        } catch {
            guard case .noAPIKey = error as? SearchService.SearchError else {
                return XCTFail("Expected missing API key, got \(error)")
            }
            XCTAssertEqual(error.localizedDescription, "Please configure your API key in settings")
        }
        XCTAssertTrue(authorizationHeaders.isEmpty)

        apiKey = "synthetic-key-a"
        let aiResult = try await search.search(query: "what is Nova?", mode: .ai)
        XCTAssertEqual(authorizationHeaders, ["Bearer synthetic-key-a"])
        XCTAssertEqual(aiResult.answer, "Synthetic Agent answer")

        apiKey = "synthetic-key-b"
        let smartResult = try await search.search(query: "what is Swift?", mode: .smart)
        XCTAssertEqual(authorizationHeaders, ["Bearer synthetic-key-a", "Bearer synthetic-key-b"])
        XCTAssertEqual(smartResult.answer, "Synthetic Agent answer")
    }

    // MARK: - Smart Search Mode Routing Tests
    // Without an API key, queries that route to AI search must throw .noAPIKey.
    // This validates the routing logic without making network calls.

    func testSmartModeRoutesQuestionToAI() async {
        do {
            _ = try await offlineSearch.search(query: "what is Swift?", mode: .smart)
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
        do {
            _ = try await offlineSearch.search(query: "how to build iOS apps", mode: .smart)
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
        do {
            _ = try await offlineSearch.search(query: "why is the sky blue", mode: .smart)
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
