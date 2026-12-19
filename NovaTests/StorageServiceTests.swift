//
//  StorageServiceTests.swift
//  NovaTests
//
//  Unit tests for StorageService
//

import XCTest
@testable import Nova


final class StorageServiceTests: XCTestCase {

    private static let testSuiteName = "com.nova.tests.StorageServiceTests"
    var service: StorageService!
    var testDefaults: UserDefaults!

    override func setUp() {
        super.setUp()
        testDefaults = UserDefaults(suiteName: StorageServiceTests.testSuiteName)!
        testDefaults.removePersistentDomain(forName: StorageServiceTests.testSuiteName)
        service = StorageService(defaults: testDefaults)
    }

    override func tearDown() {
        testDefaults.removePersistentDomain(forName: StorageServiceTests.testSuiteName)
        testDefaults = nil
        service = nil
        super.tearDown()
    }

    // MARK: - Singleton

    func testSharedInstance() {
        let s1 = StorageService.shared
        let s2 = StorageService.shared
        XCTAssertTrue(s1 === s2)
    }

    // MARK: - Search History Tests

    func testSaveAndRetrieveSearch() {
        service.saveSearch("swift tutorial")
        let history = service.getSearchHistory()

        XCTAssertEqual(history.count, 1)
        XCTAssertEqual(history.first, "swift tutorial")
    }

    func testSearchHistoryOrder() {
        service.saveSearch("first")
        service.saveSearch("second")
        service.saveSearch("third")

        let history = service.getSearchHistory()
        XCTAssertEqual(history, ["third", "second", "first"])
    }

    func testSearchHistoryDeduplication() {
        service.saveSearch("query")
        service.saveSearch("other")
        service.saveSearch("query") // Duplicate - should move to front

        let history = service.getSearchHistory()
        XCTAssertEqual(history.count, 2)
        XCTAssertEqual(history.first, "query")
    }

    func testSearchHistoryMaxLimit() {
        // StorageService limits to 5 items
        for i in 1...10 {
            service.saveSearch("query \(i)")
        }

        let history = service.getSearchHistory()
        XCTAssertEqual(history.count, 5)
        // Most recent should be first
        XCTAssertEqual(history.first, "query 10")
    }

    func testClearSearchHistory() {
        service.saveSearch("test")
        XCTAssertFalse(service.getSearchHistory().isEmpty)

        service.clearSearchHistory()
        XCTAssertTrue(service.getSearchHistory().isEmpty)
    }

    func testEmptySearchHistory() {
        let history = service.getSearchHistory()
        XCTAssertTrue(history.isEmpty)
    }

    // MARK: - Summary Storage Tests

    func testSaveAndRetrieveSummary() {
        let summary = PageSummary(
            url: "https://example.com",
            title: "Example",
            summary: "A test summary"
        )

        service.saveSummary(summary)
        let summaries = service.getSummaries()

        XCTAssertEqual(summaries.count, 1)
        XCTAssertEqual(summaries.first?.url, "https://example.com")
        XCTAssertEqual(summaries.first?.title, "Example")
        XCTAssertEqual(summaries.first?.summary, "A test summary")
    }

    func testSaveMultipleSummaries() {
        let s1 = PageSummary(url: "https://a.com", title: "A", summary: "Summary A")
        let s2 = PageSummary(url: "https://b.com", title: "B", summary: "Summary B")

        service.saveSummary(s1)
        service.saveSummary(s2)

        let summaries = service.getSummaries()
        XCTAssertEqual(summaries.count, 2)
    }

    func testGetSummariesWhenEmpty() {
        let summaries = service.getSummaries()
        XCTAssertTrue(summaries.isEmpty)
    }

    func testSaveSummaryUpdatesExistingByIdInPlace() throws {
        let s1 = PageSummary(url: "https://a.com", title: "A", summary: "Summary A")
        let s2 = PageSummary(url: "https://b.com", title: "B", summary: "Summary B")

        service.saveSummary(s1)
        service.saveSummary(s2)

        let updatedJSON = """
        {
            "id": "\(s1.id.uuidString)",
            "url": "https://a.com/updated",
            "title": "A Updated",
            "summary": "Updated Summary A",
            "createdAt": 0
        }
        """.data(using: .utf8)!
        let updatedS1 = try JSONDecoder().decode(PageSummary.self, from: updatedJSON)

        service.saveSummary(updatedS1)

        let summaries = service.getSummaries()
        XCTAssertEqual(summaries.count, 2)
        XCTAssertEqual(summaries.map(\.id), [s1.id, s2.id])
        XCTAssertEqual(summaries[0].url, "https://a.com/updated")
        XCTAssertEqual(summaries[0].title, "A Updated")
        XCTAssertEqual(summaries[0].summary, "Updated Summary A")
    }

    func testDeleteSummaryRemovesTargetAndPersists() {
        let s1 = PageSummary(url: "https://a.com", title: "A", summary: "Summary A")
        let s2 = PageSummary(url: "https://b.com", title: "B", summary: "Summary B")
        let s3 = PageSummary(url: "https://c.com", title: "C", summary: "Summary C")

        service.saveSummary(s1)
        service.saveSummary(s2)
        service.saveSummary(s3)

        service.deleteSummary(id: s2.id)

        XCTAssertEqual(service.getSummaries().map(\.id), [s1.id, s3.id])

        let relaunchedService = StorageService(defaults: testDefaults)
        XCTAssertEqual(relaunchedService.getSummaries().map(\.id), [s1.id, s3.id])
    }

    func testSaveSearchTrimsWhitespaceAndIgnoresEmptyQueries() {
        service.saveSearch("   ")
        service.saveSearch("\n\t")
        XCTAssertTrue(service.getSearchHistory().isEmpty)

        service.saveSearch("  swift concurrency  \n")
        service.saveSearch("swift concurrency")
        XCTAssertEqual(service.getSearchHistory(), ["swift concurrency"])
    }

    func testSaveSummaryEnforcesMaxCap() {
        let cappedService = StorageService(defaults: testDefaults, maxSummaries: 3)
        let summaries = (1...5).map { idx in
            PageSummary(url: "https://example.com/\(idx)", title: "Title \(idx)", summary: "Summary \(idx)")
        }

        for summary in summaries {
            cappedService.saveSummary(summary)
        }

        let stored = cappedService.getSummaries()
        XCTAssertEqual(stored.count, 3)
        XCTAssertEqual(stored.map(\.id), [summaries[2].id, summaries[3].id, summaries[4].id])
    }

    func testGetSummariesRecoversFromCorruptedJSON() {
        testDefaults.set(Data("corrupted-json".utf8), forKey: "savedSummaries")

        XCTAssertTrue(service.getSummaries().isEmpty)
        XCTAssertNil(testDefaults.data(forKey: "savedSummaries"))

        let fresh = PageSummary(url: "https://example.com", title: "Fresh", summary: "Recovered")
        service.saveSummary(fresh)
        XCTAssertEqual(service.getSummaries().map(\.id), [fresh.id])
    }
}
