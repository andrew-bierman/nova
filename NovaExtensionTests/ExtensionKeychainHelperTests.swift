//
//  ExtensionKeychainHelperTests.swift
//  NovaExtensionTests
//
//  Unit tests for extension KeychainHelper CRUD and batch operations.
//

import Security
import XCTest

final class ExtensionKeychainHelperTests: XCTestCase {

    private var testService: String!
    private var keysToClean: [String] = []

    override func setUp() {
        super.setUp()
        testService = "com.nova.extension.tests.KeychainHelper.\(UUID().uuidString)"
        keysToClean = []
    }

    override func tearDown() {
        if !keysToClean.isEmpty {
            KeychainHelper.deleteBatch(keysToClean, service: testService, accessGroup: nil)
        }
        keysToClean = []
        testService = nil
        super.tearDown()
    }

    func testSaveLoadOverwriteAndDeleteRoundTrip() throws {
        let key = "ext-api-key"
        keysToClean.append(key)

        try KeychainHelper.saveThrowing("first-secret", forKey: key, service: testService, accessGroup: nil)
        XCTAssertEqual(KeychainHelper.load(forKey: key, service: testService, accessGroup: nil), "first-secret")

        try KeychainHelper.saveThrowing("rotated-secret", forKey: key, service: testService, accessGroup: nil)
        XCTAssertEqual(KeychainHelper.load(forKey: key, service: testService, accessGroup: nil), "rotated-secret")

        try KeychainHelper.deleteThrowing(key, service: testService, accessGroup: nil)
        XCTAssertNil(KeychainHelper.load(forKey: key, service: testService, accessGroup: nil))
    }

    func testExistsExistingKeysAndDeleteBatch() throws {
        let keys = ["ext-k1", "ext-k2", "ext-k3"]
        keysToClean.append(contentsOf: keys)

        XCTAssertFalse(KeychainHelper.exists(forKey: "ext-k1", service: testService, accessGroup: nil))
        XCTAssertTrue(KeychainHelper.existingKeys(in: keys, service: testService, accessGroup: nil).isEmpty)

        try KeychainHelper.saveThrowing("v1", forKey: "ext-k1", service: testService, accessGroup: nil)
        try KeychainHelper.saveThrowing("v3", forKey: "ext-k3", service: testService, accessGroup: nil)

        XCTAssertTrue(KeychainHelper.exists(forKey: "ext-k1", service: testService, accessGroup: nil))
        XCTAssertFalse(KeychainHelper.exists(forKey: "ext-k2", service: testService, accessGroup: nil))
        XCTAssertEqual(
            KeychainHelper.existingKeys(in: keys, service: testService, accessGroup: nil),
            Set(["ext-k1", "ext-k3"])
        )

        let statuses = KeychainHelper.deleteBatch(keys, service: testService, accessGroup: nil)
        XCTAssertEqual(statuses["ext-k1"], errSecSuccess)
        XCTAssertEqual(statuses["ext-k2"], errSecItemNotFound)
        XCTAssertEqual(statuses["ext-k3"], errSecSuccess)
        XCTAssertTrue(KeychainHelper.existingKeys(in: keys, service: testService, accessGroup: nil).isEmpty)
    }
}
