//
//  APIServiceTests.swift
//  NovaExtensionTests
//
//  Unit tests for APIService and APIError
//

import XCTest


final class APIServiceTests: XCTestCase {

    // MARK: - APIError Tests

    func testAPIErrorDescriptions() {
        XCTAssertEqual(
            APIError.missingAPIKey.errorDescription,
            "Please set your Perplexity API key in settings"
        )
        XCTAssertEqual(
            APIError.invalidResponse.errorDescription,
            "Invalid response from server"
        )
        XCTAssertEqual(
            APIError.networkError.errorDescription,
            "Network connection error"
        )
        XCTAssertEqual(
            APIError.httpError(statusCode: 401).errorDescription,
            "Invalid API key (401 Unauthorized)"
        )
        XCTAssertEqual(
            APIError.httpError(statusCode: 403).errorDescription,
            "Access denied (403 Forbidden)"
        )
        XCTAssertEqual(
            APIError.httpError(statusCode: 429).errorDescription,
            "Rate limit exceeded — please try again later"
        )
        XCTAssertEqual(
            APIError.httpError(statusCode: 503).errorDescription,
            "Server error (503) — please try again later"
        )
        XCTAssertEqual(
            APIError.httpError(statusCode: 418).errorDescription,
            "Request failed with status code 418"
        )
    }

    func testAPIErrorConformsToLocalizedError() {
        let error: LocalizedError = APIError.missingAPIKey
        XCTAssertNotNil(error.errorDescription)
    }

    func testAPIErrorAsGenericError() {
        let error: Error = APIError.missingAPIKey
        XCTAssertFalse(error.localizedDescription.isEmpty)
    }

    // MARK: - Search Without API Key

    func testSearchWithoutAPIKeyThrowsMissingAPIKey() async {
        let service = APIService(apiKey: "") { _ in
            XCTFail("Must not send a request without an API key")
            throw URLError(.badURL)
        }

        do {
            _ = try await service.search("test query")
            XCTFail("Expected missingAPIKey error")
        } catch let error as APIError {
            switch error {
            case .missingAPIKey:
                break // Expected
            default:
                XCTFail("Expected .missingAPIKey, got \(error)")
            }
        } catch {
            XCTFail("Expected APIError.missingAPIKey, got \(type(of: error)): \(error)")
        }
    }

    func testSummarizeWithoutAPIKeyThrowsMissingAPIKey() async {
        let service = APIService(apiKey: "") { _ in
            XCTFail("Must not send a request without an API key")
            throw URLError(.badURL)
        }

        do {
            _ = try await service.summarize("content", title: "title", url: "https://example.com")
            XCTFail("Expected missingAPIKey error")
        } catch let error as APIError {
            switch error {
            case .missingAPIKey:
                break // Expected
            default:
                XCTFail("Expected .missingAPIKey, got \(error)")
            }
        } catch {
            XCTFail("Expected APIError.missingAPIKey, got \(type(of: error)): \(error)")
        }
    }

    // MARK: - Summarize Transport Tests

