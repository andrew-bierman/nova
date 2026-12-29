# Nova go-live roadmap

The working sequence is the macOS app and its bundled Safari extension as the primary release target, followed by TestFlight and App Store distribution. [Release runbook](RELEASING.md) · [Development guide](development.md)

## Shipped scope and recent milestones

The repository contains a SwiftUI macOS host (`Nova (macOS)`), work-in-progress iOS targets (`iOS (App)/`, `iOS (Extension)/`), and a shared Safari Web Extension providing a new-tab page, Smart/AI/Web search across 6 AI providers, favorites, collections, search history, and page summarization. [Extension manifest](../Shared%20%28Extension%29/Resources/manifest.json) · [Issues](https://github.com/andrew-bierman/nova/issues) · [Releases](https://github.com/andrew-bierman/nova/releases)

Recent merged work on `main`:

- **Multi-provider AI & repository polish:** [PR #101](https://github.com/andrew-bierman/nova/pull/101) added bring-your-own-key support for all 6 AI providers (Perplexity, OpenAI, Anthropic, Google Gemini, OpenRouter, and custom OpenAI-compatible endpoints) across `SearchService`, `APIService`, `nova-shared.js`, `background.js`, popup, and new-tab settings, alongside [`CONTRIBUTING.md`](../CONTRIBUTING.md), `.env.example`, and `Tests/multi-provider.test.mjs`.
- **Search routing, storage concurrency, and runtime reliability:** [PR #99](https://github.com/andrew-bierman/nova/pull/99) fixed search routing edge cases, storage concurrency races, and error handling across `nova-shared.js`, `background.js`, and `newtab.js` with regression tests. [PR #108](https://github.com/andrew-bierman/nova/pull/108) made `NovaViewModel` testable, hardened collections persistence, and added `NovaViewModelTests`.
- **Portable test coverage & release preflight:** [PR #106](https://github.com/andrew-bierman/nova/pull/106) expanded Markdown renderer edge-case tests (`Tests/markdown-renderer.test.mjs`), [PR #105](https://github.com/andrew-bierman/nova/pull/105) and [PR #109](https://github.com/andrew-bierman/nova/pull/109) built portable dialog unit coverage (including focus-visible toast retention and backdrop click guards in `Tests/dialogs.test.mjs`), and [PR #107](https://github.com/andrew-bierman/nova/pull/107) added macOS release preflight verification in [`Tests/release-preflight.test.mjs`](../Tests/release-preflight.test.mjs).
- **Automated versioning & TestFlight build hygiene:** [PR #97](https://github.com/andrew-bierman/nova/pull/97) added tag-on-merge versioning ([`.github/workflows/version.yml`](../.github/workflows/version.yml), [`.github/version.json`](../.github/version.json)) and tag-gated TestFlight archives, and [PR #104](https://github.com/andrew-bierman/nova/pull/104) added App Store Connect build-number resolution ([`scripts/resolve-asc-build-number.mjs`](../scripts/resolve-asc-build-number.mjs)) and macOS export compliance declarations.
- **Browser & simulator E2E:** [PR #83](https://github.com/andrew-bierman/nova/pull/83) introduced the Playwright Chromium extension E2E suite ([`Tests/e2e/extension.e2e.mjs`](../Tests/e2e/extension.e2e.mjs)) in CI, [PR #93](https://github.com/andrew-bierman/nova/pull/93) ran the shipped extension scripts together and gated TestFlight uploads on tests, and [PR #52](https://github.com/andrew-bierman/nova/pull/52) / [PR #56](https://github.com/andrew-bierman/nova/pull/56) / [PR #102](https://github.com/andrew-bierman/nova/pull/102) hardened iPhone 16 Pro Max simulator journeys in `NovaUITests` (`scripts/e2e`).
- **Trustworthy search, collections, and privacy:** [PR #94](https://github.com/andrew-bierman/nova/pull/94) opens typed addresses only in Smart mode, [PR #95](https://github.com/andrew-bierman/nova/pull/95) shows and limits what a page question shares while removing remote site icons, and [PR #96](https://github.com/andrew-bierman/nova/pull/96) added usable collections, Undo, dark mode, keyboard access, and live Safari extension status in the Mac host app.
- **Foundational search, models, and docs:** [PR #41](https://github.com/andrew-bierman/nova/pull/41), [PR #42](https://github.com/andrew-bierman/nova/pull/42), [PR #47](https://github.com/andrew-bierman/nova/pull/47), [PR #49](https://github.com/andrew-bierman/nova/pull/49), and [PR #53](https://github.com/andrew-bierman/nova/pull/53) restored Perplexity Agent API search, preserved persisted `PageSummary`/`Collection`/`Favorite` identities, and hardened key rotation and log redaction; [PR #45](https://github.com/andrew-bierman/nova/pull/45), [PR #50](https://github.com/andrew-bierman/nova/pull/50), [PR #54](https://github.com/andrew-bierman/nova/pull/54), and [PR #57](https://github.com/andrew-bierman/nova/pull/57) established the release runbook, Mac setup screenshot, MIT license, and [development guide](development.md).
- **Earlier launch gates, now closed:** iOS popup recursion ([#58](https://github.com/andrew-bierman/nova/issues/58)), saved summaries ([#59](https://github.com/andrew-bierman/nova/issues/59)), Release checks coverage ([#60](https://github.com/andrew-bierman/nova/issues/60)), and portable JavaScript tests ([#61](https://github.com/andrew-bierman/nova/issues/61)).

## Next engineering tracks

Active post-multi-provider engineering tracks open on the tracker:

- **Multi-provider UX, keyboard navigation & accessibility:**
  - [#110](https://github.com/andrew-bierman/nova/issues/110) — Popup multi-provider model presets, connection check, summary search/export, and keyboard accessibility.
  - [#111](https://github.com/andrew-bierman/nova/issues/111) — New Tab keyboard shortcuts, provider quick-switcher, ARIA landmarks, and reduced-motion polish.
  - [#113](https://github.com/andrew-bierman/nova/issues/113) — macOS/iOS host app multi-provider settings polish, keyboard shortcuts, VoiceOver accessibility, and host diagnostics.
  - [#117](https://github.com/andrew-bierman/nova/issues/117) — Dialog focus-trapping, rich safe Markdown rendering (tables, blockquotes, strikethrough), and high-contrast theme tokens.
- **Extension resilience, caching & content extraction:**
  - [#112](https://github.com/andrew-bierman/nova/issues/112) — Extension core LRU TTL caching, in-flight request deduplication, 429/5xx retry backoff, and richer content extraction.
- **Swift services, host platform & SwiftUI extension views:**
  - [#114](https://github.com/andrew-bierman/nova/issues/114) — Swift services response caching, retry/backoff, configuration diagnostics, and native bridge expansion.
  - [#116](https://github.com/andrew-bierman/nova/issues/116) — Modernize SwiftUI extension views (`PopupView`, `NewTabView`, `SettingsView`) with multi-provider UX, summary search/export, and accessibility.
  - [#118](https://github.com/andrew-bierman/nova/issues/118) — Harden Safari host WebView (CSP, accessibility, reduced-motion), `NovaModels` helpers, Keychain batch operations, and `AppConfig` updates.
- **E2E, CI & documentation quality:**
  - [#115](https://github.com/andrew-bierman/nova/issues/115) — Expand multi-provider Playwright E2E, iOS XCUITest journeys, and harden GitHub Actions workflows.
  - [#119](https://github.com/andrew-bierman/nova/issues/119) — Refresh `ROADMAP.md`, `development.md`, and `RELEASING.md` for the multi-provider architecture and CI/E2E matrix, backed by [`Tests/docs-links.test.mjs`](../Tests/docs-links.test.mjs).

## Current CI on `main`

`main` is verified across five GitHub Actions workflows:

- **`PageSummary tests`** ([`.github/workflows/page-summary-tests.yml`](../.github/workflows/page-summary-tests.yml)): runs the portable Node suite (`Tests/*.test.mjs`) on `ubuntu-latest` and `NovaTests/PageSummaryTests` on `macos-15`.
- **`E2E`** ([`.github/workflows/e2e.yml`](../.github/workflows/e2e.yml)): runs the Playwright Chromium extension suite (`Tests/e2e/extension.e2e.mjs`) on `ubuntu-latest` and the [`scripts/e2e`](../scripts/e2e) iPhone 16 Pro Max simulator journeys on `macos-15`.
- **`Release checks`** ([`.github/workflows/release-checks.yml`](../.github/workflows/release-checks.yml)): runs the portable suite (`Tests/*.test.mjs`, including [`Tests/release-preflight.test.mjs`](../Tests/release-preflight.test.mjs)), full `Nova (macOS)` `xcodebuild test` (`NovaTests` + `NovaExtensionTests`), and a macOS Release build on `macos-15`.
- **`Version`** ([`.github/workflows/version.yml`](../.github/workflows/version.yml)): waits for `release-checks.yml` and `e2e.yml` on `main` merges, then stamps and tags `vX.Y.Z` per [`.github/version.json`](../.github/version.json).
- **`TestFlight Release`** ([`.github/workflows/testflight.yml`](../.github/workflows/testflight.yml)): manually dispatched on a `vX.Y.Z` tag (or triggered by pushing a `v*` tag); re-verifies portable tests, Playwright E2E, and macOS native tests before archiving and uploading to TestFlight.

## Remaining launch gates

1. **Qualify one Mac release candidate** ([#63](https://github.com/andrew-bierman/nova/issues/63), Andrew-owned): select a tagged release commit (`vX.Y.Z`) created from a green `main` merge across `Release checks`, `E2E`, and `PageSummary tests`, and confirm [`Tests/release-preflight.test.mjs`](../Tests/release-preflight.test.mjs) and Release archive checks pass per the [release runbook](RELEASING.md).
2. **Distribute to TestFlight and App Store** ([#63](https://github.com/andrew-bierman/nova/issues/63), Andrew-owned): run [`testflight.yml`](../.github/workflows/testflight.yml) on the qualified `vX.Y.Z` tag (or archive/upload in Xcode Organizer), verify App Store Connect signing (`andrewbierman.nova` / `andrewbierman.nova.Extension`, team `666HGMV2LU`) and canonical metadata (Privacy Policy URL `https://biermancollective.com/privacy-policy`, Support URL `https://github.com/andrew-bierman/nova/issues`), then submit for App Review.
3. **Publish the privacy policy:** copy [`PRIVACY_POLICY.md`](../PRIVACY_POLICY.md) to `https://biermancollective.com/privacy-policy` before release, because the app links there.
