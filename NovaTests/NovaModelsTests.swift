//
//  NovaModelsTests.swift
//  NovaTests
//
//  Unit tests for Nova model types
//

import XCTest
@testable import Nova


final class NovaModelsTests: XCTestCase {

    // MARK: - SearchMode Tests

    func testSearchModeRawValues() {
        XCTAssertEqual(SearchMode.smart.rawValue, "smart")
        XCTAssertEqual(SearchMode.ai.rawValue, "ai")
        XCTAssertEqual(SearchMode.web.rawValue, "web")
    }

    func testSearchModeDisplayNames() {
        XCTAssertEqual(SearchMode.smart.displayName, "Smart")
        XCTAssertEqual(SearchMode.ai.displayName, "AI")
        XCTAssertEqual(SearchMode.web.displayName, "Web")
    }

    func testSearchModeIconNames() {
        XCTAssertEqual(SearchMode.smart.iconName, "sparkles")
        XCTAssertEqual(SearchMode.ai.iconName, "brain")
        XCTAssertEqual(SearchMode.web.iconName, "globe")
    }

    func testSearchModeIdentifiable() {
        XCTAssertEqual(SearchMode.smart.id, "smart")
        XCTAssertEqual(SearchMode.ai.id, "ai")
        XCTAssertEqual(SearchMode.web.id, "web")
    }

    func testSearchModeCaseIterable() {
        XCTAssertEqual(SearchMode.allCases.count, 3)
        XCTAssertTrue(SearchMode.allCases.contains(.smart))
        XCTAssertTrue(SearchMode.allCases.contains(.ai))
        XCTAssertTrue(SearchMode.allCases.contains(.web))
    }

    func testSearchModeInitFromRawValue() {
        XCTAssertEqual(SearchMode(rawValue: "smart"), .smart)
        XCTAssertEqual(SearchMode(rawValue: "ai"), .ai)
        XCTAssertEqual(SearchMode(rawValue: "web"), .web)
        XCTAssertNil(SearchMode(rawValue: "invalid"))
    }

    // MARK: - SearchSource Tests

    func testSearchSourceInit() {
        let url = URL(string: "https://example.com/page")!
        let source = SearchSource(title: "Example", url: url)

        XCTAssertEqual(source.title, "Example")
        XCTAssertEqual(source.url, url)
        XCTAssertEqual(source.domain, "example.com")
    }

    func testSearchSourceDomainExtraction() {
        let url = URL(string: "https://sub.domain.example.com/path?q=1")!
        let source = SearchSource(title: "Test", url: url)
        XCTAssertEqual(source.domain, "sub.domain.example.com")
    }

    func testSearchSourceWithNoHost() {
        // A URL like "file:///path" has no host
        let url = URL(string: "file:///some/path")!
        let source = SearchSource(title: "Local", url: url)
        XCTAssertEqual(source.domain, "")
    }

    func testSearchSourceIdentifiable() {
        let source1 = SearchSource(title: "A", url: URL(string: "https://a.com")!)
        let source2 = SearchSource(title: "A", url: URL(string: "https://a.com")!)
        // Each instance gets a unique UUID
        XCTAssertNotEqual(source1.id, source2.id)
    }

    // MARK: - SearchResult Tests

    func testSearchResultInit() {
        let source = SearchSource(title: "Src", url: URL(string: "https://src.com")!)
        let result = SearchResult(
            query: "test query",
            answer: "test answer",
            sources: [source],
            suggestions: ["suggestion1", "suggestion2"]
        )

        XCTAssertEqual(result.query, "test query")
        XCTAssertEqual(result.answer, "test answer")
        XCTAssertEqual(result.sources.count, 1)
        XCTAssertEqual(result.suggestions.count, 2)
        XCTAssertNotNil(result.id)
        XCTAssertNotNil(result.timestamp)
    }

    func testSearchResultUniqueIds() {
        let r1 = SearchResult(query: "q", answer: "a", sources: [], suggestions: [])
        let r2 = SearchResult(query: "q", answer: "a", sources: [], suggestions: [])
        XCTAssertNotEqual(r1.id, r2.id)
    }

    // MARK: - Collection Tests

    func testCollectionCodable() throws {
        let collection = Collection(name: "Research", emoji: "📚", queries: ["swift", "ios"])

        let data = try JSONEncoder().encode(collection)
        let decoded = try JSONDecoder().decode(Collection.self, from: data)

        XCTAssertEqual(decoded.name, "Research")
        XCTAssertEqual(decoded.emoji, "📚")
        XCTAssertEqual(decoded.queries, ["swift", "ios"])
    }

    func testCollectionEmptyQueries() throws {
        let collection = Collection(name: "Empty", emoji: "📁", queries: [])

        let data = try JSONEncoder().encode(collection)
        let decoded = try JSONDecoder().decode(Collection.self, from: data)

        XCTAssertEqual(decoded.name, "Empty")
        XCTAssertTrue(decoded.queries.isEmpty)
    }

    // MARK: - Favorite Tests

    func testFavoriteCodable() throws {
        let favorite = Favorite(title: "Example", url: URL(string: "https://example.com")!, emoji: "⭐")

        let data = try JSONEncoder().encode(favorite)
        let decoded = try JSONDecoder().decode(Favorite.self, from: data)

        XCTAssertEqual(decoded.title, "Example")
        XCTAssertEqual(decoded.url, URL(string: "https://example.com")!)
        XCTAssertEqual(decoded.emoji, "⭐")
    }

    func testFavoriteWithNilEmoji() throws {
        let favorite = Favorite(title: "No Emoji", url: URL(string: "https://test.com")!)

        let data = try JSONEncoder().encode(favorite)
        let decoded = try JSONDecoder().decode(Favorite.self, from: data)

        XCTAssertEqual(decoded.title, "No Emoji")
        XCTAssertNil(decoded.emoji)
    }

    func testFavoriteRoundTripPreservesURL() throws {
        let url = URL(string: "https://example.com/path?key=value&other=123")!
        let favorite = Favorite(title: "Complex URL", url: url)

        let data = try JSONEncoder().encode(favorite)
        let decoded = try JSONDecoder().decode(Favorite.self, from: data)

        XCTAssertEqual(decoded.url.absoluteString, url.absoluteString)
    }
}
