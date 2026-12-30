//
//  SafariWebExtensionHandlerTests.swift
//  NovaExtensionTests
//
//  Unit tests for SafariWebExtensionHandler message handling
//

import XCTest
import SafariServices


final class SafariWebExtensionHandlerTests: XCTestCase {

    var handler: SafariWebExtensionHandler!

    override func setUp() {
        super.setUp()
        handler = SafariWebExtensionHandler()
    }

    override func tearDown() {
        handler = nil
        super.tearDown()
    }

    // MARK: - Type Conformance Tests

    func testHandlerIsNSObject() {
        XCTAssertTrue(handler is NSObject)
    }

    func testHandlerConformsToNSExtensionRequestHandling() {
        XCTAssertTrue(handler is NSExtensionRequestHandling)
    }

    // MARK: - handleMessage Tests

    func testPingActionReturnsPong() {
        let response = handler.handleMessage(["action": "ping"])
        XCTAssertEqual(response["status"] as? String, "pong")
    }

    func testGetPageContentReturnsReady() {
        let response = handler.handleMessage(["action": "getPageContent"])
        XCTAssertEqual(response["status"] as? String, "ready")
        XCTAssertEqual(response["message"] as? String, "Content script ready")
    }

    func testUnknownActionReturnsStatus() {
        let response = handler.handleMessage(["action": "foobar"])
        XCTAssertEqual(response["status"] as? String, "unknown action: foobar")
    }

    func testMissingActionReturnsError() {
        let response = handler.handleMessage([:])
        XCTAssertEqual(response["error"] as? String, "No action specified")
    }

    func testEmptyOrNonStringActionReturnsError() {
        let emptyResponse = handler.handleMessage(["action": "   "])
        XCTAssertEqual(emptyResponse["error"] as? String, "No action specified")

        let nonStringResponse = handler.handleMessage(["action": 42])
        XCTAssertEqual(nonStringResponse["error"] as? String, "Invalid action type")

        let longAction = String(repeating: "a", count: 65)
        let longResponse = handler.handleMessage(["action": longAction])
        XCTAssertEqual(longResponse["error"] as? String, "Action exceeds maximum length")
    }

    func testPayloadSizeAndKeyCountValidation() {
        var tooManyKeys: [String: Any] = ["action": "ping"]
        for idx in 0..<35 {
            tooManyKeys["k\(idx)"] = idx
        }
        let keyCountResponse = handler.handleMessage(tooManyKeys)
        XCTAssertEqual(keyCountResponse["error"] as? String, "Message payload exceeds maximum key count")

        let oversizedValue = String(repeating: "x", count: 70_000)
        let sizeResponse = handler.handleMessage(["action": "ping", "data": oversizedValue])
        XCTAssertEqual(sizeResponse["error"] as? String, "Invalid or oversized message payload")

        let nonJSONResponse = handler.handleMessage(["action": "ping", "bad": NSObject()])
        XCTAssertEqual(nonJSONResponse["error"] as? String, "Invalid or oversized message payload")
    }

    func testBeginRequestRejectsNonDictionaryPayloadWithStructuredError() {
        final class MockExtensionContext: NSExtensionContext {
            private let mockItems: [Any]
            var returnedItems: [Any]?

            init(inputItems: [Any]) {
                self.mockItems = inputItems
                super.init()
            }

            override var inputItems: [Any] {
                mockItems
            }

            override func completeRequest(returningItems items: [Any]?, completionHandler: ((Bool) -> Void)? = nil) {
                self.returnedItems = items
                completionHandler?(true)
            }
        }

        let item = NSExtensionItem()
        item.userInfo = [SFExtensionMessageKey: "not-a-dictionary"]
        let context = MockExtensionContext(inputItems: [item])

        handler.beginRequest(with: context)

        let returnedItem = context.returnedItems?.first as? NSExtensionItem
        let payload = returnedItem?.userInfo?[SFExtensionMessageKey] as? [String: Any]
        XCTAssertEqual(payload?["error"] as? String, "Invalid message payload: expected dictionary")
    }

    // MARK: - Expanded Native Bridge Actions

