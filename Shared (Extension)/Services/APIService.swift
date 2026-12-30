import Foundation
import Security
#if canImport(Combine)
import Combine
#endif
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
}

struct APIRetryPolicy: Equatable, Sendable {
    static let defaultRetriableStatusCodes: Set<Int> = [429, 502, 503, 504]
    static let `default` = APIRetryPolicy()

    let maxRetries: Int
    let baseDelay: TimeInterval
    let maxDelay: TimeInterval
    let retriableStatusCodes: Set<Int>

    init(
        maxRetries: Int = 2,
        baseDelay: TimeInterval = 0.25,
        maxDelay: TimeInterval = 5.0,
        retriableStatusCodes: Set<Int> = APIRetryPolicy.defaultRetriableStatusCodes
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

final class ExtensionResponseCache<Key: Hashable, Value>: @unchecked Sendable {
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

class APIService: ObservableObject {
    static let requestTimeoutInterval: TimeInterval = 30
    static let defaultCacheMaxEntries = 64
    static let defaultCacheTTL: TimeInterval = 300
    static let shared = APIService()

    private static let keychainKey = "perplexityAPIKey"
    private static let activeProviderDefaultsKey = "nova_ai_provider"
    private let sendSearch: (URLRequest) async throws -> (Data, URLResponse)
    private let retryPolicy: APIRetryPolicy
    private let now: () -> Date
    private let sleep: (TimeInterval) async throws -> Void
    private let searchCache: ExtensionResponseCache<String, SearchResult>
    private let summaryCache: ExtensionResponseCache<String, PageSummary>

    @Published var provider: AIProvider
    @Published var apiKey: String
    @Published var baseURL: String
    @Published var model: String

    private static let defaultSleep: (TimeInterval) async throws -> Void = { delay in
        let nanos = UInt64(max(0, delay) * 1_000_000_000)
        try await Task.sleep(nanoseconds: nanos)
    }

    convenience init(apiKey: String, sendSearch: @escaping (URLRequest) async throws -> (Data, URLResponse)) {
        self.init(
            config: AIProviderConfig(provider: .perplexity, apiKey: apiKey),
            retryPolicy: .default,
            cacheMaxEntries: Self.defaultCacheMaxEntries,
            cacheTTL: Self.defaultCacheTTL,
            now: Date.init,
            sleep: Self.defaultSleep,
            sendSearch: sendSearch
        )
    }

    convenience init(config: AIProviderConfig, sendSearch: @escaping (URLRequest) async throws -> (Data, URLResponse)) {
        self.init(
            config: config,
            retryPolicy: .default,
            cacheMaxEntries: Self.defaultCacheMaxEntries,
            cacheTTL: Self.defaultCacheTTL,
            now: Date.init,
            sleep: Self.defaultSleep,
            sendSearch: sendSearch
        )
    }

    init(
        config: AIProviderConfig,
        retryPolicy: APIRetryPolicy = .default,
        cacheMaxEntries: Int = APIService.defaultCacheMaxEntries,
        cacheTTL: TimeInterval = APIService.defaultCacheTTL,
        now: @escaping () -> Date = Date.init,
        sleep: @escaping (TimeInterval) async throws -> Void = { delay in
            let nanos = UInt64(max(0, delay) * 1_000_000_000)
            try await Task.sleep(nanoseconds: nanos)
        },
        sendSearch: @escaping (URLRequest) async throws -> (Data, URLResponse)
    ) {
        self.provider = config.provider
        self.apiKey = config.apiKey
        self.baseURL = config.baseURL
        self.model = config.model
        self.retryPolicy = retryPolicy
        self.now = now
        self.sleep = sleep
        self.sendSearch = sendSearch
        self.searchCache = ExtensionResponseCache(maxEntries: cacheMaxEntries, ttl: cacheTTL, now: now)
        self.summaryCache = ExtensionResponseCache(maxEntries: cacheMaxEntries, ttl: cacheTTL, now: now)
    }

    private init() {
        self.sendSearch = { try await URLSession.shared.data(for: $0) }
        self.retryPolicy = .default
        self.now = Date.init
        self.sleep = Self.defaultSleep
        self.searchCache = ExtensionResponseCache(
            maxEntries: Self.defaultCacheMaxEntries,
            ttl: Self.defaultCacheTTL,
            now: Date.init
        )
        self.summaryCache = ExtensionResponseCache(
            maxEntries: Self.defaultCacheMaxEntries,
            ttl: Self.defaultCacheTTL,
            now: Date.init
        )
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

    func invalidateCache() {
        searchCache.removeAll()
        summaryCache.removeAll()
    }

    var cachedSearchCount: Int {
        searchCache.count
    }

    var cachedSummaryCount: Int {
        summaryCache.count
    }

    var currentConfig: AIProviderConfig {
        AIProviderConfig(provider: provider, apiKey: apiKey, baseURL: baseURL, model: model)
    }

    func validateConfiguration(_ config: AIProviderConfig? = nil) -> AIProviderValidationResult {
        (config ?? currentConfig).validate()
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
        let effectiveConfig = config ?? currentConfig
        let validation = effectiveConfig.validate()
        let targetProvider = effectiveConfig.provider
        let trimmedKey = effectiveConfig.apiKey.trimmingCharacters(in: .whitespacesAndNewlines)

        guard validation.isValid,
              let resolvedBaseURL = validation.resolvedBaseURL,
              let resolvedModel = validation.resolvedModel else {
            let firstIssue = validation.issues.first?.message ?? "Invalid provider configuration"
            return AIProviderDiagnosticReport(
                provider: targetProvider,
                displayName: targetProvider.displayName,
                endpointHost: validation.sanitizedEndpointHost,
                effectiveModel: validation.resolvedModel ?? targetProvider.defaultModel,
                hasAPIKey: validation.hasAPIKey,
                status: .invalidConfiguration,
                validationIssues: validation.issues,
                latencyMs: nil,
                summary: Self.sanitizeDiagnosticText(firstIssue, secrets: [trimmedKey])
            )
        }

        let request: URLRequest
        do {
            request = try buildRequest(
                provider: targetProvider,
                apiKey: trimmedKey,
                baseURL: resolvedBaseURL,
                model: resolvedModel,
                isSearch: true,
                systemPrompt: "Respond with OK.",
                userPrompt: "ping",
                maxTokens: 1
            )
        } catch {
            return AIProviderDiagnosticReport(
                provider: targetProvider,
                displayName: targetProvider.displayName,
                endpointHost: validation.sanitizedEndpointHost,
                effectiveModel: resolvedModel,
                hasAPIKey: true,
                status: .invalidConfiguration,
                validationIssues: validation.issues,
                latencyMs: nil,
                summary: Self.sanitizeDiagnosticText(error.localizedDescription, secrets: [trimmedKey])
            )
        }

        let startedAt = now()
        do {
            let (_, response) = try await sendSearch(request)
            let latencyMs = max(0, Int((now().timeIntervalSince(startedAt) * 1000.0).rounded()))
            guard let httpResponse = response as? HTTPURLResponse else {
                return AIProviderDiagnosticReport(
                    provider: targetProvider,
                    displayName: targetProvider.displayName,
                    endpointHost: validation.sanitizedEndpointHost,
                    effectiveModel: resolvedModel,
                    hasAPIKey: true,
                    status: .unreachable,
                    validationIssues: [],
                    latencyMs: latencyMs,
                    summary: "Received non-HTTP response from \(targetProvider.displayName)"
                )
            }

            let statusCode = httpResponse.statusCode
            let status: AIProviderDiagnosticStatus
            let summary: String
            switch statusCode {
            case 200..<300:
                status = .ready
                summary = "\(targetProvider.displayName) connected (\(resolvedModel), \(latencyMs) ms)"
            case 401, 403:
                status = .unauthorized
                summary = "\(targetProvider.displayName) rejected the API key (HTTP \(statusCode))"
            case 429:
                status = .rateLimited
                summary = "\(targetProvider.displayName) rate limit reached (HTTP 429)"
            case 500...599:
                status = .serverError(statusCode)
                summary = "\(targetProvider.displayName) service error (HTTP \(statusCode))"
            default:
                status = .httpError(statusCode)
                summary = "\(targetProvider.displayName) returned HTTP \(statusCode)"
            }

            return AIProviderDiagnosticReport(
                provider: targetProvider,
                displayName: targetProvider.displayName,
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
                provider: targetProvider,
                displayName: targetProvider.displayName,
                endpointHost: validation.sanitizedEndpointHost,
                effectiveModel: resolvedModel,
                hasAPIKey: true,
                status: .unreachable,
                validationIssues: [],
                latencyMs: latencyMs,
                summary: "Unable to reach \(targetProvider.displayName): \(sanitized)"
            )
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
            invalidateCache()
            throw APIError.missingAPIKey
        }

        let resolved = try resolveConfiguration()
        let namespace = Self.configNamespace(
            provider: provider,
            baseURL: resolved.baseURL,
            model: resolved.model,
            apiKey: trimmedKey
        )
        searchCache.invalidateIfNamespaceChanged(namespace)
        summaryCache.invalidateIfNamespaceChanged(namespace)

        let cacheKey = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let cached = searchCache.value(forKey: cacheKey) {
            return cached
        }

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

        let result = SearchResult(query: query, answer: parsed.answer, sources: parsed.sources, suggestions: [])
        searchCache.setValue(result, forKey: cacheKey)
        return result
    }

    func summarize(_ content: String, title: String, url pageURL: String) async throws -> PageSummary {
        let trimmedKey = apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedKey.isEmpty else {
            invalidateCache()
            throw APIError.missingAPIKey
        }

        let resolved = try resolveConfiguration()
        let namespace = Self.configNamespace(
            provider: provider,
            baseURL: resolved.baseURL,
            model: resolved.model,
            apiKey: trimmedKey
        )
        searchCache.invalidateIfNamespaceChanged(namespace)
        summaryCache.invalidateIfNamespaceChanged(namespace)

        let cacheKey = "\(pageURL.trimmingCharacters(in: .whitespacesAndNewlines))|\(title.trimmingCharacters(in: .whitespacesAndNewlines))|\(Self.fnv1aHex(content))"
        if let cached = summaryCache.value(forKey: cacheKey) {
            return cached
        }

        let prompt = """
        Please provide a concise summary of the following webpage content. \
        Focus on the main points and key takeaways. \
        Keep it under 200 words.

        Title: \(title)
        URL: \(pageURL)
        Content: \(content)
        """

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

        let summary = PageSummary(url: pageURL, title: title, summary: parsed.answer)
        summaryCache.setValue(summary, forKey: cacheKey)
        return summary
    }

    private func resolveConfiguration() throws -> (baseURL: String, model: String) {
        let validation = currentConfig.validate()
        guard let resolvedBaseURL = validation.resolvedBaseURL,
              let resolvedModel = validation.resolvedModel else {
            let nonKeyIssue = validation.issues.first {
                if case .missingAPIKey = $0 { return false }
                return true
            }
            throw APIError.invalidConfiguration(nonKeyIssue?.message ?? "Invalid provider configuration")
        }
        return (resolvedBaseURL, resolvedModel)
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
            request.httpBody = try JSONEncoder().encode(["effort": "fast", "input": userPrompt])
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
            guard let result = try? JSONDecoder().decode(AgentResponse.self, from: data),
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
        }

        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let choices = json["choices"] as? [[String: Any]],
              let message = choices.first?["message"] as? [String: Any],
              let summaryText = message["content"] as? String,
              !summaryText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw APIError.invalidResponse
        }
        var sources: [SearchSource] = []
        if let citations = json["citations"] as? [String] {
            for citation in citations {
                if Self.isSafeHTTPURLString(citation), let url = URL(string: citation) {
                    sources.append(SearchSource(title: url.host ?? "Source", url: url))
                }
            }
        }
        return (summaryText, sources)
    }

    private func performRequest(_ request: URLRequest) async throws -> Data {
        for attempt in 0...retryPolicy.maxRetries {
            try Task.checkCancellation()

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

            throw APIError.httpError(statusCode: httpResponse.statusCode)
        }

        throw APIError.invalidResponse
    }
    
    func saveAPIKey(_ key: String) {
        saveConfiguration(provider: .perplexity, apiKey: key, baseURL: "", model: "")
    }

    func saveConfiguration(provider: AIProvider, apiKey: String, baseURL: String, model: String) {
        let trimmedKey = apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedBaseURL = baseURL.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
        let trimmedModel = model.trimmingCharacters(in: .whitespacesAndNewlines)

        self.provider = provider
        self.apiKey = trimmedKey
        self.baseURL = trimmedBaseURL
        self.model = trimmedModel
        invalidateCache()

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
        output.flatMap { $0.results ?? [] }.compactMap { source in
            guard let value = source.url, let url = URL(string: value),
                  let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
                  let host = url.host, !host.isEmpty else { return nil }
            return SearchSource(title: host, url: url)
        }
    }
}
