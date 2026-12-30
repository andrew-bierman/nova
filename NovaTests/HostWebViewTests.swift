//
//  HostWebViewTests.swift
//  NovaTests
//
//  Unit tests for the host WebView status script.
//

import XCTest
@testable import Nova

final class HostWebViewTests: XCTestCase {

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
}
