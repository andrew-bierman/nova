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
        normalizedAccessGroup(Bundle.main.object(forInfoDictionaryKey: "KeychainAccessGroup") as? String)
    }

    static func normalizedAccessGroup(_ group: String?) -> String? {
        guard let trimmed = group?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        return trimmed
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

        let query = baseQuery(forKey: key, service: service, accessGroup: accessGroup)
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock
        ]

        // Update in place so a failed write never discards the previously stored secret.
        var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(query.merging(attributes) { _, new in new } as CFDictionary, nil)
        }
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

    /// Checks whether a Keychain entry exists for `key` without decoding its secret payload.
    static func exists(
        forKey key: String,
        service: String = defaultService,
        accessGroup: String? = defaultAccessGroup
    ) -> Bool {
        var query = baseQuery(forKey: key, service: service, accessGroup: accessGroup)
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        let status = SecItemCopyMatching(query as CFDictionary, nil)
        return status == errSecSuccess
    }

    /// Returns the subset of `keys` currently present in the Keychain.
    static func existingKeys(
        in keys: [String],
        service: String = defaultService,
        accessGroup: String? = defaultAccessGroup
    ) -> Set<String> {
        var present = Set<String>()
        for key in keys where exists(forKey: key, service: service, accessGroup: accessGroup) {
            present.insert(key)
        }
        return present
    }

    /// Deletes each key in `keys`, returning a status map keyed by each requested key.
    @discardableResult
    static func deleteBatch(
        _ keys: [String],
        service: String = defaultService,
        accessGroup: String? = defaultAccessGroup
    ) -> [String: OSStatus] {
        var statuses: [String: OSStatus] = [:]
        statuses.reserveCapacity(keys.count)
        for key in keys {
            statuses[key] = delete(key, service: service, accessGroup: accessGroup)
        }
        return statuses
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
