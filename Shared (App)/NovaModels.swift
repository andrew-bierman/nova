//
//  NovaModels.swift
//  Nova
//
//  Shared models for Nova app
//

import Foundation

// MARK: - Search Mode
enum SearchMode: String, CaseIterable, Identifiable {
    case smart = "smart"
    case ai = "ai"
    case web = "web"
    
    var id: String { rawValue }
    
    var displayName: String {
        switch self {
        case .smart: return "Smart"
        case .ai: return "AI"
        case .web: return "Web"
        }
    }
    
    var iconName: String {
        switch self {
        case .smart: return "sparkles"
        case .ai: return "brain"
        case .web: return "globe"
        }
    }
}

// MARK: - Search Result
struct SearchResult: Identifiable {
    let id = UUID()
    let query: String
    let answer: String
    let sources: [SearchSource]
    let suggestions: [String]
    let timestamp = Date()
}

struct SearchSource: Identifiable {
    let id = UUID()
    let title: String
    let url: URL
    let domain: String
    
    init(title: String, url: URL) {
        self.title = title
        self.url = url
        self.domain = url.host ?? ""
    }
}

// MARK: - Collection
struct Collection: Identifiable, Codable {
    let id = UUID()
    var name: String
    var emoji: String
    var queries: [String]
    var createdAt = Date()
}

// MARK: - Favorite
struct Favorite: Identifiable, Codable {
    let id = UUID()
    var title: String
    var url: URL
    var emoji: String?
    var addedAt = Date()
}