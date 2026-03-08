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
struct SearchResult: Identifiable, Codable {
    let id: UUID
    let query: String
    let answer: String
    let sources: [SearchSource]
    let suggestions: [String]
    let timestamp: Date

    init(query: String, answer: String, sources: [SearchSource], suggestions: [String]) {
        self.id = UUID()
        self.query = query
        self.answer = answer
        self.sources = sources
        self.suggestions = suggestions
        self.timestamp = Date()
    }
}

struct SearchSource: Identifiable, Codable {
    let id: UUID
    let title: String
    let url: URL
    let domain: String

    init(title: String, url: URL) {
        self.id = UUID()
        self.title = title
        self.url = url
        self.domain = url.host ?? ""
    }
}

// MARK: - Collection
struct Collection: Identifiable, Codable {
    let id: UUID
    var name: String
    var emoji: String
    var queries: [String]
    var createdAt: Date

    init(name: String, emoji: String, queries: [String] = [], createdAt: Date = Date()) {
        self.id = UUID()
        self.name = name
        self.emoji = emoji
        self.queries = queries
        self.createdAt = createdAt
    }
}

// MARK: - Favorite
struct Favorite: Identifiable, Codable {
    let id: UUID
    var title: String
    var url: URL
    var emoji: String?
    var addedAt: Date

    init(title: String, url: URL, emoji: String? = nil, addedAt: Date = Date()) {
        self.id = UUID()
        self.title = title
        self.url = url
        self.emoji = emoji
        self.addedAt = addedAt
    }
}