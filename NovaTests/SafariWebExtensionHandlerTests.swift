//
//  SafariWebExtensionHandlerTests.swift
//  NovaTests
//
//  Unit tests for SafariWebExtensionHandler message handling
//

import XCTest
import SafariServices
@testable import Nova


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
}