    func testGetCapabilitiesReportsVersionProvidersAndLimits() {
        let response = handler.handleMessage(["action": "getCapabilities"])
        XCTAssertEqual(response["status"] as? String, "ok")
        XCTAssertEqual(response["bridgeVersion"] as? Int, 2)
        let actions = response["actions"] as? [String] ?? []
        XCTAssertTrue(actions.contains("getCapabilities"))
        XCTAssertTrue(actions.contains("getProviderStatus"))
        XCTAssertTrue(actions.contains("getStorageStats"))
        XCTAssertTrue(actions.contains("checkKeychain"))
        let providers = response["providers"] as? [String] ?? []
        XCTAssertEqual(providers, AIProvider.allCases.map(\.rawValue))
        let limits = response["limits"] as? [String: Int]
        XCTAssertEqual(limits?["maxPayloadKeys"], 32)
        XCTAssertEqual(limits?["maxPayloadBytes"], 65_536)
        XCTAssertEqual(limits?["maxActionLength"], 64)
    }

    func testGetProviderStatusAndCheckKeychainNeverLeakSecrets() {
        let suiteName = "com.nova.tests.SafariWebExtensionHandlerTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }

        defaults.set(AIProvider.anthropic.rawValue, forKey: "nova_ai_provider")
        defaults.set("claude-sonnet-4-20250514", forKey: "nova_ai_model_anthropic")

        let secret = "sk-ant-super-secret-value"
        let keys: [String: String] = [
            AIProvider.anthropic.keychainKey: secret,
            AIProvider.openai.keychainKey: "   "
        ]
        let storage = StorageService(defaults: defaults, maxSummaries: 25)
        let isolatedHandler = SafariWebExtensionHandler(
            defaults: defaults,
            loadKeychainValue: { keys[$0] },
            storage: storage
        )

        let status = isolatedHandler.handleMessage(["action": "getProviderStatus"])
        XCTAssertEqual(status["status"] as? String, "ok")
        XCTAssertEqual(status["activeProvider"] as? String, "anthropic")
        XCTAssertEqual(status["effectiveModel"] as? String, "claude-sonnet-4-20250514")
        XCTAssertEqual(status["activeConfigured"] as? Bool, true)
        let map = status["configuredProviders"] as? [String: Bool]
        XCTAssertEqual(map?["anthropic"], true)
        XCTAssertEqual(map?["openai"], false)

        // Ensure raw secret never appears anywhere in serialized response
        if let serialized = try? JSONSerialization.data(withJSONObject: status),
           let text = String(data: serialized, encoding: .utf8) {
            XCTAssertFalse(text.contains(secret))
        } else {
            XCTFail("Provider status must be JSON serializable")
        }

        let validCheck = isolatedHandler.handleMessage(["action": "checkKeychain", "provider": "ANTHROPIC"])
        XCTAssertEqual(validCheck["status"] as? String, "ok")
        XCTAssertEqual(validCheck["provider"] as? String, "anthropic")
        XCTAssertEqual(validCheck["configured"] as? Bool, true)

        let invalidCheck = isolatedHandler.handleMessage(["action": "checkKeychain", "provider": "arbitrary_key"])
        XCTAssertEqual(invalidCheck["error"] as? String, "Unknown or missing provider")

        let missingCheck = isolatedHandler.handleMessage(["action": "checkKeychain"])
        XCTAssertEqual(missingCheck["error"] as? String, "Unknown or missing provider")
    }

    func testGetStorageStatsReturnsSummaryAndHistoryCounts() {
        let suiteName = "com.nova.tests.SafariWebExtensionHandlerTests.storage.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let storage = StorageService(defaults: defaults, maxSummaries: 12)
        storage.saveSearch("swift concurrency")
        storage.saveSearch("safari extension")
        storage.saveSummary(PageSummary(url: "https://swift.org", title: "Swift", summary: "Summary text"))

        let isolatedHandler = SafariWebExtensionHandler(
            defaults: defaults,
            loadKeychainValue: { _ in nil },
            storage: storage
        )

        let stats = isolatedHandler.handleMessage(["action": "getStorageStats"])
        XCTAssertEqual(stats["status"] as? String, "ok")
        XCTAssertEqual(stats["savedSummaryCount"] as? Int, 1)
        XCTAssertEqual(stats["recentSearchCount"] as? Int, 2)
        XCTAssertEqual(stats["maxSummaries"] as? Int, 12)
    }
}
