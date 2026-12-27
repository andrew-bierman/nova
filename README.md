<p align="center"><img src="Shared (App)/Assets.xcassets/AppIcon.appiconset/icon-256.png" width="96" alt="Nova icon"></p>

# Nova

Nova is a Safari extension for macOS (with work-in-progress iOS app and extension targets in the repository) that replaces the new tab page with a search box. Ask a question and get an answer from Perplexity (with your own API key), or run a normal web search. Smart mode picks for you.

Not on the App Store yet — build from source for now.

![Nova setup on macOS](docs/app-store/screenshots/macos/01-setup.png)

## Features

- Smart, AI and Web search modes.
- New tab page with favorites, collections and search history.
- No analytics. Your data stays on your device, except what you search or ask, which goes to the search provider. The popup shows when a page is included.

## Requirements

macOS 13+, Safari 16+, and a [Perplexity API key](https://www.perplexity.ai/settings/api) for AI answers. Requires Xcode 16+ to build from source (including the WIP iOS targets in `iOS (App)/` and `iOS (Extension)/`).

## Build

```sh
git clone https://github.com/andrew-bierman/nova.git
cd nova
open Nova.xcodeproj
```

Run the `Nova (macOS)` scheme (primary target), then enable Nova in Safari → Settings → Extensions. An iOS target (`Nova (iOS)`) is also included as work in progress and exercised by `NovaUITests`.

Tests and screenshot scripts: [docs/development.md](docs/development.md).

## Privacy

See [PRIVACY_POLICY.md](PRIVACY_POLICY.md).

## License

MIT — see [LICENSE](LICENSE).
