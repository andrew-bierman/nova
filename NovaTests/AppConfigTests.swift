//
//  AppConfigTests.swift
//  NovaTests
//
//  Unit tests for AppConfig and BrandConfig
//

import XCTest
@testable import Nova


final class AppConfigTests: XCTestCase {

    // MARK: - BrandConfig Tests

    func testBrandConfigAppName() {
        XCTAssertFalse(BrandConfig.appName.isEmpty)
        XCTAssertEqual(BrandConfig.appName, "Nova Wave Search")
    }

    func testBrandConfigShortName() {
        XCTAssertFalse(BrandConfig.appNameShort.isEmpty)
        XCTAssertEqual(BrandConfig.appNameShort, "Nova Wave")
    }

    func testBrandConfigTagline() {
        XCTAssertFalse(BrandConfig.tagline.isEmpty)
    }

    func testBrandConfigSubtitle() {
        XCTAssertFalse(BrandConfig.subtitle.isEmpty)
    }

    func testBrandConfigAlternatives() {
        // Verify alternatives are defined and non-empty
        XCTAssertFalse(BrandConfig.Alternatives.option1.isEmpty)
        XCTAssertFalse(BrandConfig.Alternatives.option2.isEmpty)
        XCTAssertFalse(BrandConfig.Alternatives.option3.isEmpty)
        XCTAssertFalse(BrandConfig.Alternatives.option4.isEmpty)
    }

    // MARK: - AppConfig Singleton

    func testAppConfigSharedInstance() {
        let config = AppConfig.shared
        XCTAssertNotNil(config)
    }

    // MARK: - AppInfo Tests

    func testAppInfoVersionComesFromTheBundle() throws {
        let bundleVersion = try XCTUnwrap(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String)
        XCTAssertEqual(AppConfig.shared.app.version, bundleVersion)
    }

    func testAppInfoBundleId() {
        let info = AppConfig.shared.app
        XCTAssertEqual(info.bundleId, "andrewbierman.nova")
    }

    func testAppInfoNameMatchesBrandConfig() {
        XCTAssertEqual(AppConfig.shared.app.name, BrandConfig.appName)
    }

    func testAppInfoTaglineMatchesBrandConfig() {
        XCTAssertEqual(AppConfig.shared.app.tagline, BrandConfig.tagline)
    }

    // MARK: - URLs Tests

    func testURLsAreValid() {
        let urls = AppConfig.shared.urls

        XCTAssertNotNil(URL(string: urls.github))
        XCTAssertNotNil(URL(string: urls.support))
        XCTAssertNotNil(URL(string: urls.privacyPolicy))
        XCTAssertNotNil(URL(string: urls.website))
        XCTAssertNotNil(URL(string: urls.apiKeySignup))
    }

    func testPrivacyPolicyIsTheCanonicalPage() {
        XCTAssertEqual(AppConfig.shared.urls.privacyPolicy, "https://biermancollective.com/privacy-policy")
    }

    func testURLsUseHTTPS() {
        let urls = AppConfig.shared.urls

        XCTAssertTrue(urls.github.hasPrefix("https://"))
        XCTAssertTrue(urls.support.hasPrefix("https://"))
        XCTAssertTrue(urls.privacyPolicy.hasPrefix("https://"))
        XCTAssertTrue(urls.website.hasPrefix("https://"))
        XCTAssertTrue(urls.apiKeySignup.hasPrefix("https://"))
    }

    // MARK: - AppStore Tests

    func testAppStoreMetadata() {
        let store = AppConfig.shared.appStore
        XCTAssertEqual(store.category, "Productivity")
        XCTAssertEqual(store.ageRating, "4+")
        XCTAssertFalse(store.keywords.isEmpty)
        XCTAssertFalse(store.description.isEmpty)
        XCTAssertFalse(store.whatsNew.isEmpty)
    }

    func testAppStoreTitleMatchesBrandConfig() {
        XCTAssertEqual(AppConfig.shared.appStore.title, BrandConfig.appName)
        XCTAssertEqual(AppConfig.shared.appStore.subtitle, BrandConfig.subtitle)
    }

    // MARK: - Instructions Tests

    func testEnableExtensionInstructions() {
        let steps = AppConfig.shared.instructions.enableExtension
        XCTAssertEqual(steps.count, 4)

        // Steps should be numbered 1-4
        for (index, step) in steps.enumerated() {
            XCTAssertEqual(step.step, index + 1)
            XCTAssertFalse(step.title.isEmpty)
            XCTAssertFalse(step.detail.isEmpty)
        }
    }

    // MARK: - Support Tests

    func testSupportEmail() {
        let email = AppConfig.shared.support.email
        XCTAssertTrue(email.contains("@"))
        XCTAssertFalse(email.isEmpty)
    }
}
