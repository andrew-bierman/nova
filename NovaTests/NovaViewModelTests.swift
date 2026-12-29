//
//  NovaViewModelTests.swift
//  NovaTests
//

import XCTest
@testable import Nova

@MainActor
final class NovaViewModelTests: XCTestCase {
    private var suiteName: String!
    private var defaults: UserDefaults!

    override func setUp() {
        super.setUp()
        suiteName = "nova.viewmodel.tests.\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName)!
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suiteName)
        defaults = nil
        suiteName = nil
        super.tearDown()
    }

    func testDefaultModeAndPickModePrecedence() {
        defaults.set(SearchMode.ai.rawValue, forKey: "nova_default_mode")
        let model = NovaViewModel(defaults: defaults)
        XCTAssertEqual(model.searchMode, .ai)

        model.pickMode(.web)
        XCTAssertEqual(model.searchMode, .web)

        model.applyDefaultMode(SearchMode.smart.rawValue)
        XCTAssertEqual(model.searchMode, .web, "Explicitly picked mode should not be overwritten by default")
    }

    func testFavoritesPersistAcrossInstances() {
        let model = NovaViewModel(defaults: defaults)
        let url = URL(string: "https://example.com")!
        model.addFavorite(title: "Example", url: url, emoji: "⭐️")
        XCTAssertEqual(model.favorites.count, 1)

        let reloaded = NovaViewModel(defaults: defaults)
        XCTAssertEqual(reloaded.favorites.count, 1)
        XCTAssertEqual(reloaded.favorites.first?.title, "Example")

        reloaded.removeFavorite(reloaded.favorites[0])
        XCTAssertTrue(reloaded.favorites.isEmpty)

        let afterDelete = NovaViewModel(defaults: defaults)
        XCTAssertTrue(afterDelete.favorites.isEmpty)
    }

    func testCollectionsTrimDeduplicateAndPersist() {
        let model = NovaViewModel(defaults: defaults)
        model.addCollection(name: "   ", emoji: "📁")
        XCTAssertTrue(model.collections.isEmpty)

        model.addCollection(name: "  Swift  ", emoji: "🕊️")
        XCTAssertEqual(model.collections.count, 1)
        XCTAssertEqual(model.collections[0].name, "Swift")

        let collection = model.collections[0]
        model.addToCollection(collection, query: "   ")
        model.addToCollection(collection, query: "  actors  ")
        model.addToCollection(collection, query: "actors")
        XCTAssertEqual(model.collections[0].queries, ["actors"])

        let reloaded = NovaViewModel(defaults: defaults)
        XCTAssertEqual(reloaded.collections.first?.queries, ["actors"])

        reloaded.removeCollection(reloaded.collections[0])
        XCTAssertTrue(reloaded.collections.isEmpty)
    }

    func testPerformSearchSuccessHistoryCapAndClear() async {
        let model = NovaViewModel(defaults: defaults) { query, _ in
            SearchResult(query: query, answer: "Answer for \(query)", sources: [], suggestions: [])
        }

        model.searchQuery = "   "
        model.performSearch()
        XCTAssertFalse(model.isLoading)
        XCTAssertNil(model.activeSearchTask)

        for index in 1...55 {
            model.searchQuery = "query-\(index)"
            model.performSearch()
            await model.activeSearchTask?.value
        }

        XCTAssertFalse(model.isLoading)
        XCTAssertNil(model.errorMessage)
        XCTAssertEqual(model.currentResult?.query, "query-55")
        XCTAssertEqual(model.searchHistory.count, 50)
        XCTAssertEqual(model.searchHistory.first?.query, "query-55")

        model.clearHistory()
        XCTAssertTrue(model.searchHistory.isEmpty)
        let reloaded = NovaViewModel(defaults: defaults)
        XCTAssertTrue(reloaded.searchHistory.isEmpty)
    }

    func testPerformSearchErrorSetsErrorMessage() async {
        struct TestError: LocalizedError {
            var errorDescription: String? { "Network offline" }
        }

        let model = NovaViewModel(defaults: defaults) { _, _ in
            throw TestError()
        }
        model.searchQuery = "swift"
        model.performSearch()
        await model.activeSearchTask?.value

        XCTAssertFalse(model.isLoading)
        XCTAssertNil(model.currentResult)
        XCTAssertEqual(model.errorMessage, "Network offline")
    }

    func testCancelSearchStopsLoadingAndIgnoresStaleResult() async {
        let model = NovaViewModel(defaults: defaults) { query, _ in
            try await Task.sleep(nanoseconds: 50_000_000)
            return SearchResult(query: query, answer: "Late", sources: [], suggestions: [])
        }
        model.searchQuery = "slow query"
        model.performSearch()
        XCTAssertTrue(model.isLoading)

        let task = model.activeSearchTask
        model.cancelSearch()
        await task?.value

        XCTAssertFalse(model.isLoading)
        XCTAssertNil(model.currentResult)
    }
}
