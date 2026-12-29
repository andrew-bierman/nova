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
    }
    
    struct AppStore {
        let category = "Productivity"
        let ageRating = "4+"
        let keywords = "safari, extension, ai, search, perplexity, openai, anthropic, gemini, openrouter, productivity, browser"
        let title = BrandConfig.appName
        let subtitle = BrandConfig.subtitle
        let description = """
        Nova brings AI-powered search directly to Safari with a beautiful, native experience.

        Key Features:
        • Smart AI search using advanced language models
        • Beautiful new tab page with instant search
        • Quick access to favorites and collections
        • Three search modes: Smart, AI, and Web
        • Privacy-focused - your data stays on device
        • Native macOS app with full system integration

        Nova seamlessly integrates with Safari to enhance your browsing experience with intelligent search capabilities. Whether you need quick answers, in-depth research, or simple web navigation, Nova adapts to your needs.

        Perfect for students, researchers, professionals, and anyone who wants a smarter way to search the web.
        """
        let whatsNew = """
        • Initial release
        • AI-powered search
        • Beautiful new tab experience
        • Favorites and collections
        • Privacy-focused design
        """
        let promotionalText = "Transform Safari with AI-powered search"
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