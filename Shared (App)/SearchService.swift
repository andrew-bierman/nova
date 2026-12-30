//
//  SearchService.swift
//  Nova
//
//  Service for handling search requests
//

import Foundation
#if canImport(CryptoKit)
import CryptoKit
#endif
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

enum AIProvider: String, CaseIterable, Identifiable, Codable {
    case perplexity
    case openai
    case anthropic
    case google
    case openrouter
    case custom

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .perplexity: return "Perplexity"
        case .openai: return "OpenAI"
        case .anthropic: return "Anthropic"
        case .google: return "Google Gemini"
        case .openrouter: return "OpenRouter"
        case .custom: return "Custom (OpenAI-compatible)"
        }
    }

    var defaultBaseURL: String {
        switch self {
        case .perplexity: return "https://api.perplexity.ai"
        case .openai: return "https://api.openai.com/v1"
        case .anthropic: return "https://api.anthropic.com/v1"
        case .google: return "https://generativelanguage.googleapis.com/v1beta"
        case .openrouter: return "https://openrouter.ai/api/v1"
        case .custom: return ""
        }
    }

    var defaultModel: String {
        switch self {
        case .perplexity: return "sonar"
        case .openai: return "gpt-4o-mini"
        case .anthropic: return "claude-haiku-5-5"
        case .google: return "gemini-2.5-flash"
        case .openrouter: return "openai/gpt-4o-mini"
        case .custom: return ""
        }
    }

    var signupURL: URL? {
        switch self {
        case .perplexity: return URL(string: "https://www.perplexity.ai/settings/api")
        case .openai: return URL(string: "https://platform.openai.com/api-keys")
        case .anthropic: return URL(string: "https://console.anthropic.com/settings/keys")
        case .google: return URL(string: "https://aistudio.google.com/apikey")
        case .openrouter: return URL(string: "https://openrouter.ai/keys")
        case .custom: return nil
        }
    }

    var keychainKey: String {
        switch self {
        case .perplexity: return "perplexityAPIKey"
        default: return "nova_api_key_\(rawValue)"
        }
    }
}

struct AIProviderConfig: Equatable {
    var provider: AIProvider
    var apiKey: String
    var baseURL: String
    var model: String

    init(
        provider: AIProvider = .perplexity,
        apiKey: String = "",
        baseURL: String = "",
        model: String = ""
    ) {
        self.provider = provider
        self.apiKey = apiKey
        self.baseURL = baseURL
        self.model = model
    }

    static let activeProviderDefaultsKey = "nova_ai_provider"

    static func baseURLDefaultsKey(for provider: AIProvider) -> String {
        "nova_ai_base_url_\(provider.rawValue)"
    }

    static func modelDefaultsKey(for provider: AIProvider) -> String {
        "nova_ai_model_\(provider.rawValue)"
    }

    static func loadActive(
        defaults: UserDefaults = .standard,
        loadKey: (String) -> String? = { KeychainHelper.load(forKey: $0) }
    ) -> AIProviderConfig {
        let rawProvider = defaults.string(forKey: activeProviderDefaultsKey) ?? AIProvider.perplexity.rawValue
        let provider = AIProvider(rawValue: rawProvider) ?? .perplexity
        let apiKey = loadKey(provider.keychainKey) ?? ""
        let baseURL = defaults.string(forKey: baseURLDefaultsKey(for: provider)) ?? ""
        let model = defaults.string(forKey: modelDefaultsKey(for: provider)) ?? ""
        return AIProviderConfig(provider: provider, apiKey: apiKey, baseURL: baseURL, model: model)
    }

    static func saveActive(
        _ config: AIProviderConfig,
        defaults: UserDefaults = .standard,
        saveKey: (String, String) -> Void = { KeychainHelper.save($0, forKey: $1) }
    ) {
        defaults.set(config.provider.rawValue, forKey: activeProviderDefaultsKey)
        saveKey(config.apiKey.trimmingCharacters(in: .whitespacesAndNewlines), config.provider.keychainKey)
        defaults.set(
            SearchService.trimTrailingSlashes(config.baseURL.trimmingCharacters(in: .whitespacesAndNewlines)),
            forKey: baseURLDefaultsKey(for: config.provider)
        )
        defaults.set(
            config.model.trimmingCharacters(in: .whitespacesAndNewlines),
            forKey: modelDefaultsKey(for: config.provider)
        )
    }
}

