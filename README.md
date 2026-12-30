<p align="center"><img src="Shared (App)/Assets.xcassets/AppIcon.appiconset/icon-256.png" width="96" alt="Nova icon"></p>

# Nova

Nova is a Safari extension for macOS (with work-in-progress iOS app and extension targets in the repository) that replaces the new tab page with a search box. Ask a question and get an answer from your chosen AI provider (with your own API key), or run a normal web search. Smart mode picks for you.

Not on the App Store yet — build from source for now.

![Nova setup on macOS](docs/app-store/screenshots/macos/01-setup.png)

## Features

- **Smart, AI, and Web search modes** — automatic intent routing or explicit mode selection.
- **Bring your own AI provider** — supports **Perplexity**, **OpenAI**, **Anthropic**, **Google Gemini**, **OpenRouter**, and **custom OpenAI-compatible** endpoints (e.g. Ollama, LM Studio, Groq).
- **Page summarization & saved summaries** — summarize the active tab or ask page-contextual questions from the toolbar popup (which shows when a page is included).
- **New tab workspace** — favorites, collections, frequently visited sites, and search history, with ranked suggestions from all of them (and your saved summaries) as you type. Ranking happens on your device.
- **Local-first privacy** — your API keys and data stay on your device (Keychain / `browser.storage.session`). No analytics or tracking.

## Requirements

- macOS 13+ and Safari 16+
- Xcode 16+ to build from source (including the WIP iOS targets in `iOS (App)/` and `iOS (Extension)/`)
- An API key for any supported AI provider (optional — Web search and direct URL navigation work without a key):
  - [Perplexity](https://www.perplexity.ai/settings/api) (default)
  - [OpenAI](https://platform.openai.com/api-keys)
  - [Anthropic](https://console.anthropic.com/settings/keys)
  - [Google Gemini](https://aistudio.google.com/apikey)
  - [OpenRouter](https://openrouter.ai/keys)
  - Any OpenAI-compatible endpoint (base URL + model + key)

## Build

```sh
git clone https://github.com/andrew-bierman/nova.git
cd nova
open Nova.xcodeproj
```

Run the `Nova (macOS)` scheme (primary target), then enable Nova in **Safari → Settings → Extensions**. An iOS target (`Nova (iOS)`) is also included as work in progress and exercised by `NovaUITests`.

## Development & Contributing

- Tests, E2E harness, and screenshot scripts: [docs/development.md](docs/development.md)
- Contribution guidelines: [CONTRIBUTING.md](CONTRIBUTING.md)
- Roadmap & release process: [docs/ROADMAP.md](docs/ROADMAP.md) · [docs/RELEASING.md](docs/RELEASING.md)

## Privacy

See [PRIVACY_POLICY.md](PRIVACY_POLICY.md).

## License

MIT — see [LICENSE](LICENSE).
