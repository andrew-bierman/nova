//
//  ExtensionStatus.swift
//  Nova
//
//  Whether Safari has the Nova extension turned on
//

import Combine
import Foundation
import SwiftUI
#if os(macOS)
import SafariServices
#endif

/// Safari's own answer about the extension, asked again each time the app becomes active.
@MainActor
final class ExtensionStatus: ObservableObject {
    enum State: Equatable {
        case enabled
        case disabled
        /// Safari has not answered, or answered with an error.
        case unknown

        var title: String {
            switch self {
            case .enabled: return "On in Safari"
            case .disabled: return "Off in Safari"
            case .unknown: return "Status unknown"
            }
        }

        var symbol: String {
            switch self {
            case .enabled: return "checkmark.circle.fill"
            case .disabled: return "xmark.circle.fill"
            case .unknown: return "questionmark.circle.fill"
            }
        }

        var color: Color {
            switch self {
            case .enabled: return .green
            case .disabled: return .orange
            case .unknown: return .secondary
            }
        }

        var advice: String {
            switch self {
            case .enabled: return "Open a new tab in Safari to start searching."
            case .disabled: return "To get started, enable Nova in Safari:"
            case .unknown: return "Safari didn't say whether Nova is on. To check, follow these steps:"
            }
        }
    }

    @Published private(set) var state = State.unknown

    private let isEnabled: () async -> Bool?
    private var activation: AnyCancellable?

    /// - Parameters:
    ///   - isEnabled: Asks whether the extension is on. Answers nil when that is not known.
    ///   - activations: Emits each time the app becomes active.
    init(
        isEnabled: @escaping () async -> Bool? = ExtensionStatus.askSafari,
        activations: AnyPublisher<Void, Never> = ExtensionStatus.appActivations
    ) {
        self.isEnabled = isEnabled
        activation = activations.sink { [weak self] in
            Task { await self?.refresh() }
        }
    }

    func refresh() async {
        switch await isEnabled() {
        case true?: state = .enabled
        case false?: state = .disabled
        case nil: state = .unknown
        }
    }

    nonisolated static func askSafari() async -> Bool? {
        #if os(macOS)
        // Safari's XPC extension service can raise an uncaught NSInvalidArgumentException
        // in headless macOS XCTest hosts, aborting the test runner during launch.
        if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil {
            return nil
        }
        return await withCheckedContinuation { continuation in
            SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: extensionBundleIdentifier) { state, error in
                continuation.resume(returning: error == nil ? state?.isEnabled : nil)
            }
        }
        #else
        return nil
        #endif
    }

    nonisolated static var appActivations: AnyPublisher<Void, Never> {
        #if os(macOS)
        return NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)
            .map { _ in }
            .eraseToAnyPublisher()
        #else
        return Empty().eraseToAnyPublisher()
        #endif
    }
}
