//
//  NovaAppUXTests.swift
//  NovaTests
//
//  Unit tests for multi-provider diagnostics, presets, history management, copy, and shortcuts
//

import XCTest
@testable import Nova

@MainActor
final class NovaAppUXTests: XCTestCase {
    private var suiteName: String!
    private var defaults: UserDefaults!

    override func setUp() {
        super.setUp()
        suiteName = "nova.app.ux.tests.\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suiteName)!
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suiteName)
        defaults = nil
        suiteName = nil
        super.tearDown()
    }

    func testModelPresetsAreOfferedOnlyWhereTheModelIsSent() {
        XCTAssertTrue(AIProvider.perplexity.modelPresets.isEmpty)
        for provider in AIProvider.allCases where provider != .perplexity {
            XCTAssertFalse(provider.modelPresets.isEmpty, "\(provider) should offer model presets")
        }
    }

    func testProviderDiagnosticsDetectMissingKeyInvalidCustomConfigAndReadyState() {
        let missingKey = AIProviderConfig.diagnose(AIProviderConfig(provider: .openai, apiKey: "   "))
        XCTAssertFalse(missingKey.isReady)
        XCTAssertEqual(missingKey.readiness, .incomplete)
        XCTAssertFalse(missingKey.hasAPIKey)

        let missingCustomBase = AIProviderConfig.diagnose(
            AIProviderConfig(provider: .custom, apiKey: "k", baseURL: "", model: "llama3.2")
        )
        XCTAssertFalse(missingCustomBase.isReady)
        XCTAssertEqual(missingCustomBase.readiness, .warning)
        XCTAssertFalse(missingCustomBase.isBaseURLValid)

        let badScheme = AIProviderConfig.diagnose(
            AIProviderConfig(provider: .custom, apiKey: "k", baseURL: "javascript:alert(1)", model: "llama3.2")
        )
        XCTAssertFalse(badScheme.isReady)
        XCTAssertEqual(badScheme.readiness, .warning)

        let missingCustomModel = AIProviderConfig.diagnose(
            AIProviderConfig(provider: .custom, apiKey: "k", baseURL: "http://localhost:11434/v1", model: "  ")
        )
        XCTAssertFalse(missingCustomModel.isReady)
        XCTAssertEqual(missingCustomModel.readiness, .warning)
        XCTAssertFalse(missingCustomModel.isModelValid)

        let readyDefault = AIProviderConfig.diagnose(
            AIProviderConfig(provider: .anthropic, apiKey: "sk-ant-123")
        )
        XCTAssertTrue(readyDefault.isReady)
        XCTAssertEqual(readyDefault.readiness, .ready)
        XCTAssertEqual(readyDefault.effectiveModel, AIProvider.anthropic.defaultModel)
        XCTAssertEqual(readyDefault.effectiveBaseURL, AIProvider.anthropic.defaultBaseURL)

        let readyCustom = AIProviderConfig.diagnose(
            AIProviderConfig(
                provider: .custom,
                apiKey: "secret-key",
                baseURL: "https://user:pass@llm.example.com/v1/?token=leak#frag",
                model: "qwen2.5"
            )
        )
        XCTAssertTrue(readyCustom.isReady)
        XCTAssertEqual(readyCustom.effectiveBaseURL, "https://llm.example.com/v1")
        XCTAssertFalse(readyCustom.detail.contains("pass"))
        XCTAssertFalse(readyCustom.detail.contains("leak"))
        XCTAssertFalse(readyCustom.detail.contains("secret-key"))
    }

    func testConfiguredProvidersAndClearAllKeysCoverEveryProvider() {
        var keys: [String: String] = [
            AIProvider.perplexity.keychainKey: "pplx-1",
            AIProvider.openai.keychainKey: "  ",
            AIProvider.google.keychainKey: "AIza-1"
        ]

        let configured = AIProviderConfig.configuredProviders { keys[$0] }
        XCTAssertEqual(configured[.perplexity], true)
        XCTAssertEqual(configured[.openai], false)
        XCTAssertEqual(configured[.anthropic], false)
        XCTAssertEqual(configured[.google], true)
        XCTAssertEqual(configured[.openrouter], false)
        XCTAssertEqual(configured[.custom], false)

        AIProviderConfig.clearAllKeys { keys.removeValue(forKey: $0) }
        XCTAssertTrue(keys.isEmpty, "Every provider key should be deleted")
    }

    func testHistoryFilteringPerItemDeleteAndSelectResult() async {
        let model = NovaViewModel(
            defaults: defaults,
            search: { query, _ in
                SearchResult(
                    query: query,
                    answer: "Summary about \(query)",
                    sources: [SearchSource(title: "\(query) Docs", url: URL(string: "https://docs.example/\(query)")!)],
                    suggestions: []
                )
            },
            loadProviderConfig: { AIProviderConfig(provider: .perplexity, apiKey: "pplx-test") },
            loadKey: { $0 == AIProvider.perplexity.keychainKey ? "pplx-test" : nil },
            clipboard: { _ in }
        )

        for query in ["swift", "otters", "xcode"] {
            model.searchQuery = query
            model.performSearch()
            await model.activeSearchTask?.value
        }
        XCTAssertEqual(model.searchHistory.map(\.query), ["xcode", "otters", "swift"])

        model.historyFilterQuery = "OTTER"
        XCTAssertEqual(model.filteredSearchHistory.map(\.query), ["otters"])

        model.historyFilterQuery = ""
        let ottersItem = model.searchHistory[1]
        model.removeHistoryItem(ottersItem)
        XCTAssertEqual(model.searchHistory.map(\.query), ["xcode", "swift"])

        let reloaded = NovaViewModel(
            defaults: defaults,
            loadProviderConfig: { AIProviderConfig() },
            loadKey: { _ in nil },
            clipboard: { _ in }
        )
        XCTAssertEqual(reloaded.searchHistory.map(\.query), ["xcode", "swift"])

        let swiftItem = try! XCTUnwrap(reloaded.searchHistory.last)
        reloaded.selectHistoryResult(swiftItem)
        XCTAssertEqual(reloaded.searchQuery, "swift")
        XCTAssertEqual(reloaded.currentResult?.id, swiftItem.id)
        XCTAssertNil(reloaded.errorMessage)
    }

    func testCopyAnswerQuickSaveToCollectionAndShortcuts() async {
        var copiedTexts: [String] = []
        let model = NovaViewModel(
            defaults: defaults,
            search: { query, _ in
                try await Task.sleep(nanoseconds: 50_000_000)
                return SearchResult(
                    query: query,
                    answer: "Otters use stones as tools.",
                    sources: [SearchSource(title: "Field Guide", url: URL(string: "https://otters.example/guide")!)],
                    suggestions: []
                )
            },
            loadProviderConfig: { AIProviderConfig(provider: .openai, apiKey: "sk-test") },
            loadKey: { $0 == AIProvider.openai.keychainKey ? "sk-test" : nil },
            clipboard: { copiedTexts.append($0) }
        )

        let sample = SearchResult(
            query: "otters",
            answer: "Otters use stones as tools.",
            sources: [SearchSource(title: "Field Guide", url: URL(string: "https://otters.example/guide")!)],
            suggestions: []
        )
        model.currentResult = sample

        model.copyCurrentAnswer()
        XCTAssertEqual(copiedTexts.count, 1)
        XCTAssertTrue(copiedTexts[0].contains("Otters use stones as tools."))
        XCTAssertTrue(copiedTexts[0].contains("https://otters.example/guide"))
        XCTAssertEqual(model.copiedResultID, sample.id)

        model.addCollection(name: "Marine Biology", emoji: "🦭", initialQuery: "otters")
        XCTAssertEqual(model.collections.count, 1)
        XCTAssertEqual(model.collections[0].queries, ["otters"])

        let nextResult = SearchResult(query: "kelp forests", answer: "Kelp grows fast.", sources: [], suggestions: [])
        model.saveResultToCollection(nextResult, collection: model.collections[0])
        XCTAssertEqual(model.collections[0].queries, ["otters", "kelp forests"])
        XCTAssertEqual(model.savedToCollectionBanner, "Saved to Marine Biology")

        let initialFocusCount = model.focusSearchTrigger
        model.startNewSearch()
        XCTAssertEqual(model.searchQuery, "")
        XCTAssertEqual(model.focusSearchTrigger, initialFocusCount + 1)

        // Escape clears result when query is empty and not loading
        XCTAssertTrue(model.handleEscape())
        XCTAssertNil(model.currentResult)

        // Escape clears non-empty query first
        model.searchQuery = "pending query"
        XCTAssertTrue(model.handleEscape())
        XCTAssertEqual(model.searchQuery, "")

        // Escape cancels active search
        model.searchQuery = "slow query"
        model.performSearch()
        XCTAssertTrue(model.isLoading)
        XCTAssertTrue(model.handleEscape())
        XCTAssertFalse(model.isLoading)

        // The next one clears the query, and then there is nothing left to do
        XCTAssertTrue(model.handleEscape())
        XCTAssertEqual(model.searchQuery, "")
        XCTAssertFalse(model.handleEscape())
    }

    func testApplyProviderConfigUpdatesStatusWithoutKeychainRescanAndTrimsTrailingSlashes() {
        var configLoads = 0
        var keyLoads = 0
        let model = NovaViewModel(
            defaults: defaults,
            loadProviderConfig: {
                configLoads += 1
                return AIProviderConfig(provider: .perplexity, apiKey: "")
            },
            loadKey: { _ in
                keyLoads += 1
                return nil
            },
            clipboard: { _ in }
        )

        let initialConfigLoads = configLoads
        let initialKeyLoads = keyLoads

        model.applyProviderConfig(
            AIProviderConfig(
                provider: .custom,
                apiKey: "sk-local-123",
                baseURL: "https://user:secret@llm.example.com/v1///?token=abc#frag",
                model: "llama3.2"
            )
        )

        XCTAssertEqual(configLoads, initialConfigLoads)
        XCTAssertEqual(keyLoads, initialKeyLoads)
        XCTAssertTrue(model.activeProviderDiagnostic.isReady)
        XCTAssertEqual(model.activeProviderDiagnostic.effectiveBaseURL, "https://llm.example.com/v1")
        XCTAssertEqual(model.configuredProviders[.custom], true)
        XCTAssertEqual(AIProviderConfig.sanitizedEndpointDisplay("https://example.com///"), "https://example.com")

        model.applyProviderConfig(AIProviderConfig(provider: .custom, apiKey: "   ", baseURL: "", model: ""))
        XCTAssertFalse(model.activeProviderDiagnostic.isReady)
        XCTAssertEqual(model.configuredProviders[.custom], false)
    }
}
