//
//  SafariWebExtensionHandler.swift
//  Shared (Extension)
//
//  Created by Andrew Bierman on 8/12/25.
//

import Foundation
import SafariServices

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {

    private static let maxPayloadKeys = 32
    private static let maxPayloadBytes = 65_536
    private static let maxActionLength = 64
    private static let maxQueryLength = 512
    private static let maxHostLength = 255
    private static let maxTitleLength = 512
    private static let maxURLLength = 2_048
    private static let maxSummaryLength = 16_384

    static let supportedActions: [String] = [
        "ping",
        "getPageContent",
        "getCapabilities",
        "getProviderDiagnostics",
        "getSummaries",
        "saveSummary",
        "deleteSummary",
        "exportSummaries",
        "getSearchHistory",
        "clearSearchHistory"
    ]

    private let storage: StorageService
    private let defaults: UserDefaults
    private let hasAPIKey: (AIProvider) -> Bool

    override convenience init() {
        self.init(
            storage: .shared,
            defaults: .standard,
            hasAPIKey: Self.defaultKeyPresenceCheck
        )
    }

    init(
        storage: StorageService,
        defaults: UserDefaults = .standard,
        hasAPIKey: @escaping (AIProvider) -> Bool = SafariWebExtensionHandler.defaultKeyPresenceCheck
    ) {
        self.storage = storage
        self.defaults = defaults
        self.hasAPIKey = hasAPIKey
        super.init()
    }

    private static func defaultKeyPresenceCheck(_ provider: AIProvider) -> Bool {
        let key = KeychainHelper.load(forKey: provider.keychainKey) ?? ""
        return !key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    func beginRequest(with context: NSExtensionContext) {
        let request = context.inputItems.first as? NSExtensionItem

        let message: Any?
        if #available(iOS 15.0, macOS 11.0, *) {
            message = request?.userInfo?[SFExtensionMessageKey]
        } else {
            message = request?.userInfo?["message"]
        }

        let response = NSExtensionItem()
        let responseData: [String: Any]

        if let messageDict = message as? [String: Any] {
            responseData = handleMessage(messageDict)
        } else {
            responseData = ["error": "Invalid message payload: expected dictionary"]
        }

        if #available(iOS 15.0, macOS 11.0, *) {
            response.userInfo = [ SFExtensionMessageKey: responseData ]
        } else {
            response.userInfo = [ "message": responseData ]
        }

        context.completeRequest(returningItems: [ response ], completionHandler: nil)
    }

    func handleMessage(_ message: [String: Any]) -> [String: Any] {
        guard message.count <= Self.maxPayloadKeys else {
            return ["error": "Message payload exceeds maximum key count"]
        }

        guard JSONSerialization.isValidJSONObject(message),
              let payloadData = try? JSONSerialization.data(withJSONObject: message),
              payloadData.count <= Self.maxPayloadBytes else {
            return ["error": "Invalid or oversized message payload"]
        }

        guard let actionValue = message["action"] else {
            return ["error": "No action specified"]
        }

        guard let rawAction = actionValue as? String else {
            return ["error": "Invalid action type"]
        }

        let action = rawAction.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !action.isEmpty else {
            return ["error": "No action specified"]
        }

        guard action.count <= Self.maxActionLength else {
            return ["error": "Action exceeds maximum length"]
        }

        switch action {
        case "getPageContent":
            return ["status": "ready", "message": "Content script ready"]

        case "ping":
            return ["status": "pong"]

        case "getCapabilities":
            return [
                "status": "ok",
                "version": 1,
                "actions": Self.supportedActions,
                "providers": AIProvider.allCases.map(\.rawValue),
                "maxSummaries": storage.maxSummaries
            ]

        case "getProviderDiagnostics":
            return handleProviderDiagnostics(message)

        case "getSummaries":
            return handleGetSummaries(message)

        case "saveSummary":
            return handleSaveSummary(message)

        case "deleteSummary":
            return handleDeleteSummary(message)

        case "exportSummaries":
            return handleExportSummaries(message)

        case "getSearchHistory":
            return handleGetSearchHistory(message)

        case "clearSearchHistory":
            storage.clearSearchHistory()
            return ["status": "ok"]

        default:
            return ["status": "unknown action: \(action)"]
        }
    }

    // MARK: - Action Handlers

    private func handleProviderDiagnostics(_ message: [String: Any]) -> [String: Any] {
        let rawActive = defaults.string(forKey: "nova_ai_provider") ?? AIProvider.perplexity.rawValue
        let activeProvider = AIProvider(rawValue: rawActive) ?? .perplexity

        let targetProvider: AIProvider
        if let requested = message["provider"] {
            guard let requestedString = requested as? String else {
                return ["error": "Invalid provider type"]
            }
            let normalized = requestedString.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard let parsed = AIProvider(rawValue: normalized) else {
                return ["error": "Unsupported AI provider"]
            }
            targetProvider = parsed
        } else {
            targetProvider = activeProvider
        }

        let baseURL = defaults.string(forKey: "nova_ai_base_url_\(targetProvider.rawValue)") ?? ""
        let model = defaults.string(forKey: "nova_ai_model_\(targetProvider.rawValue)") ?? ""
        let keyPresent = hasAPIKey(targetProvider)

        // Use a non-secret placeholder sentinel solely for structural validation so no secret ever enters memory here.
        let validation = AIProviderConfig(
            provider: targetProvider,
            apiKey: keyPresent ? "configured" : "",
            baseURL: baseURL,
            model: model
        ).validate()

        let configuredProviders = AIProvider.allCases
            .filter { hasAPIKey($0) }
            .map(\.rawValue)

        return [
            "status": "ok",
            "activeProvider": activeProvider.rawValue,
            "provider": targetProvider.rawValue,
            "displayName": targetProvider.displayName,
            "hasAPIKey": keyPresent,
            "isConfigured": validation.isValid,
            "effectiveModel": validation.resolvedModel ?? "",
            "endpointHost": validation.sanitizedEndpointHost ?? "",
            "issues": validation.issues.map(\.message),
            "configuredProviders": configuredProviders
        ]
    }

    private func handleGetSummaries(_ message: [String: Any]) -> [String: Any] {
        let query: String
        if let rawQuery = message["query"] {
            guard let stringQuery = rawQuery as? String else {
                return ["error": "Invalid query type"]
            }
            guard stringQuery.count <= Self.maxQueryLength else {
                return ["error": "Query exceeds maximum length"]
            }
            query = stringQuery
        } else {
            query = ""
        }

        let host: String?
        if let rawHost = message["host"] {
            guard let stringHost = rawHost as? String else {
                return ["error": "Invalid host type"]
            }
            guard stringHost.count <= Self.maxHostLength else {
                return ["error": "Host exceeds maximum length"]
            }
            host = stringHost
        } else {
            host = nil
        }

        var results = storage.searchSummaries(matching: query, host: host)

        if let rawLimit = message["limit"] {
            guard let limit = rawLimit as? Int, limit >= 1, limit <= storage.maxSummaries else {
                return ["error": "Invalid limit: expected integer between 1 and \(storage.maxSummaries)"]
            }
            if results.count > limit {
                results = Array(results.suffix(limit))
            }
        }

        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]

        let serialized: [[String: Any]] = results.map { item in
            [
                "id": item.id.uuidString,
                "url": item.url,
                "title": item.title,
                "summary": item.summary,
                "createdAt": formatter.string(from: item.createdAt)
            ]
        }

        return [
            "status": "ok",
            "count": serialized.count,
            "summaries": serialized
        ]
    }

    private func handleSaveSummary(_ message: [String: Any]) -> [String: Any] {
        guard let rawURL = message["url"] as? String,
              let rawTitle = message["title"] as? String,
              let rawSummary = message["summary"] as? String else {
            return ["error": "Missing or invalid required summary fields (url, title, summary)"]
        }

        let trimmedURL = rawURL.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedTitle = rawTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedSummary = rawSummary.trimmingCharacters(in: .whitespacesAndNewlines)

        guard !trimmedURL.isEmpty, trimmedURL.count <= Self.maxURLLength else {
            return ["error": "Invalid summary URL"]
        }
        guard !trimmedTitle.isEmpty, trimmedTitle.count <= Self.maxTitleLength else {
            return ["error": "Invalid summary title"]
        }
        guard !trimmedSummary.isEmpty, trimmedSummary.count <= Self.maxSummaryLength else {
            return ["error": "Invalid summary content"]
        }
        guard let sanitizedURL = Self.validatedHTTPURL(trimmedURL) else {
            return ["error": "Summary URL must be a valid http(s) URL without embedded credentials"]
        }

        let summaryID: UUID
        if let rawID = message["id"] {
            guard let idString = rawID as? String, let parsedID = UUID(uuidString: idString) else {
                return ["error": "Invalid summary id"]
            }
            summaryID = parsedID
        } else {
            summaryID = UUID()
        }

        let summary = PageSummary(
            id: summaryID,
            url: sanitizedURL,
            title: trimmedTitle,
            summary: trimmedSummary
        )
        storage.saveSummary(summary)

        return [
            "status": "ok",
            "id": summary.id.uuidString,
            "count": storage.getSummaries().count
        ]
    }

    private func handleDeleteSummary(_ message: [String: Any]) -> [String: Any] {
        guard let rawID = message["id"] as? String,
              let id = UUID(uuidString: rawID.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            return ["error": "Invalid or missing summary id"]
        }

        let existed = storage.getSummaries().contains(where: { $0.id == id })
        storage.deleteSummary(id: id)
        return [
            "status": "ok",
            "deleted": existed,
            "count": storage.getSummaries().count
        ]
    }

    private func handleExportSummaries(_ message: [String: Any]) -> [String: Any] {
        let format: String
        if let rawFormat = message["format"] {
            guard let formatString = rawFormat as? String else {
                return ["error": "Invalid export format type"]
            }
            format = formatString.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        } else {
            format = "markdown"
        }

        guard format == "markdown" || format == "json" else {
            return ["error": "Unsupported export format: expected markdown or json"]
        }

        let query: String
        if let rawQuery = message["query"] {
            guard let queryString = rawQuery as? String else {
                return ["error": "Invalid query type"]
            }
            guard queryString.count <= Self.maxQueryLength else {
                return ["error": "Query exceeds maximum length"]
            }
            query = queryString
        } else {
            query = ""
        }

        let matching = storage.searchSummaries(matching: query)
        let content: String
        if format == "json" {
            guard let jsonString = try? storage.exportSummariesAsJSONString(matching) else {
                return ["error": "Failed to export summaries as JSON"]
            }
            content = jsonString
        } else {
            content = storage.exportSummariesAsMarkdown(matching)
        }

        return [
            "status": "ok",
            "format": format,
            "count": matching.count,
            "content": content
        ]
    }

    private func handleGetSearchHistory(_ message: [String: Any]) -> [String: Any] {
        let query: String
        if let rawQuery = message["query"] {
            guard let queryString = rawQuery as? String else {
                return ["error": "Invalid query type"]
            }
            guard queryString.count <= Self.maxQueryLength else {
                return ["error": "Query exceeds maximum length"]
            }
            query = queryString
        } else {
            query = ""
        }

        let history = storage.filterSearchHistory(matching: query)
        return [
            "status": "ok",
            "count": history.count,
            "history": history
        ]
    }

    private static func validatedHTTPURL(_ value: String) -> String? {
        guard let components = URLComponents(string: value),
              let scheme = components.scheme?.lowercased(),
              ["http", "https"].contains(scheme),
              let host = components.host, !host.isEmpty,
              components.user == nil,
              components.password == nil,
              let url = components.url else {
            return nil
        }
        return url.absoluteString
    }
}
