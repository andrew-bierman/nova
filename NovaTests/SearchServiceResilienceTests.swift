//
//  SearchServiceResilienceTests.swift
//  NovaTests
//
//  Resilience tests for SearchService caching, retry/backoff, validation, and diagnostics
//

import XCTest
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import Nova

final class SearchServiceResilienceTests: XCTestCase {

    // MARK: - ResponseCache Tests

    func testResponseCacheEnforcesBoundedLRUEvictionAndTTLExpiration() {
        var currentTime = Date(timeIntervalSince1970: 1_700_000_000)
        let cache = ResponseCache<String, String>(maxEntries: 2, ttl: 60, now: { currentTime })

        cache.setValue("v1", forKey: "k1")
        cache.setValue("v2", forKey: "k2")
        XCTAssertEqual(cache.count, 2)

        // Touch k1 so k2 becomes least-recently-used
        XCTAssertEqual(cache.value(forKey: "k1"), "v1")
        cache.setValue("v3", forKey: "k3")

        XCTAssertEqual(cache.count, 2)
        XCTAssertEqual(cache.value(forKey: "k1"), "v1")
        XCTAssertNil(cache.value(forKey: "k2"))
        XCTAssertEqual(cache.value(forKey: "k3"), "v3")

        // Advance past TTL -> entries expire cleanly
        currentTime = currentTime.addingTimeInterval(61)
        XCTAssertNil(cache.value(forKey: "k1"))
        XCTAssertEqual(cache.count, 0)
    }

    func testResponseCacheIsThreadSafeUnderConcurrentAccess() {
        let cache = ResponseCache<Int, Int>(maxEntries: 32, ttl: 300)
        DispatchQueue.concurrentPerform(iterations: 200) { index in
            cache.setValue(index, forKey: index % 40)
            _ = cache.value(forKey: (index + 7) % 40)
            if index % 50 == 0 {
                cache.invalidateIfNamespaceChanged("ns-\(index / 50)")
            }
        }
        XCTAssertLessThanOrEqual(cache.count, 32)
    }

    // MARK: - SearchService Caching & Invalidation Tests

    func testAISearchCachesNormalizedQueriesAndInvalidatesOnProviderOrKeyUpdate() async throws {
        var currentTime = Date(timeIntervalSince1970: 1_700_000_000)
        var activeConfig = AIProviderConfig(provider: .openai, apiKey: "sk-key-1", model: "gpt-4o-mini")
        var requestCount = 0

        let service = SearchService(
            loadConfig: { activeConfig },
            retryPolicy: HTTPRetryPolicy(maxRetries: 0),
            cacheMaxEntries: 16,
            cacheTTL: 120,
            now: { currentTime },
            sleep: { _ in }
        ) { request in
            requestCount += 1
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            let body = #"{"choices":[{"message":{"content":"Answer \#(requestCount)"}}]}"#
            return (Data(body.utf8), response)
        }

        let first = try await service.search(query: "What is Swift?", mode: .ai)
        let second = try await service.search(query: "  what is swift?  ", mode: .ai)
        XCTAssertEqual(requestCount, 1)
        XCTAssertEqual(first.answer, "Answer 1")
        XCTAssertEqual(second.answer, "Answer 1")
        XCTAssertEqual(service.cachedAIResultCount, 1)

        // Updating the API key invalidates the cache automatically
        activeConfig.apiKey = "sk-key-2"
        let afterKeyChange = try await service.search(query: "What is Swift?", mode: .ai)
        XCTAssertEqual(requestCount, 2)
        XCTAssertEqual(afterKeyChange.answer, "Answer 2")

        // Switching provider invalidates the cache automatically
        activeConfig = AIProviderConfig(provider: .openrouter, apiKey: "sk-key-2", model: "openai/gpt-4o-mini")
        let afterProviderChange = try await service.search(query: "What is Swift?", mode: .ai)
        XCTAssertEqual(requestCount, 3)
        XCTAssertEqual(afterProviderChange.answer, "Answer 3")

        // Advancing clock past TTL invalidates the cached entry
        currentTime = currentTime.addingTimeInterval(125)
        let afterExpiry = try await service.search(query: "What is Swift?", mode: .ai)
        XCTAssertEqual(requestCount, 4)
        XCTAssertEqual(afterExpiry.answer, "Answer 4")

        // Explicit invalidation forces a fresh fetch
        service.invalidateCache()
        XCTAssertEqual(service.cachedAIResultCount, 0)
        _ = try await service.search(query: "What is Swift?", mode: .ai)
        XCTAssertEqual(requestCount, 5)
    }

