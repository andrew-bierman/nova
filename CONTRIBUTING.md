# Contributing to Nova

Thank you for your interest in contributing to Nova!

## Prerequisites

- **Node.js 22+** (for portable extension unit tests and Playwright E2E tests)
- **macOS 14.0+ & Xcode 16+** (for building and testing `Nova (macOS)` and `Nova (iOS)` native targets)

## Getting Started

1. Clone the repository and create a branch from `origin/main` (or use an isolated git worktree).
2. Review [docs/development.md](docs/development.md) for the repository layout and architecture.
3. Keep `Tests/fixtures/address-cases.json`, `HOST_ENDINGS` in `Shared (Extension)/Resources/nova-shared.js`, and `SearchService.hostEndings` in `Shared (App)/SearchService.swift` in sync when changing address routing.

## Running Tests

### Portable JavaScript / Extension Unit Tests (Linux & macOS)

```sh
node --test --test-concurrency=2 Tests/*.test.mjs
```

### Extension End-to-End Tests (Playwright + Chromium)

```sh
npm ci --prefix Tests/e2e
npx --prefix Tests/e2e playwright install chromium
node --test Tests/e2e/extension.e2e.mjs
```

### Native Swift Unit Tests (macOS)

```sh
xcodebuild test -project Nova.xcodeproj -scheme "Nova (macOS)" -destination "platform=macOS" CODE_SIGNING_ALLOWED=NO
```

Note: `NovaExtensionTests` compiles extension Swift sources directly without a host app. If you add a new Swift file under `Shared (Extension)/` that is tested there, add it to the `NovaExtensionTests` target in `Nova.xcodeproj`.

## Pull Requests

- Keep changes focused and include unit tests for new behavior or bug fixes.
- Ensure `node --test --test-concurrency=2 Tests/*.test.mjs` and `git diff --check origin/main...HEAD` pass before opening a PR.
- Never commit real API keys, tokens, or raw provider/page outputs in test fixtures or logs.
