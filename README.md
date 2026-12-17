# Nova - AI-Powered Safari Extension

<div align="center">
  <img src="Shared (App)/Assets.xcassets/AppIcon.appiconset/icon-256.png" alt="Nova Icon" width="128" height="128">
  
  **Transform Safari with AI-powered search**
  
  [![Platform](https://img.shields.io/badge/platform-macOS%2013.0%2B-blue)](https://www.apple.com/macos/)
  [![Safari](https://img.shields.io/badge/Safari-Extension-orange)](https://developer.apple.com/safari/extensions/)
  [![Swift](https://img.shields.io/badge/Swift-5.0-red)](https://swift.org)
</div>

## Features

✨ **Smart Search Modes**
- **Smart Mode**: Automatically chooses between AI and web search
- **AI Mode**: Get intelligent answers powered by Perplexity AI
- **Web Mode**: Traditional web search with instant results

🎯 **Productivity Tools**
- Beautiful new tab page
- Quick access favorites
- Organized collections
- Search history
- Native macOS app

🔒 **Privacy First**
- Your data stays on your device
- No tracking or analytics
- You control your API keys
- Open source transparency

## Installation

### From App Store (Coming Soon)
1. Download Nova from the Mac App Store
2. Open Nova and follow setup instructions
3. Enable the extension in Safari preferences

### Development Build
```bash
# Clone the repository
git clone https://github.com/yourusername/nova.git
cd nova

# Open in Xcode
open Nova.xcodeproj

# Build and run (Cmd+R)
```

## Configuration

### API Setup
1. Get your Perplexity API key from [perplexity.ai/settings/api](https://www.perplexity.ai/settings/api)
2. Open Nova settings
3. Enter your API key
4. Start searching!

## Requirements

- macOS 13.0 or later
- Safari 16.0 or later
- Perplexity API key (for AI features)

## Architecture

```
Nova/
├── Shared (App)/          # Native app shared code
│   ├── ContentView.swift  # Main SwiftUI views
│   ├── NovaViewModel.swift # App state management
│   └── SearchService.swift # API integration
├── Shared (Extension)/    # Safari extension
│   ├── Resources/
│   │   ├── manifest.json  # Extension configuration
│   │   ├── newtab.js     # New tab functionality
│   │   └── background.js  # Background scripts
├── macOS (App)/          # macOS-specific code
└── iOS (App)/            # iOS app (future)
```

## Development

### Prerequisites
- Xcode 15.0+
- macOS 14.0+ (for development)
- Apple Developer Account (for distribution)

### Building
1. Open `Nova.xcodeproj` in Xcode
2. Select the "Nova (macOS)" scheme
3. Build and run (⌘R)

Build the Release configuration from the command line:

```bash
xcodebuild -scheme "Nova (macOS)" -configuration Release build
```

### Testing

Run the `NovaTests` target on macOS:

```bash
xcodebuild -scheme "Nova (macOS)" -destination "platform=macOS" -only-testing:NovaTests test
```

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## Privacy

Nova respects your privacy. See our [Privacy Policy](PRIVACY_POLICY.md) for details.

## License

Copyright © 2025 Nova. All rights reserved.

## Support

- **Issues**: [GitHub Issues](https://github.com/andrew-bierman/nova/issues)
- **Email**: admin@biermancollective.com
- **Website**: [biermancollective.com](https://biermancollective.com)

## Acknowledgments

- Powered by [Perplexity AI](https://www.perplexity.ai)
- Web search by [DuckDuckGo](https://duckduckgo.com)
- Built with Swift and SwiftUI

---

<div align="center">
  Made with ❤️ for the Safari community
</div>
## App Store screenshot

Run `bash scripts/app_store_screenshots.sh` on a clean Mac test account with Xcode, uv and Screen Recording access. The script builds the macOS host in Release, captures only its new setup window and frames it at 2880 × 1800 in `docs/app-store/screenshots/macos`. Review the image before committing. The iOS app is outside the current release.

## iPhone end-to-end tests

Run `scripts/e2e` on macOS with Python 3.10+, Xcode 26 and a compatible iOS
simulator runtime for iPhone 16 Pro Max. The command creates a fresh simulator,
runs XCUITest serially, checks the pass count, and removes its simulator and build
artifacts on exit. The journeys cover:

- Submitting an AI search without credentials, saving Web as the preferred mode,
  and verifying the default survives a cold relaunch.
- Reading a Web answer from an ephemeral loopback HTTP server, switching to AI
  to verify the missing-key error replaces the old answer, and recovering in Web.
- Saving an API key in Settings, rendering an AI answer and cited source,
  following a related question, keeping the key across relaunch with Smart mode
  routing, and handling a 401 unauthorized response.
- Submitting a newer search while an earlier request is still in flight and
  verifying the slower reply never replaces the newer answer.
- Entering a local address and verifying it hands off to Safari.

Only Debug simulator builds accept the local loopback ports and state-reset flag.
No provider key, public search request or Safari extension activation is needed.
