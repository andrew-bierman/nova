//
//  ExtensionStatusTests.swift
//  NovaTests
//

import AppKit
import Combine
import XCTest
@testable import Nova

@MainActor
final class ExtensionStatusTests: XCTestCase {

    private func status(answering answer: Bool?) async -> ExtensionStatus {
        let status = ExtensionStatus(isEnabled: { answer }, activations: Empty().eraseToAnyPublisher())
        await status.refresh()
        return status
    }

    func testTheIdentifierAskedAboutIsTheEmbeddedExtension() throws {
        let plugIns = try XCTUnwrap(Bundle.main.builtInPlugInsURL)
        let embedded = try FileManager.default.contentsOfDirectory(at: plugIns, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "appex" }
            .compactMap { Bundle(url: $0)?.bundleIdentifier }
        XCTAssertEqual(embedded, [extensionBundleIdentifier])
    }

    func testStatusIsUnknownUntilSafariAnswers() {
        let status = ExtensionStatus(isEnabled: { true }, activations: Empty().eraseToAnyPublisher())
        XCTAssertEqual(status.state, .unknown)
    }

    func testEachAnswerHasItsOwnLabelAndIcon() async {
        let enabled = await status(answering: true).state
        XCTAssertEqual(enabled, .enabled)
        XCTAssertEqual(enabled.title, "On in Safari")
        XCTAssertEqual(enabled.symbol, "checkmark.circle.fill")

        let disabled = await status(answering: false).state
        XCTAssertEqual(disabled, .disabled)
        XCTAssertEqual(disabled.title, "Off in Safari")
        XCTAssertEqual(disabled.symbol, "xmark.circle.fill")

        let failed = await status(answering: nil).state
        XCTAssertEqual(failed, .unknown)
        XCTAssertEqual(failed.title, "Status unknown")
        XCTAssertEqual(failed.symbol, "questionmark.circle.fill")
    }

    func testBecomingActiveAsksSafariAgain() async {
        var answer: Bool? = false
        let activations = PassthroughSubject<Void, Never>()
        let status = ExtensionStatus(isEnabled: { answer }, activations: activations.eraseToAnyPublisher())
        await status.refresh()
        XCTAssertEqual(status.state, .disabled)

        let turnedOn = expectation(description: "The state follows Safari")
        let observation = status.$state.filter { $0 == .enabled }.sink { _ in turnedOn.fulfill() }
        answer = true
        activations.send()

        await fulfillment(of: [turnedOn], timeout: 5)
        observation.cancel()
    }

    func testAppActivationReachesTheDefaultPublisher() {
        let heard = expectation(description: "Activation is published")
        heard.assertForOverFulfill = false
        let observation = ExtensionStatus.appActivations.sink { heard.fulfill() }
        NotificationCenter.default.post(name: NSApplication.didBecomeActiveNotification, object: nil)
        wait(for: [heard], timeout: 5)
        observation.cancel()
    }

    func testAskSafariReturnsNilSafelyUnderXCTest() async {
        let answer = await ExtensionStatus.askSafari()
        XCTAssertNil(answer)
    }
}
