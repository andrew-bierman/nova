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

enum AIProvider: String, CaseIterable, Identifiable, Codable, Sendable {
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

enum AIProviderValidationIssue: Equatable, Sendable {
    case missingAPIKey(provider: AIProvider)
    case missingBaseURL(provider: AIProvider)
    case invalidBaseURL(provider: AIProvider, reason: String)
    case missingModel(provider: AIProvider)

    var message: String {
        switch self {
        case .missingAPIKey(let provider):
            return "\(provider.displayName) API key is missing"
        case .missingBaseURL(let provider):
            return "Base URL is required for \(provider.displayName)"
        case .invalidBaseURL(let provider, let reason):
            return "Invalid base URL for \(provider.displayName): \(reason)"
        case .missingModel(let provider):
            return "Model name is required for \(provider.displayName)"
        }
    }
}

struct AIProviderValidationResult: Equatable, Sendable {
    let provider: AIProvider
    let isValid: Bool
    let hasAPIKey: Bool
    let resolvedBaseURL: String?
    let sanitizedEndpointHost: String?
    let resolvedModel: String?
    let issues: [AIProviderValidationIssue]
}

enum AIProviderDiagnosticStatus: Equatable, Sendable {
    case ready
    case invalidConfiguration
    case unauthorized
    case rateLimited
    case serverError(Int)
    case httpError(Int)
    case unreachable
}

struct AIProviderDiagnosticReport: Equatable, Sendable {
    let provider: AIProvider
    let displayName: String
    let endpointHost: String?
    let effectiveModel: String
    let hasAPIKey: Bool
    let status: AIProviderDiagnosticStatus
    let validationIssues: [AIProviderValidationIssue]
    let latencyMs: Int?
    let summary: String

    var isHealthy: Bool {
        status == .ready
    }
}

struct AIProviderConfig: Equatable, Sendable {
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

    func validate() -> AIProviderValidationResult {
        var issues: [AIProviderValidationIssue] = []
        let trimmedKey = apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasKey = !trimmedKey.isEmpty
        if !hasKey {
            issues.append(.missingAPIKey(provider: provider))
        }

        let rawBaseURL = baseURL.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedBaseURL: String?
        let endpointHost: String?
        if !rawBaseURL.isEmpty {
            if let components = URLComponents(string: rawBaseURL),
               let scheme = components.scheme?.lowercased(),
               ["http", "https"].contains(scheme),
               let host = components.host, !host.isEmpty {
                if components.user != nil || components.password != nil {
                    issues.append(.invalidBaseURL(provider: provider, reason: "must not embed credentials"))
                    resolvedBaseURL = nil
                    endpointHost = host
                } else {
                    resolvedBaseURL = rawBaseURL.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
                    endpointHost = components.port.map { "\(host):\($0)" } ?? host
                }
            } else {
                issues.append(.invalidBaseURL(provider: provider, reason: "must be a valid http(s) URL"))
                resolvedBaseURL = nil
                endpointHost = nil
            }
        } else if provider == .custom {
            issues.append(.missingBaseURL(provider: provider))
            resolvedBaseURL = nil
            endpointHost = nil
        } else {
            let defaultURL = provider.defaultBaseURL
            resolvedBaseURL = defaultURL
            if let components = URLComponents(string: defaultURL), let host = components.host {
                endpointHost = components.port.map { "\(host):\($0)" } ?? host
            } else {
                endpointHost = nil
            }
        }

        let rawModel = model.trimmingCharacters(in: .whitespacesAndNewlines)
        let effectiveModel = rawModel.isEmpty ? provider.defaultModel : rawModel
        let resolvedModel: String?
        if provider == .custom && effectiveModel.isEmpty {
            issues.append(.missingModel(provider: provider))
            resolvedModel = nil
        } else {
            resolvedModel = effectiveModel.isEmpty ? nil : effectiveModel
        }

        return AIProviderValidationResult(
            provider: provider,
            isValid: issues.isEmpty,
            hasAPIKey: hasKey,
            resolvedBaseURL: resolvedBaseURL,
            sanitizedEndpointHost: endpointHost,
            resolvedModel: resolvedModel,
            issues: issues
        )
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
            config.baseURL.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "/+$", with: "", options: .regularExpression),
            forKey: baseURLDefaultsKey(for: config.provider)
        )
        defaults.set(
            config.model.trimmingCharacters(in: .whitespacesAndNewlines),
            forKey: modelDefaultsKey(for: config.provider)
        )
        SearchService.shared.invalidateCache()
    }
}