/// Bounded in-memory cache of provider replies that expire after `ttl`.
final class ResponseCache: @unchecked Sendable {
    private let maxEntries: Int
    private let ttl: TimeInterval
    private let now: () -> Date
    private let lock = NSLock()
    private var entries: [[String]: (data: Data, expiresAt: Date)] = [:]

    init(maxEntries: Int = 64, ttl: TimeInterval = 300, now: @escaping () -> Date = Date.init) {
        self.maxEntries = maxEntries
        self.ttl = ttl
        self.now = now
    }

    func data(for key: [String]) -> Data? {
        lock.lock()
        defer { lock.unlock() }
        guard let entry = entries[key] else { return nil }
        if entry.expiresAt <= now() {
            entries.removeValue(forKey: key)
            return nil
        }
        return entry.data
    }

    func store(_ data: Data, for key: [String]) {
        lock.lock()
        defer { lock.unlock() }
        let current = now()
        if entries[key] == nil, entries.count >= maxEntries {
            // Reclaim expired entries first before evicting the oldest live entry.
            let expiredKeys = entries.compactMap { $0.value.expiresAt <= current ? $0.key : nil }
            for expiredKey in expiredKeys {
                entries.removeValue(forKey: expiredKey)
            }
            if entries.count >= maxEntries,
               let oldest = entries.min(by: { $0.value.expiresAt < $1.value.expiresAt })?.key {
                entries.removeValue(forKey: oldest)
            }
        }
        entries[key] = (data, current.addingTimeInterval(ttl))
    }
}

class SearchService {
    static let maxRetries = 2
    static let maxRetryDelay: TimeInterval = 5
    private static let retriableStatusCodes: Set<Int> = [429, 502, 503, 504]
    static let requestTimeoutInterval: TimeInterval = 30
    static let shared = SearchService()
    private let loadConfig: () -> AIProviderConfig
    private let send: (URLRequest) async throws -> (Data, URLResponse)
    private let cache: ResponseCache
    private let sleep: (TimeInterval) async throws -> Void

    convenience init(
        loadAPIKey: @escaping () -> String = { KeychainHelper.load(forKey: "perplexityAPIKey") ?? "" },
        send: @escaping (URLRequest) async throws -> (Data, URLResponse) = { try await URLSession.shared.data(for: $0) }
    ) {
        let loadConfig: () -> AIProviderConfig
        if let rawProvider = UserDefaults.standard.string(forKey: AIProviderConfig.activeProviderDefaultsKey),
           rawProvider != AIProvider.perplexity.rawValue {
            loadConfig = { AIProviderConfig.loadActive() }
        } else {
            loadConfig = {
                var config = AIProviderConfig.loadActive()
                let key = loadAPIKey()
                if !key.isEmpty || config.provider == .perplexity {
                    config.apiKey = key
                }
                return config
            }
        }
        self.init(loadConfig: loadConfig, send: send)
    }

    init(
        loadConfig: @escaping () -> AIProviderConfig,
        send: @escaping (URLRequest) async throws -> (Data, URLResponse) = { try await URLSession.shared.data(for: $0) },
        cache: ResponseCache = ResponseCache(),
        sleep: @escaping (TimeInterval) async throws -> Void = { try await Task.sleep(nanoseconds: UInt64($0 * 1_000_000_000)) }
    ) {
        self.loadConfig = loadConfig
        self.send = send
        self.cache = cache
        self.sleep = sleep
    }

    enum SearchError: LocalizedError, Equatable {
        case noAPIKey
        case invalidConfiguration(String)
        case invalidURL
        case invalidResponse
        case networkError(String)
        case httpError(statusCode: Int)

