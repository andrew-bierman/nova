import Network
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

    func testWebAnswerThenMissingKeyThenRecovery() throws {
        continueAfterFailure = false
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        let server = try NWListener(using: parameters)
        defer { server.cancel() }
        let ready = expectation(description: "Loopback provider listening")
        server.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        server.newConnectionHandler = { connection in
            connection.start(queue: .main)
            connection.receive(minimumIncompleteLength: 32, maximumLength: 8192) { data, _, _, _ in
                let request = String(decoding: data ?? Data(), as: UTF8.self)
                guard request.hasPrefix("GET /?q=otters&format=json") else {
                    connection.cancel()
                    return
                }
                let body = #"{"AbstractText":"Otters use tools.","AbstractSource":"Field guide","AbstractURL":"https://example.invalid/otters"}"#
                let response = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n\(body)"
                connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in
                    connection.cancel()
                })
            }
        }
        server.start(queue: .main)
        wait(for: [ready], timeout: 5)
        let app = XCUIApplication()
        app.launchEnvironment["NOVA_WEB_TEST_PORT"] = String(try XCTUnwrap(server.port).rawValue)
        app.launch()
        let search = app.textFields["nova-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        let answer = app.staticTexts["Otters use tools."]
        let missing = app.staticTexts["Please configure your API key in settings"]
        for mode in ["Web", "AI", "Web"] {
            let segment = app.segmentedControls.buttons[mode]
            segment.tap()
            XCTAssertTrue(segment.isSelected)
            search.tap()
            search.typeText(search.value as? String == "otters" ? "\n" : "otters\n")
            if mode == "AI" {
                XCTAssertTrue(missing.waitForExistence(timeout: 10))
                XCTAssertFalse(answer.exists)
            } else {
                XCTAssertTrue(answer.waitForExistence(timeout: 10))
                XCTAssertTrue(app.staticTexts["Sources"].exists)
                XCTAssertFalse(missing.exists)
            }
        }
    }
}
