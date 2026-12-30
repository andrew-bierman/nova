import Foundation

struct PageSummary: Codable, Identifiable, Equatable {
    let id: UUID
    let url: String
    let title: String
    let summary: String
    let createdAt: Date

    init(id: UUID, url: String, title: String, summary: String, createdAt: Date = Date()) {
        self.id = id
        self.url = url
        self.title = title
        self.summary = summary
        self.createdAt = createdAt
    }

    init(url: String, title: String, summary: String, createdAt: Date = Date()) {
        self.id = UUID()
        self.url = url
        self.title = title
        self.summary = summary
        self.createdAt = createdAt
    }
}
