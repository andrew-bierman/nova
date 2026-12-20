//
//  SafariWebExtensionHandler.swift
//  Shared (Extension)
//
//  Created by Andrew Bierman on 8/12/25.
//

import SafariServices

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {

    private static let maxPayloadKeys = 32
    private static let maxPayloadBytes = 65_536
    private static let maxActionLength = 64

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

        default:
            return ["status": "unknown action: \(action)"]
        }
    }

}
