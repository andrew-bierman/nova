import Foundation
import Security
#if canImport(Combine)
import Combine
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
        case .anthropic: return "claude-3-5-haiku-latest"
        case .google: return "gemini-2.5-flash"
        case .openrouter: return "openai/gpt-4o-mini"
        case .custom: return ""
        }
    }

    /// Suggested model presets surfaced in the extension settings UI.
    var presetModels: [String] {
        switch self {
        case .perplexity: return ["sonar", "sonar-pro", "sonar-reasoning-pro"]
        case .openai: return ["gpt-4o-mini", "gpt-4o", "o4-mini"]
        case .anthropic: return ["claude-3-5-haiku-latest", "claude-sonnet-4-20250514", "claude-3-7-sonnet-latest"]
        case .google: return ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"]
        case .openrouter: return ["openai/gpt-4o-mini", "anthropic/claude-3.5-sonnet", "google/gemini-2.5-flash"]
        case .custom: return []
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

    static func hasConfiguredKey(
        for provider: AIProvider,
        loadKey: (String) -> String? = { KeychainHelper.load(forKey: $0) }
    ) -> Bool {
        guard let value = loadKey(provider.keychainKey) else { return false }
        return !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    static func configuredProviders(
        loadKey: (String) -> String? = { KeychainHelper.load(forKey: $0) }
    ) -> Set<AIProvider> {
        Set(allCases.filter { hasConfiguredKey(for: $0, loadKey: loadKey) })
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

    static func trimTrailingSlashes(_ value: String) -> String {
        var slice = value.trimmingCharacters(in: .whitespacesAndNewlines)[...]
        while slice.last == "/" {
            slice = slice.dropLast()
        }
        return String(slice)
    }

    static func isSafeHTTPURLString(_ value: String) -> Bool {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let url = URL(string: trimmed),
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = url.host,
              !host.isEmpty else {
            return false
        }
        return true
    }

    /// Returns a human-readable validation error for `rawValue`, or `nil` when valid.
    static func validateBaseURL(_ rawValue: String, for provider: AIProvider) -> String? {
        let trimmed = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            return provider == .custom ? "Base URL is required for custom provider" : nil
        }
        guard isSafeHTTPURLString(trimmed) else {
            return "Invalid base URL for \(provider.displayName): must be a valid http(s) URL"
        }
        return nil
    }

    /// Validates provider settings prior to saving or sending requests.
    static func validateConfiguration(
        provider: AIProvider,
        apiKey: String,
        baseURL: String,
        model: String
    ) -> String? {
        if apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return "API key is required"
        }
        if let baseURLError = validateBaseURL(baseURL, for: provider) {
            return baseURLError
        }
        if provider == .custom && model.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return "Model name is required for custom provider"
        }
        return nil
    }
}

class APIService: ObservableObject {
    static let requestTimeoutInterval: TimeInterval = 30
    static let shared = APIService()

    private static let keychainKey = "perplexityAPIKey"
    private static let activeProviderDefaultsKey = "nova_ai_provider"
    private static let jsonEncoder = JSONEncoder()
    private static let jsonDecoder = JSONDecoder()
    private let sendSearch: (URLRequest) async throws -> (Data, URLResponse)
    @Published var provider: AIProvider
    @Published var apiKey: String
    @Published var baseURL: String
    @Published var model: String

    /// Active model name shown in extension UI badges (falls back to provider default).
    var effectiveModelDisplay: String {
        let trimmed = model.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? provider.defaultModel : trimmed
    }

    init(apiKey: String, sendSearch: @escaping (URLRequest) async throws -> (Data, URLResponse)) {
        self.provider = .perplexity
        self.apiKey = apiKey
        self.baseURL = ""
        self.model = ""
        self.sendSearch = sendSearch
    }

    init(config: AIProviderConfig, sendSearch: @escaping (URLRequest) async throws -> (Data, URLResponse)) {
        self.provider = config.provider
        self.apiKey = config.apiKey
        self.baseURL = config.baseURL
        self.model = config.model
        self.sendSearch = sendSearch
    }

