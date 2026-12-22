import Foundation
import Security
#if canImport(Combine)
import Combine
#endif
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

class APIService: ObservableObject {
    static let requestTimeoutInterval: TimeInterval = 30
    static let shared = APIService()

    private static let keychainKey = "perplexityAPIKey"
    private let baseURL = "https://api.perplexity.ai"
    private let sendSearch: (URLRequest) async throws -> (Data, URLResponse)
    @Published var apiKey: String

    init(apiKey: String, sendSearch: @escaping (URLRequest) async throws -> (Data, URLResponse)) {
        self.apiKey = apiKey
        self.sendSearch = sendSearch
    }

    private init() {
        self.sendSearch = { try await URLSession.shared.data(for: $0) }
        // Migrate any key previously stored in UserDefaults to the Keychain.
        self.apiKey = APIService.migrateLegacyKey(from: .standard) {
            KeychainHelper.save($0, forKey: APIService.keychainKey) == errSecSuccess
        } ?? KeychainHelper.load(forKey: APIService.keychainKey) ?? ""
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
        guard !apiKey.isEmpty else {
            throw APIError.missingAPIKey
        }

        let url = URL(string: "\(baseURL)/v1/agent")!
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = Self.requestTimeoutInterval
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONEncoder().encode(["effort": "fast", "input": query])

        let data = try await performRequest(request)
        guard let result = try? JSONDecoder().decode(AgentResponse.self, from: data),
              !result.answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw APIError.invalidResponse
        }

        return SearchResult(query: query, answer: result.answer, sources: result.sources, suggestions: [])
    }

    func summarize(_ content: String, title: String, url pageURL: String) async throws -> PageSummary {
        guard !apiKey.isEmpty else {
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

        guard let requestURL = URL(string: "\(baseURL)/chat/completions") else {
            throw APIError.invalidResponse
        }
        var request = URLRequest(url: requestURL)
        request.httpMethod = "POST"
        request.timeoutInterval = Self.requestTimeoutInterval
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")

        let body: [String: Any] = [
            "model": "sonar",
            "messages": [
                ["role": "system", "content": "You are a helpful assistant that summarizes web content concisely."],
                ["role": "user", "content": prompt]
            ],
            "temperature": 0.2,
            "max_tokens": 512
        ]

        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let data = try await performRequest(request)

        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let choices = json["choices"] as? [[String: Any]],
              let message = choices.first?["message"] as? [String: Any],
              let summaryText = message["content"] as? String,
              !summaryText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw APIError.invalidResponse
        }

        return PageSummary(url: pageURL, title: title, summary: summaryText)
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
        apiKey = key
        APIService.storeKey(key, legacyDefaults: .standard) {
            KeychainHelper.save($0, forKey: APIService.keychainKey) == errSecSuccess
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
    case invalidResponse
    case networkError
    case httpError(statusCode: Int)
    
    var errorDescription: String? {
        switch self {
        case .missingAPIKey:
            return "Please set your Perplexity API key in settings"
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
