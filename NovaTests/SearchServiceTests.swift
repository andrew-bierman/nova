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

    func testIPv4AndLocalhostAreTreatedAsURL() async throws {
        for (input, expected) in [
            ("192.168.1.1", "http://192.168.1.1"),
            ("localhost:8080/health", "http://localhost:8080/health"),
            ("http://example.com", "http://example.com")
        ] {
            let result = try await offlineSearch.search(query: input, mode: .smart)
            XCTAssertTrue(result.answer.starts(with: "Navigating to"), "Expected \(input) to navigate")
            XCTAssertEqual(result.sources.first?.url.absoluteString, expected)
        }
    }

    func testNonURLDotStringsAndFTPAreNotTreatedAsURL() async throws {
        for query in ["e.g.", "v1.2", "1.5", "foo..bar", ".example.com", "example.com.", "ftp://example.com"] {
            var requested = false
            let search = SearchService(loadAPIKey: { "" }) { request in
                requested = true
                let url = try XCTUnwrap(request.url)
                let response = try XCTUnwrap(HTTPURLResponse(
                    url: url, statusCode: 200, httpVersion: nil, headerFields: nil
                ))
                return (Data(#"{"AbstractText":"Web result"}"#.utf8), response)
            }
            let result = try await search.search(query: query, mode: .smart)
            XCTAssertTrue(requested, "Expected '\(query)' to trigger web search instead of URL navigation")
            XCTAssertEqual(result.answer, "Web result")
        }
    }

    private struct AddressTable: Decodable {
        struct Case: Decodable {
            let input: String
            let url: String?
        }
        let cases: [Case]
        let hostEndings: [String]
    }

    /// The table nova-shared.test.mjs also reads, so both classifiers agree.
    private func addressTable() throws -> AddressTable {
        let file = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "address-cases", withExtension: "json"))
        return try JSONDecoder().decode(AddressTable.self, from: Data(contentsOf: file))
    }

    /// Returns the address a search opens, or the host it asked instead.
    private func destination(of input: String, mode: SearchMode) async throws -> String {
        var provider: String?
        let search = SearchService(loadAPIKey: { "synthetic-key" }) { request in
            let url = try XCTUnwrap(request.url)
            provider = url.host
            let response = try XCTUnwrap(HTTPURLResponse(
                url: url, statusCode: 200, httpVersion: nil, headerFields: nil
            ))
            let body = url.host == "api.perplexity.ai"
                ? #"{"output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Answer"}]}]}"#
                : #"{"AbstractText":"Answer"}"#
            return (Data(body.utf8), response)
        }
        let result = try await search.search(query: input, mode: mode)
        if let provider { return provider }
        XCTAssertTrue(result.answer.starts(with: "Navigating to"))
        return try XCTUnwrap(result.sources.first).url.absoluteString
    }

    private let providers = ["api.perplexity.ai", "api.duckduckgo.com"]

    func testSmartModeOpensEveryAddressInTheSharedTableAndNothingElse() async throws {
        let table = try addressTable()
        for item in table.cases {
            let opened = try await destination(of: item.input, mode: .smart)
            if let url = item.url {
                XCTAssertEqual(opened, url, "for \(item.input)")
            } else {
                XCTAssertTrue(providers.contains(opened), "\(item.input) opened \(opened)")
            }
        }
        XCTAssertEqual(SearchService.hostEndings, Set(table.hostEndings))
        for ending in table.hostEndings {
            let opened = try await destination(of: "example.\(ending)", mode: .smart)
            XCTAssertEqual(opened, "https://example.\(ending)")
        }
    }

    func testAIAndWebModesOpenOnlyExplicitAddresses() async throws {
        for item in try addressTable().cases {
            let explicit = item.input.hasPrefix("http") ? item.url : nil
            for (mode, provider) in [(SearchMode.ai, providers[0]), (.web, providers[1])] {
                let opened = try await destination(of: item.input, mode: mode)
                XCTAssertEqual(opened, explicit ?? provider, "\(mode) mode for \(item.input)")
            }
        }
    }

    func testSmartModeMatchesQuestionWordsAsWholeWords() async throws {
        for term in ["howitzer", "whatsapp", "dominos", "island hotels"] {
            let opened = try await destination(of: term, mode: .smart)
            XCTAssertEqual(opened, "api.duckduckgo.com", "for \(term)")
        }
        for question in ["who owns github.com?", "how do magnets work", "what's a quark"] {
            let opened = try await destination(of: question, mode: .smart)
            XCTAssertEqual(opened, "api.perplexity.ai", "for \(question)")
        }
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
        XCTAssertEqual(
            SearchService.SearchError.invalidResponse.errorDescription,
            "Invalid response from server"
        )
        XCTAssertEqual(
            SearchService.SearchError.httpError(statusCode: 401).errorDescription,
            "Invalid API key (401 Unauthorized)"
        )
        XCTAssertEqual(
            SearchService.SearchError.httpError(statusCode: 403).errorDescription,
            "Access denied (403 Forbidden)"
        )
        XCTAssertEqual(
            SearchService.SearchError.httpError(statusCode: 429).errorDescription,
            "Rate limit exceeded — please try again later"
        )
        XCTAssertEqual(
            SearchService.SearchError.httpError(statusCode: 502).errorDescription,
            "Server error (502) — please try again later"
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

    func testSmartModeNormalizesWhitespaceAndCase() async {
        for query in ["  What is Swift", "\tHOW to test", "WHY does this work"] {
            do {
                _ = try await offlineSearch.search(query: query, mode: .smart)
                XCTFail("Expected noAPIKey error for '\(query)' in smart mode")
            } catch {
                XCTAssertEqual(error as? SearchService.SearchError, .noAPIKey)
            }
        }
    }

    // MARK: - Web Search Hardening Tests

    func testWebSearchSetsTimeoutAndRejectsHTTPAndNonHTTPResponses() async {
        let nonHTTP = SearchService(loadAPIKey: { "" }) { request in
            XCTAssertGreaterThan(request.timeoutInterval, 0)
            let url = try XCTUnwrap(request.url)
            return (Data(), URLResponse(url: url, mimeType: nil, expectedContentLength: 0, textEncodingName: nil))
        }
        do {
            _ = try await nonHTTP.search(query: "swift", mode: .web)
            XCTFail("Expected invalidResponse for non-HTTP response")
        } catch {
            XCTAssertEqual(error as? SearchService.SearchError, .invalidResponse)
        }

        for status in [401, 403, 429, 500] {
            let failing = SearchService(loadAPIKey: { "" }) { request in
                let url = try XCTUnwrap(request.url)
                let response = try XCTUnwrap(HTTPURLResponse(
                    url: url, statusCode: status, httpVersion: nil, headerFields: nil
                ))
                return (Data(), response)
            }
            do {
                _ = try await failing.search(query: "swift", mode: .web)
                XCTFail("Expected httpError for status \(status)")
            } catch {
                XCTAssertEqual(error as? SearchService.SearchError, .httpError(statusCode: status))
            }
        }
    }

    func testWebSearchFallbackOnMalformedJSON() async throws {
        let search = SearchService(loadAPIKey: { "" }) { request in
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(
                url: url, statusCode: 200, httpVersion: nil, headerFields: nil
            ))
            return (Data("not-json".utf8), response)
        }
        let result = try await search.search(query: "swift", mode: .web)
        XCTAssertTrue(result.answer.contains("Search for 'swift' completed"))
        XCTAssertEqual(result.sources.count, 2)
    }

    func testWebSearchEncodesReservedQueryCharactersWithoutInjection() async throws {
        for query in ["AT&T + C++ = 100%", "foo&format=xml"] {
            var capturedURL: URL?
            let search = SearchService(loadAPIKey: { "" }) { request in
                let url = try XCTUnwrap(request.url)
                capturedURL = url
                let response = try XCTUnwrap(HTTPURLResponse(
                    url: url, statusCode: 200, httpVersion: nil, headerFields: nil
                ))
                return (Data(#"{"AbstractText":"Encoded result"}"#.utf8), response)
            }

            let result = try await search.search(query: query, mode: .web)
            XCTAssertEqual(result.answer, "Encoded result")

            let url = try XCTUnwrap(capturedURL)
            let components = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false))
            let items = try XCTUnwrap(components.queryItems)
            XCTAssertEqual(items.count, 3)
            XCTAssertEqual(items.first(where: { $0.name == "q" })?.value, query)
            XCTAssertEqual(items.first(where: { $0.name == "format" })?.value, "json")
            XCTAssertEqual(items.first(where: { $0.name == "no_html" })?.value, "1")
            if query.contains("+") {
                XCTAssertTrue(components.percentEncodedQuery?.contains("%2B") == true)
            }
            if query.contains("&") {
                XCTAssertTrue(components.percentEncodedQuery?.contains("%26") == true)
            }
        }
    }

    func testEmailAddressesAreNotTreatedAsURLs() async throws {
        for email in ["user@example.com", "mailto:user@example.com", "@example.com", "@jay.bsky.social"] {
            var requested = false
            let search = SearchService(loadAPIKey: { "" }) { request in
                requested = true
                let url = try XCTUnwrap(request.url)
                let response = try XCTUnwrap(HTTPURLResponse(
                    url: url, statusCode: 200, httpVersion: nil, headerFields: nil
                ))
                return (Data(#"{"AbstractText":"Email search result"}"#.utf8), response)
            }
            let result = try await search.search(query: email, mode: .smart)
            XCTAssertTrue(requested, "Expected '\(email)' to stay on search instead of URL navigation")
            XCTAssertEqual(result.answer, "Email search result")
        }

        let profileResult = try await offlineSearch.search(query: "example.com/@nova", mode: .smart)
        XCTAssertTrue(profileResult.answer.starts(with: "Navigating to"))
        XCTAssertEqual(profileResult.sources.first?.url.absoluteString, "https://example.com/@nova")
    }

    func testWebSearchReturnsFallbackLinksWhenDuckDuckGoJSONIsEmpty() async throws {
        let query = "AT&T + C++"
        for payload in [#"{"AbstractText":"","RelatedTopics":[]}"#, #"{"AbstractText":"   \n","RelatedTopics":[]}"#] {
            let search = SearchService(loadAPIKey: { "" }) { request in
                let url = try XCTUnwrap(request.url)
                let response = try XCTUnwrap(HTTPURLResponse(
                    url: url, statusCode: 200, httpVersion: nil, headerFields: nil
                ))
                return (Data(payload.utf8), response)
            }
            let result = try await search.search(query: query, mode: .web)
            XCTAssertEqual(result.sources.count, 2)
            XCTAssertEqual(result.sources.map(\.title), ["Search on Google", "Search on DuckDuckGo"])
            for source in result.sources {
                let components = try XCTUnwrap(URLComponents(url: source.url, resolvingAgainstBaseURL: false))
                XCTAssertEqual(components.queryItems?.first(where: { $0.name == "q" })?.value, query)
            }
        }
    }

    // MARK: - Multi-Provider AI Search

    func testAISearchSupportsOpenAIProvider() async throws {
        let fixture = Data("""
        {"choices":[{"message":{"content":"OpenAI answer"}}]}
        """.utf8)
        let search = SearchService(loadConfig: {
            AIProviderConfig(provider: .openai, apiKey: "sk-openai-test", model: "gpt-4o-mini")
        }) { request in
            XCTAssertEqual(request.url?.absoluteString, "https://api.openai.com/v1/chat/completions")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer sk-openai-test")
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            return (fixture, response)
        }

        let result = try await search.search(query: "Explain Swift actors", mode: .ai)
        XCTAssertEqual(result.answer, "OpenAI answer")
        XCTAssertTrue(result.sources.isEmpty)
    }

    func testAISearchSupportsAnthropicProvider() async throws {
        let fixture = Data("""
        {"content":[{"type":"text","text":"Claude "},{"type":"tool_use","id":"1"},{"type":"text","text":"answer"}]}
        """.utf8)
        let search = SearchService(loadConfig: {
            AIProviderConfig(provider: .anthropic, apiKey: "sk-ant-test")
        }) { request in
            XCTAssertEqual(request.url?.absoluteString, "https://api.anthropic.com/v1/messages")
            XCTAssertEqual(request.value(forHTTPHeaderField: "x-api-key"), "sk-ant-test")
            XCTAssertEqual(request.value(forHTTPHeaderField: "anthropic-version"), "2023-06-01")
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            return (fixture, response)
        }

        let result = try await search.search(query: "Explain SwiftUI", mode: .ai)
        XCTAssertEqual(result.answer, "Claude answer")
    }

    func testAISearchSupportsGoogleGeminiAndFiltersGroundingSources() async throws {
        let fixture = Data("""
        {"candidates":[{"content":{"parts":[{"text":"Gemini answer"}]},"groundingMetadata":{"groundingChunks":[{"web":{"uri":"https://swift.org"}},{"web":{"uri":"javascript:alert(1)"}}]}}]}
        """.utf8)
        let search = SearchService(loadConfig: {
            AIProviderConfig(provider: .google, apiKey: "AIza-test")
        }) { request in
            XCTAssertEqual(
                request.url?.absoluteString,
                "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
            )
            XCTAssertEqual(request.value(forHTTPHeaderField: "x-goog-api-key"), "AIza-test")
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            return (fixture, response)
        }

        let result = try await search.search(query: "What is Swift 6?", mode: .ai)
        XCTAssertEqual(result.answer, "Gemini answer")
        XCTAssertEqual(result.sources.map(\.url.absoluteString), ["https://swift.org"])
    }

    func testAISearchSupportsOpenRouterAndCustomProviders() async throws {
        let fixture = Data("""
        {"choices":[{"message":{"content":"Custom answer"}}],"citations":["https://example.com/doc","file:///etc/passwd"]}
        """.utf8)
        let search = SearchService(loadConfig: {
            AIProviderConfig(
                provider: .custom,
                apiKey: "ollama",
                baseURL: "http://localhost:11434/v1/",
                model: "llama3.2"
            )
        }) { request in
            XCTAssertEqual(request.url?.absoluteString, "http://localhost:11434/v1/chat/completions")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer ollama")
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            return (fixture, response)
        }

        let result = try await search.search(query: "Hello", mode: .ai)
        XCTAssertEqual(result.answer, "Custom answer")
        XCTAssertEqual(result.sources.map(\.url.absoluteString), ["https://example.com/doc"])
    }

    func testAISearchRejectsInvalidCustomProviderConfiguration() async {
        let invalidURLSearch = SearchService(loadConfig: {
            AIProviderConfig(provider: .custom, apiKey: "k", baseURL: "javascript:alert(1)", model: "m")
        }) { _ in
            XCTFail("Must not send request for invalid base URL")
            throw URLError(.badURL)
        }
        do {
            _ = try await invalidURLSearch.search(query: "test", mode: .ai)
            XCTFail("Expected invalidConfiguration error")
        } catch let error as SearchService.SearchError {
            if case .invalidConfiguration = error {
                // Expected
            } else {
                XCTFail("Expected .invalidConfiguration, got \(error)")
            }
        } catch {
            XCTFail("Unexpected error: \(error)")
        }

        let missingModelSearch = SearchService(loadConfig: {
            AIProviderConfig(provider: .custom, apiKey: "k", baseURL: "http://localhost:11434/v1", model: "")
        }) { _ in
            XCTFail("Must not send request without custom model")
            throw URLError(.badURL)
        }
        do {
            _ = try await missingModelSearch.search(query: "test", mode: .ai)
            XCTFail("Expected invalidConfiguration error")
        } catch let error as SearchService.SearchError {
            if case .invalidConfiguration = error {
                // Expected
            } else {
                XCTFail("Expected .invalidConfiguration, got \(error)")
            }
        } catch {
            XCTFail("Unexpected error: \(error)")
        }
    }
}
