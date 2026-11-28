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
        for body in ["{", #"{"output":[{"type":"reasoning"}]}"#] {
            do {
                _ = try await search(apiKey: "synthetic-key") { request in
                    (Data(body.utf8), try self.response(for: request, status: 200))
                }
                XCTFail("Expected an invalid response error")
            } catch {
                #if NOVA_EXTENSION_SEARCH_TEST
                XCTAssertEqual(error as? APIError, .invalidResponse)
                #else
                XCTAssertEqual(error.localizedDescription, "Network error: Invalid response format")
                #endif
            }
        }
    }

    func testRejectsNonSuccessStatus() async {
        do {
            _ = try await search(apiKey: "synthetic-key") { request in
                (Data(), try self.response(for: request, status: 429))
            }
            XCTFail("Expected an HTTP error")
        } catch {
            #if NOVA_EXTENSION_SEARCH_TEST
            XCTAssertEqual(error as? APIError, .invalidResponse)
            #else
            guard case .httpError(statusCode: 429) = error as? SearchService.SearchError else {
                return XCTFail("Expected HTTP 429, got \(error)")
            }
            #endif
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
