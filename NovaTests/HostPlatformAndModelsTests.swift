//
//  HostPlatformAndModelsTests.swift
//  NovaTests
//
//  Unit tests for host WebView script bridge, NovaModels formatting/search helpers,
//  KeychainHelper batch operations, AppConfig multi-provider metadata, and ExtensionStatus metadata.
//

import Combine
import Security
import XCTest
@testable import Nova

final class HostPlatformAndModelsTests: XCTestCase {

    private var testService: String!
    private var keysToClean: [String] = []

    override func setUp() {
        super.setUp()
        testService = "com.nova.tests.HostPlatformAndModelsTests.\(UUID().uuidString)"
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

    // MARK: - ViewController Bridge Script Tests

    func testViewControllerStatusScriptFormatsPlatformAndStateSafely() {
        XCTAssertEqual(
            ViewController.statusScript(platform: "mac", enabled: true, useSettings: true),
            "show('mac', true, true)"
        )
        XCTAssertEqual(
            ViewController.statusScript(platform: "mac", enabled: false, useSettings: true),
            "show('mac', false, true)"
        )
        XCTAssertEqual(
            ViewController.statusScript(platform: "mac", enabled: nil, useSettings: true),
            "show('mac', null, true)"
        )
        XCTAssertEqual(
            ViewController.statusScript(platform: "ios", enabled: nil, useSettings: false),
            "show('ios', null, false)"
        )
        XCTAssertEqual(
            ViewController.statusScript(platform: "malicious');alert(1)//", enabled: nil, useSettings: false),
            "show('mac', null, false)"
        )
    }

    // MARK: - NovaModels Helpers Tests

    func testSearchResultReadingTimeMarkdownAndFilter() throws {
        let url = try XCTUnwrap(URL(string: "https://swift.org/documentation"))
        let source = SearchSource(title: "Swift Docs", url: url)
        let result = SearchResult(
            query: "Swift actors",
            answer: "Actors isolate mutable state across concurrent tasks.",
            sources: [source],
            suggestions: ["Sendable types"]
        )

        XCTAssertEqual(result.wordCount, 7)
        XCTAssertEqual(result.estimatedReadingMinutes, 1)
        XCTAssertEqual(result.readingTimeLabel, "1 min read")

        let md = result.markdownDocument
        XCTAssertTrue(md.contains("# Swift actors"))
        XCTAssertTrue(md.contains("Actors isolate mutable state across concurrent tasks."))
        XCTAssertTrue(md.contains("## Sources"))
        XCTAssertTrue(md.contains("- [Swift Docs](https://swift.org/documentation)"))

        XCTAssertTrue(result.matches(query: ""))
        XCTAssertTrue(result.matches(query: "ACTORS"))
        XCTAssertTrue(result.matches(query: "mutable state"))
        XCTAssertTrue(result.matches(query: "swift.org"))
        XCTAssertFalse(result.matches(query: "kubernetes"))

        let emptyAnswer = SearchResult(query: "q", answer: "   ", sources: [], suggestions: [])
        XCTAssertEqual(emptyAnswer.wordCount, 0)
        XCTAssertEqual(emptyAnswer.estimatedReadingMinutes, 0)
        XCTAssertEqual(emptyAnswer.readingTimeLabel, "")
    }

    func testCollectionFavoriteAndSearchModeHelpers() throws {
        let empty = Collection(name: "Research", emoji: "🔬", queries: [])
        XCTAssertEqual(empty.itemCountLabel, "0 items")
        let single = Collection(name: "Work", emoji: "💼", queries: ["swift concurrency"])
        XCTAssertEqual(single.itemCountLabel, "1 item")
        XCTAssertTrue(single.matches(query: "work"))
        XCTAssertTrue(single.matches(query: "concurrency"))
        XCTAssertFalse(single.matches(query: "gardening"))

        let favorite = Favorite(title: "Apple", url: try XCTUnwrap(URL(string: "https://www.apple.com/safari")))
        XCTAssertEqual(favorite.displayDomain, "apple.com")
        XCTAssertTrue(favorite.matches(query: "apple"))
        XCTAssertTrue(favorite.matches(query: "safari"))
        XCTAssertFalse(favorite.matches(query: "firefox"))

        for mode in SearchMode.allCases {
            XCTAssertFalse(mode.shortDescription.isEmpty)
        }
    }

    // MARK: - KeychainHelper Batch Ops Tests

    func testKeychainExistsExistingKeysAndDeleteBatch() throws {
        let keys = ["key-a", "key-b", "key-c"]
        keysToClean.append(contentsOf: keys)

        XCTAssertFalse(KeychainHelper.exists(forKey: "key-a", service: testService, accessGroup: nil))
        XCTAssertTrue(KeychainHelper.existingKeys(in: keys, service: testService, accessGroup: nil).isEmpty)

        try KeychainHelper.saveThrowing("val-a", forKey: "key-a", service: testService, accessGroup: nil)
        try KeychainHelper.saveThrowing("val-c", forKey: "key-c", service: testService, accessGroup: nil)

        XCTAssertTrue(KeychainHelper.exists(forKey: "key-a", service: testService, accessGroup: nil))
        XCTAssertFalse(KeychainHelper.exists(forKey: "key-b", service: testService, accessGroup: nil))
        XCTAssertEqual(
            KeychainHelper.existingKeys(in: keys, service: testService, accessGroup: nil),
            Set(["key-a", "key-c"])
        )

        let statuses = KeychainHelper.deleteBatch(keys, service: testService, accessGroup: nil)
        XCTAssertEqual(statuses["key-a"], errSecSuccess)
        XCTAssertEqual(statuses["key-b"], errSecItemNotFound)
        XCTAssertEqual(statuses["key-c"], errSecSuccess)
        XCTAssertTrue(KeychainHelper.existingKeys(in: keys, service: testService, accessGroup: nil).isEmpty)
    }

    // MARK: - AppConfig & ExtensionStatus Tests

    func testAppConfigMultiProviderMetadataAndBrandAccessibility() {
        let config = AppConfig.shared
        XCTAssertEqual(config.appStore.supportedProviders.count, 6)
        XCTAssertTrue(config.appStore.description.contains("OpenAI"))
        XCTAssertTrue(config.appStore.description.contains("Anthropic"))
        XCTAssertTrue(config.appStore.whatsNew.contains("Multi-provider"))

        for (provider, urlString) in config.urls.providerSignupURLs {
            XCTAssertTrue(urlString.hasPrefix("https://"), "\(provider) signup URL must use HTTPS")
            XCTAssertNotNil(URL(string: urlString), "\(provider) signup URL must parse")
        }

        XCTAssertTrue(BrandConfig.accessibilityDescription.contains(BrandConfig.appName))
        XCTAssertTrue(BrandConfig.accessibilityDescription.contains(BrandConfig.tagline))
    }

    @MainActor
    func testExtensionStatusTracksRefreshTimestampAndAnnouncement() async {
        let status = ExtensionStatus(isEnabled: { true }, activations: Empty().eraseToAnyPublisher())
        XCTAssertNil(status.lastCheckedAt)
        XCTAssertFalse(status.isRefreshing)

        await status.refresh()

        XCTAssertEqual(status.state, .enabled)
        XCTAssertFalse(status.isRefreshing)
        XCTAssertNotNil(status.lastCheckedAt)
        XCTAssertTrue(status.state.accessibilityAnnouncement.contains(status.state.title))
        XCTAssertTrue(status.state.accessibilityAnnouncement.contains(status.state.advice))
    }
}
