# Development

## Architecture

```text
.
├── Nova.xcodeproj/        # Xcode project and shared iOS/macOS schemes
├── Shared (App)/          # Shared SwiftUI app views, NovaViewModel, SearchService, KeychainHelper, assets
├── Shared (Extension)/    # SafariWebExtensionHandler, Models, Services, Views, and web Resources
├── macOS (App)/           # macOS app entry point, storyboard, and entitlements
├── macOS (Extension)/     # macOS Safari extension Info.plist and entitlements
├── iOS (App)/             # iOS app entry point, delegates, and storyboards
├── iOS (Extension)/       # iOS Safari extension Info.plist
├── NovaTests/             # Host app Swift unit tests (PageSummary, SearchService, KeychainHelper, models)
├── NovaExtensionTests/    # Extension Swift unit tests (APIService, StorageService, SafariWebExtensionHandler)
├── NovaUITests/           # iPhone XCUITest journeys and local loopback provider
├── Tests/                 # Portable Node tests (*.test.mjs)
├── scripts/               # E2E runner (scripts/e2e) and App Store screenshot scripts
└── docs/                  # Roadmap, release runbook, development guide, and screenshots
```

## Prerequisites

- Xcode 16+
- macOS 14.0+ (for development)
- Apple Developer Account (for distribution)

## Building

1. Open `Nova.xcodeproj` in Xcode.
2. Select the `Nova (macOS)` scheme.
3. Build and run (`⌘R`).

Build the Release configuration from the command line:

```sh
xcodebuild -scheme "Nova (macOS)" -configuration Release build
```

## Testing

Run the portable Node tests:

```sh
node --test --test-concurrency=2 Tests/*.test.mjs
```

Run the extension end-to-end tests in Chromium:

```sh
npm ci --prefix Tests/e2e
npx --prefix Tests/e2e playwright install chromium
node --test Tests/e2e/extension.e2e.mjs
```

These load the shipped `background.js`, `content.js`, `popup.js` and `newtab.js`. `Tests/e2e/browser-shim.mjs` stands in for the browser: it carries messages, storage and tabs between the pages and answers no extension message itself. Only the AI provider's network is mocked. Safari is not driven in CI, so check behavior that depends on Safari's own extension runtime, such as permissions, background suspension and the new-tab override, by hand in Safari.

Run the `NovaTests` and `NovaExtensionTests` targets on macOS:

```sh
xcodebuild -scheme "Nova (macOS)" -destination "platform=macOS" test
```

`NovaExtensionTests` has no host app. It compiles the extension sources it tests directly, so add any newly tested extension file to that target.

## Address routing

Smart mode opens a typed address and sends everything else to AI or web search. The extension (`addressURL` in `nova-shared.js`) and the app (`SearchService.addressURL`) each decide this, and both are tested against `Tests/fixtures/address-cases.json`. To support a new site ending, add it to `hostEndings` in that file and to the list in both sources. An address with `http://` or `https://` always opens, in every mode.

The new tab shows AI answers as the provider writes them. `provider-stream.js` turns on streaming and reads each provider's events; requests and whole replies stay in `nova-shared.js`. A new provider needs an entry in both. The popup and the app still wait for the whole reply.

## Saved summaries (Safari extension)

The Safari extension popup persists saved summaries in `browser.storage.local` under `savedSummaries` (`{ id, url, title, summary, createdAt }`) via `background.js` actions (`saveSummary`, `getSummaries`, `deleteSummary`):

1. Generate a summary in the toolbar popup and click **Save Summary** to store or update it by `id`.
2. Reopen the popup (including after quitting and relaunching Safari/Nova) to see entries listed under **Saved Summaries**.
3. Click a saved entry to reopen it in the sanitized Markdown summary viewer, or click **Delete** to remove it from persistent storage.

## App Store screenshot

Run `bash scripts/app_store_screenshots.sh` on a clean Mac test account with Xcode, uv and Screen Recording access. The script builds the macOS host in Release, captures only its new setup window and frames it at 2880 × 1800 in `docs/app-store/screenshots/macos`. Review the image before committing.

## iPhone end-to-end tests

Run `scripts/e2e` on macOS with Python 3.10+, Xcode 26 and a compatible iOS simulator runtime for iPhone 16 Pro Max. The command creates a fresh simulator, runs XCUITest serially, checks the pass count, and removes its simulator and build artifacts on exit. The journeys cover:

- Submitting an AI search without credentials, saving Web as the preferred mode, and verifying the default survives a cold relaunch.
- Reading a Web answer from an ephemeral loopback HTTP server, switching to AI to verify the missing-key error replaces the old answer, and recovering in Web.
- Saving an API key in Settings, rendering an AI answer and cited source, following a related question, keeping the key across relaunch with Smart mode routing, and handling a 401 unauthorized response.
- Submitting a newer search while an earlier request is still in flight and verifying the slower reply never replaces the newer answer.
- Changing the default mode in Settings and seeing it apply at once, unless a mode was picked by hand.
- Entering a local address and verifying it hands off to Safari.

Only Debug simulator builds accept the local loopback ports and state-reset flag. No provider key, public search request or Safari extension activation is needed.
