//
//  SharedModels.swift
//  Nova Extension
//
//  Shared models for Nova extension
//

import Foundation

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