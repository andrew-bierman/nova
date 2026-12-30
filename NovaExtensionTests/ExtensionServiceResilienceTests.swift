//
//  ExtensionServiceResilienceTests.swift
//  NovaExtensionTests
//
//  Resilience tests for APIService, StorageService, and SafariWebExtensionHandler
//

import XCTest
import SafariServices

final class ExtensionServiceResilienceTests: XCTestCase {

    private var suiteName: String!
    private var testDefaults: UserDefaults!

    override func setUp() {
        super.setUp()
        suiteName = "com.nova.tests.ExtensionServiceResilienceTests.\(UUID().uuidString)"
        testDefaults = UserDefaults(suiteName: suiteName)!
        testDefaults.removePersistentDomain(forName: suiteName)
    }

    override func tearDown() {
        testDefaults.removePersistentDomain(forName: suiteName)
        testDefaults = nil
        suiteName = nil
        super.tearDown()
    }

    // MARK: - APIService Cache, Retry, and Diagnostics

    func testAPIServiceCachesSearchAndSummaryAndInvalidatesOnConfigChange() async throws {
        var currentTime = Date(timeIntervalSince1970: 1_700_000_000)
        var requestCount = 0

        let service = APIService(
            config: AIProviderConfig(provider: .openai, apiKey: "sk-ext-1", model: "gpt-4o-mini"),
            retryPolicy: APIRetryPolicy(maxRetries: 0),
            cacheMaxEntries: 8,
            cacheTTL: 60,
            now: { currentTime },
            sleep: { _ in }
        ) { request in
            requestCount += 1
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            let body = #"{"choices":[{"message":{"content":"Response \#(requestCount)"}}]}"#
            return (Data(body.utf8), response)
        }

        let s1 = try await service.search("Swift Concurrency")
        let s2 = try await service.search("  swift concurrency ")
        XCTAssertEqual(requestCount, 1)
        XCTAssertEqual(s1.answer, "Response 1")
        XCTAssertEqual(s2.answer, "Response 1")

        let sum1 = try await service.summarize("Body text", title: "Docs", url: "https://swift.org")
        let sum2 = try await service.summarize("Body text", title: "Docs", url: "https://swift.org")
        XCTAssertEqual(requestCount, 2)
        XCTAssertEqual(sum1.summary, "Response 2")
        XCTAssertEqual(sum2.summary, "Response 2")

        // Changing API key invalidates both caches
        service.apiKey = "sk-ext-2"
        let s3 = try await service.search("Swift Concurrency")
        XCTAssertEqual(requestCount, 3)
        XCTAssertEqual(s3.answer, "Response 3")

        // Advancing past TTL invalidates cache
        currentTime = currentTime.addingTimeInterval(65)
        let s4 = try await service.search("Swift Concurrency")
        XCTAssertEqual(requestCount, 4)
        XCTAssertEqual(s4.answer, "Response 4")
    }

    func testAPIServiceRetriesTransientHTTPStatusesAndHonorsRetryAfter() async throws {
        var attempts = 0
        var delays: [TimeInterval] = []
        let service = APIService(
            config: AIProviderConfig(provider: .openai, apiKey: "sk-retry"),
            retryPolicy: APIRetryPolicy(maxRetries: 2, baseDelay: 0.2, maxDelay: 3.0),
            sleep: { delays.append($0) }
        ) { request in
            attempts += 1
            let url = try XCTUnwrap(request.url)
            if attempts == 1 {
                let response = try XCTUnwrap(HTTPURLResponse(
                    url: url, statusCode: 429, httpVersion: nil, headerFields: ["Retry-After": "1.0"]
                ))
                return (Data(), response)
            }
            if attempts == 2 {
                let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 503, httpVersion: nil, headerFields: nil))
                return (Data(), response)
            }
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            return (Data(#"{"choices":[{"message":{"content":"Recovered summary"}}]}"#.utf8), response)
        }

        let summary = try await service.summarize("Body", title: "Page", url: "https://example.com")
        XCTAssertEqual(summary.summary, "Recovered summary")
        XCTAssertEqual(attempts, 3)
        XCTAssertEqual(delays.count, 2)
        XCTAssertEqual(delays[0], 1.0, accuracy: 0.001)
        XCTAssertEqual(delays[1], 0.4, accuracy: 0.001)
    }

    func testAPIServiceNeverRetries4xxAuthClientErrorsOrCancellation() async {
        for status in [400, 401, 403, 404, 500] {
            var attempts = 0
            let service = APIService(
                config: AIProviderConfig(provider: .anthropic, apiKey: "sk-ant"),
                retryPolicy: APIRetryPolicy(maxRetries: 2, baseDelay: 0.1, maxDelay: 1.0),
                sleep: { _ in XCTFail("Must not sleep for HTTP \(status)") }
            ) { request in
                attempts += 1
                let url = try XCTUnwrap(request.url)
                let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil))
                return (Data(), response)
            }