    private init() {
        self.sendSearch = { try await URLSession.shared.data(for: $0) }
        let rawProvider = UserDefaults.standard.string(forKey: Self.activeProviderDefaultsKey) ?? AIProvider.perplexity.rawValue
        let activeProvider = AIProvider(rawValue: rawProvider) ?? .perplexity
        self.provider = activeProvider
        self.baseURL = UserDefaults.standard.string(forKey: "nova_ai_base_url_\(activeProvider.rawValue)") ?? ""
        self.model = UserDefaults.standard.string(forKey: "nova_ai_model_\(activeProvider.rawValue)") ?? ""
        if activeProvider == .perplexity {
            // Migrate any key previously stored in UserDefaults to the Keychain.
            self.apiKey = APIService.migrateLegacyKey(from: .standard) {
                KeychainHelper.save($0, forKey: APIService.keychainKey) == errSecSuccess
            } ?? KeychainHelper.load(forKey: APIService.keychainKey) ?? ""
        } else {
            self.apiKey = KeychainHelper.load(forKey: activeProvider.keychainKey) ?? ""
        }
    }

    /// Returns the legacy key, if any, removing it from `defaults` only once `save` has succeeded.
    static func migrateLegacyKey(from defaults: UserDefaults, save: (String) -> Bool) -> String? {
        guard let legacyKey = defaults.string(forKey: keychainKey), !legacyKey.isEmpty else {
            return nil
        }
        if save(legacyKey) {
            defaults.removeObject(forKey: keychainKey)
        }
        return legacyKey
    }
    
    func search(_ query: String) async throws -> SearchResult {
        let trimmedKey = apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedKey.isEmpty else {
            throw APIError.missingAPIKey
        }

        let resolved = try resolveConfiguration()
        let systemPrompt = "You are Nova, a concise and accurate AI search assistant. Answer clearly using Markdown."
        let request = try buildRequest(
            provider: provider,
            apiKey: trimmedKey,
            baseURL: resolved.baseURL,
            model: resolved.model,
            isSearch: true,
            systemPrompt: systemPrompt,
            userPrompt: query,
            maxTokens: 1024
        )

        let data = try await performRequest(request)
        let parsed = try parseResponse(provider: provider, isSearch: true, data: data)

        return SearchResult(query: query, answer: parsed.answer, sources: parsed.sources, suggestions: [])
    }

    func summarize(_ content: String, title: String, url pageURL: String) async throws -> PageSummary {
        let trimmedKey = apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedKey.isEmpty else {
            throw APIError.missingAPIKey
        }

        let prompt = """
        Please provide a concise summary of the following webpage content. \
        Focus on the main points and key takeaways. \
        Keep it under 200 words.

        Title: \(title)
        URL: \(pageURL)
        Content: \(content)
        """

        let resolved = try resolveConfiguration()
        let request = try buildRequest(
            provider: provider,
            apiKey: trimmedKey,
            baseURL: resolved.baseURL,
            model: resolved.model,
            isSearch: false,
            systemPrompt: "You are a helpful assistant that summarizes web content concisely.",
            userPrompt: prompt,
            maxTokens: 512
        )

        let data = try await performRequest(request)
        let parsed = try parseResponse(provider: provider, isSearch: false, data: data)

        return PageSummary(url: pageURL, title: title, summary: parsed.answer)
    }

    private func resolveConfiguration() throws -> (baseURL: String, model: String) {
        if let baseURLError = AIProviderConfig.validateBaseURL(baseURL, for: provider) {
            throw APIError.invalidConfiguration(baseURLError)
        }
        let rawBaseURL = AIProviderConfig.trimTrailingSlashes(baseURL)
        let effectiveBaseURL = rawBaseURL.isEmpty ? provider.defaultBaseURL : rawBaseURL

        let rawModel = model.trimmingCharacters(in: .whitespacesAndNewlines)
        let effectiveModel = rawModel.isEmpty ? provider.defaultModel : rawModel
        if provider == .custom && effectiveModel.isEmpty {
            throw APIError.invalidConfiguration("Model name is required for custom provider")
        }

        return (effectiveBaseURL, effectiveModel)
    }

