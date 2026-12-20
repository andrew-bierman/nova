import XCTest
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import Nova

final class AgentSearchTests: XCTestCase {
    private let query = "What is synthetic search?"

    private func search(
        apiKey: String,
        send: @escaping (URLRequest) async throws -> (Data, URLResponse)
    ) async throws -> SearchResult {
        #if NOVA_EXTENSION_SEARCH_TEST
        return try await APIService(apiKey: apiKey, sendSearch: send).search(query)
        #else
        return try await SearchService(loadAPIKey: { apiKey }, send: send).search(query: query, mode: .ai)
        #endif
    }

    private func response(for request: URLRequest, status: Int) throws -> HTTPURLResponse {
        let url = try XCTUnwrap(request.url)
        return try XCTUnwrap(HTTPURLResponse(
            url: url, statusCode: status, httpVersion: nil, headerFields: nil
        ))
    }

    func testAgentRequestAndTypedOutput() async throws {
        let fixture = Data("""
        {"output":[
          {"type":"search_results","results":[{"id":1,"url":"https://one.example/a"},{"url":"/relative"}]},
          {"type":"message","role":"assistant","content":[
            {"type":"output_text","text":"Synthetic answer [1]"},
            {"type":"ignored","text":"Ignore me"}
          ]},
          {"type":"reasoning","content":"Ignore me"},
          {"type":"search_results","results":[{"id":2,"url":"https://two.example/b"}]},
          {"type":"message","role":"assistant","content":[{"type":"output_text","text":" [2]"}]}
        ]}
        """.utf8)

        let result = try await search(apiKey: "synthetic-key") { request in
            XCTAssertEqual(request.url?.absoluteString, "https://api.perplexity.ai/v1/agent")
            XCTAssertEqual(request.httpMethod, "POST")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer synthetic-key")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
            let body = try XCTUnwrap(request.httpBody)
            let parameters = try JSONDecoder().decode([String: String].self, from: body)
            XCTAssertEqual(parameters, ["effort": "fast", "input": self.query])
            return (fixture, try self.response(for: request, status: 200))
        }

        XCTAssertEqual(result.query, query)
        XCTAssertEqual(result.answer, "Synthetic answer [1] [2]")
        XCTAssertEqual(result.sources.map(\.url.absoluteString), ["https://one.example/a", "https://two.example/b"])
        XCTAssertEqual(result.sources.map(\.title), ["one.example", "two.example"])
        #if NOVA_EXTENSION_SEARCH_TEST
        XCTAssertTrue(result.suggestions.isEmpty)
        #else
        XCTAssertEqual(result.suggestions.first, "\(query) tutorial")
        #endif
    }

    func testRejectsMalformedOutput() async {
        let emptyOutputText = #"{"output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"   \n "}]}]}"#
        for body in ["{", #"{"output":[{"type":"reasoning"}]}"#, emptyOutputText] {
            do {
                _ = try await search(apiKey: "synthetic-key") { request in
                    (Data(body.utf8), try self.response(for: request, status: 200))
                }
                XCTFail("Expected an invalid response error")
            } catch {
                #if NOVA_EXTENSION_SEARCH_TEST
                XCTAssertEqual(error as? APIError, .invalidResponse)
                #else
                XCTAssertEqual(error as? SearchService.SearchError, .invalidResponse)
                #endif
            }
        }
    }

    func testRejectsNonSuccessStatus() async {
        for status in [401, 403, 429, 500, 503] {
            do {
                _ = try await search(apiKey: "synthetic-key") { request in
                    (Data(), try self.response(for: request, status: status))
                }
                XCTFail("Expected an HTTP error for status \(status)")
            } catch {
                #if NOVA_EXTENSION_SEARCH_TEST
                XCTAssertEqual(error as? APIError, .httpError(statusCode: status))
                #else
                XCTAssertEqual(error as? SearchService.SearchError, .httpError(statusCode: status))
                #endif
            }
        }
    }

    func testSetsRequestTimeoutInterval() async throws {
        let fixture = Data("""
        {"output":[{"type":"message","role":"assistant","content":[
          {"type":"output_text","text":"Timed response"}
        ]}]}
        """.utf8)

        _ = try await search(apiKey: "synthetic-key") { request in
            XCTAssertGreaterThan(request.timeoutInterval, 0)
            XCTAssertLessThanOrEqual(request.timeoutInterval, 60)
            return (fixture, try self.response(for: request, status: 200))
        }
    }

    func testMapsTimeoutToNetworkErrorAndPropagatesCancellation() async {
        do {
            _ = try await search(apiKey: "synthetic-key") { _ in
                throw URLError(.timedOut)
            }
            XCTFail("Expected network error for timeout")
        } catch {
            #if NOVA_EXTENSION_SEARCH_TEST
            XCTAssertEqual(error as? APIError, .networkError)
            #else
            guard case .networkError(let message) = error as? SearchService.SearchError else {
                return XCTFail("Expected SearchError.networkError, got \(error)")
            }
            XCTAssertFalse(message.isEmpty)
            #endif
        }

        do {
            _ = try await search(apiKey: "synthetic-key") { _ in
                throw CancellationError()
            }
            XCTFail("Expected CancellationError")
        } catch is CancellationError {
            // Expected
        } catch {
            XCTFail("Expected CancellationError, got \(error)")
        }
    }

    func testMissingKeyDoesNotSendRequest() async {
        do {
            _ = try await search(apiKey: "") { _ in
                XCTFail("Unexpected request")
                throw URLError(.notConnectedToInternet)
            }
            XCTFail("Expected a missing key error")
        } catch {
            #if NOVA_EXTENSION_SEARCH_TEST
            XCTAssertEqual(error as? APIError, .missingAPIKey)
            #else
            guard case .noAPIKey = error as? SearchService.SearchError else {
                return XCTFail("Expected missing API key, got \(error)")
            }
            #endif
        }
    }
}
