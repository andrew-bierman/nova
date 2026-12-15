//
//  NovaApp.swift
//  Nova
//
//  SwiftUI App for iOS
//

import SwiftUI

@main
struct NovaApp: App {
    @StateObject private var viewModel = NovaViewModel()

    init() {
        #if DEBUG && targetEnvironment(simulator)
        // UI tests start each journey from a first launch regardless of test order.
        if ProcessInfo.processInfo.environment["NOVA_UI_TEST_RESET"] == "1" {
            if let domain = Bundle.main.bundleIdentifier {
                UserDefaults.standard.removePersistentDomain(forName: domain)
            }
            KeychainHelper.delete("perplexityAPIKey")
        }
        #endif
    }
    
    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(viewModel)
        }
    }
}