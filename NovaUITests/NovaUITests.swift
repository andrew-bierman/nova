import Network
import XCTest

@MainActor final class NovaUITests: XCTestCase {
    /// Launches Nova, optionally wiping saved preferences and the provider key first.
    private func launch(_ environment: [String: String] = [:], reset: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment = environment
        if reset { app.launchEnvironment["NOVA_UI_TEST_RESET"] = "1" }
        app.launch()
        return app
    }

    private static func agentAnswer(_ text: String, source: String) -> String {
        let output: [[String: Any]] = [
            ["type": "search_results", "results": [["url": source]]],
            ["type": "message", "role": "assistant", "content": [["type": "output_text", "text": text]]],
        ]
        let data = try! JSONSerialization.data(withJSONObject: ["output": output])
        return String(decoding: data, as: UTF8.self)
    }

    private func element(_ app: XCUIApplication, containing text: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    /// Types `text` into an empty, focused field and waits until all of it is there. Simulator
    /// typing sometimes drops one of two repeated letters, so text with letters missing is typed
    /// again. Leftover or changed text is a failure.
    private func enter(_ text: String, into field: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        var value = ""
        func waitForValue(_ matches: (String) -> Bool) -> Bool {
            let deadline = Date(timeIntervalSinceNow: 2)
            repeat {
                value = field.value as? String ?? ""
                if matches(value) { return true }
                RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
            } while Date() < deadline
            return false
        }

        for _ in 1...3 {
            // An empty field reports its placeholder.
            guard waitForValue({ $0.isEmpty || $0 == field.placeholderValue }) else {
                return XCTFail("The field should be empty but has \"\(value)\"", file: file, line: line)
            }
            field.typeText(text)
            // A secure field shows one bullet for each character.
            let isSecure = field.elementType == .secureTextField
            if waitForValue({ isSecure ? $0.count == text.count : $0 == text }) { return }
            guard value.count < text.count else { break }
            print("Typed \"\(text)\" but the field has \"\(value)\"")
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: text.count * 2))
        }
        XCTFail("Could not type \"\(text)\". The field has \"\(value)\"", file: file, line: line)
    }

    private func replaceSearch(_ query: String, in app: XCUIApplication) {
        let clear = app.buttons["nova-search-clear"]
        if clear.waitForExistence(timeout: 3) {
            clear.tap()
        }
        let search = app.textFields["nova-search"]
        search.tap()
        enter(query, into: search)
        search.typeText("\n")
    }

    /// Waits for `text`. A failure says what the app showed and what the provider received,
    /// which is the only record left once the CI simulator is gone.
    private func assertShown(
        _ text: String, in app: XCUIApplication, _ provider: LoopbackProvider,
        file: StaticString = #filePath, line: UInt = #line
    ) {
        XCTAssertTrue(app.staticTexts[text].waitForExistence(timeout: 10),
                      "\"\(text)\" never appeared. \(state(of: app, provider))", file: file, line: line)
    }

    /// What the app shows, and what the provider received, for a failure message.
    private func state(of app: XCUIApplication, _ provider: LoopbackProvider? = nil) -> String {
        let field = app.textFields["nova-search"]
        let typed = field.exists ? field.value as? String ?? "" : "missing"
        let shown = app.staticTexts.allElementsBoundByIndex.map(\.label)
        let received = provider?.requests.map { $0.query ?? $0.json?["input"] as? String ?? $0.line }
        return "Search field: \(typed). On screen: \(shown)."
            + (received.map { " Provider received: \($0)." } ?? "")
    }

    func testSearchWithoutCredentialsAndSavePreferences() {
        continueAfterFailure = false
        let app = launch()
        XCTAssertTrue(app.staticTexts["Welcome to Nova"].waitForExistence(timeout: 10))

        let ai = app.segmentedControls.buttons["AI"]
        ai.tap()
        XCTAssertTrue(ai.isSelected)
        let search = app.textFields["nova-search"]
        search.tap()
        enter("summarize the ocean", into: search)
        search.typeText("\n")
        XCTAssertTrue(app.staticTexts["Please configure your API key in settings"].waitForExistence(timeout: 8), state(of: app))

        let settings = app.buttons["nova-settings"]
        settings.tap()
        let key = app.secureTextFields["nova-api-key"]
        XCTAssertTrue(key.waitForExistence(timeout: 5))
        let mode = app.buttons["nova-default-mode"]
        mode.tap()
        app.buttons["Web"].firstMatch.tap()
        let selected = NSPredicate(format: "value == 'Web' OR label CONTAINS 'Web'")
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: selected, evaluatedWith: mode)], timeout: 5), .completed)

        app.terminate()
        app.launchEnvironment = [:]
        app.launch()
        XCTAssertTrue(settings.waitForExistence(timeout: 10))
        let web = app.segmentedControls.buttons["Web"]
        XCTAssertTrue(web.waitForExistence(timeout: 5))
        XCTAssertTrue(web.isSelected, "New searches should use the saved default mode")
        settings.tap()
        XCTAssertTrue(key.waitForExistence(timeout: 5))
        XCTAssertTrue(selected.evaluate(with: mode), "The saved preference must survive a cold launch")
    }

    func testDefaultModeAppliesWithoutRelaunchUntilAModeIsPicked() {
        continueAfterFailure = false
        let app = launch()
        let settings = app.buttons["nova-settings"]
        let modes = app.segmentedControls.buttons
        XCTAssertTrue(modes["Smart"].waitForExistence(timeout: 10))
        XCTAssertTrue(modes["Smart"].isSelected)

        func setDefault(_ mode: String) {
            settings.tap()
            let picker = app.buttons["nova-default-mode"]
            XCTAssertTrue(picker.waitForExistence(timeout: 10))
            picker.tap()
            let option = app.buttons[mode].firstMatch
            XCTAssertTrue(option.waitForExistence(timeout: 10))
            option.tap()
            let saved = NSPredicate(format: "value == %@ OR label CONTAINS %@", mode, mode)
            wait(for: [expectation(for: saved, evaluatedWith: picker)], timeout: 15)
            app.navigationBars.buttons.firstMatch.tap()
            XCTAssertTrue(modes[mode].waitForExistence(timeout: 10))
        }

        setDefault("Web")
        XCTAssertTrue(modes["Web"].isSelected, "A new default should apply without a relaunch")

        modes["Smart"].tap()
        XCTAssertTrue(modes["Smart"].isSelected)
        setDefault("AI")
        XCTAssertTrue(modes["Smart"].isSelected, "A mode picked by hand should outlast a new default")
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
        let app = launch(["NOVA_WEB_TEST_PORT": String(try XCTUnwrap(server.port).rawValue)])
        let search = app.textFields["nova-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        let answer = app.staticTexts["Otters use tools."]
        let missing = app.staticTexts["Please configure your API key in settings"]
        for mode in ["Web", "AI", "Web"] {
            let segment = app.segmentedControls.buttons[mode]
            segment.tap()
            XCTAssertTrue(segment.isSelected)
            search.tap()
            if search.value as? String != "otters" { enter("otters", into: search) }
            search.typeText("\n")
            if mode == "AI" {
                XCTAssertTrue(missing.waitForExistence(timeout: 10), state(of: app))
                XCTAssertFalse(answer.exists)
            } else {
                XCTAssertTrue(answer.waitForExistence(timeout: 10), state(of: app))
                XCTAssertTrue(app.staticTexts["Sources"].exists)
                XCTAssertFalse(missing.exists)
            }
        }
    }

    func testSavedKeyAnswersAIQuestionsAcrossRelaunch() throws {
        continueAfterFailure = false
        let key = "pplx-e2e-\(UUID().uuidString.prefix(8))"
        let provider = try LoopbackProvider { request, reply in
            guard request.line.hasPrefix("POST /v1/agent "),
                  request.headers["authorization"] == "Bearer \(key)",
                  request.json?["effort"] as? String == "fast",
                  let input = request.json?["input"] as? String else {
                return reply.send(status: 400, json: "{}")
            }
            if input.contains("revoked") { return reply.send(status: 401, json: "{}") }
            reply.send(json: Self.agentAnswer("Answer for \(input)", source: "https://otters.example/facts"))
        }
        let port = provider.start(testCase: self)
        defer { provider.stop() }

        // Save a key the way a user does, then come back to search.
        let app = launch(["NOVA_AI_TEST_PORT": port])
        app.buttons["nova-settings"].tap()
        let field = app.secureTextFields["nova-api-key"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        enter(key, into: field)
        app.navigationBars.buttons.firstMatch.tap()

        let search = app.textFields["nova-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        app.segmentedControls.buttons["AI"].tap()
        search.tap()
        enter("what do otters eat?", into: search)
        search.typeText("\n")
        assertShown("Answer for what do otters eat?", in: app, provider)
        XCTAssertTrue(element(app, containing: "otters.example").exists, "The cited source should be listed")

        // A related question runs as a new search with the same saved key.
        let related = element(app, containing: "what do otters eat? tutorial")
        XCTAssertTrue(related.waitForExistence(timeout: 5), state(of: app, provider))
        related.tap()
        assertShown("Answer for what do otters eat? tutorial", in: app, provider)
        XCTAssertEqual(search.value as? String, "what do otters eat? tutorial")

        // The key survives a cold launch, and Smart mode routes questions to AI.
        app.terminate()
        app.launchEnvironment = ["NOVA_AI_TEST_PORT": port]
        app.launch()
        XCTAssertTrue(app.segmentedControls.buttons["Smart"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.segmentedControls.buttons["Smart"].isSelected)
        search.tap()
        enter("why do otters hold hands?", into: search)
        search.typeText("\n")
        assertShown("Answer for why do otters hold hands?", in: app, provider)

        // A rejected key replaces the old answer with an actionable error.
        replaceSearch("what if my key is revoked?", in: app)
        assertShown("Invalid API key (401 Unauthorized)", in: app, provider)
        XCTAssertFalse(app.staticTexts["Answer for why do otters hold hands?"].exists)
        XCTAssertEqual(provider.requests.count, 4, "Every search should reach the provider exactly once")
    }

    func testSlowerEarlierSearchDoesNotReplaceNewerAnswer() throws {
        continueAfterFailure = false
        var heldSlowReply: LoopbackProvider.Reply?
        let slowArrived = expectation(description: "First search reached the provider")
        let provider = try LoopbackProvider { request, reply in
            switch request.query {
            case "slow otters":
                heldSlowReply = reply
                slowArrived.fulfill()
            case "fast otters":
                reply.send(json: #"{"AbstractText":"Fast otters swim."}"#)
                // Release the first reply only after the newer answer is on its way.
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                    heldSlowReply?.send(json: #"{"AbstractText":"Slow otters nap."}"#)
                }
            default:
                reply.send(status: 404, json: "{}")
            }
        }
        let port = provider.start(testCase: self)
        defer { provider.stop() }

        let app = launch(["NOVA_WEB_TEST_PORT": port])
        let search = app.textFields["nova-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        app.segmentedControls.buttons["Web"].tap()
        search.tap()
        enter("slow otters", into: search)
        search.typeText("\n")
        XCTAssertEqual(XCTWaiter.wait(for: [slowArrived], timeout: 10), .completed, state(of: app, provider))

        // The user changes their mind while the first search is still loading.
        replaceSearch("fast otters", in: app)
        let fast = app.staticTexts["Fast otters swim."]
        assertShown("Fast otters swim.", in: app, provider)
        XCTAssertFalse(app.staticTexts["Slow otters nap."].waitForExistence(timeout: 5),
                       "A superseded search must not replace the newer answer")
        XCTAssertTrue(fast.exists)
    }

    func testTypedAddressOpensInBrowser() {
        continueAfterFailure = false
        let app = launch()
        let search = app.textFields["nova-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        search.tap()
        enter("localhost:9/otters", into: search)
        search.typeText("\n")

        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        XCTAssertTrue(safari.wait(for: .runningForeground, timeout: 30), "A typed address should open in the browser")
        // Bring Nova back without terminating Safari: on CI simulators
        // `terminate()` can race Safari's launch and fail with pid 0.
        app.activate()
        XCTAssertTrue(app.staticTexts["Navigating to localhost"].waitForExistence(timeout: 10), state(of: app))
    }

    func testWebSearchPreservesReservedCharactersAndKeepsEmailsInSearch() throws {
        continueAfterFailure = false
        let provider = try LoopbackProvider { request, reply in
            switch request.query {
            case "AT&T + C++" where request.path.contains("%26")
                && request.path.contains("%2B")
                && !request.path.contains("+"):
                reply.send(json: #"{"AbstractText":"Encoded query intact."}"#)
            case "user@example.com":
                reply.send(json: #"{"AbstractText":"Email stayed in search."}"#)
            default:
                reply.send(status: 400, json: "{}")
            }
        }
        let port = provider.start(testCase: self)
        defer { provider.stop() }

        let app = launch(["NOVA_WEB_TEST_PORT": port])
        let search = app.textFields["nova-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 10))

        app.segmentedControls.buttons["Web"].tap()
        search.tap()
        enter("AT&T + C++", into: search)
        search.typeText("\n")
        assertShown("Encoded query intact.", in: app, provider)

        app.segmentedControls.buttons["Smart"].tap()
        replaceSearch("user@example.com", in: app)
        assertShown("Email stayed in search.", in: app, provider)

        replaceSearch("   ", in: app)
        XCTAssertFalse(app.staticTexts["Error"].waitForExistence(timeout: 2),
                       "Whitespace-only submission must not trigger a search error")
        XCTAssertTrue(app.staticTexts["Email stayed in search."].exists,
                      "Whitespace-only submission must keep the previous result")
        XCTAssertEqual(provider.requests.count, 2, "Whitespace-only submission must not fire a provider request")
    }

    func testRateLimitAndServerErrorRecoverWithoutLeakingAPIKey() throws {
        continueAfterFailure = false
        let key = "pplx-e2e-noleak-\(UUID().uuidString.prefix(8))"
        let provider = try LoopbackProvider { request, reply in
            guard request.method == "POST",
                  request.header("authorization") == "Bearer \(key)",
                  let input = request.json?["input"] as? String else {
                return reply.send(status: 400, json: "{}")
            }
            if input.contains("ratelimit") {
                return reply.send(status: 429, headers: ["Retry-After": "1"], json: "{}")
            }
            if input.contains("outage") {
                return reply.send(status: 500, json: "{}")
            }
            reply.send(json: Self.agentAnswer("Recovered cleanly.", source: "https://status.example/ok"))
        }
        let port = provider.start(testCase: self)
        defer { provider.stop() }

        let app = launch(["NOVA_AI_TEST_PORT": port])
        app.buttons["nova-settings"].tap()
        let keyField = app.secureTextFields["nova-api-key"]
        XCTAssertTrue(keyField.waitForExistence(timeout: 5))
        keyField.tap()
        enter(key, into: keyField)
        app.navigationBars.buttons.firstMatch.tap()

        let search = app.textFields["nova-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        app.segmentedControls.buttons["AI"].tap()

        search.tap()
        enter("what triggers ratelimit?", into: search)
        search.typeText("\n")
        assertShown("Rate limit exceeded — please try again later", in: app, provider)
        XCTAssertFalse(
            app.staticTexts.allElementsBoundByIndex.contains { $0.label.contains(key) },
            "Error screen must never expose the configured API key"
        )

        replaceSearch("what triggers outage?", in: app)
        assertShown("Server error (500) — please try again later", in: app, provider)
        XCTAssertFalse(
            app.staticTexts.allElementsBoundByIndex.contains { $0.label.contains(key) },
            "Server error screen must never expose the configured API key"
        )

        replaceSearch("what is recovery?", in: app)
        assertShown("Recovered cleanly.", in: app, provider)
        XCTAssertFalse(app.staticTexts["Server error (500) — please try again later"].exists)

        // Clearing search history in Settings works without errors
        app.buttons["nova-settings"].tap()
        let clearHistory = app.buttons["nova-settings-clear-history"]
        // It is the last row, which Settings does not build until it is scrolled into view
        for _ in 0..<5 where !clearHistory.isHittable {
            app.swipeUp()
        }
        XCTAssertTrue(clearHistory.waitForExistence(timeout: 5))
        clearHistory.tap()
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(search.waitForExistence(timeout: 5))
    }
}
