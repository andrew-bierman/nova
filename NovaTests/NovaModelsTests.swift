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

    func testPersistedSearchHistoryPreservesResultAndSourceIDs() throws {
        let resultID = try XCTUnwrap(UUID(uuidString: "d0f2dfbf-b92e-4188-a75a-1daa702b9dc4"))
        let sourceID = try XCTUnwrap(UUID(uuidString: "fba3ad13-7d2b-40b3-9666-756fbc67c137"))
        let json = """
        [{
            "id": "\(resultID.uuidString.lowercased())",
            "query": "swift documentation",
            "answer": "Swift has an online language guide.",
            "sources": [{
                "id": "\(sourceID.uuidString.lowercased())",
                "title": "Swift Language Guide",
                "url": "https://example.com/swift",
                "domain": "example.com"
            }],
            "suggestions": ["swift collections"],
            "timestamp": 720000000
        }]
        """

        let history = try JSONDecoder().decode([SearchResult].self, from: Data(json.utf8))
        let result = try XCTUnwrap(history.first)
        let source = try XCTUnwrap(result.sources.first)
        XCTAssertEqual(result.id, resultID)
        XCTAssertEqual(source.id, sourceID)

        let data = try JSONEncoder().encode(history)
        let records = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [[String: Any]])
        let encodedResult = try XCTUnwrap(records.first)
        let sources = try XCTUnwrap(encodedResult["sources"] as? [[String: Any]])
        let encodedSource = try XCTUnwrap(sources.first)
        XCTAssertEqual((encodedResult["id"] as? String).flatMap(UUID.init(uuidString:)), resultID)
        XCTAssertEqual((encodedSource["id"] as? String).flatMap(UUID.init(uuidString:)), sourceID)
    }

    // MARK: - Collection Tests

    func testPersistedCollectionKeepsIDAndFields() throws {
        let id = try XCTUnwrap(UUID(uuidString: "e73e3fcb-44ca-4890-963d-d3e9a9f712d5"))
        let json = """
        [{
            "id": "\(id.uuidString.lowercased())",
            "name": "Research",
            "emoji": "📚",
            "queries": ["swift", "ios"],
            "createdAt": 720000000.5
        }]
        """

        let collections = try JSONDecoder().decode([Collection].self, from: Data(json.utf8))
        let collection = try XCTUnwrap(collections.first)
        XCTAssertEqual(collection.id, id)
        XCTAssertEqual(collection.name, "Research")
        XCTAssertEqual(collection.emoji, "📚")
        XCTAssertEqual(collection.queries, ["swift", "ios"])
        XCTAssertEqual(collection.createdAt, Date(timeIntervalSinceReferenceDate: 720000000.5))

        let data = try JSONEncoder().encode(collections)
        let records = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [[String: Any]])
        let encoded = try XCTUnwrap(records.first)
        XCTAssertEqual((encoded["id"] as? String).flatMap(UUID.init(uuidString:)), id)
        XCTAssertEqual(encoded["name"] as? String, "Research")
        XCTAssertEqual(encoded["emoji"] as? String, "📚")
        XCTAssertEqual(encoded["queries"] as? [String], ["swift", "ios"])
        XCTAssertEqual(encoded["createdAt"] as? Double, 720000000.5)
    }

    func testNewCollectionsWithMatchingFieldsHaveDistinctIDs() {
        let date = Date(timeIntervalSinceReferenceDate: 720000000)
        let first = Collection(name: "Research", emoji: "📚", queries: ["swift"], createdAt: date)
        let second = Collection(name: "Research", emoji: "📚", queries: ["swift"], createdAt: date)

        XCTAssertNotEqual(first.id, second.id)
    }

    func testCollectionEmptyQueries() throws {
        let collection = Collection(name: "Empty", emoji: "📁", queries: [])

        let data = try JSONEncoder().encode(collection)
        let decoded = try JSONDecoder().decode(Collection.self, from: data)

        XCTAssertEqual(decoded.name, "Empty")
        XCTAssertTrue(decoded.queries.isEmpty)
    }

    // MARK: - Favorite Tests

    func testPersistedFavoriteKeepsIDAndFields() throws {
        let id = try XCTUnwrap(UUID(uuidString: "2323f5e0-37ff-430c-8c79-2258b707fc4a"))
        let url = try XCTUnwrap(URL(string: "https://example.com/articles?tag=swift"))
        let json = """
        [{
            "id": "\(id.uuidString.lowercased())",
            "title": "Example",
            "url": "\(url.absoluteString)",
            "emoji": "⭐",
            "addedAt": 720000001.25
        }]
        """

        let favorites = try JSONDecoder().decode([Favorite].self, from: Data(json.utf8))
        let favorite = try XCTUnwrap(favorites.first)
        XCTAssertEqual(favorite.id, id)
        XCTAssertEqual(favorite.title, "Example")
        XCTAssertEqual(favorite.url, url)
        XCTAssertEqual(favorite.emoji, "⭐")
        XCTAssertEqual(favorite.addedAt, Date(timeIntervalSinceReferenceDate: 720000001.25))

        let data = try JSONEncoder().encode(favorites)
        let records = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [[String: Any]])
        let encoded = try XCTUnwrap(records.first)
        XCTAssertEqual((encoded["id"] as? String).flatMap(UUID.init(uuidString:)), id)
        XCTAssertEqual(encoded["title"] as? String, "Example")
        XCTAssertEqual(encoded["url"] as? String, url.absoluteString)
        XCTAssertEqual(encoded["emoji"] as? String, "⭐")
        XCTAssertEqual(encoded["addedAt"] as? Double, 720000001.25)
    }

    func testNewFavoritesWithMatchingFieldsHaveDistinctIDs() throws {
        let date = Date(timeIntervalSinceReferenceDate: 720000000)
        let url = try XCTUnwrap(URL(string: "https://example.com"))
        let first = Favorite(title: "Example", url: url, emoji: "⭐", addedAt: date)
        let second = Favorite(title: "Example", url: url, emoji: "⭐", addedAt: date)

        XCTAssertNotEqual(first.id, second.id)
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