    private static func isSafeHTTPURLString(_ value: String) -> Bool {
        AIProviderConfig.isSafeHTTPURLString(value)
    }

    private func buildRequest(
        provider: AIProvider,
        apiKey: String,
        baseURL: String,
        model: String,
        isSearch: Bool,
        systemPrompt: String,
        userPrompt: String,
        maxTokens: Int
    ) throws -> URLRequest {
        let urlString: String
        if provider == .perplexity && isSearch {
            urlString = "\(baseURL)/v1/agent"
        } else if provider == .anthropic {
            urlString = "\(baseURL)/messages"
        } else if provider == .google {
            let encodedModel = model.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? model
            urlString = "\(baseURL)/models/\(encodedModel):generateContent"
        } else {
            urlString = "\(baseURL)/chat/completions"
        }

        guard let requestURL = URL(string: urlString) else {
            throw APIError.invalidResponse
        }
        var request = URLRequest(url: requestURL)
        request.httpMethod = "POST"
        request.timeoutInterval = Self.requestTimeoutInterval
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")

        if provider == .perplexity && isSearch {
            request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
            request.httpBody = try Self.jsonEncoder.encode(["effort": "fast", "input": userPrompt])
        } else if provider == .anthropic {
            request.setValue(apiKey, forHTTPHeaderField: "x-api-key")
            request.setValue("2023-06-01", forHTTPHeaderField: "anthropic-version")
            let body: [String: Any] = [
                "model": model,
                "max_tokens": maxTokens,
                "system": systemPrompt,
                "messages": [["role": "user", "content": userPrompt]]
            ]
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        } else if provider == .google {
            request.setValue(apiKey, forHTTPHeaderField: "x-goog-api-key")
            let body: [String: Any] = [
                "systemInstruction": ["parts": [["text": systemPrompt]]],
                "contents": [["role": "user", "parts": [["text": userPrompt]]]],
                "generationConfig": ["temperature": 0.2, "maxOutputTokens": maxTokens]
            ]
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        } else {
            request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
            if provider == .openrouter {
                request.setValue("Nova", forHTTPHeaderField: "X-Title")
            }
            let body: [String: Any] = [
                "model": model,
                "messages": [
                    ["role": "system", "content": systemPrompt],
                    ["role": "user", "content": userPrompt]
                ],
                "temperature": 0.2,
                "max_tokens": maxTokens
            ]
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }

        return request
    }

    private func parseResponse(provider: AIProvider, isSearch: Bool, data: Data) throws -> (answer: String, sources: [SearchSource]) {
        if provider == .perplexity && isSearch {
            guard let result = try? Self.jsonDecoder.decode(AgentResponse.self, from: data),
                  !result.answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw APIError.invalidResponse
            }
            return (result.answer, result.sources)
        }

