# Development

## Architecture

```text
.
├── Nova.xcodeproj/        # Xcode project and shared iOS/macOS schemes
├── Shared (App)/          # Shared SwiftUI app views, NovaViewModel, SearchService, KeychainHelper, WebView host, assets
├── Shared (Extension)/    # SafariWebExtensionHandler, Models, Services, SwiftUI Views, and Safari web Resources
├── macOS (App)/           # macOS app entry point, ExportOptions-AppStore.plist, storyboard, and entitlements
├── macOS (Extension)/     # macOS Safari extension Info.plist and entitlements
├── iOS (App)/             # iOS app entry point, delegates, and storyboards
├── iOS (Extension)/       # iOS Safari extension Info.plist
├── NovaTests/             # Host app Swift unit tests (PageSummary, SearchService, NovaViewModel, KeychainHelper, models)
├── NovaExtensionTests/    # Extension Swift unit tests (APIService, StorageService, SafariWebExtensionHandler)
├── NovaUITests/           # iPhone XCUITest journeys and local loopback provider
├── Tests/                 # Portable Node tests (*.test.mjs), shared address fixtures, and Playwright E2E suite
├── scripts/               # E2E runner (scripts/e2e), ASC build-number resolver, and App Store screenshot scripts
└── docs/                  # Roadmap, release runbook, development guide, and screenshots
```

### Safari Web Extension modules

All shipped web extension assets live in [`Shared (Extension)/Resources/`](../Shared%20%28Extension%29/Resources/manifest.json):

- `nova-shared.js`: shared URL/address router (`HOST_ENDINGS`, `addressURL`, `NovaSearch`), multi-provider request/response builders (`AI_PROVIDERS`, `normalizeProviderConfig`, `buildProviderRequest`, `parseProviderResponse`, `requestAISearch`), prompt privacy sanitizer (`buildPrompt`), and serialized storage wrapper (`NovaStorage`).
- `background.js`: service worker/background script routing popup/content messages, managing session-stored provider configs, executing summarization/search requests with body-read timeouts, and serializing saved-summary persistence (`saveSummary`, `getSummaries`, `deleteSummary`, `restoreSummary`).
- `provider-stream.js`: streams AI answers to the new tab and reads each provider's server-sent events.
- `content.js`: visible article/main content extractor with style memoization and early-stop truncation (`MAX_CONTENT_LENGTH = 8000`).
- `newtab.html` / `newtab.js` / `newtab.css`: new tab page with Smart/AI/Web search, provider quick-switcher, keyboard shortcuts, favorites, collections with Undo, and accessible dialogs.
- `popup.html` / `popup.js` / `popup.css`: toolbar popup for page summarization, page-scoped Q&A with explicit "Include this page" sharing controls, saved summaries, and multi-provider settings.
- `dialogs.js`, `markdown-renderer.js`, `theme.css`: shared modal dialogs, Undo toast queue, XSS-safe Markdown renderer, and light/dark/high-contrast CSS tokens.

## Multi-provider AI support

Nova supports six AI providers across both the Safari extension (`AI_PROVIDERS` in [`Shared (Extension)/Resources/nova-shared.js`](../Shared%20%28Extension%29/Resources/nova-shared.js)) and the native Swift targets ([`Shared (App)/SearchService.swift`](../Shared%20%28App%29/SearchService.swift) and [`Shared (Extension)/Services/APIService.swift`](../Shared%20%28Extension%29/Services/APIService.swift)):

| Provider ID | Display Name | Default Base URL | Default Model | Auth / Protocol |
| --- | --- | --- | --- | --- |
| `perplexity` | Perplexity | `https://api.perplexity.ai` | `sonar` | Bearer token (`/v1/agent` search, `/chat/completions` summarize) |
| `openai` | OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` | Bearer token (`/chat/completions`) |
| `anthropic` | Anthropic | `https://api.anthropic.com/v1` | `claude-haiku-5-5` | `x-api-key` + `anthropic-version: 2023-06-01` (`/messages`) |
| `google` | Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `gemini-2.5-flash` | `x-goog-api-key` (`/models/{model}:generateContent`) |
| `openrouter` | OpenRouter | `https://openrouter.ai/api/v1` | `openai/gpt-4o-mini` | Bearer token + `X-Title: Nova` (`/chat/completions`) |
| `custom` | Custom (OpenAI-compatible) | User-supplied `http(s)://` URL (required) | User-supplied model (required) | Bearer token (`/chat/completions`) |

Credential boundaries:
- `background.js` caches AI answers for five minutes in `browser.storage.session` under `aiResponseCache`, because Safari unloads the idle background page and its memory. Cache keys hold fingerprints of the API key and prompt, never their text. Changing the provider or its settings clears the cache.
- The Safari extension stores active provider keys in `browser.storage.session` (cleared when Safari quits) and never writes keys to `browser.storage.local`.
- The native macOS/iOS app and extension store per-provider keys in the system Keychain (`KeychainHelper`) and keep non-secret base URL / model preferences in `UserDefaults`.

## Prerequisites

- Node.js 22+ (for portable unit tests and Playwright extension E2E)
- Xcode 16+ (Xcode 26 for `scripts/e2e` simulator journeys)
- macOS 14.0+ (for native builds and tests)
- Apple Developer Account (for TestFlight and App Store distribution)

## Building

1. Open `Nova.xcodeproj` in Xcode.
2. Select the `Nova (macOS)` scheme.
3. Build and run (`⌘R`).