struct HTTPRetryPolicy: Equatable, Sendable {
    static let defaultRetriableStatusCodes: Set<Int> = [429, 502, 503, 504]
    static let `default` = HTTPRetryPolicy()

    let maxRetries: Int
    let baseDelay: TimeInterval
    let maxDelay: TimeInterval
    let retriableStatusCodes: Set<Int>

    init(
        maxRetries: Int = 2,
        baseDelay: TimeInterval = 0.25,
        maxDelay: TimeInterval = 5.0,
        retriableStatusCodes: Set<Int> = HTTPRetryPolicy.defaultRetriableStatusCodes
    ) {
        self.maxRetries = max(0, maxRetries)
        self.baseDelay = max(0, baseDelay)
        self.maxDelay = max(0, maxDelay)
        self.retriableStatusCodes = retriableStatusCodes
    }

    func shouldRetry(statusCode: Int, attempt: Int) -> Bool {
        attempt < maxRetries && retriableStatusCodes.contains(statusCode)
    }

    func retryDelay(for response: HTTPURLResponse, attempt: Int, now: Date = Date()) -> TimeInterval {
        if let retryAfter = Self.parseRetryAfter(response.value(forHTTPHeaderField: "Retry-After"), now: now) {
            return min(maxDelay, max(0, retryAfter))
        }
        let exponential = baseDelay * pow(2.0, Double(max(0, attempt)))
        return min(maxDelay, max(0, exponential))
    }

    static func parseRetryAfter(_ headerValue: String?, now: Date = Date()) -> TimeInterval? {
        guard let raw = headerValue?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return nil
        }
        if let seconds = Double(raw), seconds.isFinite {
            return max(0, seconds)
        }
        let formats = [
            "EEE, dd MMM yyyy HH:mm:ss zzz",
            "EEEE, dd-MMM-yy HH:mm:ss zzz",
            "EEE MMM d HH:mm:ss yyyy"
        ]
        for format in formats {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone(secondsFromGMT: 0)
            formatter.dateFormat = format
            if let date = formatter.date(from: raw) {
                return max(0, date.timeIntervalSince(now))
            }
        }
        return nil
    }
}

final class ResponseCache<Key: Hashable, Value>: @unchecked Sendable {
    private struct Entry {
        let value: Value
        let expiresAt: Date
    }

    let maxEntries: Int
    let ttl: TimeInterval

    private let lock = NSLock()
    private let now: () -> Date
    private var entries: [Key: Entry] = [:]
    private var accessOrder: [Key] = []
    private var activeNamespace: String?

    init(
        maxEntries: Int = 64,
        ttl: TimeInterval = 300,
        now: @escaping () -> Date = Date.init
    ) {
        self.maxEntries = max(1, maxEntries)
        self.ttl = max(0, ttl)
        self.now = now
    }

    var count: Int {
        lock.lock()
        defer { lock.unlock() }
        purgeExpiredLocked(currentDate: now())
        return entries.count
    }

    func invalidateIfNamespaceChanged(_ namespace: String) {
        lock.lock()
        defer { lock.unlock() }
        if activeNamespace != namespace {
            entries.removeAll()
            accessOrder.removeAll()
            activeNamespace = namespace
        }
    }

    func value(forKey key: Key) -> Value? {
        lock.lock()
        defer { lock.unlock() }
        let currentDate = now()
        guard let entry = entries[key] else {
            return nil
        }
        if entry.expiresAt <= currentDate {
            entries.removeValue(forKey: key)
            accessOrder.removeAll { $0 == key }
            return nil
        }
        promoteLocked(key)
        return entry.value
    }

