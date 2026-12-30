import XCTest
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import Nova

final class SearchServiceResilienceTests: XCTestCase {
    private func reply(_ request: URLRequest, status: Int = 200, headers: [String: String]? = nil, body: String = "") throws -> (Data, URLResponse) {
        let url = try XCTUnwrap(request.url)
        let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: headers))
        return (Data(body.utf8), response)
    }

    private let chatReply = #"{"choices":[{"message":{"content":"Synthetic answer"}}]}"#

    func testRepeatedSearchIsCachedUntilItExpiresOrASettingChanges() async throws {
        var clock = Date(timeIntervalSince1970: 1_700_000_000)
        var config = AIProviderConfig(provider: .openai, apiKey: "key-one")
        var requests = 0
        let service = SearchService(
            loadConfig: { config },
            send: { request in
                requests += 1
                return try self.reply(request, body: self.chatReply)
            },
            cache: ResponseCache(ttl: 60, now: { clock })
        )

        let first = try await service.search(query: "what is swift?", mode: .ai)
        let second = try await service.search(query: "what is swift?", mode: .ai)
        XCTAssertEqual(requests, 1)
        XCTAssertEqual(second.answer, first.answer)
        XCTAssertNotEqual(second.id, first.id, "History needs each result to be its own item")

        config.apiKey = "key-two"
        _ = try await service.search(query: "what is swift?", mode: .ai)
        XCTAssertEqual(requests, 2)

        config.model = "another-model"
        _ = try await service.search(query: "what is swift?", mode: .ai)
        XCTAssertEqual(requests, 3)

        clock += 61
        _ = try await service.search(query: "what is swift?", mode: .ai)
        XCTAssertEqual(requests, 4)
    }

    func testUnreadableAndFailedRepliesAreNotCached() async {
        for (status, body) in [(200, "not-json"), (401, "")] {
            var requests = 0
            let service = SearchService(
                loadConfig: { AIProviderConfig(provider: .openai, apiKey: "key") },
                send: { request in
                    requests += 1
                    return try self.reply(request, status: status, body: body)
                }
            )
            for _ in 0..<2 {
                do {
                    _ = try await service.search(query: "what?", mode: .ai)
                    XCTFail("Expected an error for status \(status)")
                } catch {}
            }
            XCTAssertEqual(requests, 2)
        }
    }

    func testCacheDropsTheOldestEntryWhenFull() {
        var clock = Date(timeIntervalSince1970: 1_700_000_000)
        let cache = ResponseCache(maxEntries: 2, ttl: 60, now: { clock })
        for key in ["a", "b", "c"] {
            cache.store(Data(key.utf8), for: [key])
            clock += 1
        }
        XCTAssertNil(cache.data(for: ["a"]))
        XCTAssertEqual(cache.data(for: ["b"]), Data("b".utf8))
        XCTAssertEqual(cache.data(for: ["c"]), Data("c".utf8))
    }

    func testTransientStatusesAreRetriedThenSucceed() async throws {
        for status in [429, 502, 503, 504] {
            var requests = 0
            var delays: [TimeInterval] = []
            let service = SearchService(
                loadConfig: { AIProviderConfig(provider: .openai, apiKey: "key") },
                send: { request in
                    requests += 1
                    return try self.reply(request, status: requests < 3 ? status : 200, body: self.chatReply)
                },
                sleep: { delays.append($0) }
            )
            let result = try await service.search(query: "what?", mode: .ai)
            XCTAssertEqual(result.answer, "Synthetic answer")
            XCTAssertEqual(delays, [0.25, 0.5])
        }
    }

    func testRetriesStopAtTheLimitAndSkipOtherErrors() async {
        for (status, expected) in [(503, 3), (400, 1), (401, 1), (500, 1)] {
            var requests = 0
            let service = SearchService(
                loadConfig: { AIProviderConfig(provider: .openai, apiKey: "key") },
                send: { request in
                    requests += 1
                    return try self.reply(request, status: status)
                },
                sleep: { _ in }
            )
            do {
                _ = try await service.search(query: "what?", mode: .ai)
                XCTFail("Expected an error for status \(status)")
            } catch {
                XCTAssertEqual(error as? SearchService.SearchError, .httpError(statusCode: status))
            }
            XCTAssertEqual(requests, expected, "status \(status)")
        }
    }

    func testRetryAfterHeaderIsHonoredAndCapped() throws {
        let now = Date(timeIntervalSince1970: 1_700_000_000) // Tue, 14 Nov 2023 22:13:20 GMT
        let url = try XCTUnwrap(URL(string: "https://example.invalid"))
        for (header, expected) in [("2", 2.0), ("120", 5.0), ("-3", 0.0), ("Tue, 14 Nov 2023 22:13:23 GMT", 3.0), ("soon", 0.25)] {
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 429, httpVersion: nil, headerFields: ["Retry-After": header]))
            XCTAssertEqual(SearchService.retryDelay(for: response, attempt: 0, now: now), expected, accuracy: 0.001, header)
        }
    }

    func testCacheReclaimsExpiredEntriesBeforeEvictingLiveOnes() {
        var clock = Date(timeIntervalSince1970: 1_700_000_000)
        let cache = ResponseCache(maxEntries: 2, ttl: 60, now: { clock })
        cache.store(Data("stale".utf8), for: ["stale"])
        clock += 50
        cache.store(Data("live".utf8), for: ["live"])
        clock += 20 // "stale" is now expired (70s > 60s), "live" still has 40s remaining
        cache.store(Data("fresh".utf8), for: ["fresh"])

        XCTAssertNil(cache.data(for: ["stale"]))
        XCTAssertEqual(cache.data(for: ["live"]), Data("live".utf8))
        XCTAssertEqual(cache.data(for: ["fresh"]), Data("fresh".utf8))
    }

    func testGeminiResponseSkipsThoughtPartsAndDeduplicatesGroundingSources() async throws {
        let body = """
        {"candidates":[{"content":{"parts":[{"text":"internal reasoning","thought":true},{"text":"Visible answer"}]},"groundingMetadata":{"groundingChunks":[{"web":{"uri":"https://swift.org"}},{"web":{"uri":"https://swift.org"}},{"web":{"uri":"https://example.com"}}]}}]}
        """
        let service = SearchService(
            loadConfig: { AIProviderConfig(provider: .google, apiKey: "AIza-test") },
            send: { request in try self.reply(request, body: body) }
        )
        let result = try await service.search(query: "what is swift?", mode: .ai)
        XCTAssertEqual(result.answer, "Visible answer")
        XCTAssertEqual(result.sources.map(\.url.absoluteString), ["https://swift.org", "https://example.com"])
    }
}
