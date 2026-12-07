//
//  PageSummaryTests.swift
//  NovaTests
//
//  Unit tests for PageSummary model
//

import XCTest
@testable import Nova


final class PageSummaryTests: XCTestCase {

    // MARK: - Initialization Tests

    func testPageSummaryInit() {
        let summary = PageSummary(
            url: "https://example.com",
            title: "Example Page",
            summary: "A summary of the page."
        )

        XCTAssertEqual(summary.url, "https://example.com")
        XCTAssertEqual(summary.title, "Example Page")
        XCTAssertEqual(summary.summary, "A summary of the page.")
        XCTAssertNotNil(summary.id)
    }

    func testPageSummaryCustomDate() {
        let date = Date(timeIntervalSince1970: 1000000)
        let summary = PageSummary(
            url: "https://test.com",
            title: "Test",
            summary: "Summary",
            createdAt: date
        )

        XCTAssertEqual(summary.createdAt, date)
    }

    func testPageSummaryDefaultDate() {
        let before = Date()
        let summary = PageSummary(url: "https://test.com", title: "T", summary: "S")
        let after = Date()

        XCTAssertGreaterThanOrEqual(summary.createdAt, before)
        XCTAssertLessThanOrEqual(summary.createdAt, after)
    }

    // MARK: - Codable Tests

    func testPageSummaryCodableRoundTrip() throws {
        let original = PageSummary(
            url: "https://example.com/article",
            title: "Test Article",
            summary: "This is a test summary with special chars: <>&\"'",
            createdAt: Date(timeIntervalSince1970: 1700000000)
        )

        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        let data = try encoder.encode(original)

        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let decoded = try decoder.decode(PageSummary.self, from: data)

        XCTAssertEqual(decoded.id, original.id)
        XCTAssertEqual(decoded.url, original.url)
        XCTAssertEqual(decoded.title, original.title)
        XCTAssertEqual(decoded.summary, original.summary)
        XCTAssertEqual(decoded.createdAt, original.createdAt)
    }

    func testPageSummaryDecodingFromJSON() throws {
        let json = """
        {
            "id": "550E8400-E29B-41D4-A716-446655440000",
            "url": "https://swift.org",
            "title": "Swift Language",
            "summary": "Swift is a programming language.",
            "createdAt": "2024-01-15T10:30:00Z"
        }
        """.data(using: .utf8)!

        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let summary = try decoder.decode(PageSummary.self, from: json)

        XCTAssertEqual(summary.id.uuidString, "550E8400-E29B-41D4-A716-446655440000")
        XCTAssertEqual(summary.url, "https://swift.org")
        XCTAssertEqual(summary.title, "Swift Language")
        XCTAssertEqual(summary.summary, "Swift is a programming language.")
    }

    func testPageSummaryUniqueIds() {
        let s1 = PageSummary(url: "https://a.com", title: "A", summary: "A")
        let s2 = PageSummary(url: "https://a.com", title: "A", summary: "A")

        XCTAssertNotEqual(s1.id, s2.id)
    }

    // MARK: - Edge Cases

    func testPageSummaryEmptyStrings() throws {
        let summary = PageSummary(url: "", title: "", summary: "")

        let data = try JSONEncoder().encode(summary)
        let decoded = try JSONDecoder().decode(PageSummary.self, from: data)

        XCTAssertEqual(decoded.url, "")
        XCTAssertEqual(decoded.title, "")
        XCTAssertEqual(decoded.summary, "")
    }

    func testPageSummaryLongContent() throws {
        let longString = String(repeating: "A", count: 10_000)
        let summary = PageSummary(url: longString, title: longString, summary: longString)

        let data = try JSONEncoder().encode(summary)
        let decoded = try JSONDecoder().decode(PageSummary.self, from: data)

        XCTAssertEqual(decoded.summary.count, 10_000)
    }
}
