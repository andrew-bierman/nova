//
//  SafariWebExtensionHandler.swift
//  Shared (Extension)
//
//  Created by Andrew Bierman on 8/12/25.
//

import SafariServices

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {

    func beginRequest(with context: NSExtensionContext) {
        let request = context.inputItems.first as? NSExtensionItem

        let message: Any?
        if #available(iOS 15.0, macOS 11.0, *) {
            message = request?.userInfo?[SFExtensionMessageKey]
        } else {
            message = request?.userInfo?["message"]
        }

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
    
    func handleMessage(_ message: [String: Any]) -> [String: Any] {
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
