//
//  AppConfig.swift
//  Nova
//
//  Centralized configuration
//

import Foundation

struct AppConfig {
    struct AppInfo {
        let name = BrandConfig.appName
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "Unknown"
        let tagline = BrandConfig.tagline
        let bundleId = "andrewbierman.nova"
        let developerTeam = "666HGMV2LU"
    }
    
    struct URLs {
        let github = "https://github.com/andrew-bierman/nova"
        let support = "https://github.com/andrew-bierman/nova/issues"
        let privacyPolicy = "https://biermancollective.com/privacy-policy"
        let website = "https://biermancollective.com"
        let apiKeySignup = "https://www.perplexity.ai/settings/api"
        let providerSignupURLs: [String: String] = [
            "perplexity": "https://www.perplexity.ai/settings/api",
            "openai": "https://platform.openai.com/api-keys",
            "anthropic": "https://console.anthropic.com/settings/keys",
            "google": "https://aistudio.google.com/apikey",
            "openrouter": "https://openrouter.ai/keys"
        ]
    }
    
    struct AppStore {
        let category = "Productivity"
        let ageRating = "4+"
        let keywords = "safari, extension, ai, search, perplexity, openai, anthropic, gemini, openrouter, productivity, browser"
        let title = BrandConfig.appName
        let subtitle = BrandConfig.subtitle
        let supportedProviders = [
            "Perplexity",
            "OpenAI",
            "Anthropic",
            "Google Gemini",
            "OpenRouter",
            "Custom (OpenAI-compatible)"
        ]
        let description = """
        Nova brings multi-provider AI-powered search directly to Safari with a fast, native experience.

        Key Features:
        • Bring your own API key across Perplexity, OpenAI, Anthropic, Google Gemini, OpenRouter, or custom OpenAI-compatible endpoints
        • Clean new tab page with instant Smart, AI, and Web search modes
        • Toolbar page summarizer and Q&A with persistent saved summaries
        • Favorites and collections with Undo support
        • Privacy-first architecture — credentials stay on device in Keychain/session storage
        • Native macOS app with full Safari extension status integration

        Nova seamlessly integrates with Safari to enhance your browsing experience with intelligent search capabilities. Whether you need quick answers, page summaries, in-depth research, or simple web navigation, Nova adapts to your needs.

        Perfect for students, researchers, professionals, and anyone who wants a smarter, privacy-respecting way to search the web.
        """
        let whatsNew = """
        • Multi-provider AI support (Perplexity, OpenAI, Anthropic, Google Gemini, OpenRouter, and custom OpenAI-compatible endpoints)
        • Toolbar page summarization and saved summaries with Undo
        • Collections, favorites, and keyboard-first new tab experience
        • Live Safari extension status checks and privacy-first controls
        """
        let promotionalText = "Multi-provider AI search and page summaries for Safari"
    }
    
    struct Instructions {
        struct Step {
            let step: Int
            let title: String
            let detail: String
        }
        
        let enableExtension = [
            Step(step: 1, title: "Open Safari Preferences", detail: "Safari → Settings (⌘,)"),
            Step(step: 2, title: "Go to Extensions tab", detail: "Click the Extensions icon"),
            Step(step: 3, title: "Enable Nova", detail: "Check the box next to Nova"),
            Step(step: 4, title: "Open a new tab", detail: "Your AI search awaits!")
        ]
    }
    
    struct Support {
        let email = "admin@biermancollective.com"
    }
    
    struct Developer {
        let secretGesture = "Tap logo 7 times to toggle developer mode"
    }
    
    static let shared = AppConfig()
    let app = AppInfo()
    let urls = URLs()
    let appStore = AppStore()
    let instructions = Instructions()
    let support = Support()
    let developer = Developer()
}