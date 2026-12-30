//
//  ViewController.swift
//  Shared (App)
//
//  Created by Andrew Bierman on 8/12/25.
//

import WebKit

#if os(iOS)
import UIKit
typealias PlatformViewController = UIViewController
#elseif os(macOS)
import Cocoa
import SafariServices
typealias PlatformViewController = NSViewController
#endif

let extensionBundleIdentifier = "andrewbierman.nova.Extension"

class ViewController: PlatformViewController, WKNavigationDelegate, WKScriptMessageHandler {

    @IBOutlet var webView: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()

        self.webView.navigationDelegate = self

#if os(iOS)
        self.webView.scrollView.isScrollEnabled = false
#endif

        self.webView.configuration.userContentController.add(self, name: "controller")

        if let mainURL = Bundle.main.url(forResource: "Main", withExtension: "html"),
           let resourceURL = Bundle.main.resourceURL {
            self.webView.loadFileURL(mainURL, allowingReadAccessTo: resourceURL)
        }
    }

    /// Builds the JavaScript invocation that updates the host WebView platform and extension status.
    nonisolated static func statusScript(platform: String, enabled: Bool?, useSettings: Bool) -> String {
        let safePlatform = platform == "ios" ? "ios" : "mac"
        let enabledLiteral: String
        switch enabled {
        case true?: enabledLiteral = "true"
        case false?: enabledLiteral = "false"
        case nil: enabledLiteral = "null"
        }
        let settingsLiteral = useSettings ? "true" : "false"
        return "show('\(safePlatform)', \(enabledLiteral), \(settingsLiteral))"
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
#if os(iOS)
        webView.evaluateJavaScript(Self.statusScript(platform: "ios", enabled: nil, useSettings: false))
#elseif os(macOS)
        webView.evaluateJavaScript(Self.statusScript(platform: "mac", enabled: nil, useSettings: true))
        refreshExtensionStatus()
#endif
    }

#if os(macOS)
    private func refreshExtensionStatus() {
        Task { @MainActor [weak self] in
            let isEnabled = await ExtensionStatus.askSafari()
            guard let self, let webView = self.webView else { return }
            let script = Self.statusScript(platform: "mac", enabled: isEnabled, useSettings: true)
            webView.evaluateJavaScript(script, completionHandler: nil)
        }
    }
#endif

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
#if os(macOS)
        guard let messageBody = message.body as? String else {
            return
        }

        switch messageBody {
        case "open-preferences":
            SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionBundleIdentifier) { error in
                guard error == nil else {
                    return
                }

                DispatchQueue.main.async {
                    NSApp.terminate(self)
                }
            }

        case "refresh-status":
            refreshExtensionStatus()

        default:
            break
        }
#endif
    }

}