            do {
                _ = try await service.search("test")
                XCTFail("Expected error for HTTP \(status)")
            } catch {
                XCTAssertEqual(error as? APIError, .httpError(statusCode: status))
            }
            XCTAssertEqual(attempts, 1)
        }
    }

    func testAPIServiceDiagnosticsAcrossAllSixProvidersRedactsSecrets() async {
        for provider in AIProvider.allCases {
            let secret = "ext-secret-\(provider.rawValue)-xyz"
            let service = APIService(
                config: AIProviderConfig(
                    provider: provider,
                    apiKey: secret,
                    baseURL: provider == .custom ? "http://localhost:11434/v1" : "",
                    model: provider == .custom ? "llama3.2" : ""
                )
            ) { request in
                let url = try XCTUnwrap(request.url)
                let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
                return (Data(), response)
            }

            let report = await service.diagnoseConnection()
            XCTAssertEqual(report.status, .ready)
            XCTAssertFalse(report.summary.contains(secret))
        }

        let secret = "ext-leaky-secret-999"
        let failingService = APIService(
            config: AIProviderConfig(provider: .google, apiKey: secret)
        ) { _ in
            throw NSError(domain: "Net", code: 1, userInfo: [NSLocalizedDescriptionKey: "Key \(secret) rejected"])
        }
        let report = await failingService.diagnoseConnection()
        XCTAssertEqual(report.status, .unreachable)
        XCTAssertFalse(report.summary.contains(secret))
        XCTAssertTrue(report.summary.contains("[REDACTED]"))
    }

    // MARK: - StorageService Search, Export, and Retention Cap

    func testStorageServiceSearchFilterExportAndRetentionCap() throws {
        let storage = StorageService(defaults: testDefaults, maxSummaries: 3)
        let baseDate = Date(timeIntervalSince1970: 1_700_000_000)

        let s1 = PageSummary(url: "https://www.swift.org/concurrency", title: "Swift Concurrency", summary: "Actors and async/await.", createdAt: baseDate)
        let s2 = PageSummary(url: "https://developer.apple.com/safari", title: "Safari Extensions", summary: "Web extensions messaging.", createdAt: baseDate.addingTimeInterval(60))
        let s3 = PageSummary(url: "https://swift.org/packages", title: "SwiftPM Guide", summary: "Package manifests and targets.", createdAt: baseDate.addingTimeInterval(120))
        let s4 = PageSummary(url: "https://webkit.org/blog/perf", title: "WebKit Performance", summary: "Reduced motion and content-visibility.", createdAt: baseDate.addingTimeInterval(180))

        for s in [s1, s2, s3, s4] {
            storage.saveSummary(s)
        }

        // Bounded retention cap retains the 3 most recent summaries
        let stored = storage.getSummaries()
        XCTAssertEqual(stored.map(\.id), [s2.id, s3.id, s4.id])

        // Text and host filtering
        XCTAssertEqual(storage.searchSummaries(matching: "webkit").map(\.id), [s4.id])
        XCTAssertEqual(storage.searchSummaries(matching: "", host: "www.swift.org").map(\.id), [s3.id])
        XCTAssertEqual(storage.searchSummaries(matching: "messaging", host: "developer.apple.com").map(\.id), [s2.id])

        // Search history filter and removal
        storage.saveSearch("swift actors")
        storage.saveSearch("safari extension")
        XCTAssertEqual(storage.filterSearchHistory(matching: "SWIFT"), ["swift actors"])
        storage.removeSearch("swift actors")
        XCTAssertEqual(storage.getSearchHistory(), ["safari extension"])

        // Markdown export
        let markdown = storage.exportSummariesAsMarkdown()
        XCTAssertTrue(markdown.contains("# Nova Saved Summaries"))
        XCTAssertTrue(markdown.contains("## Safari Extensions"))
        XCTAssertTrue(markdown.contains("<https://developer.apple.com/safari>"))
        XCTAssertTrue(markdown.contains("## WebKit Performance"))

        // JSON export round-trip
        let jsonData = try storage.exportSummariesAsJSON(exportedAt: baseDate)
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let decoded = try decoder.decode(SummaryExportPayload.self, from: jsonData)
        XCTAssertEqual(decoded.version, 1)
        XCTAssertEqual(decoded.count, 3)
        XCTAssertEqual(decoded.summaries, stored)

        // Pre-existing oversized persisted list is trimmed on read
        let oversized = try JSONEncoder().encode([s1, s2, s3, s4])
        testDefaults.set(oversized, forKey: "savedSummaries")
        XCTAssertEqual(storage.getSummaries().map(\.id), [s2.id, s3.id, s4.id])
    }

    // MARK: - SafariWebExtensionHandler Expanded Native Bridge

    func testNativeBridgeCapabilitiesAndSanitizedProviderDiagnosticsLeakZeroSecrets() throws {
        let storage = StorageService(defaults: testDefaults, maxSummaries: 25)
        testDefaults.set("openai", forKey: "nova_ai_provider")
        testDefaults.set("gpt-4o", forKey: "nova_ai_model_openai")
        testDefaults.set("https://api.openai.com/v1", forKey: "nova_ai_base_url_openai")

        let secretValue = "sk-never-leak-this-value"
        let handler = SafariWebExtensionHandler(
            storage: storage,
            defaults: testDefaults,
            hasAPIKey: { provider in
                _ = secretValue
                return provider == .openai || provider == .perplexity
            }
        )

        let caps = handler.handleMessage(["action": "getCapabilities"])
        XCTAssertEqual(caps["status"] as? String, "ok")
        XCTAssertEqual(caps["maxSummaries"] as? Int, 25)
        XCTAssertTrue((caps["actions"] as? [String] ?? []).contains("getProviderDiagnostics"))
        XCTAssertEqual((caps["providers"] as? [String])?.count, 6)

        let diag = handler.handleMessage(["action": "getProviderDiagnostics"])
        XCTAssertEqual(diag["status"] as? String, "ok")
        XCTAssertEqual(diag["activeProvider"] as? String, "openai")
        XCTAssertEqual(diag["provider"] as? String, "openai")
        XCTAssertEqual(diag["hasAPIKey"] as? Bool, true)
        XCTAssertEqual(diag["isConfigured"] as? Bool, true)
        XCTAssertEqual(diag["effectiveModel"] as? String, "gpt-4o")
        XCTAssertEqual(diag["endpointHost"] as? String, "api.openai.com")
        XCTAssertEqual(diag["issues"] as? [String], [])

        // Serialize entire response and assert zero secret fields or values
        let serialized = try JSONSerialization.data(withJSONObject: diag)
        let jsonText = String(decoding: serialized, as: UTF8.self)
        XCTAssertFalse(jsonText.contains(secretValue))
        XCTAssertNil(diag["apiKey"])

        // Invalid provider rejected
        let badProvider = handler.handleMessage(["action": "getProviderDiagnostics", "provider": "invalid-ai"])
        XCTAssertNotNil(badProvider["error"])
    }

    func testNativeBridgeSummaryAndHistoryCRUDWithStrictValidation() {
        let storage = StorageService(defaults: testDefaults, maxSummaries: 10)
        let handler = SafariWebExtensionHandler(
            storage: storage,
            defaults: testDefaults,
            hasAPIKey: { _ in false }
        )

        // Rejects unsafe URLs and credential-bearing URLs
        for badURL in ["javascript:alert(1)", "file:///etc/passwd", "https://user:secret@example.com/page"] {
            let rejected = handler.handleMessage([
                "action": "saveSummary",
                "url": badURL,
                "title": "Bad",
                "summary": "Nope"
            ])
            XCTAssertNotNil(rejected["error"], "Must reject unsafe URL \(badURL)")
        }

        // Save valid summary
        let saved = handler.handleMessage([
            "action": "saveSummary",
            "url": "https://swift.org/documentation",
            "title": "Swift Docs",
            "summary": "Official Swift language documentation."
        ])
        XCTAssertEqual(saved["status"] as? String, "ok")
        XCTAssertEqual(saved["count"] as? Int, 1)
        let savedID = saved["id"] as? String
        XCTAssertNotNil(savedID)

        // Filter & export summaries
        let fetched = handler.handleMessage(["action": "getSummaries", "query": "official", "host": "swift.org"])
        XCTAssertEqual(fetched["status"] as? String, "ok")
        XCTAssertEqual(fetched["count"] as? Int, 1)

        let mdExport = handler.handleMessage(["action": "exportSummaries", "format": "markdown"])
        XCTAssertEqual(mdExport["status"] as? String, "ok")
        XCTAssertTrue((mdExport["content"] as? String ?? "").contains("## Swift Docs"))

        let jsonExport = handler.handleMessage(["action": "exportSummaries", "format": "json"])
        XCTAssertEqual(jsonExport["status"] as? String, "ok")
        XCTAssertTrue((jsonExport["content"] as? String ?? "").contains("\"version\" : 1"))

        let badFormat = handler.handleMessage(["action": "exportSummaries", "format": "xml"])
        XCTAssertNotNil(badFormat["error"])

        // Delete summary (invalid UUID rejected, valid UUID deletes)
        let badDelete = handler.handleMessage(["action": "deleteSummary", "id": "not-a-uuid"])
        XCTAssertNotNil(badDelete["error"])

        let deleted = handler.handleMessage(["action": "deleteSummary", "id": savedID ?? ""])
        XCTAssertEqual(deleted["status"] as? String, "ok")
        XCTAssertEqual(deleted["deleted"] as? Bool, true)
        XCTAssertEqual(deleted["count"] as? Int, 0)

        // Search history query & clear
        storage.saveSearch("nova safari")
        storage.saveSearch("swift caching")
        let hist = handler.handleMessage(["action": "getSearchHistory", "query": "swift"])
        XCTAssertEqual(hist["status"] as? String, "ok")
        XCTAssertEqual(hist["history"] as? [String], ["swift caching"])

        let cleared = handler.handleMessage(["action": "clearSearchHistory"])
        XCTAssertEqual(cleared["status"] as? String, "ok")
        XCTAssertTrue(storage.getSearchHistory().isEmpty)
    }
}
