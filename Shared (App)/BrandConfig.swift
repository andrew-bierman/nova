//
//  BrandConfig.swift
//  Nova
//
//  Centralized branding configuration for easy rebranding
//

import Foundation

struct BrandConfig {
    static let appName = "Nova Wave Search"
    static let appNameShort = "Nova Wave"
    static let tagline = "AI-Powered Safari Extension"
    static let subtitle = "Smart search for Safari"
    static let accessibilityDescription = "\(appName) — \(tagline)"

    // For potential variations during review process
    struct Alternatives {
        static let option1 = "Nova+ Search"
        static let option2 = "NovaBrowser"
        static let option3 = "Wave Search"
        static let option4 = "Nova Search Pro"
    }
}