        var errorDescription: String? {
            switch self {
            case .noAPIKey:
                return "Please configure your API key in settings"
            case .invalidConfiguration(let message):
                return message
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
        if normalized.contains("?") || Self.startsWithQuestionWord(normalized) {
            return try await performAISearch(query: query)
        } else {
            return try await performWebSearch(query: query)
        }
    }

    static func trimTrailingSlashes(_ value: String) -> String {
        var result = value
        while result.last == "/" {
            result.removeLast()
        }
        return result
    }

    private static func startsWithQuestionWord(_ normalized: String) -> Bool {
        for word in ["what", "how", "why"] {
            if normalized.hasPrefix(word) {
                let nextIndex = normalized.index(normalized.startIndex, offsetBy: word.count)
                if nextIndex == normalized.endIndex {
                    return true
                }
                let next = normalized[nextIndex]
                if !(next.isLetter || next.isNumber || next == "_") {
                    return true
                }
            }
        }
        return false
    }

    private static let hexDigits: [UInt8] = Array("0123456789abcdef".utf8)

    private static func fingerprintSecret(_ secret: String) -> String {
        #if canImport(CryptoKit)
        let digest = SHA256.hash(data: Data(secret.utf8))
        var hex = [UInt8]()
        hex.reserveCapacity(64)
        for byte in digest {
            hex.append(hexDigits[Int(byte >> 4)])
            hex.append(hexDigits[Int(byte & 0x0F)])
        }
        return String(decoding: hex, as: UTF8.self)
        #else
        var hash: UInt64 = 14_695_981_039_346_656_037
        for byte in secret.utf8 {
            hash ^= UInt64(byte)
            hash &*= 1_099_511_628_211
        }
        return String(hash, radix: 16)
        #endif
    }
    
    private func performAISearch(query: String) async throws -> SearchResult {
        let rawConfig = loadConfig()
        let apiKey = rawConfig.apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !apiKey.isEmpty else {
            throw SearchError.noAPIKey
        }

        let provider = rawConfig.provider
        let rawBaseURL = rawConfig.baseURL.trimmingCharacters(in: .whitespacesAndNewlines)
        let effectiveBaseURL: String
        if !rawBaseURL.isEmpty {
            guard Self.isSafeHTTPURLString(rawBaseURL) else {
                throw SearchError.invalidConfiguration("Invalid base URL for \(provider.displayName): must be a valid http(s) URL")
            }
            effectiveBaseURL = Self.trimTrailingSlashes(rawBaseURL)
        } else if provider == .custom {
            throw SearchError.invalidConfiguration("Base URL is required for custom provider")
        } else if provider == .perplexity {
            effectiveBaseURL = Self.origin(provider.defaultBaseURL, testPortVariable: "NOVA_AI_TEST_PORT")
        } else {
            effectiveBaseURL = provider.defaultBaseURL
        }

        let rawModel = rawConfig.model.trimmingCharacters(in: .whitespacesAndNewlines)
        let effectiveModel = rawModel.isEmpty ? provider.defaultModel : rawModel
        if provider == .custom && effectiveModel.isEmpty {
            throw SearchError.invalidConfiguration("Model name is required for custom provider")
        }

        let request = try buildAIRequest(
            provider: provider,
            apiKey: apiKey,
            baseURL: effectiveBaseURL,
            model: effectiveModel,
            query: query
        )

        // Every setting that changes the answer is in the key (with apiKey hashed so plaintext
        // credentials aren't duplicated in cache keys), so editing one misses the cache.
        let cacheKey = [provider.rawValue, effectiveBaseURL, effectiveModel, Self.fingerprintSecret(apiKey), query]
        let cached = cache.data(for: cacheKey)
        let data: Data
        if let cached {
            data = cached
        } else {
            data = try await performRequest(request)
        }
        let parsed = try parseAIResponse(provider: provider, data: data)
        if cached == nil {
            cache.store(data, for: cacheKey)
        }

        return SearchResult(
            query: query,
            answer: parsed.answer,
            sources: parsed.sources,
            suggestions: generateSuggestions(for: query)
        )
    }

    private static func isSafeHTTPURLString(_ value: String) -> Bool {
        guard let url = URL(string: value),
              let scheme = url.scheme?.lowercased(),
              ["http", "https"].contains(scheme),
              let host = url.host,
              !host.isEmpty else {
            return false
        }
        return true
    }

    private func buildAIRequest(
        provider: AIProvider,
        apiKey: String,
        baseURL: String,
        model: String,
        query: String
    ) throws -> URLRequest {
        let systemPrompt = "You are Nova, a concise and accurate AI search assistant. Answer clearly using Markdown."
        let urlString: String
        switch provider {
        case .perplexity:
            urlString = "\(baseURL)/v1/agent"
        case .anthropic:
            urlString = "\(baseURL)/messages"
        case .google:
            let encodedModel = model.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? model
            urlString = "\(baseURL)/models/\(encodedModel):generateContent"
        case .openai, .openrouter, .custom:
            urlString = "\(baseURL)/chat/completions"
        }

        guard let url = URL(string: urlString) else {
            throw SearchError.invalidURL
        }

        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = Self.requestTimeoutInterval
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")

        switch provider {
        case .perplexity:
            request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
            request.httpBody = try JSONEncoder().encode(["effort": "fast", "input": query])
        case .anthropic:
            request.setValue(apiKey, forHTTPHeaderField: "x-api-key")
            request.setValue("2023-06-01", forHTTPHeaderField: "anthropic-version")
            // Claude thinks by default and thinking counts toward max_tokens, so leave room for the answer.
            let body: [String: Any] = [
                "model": model,
                "max_tokens": 4096,
                "system": systemPrompt,
                "messages": [["role": "user", "content": query]]
            ]
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        case .google:
            request.setValue(apiKey, forHTTPHeaderField: "x-goog-api-key")
            let body: [String: Any] = [
                "systemInstruction": ["parts": [["text": systemPrompt]]],
                "contents": [["role": "user", "parts": [["text": query]]]],
                "generationConfig": ["temperature": 0.2, "maxOutputTokens": 1024]
            ]
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        case .openai, .openrouter, .custom:
            request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
            if provider == .openrouter {
                request.setValue("Nova", forHTTPHeaderField: "X-Title")
            }
            let body: [String: Any] = [
                "model": model,
                "messages": [
                    ["role": "system", "content": systemPrompt],
                    ["role": "user", "content": query]
                ],
                "temperature": 0.2,
                "max_tokens": 1024
            ]
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }

        return request
    }

    private func parseAIResponse(provider: AIProvider, data: Data) throws -> (answer: String, sources: [SearchSource]) {
        switch provider {
        case .perplexity:
            let result: AgentResponse
            do {
                result = try JSONDecoder().decode(AgentResponse.self, from: data)
            } catch {
                throw SearchError.invalidResponse
            }
            guard !result.answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw SearchError.invalidResponse
            }
            return (result.answer, result.sources)

        case .anthropic:
            guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let blocks = json["content"] as? [[String: Any]] else {
                throw SearchError.invalidResponse
            }
            let answer = blocks.compactMap { block -> String? in
                guard (block["type"] as? String) == "text" else { return nil }
                return block["text"] as? String
            }.joined()
            guard !answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw SearchError.invalidResponse
            }
            return (answer, [])

        case .google:
            guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let candidates = json["candidates"] as? [[String: Any]],
                  let first = candidates.first,
                  let content = first["content"] as? [String: Any],
                  let parts = content["parts"] as? [[String: Any]] else {
                throw SearchError.invalidResponse
            }
            let answer = parts.compactMap { part -> String? in
                guard (part["thought"] as? Bool) != true else { return nil }
                return part["text"] as? String
            }.joined()
            guard !answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw SearchError.invalidResponse
            }
            var sources: [SearchSource] = []
            var seenURLs = Set<String>()
            if let grounding = first["groundingMetadata"] as? [String: Any],
               let chunks = grounding["groundingChunks"] as? [[String: Any]] {
                for chunk in chunks {
                    if let web = chunk["web"] as? [String: Any],
                       let uri = web["uri"] as? String,
                       Self.isSafeHTTPURLString(uri),
                       seenURLs.insert(uri).inserted,
                       let url = URL(string: uri) {
                        sources.append(SearchSource(title: url.host ?? "Source", url: url))
                    }
                }
            }
            return (answer, sources)