    func testWebSearchCachesAndDoesNotCacheErrors() async throws {
        var requestCount = 0
        var shouldFail = true

        let service = SearchService(
            loadConfig: { AIProviderConfig() },
            retryPolicy: HTTPRetryPolicy(maxRetries: 0),
            sleep: { _ in }
        ) { request in
            requestCount += 1
            let url = try XCTUnwrap(request.url)
            if shouldFail {
                let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 500, httpVersion: nil, headerFields: nil))
                return (Data(), response)
            }
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            return (Data(#"{"AbstractText":"Cached web answer"}"#.utf8), response)
        }

        do {
            _ = try await service.search(query: "swift", mode: .web)
            XCTFail("Expected HTTP 500 error")
        } catch {
            XCTAssertEqual(error as? SearchService.SearchError, .httpError(statusCode: 500))
        }
        XCTAssertEqual(service.cachedWebResultCount, 0)

        shouldFail = false
        let firstSuccess = try await service.search(query: "swift", mode: .web)
        let secondSuccess = try await service.search(query: "SWIFT", mode: .web)
        XCTAssertEqual(firstSuccess.answer, "Cached web answer")
        XCTAssertEqual(secondSuccess.answer, "Cached web answer")
        XCTAssertEqual(requestCount, 2)
        XCTAssertEqual(service.cachedWebResultCount, 1)
    }

    // MARK: - Bounded Retry / Backoff Tests

