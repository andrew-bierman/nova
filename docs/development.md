# Development

[Roadmap](ROADMAP.md) · [Release runbook](RELEASING.md) · [Contributing](../CONTRIBUTING.md)

## Architecture

```text
.
├── Nova.xcodeproj/        # Xcode project (PBXFileSystemSynchronizedRootGroup) and shared iOS/macOS schemes
├── Shared (App)/          # Shared SwiftUI host views, NovaViewModel, SearchService, ExtensionStatus, KeychainHelper
├── Shared (Extension)/    # SafariWebExtensionHandler, Models, Services (APIService, StorageService, KeychainHelper), Views, and web Resources
├── macOS (App)/           # macOS app entry point, storyboard, entitlements, ExportOptions-AppStore.plist
├── macOS (Extension)/     # macOS Safari extension Info.plist and entitlements
├── iOS (App)/             # iOS app entry point, delegates, and storyboards (WIP)
├── iOS (Extension)/       # iOS Safari extension Info.plist (WIP)
├── NovaTests/             # Host app Swift unit tests (PageSummary, SearchService, NovaViewModel, KeychainHelper, models)
├── NovaExtensionTests/    # Extension Swift unit tests (APIService, StorageService, SafariWebExtensionHandler)
├── NovaUITests/           # iPhone XCUITest journeys and local loopback provider
├── Tests/                 # Portable Node tests (*.test.mjs) and Playwright E2E (Tests/e2e/)
├── scripts/               # iOS E2E runner (scripts/e2e), ASC build-number resolver, and App Store screenshot scripts
└── docs/                  # Roadmap, release runbook, development guide, and screenshots
```

### Runtime topology

```mermaid
flowchart LR
    subgraph Host["Swift Host App (Nova macOS / iOS)"]
        UI["MinimalHostView / ContentView"] --> VM["NovaViewModel"]
        UI --> Status["ExtensionStatus (SFSafariExtensionManager)"]
        VM --> SearchSvc["SearchService (6 AI providers + DuckDuckGo)"]
        SearchSvc --> Keychain["Apple Keychain (com.nova.extension)"]
        SearchSvc --> Defaults["UserDefaults (provider, baseURL, model)"]
    end

    subgraph Ext["Safari Web Extension (Shared Extension)"]
        NewTab["newtab.html / newtab.js"] --> Bg["background.js Router"]
        Popup["popup.html / popup.js"] --> Bg
        Content["content.js (Active Tab Extractor)"] --> Bg
        Bg --> SharedJS["nova-shared.js (Provider & Prompt Core)"]
        Bg --> SessionStore["browser.storage.session (API keys & providerConfigs)"]
        Bg --> LocalStore["browser.storage.local (favorites, collections, summaries)"]
        NewTab --> LocalStore
        Bg -.-> NativeHandler["SafariWebExtensionHandler (Native Bridge)"]
    end

    subgraph Providers["Multi-Provider API Boundary"]
        PPLX["Perplexity (/v1/agent, /chat/completions)"]
        OpenAI["OpenAI / OpenRouter / Custom (/chat/completions)"]
        Anthropic["Anthropic (/messages)"]
        Gemini["Google Gemini (/models/{model}:generateContent)"]
        Web["DuckDuckGo API / Google Search"]
    end

    SearchSvc --> Providers
    Bg --> Providers
```

## Multi-provider AI architecture

Nova supports 6 AI providers across both the native Swift services ([`Shared (App)/SearchService.swift`](../Shared%20%28App%29/SearchService.swift), [`Shared (Extension)/Services/APIService.swift`](../Shared%20%28Extension%29/Services/APIService.swift)) and the Safari Web Extension ([`Shared (Extension)/Resources/nova-shared.js`](../Shared%20%28Extension%29/Resources/nova-shared.js), [`Shared (Extension)/Resources/background.js`](../Shared%20%28Extension%29/Resources/background.js)):

| Provider ID | Display name | Default base URL | Default model | Endpoint & auth header |
| --- | --- | --- | --- | --- |
| `perplexity` (default) | Perplexity | `https://api.perplexity.ai` | `sonar` | Search: `POST /v1/agent` (`Authorization: Bearer`); Summarize: `POST /chat/completions` (`Authorization: Bearer`) |
| `openai` | OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` | `POST /chat/completions` (`Authorization: Bearer`) |
| `anthropic` | Anthropic | `https://api.anthropic.com/v1` | `claude-3-5-haiku-latest` | `POST /messages` (`x-api-key`, `anthropic-version: 2023-06-01`) |
| `google` | Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `gemini-2.5-flash` | `POST /models/{model}:generateContent` (`x-goog-api-key`) |
| `openrouter` | OpenRouter | `https://openrouter.ai/api/v1` | `openai/gpt-4o-mini` | `POST /chat/completions` (`Authorization: Bearer`, `X-Title: Nova`) |
| `custom` | Custom (OpenAI-compatible) | Required (`http://` or `https://` URL) | Required | `POST {baseURL}/chat/completions` (`Authorization: Bearer`) |

### Extension host permissions

