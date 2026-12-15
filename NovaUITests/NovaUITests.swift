import XCTest

@MainActor final class NovaUITests: XCTestCase {
    func testSearchWithoutCredentialsAndSavePreferences() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.staticTexts["Welcome to Nova"].waitForExistence(timeout: 10))

        let ai = app.segmentedControls.buttons["AI"]
        ai.tap()
        XCTAssertTrue(ai.isSelected)
        let search = app.textFields["nova-search"]
        search.tap()
        search.typeText("summarize the ocean\n")
        XCTAssertTrue(app.staticTexts["Please configure your API key in settings"].waitForExistence(timeout: 8))

        let settings = app.buttons["nova-settings"]
        settings.tap()
        let key = app.secureTextFields["Enter API key"]
        XCTAssertTrue(key.waitForExistence(timeout: 5))
        let mode = app.buttons["nova-default-mode"]
        mode.tap()
        app.buttons["Web"].firstMatch.tap()
        let selected = NSPredicate(format: "value == 'Web' OR label CONTAINS 'Web'")
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: selected, evaluatedWith: mode)], timeout: 5), .completed)

        app.terminate()
        app.launch()
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        let web = app.segmentedControls.buttons["Web"]
        XCTAssertTrue(web.waitForExistence(timeout: 5))
        XCTAssertTrue(web.isSelected, "New searches should use the saved default mode")
        settings.tap()
        XCTAssertTrue(key.waitForExistence(timeout: 5))
        XCTAssertTrue(selected.evaluate(with: mode), "The saved preference must survive a cold launch")
    }
}
