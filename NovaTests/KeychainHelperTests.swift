//
//  KeychainHelperTests.swift
//  NovaTests
//
//  Unit tests for KeychainHelper
//

import Security
import XCTest
@testable import Nova

final class KeychainHelperTests: XCTestCase {

    private var testService: String!
    private var keysToClean: [String] = []

    override func setUp() {
        super.setUp()
        testService = "com.nova.tests.KeychainHelperTests.\(UUID().uuidString)"
        keysToClean = []
    }

    override func tearDown() {
        for key in keysToClean {
            KeychainHelper.delete(key, service: testService, accessGroup: nil)
        }
        keysToClean = []
        testService = nil
        super.tearDown()
    }

    func testSaveAndLoadRoundTrip() throws {
        let key = "apiKey"
        keysToClean.append(key)

        try KeychainHelper.saveThrowing("secret-123", forKey: key, service: testService, accessGroup: nil)

        XCTAssertEqual(
            KeychainHelper.load(forKey: key, service: testService, accessGroup: nil),
            "secret-123"
        )
        XCTAssertEqual(
            KeychainHelper.loadResult(forKey: key, service: testService, accessGroup: nil),
            .success("secret-123")
        )
    }

    func testOverwriteExistingKey() throws {
        let key = "overwriteKey"
        keysToClean.append(key)

        let firstStatus = KeychainHelper.save("initial", forKey: key, service: testService, accessGroup: nil)
        XCTAssertEqual(firstStatus, errSecSuccess)

        let secondStatus = KeychainHelper.save("updated", forKey: key, service: testService, accessGroup: nil)
        XCTAssertEqual(secondStatus, errSecSuccess)

        XCTAssertEqual(
            KeychainHelper.load(forKey: key, service: testService, accessGroup: nil),
            "updated"
        )
    }

    func testOverwriteUpdatesItemInPlace() throws {
        let key = "inPlaceKey"
        keysToClean.append(key)
        try KeychainHelper.saveThrowing("initial", forKey: key, service: testService, accessGroup: nil)

        // A comment set on the item survives an update but not a delete and re-add.
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: testService!,
            kSecAttrAccount as String: key
        ]
        let marker = [kSecAttrComment as String: "marker"]
        XCTAssertEqual(SecItemUpdate(query as CFDictionary, marker as CFDictionary), errSecSuccess)

        try KeychainHelper.saveThrowing("updated", forKey: key, service: testService, accessGroup: nil)

        query[kSecReturnAttributes as String] = true
        var result: AnyObject?
        XCTAssertEqual(SecItemCopyMatching(query as CFDictionary, &result), errSecSuccess)
        XCTAssertEqual((result as? [String: Any])?[kSecAttrComment as String] as? String, "marker")
        XCTAssertEqual(KeychainHelper.load(forKey: key, service: testService, accessGroup: nil), "updated")
    }

    func testAccessGroupIsTrimmedAndBlankIsIgnored() {
        XCTAssertEqual(KeychainHelper.normalizedAccessGroup(" TEAM.group\n"), "TEAM.group")
        XCTAssertNil(KeychainHelper.normalizedAccessGroup(" \n"))
        XCTAssertNil(KeychainHelper.normalizedAccessGroup(nil))
    }

    func testDeleteRemovesKey() throws {
        let key = "deleteKey"
        keysToClean.append(key)

        try KeychainHelper.saveThrowing("to-delete", forKey: key, service: testService, accessGroup: nil)
        let deleteStatus = KeychainHelper.delete(key, service: testService, accessGroup: nil)
        XCTAssertEqual(deleteStatus, errSecSuccess)

        XCTAssertNil(KeychainHelper.load(forKey: key, service: testService, accessGroup: nil))
        XCTAssertEqual(
            KeychainHelper.loadResult(forKey: key, service: testService, accessGroup: nil),
            .success(nil)
        )
    }

    func testMissingKeyReturnsNilWithoutError() {
        let key = "missingKey"

        XCTAssertNil(KeychainHelper.load(forKey: key, service: testService, accessGroup: nil))
        XCTAssertEqual(
            KeychainHelper.loadResult(forKey: key, service: testService, accessGroup: nil),
            .success(nil)
        )
    }

    func testDeleteMissingKeyIsIdempotent() throws {
        let key = "nonExistentKey"

        XCTAssertEqual(
            KeychainHelper.delete(key, service: testService, accessGroup: nil),
            errSecItemNotFound
        )
        XCTAssertNoThrow(
            try KeychainHelper.deleteThrowing(key, service: testService, accessGroup: nil)
        )
    }
}