        case .openai, .openrouter, .custom:
            guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let choices = json["choices"] as? [[String: Any]],
                  let message = choices.first?["message"] as? [String: Any],
                  let answer = message["content"] as? String,
                  !answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw SearchError.invalidResponse
            }
            var sources: [SearchSource] = []
            var seenURLs = Set<String>()
            if let citations = json["citations"] as? [String] {
                for citation in citations {
                    if Self.isSafeHTTPURLString(citation),
                       seenURLs.insert(citation).inserted,
                       let url = URL(string: citation) {
                        sources.append(SearchSource(title: url.host ?? "Source", url: url))
                    }
                }
            }
            return (answer, sources)
        }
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
        let cacheKey = ["web", url.absoluteString]
        let cached = cache.data(for: cacheKey)
        let data: Data
        if let cached {
            data = cached
        } else {
            data = try await performRequest(request)
        }

        if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            // Only a readable reply is worth keeping; a garbled one should be asked for again.
            if cached == nil {
                cache.store(data, for: cacheKey)
            }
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

    /// Sends a request, retrying a rate limit or gateway failure a bounded number of times.
    private func performRequest(_ request: URLRequest) async throws -> Data {
        var attempt = 0
        while true {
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
            if (200..<300).contains(httpResponse.statusCode) {
                return data
            }
            guard attempt < Self.maxRetries, Self.retriableStatusCodes.contains(httpResponse.statusCode) else {
                throw SearchError.httpError(statusCode: httpResponse.statusCode)
            }
            // `sleep` throws when the search is cancelled, which ends the retries.
            try await sleep(Self.retryDelay(for: httpResponse, attempt: attempt))
            attempt += 1
        }
    }

    private static let httpDateFormatterLock = NSLock()
    private static let httpDateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return formatter
    }()

    /// The server's `Retry-After` (seconds or an HTTP date), or else a doubling delay, both capped.
    static func retryDelay(for response: HTTPURLResponse, attempt: Int, now: Date = Date()) -> TimeInterval {
        var delay = 0.25 * pow(2, Double(attempt))
        if let header = response.value(forHTTPHeaderField: "Retry-After")?.trimmingCharacters(in: .whitespaces),
           !header.isEmpty {
            if let seconds = Double(header), seconds.isFinite {
                delay = seconds
            } else {
                httpDateFormatterLock.lock()
                let parsedDate = httpDateFormatter.date(from: header)
                httpDateFormatterLock.unlock()
                if let date = parsedDate {
                    delay = date.timeIntervalSince(now)
                }
            }
        }
        return min(maxRetryDelay, max(0, delay))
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
    static let hostEndings = Set("""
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

        if hasHTTPPrefix(text) {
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
            let portBytes = parts[1].utf8
            guard (1...5).contains(portBytes.count),
                  portBytes.allSatisfy({ $0 >= 0x30 && $0 <= 0x39 }),
                  UInt16(parts[1]) != nil else { return nil }
        }

        if host == "localhost" || isIPv4(host) {
            return URL(string: "http://\(text)")
        }
        return isNamedHost(host, hasPath: hasPath) ? URL(string: "https://\(text)") : nil
    }

    private static func hasHTTPPrefix(_ text: String) -> Bool {
        let lowerPrefix = text.prefix(8).lowercased()
        return lowerPrefix.hasPrefix("http://") || lowerPrefix.hasPrefix("https://")
    }

    private static func isIPv4(_ host: String) -> Bool {
        let octets = host.split(separator: ".", omittingEmptySubsequences: false)
        return octets.count == 4 && octets.allSatisfy { octet in
            guard let value = UInt8(octet) else { return false }
            return String(value) == octet
        }
    }

    private static func isValidHostLabel(_ label: Substring) -> Bool {
        let bytes = label.utf8
        guard let first = bytes.first, let last = bytes.last else { return false }
        @inline(__always)
        func isLowerAlphaNum(_ byte: UInt8) -> Bool {
            (byte >= 0x61 && byte <= 0x7A) || (byte >= 0x30 && byte <= 0x39)
        }
        guard isLowerAlphaNum(first), isLowerAlphaNum(last) else { return false }
        return bytes.allSatisfy { isLowerAlphaNum($0) || $0 == 0x2D }
    }

    private static func isNamedHost(_ host: String, hasPath: Bool) -> Bool {
        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        guard labels.count >= 2,
              labels.allSatisfy(isValidHostLabel),
              let endingSub = labels.last else {
            return false
        }
        let ending = String(endingSub)
        return hostEndings.contains(ending)
            || ending.hasPrefix("xn--")
            || (fileLikeEndings.contains(ending) && hasPath)
            || (labels[0] == "www" && labels.count > 2
                && endingSub.utf8.count >= 2
                && endingSub.utf8.allSatisfy { $0 >= 0x61 && $0 <= 0x7A })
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
        var seen = Set<String>()
        return output.flatMap { $0.results ?? [] }.compactMap { source in
            guard let value = source.url, let url = URL(string: value),
                  let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
                  let host = url.host, !host.isEmpty,
                  seen.insert(value).inserted else { return nil }
            return SearchSource(title: host, url: url)
        }
    }
}