[`Shared (Extension)/Resources/manifest.json`](../Shared%20%28Extension%29/Resources/manifest.json) grants `storage`, `activeTab`, `scripting`, and `tabs` permissions alongside explicit `host_permissions` for the supported provider origins and local custom endpoints:

- `https://api.perplexity.ai/*`
- `https://api.openai.com/*`
- `https://api.anthropic.com/*`
- `https://generativelanguage.googleapis.com/*`
- `https://openrouter.ai/*`
- `http://localhost/*`
- `http://127.0.0.1/*`

Native macOS and iOS targets reach configured `http(s)` providers using the `com.apple.security.network.client` sandbox entitlement.

### Key and data storage boundaries

- **Native Swift targets (Keychain + `UserDefaults`):** [`KeychainHelper`](../Shared%20%28App%29/KeychainHelper.swift) stores API keys as `kSecClassGenericPassword` items under service `com.nova.extension` (`kSecAttrAccessibleAfterFirstUnlock`, plus optional `KeychainAccessGroup` from `Info.plist`). Perplexity uses account key `perplexityAPIKey` (migrated automatically from legacy `UserDefaults` by `APIService.migrateLegacyKey`); all other providers use `nova_api_key_<provider>`. Non-secret selections live in `UserDefaults.standard` (`nova_ai_provider`, `nova_ai_base_url_<provider>`, `nova_ai_model_<provider>`).
- **Safari Web Extension (`browser.storage.session` vs. `browser.storage.local`):** [`background.js`](../Shared%20%28Extension%29/Resources/background.js) keeps `aiProvider`, `providerConfigs`, and legacy `perplexityAPIKey` strictly in `browser.storage.session` (in memory for the current Safari session only; never written to disk). Workspace data (`favorites`, `collections`, `frequentlyVisited`, `searchHistory`, `searchMode`, and `savedSummaries` up to `MAX_SAVED_SUMMARIES = 100`) persists in `browser.storage.local` behind serialized write queues in `NovaStorage` (`nova-shared.js`) and `enqueueSummaryWrite` (`background.js`).
- **Prompt minimization:** `buildPrompt` in `nova-shared.js` strips credentials, query strings, and fragments from page URLs (`shareableURL`), and caps page context to 2,000 characters for contextual popup questions and 3,000 characters for page summaries.

## Prerequisites

- Xcode 16+ (with an iOS Simulator runtime for `scripts/e2e`)
- macOS 14.0+ (for native builds and tests)
- Node.js 22+ (for portable `node --test` suites and Playwright extension E2E)
- Python 3.10+ (for `scripts/e2e` and screenshot framing scripts)
- Apple Developer Account (for TestFlight / App Store distribution)

## Building

1. Open `Nova.xcodeproj` in Xcode.
2. Select the `Nova (macOS)` scheme.
3. Build and run (`⌘R`).

Build the Release configuration from the command line:

```sh
xcodebuild build -jobs 3 \
  -project Nova.xcodeproj \
  -scheme "Nova (macOS)" \
  -configuration Release \
  -destination "platform=macOS" \
  CODE_SIGNING_ALLOWED=NO
```

## Testing matrix

| Suite | Environment | Command | CI workflow |
| --- | --- | --- | --- |
| Portable Node unit & preflight tests (`Tests/*.test.mjs`) | Linux / macOS (Node 22+) | `node --test --test-concurrency=2 Tests/*.test.mjs` | [`.github/workflows/page-summary-tests.yml`](../.github/workflows/page-summary-tests.yml), [`release-checks.yml`](../.github/workflows/release-checks.yml) |
| Playwright Chromium extension E2E | Linux / macOS (Node 22+) | `node --test Tests/e2e/extension.e2e.mjs` | [`.github/workflows/e2e.yml`](../.github/workflows/e2e.yml), [`testflight.yml`](../.github/workflows/testflight.yml) |
| macOS native unit tests (`NovaTests`, `NovaExtensionTests`) | macOS (Xcode 16+) | `xcodebuild test -jobs 3 -parallel-testing-enabled NO -project Nova.xcodeproj -scheme "Nova (macOS)" -destination "platform=macOS" CODE_SIGNING_ALLOWED=NO` | [`.github/workflows/release-checks.yml`](../.github/workflows/release-checks.yml), [`testflight.yml`](../.github/workflows/testflight.yml) |
| iOS Simulator XCUITest journeys (`NovaUITests`) | macOS + iOS Simulator | `scripts/e2e` | [`.github/workflows/e2e.yml`](../.github/workflows/e2e.yml) |

### Portable Node tests

Run the full portable suite (search routing, multi-provider request/response parsing, background router, content extraction, dialogs, Markdown sanitizer, saved summaries, ASC build-number resolution, release preflight, Xcode test membership, and docs link verification):

```sh
node --test --test-concurrency=2 Tests/*.test.mjs
```

### Playwright Chromium extension E2E

Install the Playwright harness dependencies and Chromium once, then run [`Tests/e2e/extension.e2e.mjs`](../Tests/e2e/extension.e2e.mjs):