    func testSummarizeUsesInjectedTransportAndAccepts2xx() async throws {
        let fixture = Data("""
        {"choices":[{"message":{"content":"Concise page summary"}}]}
        """.utf8)
        let service = APIService(apiKey: "synthetic-key") { request in
            XCTAssertEqual(request.url?.absoluteString, "https://api.perplexity.ai/chat/completions")
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertGreaterThan(request.timeoutInterval, 0)
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer synthetic-key")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(
                url: url, statusCode: 201, httpVersion: nil, headerFields: nil
            ))
            return (fixture, response)
        }

        let summary = try await service.summarize("Body", title: "Example", url: "https://example.com")
        XCTAssertEqual(summary.url, "https://example.com")
        XCTAssertEqual(summary.title, "Example")
        XCTAssertEqual(summary.summary, "Concise page summary")
    }

    func testSummarizeRejectsHTTPStatusCodes() async {
        for status in [401, 403, 429, 500] {
            let service = APIService(apiKey: "synthetic-key") { request in
                let url = try XCTUnwrap(request.url)
                let response = try XCTUnwrap(HTTPURLResponse(
                    url: url, statusCode: status, httpVersion: nil, headerFields: nil
                ))
                return (Data(), response)
            }
            do {
                _ = try await service.summarize("Body", title: "Example", url: "https://example.com")
                XCTFail("Expected httpError for status \(status)")
            } catch {
                XCTAssertEqual(error as? APIError, .httpError(statusCode: status))
            }
        }
    }

    func testSummarizeRejectsMalformedJSONAndEmptyContent() async {
        let payloads = [
            "{",
            "{}",
            #"{"choices":[]}"#,
            #"{"choices":[{"message":{}}]}"#,
            #"{"choices":[{"message":{"content":"   \n"}}]}"#
        ]
        for payload in payloads {
            let service = APIService(apiKey: "synthetic-key") { request in
                let url = try XCTUnwrap(request.url)
                let response = try XCTUnwrap(HTTPURLResponse(
                    url: url, statusCode: 200, httpVersion: nil, headerFields: nil
                ))
                return (Data(payload.utf8), response)
            }
            do {
                _ = try await service.summarize("Body", title: "Example", url: "https://example.com")
                XCTFail("Expected invalidResponse for payload \(payload)")
            } catch {
                XCTAssertEqual(error as? APIError, .invalidResponse)
            }
        }
    }

    func testSummarizeMapsTimeoutAndPropagatesCancellation() async {
        let timeoutService = APIService(apiKey: "synthetic-key") { _ in
            throw URLError(.timedOut)
        }
        do {
            _ = try await timeoutService.summarize("Body", title: "Example", url: "https://example.com")
            XCTFail("Expected networkError")
        } catch {
            XCTAssertEqual(error as? APIError, .networkError)
        }

        let cancelledService = APIService(apiKey: "synthetic-key") { _ in
            throw CancellationError()
        }
        do {
            _ = try await cancelledService.summarize("Body", title: "Example", url: "https://example.com")
            XCTFail("Expected CancellationError")
        } catch is CancellationError {
            // Expected
        } catch {
            XCTFail("Expected CancellationError, got \(error)")
        }

        let urlCancelledService = APIService(apiKey: "synthetic-key") { _ in
            throw URLError(.cancelled)
        }
        do {
            _ = try await urlCancelledService.summarize("Body", title: "Example", url: "https://example.com")
            XCTFail("Expected URLError(.cancelled)")
        } catch let urlError as URLError {
            XCTAssertEqual(urlError.code, .cancelled)
        } catch {
            XCTFail("Expected URLError(.cancelled), got \(error)")
        }
    }

    // MARK: - Legacy Key Migration

    func testLegacyKeyIsRemovedOnlyAfterSuccessfulSave() throws {
        let suite = "com.nova.tests.APIServiceTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set("synthetic-key", forKey: "perplexityAPIKey")

        XCTAssertEqual(APIService.migrateLegacyKey(from: defaults) { _ in false }, "synthetic-key")
        XCTAssertEqual(defaults.string(forKey: "perplexityAPIKey"), "synthetic-key")

        var saved: [String] = []
        XCTAssertEqual(APIService.migrateLegacyKey(from: defaults) { saved.append($0); return true }, "synthetic-key")
        XCTAssertEqual(saved, ["synthetic-key"])
        XCTAssertNil(defaults.string(forKey: "perplexityAPIKey"))

        XCTAssertNil(APIService.migrateLegacyKey(from: defaults) { _ in true })
    }

    func testSavingNewKeyDiscardsUnmigratedLegacyKey() throws {
        let suite = "com.nova.tests.APIServiceTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set("synthetic-old", forKey: "perplexityAPIKey")

        APIService.storeKey("synthetic-new", legacyDefaults: defaults) { _ in false }
        XCTAssertEqual(defaults.string(forKey: "perplexityAPIKey"), "synthetic-old")

        APIService.storeKey("synthetic-new", legacyDefaults: defaults) { $0 == "synthetic-new" }
        XCTAssertNil(defaults.string(forKey: "perplexityAPIKey"))
    }

    // MARK: - Multi-Provider Tests

    func testMultiProviderSearchAndSummarize() async throws {
        let openAIFixture = Data("""
        {"choices":[{"message":{"content":"OpenAI summary"}}]}
        """.utf8)
        let openAIService = APIService(
            config: AIProviderConfig(provider: .openai, apiKey: "sk-openai", model: "gpt-4o-mini")
        ) { request in
            XCTAssertEqual(request.url?.absoluteString, "https://api.openai.com/v1/chat/completions")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer sk-openai")
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            return (openAIFixture, response)
        }
        let summary = try await openAIService.summarize("Body", title: "Example", url: "https://example.com")
        XCTAssertEqual(summary.summary, "OpenAI summary")

        let anthropicFixture = Data("""
        {"content":[{"type":"text","text":"Anthropic search"}]}
        """.utf8)
        let anthropicService = APIService(
            config: AIProviderConfig(provider: .anthropic, apiKey: "sk-ant")
        ) { request in
            XCTAssertEqual(request.url?.absoluteString, "https://api.anthropic.com/v1/messages")
            XCTAssertEqual(request.value(forHTTPHeaderField: "x-api-key"), "sk-ant")
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            return (anthropicFixture, response)
        }
        let searchResult = try await anthropicService.search("What is Swift?")
        XCTAssertEqual(searchResult.answer, "Anthropic search")
    }

    func testCustomProviderRejectsInvalidBaseURLAndMissingModel() async {
        let badURLService = APIService(
            config: AIProviderConfig(provider: .custom, apiKey: "k", baseURL: "ftp://bad.example", model: "m")
        ) { _ in
            XCTFail("Must not send request for invalid base URL")
            throw URLError(.badURL)
        }
        do {
            _ = try await badURLService.search("Hello")
            XCTFail("Expected invalidConfiguration")
        } catch let error as APIError {
            if case .invalidConfiguration = error {
                // Expected
            } else {
                XCTFail("Expected .invalidConfiguration, got \(error)")
            }
        } catch {
            XCTFail("Unexpected error: \(error)")
        }

        let missingModelService = APIService(
            config: AIProviderConfig(provider: .custom, apiKey: "k", baseURL: "http://localhost:11434/v1", model: "")
        ) { _ in
            XCTFail("Must not send request without model")
            throw URLError(.badURL)
        }
        do {
            _ = try await missingModelService.summarize("Body", title: "T", url: "https://example.com")
            XCTFail("Expected invalidConfiguration")
        } catch let error as APIError {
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