    func testRetryPolicyHonorsRetryAfterSecondsHTTPDateAndCap() throws {
        let baseNow = Date(timeIntervalSince1970: 1_700_000_000)
        let policy = HTTPRetryPolicy(maxRetries: 3, baseDelay: 0.5, maxDelay: 4.0)
        let url = try XCTUnwrap(URL(string: "https://api.openai.com/v1/chat/completions"))

        // Delta-seconds header
        let secondsResponse = try XCTUnwrap(HTTPURLResponse(
            url: url, statusCode: 429, httpVersion: nil, headerFields: ["Retry-After": "1.5"]
        ))
        XCTAssertEqual(policy.retryDelay(for: secondsResponse, attempt: 0, now: baseNow), 1.5, accuracy: 0.001)

        // Delta-seconds capped at maxDelay
        let largeSecondsResponse = try XCTUnwrap(HTTPURLResponse(
            url: url, statusCode: 429, httpVersion: nil, headerFields: ["Retry-After": "120"]
        ))
        XCTAssertEqual(policy.retryDelay(for: largeSecondsResponse, attempt: 0, now: baseNow), 4.0, accuracy: 0.001)

        // HTTP-date header (3 seconds in the future)
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        let futureHeader = formatter.string(from: baseNow.addingTimeInterval(3))
        let dateResponse = try XCTUnwrap(HTTPURLResponse(
            url: url, statusCode: 503, httpVersion: nil, headerFields: ["Retry-After": futureHeader]
        ))
        XCTAssertEqual(policy.retryDelay(for: dateResponse, attempt: 0, now: baseNow), 3.0, accuracy: 0.5)

        // Missing Retry-After falls back to exponential backoff
        let plainResponse = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 502, httpVersion: nil, headerFields: nil))
        XCTAssertEqual(policy.retryDelay(for: plainResponse, attempt: 0, now: baseNow), 0.5, accuracy: 0.001)
        XCTAssertEqual(policy.retryDelay(for: plainResponse, attempt: 1, now: baseNow), 1.0, accuracy: 0.001)
        XCTAssertEqual(policy.retryDelay(for: plainResponse, attempt: 2, now: baseNow), 2.0, accuracy: 0.001)
    }

    func testTransientStatuses429_502_503_504RetryAndRecoverWithBackoff() async throws {
        for status in [429, 502, 503, 504] {
            var attempts = 0
            var recordedDelays: [TimeInterval] = []
            let service = SearchService(
                loadConfig: { AIProviderConfig(provider: .openai, apiKey: "sk-retry-test") },
                retryPolicy: HTTPRetryPolicy(maxRetries: 2, baseDelay: 0.25, maxDelay: 5.0),
                sleep: { delay in recordedDelays.append(delay) }
            ) { request in
                attempts += 1
                let url = try XCTUnwrap(request.url)
                if attempts == 1 {
                    let headers = status == 429 ? ["Retry-After": "1.25"] : nil
                    let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: headers))
                    return (Data(), response)
                }
                if attempts == 2 {
                    let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil))
                    return (Data(), response)
                }
                let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
                return (Data(#"{"choices":[{"message":{"content":"Recovered after \#(status)"}}]}"#.utf8), response)
            }

            let result = try await service.search(query: "recover-\(status)", mode: .ai)
            XCTAssertEqual(result.answer, "Recovered after \(status)")
            XCTAssertEqual(attempts, 3)
            XCTAssertEqual(recordedDelays.count, 2)
            if status == 429 {
                XCTAssertEqual(recordedDelays[0], 1.25, accuracy: 0.001)
            } else {
                XCTAssertEqual(recordedDelays[0], 0.25, accuracy: 0.001)
            }
            XCTAssertEqual(recordedDelays[1], 0.5, accuracy: 0.001)
        }
    }

    func testDoesNotRetry4xxClientAuthErrorsOr500OrCancellation() async {
        for status in [400, 401, 403, 404, 422, 500] {
            var attempts = 0
            var sleepCount = 0
            let service = SearchService(
                loadConfig: { AIProviderConfig(provider: .openai, apiKey: "sk-no-retry") },
                retryPolicy: HTTPRetryPolicy(maxRetries: 3, baseDelay: 0.1, maxDelay: 1.0),
                sleep: { _ in sleepCount += 1 }
            ) { request in
                attempts += 1
                let url = try XCTUnwrap(request.url)
                let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil))
                return (Data(), response)
            }

            do {
                _ = try await service.search(query: "status-\(status)", mode: .ai)
                XCTFail("Expected httpError for status \(status)")
            } catch {
                XCTAssertEqual(error as? SearchService.SearchError, .httpError(statusCode: status))
            }
            XCTAssertEqual(attempts, 1, "Must not retry HTTP \(status)")
            XCTAssertEqual(sleepCount, 0)
        }

        // CancellationError must never retry
        var cancelAttempts = 0
        let cancelService = SearchService(
            loadConfig: { AIProviderConfig(provider: .openai, apiKey: "sk-cancel") },
            retryPolicy: HTTPRetryPolicy(maxRetries: 3, baseDelay: 0.1, maxDelay: 1.0),
            sleep: { _ in XCTFail("Must not sleep on cancellation") }
        ) { _ in
            cancelAttempts += 1
            throw CancellationError()
        }
        do {
            _ = try await cancelService.search(query: "cancelled", mode: .ai)
            XCTFail("Expected CancellationError")
        } catch is CancellationError {
            XCTAssertEqual(cancelAttempts, 1)
        } catch {
            XCTFail("Expected CancellationError, got \(error)")
        }

        // URLError(.cancelled) must never retry
        var urlCancelAttempts = 0
        let urlCancelService = SearchService(
            loadConfig: { AIProviderConfig(provider: .openai, apiKey: "sk-cancel") },
            retryPolicy: HTTPRetryPolicy(maxRetries: 3, baseDelay: 0.1, maxDelay: 1.0),
            sleep: { _ in XCTFail("Must not sleep on URLError.cancelled") }
        ) { _ in
            urlCancelAttempts += 1
            throw URLError(.cancelled)
        }
        do {
            _ = try await urlCancelService.search(query: "url-cancelled", mode: .ai)
            XCTFail("Expected URLError(.cancelled)")
        } catch let error as URLError {
            XCTAssertEqual(error.code, .cancelled)
            XCTAssertEqual(urlCancelAttempts, 1)
        } catch {
            XCTFail("Expected URLError(.cancelled), got \(error)")
        }
    }

    // MARK: - Typed Configuration Validation & Sanitized Connection Diagnostics

    func testValidationAcrossAllSixAIProviders() {
        for provider in AIProvider.allCases {
            let emptyConfig = AIProviderConfig(provider: provider, apiKey: "", baseURL: "", model: "")
            let invalid = emptyConfig.validate()
            XCTAssertFalse(invalid.isValid)
            XCTAssertTrue(invalid.issues.contains(.missingAPIKey(provider: provider)))

            let validConfig = AIProviderConfig(
                provider: provider,
                apiKey: "synthetic-\(provider.rawValue)-key",
                baseURL: provider == .custom ? "http://localhost:11434/v1/" : "",
                model: provider == .custom ? "llama3.2" : ""
            )
            let valid = validConfig.validate()
            XCTAssertTrue(valid.isValid, "Expected \(provider.rawValue) to validate cleanly")
            XCTAssertTrue(valid.hasAPIKey)
            XCTAssertNotNil(valid.resolvedBaseURL)
            XCTAssertNotNil(valid.resolvedModel)
            XCTAssertNotNil(valid.sanitizedEndpointHost)
        }

        // Rejects embedded credentials in baseURL
        let credentialURLConfig = AIProviderConfig(
            provider: .custom,
            apiKey: "sk-secret",
            baseURL: "https://user:pass@private.example/v1",
            model: "llama3"
        )
        let credResult = credentialURLConfig.validate()
        XCTAssertFalse(credResult.isValid)
        XCTAssertTrue(credResult.issues.contains {
            if case .invalidBaseURL = $0 { return true }
            return false
        })
        XCTAssertEqual(credResult.sanitizedEndpointHost, "private.example")
    }

    func testConnectionDiagnosticsAcrossAllSixProvidersAndZeroSecretLeakage() async {
        for provider in AIProvider.allCases {
            var capturedURL: String?
            let secretKey = "super-secret-\(provider.rawValue)-token-98765"
            let config = AIProviderConfig(
                provider: provider,
                apiKey: secretKey,
                baseURL: provider == .custom ? "http://localhost:11434/v1" : "",
                model: provider == .custom ? "llama3.2" : ""
            )
            let service = SearchService(loadConfig: { config }) { request in
                capturedURL = request.url?.absoluteString
                let url = try XCTUnwrap(request.url)
                let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
                return (Data(), response)
            }

            let report = await service.diagnoseConnection()
            XCTAssertEqual(report.status, .ready, "Expected ready for \(provider.rawValue)")
            XCTAssertTrue(report.isHealthy)
            XCTAssertEqual(report.provider, provider)
            XCTAssertNotNil(capturedURL)
            XCTAssertFalse(report.summary.contains(secretKey))
        }

        // Invalid config short-circuits without sending a network request
        let invalidService = SearchService(
            loadConfig: { AIProviderConfig(provider: .custom, apiKey: "", baseURL: "", model: "") }
        ) { _ in
            XCTFail("Diagnostics must not send requests for invalid config")
            throw URLError(.badURL)
        }
        let invalidReport = await invalidService.diagnoseConnection()
        XCTAssertEqual(invalidReport.status, .invalidConfiguration)
        XCTAssertNil(invalidReport.latencyMs)
        XCTAssertEqual(invalidReport.validationIssues.count, 3)

        // Network error echoing secret is redacted
        let secret = "pplx-top-secret-value-42"
        let leakyErrorService = SearchService(
            loadConfig: { AIProviderConfig(provider: .perplexity, apiKey: secret) }
        ) { _ in
            throw NSError(
                domain: "TestNetwork",
                code: -1,
                userInfo: [NSLocalizedDescriptionKey: "Failed auth header Bearer \(secret)"]
            )
        }
        let errorReport = await leakyErrorService.diagnoseConnection()
        XCTAssertEqual(errorReport.status, .unreachable)
        XCTAssertFalse(errorReport.summary.contains(secret))
        XCTAssertTrue(errorReport.summary.contains("[REDACTED]"))

        // 401 -> unauthorized, 429 -> rateLimited, 503 -> serverError
        for (code, expected): (Int, AIProviderDiagnosticStatus) in [
            (401, .unauthorized),
            (429, .rateLimited),
            (503, .serverError(503))
        ] {
            let statusService = SearchService(
                loadConfig: { AIProviderConfig(provider: .openai, apiKey: "sk-diag") }
            ) { request in
                let url = try XCTUnwrap(request.url)
                let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: code, httpVersion: nil, headerFields: nil))
                return (Data(), response)
            }
            let report = await statusService.diagnoseConnection()
            XCTAssertEqual(report.status, expected)
            XCTAssertFalse(report.summary.contains("sk-diag"))
        }
    }
}
