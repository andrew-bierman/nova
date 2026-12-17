//
//  SearchService.swift
//  Nova
//
//  Service for handling search requests
//

import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

class SearchService {
    static let shared = SearchService()
    private let loadAPIKey: () -> String
    private let send: (URLRequest) async throws -> (Data, URLResponse)

    init(
        loadAPIKey: @escaping () -> String = { KeychainHelper.load(forKey: "perplexityAPIKey") ?? "" },
        send: @escaping (URLRequest) async throws -> (Data, URLResponse) = { try await URLSession.shared.data(for: $0) }
    ) {
        self.loadAPIKey = loadAPIKey
        self.send = send
    }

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
        let apiKey = loadAPIKey()
        guard !apiKey.isEmpty else {
            throw SearchError.noAPIKey
        }

        let url = URL(string: "\(Self.origin("https://api.perplexity.ai", testPortVariable: "NOVA_AI_TEST_PORT"))/v1/agent")!
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["effort": "fast", "input": query])

        let (data, response) = try await send(request)
        guard let httpResponse = response as? HTTPURLResponse else {
            throw SearchError.networkError("Invalid response format")
        }
        guard (200..<300).contains(httpResponse.statusCode) else {
            throw SearchError.httpError(statusCode: httpResponse.statusCode)
        }
        guard let result = try? JSONDecoder().decode(AgentResponse.self, from: data),
              !result.answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw SearchError.networkError("Invalid response format")
        }

        return SearchResult(
            query: query,
            answer: result.answer,
            sources: result.sources,
            suggestions: generateSuggestions(for: query)
        )
    }

    private func performWebSearch(query: String) async throws -> SearchResult {
        // For web search, we'll use DuckDuckGo instant answer API (no key required)
        let encodedQuery = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        let origin = Self.origin("https://api.duckduckgo.com", testPortVariable: "NOVA_WEB_TEST_PORT")
        let urlString = "\(origin)/?q=\(encodedQuery)&format=json&no_html=1"
        
        guard let url = URL(string: urlString) else {
            throw SearchError.invalidURL
        }
        
        let (data, response) = try await send(URLRequest(url: url))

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
    
    /// Debug simulator builds can point a provider at a loopback test server.
    private static func origin(_ production: String, testPortVariable: String) -> String {
        #if DEBUG && targetEnvironment(simulator)
        if let rawPort = ProcessInfo.processInfo.environment[testPortVariable],
           let port = UInt16(rawPort), port > 0 {
            return "http://127.0.0.1:\(port)"
        }
        #endif
        return production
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

private struct AgentResponse: Decodable {
    let output: [Output]

    struct Output: Decodable {
        let content: [Content]?
        let results: [Source]?

        enum CodingKeys: String, CodingKey {
            case type, role, content, results
        }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            switch try container.decode(String.self, forKey: .type) {
            case "message" where try container.decode(String.self, forKey: .role) == "assistant":
                content = try container.decode([Content].self, forKey: .content)
                results = nil
            case "search_results":
                content = nil
                results = try container.decode([Source].self, forKey: .results)
            default:
                content = nil
                results = nil
            }
        }
    }

    struct Content: Decodable {
        let type: String
        let text: String?
    }

    struct Source: Decodable {
        let url: String?
    }

    var answer: String {
        output.flatMap { $0.content ?? [] }
            .filter { $0.type == "output_text" }
            .compactMap(\.text)
            .joined()
    }

    var sources: [SearchSource] {
        output.flatMap { $0.results ?? [] }.compactMap { source in
            guard let value = source.url, let url = URL(string: value),
                  let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
                  let host = url.host, !host.isEmpty else { return nil }
            return SearchSource(title: host, url: url)
        }
    }
}