    func setValue(_ value: Value, forKey key: Key) {
        guard ttl > 0 else { return }
        lock.lock()
        defer { lock.unlock() }
        let currentDate = now()
        purgeExpiredLocked(currentDate: currentDate)

        entries[key] = Entry(value: value, expiresAt: currentDate.addingTimeInterval(ttl))
        promoteLocked(key)

        while entries.count > maxEntries, let oldest = accessOrder.first {
            accessOrder.removeFirst()
            entries.removeValue(forKey: oldest)
        }
    }

    func removeValue(forKey key: Key) {
        lock.lock()
        defer { lock.unlock() }
        entries.removeValue(forKey: key)
        accessOrder.removeAll { $0 == key }
    }

    func removeAll() {
        lock.lock()
        defer { lock.unlock() }
        entries.removeAll()
        accessOrder.removeAll()
        activeNamespace = nil
    }

    private func promoteLocked(_ key: Key) {
        if let existingIndex = accessOrder.firstIndex(of: key) {
            accessOrder.remove(at: existingIndex)
        }
        accessOrder.append(key)
    }

    private func purgeExpiredLocked(currentDate: Date) {
        let expiredKeys = entries.compactMap { key, entry in
            entry.expiresAt <= currentDate ? key : nil
        }
        guard !expiredKeys.isEmpty else { return }
        let expiredSet = Set(expiredKeys)
        for key in expiredKeys {
            entries.removeValue(forKey: key)
        }
        accessOrder.removeAll { expiredSet.contains($0) }
    }
}

class SearchService {
    static let requestTimeoutInterval: TimeInterval = 30
    static let defaultCacheMaxEntries = 64
    static let defaultCacheTTL: TimeInterval = 300
    static let shared = SearchService()

    private struct CacheKey: Hashable {
        let kind: String
        let normalizedQuery: String
    }

    private let loadConfig: () -> AIProviderConfig
    private let send: (URLRequest) async throws -> (Data, URLResponse)
    private let retryPolicy: HTTPRetryPolicy
    private let now: () -> Date
    private let sleep: (TimeInterval) async throws -> Void
    private let aiCache: ResponseCache<CacheKey, SearchResult>
    private let webCache: ResponseCache<CacheKey, SearchResult>

    private static let defaultSleep: (TimeInterval) async throws -> Void = { delay in
        let clamped = max(0, delay)
        let nanos = UInt64(clamped * 1_000_000_000)
        try await Task.sleep(nanoseconds: nanos)
    }

    convenience init(
        loadAPIKey: @escaping () -> String = { KeychainHelper.load(forKey: "perplexityAPIKey") ?? "" },
        send: @escaping (URLRequest) async throws -> (Data, URLResponse) = { try await URLSession.shared.data(for: $0) }
    ) {
        let configLoader: () -> AIProviderConfig
        if let rawProvider = UserDefaults.standard.string(forKey: AIProviderConfig.activeProviderDefaultsKey),
           rawProvider != AIProvider.perplexity.rawValue {
            configLoader = { AIProviderConfig.loadActive() }
        } else {
            configLoader = {
                var config = AIProviderConfig.loadActive()
                let key = loadAPIKey()
                if !key.isEmpty || config.provider == .perplexity {
                    config.apiKey = key
                }
                return config
            }
        }
        self.init(
            loadConfig: configLoader,
            retryPolicy: .default,
            cacheMaxEntries: Self.defaultCacheMaxEntries,
            cacheTTL: Self.defaultCacheTTL,
            now: Date.init,
            sleep: Self.defaultSleep,
            send: send
        )
    }

    convenience init(
        loadConfig: @escaping () -> AIProviderConfig,
        send: @escaping (URLRequest) async throws -> (Data, URLResponse) = { try await URLSession.shared.data(for: $0) }
    ) {
        self.init(
            loadConfig: loadConfig,
            retryPolicy: .default,
            cacheMaxEntries: Self.defaultCacheMaxEntries,
            cacheTTL: Self.defaultCacheTTL,
            now: Date.init,
            sleep: Self.defaultSleep,
            send: send
        )
    }

