//
//  APIServiceTests.swift
//  NovaTests
//
//  Unit tests for APIService and APIError
//

import XCTest
@testable import Nova


final class APIServiceTests: XCTestCase {

    // MARK: - APIError Tests

    func testAPIErrorDescriptions() {
        XCTAssertEqual(
            APIError.missingAPIKey.errorDescription,
            "Please set your Perplexity API key in settings"
        )
        XCTAssertEqual(
            APIError.invalidResponse.errorDescription,
            "Invalid response from server"
        )
        XCTAssertEqual(
            APIError.networkError.errorDescription,
            "Network connection error"
        )
    }

    func testAPIErrorConformsToLocalizedError() {
        let error: LocalizedError = APIError.missingAPIKey
        XCTAssertNotNil(error.errorDescription)
    }

    func testAPIErrorAsGenericError() {
        let error: Error = APIError.missingAPIKey
        XCTAssertFalse(error.localizedDescription.isEmpty)
    }

    // MARK: - APIService Singleton

    func testAPIServiceSharedInstance() {
        let service = APIService.shared
        XCTAssertNotNil(service)
    }

    func testAPIServiceIsSameInstance() {
        let service1 = APIService.shared
        let service2 = APIService.shared
        XCTAssertTrue(service1 === service2)
    }

    // MARK: - API Key Management

    func testSaveAndRetrieveAPIKey() {
        let service = APIService.shared
        let originalKey = service.apiKey

        service.saveAPIKey("test-key-12345")
        XCTAssertEqual(service.apiKey, "test-key-12345")
        XCTAssertEqual(
            UserDefaults.standard.string(forKey: "perplexityAPIKey"),
            "test-key-12345"
        )

        // Restore original key
        if originalKey.isEmpty {
            UserDefaults.standard.removeObject(forKey: "perplexityAPIKey")
            service.saveAPIKey("")
        } else {
            service.saveAPIKey(originalKey)
        }
    }

    // MARK: - Search Without API Key

    func testSearchWithoutAPIKeyThrowsMissingAPIKey() async {
        let service = APIService.shared
        let originalKey = service.apiKey

        service.saveAPIKey("")
        UserDefaults.standard.removeObject(forKey: "perplexityAPIKey")

        do {
            _ = try await service.search("test query")
            XCTFail("Expected missingAPIKey error")
        } catch let error as APIError {
            switch error {
            case .missingAPIKey:
                break // Expected
            default:
                XCTFail("Expected .missingAPIKey, got \(error)")
            }
        } catch {
            XCTFail("Expected APIError.missingAPIKey, got \(type(of: error)): \(error)")
        }

        // Restore
        if !originalKey.isEmpty {
            service.saveAPIKey(originalKey)
        }
    }

    func testSummarizeWithoutAPIKeyThrowsMissingAPIKey() async {
        let service = APIService.shared
        let originalKey = service.apiKey

        service.saveAPIKey("")
        UserDefaults.standard.removeObject(forKey: "perplexityAPIKey")

        do {
            _ = try await service.summarize("content", title: "title", url: "https://example.com")
            XCTFail("Expected missingAPIKey error")
        } catch let error as APIError {
            switch error {
            case .missingAPIKey:
                break // Expected
            default:
                XCTFail("Expected .missingAPIKey, got \(error)")
            }
        } catch {
            XCTFail("Expected APIError.missingAPIKey, got \(type(of: error)): \(error)")
        }

        // Restore
        if !originalKey.isEmpty {
            service.saveAPIKey(originalKey)
        }
    }
}