        if provider == .anthropic {
            guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let blocks = json["content"] as? [[String: Any]] else {
                throw APIError.invalidResponse
            }
            let answer = blocks.compactMap { block -> String? in
                guard (block["type"] as? String) == "text" else { return nil }
                return block["text"] as? String
            }.joined()
            guard !answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw APIError.invalidResponse
            }
            return (answer, [])
        }

        if provider == .google {
            guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let candidates = json["candidates"] as? [[String: Any]],
                  let first = candidates.first,
                  let content = first["content"] as? [String: Any],
                  let parts = content["parts"] as? [[String: Any]] else {
                throw APIError.invalidResponse
            }
            let answer = parts.compactMap { $0["text"] as? String }.joined()
            guard !answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw APIError.invalidResponse
            }
            var sources: [SearchSource] = []
            var seenURLs = Set<URL>()
            if let grounding = first["groundingMetadata"] as? [String: Any],
               let chunks = grounding["groundingChunks"] as? [[String: Any]] {
                for chunk in chunks {
                    if let web = chunk["web"] as? [String: Any],
                       let uri = web["uri"] as? String,
                       Self.isSafeHTTPURLString(uri),
                       let url = URL(string: uri),
                       seenURLs.insert(url).inserted {
                        sources.append(SearchSource(title: url.host ?? "Source", url: url))
                    }
                }
            }
            return (answer, sources)
        }

        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let choices = json["choices"] as? [[String: Any]],
              let message = choices.first?["message"] as? [String: Any],
              let summaryText = message["content"] as? String,
              !summaryText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw APIError.invalidResponse
        }
        var sources: [SearchSource] = []
        var seenURLs = Set<URL>()
        if let citations = json["citations"] as? [String] {
            for citation in citations {
                if Self.isSafeHTTPURLString(citation),
                   let url = URL(string: citation),
                   seenURLs.insert(url).inserted {
                    sources.append(SearchSource(title: url.host ?? "Source", url: url))
                }
            }
        }
        return (summaryText, sources)
    }

    private func performRequest(_ request: URLRequest) async throws -> Data {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await sendSearch(request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let urlError as URLError where urlError.code == .cancelled {
            throw urlError
        } catch let error as APIError {
            throw error
        } catch {
            throw APIError.networkError
        }

        guard let httpResponse = response as? HTTPURLResponse else {
            throw APIError.invalidResponse
        }
        guard (200..<300).contains(httpResponse.statusCode) else {
            throw APIError.httpError(statusCode: httpResponse.statusCode)
        }
        return data
    }
    
    func saveAPIKey(_ key: String) {
        saveConfiguration(provider: .perplexity, apiKey: key, baseURL: "", model: "")
    }

    func saveConfiguration(provider: AIProvider, apiKey: String, baseURL: String, model: String) {
        let trimmedKey = apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedBaseURL = AIProviderConfig.trimTrailingSlashes(baseURL)
        let trimmedModel = model.trimmingCharacters(in: .whitespacesAndNewlines)

        self.provider = provider
        self.apiKey = trimmedKey
        self.baseURL = trimmedBaseURL
        self.model = trimmedModel

        UserDefaults.standard.set(provider.rawValue, forKey: Self.activeProviderDefaultsKey)
        UserDefaults.standard.set(trimmedBaseURL, forKey: "nova_ai_base_url_\(provider.rawValue)")
        UserDefaults.standard.set(trimmedModel, forKey: "nova_ai_model_\(provider.rawValue)")

        if provider == .perplexity {
            APIService.storeKey(trimmedKey, legacyDefaults: .standard) {
                KeychainHelper.save($0, forKey: APIService.keychainKey) == errSecSuccess
            }
        } else {
            _ = KeychainHelper.save(trimmedKey, forKey: provider.keychainKey)
        }
    }

    /// Discards any legacy key left by a failed migration once a newer key is stored,
    /// so the old one cannot replace it on the next launch.
    static func storeKey(_ key: String, legacyDefaults: UserDefaults, save: (String) -> Bool) {
        if save(key) {
            legacyDefaults.removeObject(forKey: keychainKey)
        }
    }
}

enum APIError: LocalizedError, Equatable {
    case missingAPIKey
    case invalidConfiguration(String)
    case invalidResponse
    case networkError
    case httpError(statusCode: Int)
    
    var errorDescription: String? {
        switch self {
        case .missingAPIKey:
            return "Please set your Perplexity API key in settings"
        case .invalidConfiguration(let message):
            return message
        case .invalidResponse:
            return "Invalid response from server"
        case .networkError:
            return "Network connection error"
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
        var seen = Set<URL>()
        return output.flatMap { $0.results ?? [] }.compactMap { source in
            guard let value = source.url, let url = URL(string: value),
                  let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
                  let host = url.host, !host.isEmpty,
                  seen.insert(url).inserted else { return nil }
            return SearchSource(title: host, url: url)
        }
    }
}
