import Foundation

class APIService: ObservableObject {
    static let shared = APIService()

    private static let keychainKey = "perplexityAPIKey"
    private let baseURL = "https://api.perplexity.ai"
    @Published var apiKey: String

    private init() {
        // Migrate any key previously stored in UserDefaults to the Keychain.
        if let legacyKey = UserDefaults.standard.string(forKey: APIService.keychainKey), !legacyKey.isEmpty {
            KeychainHelper.save(legacyKey, forKey: APIService.keychainKey)
            UserDefaults.standard.removeObject(forKey: APIService.keychainKey)
            self.apiKey = legacyKey
        } else {
            self.apiKey = KeychainHelper.load(forKey: APIService.keychainKey) ?? ""
        }
    }
    
    func search(_ query: String) async throws -> SearchResult {
        guard !apiKey.isEmpty else {
            throw APIError.missingAPIKey
        }
        
        guard let url = URL(string: "\(baseURL)/chat/completions") else {
            throw APIError.invalidResponse
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")

        let body: [String: Any] = [
            "model": "sonar",
            "messages": [
                ["role": "user", "content": query]
            ],
            "temperature": 0.2,
            "top_p": 0.9,
            "max_tokens": 1024
        ]
        
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        
        let (data, response) = try await URLSession.shared.data(for: request)
        
        guard let httpResponse = response as? HTTPURLResponse,
              httpResponse.statusCode == 200 else {
            throw APIError.invalidResponse
        }
        
        let json = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        let choices = json?["choices"] as? [[String: Any]]
        let message = choices?.first?["message"] as? [String: Any]
        let content = message?["content"] as? String ?? ""
        
        let citations = json?["citations"] as? [String] ?? []
        
        // Convert string citations to SearchSource objects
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
            suggestions: []
        )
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

        let (data, response) = try await URLSession.shared.data(for: request)

        guard let httpResponse = response as? HTTPURLResponse,
              httpResponse.statusCode == 200 else {
            throw APIError.invalidResponse
        }

        let json = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        let choices = json?["choices"] as? [[String: Any]]
        let message = choices?.first?["message"] as? [String: Any]
        let summaryText = message?["content"] as? String ?? ""

        return PageSummary(url: pageURL, title: title, summary: summaryText)
    }
    
    func saveAPIKey(_ key: String) {
        apiKey = key
        KeychainHelper.save(key, forKey: APIService.keychainKey)
    }
}

enum APIError: LocalizedError {
    case missingAPIKey
    case invalidResponse
    case networkError
    
    var errorDescription: String? {
        switch self {
        case .missingAPIKey:
            return "Please set your Perplexity API key in settings"
        case .invalidResponse:
            return "Invalid response from server"
        case .networkError:
            return "Network connection error"
        }
    }
}