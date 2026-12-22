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
    static let requestTimeoutInterval: TimeInterval = 30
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

    enum SearchError: LocalizedError, Equatable {
        case noAPIKey
        case invalidURL
        case invalidResponse
        case networkError(String)
        case httpError(statusCode: Int)

        var errorDescription: String? {
            switch self {
            case .noAPIKey:
                return "Please configure your API key in settings"
            case .invalidURL:
                return "Invalid URL format"
            case .invalidResponse:
                return "Invalid response from server"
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
        let normalized = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if normalized.contains("?")
            || normalized.hasPrefix("what")
            || normalized.hasPrefix("how")
            || normalized.hasPrefix("why") {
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
        request.timeoutInterval = Self.requestTimeoutInterval
        request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["effort": "fast", "input": query])

        let data = try await performRequest(request)
        let result: AgentResponse
        do {
            result = try JSONDecoder().decode(AgentResponse.self, from: data)
        } catch {
            throw SearchError.invalidResponse
        }
        guard !result.answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw SearchError.invalidResponse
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
        let origin = Self.origin("https://api.duckduckgo.com", testPortVariable: "NOVA_WEB_TEST_PORT")
        guard let url = Self.queryURL(
            origin: origin,
            path: "/",
            queryItems: [
                URLQueryItem(name: "q", value: query),
                URLQueryItem(name: "format", value: "json"),
                URLQueryItem(name: "no_html", value: "1")
            ]
        ) else {
            throw SearchError.invalidURL
        }
        
        var request = URLRequest(url: url)
        request.timeoutInterval = Self.requestTimeoutInterval
        let data = try await performRequest(request)

        if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let abstract = (json["AbstractText"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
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
            
            if !abstract.isEmpty || !sources.isEmpty {
                let answer = abstract.isEmpty ? "Search for '\(query)' - Visit the sources below for more information." : abstract

                return SearchResult(
                    query: query,
                    answer: answer,
                    sources: sources,
                    suggestions: generateSuggestions(for: query)
                )
            }
        }
        
        // Fallback response
        var fallbackSources: [SearchSource] = []
        if let googleURL = Self.queryURL(
            origin: "https://google.com",
            path: "/search",
            queryItems: [URLQueryItem(name: "q", value: query)]
        ) {
            fallbackSources.append(SearchSource(title: "Search on Google", url: googleURL))
        }
        if let ddgURL = Self.queryURL(
            origin: "https://duckduckgo.com",
            path: "/",
            queryItems: [URLQueryItem(name: "q", value: query)]
        ) {
            fallbackSources.append(SearchSource(title: "Search on DuckDuckGo", url: ddgURL))
        }
        return SearchResult(
            query: query,
            answer: "Search for '\(query)' completed. Please check the web for more information.",
            sources: fallbackSources,
            suggestions: generateSuggestions(for: query)
        )
    }

    private static let queryValueAllowedCharacters =
        CharacterSet.urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&+=#?"))

    private static func queryURL(origin: String, path: String, queryItems: [URLQueryItem]) -> URL? {
        guard var components = URLComponents(string: origin) else { return nil }
        components.path = path
        var encodedPairs: [String] = []
        encodedPairs.reserveCapacity(queryItems.count)
        for item in queryItems {
            guard let encodedName = item.name.addingPercentEncoding(withAllowedCharacters: queryValueAllowedCharacters) else {
                return nil
            }
            if let value = item.value {
                guard let encodedValue = value.addingPercentEncoding(withAllowedCharacters: queryValueAllowedCharacters) else {
                    return nil
                }
                encodedPairs.append("\(encodedName)=\(encodedValue)")
            } else {
                encodedPairs.append(encodedName)
            }
        }
        components.percentEncodedQuery = encodedPairs.joined(separator: "&")
        return components.url
    }

    private func performRequest(_ request: URLRequest) async throws -> Data {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await send(request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as SearchError {
            throw error
        } catch let urlError as URLError {
            if urlError.code == .cancelled {
                throw urlError
            }
            throw SearchError.networkError(urlError.localizedDescription)
        } catch {
            throw SearchError.networkError(error.localizedDescription)
        }

        guard let httpResponse = response as? HTTPURLResponse else {
            throw SearchError.invalidResponse
        }
        guard (200..<300).contains(httpResponse.statusCode) else {
            throw SearchError.httpError(statusCode: httpResponse.statusCode)
        }
        return data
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
        guard !trimmed.isEmpty,
              trimmed.rangeOfCharacter(from: .whitespacesAndNewlines) == nil else {
            return nil
        }

        // Only allow http/https schemes when a scheme is explicitly provided.
        if trimmed.range(of: "^https?://", options: [.regularExpression, .caseInsensitive]) != nil {
            if let url = URL(string: trimmed),
               let host = url.host,
               Self.isValidHost(host) {
                return url
            }
            return nil
        }

        // Reject other explicit schemes such as ftp:// or file://.
        if trimmed.contains("://") {
            return nil
        }

        // Check for localhost with optional port and path.
        if trimmed.range(of: "^localhost(:\\d+)?(/.*)?$", options: [.regularExpression, .caseInsensitive]) != nil {
            return URL(string: "http://\(trimmed)")
        }

        // Check for bare domains or IPv4 addresses (e.g. "example.com", "192.168.1.1").
        // Reject "@" in the authority portion so email addresses and @-handles are not misparsed as URLs.
        let authority = trimmed.prefix { $0 != "/" && $0 != "?" && $0 != "#" }
        if trimmed.contains("."),
           !authority.contains("@"),
           let url = URL(string: "https://\(trimmed)"),
           url.user == nil,
           url.password == nil,
           let host = url.host,
           Self.isValidHost(host) {
            return url
        }

        return nil
    }

    private static func isValidHost(_ host: String) -> Bool {
        if host.caseInsensitiveCompare("localhost") == .orderedSame {
            return true
        }
        guard !host.isEmpty,
              !host.hasPrefix("."),
              !host.hasSuffix("."),
              !host.contains("..") else {
            return false
        }

        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        guard labels.count >= 2, labels.allSatisfy({ !$0.isEmpty }) else {
            return false
        }

        // Accept valid IPv4 addresses (4 octets in 0...255).
        if labels.count == 4,
           labels.allSatisfy({ label in
               guard let value = Int(label), (0...255).contains(value) else { return false }
               return String(value) == label
           }) {
            return true
        }

        // Otherwise require valid DNS labels and an alphabetic (or punycode) TLD of length >= 2.
        let labelPattern = "^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$"
        guard labels.allSatisfy({ String($0).range(of: labelPattern, options: .regularExpression) != nil }) else {
            return false
        }
        let tld = String(labels.last!)
        return tld.range(of: "^([A-Za-z]{2,}|xn--[A-Za-z0-9-]+)$", options: [.regularExpression, .caseInsensitive]) != nil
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