    init(
        loadConfig: @escaping () -> AIProviderConfig,
        retryPolicy: HTTPRetryPolicy = .default,
        cacheMaxEntries: Int = SearchService.defaultCacheMaxEntries,
        cacheTTL: TimeInterval = SearchService.defaultCacheTTL,
        now: @escaping () -> Date = Date.init,
        sleep: @escaping (TimeInterval) async throws -> Void = { delay in
            let nanos = UInt64(max(0, delay) * 1_000_000_000)
            try await Task.sleep(nanoseconds: nanos)
        },
        send: @escaping (URLRequest) async throws -> (Data, URLResponse) = { try await URLSession.shared.data(for: $0) }
    ) {
        self.loadConfig = loadConfig
        self.retryPolicy = retryPolicy
        self.now = now
        self.sleep = sleep
        self.send = send
        self.aiCache = ResponseCache(maxEntries: cacheMaxEntries, ttl: cacheTTL, now: now)
        self.webCache = ResponseCache(maxEntries: cacheMaxEntries, ttl: cacheTTL, now: now)
    }

    func invalidateCache() {
        aiCache.removeAll()
        webCache.removeAll()
    }

    var cachedAIResultCount: Int {
        aiCache.count
    }

    var cachedWebResultCount: Int {
        webCache.count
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

    // MARK: - Configuration Validation & Diagnostics

    func validateConfiguration(_ config: AIProviderConfig? = nil) -> AIProviderValidationResult {
        (config ?? loadConfig()).validate()
    }

    static func allProviderValidationStatuses(
        defaults: UserDefaults = .standard,
        loadKey: (String) -> String? = { KeychainHelper.load(forKey: $0) }
    ) -> [AIProviderValidationResult] {
        AIProvider.allCases.map { provider in
            let config = AIProviderConfig(
                provider: provider,
                apiKey: loadKey(provider.keychainKey) ?? "",
                baseURL: defaults.string(forKey: AIProviderConfig.baseURLDefaultsKey(for: provider)) ?? "",
                model: defaults.string(forKey: AIProviderConfig.modelDefaultsKey(for: provider)) ?? ""
            )
            return config.validate()
        }
    }

    static func sanitizeDiagnosticText(_ text: String, secrets: [String]) -> String {
        var sanitized = text
        for secret in secrets {
            let trimmed = secret.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty {
                sanitized = sanitized.replacingOccurrences(of: trimmed, with: "[REDACTED]")
            }
        }
        return sanitized
    }

    func diagnoseConnection(for config: AIProviderConfig? = nil) async -> AIProviderDiagnosticReport {
        let effectiveConfig = config ?? loadConfig()
        let validation = effectiveConfig.validate()
        let provider = effectiveConfig.provider
        let trimmedKey = effectiveConfig.apiKey.trimmingCharacters(in: .whitespacesAndNewlines)

        guard validation.isValid,
              let resolvedBaseURL = validation.resolvedBaseURL,
              let resolvedModel = validation.resolvedModel else {
            let firstIssue = validation.issues.first?.message ?? "Invalid provider configuration"
            return AIProviderDiagnosticReport(
                provider: provider,
                displayName: provider.displayName,
                endpointHost: validation.sanitizedEndpointHost,
                effectiveModel: validation.resolvedModel ?? provider.defaultModel,
                hasAPIKey: validation.hasAPIKey,
                status: .invalidConfiguration,
                validationIssues: validation.issues,
                latencyMs: nil,
                summary: Self.sanitizeDiagnosticText(firstIssue, secrets: [trimmedKey])
            )
        }

        let effectiveBaseURL: String
        if effectiveConfig.baseURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && provider == .perplexity {
            effectiveBaseURL = Self.origin(resolvedBaseURL, testPortVariable: "NOVA_AI_TEST_PORT")
        } else {
            effectiveBaseURL = resolvedBaseURL
        }

        let request: URLRequest
        do {
            request = try buildAIRequest(
                provider: provider,
                apiKey: trimmedKey,
                baseURL: effectiveBaseURL,
                model: resolvedModel,
                query: "ping",
                maxTokens: 1
            )
        } catch {
            let sanitized = Self.sanitizeDiagnosticText(error.localizedDescription, secrets: [trimmedKey])
            return AIProviderDiagnosticReport(
                provider: provider,
                displayName: provider.displayName,
                endpointHost: validation.sanitizedEndpointHost,
                effectiveModel: resolvedModel,
                hasAPIKey: true,
                status: .invalidConfiguration,
                validationIssues: validation.issues,
                latencyMs: nil,
                summary: sanitized
            )
        }

        let startedAt = now()
        do {
            let (_, response) = try await send(request)
            let latencyMs = max(0, Int((now().timeIntervalSince(startedAt) * 1000.0).rounded()))
            guard let httpResponse = response as? HTTPURLResponse else {
                return AIProviderDiagnosticReport(
                    provider: provider,
                    displayName: provider.displayName,
                    endpointHost: validation.sanitizedEndpointHost,
                    effectiveModel: resolvedModel,
                    hasAPIKey: true,
                    status: .unreachable,
                    validationIssues: [],
                    latencyMs: latencyMs,
                    summary: "Received non-HTTP response from \(provider.displayName)"
                )
            }

            let statusCode = httpResponse.statusCode
            let status: AIProviderDiagnosticStatus
            let summary: String
            switch statusCode {
            case 200..<300:
                status = .ready
                summary = "\(provider.displayName) connected (\(resolvedModel), \(latencyMs) ms)"
            case 401, 403:
                status = .unauthorized
                summary = "\(provider.displayName) rejected the API key (HTTP \(statusCode))"
            case 429:
                status = .rateLimited
                summary = "\(provider.displayName) rate limit reached (HTTP 429)"
            case 500...599:
                status = .serverError(statusCode)
                summary = "\(provider.displayName) service error (HTTP \(statusCode))"
            default:
                status = .httpError(statusCode)
                summary = "\(provider.displayName) returned HTTP \(statusCode)"
            }

            return AIProviderDiagnosticReport(
                provider: provider,
                displayName: provider.displayName,
                endpointHost: validation.sanitizedEndpointHost,
                effectiveModel: resolvedModel,
                hasAPIKey: true,
                status: status,
                validationIssues: [],
                latencyMs: latencyMs,
                summary: Self.sanitizeDiagnosticText(summary, secrets: [trimmedKey])
            )
        } catch {
            let latencyMs = max(0, Int((now().timeIntervalSince(startedAt) * 1000.0).rounded()))
            let sanitized = Self.sanitizeDiagnosticText(error.localizedDescription, secrets: [trimmedKey])
            return AIProviderDiagnosticReport(
                provider: provider,
                displayName: provider.displayName,
                endpointHost: validation.sanitizedEndpointHost,
                effectiveModel: resolvedModel,
                hasAPIKey: true,
                status: .unreachable,
                validationIssues: [],
                latencyMs: latencyMs,
                summary: "Unable to reach \(provider.displayName): \(sanitized)"
            )
        }
    }

    // MARK: - Search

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
        let rawConfig = loadConfig()
        let apiKey = rawConfig.apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !apiKey.isEmpty else {
            aiCache.removeAll()
            throw SearchError.noAPIKey
        }

        let provider = rawConfig.provider
        let validation = rawConfig.validate()
        guard validation.isValid,
              let validatedBaseURL = validation.resolvedBaseURL,
              let effectiveModel = validation.resolvedModel else {
            let message = validation.issues.first?.message ?? "Invalid provider configuration"
            throw SearchError.invalidConfiguration(message)
        }

        let effectiveBaseURL: String
        if rawConfig.baseURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && provider == .perplexity {
            effectiveBaseURL = Self.origin(validatedBaseURL, testPortVariable: "NOVA_AI_TEST_PORT")
        } else {
            effectiveBaseURL = validatedBaseURL
        }

        let configNamespace = Self.configNamespace(
            provider: provider,
            baseURL: effectiveBaseURL,
            model: effectiveModel,
            apiKey: apiKey
        )
        aiCache.invalidateIfNamespaceChanged(configNamespace)

        let cacheKey = CacheKey(
            kind: "ai",
            normalizedQuery: query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        )
        if let cached = aiCache.value(forKey: cacheKey) {
            return cached
        }

        let request = try buildAIRequest(
            provider: provider,
            apiKey: apiKey,
            baseURL: effectiveBaseURL,
            model: effectiveModel,
            query: query,
            maxTokens: 1024
        )

        let data = try await performRequest(request)
        let parsed = try parseAIResponse(provider: provider, data: data)

        let result = SearchResult(
            query: query,
            answer: parsed.answer,
            sources: parsed.sources,
            suggestions: generateSuggestions(for: query)
        )
        aiCache.setValue(result, forKey: cacheKey)
        return result
    }

