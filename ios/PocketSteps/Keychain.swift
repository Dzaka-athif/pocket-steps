import Foundation
import Security

/// Keeps a pairing on this iPhone only. It can be read while the phone is locked, so a walk
/// can reconnect in your pocket.
enum Keychain {
    private static func item(_ name: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "PocketSteps",
            kSecAttrAccount as String: name,
        ]
    }

    static func load<Value: Decodable>(_ name: String) -> Value? {
        var query = item(name)
        query[kSecReturnData as String] = true
        var found: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data
        else { return nil }
        return try? JSONDecoder().decode(Value.self, from: data)
    }

    static func delete(_ name: String) {
        SecItemDelete(item(name) as CFDictionary)
    }

    static func save(_ value: some Encodable, as name: String) -> Bool {
        guard let data = try? JSONEncoder().encode(value) else { return false }
        let values: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemUpdate(item(name) as CFDictionary, values as CFDictionary)
        guard status == errSecItemNotFound else { return status == errSecSuccess }
        return SecItemAdd(item(name).merging(values) { $1 } as CFDictionary, nil) == errSecSuccess
    }
}
