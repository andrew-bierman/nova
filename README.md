<p align="center"><img src="Shared (App)/Assets.xcassets/AppIcon.appiconset/icon-256.png" width="96" alt="Nova icon"></p>

# Nova

Nova is a Safari extension for macOS that replaces the new tab page with a search box. Ask a question and get an answer from Perplexity (with your own API key), or run a normal web search. Smart mode picks for you.

Not on the App Store yet — build from source for now.

![Nova setup on macOS](docs/app-store/screenshots/macos/01-setup.png)

## Features

- Smart, AI and Web search modes.
- New tab page with favorites, collections and search history.
- Your API key and data stay on your Mac. No analytics.

## Requirements

macOS 13+, Safari 16+, and a [Perplexity API key](https://www.perplexity.ai/settings/api) for AI answers.

## Build

```sh
git clone https://github.com/andrew-bierman/nova.git
cd nova
open Nova.xcodeproj
```

Run the "Nova (macOS)" scheme, then enable Nova in Safari → Settings → Extensions. Requires Xcode 16+.

Tests and screenshot scripts: [docs/development.md](docs/development.md).

## Privacy

See [PRIVACY_POLICY.md](PRIVACY_POLICY.md).

## License

MIT — see [LICENSE](LICENSE).
