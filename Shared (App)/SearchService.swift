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
        if let url = Self.addressURL(from: query, mode: mode) {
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
            || normalized.range(of: "^(what|how|why)\\b", options: .regularExpression) != nil {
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

    /// Endings that make a bare host an address. A list is needed because file and library
    /// names, such as `Node.js`, look like hosts. Keep in step with `HOST_ENDINGS` in
    /// nova-shared.js; Tests/fixtures/address-cases.json checks both.
    private static let hostEndings = Set("""
        ac academy ad ae aero af africa ag agency ai al am amsterdam ao app aq ar art as asia at au
        auto aw ax az ba bank bar bb bd be berlin best bf bg bh bi bike biz bj blog bm bn bo br bs
        bt bw by bz ca cafe capital care cars cat cc cd cf cg ch charity chat church ci city ck cl
        click clinic cloud club cm cn co codes coffee college com community company computer
        consulting cool coop cr cu cv cw cx cy cz dating de design dev digital dj dk dm do dog dz ec
        edu ee eg email engineering er es estate et eu eus events expert family fashion fi finance
        fitness fj fk flights fm fo foundation fr fun fund fyi ga gal gallery game games garden gay
        gd ge gf gg gh gi gl gm gn gov gp gq gr group gs gt gu guru gw gy health hk hm hn holiday
        homes house hr ht hu icu id ie il im in info int io iq ir is it je jm jo jobs jp ke kg kh ki
        kids kitchen km kn kp kr kw ky kz la land law lb lc legal lgbt li life link live lk lol
        london love lr ls lt lu lv ly ma marketing mc me media mg mh mil mk ml mm mn mo mobi money
        mp mq mr ms mt mu museum mv mw mx my mz na nc ne net network news nf ng ngo ni ninja nl no
        np nr nu nyc nz om one ong online org pa page paris partners pe pf pg ph photography photos
        pizza pk pl plus pm pn pr pro ps pt pw qa re rent restaurant ro rocks ru rw sa sb sc school
        scot sd se services sg shop shopping si site sk sl sm sn so social software solutions space
        sr ss st store studio su support sv swiss sx sy systems sz taxi tc td team tech technology
        tel tf tg th tj tk tl tm tn to today tokyo tools top tours toys tr travel tt tv tw tz ua ug
        uk university us uy uz va vacations vc ve ventures vg vi video vip vn vu wales web website
        wf wiki win world ws wtf xyz ye yt za zm zone zw
        """.split(whereSeparator: \.isWhitespace).map(String.init))

    /// Real endings that are far more often file names, so a bare host needs a path as well.
    private static let fileLikeEndings: Set<String> = ["md", "py", "rs", "sh"]

    /// Reads a typed term as a web address. Only Smart mode guesses; every mode follows an
    /// explicit http(s) scheme.
    private static func addressURL(from query: String, mode: SearchMode) -> URL? {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, text.rangeOfCharacter(from: .whitespacesAndNewlines) == nil else {
            return nil
        }

        if text.range(of: "^https?://", options: [.regularExpression, .caseInsensitive]) != nil {
            guard let url = URL(string: text), let host = url.host, !host.isEmpty else { return nil }
            return url
        }
        guard mode == .smart else { return nil }

        // Split "host:port/rest". An "@" before the path is an email address or a handle.
        let authority = text.prefix { !"/?#".contains($0) }
        let hasPath = text.dropFirst(authority.count).first == "/"
        let parts = authority.split(separator: ":", omittingEmptySubsequences: false)
        guard (1...2).contains(parts.count), let host = parts.first?.lowercased() else { return nil }
        if parts.count == 2 {
            guard parts[1].range(of: "^[0-9]{1,5}$", options: .regularExpression) != nil,
                  UInt16(parts[1]) != nil else { return nil }
        }

        if host == "localhost" || isIPv4(host) {
            return URL(string: "http://\(text)")
        }
        return isNamedHost(host, hasPath: hasPath) ? URL(string: "https://\(text)") : nil
    }

    private static func isIPv4(_ host: String) -> Bool {
        let octets = host.split(separator: ".", omittingEmptySubsequences: false)
        return octets.count == 4 && octets.allSatisfy { octet in
            guard let value = UInt8(octet) else { return false }
            return String(value) == octet
        }
    }

    private static func isNamedHost(_ host: String, hasPath: Bool) -> Bool {
        let labels = host.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        let labelPattern = "^[a-z0-9]([a-z0-9-]*[a-z0-9])?$"
        guard labels.count >= 2,
              labels.allSatisfy({ $0.range(of: labelPattern, options: .regularExpression) != nil }),
              let ending = labels.last else {
            return false
        }
        return hostEndings.contains(ending)
            || ending.hasPrefix("xn--")
            || (fileLikeEndings.contains(ending) && hasPath)
            || (labels[0] == "www" && labels.count > 2
                && ending.range(of: "^[a-z]{2,}$", options: .regularExpression) != nil)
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