Build the Release configuration from the command line:

```sh
xcodebuild -project Nova.xcodeproj -scheme "Nova (macOS)" -configuration Release -destination "platform=macOS" CODE_SIGNING_ALLOWED=NO build
```

## Testing

### Portable Node unit tests

Runs all `Tests/*.test.mjs` suites without a live API key or Safari (search routing, multi-provider request/response parsing, storage serialization, dialogs, Markdown renderer, content extraction, popup, new tab, release preflight, ASC build-number resolver, Xcode test membership, and docs link verification):

```sh
node --test --test-concurrency=2 Tests/*.test.mjs
```

### Extension Playwright E2E tests (Chromium)

```sh
npm ci --prefix Tests/e2e
npx --prefix Tests/e2e playwright install chromium
node --test Tests/e2e/extension.e2e.mjs
```

These load the shipped `background.js`, `content.js`, `popup.js`, `newtab.js`, `dialogs.js`, and `markdown-renderer.js`. [`Tests/e2e/browser-shim.mjs`](../Tests/e2e/browser-shim.mjs) stands in for the browser: it carries messages, storage, and tabs between pages and answers no extension message itself. Only the AI provider's network is mocked. Safari is not driven in CI, so check behavior that depends on Safari's own extension runtime (permissions, background suspension, new-tab override) by hand in Safari.

### Native Swift unit tests (`NovaTests` and `NovaExtensionTests`)

```sh
xcodebuild test -jobs 3 -parallel-testing-enabled NO \
  -project Nova.xcodeproj -scheme "Nova (macOS)" -destination "platform=macOS" \
  CODE_SIGNING_ALLOWED=NO
```

`NovaExtensionTests` has no host app. It compiles the extension sources it tests directly (`SharedModels.swift`, `PageSummary.swift`, `APIService.swift`, `KeychainHelper.swift`, `StorageService.swift`, `SafariWebExtensionHandler.swift`), so add any newly tested extension source file to that target in [`Nova.xcodeproj/project.pbxproj`](../Nova.xcodeproj/project.pbxproj). `Tests/xcode-test-membership.test.mjs` verifies that every `*Tests.swift` file in `NovaTests/` and `NovaExtensionTests/` runs under the `Nova (macOS)` scheme.

### iPhone end-to-end tests (`NovaUITests`)

Run [`scripts/e2e`](../scripts/e2e) on macOS with Python 3.10+, Xcode 26, and a compatible iOS simulator runtime for iPhone 16 Pro Max. The command creates a fresh simulator, runs XCUITest serially, checks the pass count, and removes its simulator and build artifacts on exit. The journeys cover:

- Submitting an AI search without credentials, saving Web as the preferred mode, and verifying the default survives a cold relaunch.
- Reading a Web answer from an ephemeral loopback HTTP server, switching to AI to verify the missing-key error replaces the old answer, and recovering in Web.
- Saving an API key in Settings, rendering an AI answer and cited source, following a related question, keeping the key across relaunch with Smart mode routing, and handling a 401 unauthorized response.
- Submitting a newer search while an earlier request is still in flight and verifying the slower reply never replaces the newer answer.
- Changing the default mode in Settings and seeing it apply at once, unless a mode was picked by hand.
- Entering a local address and verifying it hands off to Safari.
- Preserving reserved query characters (`&`, `+`) and keeping email addresses in web search.

Only Debug simulator builds accept the local loopback ports and state-reset flag. No provider key, public search request, or Safari extension activation is needed.

## Address routing

Smart mode opens a typed address and sends everything else to AI or web search. The extension (`addressURL` in [`Shared (Extension)/Resources/nova-shared.js`](../Shared%20%28Extension%29/Resources/nova-shared.js)) and the app (`SearchService.addressURL` in [`Shared (App)/SearchService.swift`](../Shared%20%28App%29/SearchService.swift)) each decide this, and both are tested against [`Tests/fixtures/address-cases.json`](../Tests/fixtures/address-cases.json). To support a new site ending, add it to `hostEndings` in that file and to the list in both sources. An address with `http://` or `https://` always opens, in every mode.

The new tab shows AI answers as the provider writes them. `provider-stream.js` turns on streaming and reads each provider's events; requests and whole replies stay in `nova-shared.js`. A new provider needs an entry in both. The popup and the app still wait for the whole reply.

## Saved summaries (Safari extension)

The Safari extension popup persists saved summaries in `browser.storage.local` under `savedSummaries` (`{ id, url, title, summary, createdAt }`) via `background.js` actions (`saveSummary`, `getSummaries`, `deleteSummary`, `restoreSummary`):

1. Generate a summary in the toolbar popup and click **Save Summary** to store or update it by `id`.
2. Reopen the popup (including after quitting and relaunching Safari/Nova) to see entries listed under **Saved Summaries**.
3. Click a saved entry to reopen it in the sanitized Markdown summary viewer, or click **Delete** (with Undo support) to remove it from persistent storage.

## App Store screenshot

Run `bash scripts/app_store_screenshots.sh` on a clean Mac test account with Xcode, `uv`, and Screen Recording access. The script builds the macOS host in Release, captures only its new setup window, and frames it at 2880 × 1800 in `docs/app-store/screenshots/macos`. Review the image before committing. See also the [release runbook](RELEASING.md) and [roadmap](ROADMAP.md).
