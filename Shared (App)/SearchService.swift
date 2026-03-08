//
//  SearchService.swift
//  Nova
//
//  Service for handling search requests
//

import Foundation

class SearchService {
    static let shared = SearchService()
    private var apiKey: String { KeychainHelper.load(forKey: "perplexityAPIKey") ?? "" }
    
    private init() {}
    
    enum SearchError: LocalizedError {
        case noAPIKey
        case invalidURL
        case networkError(String)
        case httpError(statusCode: Int)

        var errorDescription: String? {
            switch self {
            case .noAPIKey:
                return "Please configure your API key in settings"
            case .invalidURL:
                return "Invalid URL format"
            case .networkError(let message):
                return "Network error: \(message)"
            case .httpError(let statusCode):
                switch statusCode {
                case 401:
                    return "Invalid API key (401 Unauthorized)"
                case 403:
                    return "Access denied (403 Forbidden)"
                case 429:
                    return "Rate limit exceeded — please try again later"
                case 500...599:
                    return "Server error (\(statusCode)) — please try again later"
                default:
                    return "Request failed with status code \(statusCode)"
                }
            }
        }
    }
    
    func search(query: String, mode: SearchMode) async throws -> SearchResult {
        // Check for URL navigation
        if let url = detectURL(from: query) {
            return SearchResult(
                query: query,
                answer: "Navigating to \(url.host ?? url.absoluteString)",
                sources: [SearchSource(title: url.host ?? "Website", url: url)],
                suggestions: []
            )
        }
        
        // Perform search based on mode
        switch mode {
        case .smart:
            return try await performSmartSearch(query: query)
        case .ai:
            return try await performAISearch(query: query)
        case .web:
            return try await performWebSearch(query: query)
        }
    }
    
    private func performSmartSearch(query: String) async throws -> SearchResult {
        // Smart search decides between AI and web search
        if query.contains("?") || query.starts(with: "what") || query.starts(with: "how") || query.starts(with: "why") {
            return try await performAISearch(query: query)
        } else {
            return try await performWebSearch(query: query)
        }
    }
    
    private func performAISearch(query: String) async throws -> SearchResult {
        guard !apiKey.isEmpty else {
            throw SearchError.noAPIKey
        }
        
        let url = URL(string: "https://api.perplexity.ai/chat/completions")!
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        
        let body: [String: Any] = [
            "model": "llama-3.1-sonar-small-128k-online",
            "messages": [
                ["role": "user", "content": query]
            ],
            "temperature": 0.2,
            "top_p": 0.9,
            "stream": false
        ]
        
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response) = try await URLSession.shared.data(for: request)

        if let httpResponse = response as? HTTPURLResponse, httpResponse.statusCode != 200 {
            throw SearchError.httpError(statusCode: httpResponse.statusCode)
        }

        if let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
           let choices = json["choices"] as? [[String: Any]],
           let message = choices.first?["message"] as? [String: Any],
           let content = message["content"] as? String {
            
            let citations = json["citations"] as? [String] ?? []
            let sources = citations.compactMap { citation -> SearchSource? in
                if let url = URL(string: citation) {
                    return SearchSource(title: url.host ?? citation, url: url)
                }
                return nil
            }
            
            return SearchResult(
                query: query,
                answer: content,
                sources: sources,
                suggestions: generateSuggestions(for: query)
            )
        }
        
        throw SearchError.networkError("Invalid response format")
    }
    
    private func performWebSearch(query: String) async throws -> SearchResult {
        // For web search, we'll use DuckDuckGo instant answer API (no key required)
        let encodedQuery = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        let urlString = "https://api.duckduckgo.com/?q=\(encodedQuery)&format=json&no_html=1"
        
        guard let url = URL(string: urlString) else {
            throw SearchError.invalidURL
        }
        
        let (data, response) = try await URLSession.shared.data(from: url)

        if let httpResponse = response as? HTTPURLResponse, httpResponse.statusCode != 200 {
            throw SearchError.httpError(statusCode: httpResponse.statusCode)
        }

        if let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let abstract = json["AbstractText"] as? String ?? ""
            let abstractURL = json["AbstractURL"] as? String ?? ""
            
            var sources: [SearchSource] = []
            if !abstractURL.isEmpty, let url = URL(string: abstractURL) {
                sources.append(SearchSource(title: json["AbstractSource"] as? String ?? "Source", url: url))
            }
            
            // Add related topics as sources
            if let topics = json["RelatedTopics"] as? [[String: Any]] {
                for topic in topics.prefix(3) {
                    if let firstURL = topic["FirstURL"] as? String,
                       let url = URL(string: firstURL),
                       let text = topic["Text"] as? String {
                        sources.append(SearchSource(title: text, url: url))
                    }
                }
            }
            
            let answer = abstract.isEmpty ? "Search for '\(query)' - Visit the sources below for more information." : abstract
            
            return SearchResult(
                query: query,
                answer: answer,
                sources: sources,
                suggestions: generateSuggestions(for: query)
            )
        }
        
        // Fallback response
        return SearchResult(
            query: query,
            answer: "Search for '\(query)' completed. Please check the web for more information.",
            sources: [
                SearchSource(title: "Search on Google", url: URL(string: "https://google.com/search?q=\(encodedQuery)")!),
                SearchSource(title: "Search on DuckDuckGo", url: URL(string: "https://duckduckgo.com/?q=\(encodedQuery)")!)
            ],
            suggestions: generateSuggestions(for: query)
        )
    }
    
    private func detectURL(from query: String) -> URL? {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)

        // Must have a protocol prefix OR contain a dot to be considered a URL.
        // This prevents bare words like "weather" or "news" from being treated as URLs.

        // If it already has a protocol, validate it directly
        if trimmed.range(of: "^(https?|ftp)://", options: .regularExpression, range: nil, locale: nil) != nil {
            if let url = URL(string: trimmed), url.host != nil {
                return url
            }
        }

        // If it contains a dot (e.g. "example.com", "192.168.1.1"), try adding https://
        if trimmed.contains(".") && !trimmed.contains(" ") {
            let candidate = trimmed.contains("://") ? trimmed : "https://\(trimmed)"
            if let url = URL(string: candidate), url.host != nil {
                return url
            }
        }

        // Check for localhost with optional port
        if trimmed.range(of: "^localhost(:\\d+)?(/|$)", options: .regularExpression, range: nil, locale: nil) != nil {
            if let url = URL(string: "http://\(trimmed)") {
                return url
            }
        }

        return nil
    }
    
    private func generateSuggestions(for query: String) -> [String] {
        return [
            "\(query) tutorial",
            "\(query) examples",
            "How does \(query) work?",
            "\(query) best practices",
            "\(query) alternatives"
        ]
    }
}