# Nova go-live roadmap

The working sequence is the macOS app and its bundled Safari extension as the primary release target, followed by TestFlight and App Store distribution. [Release runbook](RELEASING.md)

## Shipped scope and recent milestones

The repository contains a SwiftUI macOS host (`Nova (macOS)`), work-in-progress iOS targets (`iOS (App)/`, `iOS (Extension)/`), and a shared Safari extension providing a new-tab page, Smart/AI/Web search, favorites, collections, search history, and page summarization. [Extension manifest](../Shared%20%28Extension%29/Resources/manifest.json) · [Issues](https://github.com/andrew-bierman/nova/issues) · [Releases](https://github.com/andrew-bierman/nova/releases)

Recent merged work on `main`:

- **Search, models, and security:** [PR #42](https://github.com/andrew-bierman/nova/pull/42) restored Perplexity Agent API search, [PR #41](https://github.com/andrew-bierman/nova/pull/41) preserved `PageSummary` identity and native test membership, [PR #47](https://github.com/andrew-bierman/nova/pull/47) added Perplexity API-key rotation coverage, [PR #49](https://github.com/andrew-bierman/nova/pull/49) added persisted `Collection` and `Favorite` UUID regression tests ([#48](https://github.com/andrew-bierman/nova/pull/48) closed as overlapping), and [PR #53](https://github.com/andrew-bierman/nova/pull/53) fixed `background.js` log redaction with a portable regression test.
- **UI tests and E2E:** [PR #52](https://github.com/andrew-bierman/nova/pull/52) and [PR #56](https://github.com/andrew-bierman/nova/pull/56) added iPhone 16 Pro Max simulator E2E journeys in `NovaUITests` and cancelled superseded searches ([#51](https://github.com/andrew-bierman/nova/pull/51) closed).
- **Docs, assets, and licensing:** [PR #45](https://github.com/andrew-bierman/nova/pull/45) added the release runbook, [PR #50](https://github.com/andrew-bierman/nova/pull/50) captured the Mac setup screenshot, [PR #54](https://github.com/andrew-bierman/nova/pull/54) added the MIT `LICENSE`, and [PR #57](https://github.com/andrew-bierman/nova/pull/57) streamlined `README.md` and moved contributor instructions to [docs/development.md](development.md).

## Current CI on `main`

`main` is green across the active GitHub Actions workflows:

- **`PageSummary tests`** ([`.github/workflows/page-summary-tests.yml`](../.github/workflows/page-summary-tests.yml)): runs `Tests/agent-search.test.mjs` on `ubuntu-latest` and `NovaTests/PageSummaryTests` on `macos-15`.
- **`E2E`** ([`.github/workflows/e2e.yml`](../.github/workflows/e2e.yml)): runs `scripts/e2e` iPhone simulator journeys on `macos-15`.
- **`Release checks`** ([`.github/workflows/release-checks.yml`](../.github/workflows/release-checks.yml)): runs `Tests/agent-search.test.mjs` and the full `Nova (macOS)` `xcodebuild test` suite on `macos-15` (currently scoped to extension/test paths and manual dispatch; broader trigger coverage is tracked in [#60](https://github.com/andrew-bierman/nova/issues/60)).

## Remaining launch gates

1. **Fix iOS popup recursion and complete saved summaries** ([#58](https://github.com/andrew-bierman/nova/issues/58), [#59](https://github.com/andrew-bierman/nova/issues/59)): resolve the `PopupView` background color recursion on iOS and verify the full save, reopen, and delete flow for saved summaries across app relaunch.
2. **Expand CI and portable JS test coverage** ([#60](https://github.com/andrew-bierman/nova/issues/60), [#61](https://github.com/andrew-bierman/nova/issues/61)): broaden `release-checks.yml` triggers and Release build verification, and add portable Node unit tests for `markdown-renderer.js`, `nova-shared.js`, `popup.js`, and `background.js`.
3. **Qualify one Mac release candidate** ([#63](https://github.com/andrew-bierman/nova/issues/63)): record the candidate SHA, green CI across all workflows (`NovaTests`, `NovaUITests`, `Tests/*.test.mjs`), Release build, and embedded extension validation per the [release runbook](RELEASING.md).
4. **Distribute to TestFlight and App Store** ([#63](https://github.com/andrew-bierman/nova/issues/63)): verify TestFlight/App Store Connect signing (`andrewbierman.nova` / `andrewbierman.nova.Extension`), archive, and canonical metadata (Privacy Policy URL `https://biermancollective.com/privacy-policy`, Support URL `https://github.com/andrew-bierman/nova/issues`), then upload and distribute.
