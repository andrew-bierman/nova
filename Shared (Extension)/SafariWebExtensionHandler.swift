//
//  SafariWebExtensionHandler.swift
//  Shared (Extension)
//
//  Created by Andrew Bierman on 8/12/25.
//

import SafariServices
import os.log

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {

    func beginRequest(with context: NSExtensionContext) {
        let request = context.inputItems.first as? NSExtensionItem

        let profile: UUID?
        if #available(iOS 17.0, macOS 14.0, *) {
            profile = request?.userInfo?[SFExtensionProfileKey] as? UUID
        } else {
            profile = request?.userInfo?["profile"] as? UUID
        }

        let message: Any?
        if #available(iOS 15.0, macOS 11.0, *) {
            message = request?.userInfo?[SFExtensionMessageKey]
        } else {
            message = request?.userInfo?["message"]
        }

        os_log(.default, "Received message from browser.runtime.sendNativeMessage: %@ (profile: %@)", String(describing: message), profile?.uuidString ?? "none")

        let response = NSExtensionItem()
        
        if let messageDict = message as? [String: Any] {
            let responseData = handleMessage(messageDict)
            if #available(iOS 15.0, macOS 11.0, *) {
                response.userInfo = [ SFExtensionMessageKey: responseData ]
            } else {
                response.userInfo = [ "message": responseData ]
            }
        } else {
            if #available(iOS 15.0, macOS 11.0, *) {
                response.userInfo = [ SFExtensionMessageKey: [ "echo": message ] ]
            } else {
                response.userInfo = [ "message": [ "echo": message ] ]
            }
        }

        context.completeRequest(returningItems: [ response ], completionHandler: nil)
    }
    
    private func handleMessage(_ message: [String: Any]) -> [String: Any] {
        guard let action = message["action"] as? String else {
            return ["error": "No action specified"]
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