```sh
npm ci --prefix Tests/e2e
npx --prefix Tests/e2e playwright install chromium
node --test Tests/e2e/extension.e2e.mjs
```

These tests load the shipped `background.js`, `content.js`, `popup.js`, and `newtab.js` together (plus `axe-core` accessibility assertions). [`Tests/e2e/browser-shim.mjs`](../Tests/e2e/browser-shim.mjs) stands in for the browser APIs: it carries messages, storage, and tabs between pages and answers no extension message itself. Only the AI provider's network is mocked. Safari is not driven in CI, so check behavior that depends on Safari's own extension runtime — such as permissions, background suspension, and the new-tab override — by hand in Safari.

### Native macOS Xcode tests & synchronized groups

Run `NovaTests` and `NovaExtensionTests` on macOS:

```sh
xcodebuild test -jobs 3 -parallel-testing-enabled NO \
  -project Nova.xcodeproj \
  -scheme "Nova (macOS)" \
  -destination "platform=macOS" \
  CODE_SIGNING_ALLOWED=NO
```

`Nova.xcodeproj` uses Xcode 16 `PBXFileSystemSynchronizedRootGroup` folders for `Shared (App)`, `Shared (Extension)`, `macOS (App)`, `macOS (Extension)`, `iOS (App)`, `iOS (Extension)`, `NovaTests`, `NovaExtensionTests`, and `NovaUITests`. Any new `*Tests.swift` file added under `NovaTests/` or `NovaExtensionTests/` joins its test target automatically unless excluded by a `PBXFileSystemSynchronizedBuildFileExceptionSet` (`membershipExceptions`). [`Tests/xcode-test-membership.test.mjs`](../Tests/xcode-test-membership.test.mjs) guards against accidental exclusions by verifying that every `*Tests.swift` file in both folders has no `membershipExceptions` in [`Nova.xcodeproj/project.pbxproj`](../Nova.xcodeproj/project.pbxproj) and that both targets have `skipped = "NO"` in the `Nova (macOS)` scheme.

`NovaExtensionTests` has no host app and compiles the extension sources it tests directly, so add any newly tested extension source file outside its synchronized groups to that target.

## Address routing

Smart mode opens a typed address and sends everything else to AI or web search. The extension (`addressURL` in [`nova-shared.js`](../Shared%20%28Extension%29/Resources/nova-shared.js)) and the app (`SearchService.addressURL` in [`SearchService.swift`](../Shared%20%28App%29/SearchService.swift)) each decide this, and both are tested against [`Tests/fixtures/address-cases.json`](../Tests/fixtures/address-cases.json). To support a new site ending, add it to `hostEndings` in that fixture file and to the list in both sources. An address with `http://` or `https://` always opens, in every mode.

## Saved summaries (Safari extension)

The Safari extension popup persists saved summaries in `browser.storage.local` under `savedSummaries` (`{ id, url, title, summary, createdAt }`, up to 100 entries) via `background.js` actions (`saveSummary`, `getSummaries`, `restoreSummary`, `deleteSummary`):

1. Generate a summary in the toolbar popup and click **Save Summary** to store or update it by `id`.
2. Reopen the popup (including after quitting and relaunching Safari/Nova) to see entries listed under **Saved Summaries**.
3. Click a saved entry to reopen it in the sanitized Markdown summary viewer, or click **Delete** (with Undo support via `restoreSummary`) to remove it from persistent storage.

## App Store screenshot

Run `bash scripts/app_store_screenshots.sh` ([`scripts/app_store_screenshots.sh`](../scripts/app_store_screenshots.sh)) on a clean Mac test account with Xcode, `uv`, and Screen Recording access. The script builds the macOS host in Release, captures only its new setup window, and frames it at 2880 × 1800 in `docs/app-store/screenshots/macos`. Review the image before committing.

## iPhone end-to-end tests

Run [`scripts/e2e`](../scripts/e2e) on macOS with Python 3.10+, Xcode 16+, and a compatible iOS simulator runtime for iPhone 16 Pro Max. The command creates a fresh simulator, runs `NovaUITests/NovaUITests` serially (`-parallel-testing-enabled NO`), verifies the pass and skip counts via `xcrun xcresulttool`, and removes its simulator and build artifacts on exit. The journeys cover:

- Submitting an AI search without credentials, saving Web as the preferred mode, and verifying the default survives a cold relaunch.
- Reading a Web answer from an ephemeral loopback HTTP server, switching to AI to verify the missing-key error replaces the old answer, and recovering in Web.
- Saving an API key in Settings, rendering an AI answer and cited source, following a related question, keeping the key across relaunch with Smart mode routing, and handling a 401 unauthorized response.
- Submitting a newer search while an earlier request is still in flight and verifying the slower reply never replaces the newer answer.
- Changing the default mode in Settings and seeing it apply at once, unless a mode was picked by hand.
- Entering a local address and verifying it hands off to Safari.

Only Debug simulator builds accept the local loopback ports (`NOVA_AI_TEST_PORT`, `NOVA_WEB_TEST_PORT`) and state-reset flag (`NOVA_UI_TEST_RESET=1`). No provider key, public search request, or Safari extension activation is needed.
