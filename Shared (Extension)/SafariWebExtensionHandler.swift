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
    private static let activeProviderDefaultsKey = "nova_ai_provider"
    private static let supportedActions = [
        "ping",
        "getPageContent",
        "getCapabilities",
        "getProviderStatus",
        "getStorageStats",
        "checkKeychain"
    ]

    private static var platformName: String {
        #if os(macOS)
        return "macOS"
        #elseif os(iOS)
        return "iOS"
        #else
        return "unknown"
        #endif
    }

    private let defaults: UserDefaults
    private let loadKeychainValue: (String) -> String?
    private let storage: StorageService

    override init() {
        self.defaults = .standard
        self.loadKeychainValue = { KeychainHelper.load(forKey: $0) }
        self.storage = .shared
        super.init()
    }

    init(
        defaults: UserDefaults,
        loadKeychainValue: @escaping (String) -> String?,
        storage: StorageService
    ) {
        self.defaults = defaults
        self.loadKeychainValue = loadKeychainValue
        self.storage = storage
        super.init()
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
            response.userInfo = [SFExtensionMessageKey: responseData]
        } else {
            response.userInfo = ["message": responseData]
        }

        context.completeRequest(returningItems: [response], completionHandler: nil)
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
                "bridgeVersion": 2,
                "platform": Self.platformName,
                "actions": Self.supportedActions,
                "providers": AIProvider.allCases.map(\.rawValue),
                "limits": [
                    "maxPayloadKeys": Self.maxPayloadKeys,
                    "maxPayloadBytes": Self.maxPayloadBytes,
                    "maxActionLength": Self.maxActionLength
                ]
            ]

        case "getProviderStatus":
            return providerStatusResponse()

        case "getStorageStats":
            return [
                "status": "ok",
                "savedSummaryCount": storage.getSummaries().count,
                "recentSearchCount": storage.getSearchHistory().count,
                "maxSummaries": storage.maxSummaries
            ]

        case "checkKeychain":
            return checkKeychainResponse(message)

        default:
            return ["status": "unknown action: \(action)"]
        }
    }

    private func isConfigured(_ provider: AIProvider) -> Bool {
        guard let key = loadKeychainValue(provider.keychainKey) else { return false }
        return !key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func providerStatusResponse() -> [String: Any] {
        let rawProvider = defaults.string(forKey: Self.activeProviderDefaultsKey) ?? AIProvider.perplexity.rawValue
        let activeProvider = AIProvider(rawValue: rawProvider) ?? .perplexity
        let configuredModel = defaults.string(forKey: "nova_ai_model_\(activeProvider.rawValue)")?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let effectiveModel = configuredModel.isEmpty ? activeProvider.defaultModel : configuredModel

        var configuredProviders: [String: Bool] = [:]
        for provider in AIProvider.allCases {
            configuredProviders[provider.rawValue] = isConfigured(provider)
        }

        return [
            "status": "ok",
            "activeProvider": activeProvider.rawValue,
            "effectiveModel": effectiveModel,
            "activeConfigured": configuredProviders[activeProvider.rawValue] ?? false,
            "configuredProviders": configuredProviders
        ]
    }

    private func checkKeychainResponse(_ message: [String: Any]) -> [String: Any] {
        guard let rawProvider = message["provider"] as? String else {
            return ["error": "Unknown or missing provider"]
        }
        let normalized = rawProvider.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard let provider = AIProvider(rawValue: normalized) else {
            return ["error": "Unknown or missing provider"]
        }
        return [
            "status": "ok",
            "provider": provider.rawValue,
            "configured": isConfigured(provider)
        ]
    }
}
