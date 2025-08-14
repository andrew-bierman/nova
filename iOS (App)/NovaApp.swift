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
    
    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(viewModel)
        }
    }
}