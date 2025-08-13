import Foundation

struct SearchResult: Codable, Identifiable {
    let id = UUID()
    let query: String
    let answer: String
    let sources: [String]
    let timestamp: Date
    
    init(query: String, answer: String, sources: [String] = [], timestamp: Date = Date()) {
        self.query = query
        self.answer = answer
        self.sources = sources
        self.timestamp = timestamp
    }
}