    private static func configNamespace(
        provider: AIProvider,
        baseURL: String,
        model: String,
        apiKey: String
    ) -> String {
        "\(provider.rawValue)|\(baseURL)|\(model)|\(fnv1aHex(apiKey))"
    }

    private static func fnv1aHex(_ value: String) -> String {
        var hash: UInt64 = 0xcbf29ce484222325
        for byte in value.utf8 {
            hash ^= UInt64(byte)
            hash &*= 0x100000001b3
        }
        return String(hash, radix: 16)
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
        query: String,
        maxTokens: Int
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
            let body: [String: Any] = [
                "model": model,
                "max_tokens": maxTokens,
                "system": systemPrompt,
                "messages": [["role": "user", "content": query]]
            ]
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        case .google:
            request.setValue(apiKey, forHTTPHeaderField: "x-goog-api-key")
            let body: [String: Any] = [
                "systemInstruction": ["parts": [["text": systemPrompt]]],
                "contents": [["role": "user", "parts": [["text": query]]]],
                "generationConfig": ["temperature": 0.2, "maxOutputTokens": maxTokens]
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
                "max_tokens": maxTokens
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
            let answer = parts.compactMap { $0["text"] as? String }.joined()
            guard !answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                throw SearchError.invalidResponse
            }
            var sources: [SearchSource] = []
            if let grounding = first["groundingMetadata"] as? [String: Any],
               let chunks = grounding["groundingChunks"] as? [[String: Any]] {
                for chunk in chunks {
                    if let web = chunk["web"] as? [String: Any],
                       let uri = web["uri"] as? String,
                       Self.isSafeHTTPURLString(uri),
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
            if let citations = json["citations"] as? [String] {
                for citation in citations {
                    if Self.isSafeHTTPURLString(citation), let url = URL(string: citation) {
                        sources.append(SearchSource(title: url.host ?? "Source", url: url))
                    }
                }
            }
            return (answer, sources)
        }
    }

    private func performWebSearch(query: String) async throws -> SearchResult {
        let cacheKey = CacheKey(
            kind: "web",
            normalizedQuery: query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        )
        if let cached = webCache.value(forKey: cacheKey) {
            return cached
        }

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

                let result = SearchResult(
                    query: query,
                    answer: answer,
                    sources: sources,
                    suggestions: generateSuggestions(for: query)
                )
                webCache.setValue(result, forKey: cacheKey)
                return result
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
        let fallback = SearchResult(
            query: query,
            answer: "Search for '\(query)' completed. Please check the web for more information.",
            sources: fallbackSources,
            suggestions: generateSuggestions(for: query)
        )
        webCache.setValue(fallback, forKey: cacheKey)
        return fallback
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
        for attempt in 0...retryPolicy.maxRetries {
            try Task.checkCancellation()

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

            if retryPolicy.shouldRetry(statusCode: httpResponse.statusCode, attempt: attempt) {
                let delay = retryPolicy.retryDelay(for: httpResponse, attempt: attempt, now: now())
                try Task.checkCancellation()
                if delay > 0 {
                    try await sleep(delay)
                }
                try Task.checkCancellation()
                continue
            }

            throw SearchError.httpError(statusCode: httpResponse.statusCode)
        }

        throw SearchError.invalidResponse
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
