import Foundation
import OSLog
import Security

enum KeychainError: Error, Equatable {
    case encodingFailed
    case decodingFailed
    case unexpectedStatus(OSStatus)
}

/// A lightweight wrapper around the macOS / iOS Keychain for storing small secrets.
enum KeychainHelper {

    static let defaultService = "com.nova.extension"

    private static let logger = Logger(subsystem: "andrewbierman.nova", category: "KeychainHelper")

    /// Optional Keychain access group read from Info.plist (`KeychainAccessGroup`) when configured
    /// for shared app/extension access in sandboxed builds.
    static var defaultAccessGroup: String? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "KeychainAccessGroup") as? String,
              !group.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return nil
        }
        return group
    }

    // MARK: - Public API

    @discardableResult
    static func save(
        _ value: String,
        forKey key: String,
        service: String = defaultService,
        accessGroup: String? = defaultAccessGroup
    ) -> OSStatus {
        guard let data = value.data(using: .utf8) else {
            logger.error("Failed to UTF-8 encode value for keychain key")
            return errSecParam
        }

        // Delete any existing item first so SecItemAdd does not fail with errSecDuplicateItem.
        let deleteStatus = delete(key, service: service, accessGroup: accessGroup)
        if deleteStatus != errSecSuccess && deleteStatus != errSecItemNotFound {
            logger.error("Keychain delete before save failed with status: \(deleteStatus)")
            return deleteStatus
        }

        var query = baseQuery(forKey: key, service: service, accessGroup: accessGroup)
        query[kSecValueData as String] = data
        query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock

        let status = SecItemAdd(query as CFDictionary, nil)
        if status != errSecSuccess {
            logger.error("Keychain save failed with status: \(status)")
        }
        return status
    }

    static func saveThrowing(
        _ value: String,
        forKey key: String,
        service: String = defaultService,
        accessGroup: String? = defaultAccessGroup
    ) throws {
        guard value.data(using: .utf8) != nil else {
            throw KeychainError.encodingFailed
        }
        let status = save(value, forKey: key, service: service, accessGroup: accessGroup)
        guard status == errSecSuccess else {
            throw KeychainError.unexpectedStatus(status)
        }
    }

    static func load(
        forKey key: String,
        service: String = defaultService,
        accessGroup: String? = defaultAccessGroup
    ) -> String? {
        try? loadResult(forKey: key, service: service, accessGroup: accessGroup).get()
    }

    static func loadResult(
        forKey key: String,
        service: String = defaultService,
        accessGroup: String? = defaultAccessGroup
    ) -> Result<String?, KeychainError> {
        var query = baseQuery(forKey: key, service: service, accessGroup: accessGroup)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)

        if status == errSecItemNotFound {
            return .success(nil)
        }

        guard status == errSecSuccess else {
            logger.error("Keychain load failed with status: \(status)")
            return .failure(.unexpectedStatus(status))
        }

        guard let data = result as? Data,
              let value = String(data: data, encoding: .utf8) else {
            logger.error("Keychain load returned non-UTF8 data")
            return .failure(.decodingFailed)
        }

        return .success(value)
    }

    @discardableResult
    static func delete(
        _ key: String,
        service: String = defaultService,
        accessGroup: String? = defaultAccessGroup
    ) -> OSStatus {
        let query = baseQuery(forKey: key, service: service, accessGroup: accessGroup)
        let status = SecItemDelete(query as CFDictionary)
        if status != errSecSuccess && status != errSecItemNotFound {
            logger.error("Keychain delete failed with status: \(status)")
        }
        return status
    }

    static func deleteThrowing(
        _ key: String,
        service: String = defaultService,
        accessGroup: String? = defaultAccessGroup
    ) throws {
        let status = delete(key, service: service, accessGroup: accessGroup)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw KeychainError.unexpectedStatus(status)
        }
    }

    // MARK: - Private Helpers

    private static func baseQuery(
        forKey key: String,
        service: String,
        accessGroup: String?
    ) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key
        ]
        if let accessGroup, !accessGroup.isEmpty {
            query[kSecAttrAccessGroup as String] = accessGroup
        }
        return query
    }
}
