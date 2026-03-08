//
//  SafariWebExtensionHandlerTests.swift
//  NovaTests
//
//  Unit tests for SafariWebExtensionHandler message handling
//

import XCTest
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
}
